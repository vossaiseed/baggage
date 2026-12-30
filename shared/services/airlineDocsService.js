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
import { postSystem } from './airlineMessageService.js';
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
export const leadHours = () => Number(/** @type {any} */ (getConfig()).airlineDocs?.leadHours ?? getConfig().airlineDocsLeadHours) || 48;
/** Hours before the cut-off the airline is reminded (72) and Ops is asked to call it (36). */
export const remindHours = () => Number(getConfig().airlineDocs?.remindHours) || 72;
export const escalateHours = () => Number(getConfig().airlineDocs?.escalateHours) || 36;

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
    const have = onFile(state, flight);
    const exp = expectedDocs(state, flight.id);
    const full = (x) => !!x && x.boarding_passes >= exp.boardingPasses && x.tags >= exp.tags;
    // On time = complete before the deadline, not merely begun. Once complete it stays so: an extra bag's tag weeks
    // later does not make the airline late. (Records from before `completed_at` that were complete keep their date.)
    const completed_at = before?.completed_at || (full(before) ? before.received_at : full(have) ? now : null);
    const late = !!dueAt && ms(completed_at || now) > ms(dueAt);
    flight.airline_docs = { first_received_at: before?.first_received_at || now, received_at: now, received_by: ctx.user.id, ...have, completed_at, due_at: dueAt, late, note: null };
    const row = docsRow(state, flight, ctx.now ?? Date.now());
    const short = row.status === 'short';
    const counts = `${flight.airline_docs.boarding_passes} of ${row.expected.boardingPasses} boarding pass(es), ${flight.airline_docs.tags} of ${row.expected.tags} bag tag(s)`;
    notify(state, {
      role_list: short ? TOLD : [ROLE.OPS_MANAGER], // a full file tells Ops only
      link: '#/', severity: short || late ? 'warning' : 'info',
      title: `${short ? 'Airline documents short' : 'Airline documents received'}: ${flightLabel(flight)}`,
      body: `The airline's file brought ${counts}${late ? ', after the 48 h deadline' : ''}.${short ? ' The rest are still to come.' : ''}`,
    }, ctx);
    if (short) {
      tellAirline(state, flight, { severity: late ? 'warning' : 'info', title: `Documents still missing: ${flightLabel(flight)}`,
        body: `Received so far: ${counts}. Open the flight to see who is missing${dueAt ? `, and send the rest by ${when(dueAt)} (Riyadh time)` : ''}.` }, ctx);
    }
    if (completed_at === now) postSystem(state, flight, { title: `Documents complete: ${flightLabel(flight)}`, text: `Received: ${counts}${late ? `, after the ${leadHours()} h deadline` : ''}.` }, ctx);
    labels.push(flightLabel(flight));
  }
  audit(state, ctx, { action: 'airline_docs.import', entity: 'AirlineDocs', entityId: labels.join(', ') || '—', after: { rows: rows.length, accepted: fresh.length, already, rejected: rejected.length, tagged } });
  return { rows: rows.length, accepted: fresh.length, already, rejected, flights: labels, tagged };
}

/* ─────────────────────────────── the follow-up timeline (docs/airline-portal-plan.md §8) ───────────────────────────────
 * Every step is sent once per flight and cut-off (moving the cut-off can send them again), never on a provisional cut-off,
 * a cancelled or a completed flight. A step that fires marks the earlier ones done, so a flight first seen late gets the
 * latest message only, never three at once. The messages to the airline name its code, so only its accounts see them.
 *   added to the schedule → the airline: when its documents are due
 *   cut-off − 72 h, something missing → the airline: what is missing
 *   cut-off − 48 h, nothing received → Ops, Backend and the airline (warnMissingAirlineDocs)
 *   cut-off − 48 h, received but short → Ops, Backend and the airline
 *   cut-off − 36 h, still not complete → Ops (a warning: call the airline) and the airline
 * The Forecast shows the flight At risk from cut-off − 24 h while it is not complete (forecastService).
 */
