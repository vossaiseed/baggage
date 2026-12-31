/**
 * flightService — the ONLY place a Flight row changes (Operations Manager).
 *
 *   listFlights / flightDetail / forecastBoard   read models for the Ops screens
 *   importFlightSchedule                         Ops uploads the airline's schedule: the only way flights are made from a file
 *   createFlight / updateFlight                  a new flight; a corrected route or cut-off
 *   cancelFlight                                 the status change + the fan-out every role sees
 *   rebookBags                                   held bags -> a new flight (via bagService.markRebooked)
 *   closureChecklist / closeFlight               a flight closes only when every bag is accounted for
 *
 * Cancelling a flight does NOT move a bag. Bags already in the line are physically moved to the
 * holding area by the Warehouse Manager (warehouseService.holdBags — that is where the rack is
 * recorded) or by the Airport Coordinator. What cancelling does is call off the collection that has
 * not happened yet and tell every role and every affected traveler.
 */
import {
  SIDE_STATUSES, ACCOUNTED_STATUSES, LEFT_BEHIND_STATUSES, ROLE, WINDOW,
  PRE_COLLECTION_ASSIGNMENT_STATUSES, OPEN_EXCEPTION_STATUSES, FLIGHT_GROUPS,
} from '../constants.js';
import { assertCan, scopeFilter } from '../rbac.js';
import { makeFlight } from '../models.js';
import { statusIndex, markRebooked } from './bagService.js';
import { forecast, computeAlerts, windowFor, stageAt, collectionOpen } from '../time/window.js';
import { integrations } from '../integrations/index.js';
import { outlookContext, outlookFor } from './forecastService.js';
import { audit, nowIso } from './audit.js';
import { notify } from './notify.js';
import { ServiceError } from './errors.js';
import { getConfig } from '../config.js';
import { parseCsv } from '../tags/csv.js';
import { destinationOf } from '../airports.js';
import {
  canonicalFlightCode, daysBetween, departureId, departuresOf, findDeparture, flightLabel, parseFlightDate, riyadhDate, riyadhInstant,
  sameDeparture, shortDate,
} from '../flight.js';

const ms = (d) => new Date(d).getTime();
/** Every role that works a bag — the audience for a cancellation or a closure. */
const OPERATIONAL_ROLES = /** @type {string[]} */ ([
  ROLE.BACKEND, ROLE.CHECKIN, ROLE.TRANSPORT_MANAGER,
  ROLE.WAREHOUSE_MANAGER, ROLE.AIRPORT_COORDINATOR, ROLE.WINDOW_MONITOR, ROLE.OPS_MANAGER,
]);

function findFlight(state, id) {
  const f = (state.flights || []).find((x) => x.id === id);
  if (!f) throw new ServiceError('NOT_FOUND', `Flight ${id} not found.`);
  return f;
}

/**
 * The bags Ops counts: pre-v7 rows imported from the old per-app stores (`legacy: true`) are
 * read-only history — they can never move through the v7 line, so counting them would inflate
 * every flight and block a closure forever.
 */
const liveBags = (state) => (state.bags || []).filter((b) => !b.legacy && !b.withdrawn); // withdrawn = left with the traveler at the door
const bagsOf = (state, flightId) => liveBags(state).filter((b) => b.flight_id === flightId);
const idx = (status) => statusIndex(status);

/**
 * Where a flight's bags are, in the five groups Ops actually reasons about.
 * @param {object[]} bags
 */
export function bagGroups(bags) {
  const byStatus = /** @type {Record<string, number>} */ ({});
  for (const b of bags) byStatus[b.status] = (byStatus[b.status] || 0) + 1;
  const between = (b, from, to) => idx(b.status) >= idx(from) && idx(b.status) <= idx(to);
  return {
    total: bags.length,
    byStatus,
    withTraveler: bags.filter((b) => idx(b.status) >= 0 && idx(b.status) < idx('Checked-in')).length,
    inTransit: bags.filter((b) => between(b, 'Checked-in', 'In Transit to Airport')).length,
    atAirport: bags.filter((b) => between(b, 'Received at Airport', 'Handed to Airport Authority')).length,
    loaded: bags.filter((b) => b.status === 'Loaded on Aircraft').length,
    held: bags.filter((b) => b.status === SIDE_STATUSES.HELD).length,
    rebooked: bags.filter((b) => b.status === SIDE_STATUSES.REBOOKED).length,
    returned: bags.filter((b) => b.status === SIDE_STATUSES.RETURNED).length,
    refused: bags.filter((b) => b.status === SIDE_STATUSES.REFUSED).length,
    accounted: bags.filter((b) => ACCOUNTED_STATUSES.includes(b.status)).length,
    toMove: bags.filter((b) => !ACCOUNTED_STATUSES.includes(b.status)).length,
  };
}

/** @param {object} state @param {object} flight @param {{ now: number|string|Date, rank?: number|null }} opts */
function flightRow(state, flight, { now, rank = null }) {
  const bags = bagsOf(state, flight.id);
  return {
    flight,
    airline: (state.airlines || []).find((a) => a.code === flight.airline_code) || null,
    window: flight.cut_off_at ? windowFor(flight.cut_off_at) : null,
    stage: flight.cut_off_at ? stageAt(now, flight.cut_off_at) : null,
    counts: bagGroups(bags),
    travelers: (state.travelers || []).filter((t) => t.flight_id === flight.id).length,
    alerts: computeAlerts(now, flight, bags),
    priorityRank: rank,
  };
}

/** What the flight is doing now, in words, for an On time card. */
const STAGE_WORDS = { before: 'Not started', collection: 'Residence collection', warehouse: 'Warehouse', drive: 'Airport run', after: 'At the airport' };

/**
 * Which group of the Ops Flights page a flight is in: `delayed` · `on_time` · `completed` · `cancelled`
 * (docs/ops-flight-groups-plan.md §2). The first rule that fits wins. Pure and derived on every call —
 * it decides nothing (closing still goes through `closureChecklist`).
 * `tone` is one of the five named tones; `needsAction` = Ops still has something to do (close it, rebook held bags).
 * @param {{ flight: any, counts: any, alerts: any[], stage: string|null }} row @param {number|string|Date} [now]
 * @returns {{ group: 'delayed'|'on_time'|'completed'|'cancelled', label: string, tone: string, reason: string, needsAction: boolean }}
 */
