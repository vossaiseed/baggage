/**
 * The airline's pre-printed documents: boarding passes and bag tags.
 *
 * Check In prints neither. The airline prints them and hands them to Backend, which must have them
 * `getConfig().airlineDocsLeadHours` (48) hours before the flight's cut-off. Backend records what arrived
 * (`receiveAirlineDocs`, typed counts, never pre-filled); Ops and System Admin are told at once, and warned once per
 * cut-off when the deadline passes with nothing received (`warnMissingAirlineDocs`). The Check-in Staff then hand
 * them over at the residence: the boarding pass is scanned (`checkinService.handBoardingPass`), the tags as before.
 *
 * `flight.airline_docs` and `flight.airline_docs_warned_for` are written here and nowhere else (the one exception to
 * "flightService is the only place a Flight row changes": nothing here touches the cut-off or the window).
 * Everything else is derived on every call. Nothing is blocked by it: a late delivery is told, not refused.
 */
import { assertCan } from '../rbac.js';
import { ROLE } from '../constants.js';
import { getConfig } from '../config.js';
import { countedBags } from '../time/window.js';
import { flightLabel } from '../flight.js';
import { audit, nowIso } from './audit.js';
import { notify } from './notify.js';
import { ServiceError } from './errors.js';

const HOUR = 3600_000;
/** Who is told. */
const TOLD = [ROLE.OPS_MANAGER, ROLE.SYSTEM_ADMIN];
const ms = (at) => new Date(at).getTime();

/** @returns {number} hours before the cut-off the documents are due */
export const leadHours = () => Number(getConfig().airlineDocsLeadHours) || 48;

/** When this flight's boarding passes and tags are due: cut-off − 48 h. `null` without a cut-off. */
export function docsDueAt(flight) {
  if (!flight?.cut_off_at) return null;
  return new Date(ms(flight.cut_off_at) - leadHours() * HOUR).toISOString();
}

/** Flights that still need the airline's documents: not cancelled, not closed, not pre-v7, with travelers. */
function liveFlights(state) {
  return state.flights.filter((f) => !f.legacy && !['Cancelled', 'Completed'].includes(f.status));
}

/** What the airline should hand over for one flight: a boarding pass per traveler who has one, a tag per tagged bag. */
export function expectedDocs(state, flightId) {
  const travelers = state.travelers.filter((t) => !t.legacy && !t.data_rejected && t.flight_id === flightId);
  const boardingPasses = travelers.filter((t) => t.airline?.boarding_pass_no || t.boarding_pass_no).length;
  const tags = countedBags(state.bags.filter((b) => b.flight_id === flightId && b.airline_tag_no)).length;
  return { travelers: travelers.length, boardingPasses, tags };
}

/**
 * One flight's state.
 * @returns {{ flight: any, label: string, dueAt: string|null, expected: ReturnType<typeof expectedDocs>, received: any,
 *   status: 'received'|'received_late'|'short'|'due'|'overdue', minutesLeft: number|null }}
 *   `short` = received, but fewer than expected · `due` = not yet, deadline ahead · `overdue` = deadline passed.
 */
export function docsRow(state, flight, now = Date.now()) {
  const dueAt = docsDueAt(flight);
  const expected = expectedDocs(state, flight.id);
  const received = flight.airline_docs || null;
  const t = ms(now);
  /** @type {'received'|'received_late'|'short'|'due'|'overdue'} */
  let status;
  if (received) {
    const short = received.boarding_passes < expected.boardingPasses || received.tags < expected.tags;
    status = short ? 'short' : received.late ? 'received_late' : 'received';
  } else status = dueAt && t >= ms(dueAt) ? 'overdue' : 'due';
  const minutesLeft = dueAt ? Math.round((ms(dueAt) - t) / 60000) : null;
  return { flight, label: flightLabel(flight), dueAt, expected, received, status, minutesLeft };
}

/** Backend's list: every live flight with travelers, the ones needing action first (overdue, short, due), then by deadline. */
export function docsBoard(state, user, now = Date.now()) {
  assertCan(user, 'airline_docs:read');
  const order = { overdue: 0, short: 1, due: 2, received_late: 3, received: 4 };
  return liveFlights(state)
    .map((f) => docsRow(state, f, now))
    .filter((r) => r.expected.travelers > 0 || r.received)
    .sort((a, b) => order[a.status] - order[b.status] || String(a.dueAt || '9').localeCompare(String(b.dueAt || '9')) || a.label.localeCompare(b.label));
}