const RIYADH = 3 * HOUR;
/** "30 Dec 12:00", Riyadh time. */
const when = (at) => { const d = new Date(ms(at) + RIYADH); return `${d.getUTCDate()} ${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })} ${d.toISOString().slice(11, 16)}`; };
const COMPLETE = ['received', 'received_late'];
const STEP_FIELDS = ['airline_docs_announced_for', 'airline_docs_reminded_for', 'airline_docs_warned_for', 'airline_docs_short_warned_for', 'airline_docs_escalated_for'];
/**
 * A message to the flight's airline, in words written for it. Always a message of its own, never one shared with Ops or
 * Backend: a message has one read mark, so the airline opening its bell would mark it read for them.
 * It is written into the flight's thread too, where Backend and Ops can see what the airline was told.
 */
function tellAirline(state, f, n, ctx) {
  notify(state, { role: ROLE.AIRLINE, airline_code: f.airline_code, link: `#/f/${encodeURIComponent(f.id)}`, severity: 'warning', ...n }, ctx);
  postSystem(state, f, { title: n.title, text: n.body }, ctx);
}
/** Mark this step and every earlier one done for the current cut-off. */
function markUpTo(f, field) { for (const k of STEP_FIELDS.slice(0, STEP_FIELDS.indexOf(field) + 1)) f[k] = f.cut_off_at; }
const due = (f, field) => !f.cut_off_provisional && !!f.cut_off_at && f[field] !== f.cut_off_at;
/** What is still missing, in words: "3 boarding pass(es), 4 tag(s)". */
function missingWords(row) {
  const bp = Math.max(0, row.expected.boardingPasses - (row.received?.boarding_passes || 0));
  const tags = Math.max(0, row.expected.tags - (row.received?.tags || 0));
  return [bp && `${bp} boarding pass(es)`, tags && `${tags} tag(s)`].filter(Boolean).join(', ') || 'nothing';
}

/** The flights this user's timer may follow up: all of them for Backend and Ops, only its own for an airline. */
function timelineFlights(state, user) {
  if (user?.role === ROLE.AIRLINE) {
    assertCan(user, 'airline_portal:read');
    return liveFlights(state).filter((f) => f.airline_code === user.airline_code);
  }
  assertCan(user, 'airline_docs:read');
  return liveFlights(state);
}

/**
 * Warn Ops, Backend and the airline once per cut-off for every flight whose deadline has passed with no documents
 * received. A provisional cut-off (made by an import, not confirmed by Ops) is a guess, so it warns nobody until it is
 * confirmed. Safe to call often (every app timer may): `airline_docs_warned_for` remembers the cut-off already warned about.
 * @returns {number} how many warnings were sent
 */
export function warnMissingAirlineDocs(state, ctx) {
  const t = ms(ctx.now ?? Date.now());
  let sent = 0;
  for (const f of timelineFlights(state, ctx.user)) {
    if (f.airline_docs || !due(f, 'airline_docs_warned_for')) continue;
    const dueAt = docsDueAt(f);
    if (!dueAt || t < ms(dueAt)) continue;
    const exp = expectedDocs(state, f.id);
    if (!exp.travelers) continue;
    warnNothing(state, f, exp, ctx);
    sent++;
  }
  return sent;
}

function warnNothing(state, f, exp, ctx) {
  markUpTo(f, 'airline_docs_warned_for');
  notify(state, {
    role_list: TOLD, link: '#/', severity: 'warning',
    title: `No airline documents yet: ${flightLabel(f)}`,
    body: `The airline's boarding passes (${exp.boardingPasses}) and bag tags (${exp.tags}) were due ${leadHours()} h before the cut-off. Its documents file has not been imported yet.`,
  }, ctx);
  tellAirline(state, f, { title: `Your documents are overdue: ${flightLabel(f)}`,
    body: `Nothing has been received. ${exp.boardingPasses} boarding pass(es) and ${exp.tags} bag tag(s) were due ${when(docsDueAt(f))} (Riyadh time). Upload them now.` }, ctx);
}

const escalateAt = (f) => ms(f.cut_off_at) - escalateHours() * HOUR;

/**
 * The whole follow-up timeline for every flight this user may follow: the schedule notice, the 72 h reminder, the 48 h
 * warnings (nothing / short) and the 36 h escalation. Backend, Ops and the airline portal call it on a timer.
 * @returns {number} how many steps fired (a step may tell Check In and the airline, each with its own message)
 */