export function flightGroup(row, now = Date.now()) {
  const { flight: f, counts: c, alerts = [] } = row;
  if (f.status === 'Cancelled') {
    return { group: 'cancelled', label: 'Cancelled', tone: 'stop', reason: c.held ? `${c.held} held bag(s) to rebook` : (f.cancel_reason || ''), needsAction: c.held > 0 };
  }
  if (f.status === 'Completed') return { group: 'completed', label: 'Closed', tone: 'neutral', reason: 'Closed by Ops', needsAction: false };
  if (c.total > 0 && c.toMove === 0) return { group: 'completed', label: 'Ready to close', tone: 'done', reason: 'Every bag is accounted for', needsAction: true };
  if (c.total === 0 && f.cut_off_at && ms(now) >= ms(f.cut_off_at)) return { group: 'completed', label: 'No bags', tone: 'neutral', reason: 'Past its cut-off with no bags', needsAction: false };
  const red = alerts.find((a) => a.level === 'red');
  if (red) return { group: 'delayed', label: 'Will miss cut-off', tone: 'stop', reason: red.message, needsAction: false };
  const amber = alerts.find((a) => a.level === 'amber');
  if (amber) return { group: 'delayed', label: 'Behind', tone: 'warn', reason: amber.message, needsAction: false };
  return { group: 'on_time', label: 'On time', tone: 'working', reason: f.cut_off_at ? STAGE_WORDS[row.stage || stageAt(now, f.cut_off_at)] : 'No cut-off yet', needsAction: false };
}

const cut = (r) => (r.flight.cut_off_at ? ms(r.flight.cut_off_at) : Infinity);
/** Order inside each group (plan §3.3). */
const GROUP_ORDER = {
  delayed: (a, b) => Number(a.group.tone !== 'stop') - Number(b.group.tone !== 'stop') || cut(a) - cut(b),
  on_time: (a, b) => cut(a) - cut(b),
  completed: (a, b) => Number(!a.group.needsAction) - Number(!b.group.needsAction)
    || ms(b.flight.completed_at || b.flight.cut_off_at || 0) - ms(a.flight.completed_at || a.flight.cut_off_at || 0),
  cancelled: (a, b) => Number(!a.group.needsAction) - Number(!b.group.needsAction) || ms(b.flight.cut_off_at || 0) - ms(a.flight.cut_off_at || 0),
};

/**
 * The rows of `listFlights` in their four groups, always all four and in `FLIGHT_GROUPS` order (an empty group has no rows).
 * @param {any[]} rows @returns {{ key: string, rows: any[] }[]}
 */
export function groupFlights(rows) {
  return FLIGHT_GROUPS.map((key) => ({
    key,
    rows: rows.filter((r) => r.group.group === key)
      .sort((a, b) => GROUP_ORDER[key](a, b) || String(a.flight.id).localeCompare(String(b.flight.id))),
  }));
}

/** How many flights are in each group. @param {any[]} rows */
export function flightGroupSummary(rows) {
  return Object.fromEntries(FLIGHT_GROUPS.map((key) => [key, rows.filter((r) => r.group.group === key).length]));
}

/* ───────────────────────── read models ───────────────────────── */

/**
 * Every flight the user may see: live ones first (earliest cut-off), then cancelled/completed.
 * @param {object} state @param {object} user @param {{ now?: number|string|Date }} [opts]
 */
export function listFlights(state, user, { now = Date.now() } = {}) {
  assertCan(user, 'flight:read');
  const ranks = new Map(forecast(state.flights, liveBags(state), now).map((f) => [f.id, f.priority_rank]));
  /** @type {any[]} */ const rows = scopeFilter(user, 'flights', state.flights)
    .filter((f) => !f.legacy)
    .map((f) => flightRow(state, f, { now, rank: ranks.get(f.id) ?? null }))
    .map((r) => ({ ...r, group: flightGroup(r, now) }));
  const ctx = outlookContext(state, ms(now));
  for (const r of rows) r.outlook = outlookFor(r, bagsOf(state, r.flight.id), ctx);
  const live = (r) => !['Cancelled', 'Completed'].includes(r.flight.status);
  return rows.sort((a, b) => Number(live(b)) - Number(live(a))
    || (live(a) ? ms(a.flight.cut_off_at || 0) - ms(b.flight.cut_off_at || 0) : ms(b.flight.cut_off_at || 0) - ms(a.flight.cut_off_at || 0))
    || String(a.flight.id).localeCompare(String(b.flight.id)));
}

/**
 * One flight in full: its bags (with traveler), trips, open exceptions and the window.
 * @param {object} state @param {string} flightId @param {object} user @param {{ now?: number|string|Date }} [opts]
 */
export function flightDetail(state, flightId, user, { now = Date.now() } = {}) {
  assertCan(user, 'flight:read');
  const flight = findFlight(state, flightId);
  const row = flightRow(state, flight, { now, rank: forecast(state.flights, liveBags(state), now).find((f) => f.id === flight.id)?.priority_rank ?? null });
  const bags = bagsOf(state, flight.id).map((b) => ({
    bag: b,
    traveler: (state.travelers || []).find((t) => t.id === b.traveler_id) || null,
    area: (state.collectionAreas || []).find((a) => a.id === b.collection_area_id) || null,
  })).sort((a, b) => idx(a.bag.status) - idx(b.bag.status) || String(a.bag.id).localeCompare(String(b.bag.id)));
  return {
    ...row,
    bags,
    trips: (state.trips || []).filter((t) => (t.bag_ids || []).some((id) => bags.some((x) => x.bag.id === id))),
    exceptions: (state.exceptions || []).filter((e) => e.flight_id === flight.id && OPEN_EXCEPTION_STATUSES.includes(e.status)),
    rebookedTo: flight.rebooked_to_flight_id ? (state.flights || []).find((f) => f.id === flight.rebooked_to_flight_id) || null : null,
  };
}

/**
 * The forecast board (docs/forecast-plan.md §3): the ranked list — flights **past their cut-off** with bags still to
 * move first, then cut-offs in the next 24 h — each with its stage counts, its worst time-rule alert and its
 * `outlook` (On time · At risk · Behind · Will miss cut-off). `level` is the outlook's: green · risk · amber · red.
 * Derived on every call; the same list gives every screen its P numbers.
 * @param {object} state @param {object} user @param {{ now?: number|string|Date }} [opts]
 */
export function forecastBoard(state, user, { now = Date.now() } = {}) {
  assertCan(user, 'flight:read');
  const t = ms(now);
  const visible = new Set(scopeFilter(user, 'flights', state.flights).map((f) => f.id));
  const ctx = outlookContext(state, t);
  return forecast(state.flights, liveBags(state), t)
    .filter((f) => visible.has(f.id))
    .map((f) => {
      const flight = findFlight(state, f.id);
      const row = flightRow(state, flight, { now: t, rank: f.priority_rank });
      const worst = row.alerts.find((a) => a.level === 'red') || row.alerts[0] || null;
      const outlook = outlookFor(row, bagsOf(state, flight.id), ctx);
      return { ...row, bagsToMove: f.bags_to_move, pastDue: f.past_due, worstAlert: worst, outlook, level: outlook.level };
    });
}

