/**
 * The airline portal (docs/airline-portal-plan.md, Phase 1): an airline company signs in, sees its own flights and what
 * is still missing, and uploads its flight schedule, passenger list and documents file. Backend stays the receiver.
 *
 * The airline account holds no import permission. Each submit function checks the airline's own permission, refuses
 * every line naming another airline's flight, and then runs the existing import in Check In's name (`portalActor`), so
 * the import's own checks and refusals are exactly Backend's. The schedule is the exception: it waits for Ops
 * (`acceptSchedule` / `refuseSchedule`) and changes no flight until then.
 *
 * Every upload is kept as a record in `airlineSubmissions` (who, when, file name, kind, lines, result, refused lines)
 * and never deleted. The airline sees names and booking refs only: never Nusuk or Hajj Mission data, addresses,
 * phones, or where the bags are (owner's answer: no bag progress for the airline).
 */
import { assertCan, can, scopeFilter } from '../rbac.js';
import { ROLE } from '../constants.js';
import { parseCsv } from '../tags/csv.js';
import { canonicalFlightCode, flightLabel, parseFlightDate } from '../flight.js';
import { countedBags } from '../time/window.js';
import { audit, nextCounter, nowIso } from './audit.js';
import { notify } from './notify.js';
import { ServiceError } from './errors.js';
import { docsDueAt, docsRow, importAirlineDocsFile } from './airlineDocsService.js';
import { importAirlineFile, pilgrimWith } from './backendService.js';
import { airlineHolding } from './travelerService.js';
import { importFlightSchedule } from './flightService.js';

/** @typedef {'schedule'|'passengers'|'documents'} SubmissionKind */
export const SUBMISSION_KINDS = Object.freeze({ schedule: 'Flight schedule', passengers: 'Passenger list', documents: 'Boarding passes + tags' });
/** Pending = waiting for Ops (schedules only) · Accepted / Refused by Ops · Replaced = the airline sent a newer schedule before Ops looked · Imported = went in at once · Not accepted = the whole file was refused. */
export const SUBMISSION_STATUSES = Object.freeze(['Pending', 'Accepted', 'Refused', 'Replaced', 'Imported', 'Not accepted']);
export const PORTAL_COLUMNS = Object.freeze({
  schedule: ['flight', 'flight_date', 'departure_time', 'baggage_cutoff_time', 'airport'],
  passengers: ['booking_ref', 'passport', 'name', 'flight', 'flight_date', 'boarding_pass_no'],
  documents: ['booking_ref', 'passport', 'flight', 'flight_date', 'boarding_pass_no', 'tag_no'],
});

const ms = (at) => new Date(at).getTime();

/** The airline account signed in, checked. */
function airlineOf(user, permission) {
  assertCan(user, permission);
  if (user.role !== ROLE.AIRLINE || !user.airline_code) throw new ServiceError('NOT_AN_AIRLINE', 'Only an airline account can use the airline portal.');
  return user.airline_code;
}

/**
 * Check In's own actor for an import the airline sent: the import's checks need Backend's permissions, and the audit
 * still names the airline account ("AIR-001 (airline portal)").
 */
function portalActor(user) {
  return { id: user.id, employee_id: user.employee_id, name: `${user.name} (airline portal)`, role: ROLE.BACKEND, status: 'Active', via: 'airline_portal', airline_code: user.airline_code };
}

