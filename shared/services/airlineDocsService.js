/**
 * The airline's pre-printed documents: boarding passes and bag tags.
 *
 * Check In prints neither and makes no tag number. The airline prints them, hands them to Backend, and sends their
 * numbers in the **airline documents file** (one row per tag: booking_ref, passport, flight, flight_date,
 * boarding_pass_no, tag_no), which Backend imports and verifies (`importAirlineDocsFile`) — it must arrive
 * `getConfig().airlineDocsLeadHours` (48) hours before the flight's cut-off. The tags it brings tag the verified
 * travelers' bags at once. Ops is told at once (Backend too when something is short), and Ops and Backend are warned
 * once per cut-off when the deadline passes with nothing received (`warnMissingAirlineDocs`). The Check-in Staff then
 * hand them over at the residence: the boarding pass is scanned (`checkinService.handBoardingPass`), the tags as before.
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
import { parseCsv } from '../tags/csv.js';
import { validateLpn } from '../tags/validateLpn.js';
import { canonicalFlightCode, findDeparture, parseFlightDate } from '../flight.js';
import { importTagBatch, tagVerifiedTraveler } from './tagService.js';

const HOUR = 3600_000;
/** Who is warned when the documents are late or short. Backend imports the file itself, so a full one tells Ops only. */
const TOLD = [ROLE.OPS_MANAGER, ROLE.BACKEND];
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
  const bags = countedBags(state.bags.filter((b) => b.flight_id === flightId));
  const allowed = (t) => state.airlines.find((a) => a.code === (state.flights.find((f) => f.id === t.flight_id)?.airline_code || t.airline_code))?.bags_allowed || 0;
  const tags = travelers.reduce((n, t) => { const own = bags.filter((b) => b.traveler_id === t.id).length; return n + (own || allowed(t)); }, 0);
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

const keyOf = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const COLUMNS = ['booking_ref', 'passport', 'flight', 'flight_date', 'boarding_pass_no', 'tag_no'];

/** The documents now on file for one flight: who has a boarding pass, how many airline tags are on file. */
function onFile(state, flight) {
  const travelers = state.travelers.filter((t) => !t.legacy && t.flight_id === flight.id);
  const boarding_passes = travelers.filter((t) => t.boarding_pass_received_at).length;
  const tags = state.bagTags.filter((x) => x.tag_type === 'IATA_LPN' && x.flight_id === flight.id && x.source === 'Airline documents' && x.status !== 'Void').length;
  return { boarding_passes, tags };
}

/**
 * Backend imports the airline's documents file and verifies every line against what Check In holds: the flight must be
 * in the schedule, the traveler on that flight (booking ref first, else passport), the boarding pass that traveler's
 * own (the number the airline file gave), the tag a 10-digit number with the airline's issuer code that is not on file
 * already, and no more tags than the traveler may check in (allowed + extra). A wrong line is refused with its reason
 * and the rest are kept; importing the same file again adds nothing twice. The tags then tag the verified travelers'
 * bags (Data Verified → Tag Assigned) with no other step. Ops is told what arrived; Backend too when a flight is short.
 * @param {string} csv
 * @returns {{ rows: number, accepted: number, already: number, rejected: { line: number, reason: string }[], flights: string[], tagged: number }}
 */