/**
 * Everything the Forecast page and the Window Monitor show (docs/forecast-plan.md §3, §5):
 * `pastDue` and `next24` (the ranked board, split), `toConfirm` (a provisional cut-off more than 24 h away: not
 * ranked, the times are a guess until Ops enters the real one), `laterCount` (other flights after the next 24 h)
 * and `summary` (how many of each outlook on the ranked board).
 * @param {object} state @param {object} user @param {{ now?: number|string|Date }} [opts]
 */
export function forecastSections(state, user, { now = Date.now() } = {}) {
  const t = ms(now);
  const board = forecastBoard(state, user, { now: t });
  const horizon = t + WINDOW.forecastHours * 3600e3;
  const later = scopeFilter(user, 'flights', state.flights)
    .filter((f) => !f.legacy && f.cut_off_at && !['Cancelled', 'Completed'].includes(f.status) && ms(f.cut_off_at) > horizon)
    .sort((a, b) => ms(a.cut_off_at) - ms(b.cut_off_at) || String(a.id).localeCompare(String(b.id)));
  const toConfirm = later.filter((f) => f.cut_off_provisional).map((f) => ({ ...flightRow(state, f, { now: t }), bagsToMove: bagsOf(state, f.id).filter((b) => !ACCOUNTED_STATUSES.includes(b.status)).length }));
  const count = (level) => board.filter((r) => r.level === level).length;
  return {
    pastDue: board.filter((r) => r.pastDue),
    next24: board.filter((r) => !r.pastDue),
    toConfirm,
    laterCount: later.length - toConfirm.length,
    summary: { red: count('red'), amber: count('amber'), risk: count('risk'), green: count('green') },
  };
}

/** Minutes until the forecast is stale (for the screens' "recomputed every 5 min" line). */
export const FORECAST_REFRESH_MIN = WINDOW.forecastRefreshMin;

/* ───────────────────────── create / update ───────────────────────── */

/** One flight number leaves once a day: a second row for the same code and date would split its bags. */
function assertDateFree(state, code, date, exceptId = null) {
  const twin = departuresOf(state, code).find((f) => f.flight_date === date && f.id !== exceptId);
  if (twin) throw new ServiceError('DUPLICATE', `Flight ${flightLabel(twin)} already exists.`);
}

/**
 * A new departure: a code that already exists is fine on another `flight_date` (default: the day of the cut-off).
 * Status "New" until the airline tag list is imported (Backend).
 * @param {object} state @param {{ code: string, airline_code: string, route?: string, flight_date?: string, cut_off_at: string|number|Date }} input @param {object} ctx
 */