const cell = (v) => { const s = String(v ?? '').replace(/[\r\n]+/g, ' '); return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

/**
 * Split a file into this airline's lines and the others. The kept file has blank lines where the others were, so the
 * import's own line numbers still match the airline's file.
 * @param {(cells: Record<string,string>) => string|null} [check] a reason to refuse one of this airline's own lines
 */
function ownLines(csv, code, check = () => null) {
  const { header, rows } = parseCsv(String(csv || ''));
  if (!header.length) throw new ServiceError('EMPTY_FILE', 'The file is empty.');
  if (!header.includes('flight')) throw new ServiceError('BAD_HEADER', 'The file needs a "flight" column.');
  if (!rows.length) throw new ServiceError('EMPTY_FILE', 'The file has no rows.');
  const refused = [];
  const lines = [header.join(',')];
  let kept = 0;
  for (const { line, cells } of rows) {
    const flight = canonicalFlightCode(cells.flight);
    if (flight && flight.slice(0, 2) !== code) { refused.push({ line, reason: `${flight} is not a ${code} flight: send only your own flights.` }); continue; }
    const reason = check(cells);
    if (reason) { refused.push({ line, reason }); continue; }
    while (lines.length < line - 1) lines.push('');
    lines.push(header.map((h) => cell(cells[h])).join(','));
    kept++;
  }
  return { csv: lines.join('\n'), rows: rows.length, kept, refused };
}

function newSubmission(state, user, kind, fileName, ctx) {
  const row = {
    id: `ASUB-${String(nextCounter(state, 'airlineSubmission')).padStart(5, '0')}`,
    airline_code: user.airline_code, kind, file_name: String(fileName || '').trim() || 'pasted text', status: 'Pending',
    rows: 0, refused: [], result: null, flight_id: null,
    submitted_by: user.id, submitted_by_name: user.name, submitted_at: nowIso(ctx),
    reviewed_by: null, reviewed_at: null, review_note: null,
  };
  (state.airlineSubmissions ||= []).push(row);
  return row;
}

/** A whole file refused: kept as a record, then the refusal is raised (saved, so the airline's history shows it). */
function refuseWhole(state, sub, err, ctx) {
  sub.status = 'Not accepted';
  sub.review_note = err.message || String(err);
  audit(state, ctx, { action: `airline_portal.${sub.kind}_refused`, entity: 'AirlineSubmission', entityId: sub.id, note: sub.review_note });
  throw new ServiceError(err.code || 'REFUSED', sub.review_note, { persist: true });
}

/* ─────────────────────────────── what the airline sees ─────────────────────────────── */

/** Only this airline's live departures (never cancelled-before-v7 rows). */
function myLiveFlights(state, user) {
  return scopeFilter(user, 'flights', state.flights).filter((f) => !f.legacy && f.airline_code === user.airline_code);
}

/**
 * My flights: one row per departure of this airline, the ones needing action first, then by documents deadline.
 * Counts only: passengers, boarding passes and tags received / expected. No bag places.
 */
export function myFlights(state, user, now = Date.now()) {
  airlineOf(user, 'airline_portal:read');
  const order = { overdue: 0, short: 1, pack: 2, due: 3, received_late: 4, received: 5 };
  return myLiveFlights(state, user)
    .filter((f) => f.status !== 'Completed')
    .map((f) => {
      const d = docsRow(state, f, now);
      const cancelled = f.status === 'Cancelled';
      return {
        id: f.id, label: d.label, flight_date: f.flight_date, cut_off_at: f.cut_off_at, cut_off_provisional: !!f.cut_off_provisional,
        departure_at: f.departure_at || null, dueAt: docsDueAt(f), status: cancelled ? 'cancelled' : d.status, minutesLeft: d.minutesLeft,
        passengers: d.expected.travelers, boardingPasses: { received: d.received?.boarding_passes || 0, expected: d.expected.boardingPasses },
        tags: { received: d.received?.tags || 0, expected: d.expected.tags }, late: d.status === 'received_late',
        packSentAt: d.packSentAt, packReceivedAt: d.packReceivedAt,
      };
    })
    .sort((a, b) => Number(a.status === 'cancelled') - Number(b.status === 'cancelled') || (order[a.status] ?? 9) - (order[b.status] ?? 9)
      || String(a.dueAt || '9').localeCompare(String(b.dueAt || '9')) || a.label.localeCompare(b.label));
}

/** Counts for the home card. */
export function mySummary(state, user, now = Date.now()) {
  const rows = myFlights(state, user, now);
  const n = (s) => rows.filter((r) => r.status === s).length;
  const pending = submissionsFor(state, user).filter((s) => s.status === 'Pending').length;
  const pack = rows.filter((r) => r.status === 'pack' && !r.packSentAt); // the airline's move: send it and say so
  return { flights: rows.length, overdue: n('overdue'), short: n('short'), packToSend: pack.length, due: n('due'), received: n('received') + n('received_late'), pendingSchedules: pending };
}

/**
 * What is still missing on one flight, by passenger: name and booking ref (the airline already has both), tags on file
 * of tags expected, and whether the boarding pass has come. Passengers with nothing missing are listed after.
 */
export function missingByPassenger(state, user, flightId) {
  airlineOf(user, 'airline_portal:read');
  const flight = myLiveFlights(state, user).find((f) => f.id === flightId);
  if (!flight) throw new ServiceError('NOT_FOUND', 'That flight is not one of yours.');
  const policy = (state.airlines || []).find((a) => a.code === flight.airline_code);
  const travelers = state.travelers.filter((t) => !t.legacy && !t.data_rejected && t.flight_id === flight.id);
  const bags = countedBags(state.bags.filter((b) => b.flight_id === flight.id));
  const rows = travelers.map((t) => {
    const expected = bags.filter((b) => b.traveler_id === t.id).length || policy?.bags_allowed || 0;
    const tags = state.bagTags.filter((x) => x.tag_type === 'IATA_LPN' && x.traveler_id === t.id && x.flight_id === flight.id && x.source === 'Airline documents' && x.status !== 'Void').length;
    const bpNo = t.airline?.boarding_pass_no || t.boarding_pass_no || null;
    const boardingPass = !bpNo && !t.boarding_pass_received_at ? 'none' : t.boarding_pass_received_at ? 'received' : 'missing';
    const gaps = [];
    if (tags < expected) gaps.push(`${tags} of ${expected} tag(s)`);
    if (boardingPass === 'missing') gaps.push('no boarding pass');
    return { name: t.name, booking_ref: t.airline?.booking_ref || t.booking_ref || null, tags: { received: tags, expected }, boardingPass, gaps, complete: !gaps.length };
  });
  rows.sort((a, b) => a.complete - b.complete || String(a.name).localeCompare(String(b.name)));
  return { flight: { id: flight.id, label: flightLabel(flight), cut_off_at: flight.cut_off_at, dueAt: docsDueAt(flight) }, rows, missing: rows.filter((r) => !r.complete).length };
}

/** This airline's uploads, newest first (Ops and Backend: every airline's). */
export function submissionsFor(state, user, { kind = null, status = null } = {}) {
  const list = user?.role === ROLE.AIRLINE
    ? (airlineOf(user, 'airline_portal:read'), scopeFilter(user, 'airlineSubmissions', state.airlineSubmissions || []))
    : (assertCan(user, 'airline_upload:read'), state.airlineSubmissions || []);
  return list.filter((s) => (!kind || s.kind === kind) && (!status || s.status === status))
    .slice().sort((a, b) => String(b.submitted_at).localeCompare(String(a.submitted_at)) || String(b.id).localeCompare(String(a.id)));
}

/** Ops' queue: schedules waiting for Accept / Refuse, oldest first. */
export function pendingSchedules(state, user) {
  assertCan(user, 'airline_schedule:review');
  return (state.airlineSubmissions || []).filter((s) => s.kind === 'schedule' && s.status === 'Pending')
    .slice().sort((a, b) => String(a.submitted_at).localeCompare(String(b.submitted_at)));
}

/* ─────────────────────────────── uploads ─────────────────────────────── */

/**
 * The airline sends its flight schedule. Nothing changes yet: every line is checked now as Ops' import would check it
 * (a wrong line refuses the file, as it does for Ops), lines for another airline refuse it too, and the file waits
 * for Ops. Ops is told.
 * @returns {object} the submission (status Pending)
 */
export function submitSchedule(state, csv, ctx, { fileName = '' } = {}) {
  const code = airlineOf(ctx.user, 'airline_schedule:submit');
  const sub = newSubmission(state, ctx.user, 'schedule', fileName, ctx);
  try {
    const split = ownLines(csv, code);
    sub.rows = split.rows;
    if (split.refused.length) {
      const r = split.refused[0];
      throw new ServiceError('OTHER_AIRLINE', `Flight schedule, line ${r.line}: ${r.reason}`);
    }
    // A dry run on a copy: the same checks Ops' import makes, and nothing is kept.
    const dry = importFlightSchedule(structuredClone(state), String(csv), { ...ctx, user: { id: 'dry-run', role: ROLE.OPS_MANAGER, status: 'Active' } });
    sub.csv = String(csv);
    replaceOlder(state, sub, ctx);
    sub.result = { created: dry.created, updated: dry.updated, unchanged: dry.unchanged, skipped: dry.skipped };
  } catch (err) {
    refuseWhole(state, sub, err, ctx);
  }
  notify(state, {
    role: ROLE.OPS_MANAGER, link: '#/', severity: 'info',
    title: `${code} sent a flight schedule (${sub.rows} line${sub.rows === 1 ? '' : 's'})`,
    body: `Accept or refuse it on Flights → Schedules from airlines. ${sub.result.created.length} new, ${sub.result.updated.length} changed.`,
  }, ctx);
  audit(state, ctx, { action: 'airline_portal.schedule_submit', entity: 'AirlineSubmission', entityId: sub.id, after: { rows: sub.rows } });
  return sub;
}

/** The departures a schedule file names, as "SV 1821|2027-01-01". */
const departuresIn = (csv) => new Set(parseCsv(csv).rows.map(({ cells }) => `${canonicalFlightCode(cells.flight)}|${parseFlightDate(cells.flight_date)}`));
/** This airline's other waiting schedules, sent before this one. */
const olderWaiting = (state, sub) => {
  const list = state.airlineSubmissions || [];
  const sent = (x) => new Date(x.submitted_at).getTime();
  const earlier = (x) => sent(x) < sent(sub) || (sent(x) === sent(sub) && list.indexOf(x) < list.indexOf(sub)); // sync can reorder the list
  return list.filter((x) => x !== sub && x.kind === 'schedule' && x.status === 'Pending' && x.airline_code === sub.airline_code && earlier(x));
};

/**
 * The newest schedule wins: an older one still waiting is Replaced when the new file names all its departures. One that
 * also names other flights stays, and `acceptSchedule` makes Ops deal with it first, so it can never undo the newer one.
 */
function replaceOlder(state, sub, ctx) {
  const now = departuresIn(sub.csv);
  for (const old of olderWaiting(state, sub)) {
    if (![...departuresIn(old.csv)].every((d) => now.has(d))) continue;
    Object.assign(old, { status: 'Replaced', review_note: `Replaced by a newer schedule (${sub.id}).`, reviewed_at: nowIso(ctx) });
    audit(state, ctx, { action: 'airline_portal.schedule_replaced', entity: 'AirlineSubmission', entityId: old.id, note: old.review_note });
  }
}

function pendingSchedule(state, id) {
  const sub = (state.airlineSubmissions || []).find((s) => s.id === id);
  if (!sub || sub.kind !== 'schedule') throw new ServiceError('NOT_FOUND', `Schedule ${id} not found.`);
  if (sub.status !== 'Pending') throw new ServiceError('ALREADY_REVIEWED', `This schedule was already ${sub.status.toLowerCase()}.`);
  return sub;
}

/** Ops accepts an airline's schedule: it is imported now, all or nothing, exactly as Ops' own upload. The airline is told. */
export function acceptSchedule(state, id, ctx) {
  assertCan(ctx.user, 'airline_schedule:review');
  const sub = pendingSchedule(state, id);
  const mine = departuresIn(sub.csv);
  const older = olderWaiting(state, sub).find((x) => [...departuresIn(x.csv)].some((d) => mine.has(d)));
  if (older) throw new ServiceError('OLDER_WAITING', `${sub.airline_code} sent an older schedule (${older.file_name}) with some of the same flights. Accept or refuse that one first.`);
  const res = importFlightSchedule(state, sub.csv, { ...ctx, note: `Schedule from ${sub.airline_code} (${sub.id})` });
  Object.assign(sub, { status: 'Accepted', result: res, reviewed_by: ctx.user.id, reviewed_at: nowIso(ctx) });
  notify(state, {
    role: ROLE.AIRLINE, airline_code: sub.airline_code, link: '#/uploads', severity: 'info',
    title: 'Flight schedule accepted',
    body: `Check In accepted your flight schedule (${sub.rows} line(s)): ${res.created.length} new, ${res.updated.length} changed.`,
  }, ctx);
  audit(state, ctx, { action: 'airline_portal.schedule_accept', entity: 'AirlineSubmission', entityId: sub.id, after: { created: res.created.length, updated: res.updated.length } });
  return sub;
}

/** Ops refuses it with a reason the airline sees. No flight changes. */
export function refuseSchedule(state, id, reason, ctx) {
  assertCan(ctx.user, 'airline_schedule:review');
  const note = String(reason || '').trim();
  if (!note) throw new ServiceError('REASON_REQUIRED', 'Say why the schedule is refused: the airline sees it.');
  const sub = pendingSchedule(state, id);
  Object.assign(sub, { status: 'Refused', review_note: note, reviewed_by: ctx.user.id, reviewed_at: nowIso(ctx) });
  notify(state, {
    role: ROLE.AIRLINE, airline_code: sub.airline_code, link: '#/uploads', severity: 'warning',
    title: 'Flight schedule refused', body: `Check In refused your flight schedule: ${note}`,
  }, ctx);
  audit(state, ctx, { action: 'airline_portal.schedule_refuse', entity: 'AirlineSubmission', entityId: sub.id, note });
  return sub;
}

/** No line was good: say why. One reason for a file of another airline's flights, else the first refused line. */
function nothingKept(split, code) {
  if (split.refused.every((r) => /send only your own flights/.test(r.reason))) return new ServiceError('OTHER_AIRLINE', `Every line names another airline's flight: send only ${code} flights.`);
  return new ServiceError('BAD_ROW', `No line could be imported. Line ${split.refused[0].line}: ${split.refused[0].reason}`);
}

/** Backend decides who a passenger flies with: it is told when an airline claims one who is on another airline's flight. */
function tellTaken(state, sub, count, ctx) {
  if (!count) return;
  notify(state, {
    role: ROLE.BACKEND, link: '#/airline-docs', severity: 'warning',
    title: `${sub.airline_code} listed ${count} passenger(s) of another airline`,
    body: `From the airline portal (${sub.file_name}): nothing was changed. Open the refused lines under Uploads from airlines. If the passenger really changed airline, import that line on Data collection.`,
  }, ctx);
}

/**
 * The airline sends its passenger list (the airline file). Lines for another airline, lines about a passenger who is on
 * another airline's flight (Backend is told and decides) and lines with an empty cell are refused; the rest go in at
 * once through Backend's own import (whose checks are unchanged). Backend is told: matching still needs Nusuk and the
 * Hajj Mission.
 */
export function submitAirlineFile(state, csv, ctx, { fileName = '' } = {}) {
  const code = airlineOf(ctx.user, 'airline_file:submit');
  const sub = newSubmission(state, ctx.user, 'passengers', fileName, ctx);
  let split;
  let taken = 0;
  let res;
  try {
    split = ownLines(csv, code, (cells) => {
      const empty = ['booking_ref', 'passport', 'name', 'flight'].find((c) => c in cells && !cells[c]);
      if (empty) return `"${empty}" is empty.`;
      const t = pilgrimWith(state, cells);
      const holder = t && airlineHolding(state, t);
      if (!holder || holder === code) return null;
      taken++;
      return `The passenger with passport ${cells.passport} is on another airline's flight at Check In. Backend has been told: contact them if this passenger is yours.`;
    });
    sub.rows = split.rows;
    if (!split.kept) throw nothingKept(split, code);
    res = importAirlineFile(state, split.csv, { ...ctx, user: portalActor(ctx.user) });
  } catch (err) {
    if (split?.refused.length) sub.refused = split.refused;
    tellTaken(state, sub, taken, ctx);
    refuseWhole(state, sub, err, ctx);
  }
  tellTaken(state, sub, taken, ctx);
  Object.assign(sub, { status: 'Imported', refused: split.refused, result: { rows: split.rows, imported: res.rows, created: res.created, updated: res.updated, unscheduled: res.unscheduled } });
  notify(state, {
    role: ROLE.BACKEND, link: '#/data', severity: split.refused.length || res.unscheduled.length ? 'warning' : 'info',
    title: `${code} sent a passenger list (${res.rows} passenger${res.rows === 1 ? '' : 's'})`,
    body: `From the airline portal: ${res.created} new, ${res.updated} updated.${res.unscheduled.length ? ` Not in the flight schedule: ${res.unscheduled.join(', ')}.` : ''}${split.refused.length ? ` ${split.refused.length} line(s) were refused: see Tags & boarding pass → From the airline.` : ''} Import Nusuk and the Hajj Mission to match them.`,
  }, ctx);
  audit(state, ctx, { action: 'airline_portal.passengers_submit', entity: 'AirlineSubmission', entityId: sub.id, after: { rows: sub.rows, created: res.created, refused: split.refused.length } });
  return sub;
}

/**
 * The airline sends its documents file (boarding passes + tags, one row per tag). Lines for another airline are
 * refused, the rest go through Backend's own import, whose refused lines come back with their reasons.
 */
export function submitDocuments(state, csv, ctx, { fileName = '' } = {}) {
  const code = airlineOf(ctx.user, 'airline_docs:submit');
  const sub = newSubmission(state, ctx.user, 'documents', fileName, ctx);
  let split;
  let res;
  try {
    split = ownLines(csv, code);
    sub.rows = split.rows;
    if (!split.kept) throw nothingKept(split, code);
    res = importAirlineDocsFile(state, split.csv, { ...ctx, user: portalActor(ctx.user) });
  } catch (err) {
    if (split?.refused.length) sub.refused = split.refused;
    refuseWhole(state, sub, err, ctx);
  }
  const refused = [...split.refused, ...res.rejected].sort((a, b) => a.line - b.line);
  Object.assign(sub, { status: 'Imported', refused, result: { rows: split.rows, accepted: res.accepted, already: res.already, tagged: res.tagged, flights: res.flights } });
  if (refused.length) {
    notify(state, {
      role: ROLE.BACKEND, link: '#/airline-docs', severity: 'warning',
      title: `${code} documents: ${refused.length} line(s) refused`,
      body: `From the airline portal: ${res.accepted} tag(s) accepted, ${res.already} already on file, ${refused.length} refused. The airline sees the reasons.`,
    }, ctx);
  }
  audit(state, ctx, { action: 'airline_portal.documents_submit', entity: 'AirlineSubmission', entityId: sub.id, after: { rows: sub.rows, accepted: res.accepted, already: res.already, refused: refused.length } });
  return sub;
}

/** Whether this user may see the uploads list (Ops, Backend, Admin, or the airline itself). */
export const canSeeUploads = (user) => can(user, 'airline_upload:read') || can(user, 'airline_portal:read');

/** Minutes until the documents deadline, for "Due in …". */
export const minutesToDue = (row, now = Date.now()) => (row.dueAt ? Math.round((ms(row.dueAt) - ms(now)) / 60000) : null);