export function airlineDocsTimeline(state, ctx) {
  const t = ms(ctx.now ?? Date.now());
  let sent = 0;
  const send = (f, field, n) => { markUpTo(f, field); notify(state, n, ctx); sent++; };
  for (const f of timelineFlights(state, ctx.user)) {
    if (!f.cut_off_at || f.cut_off_provisional) continue;
    const row = docsRow(state, f, t);
    const complete = COMPLETE.includes(row.status);
    const dueAt = docsDueAt(f);
    const label = flightLabel(f);
    const sendAirline = (field, n) => { markUpTo(f, field); tellAirline(state, f, { severity: 'info', ...n }, ctx); sent++; };
    if (complete || !row.expected.travelers) {
      // nothing to chase; a flight just added to the schedule still gets its notice
      if (f.from_schedule && due(f, 'airline_docs_announced_for') && !complete && t < ms(dueAt)) {
        sendAirline('airline_docs_announced_for', { title: `${label}: documents due ${when(dueAt)}`, body: `Send the boarding passes and bag tags for ${label} by ${when(dueAt)} (Riyadh time), ${leadHours()} h before the baggage cut-off.` });
      }
      continue;
    }
    if (t >= escalateAt(f)) {
      // Nothing received and nobody warned yet: Backend, who imports the file, still gets the 48 h warning first.
      if (!f.airline_docs && due(f, 'airline_docs_escalated_for') && due(f, 'airline_docs_warned_for')) { warnNothing(state, f, row.expected, ctx); sent++; }
      if (due(f, 'airline_docs_escalated_for')) {
        const late = Math.max(0, Math.round((t - ms(dueAt)) / HOUR));
        send(f, 'airline_docs_escalated_for', { role: ROLE.OPS_MANAGER, link: '#/', severity: 'warning',
          title: `Call the airline: ${label} documents ${late} h overdue`,
          body: `Still missing: ${missingWords(row)}. The baggage cut-off is ${when(f.cut_off_at)}.` });
        tellAirline(state, f, { title: `Urgent: your documents are ${late} h overdue: ${label}`,
          body: `Still missing: ${missingWords(row)}. The baggage cut-off is ${when(f.cut_off_at)} (Riyadh time). Upload them now: Check In's Operations team will call you.` }, ctx);
      }
    } else if (t >= ms(dueAt)) {
      if (!f.airline_docs) { if (due(f, 'airline_docs_warned_for')) { warnNothing(state, f, row.expected, ctx); sent++; } } else if (due(f, 'airline_docs_short_warned_for')) {
        send(f, 'airline_docs_short_warned_for', { role_list: TOLD, link: '#/', severity: 'warning',
          title: `Airline documents short at the deadline: ${label}`,
          body: `The deadline (${leadHours()} h before the cut-off) has passed. Still missing: ${missingWords(row)}.` });
        tellAirline(state, f, { title: `Documents incomplete at the deadline: ${label}`, body: `Still missing: ${missingWords(row)}. They were due ${when(dueAt)} (Riyadh time). Upload them now.` }, ctx);
      }
    } else if (t >= ms(f.cut_off_at) - remindHours() * HOUR) {
      if (due(f, 'airline_docs_reminded_for')) {
        sendAirline('airline_docs_reminded_for', {
          title: `Documents due in ${Math.max(0, Math.round((ms(dueAt) - t) / HOUR))} h: ${label}`,
          body: `Still missing: ${missingWords(row)}. Due ${when(dueAt)} (Riyadh time).` });
      }
    } else if (f.from_schedule && due(f, 'airline_docs_announced_for')) {
      sendAirline('airline_docs_announced_for', { title: `${label}: documents due ${when(dueAt)}`, body: `Send the boarding passes and bag tags for ${label} by ${when(dueAt)} (Riyadh time), ${leadHours()} h before the baggage cut-off.` });
    }
  }
  return sent;
}

/** At cut-off − 24 h a flight still missing documents is At risk on the Forecast. Pure. */
export function docsAtRisk(state, flight, now = Date.now()) {
  if (!flight?.cut_off_at || flight.cut_off_provisional || ['Cancelled', 'Completed'].includes(flight.status)) return null;
  const t = ms(now);
  if (t < ms(flight.cut_off_at) - 24 * HOUR || t >= ms(flight.cut_off_at)) return null;
  const row = docsRow(state, flight, t);
  if (!row.expected.travelers || COMPLETE.includes(row.status)) return null;
  return { reason: `airline documents missing: ${missingWords(row)}` };
}