export function createFlight(state, input, ctx) {
  assertCan(ctx.user, 'flight:create');
  const code = String(input?.code || '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (!/^[A-Z0-9]{2}\s?\d{1,4}$/.test(code)) throw new ServiceError('INVALID', 'A flight code looks like "SV 1821".');
  const airline = (state.airlines || []).find((a) => a.code === String(input?.airline_code || '').trim().toUpperCase());
  if (!airline) throw new ServiceError('NO_AIRLINE', 'Choose an airline from the airline policy table.');
  const cut = ms(input?.cut_off_at ?? NaN);
  if (!Number.isFinite(cut)) throw new ServiceError('INVALID', 'A baggage cut-off time is required.');
  if (cut <= ms(nowIso(ctx))) throw new ServiceError('INVALID', 'The baggage cut-off must be in the future.');

  const cutDay = riyadhDate(cut);
  const date = input?.flight_date ? parseFlightDate(input.flight_date) : cutDay;
  if (!date) throw new ServiceError('INVALID', 'That flight date is not a valid date.');
  const gap = daysBetween(cutDay, date);
  if (gap < 0 || gap > 1) throw new ServiceError('INVALID', 'The flight date must be the day of the baggage cut-off or the day after it.');
  assertDateFree(state, code, date);

  const id = departureId(state, code, date);
  return addFlight(state, { id, code, flight_date: date, airline_code: airline.code, route: String(input?.route || '').trim() || null, cut_off_at: new Date(cut).toISOString() },
    (flight) => `Cut-off ${flight.cut_off_at}. Import the airline tag list before check-in starts.`, ctx);
}

/** The one writer of a new Flight row: the flight, the audit entry and the notice. */
function addFlight(state, fields, noticeBody, ctx) {
  const flight = makeFlight({ ...fields, status: 'New' });
  state.flights.push(flight);
  audit(state, ctx, { action: 'flight.create', entity: 'Flight', entityId: flight.id, after: { code: flight.code, flight_date: flight.flight_date, cut_off_at: flight.cut_off_at } });
  notify(state, { role_list: [ROLE.BACKEND, ROLE.OPS_MANAGER, ROLE.WINDOW_MONITOR], title: `New flight ${flightLabel(flight)}`, body: noticeBody(flight) }, ctx);
  return { flight };
}

/** A flight made from an imported file gets this cut-off until Ops enters the real one. */
export const PROVISIONAL_CUTOFF_HOURS = 48;

export { canonicalFlightCode };

const isPilgrim = (t) => !t.legacy;
const refsOf = (t) => [t.nusuk, t.airline].filter((r) => r?.flight_code);
/** Without a date, a pilgrim already on a departure of that number means that one. */
const alreadyOn = (state, t, ref) => {
  const on = t?.flight_id ? (state.flights || []).find((f) => f.id === t.flight_id) : null;
  return on && !ref.flight_date && canonicalFlightCode(on.code) === canonicalFlightCode(ref.flight_code) ? on : null;
};

/** The cut-off an import guesses until Ops enters the real one: noon of the flight date (its last minute, if that is today). */
function guessCutOff(date, now) {
  if (!date) return new Date(ms(now) + PROVISIONAL_CUTOFF_HOURS * 3600e3).toISOString();
  return riyadhInstant(date, date === riyadhDate(now) ? '23:59' : '12:00');
}

/**
 * Checks the flight cells of a file before anything is saved, and returns them as `{ flight_code, flight_date }`.
 * Refused, naming the line: a date that cannot be read, a day that is over (unless Check In has that departure), and a
 * flight with no date when several departures of it are ahead. Pilgrims must never land on the wrong day's flight.
 * @param {any} state @param {{ line: number, flight: any, flight_date: any, pilgrim?: any }[]} rows @param {string} what the file's name
 */
export function readFlightCells(state, rows, what, ctx) {
  const now = nowIso(ctx);
  const inFile = rows.map((r) => ({ code: canonicalFlightCode(r.flight), date: parseFlightDate(r.flight_date) })).filter((r) => r.code && r.date);
  return rows.map(({ line, flight, flight_date: rawDate, pilgrim }) => {
    const where = `${what} file, line ${line}`;
    const date = parseFlightDate(rawDate);
    if (!date && String(rawDate ?? '').trim()) throw new ServiceError('BAD_ROW', `${where}: "${rawDate}" is not a flight date. Write it as YYYY-MM-DD, for example ${riyadhDate(now)}.`);
    const ref = { flight_code: canonicalFlightCode(flight) || flight, flight_date: date || null };
    const found = findDeparture(state, ref, now);
    if (date && date < riyadhDate(now) && !found.flight) throw new ServiceError('BAD_ROW', `${where}: ${ref.flight_code} on ${date} is in the past.`);
    const dates = date ? [] : [...new Set([
      ...(found.flight ? [found.flight] : found.ambiguous).filter((f) => !f.flight_date_provisional).map((f) => f.flight_date),
      ...inFile.filter((r) => r.code === ref.flight_code).map((r) => r.date),
    ])].filter(Boolean).sort();
    if ((dates.length > 1 || found.ambiguous.length) && !alreadyOn(state, pilgrim, ref)) {
      throw new ServiceError('AMBIGUOUS_FLIGHT', `${where}: ${ref.flight_code} flies on ${[...new Set([...dates, ...found.ambiguous.map((f) => f.flight_date)])].filter(Boolean).sort().map(shortDate).join(', ')}. Add a flight_date column (YYYY-MM-DD) to say which one.`);
    }
    return ref;
  });
}

/**
 * Creates the departures that imported pilgrim records name and Check In does not have yet, then puts each pilgrim on
 * the right one. A departure is code + date. The airline is the first two characters of the code and must be in the
 * airline policy; the cut-off is provisional, for Ops to correct, and so is the date when the file gave none (the
 * first file that has one corrects it). A system step of an import — the caller has checked its own permission — so it
 * does not need Ops' `flight:create`.
 * @param {{ flight_code: string, flight_date?: string|null, pilgrim?: any }[]} refs the flights of the file being imported (pilgrims already held are looked at too)
 * @returns {{ created: string[], unknownAirlines: string[], unscheduled: string[], moved: string[], stuck: string[] }} `unscheduled` = departures named but not in
 *   Ops' schedule (their pilgrims wait); `moved` = pilgrims put on
 *   another departure; `stuck` = pilgrims whose sources now name another one but whose collection has already started
 */
export function createFlightsNamedByImport(state, refs, ctx) {
  const now = nowIso(ctx);
  const pilgrims = (state.travelers || []).filter(isPilgrim);
  const wanted = [
    ...(refs || []).filter((r) => !alreadyOn(state, r.pilgrim, r)),
    ...pilgrims.filter((t) => !t.flight_id).flatMap(refsOf),
  ].map((r) => ({ flight_code: canonicalFlightCode(r.flight_code), flight_date: r.flight_date || null })).filter((r) => r.flight_code)
    // dated ones first (earliest first), so that a record without a date finds them instead of making its own
    .sort((a, b) => String(a.flight_date || '9999').localeCompare(String(b.flight_date || '9999')));
  const created = [];
  const unknownAirlines = new Set();
  const unscheduled = new Set();
  for (const ref of wanted) {
    const { flight_code: code, flight_date: date } = ref;
    const found = findDeparture(state, ref, now);
    if (found.flight || found.ambiguous.length) continue;
    const airline = code.slice(0, 2);
    if (!(state.airlines || []).some((a) => a.code === airline)) { unknownAirlines.add(airline); continue; }
    if (date && date < riyadhDate(now)) continue;
    const guessed = date ? departuresOf(state, code).find((f) => f.flight_date_provisional && !['Cancelled', 'Completed'].includes(f.status)) : null;
    if (guessed) { confirmDate(state, guessed, date, ctx); continue; }
    if (scheduleRequired()) { unscheduled.add(flightLabel({ code, flight_date: date })); continue; }
    const { flight } = addFlight(state, {
      id: departureId(state, code, date), code, airline_code: airline, route: null, flight_date: date, flight_date_provisional: !date,
      cut_off_provisional: true, cut_off_at: guessCutOff(date, now),
    }, (f) => `Created from an imported file. The cut-off (${f.cut_off_at}) is provisional — set the real one.`, ctx);
    created.push(flightLabel(flight));
  }

  const moved = [];
  const stuck = [];
  for (const t of pilgrims) {
    const sources = refsOf(t);
    if (!t.flight_id) {
      const flight = [...sources].sort((a, b) => Number(!a.flight_date) - Number(!b.flight_date)).map((r) => findDeparture(state, r, now).flight).find(Boolean);
      if (flight) Object.assign(t, { flight_id: flight.id, airline_code: flight.airline_code });
      continue;
    }
    // Already on a flight: only a source that gives a date, and that no other source contradicts, can move them.
    const dated = sources.find((r) => r.flight_date);
    if (!dated || t.previous_flight_id || (t.mismatch_resolved?.fields || []).includes('flight') || !sources.every((r) => sameDeparture(r, dated))) continue;
    const { flight } = findDeparture(state, dated, now);
    if (!flight || flight.id === t.flight_id) continue;
    (moveToDeparture(state, t, flight, ctx) ? moved : stuck).push(t.name);
  }
  if (stuck.length) {
    notify(state, {
      role: ROLE.OPS_MANAGER, severity: 'warning', title: `${stuck.length} pilgrim(s) named on another flight date`,
      body: `Their collection had already started, so they stay on their first flight: ${stuck.join(', ')}.`,
    }, ctx);
  }
  for (const label of unscheduled) {
    const title = `Flight not in the schedule: ${label}`;
    if ((state.notifications || []).some((n) => n.title === title && !n.read)) continue;
    const waiting = pilgrims.filter((t) => !t.flight_id && refsOf(t).some((r) => flightLabel({ code: canonicalFlightCode(r.flight_code), flight_date: r.flight_date || null }) === label)).length;
    notify(state, {
      role: ROLE.OPS_MANAGER, severity: 'warning', title, link: '#/',
      body: `${waiting} pilgrim(s) imported by Backend are on ${label}, which is not in the flight schedule. They wait until you upload the airline's schedule with it (Flights → Import flight schedule).`,
    }, ctx);
  }
  return { created, unknownAirlines: [...unknownAirlines], unscheduled: [...unscheduled], moved, stuck };
}

/** Flights come only from the schedule Ops uploads (`getConfig().flightsFromSchedule`, on by default). */
export const scheduleRequired = () => /** @type {any} */ (getConfig()).flightsFromSchedule !== false;

export const SCHEDULE_COLUMNS = Object.freeze(['flight', 'flight_date', 'departure_time', 'baggage_cutoff_time', 'airport', 'destination']);
const SCHEDULE_OPTIONAL = ['airport', 'destination'];
/** The route as every screen shows it: "JED → CGK", or only "CGK" when the file names no airport. */
const routeTo = (from, to) => (from ? `${from} → ${to}` : to);
const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** "HH:MM" on the flight date, or "YYYY-MM-DD HH:MM". A cut-off later than the departure on the same day is the day before. */
function scheduleTime(raw, date) {
  const v = String(raw ?? '').trim().replace('T', ' ');
  const full = v.match(/^(\d{4}-\d{2}-\d{2})\s+(\d{1,2}:\d{2})$/);
  const [day, time] = full ? [parseFlightDate(full[1]), full[2]] : [date, v];
  if (!day || !HHMM.test(time)) return null;
  return riyadhInstant(day, time.padStart(5, '0'));
}

/**
 * Ops uploads the airline's flight schedule (CSV: flight, flight_date, departure_time, baggage_cutoff_time, airport, destination):
 * the only way flights are made from a file. Every line is checked before anything is saved; one wrong line refuses
 * the file, naming it. A departure that exists (code + date) is updated: its cut-off through `updateFlight`, so the
 * window and its notices follow; a cancelled or closed one is left alone. A departure an older import guessed the date
 * of is confirmed. Pilgrims Backend imported for a flight that was not in the schedule are linked to it at once.
 * Times are Riyadh time.
 * @returns {{ rows: number, created: string[], updated: string[], unchanged: string[], skipped: string[], linked: number }}
 */
export function importFlightSchedule(state, csv, ctx) {
  assertCan(ctx.user, 'flight:create');
  assertCan(ctx.user, 'flight:update');
  const { header, rows } = parseCsv(String(csv || ''));
  if (!rows.length) throw new ServiceError('EMPTY_FILE', 'The file has no rows.');
  const need = SCHEDULE_COLUMNS.filter((c) => !SCHEDULE_OPTIONAL.includes(c) && !header.includes(c));
  if (need.length) throw new ServiceError('BAD_HEADER', `The flight schedule needs the columns: ${SCHEDULE_COLUMNS.join(', ')} (airport and destination are optional). Missing: ${need.join(', ')}.`);
  const now = nowIso(ctx);
  const today = riyadhDate(now);
  const seen = new Set();
  const plan = rows.map(({ line, cells }) => {
    const bad = (why) => { throw new ServiceError('BAD_ROW', `Flight schedule, line ${line}: ${why}`); };
    const code = canonicalFlightCode(cells.flight);
    if (!code || !/^[A-Z0-9]{2} \d{1,4}$/.test(code)) bad(`"${cells.flight || ''}" is not a flight number like "SV 1821".`);
    const airline = (state.airlines || []).find((a) => a.code === code.slice(0, 2));
    if (!airline) bad(`airline ${code.slice(0, 2)} is not in the airline policy. Ask System Admin to add it first.`);
    const date = parseFlightDate(cells.flight_date);
    if (!date) bad(`"${cells.flight_date || ''}" is not a flight date. Write it as YYYY-MM-DD.`);
    if (date < today) bad(`${code} on ${date} is in the past.`);
    const key = `${code}|${date}`;
    if (seen.has(key)) bad(`${code} on ${date} is on two lines.`);
    seen.add(key);
    const departure = scheduleTime(cells.departure_time, date);
    if (!departure) bad(`"${cells.departure_time || ''}" is not a departure time. Write it as HH:MM (24 h, Riyadh time).`);
    let cutOff = scheduleTime(cells.baggage_cutoff_time, date);
    if (!cutOff) bad(`"${cells.baggage_cutoff_time || ''}" is not a baggage cut-off time. Write it as HH:MM (24 h, Riyadh time).`);
    if (!/\d{4}-/.test(String(cells.baggage_cutoff_time)) && ms(cutOff) >= ms(departure)) cutOff = new Date(ms(cutOff) - 24 * 3600e3).toISOString();
    if (ms(cutOff) >= ms(departure)) bad('the baggage cut-off must be before the departure.');
    const raw = String(cells.airport || '').trim().toUpperCase();
    const airport = raw ? (state.airports || []).find((a) => a.id === raw || String(a.code).toUpperCase() === raw) : null;
    if (raw && !airport) bad(`airport ${raw} is not known. Use ${(state.airports || []).map((a) => a.code).join(' or ')}.`);
    const to = String(cells.destination || '').trim().toUpperCase();
    if (to && !/^[A-Z]{3}$/.test(to)) bad(`"${cells.destination}" is not a destination. Write the airport's three letters, like CGK.`);
    if (to && to === String(airport?.code || '').toUpperCase()) bad(`the destination ${to} is the airport it leaves from.`);
    const { flight } = findDeparture(state, { flight_code: code, flight_date: date }, now);
    const guessed = flight ? null : departuresOf(state, code).find((f) => f.flight_date_provisional && !['Cancelled', 'Completed'].includes(f.status)) || null;
    const target = flight || guessed;
    if (!target && ms(cutOff) <= ms(now)) bad(`the baggage cut-off of ${code} on ${date} has already passed.`);
    return { code, date, airline, departure, cutOff, airport, to, flight: target };
  });

  const out = { rows: rows.length, created: [], updated: [], unchanged: [], skipped: [], linked: 0 };
  for (const p of plan) {
    if (p.flight && ['Cancelled', 'Completed'].includes(p.flight.status)) { out.skipped.push(flightLabel(p.flight)); continue; }
    if (p.flight) {
      const f = p.flight;
      const patch = {};
      if (f.flight_date !== p.date) patch.flight_date = p.date;
      if (f.cut_off_at !== p.cutOff || f.cut_off_provisional) patch.cut_off_at = p.cutOff;
      // The destination alone never goes through updateFlight: a file without one leaves the route as it is.
      const from = p.airport?.code || (state.airports || []).find((a) => a.id === f.airport_id)?.code;
      const route = p.to && destinationOf(f) !== p.to ? routeTo(from, p.to) : f.route;
      const changed = Object.keys(patch).length || f.route !== route || f.departure_at !== p.departure || (p.airport && f.airport_id !== p.airport.id);
      if (Object.keys(patch).length && ms(p.cutOff) > ms(now)) updateFlight(state, f.id, patch, { ...ctx, note: 'Flight schedule upload' });
      f.departure_at = p.departure;
      f.route = route;
      if (p.airport) f.airport_id = p.airport.id;
      f.from_schedule = true;
      (changed ? out.updated : out.unchanged).push(flightLabel(f));
      continue;
    }
    const { flight } = addFlight(state, {
      id: departureId(state, p.code, p.date), code: p.code, airline_code: p.airline.code, route: p.to ? routeTo(p.airport?.code, p.to) : null, flight_date: p.date, cut_off_at: p.cutOff,
    }, (f) => `From the airline's flight schedule. Departure ${p.departure}, baggage cut-off ${f.cut_off_at}.`, ctx);
    Object.assign(flight, { departure_at: p.departure, airport_id: p.airport?.id ?? null, from_schedule: true });
    out.created.push(flightLabel(flight));
  }
  const before = (state.travelers || []).filter((t) => !t.legacy && !t.flight_id).length;
  createFlightsNamedByImport(state, [], ctx);
  out.linked = before - (state.travelers || []).filter((t) => !t.legacy && !t.flight_id).length;
  if (out.created.length || out.updated.length || out.linked) {
    notify(state, {
      role: ROLE.BACKEND, title: 'Flight schedule uploaded',
      body: `${out.created.length} new flight(s)${out.created.length ? ` (${out.created.join(', ')})` : ''}, ${out.updated.length} updated.${out.linked ? ` ${out.linked} pilgrim(s) who were waiting for their flight are now on it: verify them.` : ''}`,
    }, ctx);
  }
  audit(state, ctx, { action: 'flight.schedule_import', entity: 'Flight', entityId: 'schedule', after: { rows: out.rows, created: out.created.length, updated: out.updated.length, skipped: out.skipped.length, linked: out.linked } });
  return out;
}

/** An import guessed this departure's date; now a file gives it. The guessed cut-off follows. */
function confirmDate(state, flight, date, ctx) {
  const before = { flight_date: flight.flight_date, cut_off_at: flight.cut_off_at };
  const cut = flight.cut_off_provisional ? guessCutOff(date, nowIso(ctx)) : flight.cut_off_at;
  Object.assign(flight, { flight_date: date, flight_date_provisional: false, cut_off_at: cut, window_start_at: makeFlight({ cut_off_at: cut }).window_start_at });
  audit(state, ctx, { action: 'flight.date_from_import', entity: 'Flight', entityId: flight.id, before, after: { flight_date: date, cut_off_at: cut } });
}

/**
 * Put a pilgrim on another departure. Only before their bags exist: bags carry the flight, its tags and its visit.
 * The data was checked for the old date, so Backend verifies it again.
 * @returns {boolean} false = their collection has started, nothing changed
 */
export function moveToDeparture(state, t, flight, ctx) {
  const started = liveBags(state).some((b) => b.traveler_id === t.id)
    || (state.collectionAssignments || []).some((a) => a.traveler_id === t.id && a.status !== 'Cancelled');
  if (started) return false;
  const before = { flight_id: t.flight_id };
  Object.assign(t, {
    flight_id: flight.id, airline_code: flight.airline_code, data_verified: false,
    boarding_pass_no: t.airline?.boarding_pass_no ?? t.boarding_pass_no, boarding_pass_verified: false, boarding_pass_flag: null,
  });
  audit(state, ctx, { action: 'traveler.move_flight', entity: 'Traveler', entityId: t.id, before, after: { flight_id: flight.id } });
  return true;
}

/**
 * Correct a flight's route or cut-off. Moving the cut-off moves the whole 12 h window at once (collection has no
 * booked times to go stale); if the new window has already closed on collections still to do, Check-in and Ops are told.
 * @param {object} state @param {string} flightId @param {{ route?: string, flight_date?: string, cut_off_at?: string|number|Date }} patch @param {object} ctx
 */
export function updateFlight(state, flightId, patch, ctx) {
  assertCan(ctx.user, 'flight:update');
  const flight = findFlight(state, flightId);
  if (['Cancelled', 'Completed'].includes(flight.status)) throw new ServiceError('FLIGHT_CLOSED', `${flightLabel(flight)} is ${flight.status} — it can no longer be edited.`);
  const before = { route: flight.route, flight_date: flight.flight_date, cut_off_at: flight.cut_off_at };
  // Everything is checked before anything changes: a refused edit must leave the flight as it was.
  const newCut = patch?.cut_off_at !== undefined ? ms(patch.cut_off_at) : null;
  if (newCut !== null && !Number.isFinite(newCut)) throw new ServiceError('INVALID', 'That cut-off time is not a valid date.');
  if (newCut !== null && newCut <= ms(nowIso(ctx))) throw new ServiceError('INVALID', 'The baggage cut-off must be in the future.');
  const cutDay = riyadhDate(newCut ?? flight.cut_off_at ?? nowIso(ctx));
  // A real cut-off settles a guessed date as well. A date somebody gave stays: a delay moves the cut-off, not the date.
  const date = patch?.flight_date !== undefined ? parseFlightDate(patch.flight_date) : (newCut !== null && flight.flight_date_provisional ? cutDay : flight.flight_date);
  if (patch?.flight_date !== undefined && !date) throw new ServiceError('INVALID', 'That flight date is not a valid date.');
  if (date !== flight.flight_date) {
    if (daysBetween(cutDay, date) > 1) throw new ServiceError('INVALID', 'The flight date cannot be more than one day after the baggage cut-off. Change the cut-off too.');
    assertDateFree(state, flight.code, date, flight.id);
    if (flight.flight_date && !flight.flight_date_provisional) flight.former_dates = [...new Set([...(flight.former_dates || []), flight.flight_date])];
    flight.flight_date = date;
  }
  if (patch?.flight_date !== undefined || newCut !== null) flight.flight_date_provisional = false;
  if (patch?.route !== undefined) flight.route = String(patch.route || '').trim() || null;

  let pastWindow = 0;
  if (newCut !== null) {
    const next = makeFlight({ ...flight, cut_off_at: new Date(newCut).toISOString() });
    flight.cut_off_at = next.cut_off_at;
    flight.window_start_at = next.window_start_at;
    flight.cut_off_provisional = false; // Ops has given the real time

    if (!collectionOpen(flight.cut_off_at, nowIso(ctx))) {
      pastWindow = (state.collectionAssignments || []).filter((x) => x.flight_id === flight.id && PRE_COLLECTION_ASSIGNMENT_STATUSES.includes(x.status)).length;
    }
    if (pastWindow) {
      notify(state, {
        role_list: [ROLE.CHECKIN, ROLE.OPS_MANAGER], severity: 'warning',
        title: `${flightLabel(flight)}: ${pastWindow} collection(s) past the collection window`,
        body: 'The cut-off moved and residence collection should already be finished.',
      }, ctx);
    }
  }
  audit(state, ctx, { action: 'flight.update', entity: 'Flight', entityId: flight.id, before, after: { route: flight.route, flight_date: flight.flight_date, cut_off_at: flight.cut_off_at }, note: ctx.note });
  return { flight, collectionsPastWindow: pastWindow };
}

/**
 * The two typed boxes of the departure update. They decide nothing, so a cancelled or closed flight takes them too.
 * @param {object} state @param {string} flightId @param {{ dutyManager?: string, remarks?: string }} notes @param {object} ctx
 */
export function setFlightNotes(state, flightId, notes, ctx) {
  assertCan(ctx.user, 'flight:update');
  const flight = findFlight(state, flightId);
  const clean = (v, max) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max) || null;
  const before = { duty_manager: flight.duty_manager ?? null, remarks: flight.remarks ?? null };
  const after = { duty_manager: clean(notes?.dutyManager, 60), remarks: clean(notes?.remarks, 200) };
  if (after.duty_manager === before.duty_manager && after.remarks === before.remarks) return flight;
  Object.assign(flight, after);
  audit(state, ctx, { action: 'flight.notes', entity: 'Flight', entityId: flight.id, before, after });
  return flight;
}