/** Counts for a badge or a tile. */
export function docsSummary(state, user, now = Date.now()) {
  const rows = docsBoard(state, user, now);
  const n = (s) => rows.filter((r) => r.status === s).length;
  return { overdue: n('overdue'), short: n('short'), due: n('due'), received: n('received') + n('received_late'), needsAction: n('overdue') + n('short') };
}

const count = (v, what) => {
  if (v === '' || v === null || v === undefined) throw new ServiceError('COUNT_REQUIRED', `Type how many ${what} you received.`);
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new ServiceError('BAD_COUNT', `The number of ${what} must be a whole number, 0 or more.`);
  return n;
};

/**
 * Backend has the airline's pre-printed boarding passes and tags for a flight. The counts are typed (never pre-filled)
 * and compared with what the flight needs. Recording again (the rest arrived) replaces the counts and keeps the first time.
 * Ops and System Admin are told: on time, late, or short.
 * @param {{ boardingPasses: any, tags: any, note?: string }} input
 */
export function receiveAirlineDocs(state, flightId, input, ctx) {
  assertCan(ctx.user, 'airline_docs:receive');
  const flight = state.flights.find((f) => f.id === flightId);
  if (!flight) throw new ServiceError('NOT_FOUND', 'Flight not found.');
  if (['Cancelled', 'Completed'].includes(flight.status)) throw new ServiceError('INVALID_STATE', `${flightLabel(flight)} is ${flight.status.toLowerCase()}: nothing to receive.`);
  const boardingPasses = count(input?.boardingPasses, 'boarding passes');
  const tags = count(input?.tags, 'bag tags');
  const at = nowIso(ctx);
  const dueAt = docsDueAt(flight);
  const before = flight.airline_docs || null;
  const late = before ? before.late : !!(dueAt && ms(at) > ms(dueAt));
  flight.airline_docs = {
    first_received_at: before?.first_received_at || at, received_at: at, received_by: ctx.user.id,
    boarding_passes: boardingPasses, tags, due_at: dueAt, late, note: String(input?.note || '').trim() || null,
  };
  audit(state, ctx, { action: 'flight.airline_docs_received', entity: 'Flight', entityId: flight.id, before: before && { boarding_passes: before.boarding_passes, tags: before.tags }, after: { boarding_passes: boardingPasses, tags } });
  const row = docsRow(state, flight, ctx.now ?? Date.now());
  const exp = row.expected;
  const short = row.status === 'short';
  const counts = `${boardingPasses} of ${exp.boardingPasses} boarding pass(es), ${tags} of ${exp.tags} bag tag(s)`;
  notify(state, {
    role_list: TOLD, link: '#/', severity: short || late ? 'warning' : 'info',
    title: `${short ? 'Airline documents short' : 'Airline documents received'}: ${flightLabel(flight)}`,
    body: `Backend received ${counts} from the airline${late ? ', after the 48 h deadline' : ''}.${short ? ' The rest are still to come.' : ''}`,
  }, ctx);
  return row;
}

/**
 * Warn Ops and System Admin once per cut-off for every flight whose deadline has passed with no documents received.
 * A provisional cut-off (made by an import, not confirmed by Ops) is a guess, so it warns nobody until it is confirmed.
 * Safe to call often (every app timer may): `airline_docs_warned_for` remembers the cut-off already warned about.
 * @returns {number} how many warnings were sent
 */
export function warnMissingAirlineDocs(state, ctx) {
  assertCan(ctx.user, 'airline_docs:read');
  const t = ms(ctx.now ?? Date.now());
  let sent = 0;
  for (const f of liveFlights(state)) {
    if (f.airline_docs || f.cut_off_provisional || !f.cut_off_at || f.airline_docs_warned_for === f.cut_off_at) continue;
    const dueAt = docsDueAt(f);
    if (!dueAt || t < ms(dueAt)) continue;
    const exp = expectedDocs(state, f.id);
    if (!exp.travelers) continue;
    f.airline_docs_warned_for = f.cut_off_at;
    notify(state, {
      role_list: TOLD, link: '#/', severity: 'warning',
      title: `No airline documents yet: ${flightLabel(f)}`,
      body: `The airline's pre-printed boarding passes (${exp.boardingPasses}) and bag tags (${exp.tags}) were due 48 h before the cut-off. Backend has not received them.`,
    }, ctx);
    sent++;
  }
  return sent;
}