export function importAirlineDocsFile(state, csv, ctx) {
  assertCan(ctx.user, 'airline_docs:receive');
  assertCan(ctx.user, 'tag:import');
  const { header, rows } = parseCsv(String(csv || ''));
  if (!rows.length) throw new ServiceError('EMPTY_FILE', 'The file has no rows.');
  const missing = ['flight', 'tag_no'].filter((c) => !header.includes(c));
  if (missing.length || !(header.includes('booking_ref') || header.includes('passport'))) {
    throw new ServiceError('BAD_HEADER', `The airline documents file needs the columns: ${COLUMNS.join(', ')} (booking_ref or passport).`);
  }
  const now = nowIso(ctx);
  const rejected = [];
  const good = [];
  const seenInFile = new Set();
  let already = 0;
  for (const { line, cells } of rows) {
    const no = (reason) => rejected.push({ line, reason });
    const code = canonicalFlightCode(cells.flight);
    const date = parseFlightDate(cells.flight_date) || null;
    if (String(cells.flight_date || '').trim() && !date) { no(`"${cells.flight_date}" is not a flight date (YYYY-MM-DD).`); continue; }
    const { flight, ambiguous } = findDeparture(state, { flight_code: code, flight_date: date }, now);
    if (!flight) { no(ambiguous.length ? `${code} flies on more than one date: add the flight_date.` : `${code || cells.flight || 'The flight'}${date ? ` on ${date}` : ''} is not in the flight schedule.`); continue; }
    if (['Cancelled', 'Completed'].includes(flight.status)) { no(`${flightLabel(flight)} is ${flight.status.toLowerCase()}.`); continue; }
    const onFlight = state.travelers.filter((t) => !t.legacy && !t.data_rejected && t.flight_id === flight.id);
    const t = (cells.booking_ref && onFlight.find((x) => keyOf(x.booking_ref) === keyOf(cells.booking_ref) || keyOf(x.airline?.booking_ref) === keyOf(cells.booking_ref)))
      || (cells.passport && onFlight.find((x) => keyOf(x.passport) === keyOf(cells.passport)));
    if (!t) { no(`No traveler with ${cells.booking_ref ? `booking ref ${cells.booking_ref}` : `passport ${cells.passport}`} is on ${flightLabel(flight)}.`); continue; }
    const bp = keyOf(cells.boarding_pass_no);
    const own = keyOf(t.airline?.boarding_pass_no || t.boarding_pass_no);
    if (bp && own && bp !== own) { no(`Boarding pass ${cells.boarding_pass_no} is not ${t.name}'s (the airline file gave ${t.airline?.boarding_pass_no || t.boarding_pass_no}).`); continue; }
    const lpn = String(cells.tag_no ?? '').trim();
    const airline = state.airlines.find((a) => a.code === flight.airline_code);
    const onRecord = state.bagTags.find((x) => x.lpn === lpn);
    if (onRecord && onRecord.traveler_id === t.id && onRecord.flight_id === flight.id) { already++; good.push({ t, flight, bp, lpn: null }); continue; }
    const v = validateLpn(lpn, { mode: 'import', airline, tags: state.bagTags });
    if (!v.ok) { no(v.code === 'DUPLICATE' ? `Tag ${lpn} is already on file for another bag.` : v.message); continue; }
    if (seenInFile.has(lpn)) { no(`Tag ${lpn} is on two lines of this file.`); continue; }
    const pol = airline || { bags_allowed: 0, extra_bags_max: 0 };
    const max = (pol.bags_allowed || 0) + (pol.extra_bags_max || 0);
    const has = state.bagTags.filter((x) => x.tag_type === 'IATA_LPN' && x.traveler_id === t.id && x.flight_id === flight.id && x.status !== 'Void').length
      + good.filter((g) => g.t === t && g.lpn).length;
    if (has >= max) { no(`${t.name} may check in ${max} bag(s) on ${flight.airline_code} (${pol.bags_allowed} + ${pol.extra_bags_max} extra): this tag is one too many.`); continue; }
    seenInFile.add(lpn);
    good.push({ t, flight, bp, lpn });
  }

  const flights = new Map();
  for (const g of good) {
    flights.set(g.flight.id, g.flight);
    if (g.bp && !g.t.boarding_pass_received_at) {
      if (!g.t.airline?.boarding_pass_no && !g.t.boarding_pass_no) g.t.boarding_pass_no = g.bp;
      g.t.boarding_pass_received_at = now;
    }
  }
  const fresh = good.filter((g) => g.lpn);
  if (fresh.length) {
    importTagBatch(state, { source: 'Airline documents', fileName: 'airline documents', rows: fresh.map((g, i) => ({ line: i + 1, cells: { booking_ref: g.t.booking_ref || '', flight: g.flight.id, lpn: g.lpn } })) }, ctx);
    // a tag bound to a traveler whose booking ref differs (found by passport) is bound here
    for (const g of fresh) { const tag = state.bagTags.find((x) => x.lpn === g.lpn); if (tag && !tag.traveler_id) tag.traveler_id = g.t.id; }
  }
  const flightIds = new Set(good.map((g) => g.flight.id));
  const ready = () => state.bags.filter((b) => flightIds.has(b.flight_id) && b.status === 'Tag Assigned').length;
  const readyBefore = ready();
  for (const t of new Set(good.map((g) => g.t))) if (t.data_verified) tagVerifiedTraveler(state, t.id, ctx);
  const tagged = ready() - readyBefore;

  const labels = [];
  for (const flight of flights.values()) {
    const dueAt = docsDueAt(flight);
    const before = flight.airline_docs || null;
    const late = before ? before.late : !!(dueAt && ms(now) > ms(dueAt));
    flight.airline_docs = { first_received_at: before?.first_received_at || now, received_at: now, received_by: ctx.user.id, ...onFile(state, flight), due_at: dueAt, late, note: null };
    const row = docsRow(state, flight, ctx.now ?? Date.now());
    const short = row.status === 'short';
    const counts = `${flight.airline_docs.boarding_passes} of ${row.expected.boardingPasses} boarding pass(es), ${flight.airline_docs.tags} of ${row.expected.tags} bag tag(s)`;
    notify(state, {
      role_list: short ? TOLD : [ROLE.OPS_MANAGER], link: '#/', severity: short || late ? 'warning' : 'info',
      title: `${short ? 'Airline documents short' : 'Airline documents received'}: ${flightLabel(flight)}`,
      body: `The airline's file brought ${counts}${late ? ', after the 48 h deadline' : ''}.${short ? ' The rest are still to come.' : ''}`,
    }, ctx);
    labels.push(flightLabel(flight));
  }
  audit(state, ctx, { action: 'airline_docs.import', entity: 'AirlineDocs', entityId: labels.join(', ') || '—', after: { rows: rows.length, accepted: fresh.length, already, rejected: rejected.length, tagged } });
  return { rows: rows.length, accepted: fresh.length, already, rejected, flights: labels, tagged };
}

/**
 * Warn Ops and Backend once per cut-off for every flight whose deadline has passed with no documents received.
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
      body: `The airline's boarding passes (${exp.boardingPasses}) and bag tags (${exp.tags}) were due 48 h before the cut-off. Its documents file has not been imported yet.`,
    }, ctx);
    sent++;
  }
  return sent;
}