/* ───────────────────────── cancel ───────────────────────── */

/**
 * Cancel a flight: stop every collection that has not happened yet, and tell everyone.
 * Bags already in the line are NOT moved here — they appear in the Warehouse Manager's
 * holding queue (and the Airport Coordinator's) to be physically racked.
 * @param {object} state @param {string} flightId @param {{ reason: string }} input @param {object} ctx
 */
export function cancelFlight(state, flightId, input, ctx) {
  assertCan(ctx.user, 'flight:cancel');
  const flight = findFlight(state, flightId);
  if (flight.status === 'Cancelled') throw new ServiceError('ALREADY_CANCELLED', `${flightLabel(flight)} is already cancelled.`);
  if (flight.status === 'Completed') throw new ServiceError('FLIGHT_CLOSED', `${flightLabel(flight)} is closed — it cannot be cancelled.`);
  const reason = String(input?.reason || '').trim();
  if (reason.length < 4) throw new ServiceError('REASON_REQUIRED', 'Record why the flight was cancelled.');

  const at = nowIso(ctx);
  const before = { status: flight.status };
  flight.status = 'Cancelled';
  flight.cancelled_at = at;
  flight.cancel_reason = reason;

  // 1. Call off the collections that have not happened yet (we do not drive out for a cancelled flight).
  const cancelledAssignments = [];
  for (const a of (state.collectionAssignments || []).filter((x) => x.flight_id === flight.id && PRE_COLLECTION_ASSIGNMENT_STATUSES.includes(x.status))) {
    a.status = 'Cancelled';
    a.cancel_reason = `Flight cancelled: ${reason}`;
    a.cancelled_at = at;
    cancelledAssignments.push(a.id);
  }

  // 2. Where the bags are now decides who has to act.
  const bags = bagsOf(state, flight.id);
  const groups = bagGroups(bags);
  const toHold = bags.filter((b) => idx(b.status) >= idx('Checked-in') && idx(b.status) <= idx('Received at Airport'));
  const byWarehouse = [...new Set(toHold.filter((b) => idx(b.status) < idx('Received at Airport')).map((b) => b.warehouse_id).filter(Boolean))];
  const byAirport = [...new Set(toHold.filter((b) => b.status === 'Received at Airport').map((b) => b.airport_id).filter(Boolean))];

  // 3. Fan-out: every operational role, then every affected traveler (in-app + simulated SMS).
  notify(state, {
    role_list: OPERATIONAL_ROLES, severity: 'critical',
    title: `Flight ${flightLabel(flight)} cancelled`,
    body: `${reason} — ${toHold.length} bag(s) to move to holding, ${cancelledAssignments.length} collection(s) called off, ${groups.withTraveler} bag(s) still with travelers.`,
  }, ctx);
  const travelers = (state.travelers || []).filter((t) => t.flight_id === flight.id || bags.some((b) => b.traveler_id === t.id));
  for (const t of travelers) {
    notify(state, {
      traveler_id: t.id, severity: 'critical',
      title: `Flight ${flightLabel(flight)} cancelled`,
      body: bags.some((b) => b.traveler_id === t.id && idx(b.status) >= idx('Checked-in'))
        ? 'Your bags are held safely in our warehouse. We will contact you about your new flight.'
        : 'Keep your bags with you. We will contact you about your new flight.',
    }, ctx);
    integrations().sms.send(state, { traveler_id: t.id, text: `Check In: flight ${flightLabel(flight)} was cancelled. ${reason}` }, ctx);
  }

  audit(state, ctx, {
    action: 'flight.cancel', entity: 'Flight', entityId: flight.id, before,
    after: { status: flight.status, reason, assignments_cancelled: cancelledAssignments.length, bags_to_hold: toHold.length },
    note: reason,
  });
  return {
    flight,
    assignmentsCancelled: cancelledAssignments,
    bagsToHold: toHold.map((b) => b.id),
    bagsWithTraveler: groups.withTraveler,
    bagsGone: groups.loaded,
    warehouses: byWarehouse,
    airports: byAirport,
    travelersNotified: travelers.length,
  };
}

/* ───────────────────────── rebook ───────────────────────── */

/**
 * Move held bags onto another flight. Each bag goes to "Rebooked" and needs a NEW tag from
 * Backend (bagService.retagRebooked) before the Warehouse Manager can release it to loading.
 * A traveler whose every bag on the old flight moved to the same new flight is moved with them.
 * @param {object} state @param {{ bagIds: string[], newFlightId: string }} input @param {object} ctx
 * @returns {{ rebooked: string[], skipped: {bag_id:string, reason:string}[], travelersMoved: string[], flight: object }}
 */
export function rebookBags(state, input, ctx) {
  assertCan(ctx.user, 'flight:rebook');
  const ids = [...new Set(input?.bagIds || [])];
  if (!ids.length) throw new ServiceError('NOTHING_SELECTED', 'Select the bags to rebook.');
  const target = findFlight(state, input?.newFlightId);
  if (target.status === 'Cancelled') throw new ServiceError('FLIGHT_CANCELLED', `${flightLabel(target)} is cancelled — pick another flight.`);
  if (target.status === 'Completed') throw new ServiceError('FLIGHT_CLOSED', `${flightLabel(target)} is closed — pick another flight.`);

  const fromFlightIds = new Set();
  const rebooked = [];
  const skipped = /** @type {{bag_id:string, reason:string}[]} */ ([]);
  for (const id of ids) {
    const was = (state.bags || []).find((b) => b.id === id)?.flight_id ?? null;
    try {
      markRebooked(state, id, target.id, { user: ctx.user, now: ctx.now, note: `Rebooked to ${flightLabel(target)}` });
      rebooked.push(id);
      if (was) fromFlightIds.add(was);
    } catch (err) { skipped.push({ bag_id: id, reason: err.message }); }
  }
  if (!rebooked.length) throw new ServiceError('NOTHING_REBOOKED', skipped[0]?.reason || 'None of those bags could be rebooked.');

  // The traveler follows their bags only when every bag they had on the old flight moved (one refused or handed back stays behind).
  const travelersMoved = [];
  for (const t of state.travelers || []) {
    const theirs = liveBags(state).filter((b) => b.traveler_id === t.id && !LEFT_BEHIND_STATUSES.includes(b.status));
    if (!theirs.length || !theirs.some((b) => rebooked.includes(b.id))) continue;
    if (theirs.every((b) => b.flight_id === target.id)) {
      if (t.flight_id !== target.id) {
        t.previous_flight_id = t.flight_id;
        t.flight_id = target.id;
        travelersMoved.push(t.id);
      }
      notify(state, { traveler_id: t.id, title: `Rebooked to ${flightLabel(target)}`, body: 'Your bags are being re-tagged for the new flight.' }, ctx);
      integrations().sms.send(state, { traveler_id: t.id, text: `Check In: your bags are rebooked to ${flightLabel(target)}.` }, ctx);
    }
  }
  // When a whole cancelled flight has moved to one target, record where it went.
  for (const fid of fromFlightIds) {
    const from = (state.flights || []).find((f) => f.id === fid);
    if (!from || from.status !== 'Cancelled') continue;
    const left = bagsOf(state, fid).filter((b) => b.status === SIDE_STATUSES.HELD).length;
    if (!left) from.rebooked_to_flight_id = target.id;
  }
  notify(state, {
    role_list: [ROLE.BACKEND, ROLE.WAREHOUSE_MANAGER], severity: 'warning',
    title: `${rebooked.length} bag(s) rebooked to ${flightLabel(target)}`,
    body: 'Each bag needs a NEW tag from Backend before it can be released back to loading.',
  }, ctx);
  audit(state, ctx, { action: 'flight.rebook', entity: 'Flight', entityId: target.id, after: { bags: rebooked.length, skipped: skipped.length, travelers: travelersMoved.length } });
  return { rebooked, skipped, travelersMoved, flight: target };
}

/* ───────────────────────── closure ───────────────────────── */

/**
 * Can this flight be closed? Every bag must be accounted for (on the aircraft, held, rebooked or
 * returned) and no High/Critical exception may still be open. Lower-severity exceptions are
 * listed as warnings — they do not block a closure. A Prohibited Item exception never blocks one: the warehouse
 * handles the item without waiting for Ops (owner's request); one left open from before is only a warning.
 * @param {object} state @param {string} flightId @param {object} user @param {{ now?: number|string|Date }} [opts]
 */
export function closureChecklist(state, flightId, user, { now = Date.now() } = {}) {
  assertCan(user, 'flight:read');
  const flight = findFlight(state, flightId);
  const bags = bagsOf(state, flight.id);
  const counts = bagGroups(bags);
  const outstanding = bags.filter((b) => !ACCOUNTED_STATUSES.includes(b.status))
    .map((b) => ({ bag: b, traveler: (state.travelers || []).find((t) => t.id === b.traveler_id) || null }));
  const open = (state.exceptions || []).filter((e) => e.flight_id === flight.id && OPEN_EXCEPTION_STATUSES.includes(e.status));
  // Prohibited items are the Warehouse Manager's to handle, never Ops' to resolve (owner's request): an old one left open is a warning.
  const blocking = open.filter((e) => ['High', 'Critical'].includes(e.severity) && e.type !== 'Prohibited Item');
  const blockers = [];
  if (flight.status === 'Completed') blockers.push(`${flightLabel(flight)} is already closed.`);
  if (outstanding.length) blockers.push(`${outstanding.length} bag(s) are not accounted for.`);
  if (blocking.length) blockers.push(`${blocking.length} High/Critical exception(s) are still open.`);
  return {
    flight, counts, outstanding, exceptions: open, blockingExceptions: blocking,
    warnings: open.filter((e) => !blocking.includes(e)),
    alerts: computeAlerts(now, flight, bags),
    canClose: blockers.length === 0,
    blockers,
  };
}

/**
 * Close a flight (status "Completed"). Refuses while the checklist has blockers.
 * @param {object} state @param {string} flightId @param {{ note?: string }} input @param {object} ctx
 */
export function closeFlight(state, flightId, input, ctx) {
  assertCan(ctx.user, 'flight:close');
  const check = closureChecklist(state, flightId, ctx.user, { now: ctx.now ?? Date.now() });
  if (!check.canClose) throw new ServiceError('NOT_CLOSEABLE', check.blockers.join(' '));
  const flight = check.flight;
  const before = { status: flight.status };
  flight.status = 'Completed';
  flight.completed_at = nowIso(ctx);
  flight.closure_note = String(input?.note || '').trim() || null;
  notify(state, {
    role_list: OPERATIONAL_ROLES,
    title: `Flight ${flightLabel(flight)} closed`,
    body: `${check.counts.loaded} bag(s) on the aircraft, ${check.counts.held + check.counts.rebooked + check.counts.returned + check.counts.refused} accounted for otherwise.`,
  }, ctx);
  audit(state, ctx, { action: 'flight.close', entity: 'Flight', entityId: flight.id, before, after: { status: flight.status, counts: check.counts }, note: flight.closure_note });
  return { flight, counts: check.counts };
}

/** Flights already closed, newest first (the Closure screen's history). */
export function closedFlights(state, user) {
  assertCan(user, 'flight:read');
  return scopeFilter(user, 'flights', state.flights)
    .filter((f) => f.status === 'Completed')
    .sort((a, b) => String(b.completed_at || '').localeCompare(String(a.completed_at || '')));
}
