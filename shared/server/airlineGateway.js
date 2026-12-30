/**
 * What one airline may read and do, decided on the server (docs/airline-security-plan.md, step 1). Pure: no network.
 *
 * `airlineView` is an allow-list: every field that leaves is named here, so a field added to a record later stays inside
 * until someone adds it on purpose. It has the shape of the shared state, so the portal's screens and the read services
 * (`myFlights`, `missingByPassenger`, `threadFor`…) work on it unchanged.
 * `runCommand` is the only list of things an airline can change. Each runs the existing service with the server's own
 * user and clock; nothing the browser says about who it is, or what time it is, is used.
 */
import { ROLE } from '../constants.js';
import { countedBags } from '../time/window.js';
import { ServiceError } from '../services/errors.js';
import { submissionsFor, submitAirlineFile, submitDocuments, submitSchedule } from '../services/airlinePortalService.js';
import { markPackSent, undoPackSent } from '../services/airlineDocsService.js';
import { markThreadRead, postMessage } from '../services/airlineMessageService.js';
import { markNotificationsRead, notificationsFor } from '../services/notify.js';

/** Largest file an airline may send, in characters (about 15,000 bag tags). */
export const MAX_CSV = 1_000_000;

const pick = (rec, fields) => Object.fromEntries(fields.filter((f) => rec[f] !== undefined).map((f) => [f, rec[f]]));
const FLIGHT = ['id', 'code', 'airline_code', 'flight_date', 'flight_date_provisional', 'departure_at', 'cut_off_at', 'cut_off_provisional', 'status'];
const SUBMISSION = ['id', 'airline_code', 'kind', 'file_name', 'status', 'rows', 'refused', 'result', 'submitted_by', 'submitted_by_name', 'submitted_at', 'reviewed_at', 'review_note'];
const MESSAGE = ['id', 'flight_id', 'airline_code', 'at', 'from', 'title', 'text', 'author_name', 'author_role', 'seen_airline_at'];
const NOTIFICATION = ['id', 'at', 'title', 'body', 'link', 'severity', 'channel', 'unread', 'thread_flight_id'];

const flightView = (f) => ({
  ...pick(f, FLIGHT),
  airline_docs: f.airline_docs ? pick(f.airline_docs, ['received_at', 'boarding_passes', 'tags', 'late', 'completed_at', 'due_at']) : null,
  airline_pack_sent: f.airline_pack_sent ? pick(f.airline_pack_sent, ['at']) : null,
  airline_pack_received: f.airline_pack_received ? pick(f.airline_pack_received, ['at', 'late', 'due_at']) : null,
});
const submissionView = (s) => pick(s, SUBMISSION);

/** Is this an airline account that may sign in? */
export const isAirlineAccount = (u) => !!u && u.role === ROLE.AIRLINE && u.status === 'Active' && !!u.airline_code;

/**
 * The part of the shared state one airline account may have in its browser. No passport, Nusuk or Hajj Mission data,
 * address, phone, PIN, bag status or place, and no other airline.
 */
export function airlineView(state, user) {
  if (!isAirlineAccount(user)) throw new ServiceError('NOT_AN_AIRLINE', 'Only an airline account can use the airline portal.');
  const code = user.airline_code;
  const flights = state.flights.filter((f) => !f.legacy && f.airline_code === code);
  const ids = new Set(flights.map((f) => f.id));
  const people = state.travelers.filter((t) => ids.has(t.flight_id) && !t.legacy && !t.data_rejected);
  // A traveler's own id holds the Nusuk ID ("TRV-2700000001"): numbers of this answer instead.
  const alias = new Map(people.map((t, i) => [t.id, `P${i + 1}`]));
  return {
    users: [pick(user, ['id', 'employee_id', 'name', 'role', 'status', 'airline_code'])],
    airlines: state.airlines.filter((a) => a.code === code).map((a) => pick(a, ['code', 'name', 'bags_allowed', 'extra_bags_max'])),
    flights: flights.map(flightView),
    travelers: people.map((t) => ({
      id: alias.get(t.id), flight_id: t.flight_id, name: t.name, booking_ref: t.airline?.booking_ref || t.booking_ref || null,
      // Is there a number at all? The number itself is not needed on any screen.
      boarding_pass_no: !!(t.airline?.boarding_pass_no || t.boarding_pass_no),
      boarding_pass_received_at: t.boarding_pass_received_at || null,
    })),
    bags: countedBags(state.bags).filter((b) => ids.has(b.flight_id)).map((b) => ({ ...pick(b, ['id', 'flight_id']), traveler_id: alias.get(b.traveler_id) || null })),
    bagTags: state.bagTags.filter((x) => ids.has(x.flight_id) && x.source === 'Airline documents' && x.status !== 'Void').map((x) => ({ ...pick(x, ['id', 'tag_type', 'flight_id', 'source']), traveler_id: alias.get(x.traveler_id) || null })),
    airlineSubmissions: submissionsFor(state, user).map(submissionView),
    airlineMessages: (state.airlineMessages || []).filter((m) => m.airline_code === code && ids.has(m.flight_id)).map((m) => pick(m, MESSAGE)),
    notifications: notificationsFor(state, user).slice(0, 100).reverse()
      .map((n) => ({ ...pick(n, NOTIFICATION), roles: n.user_id ? [] : [ROLE.AIRLINE], user_id: n.user_id ? user.id : null, airline_code: code })),
  };
}

const text = (v, max, what) => {
  if (typeof v !== 'string') throw new ServiceError('BAD_REQUEST', `${what} is missing.`);
  if (v.length > max) throw new ServiceError('TOO_LARGE', `${what} is too large.`);
  return v;
};
const upload = (submit) => (state, ctx, [csv, fileName]) => submissionView(submit(state, text(csv, MAX_CSV, 'The file'), ctx, { fileName: String(fileName || '').slice(0, 200) }));
const id = (v) => text(v, 200, 'The flight');

/** Everything an airline can do. A name not listed here does nothing. */
const COMMANDS = Object.freeze({
  submitSchedule: upload(submitSchedule),
  submitAirlineFile: upload(submitAirlineFile),
  submitDocuments: upload(submitDocuments),
  markPackSent: (s, ctx, [flightId]) => { markPackSent(s, id(flightId), ctx); return true; },
  undoPackSent: (s, ctx, [flightId]) => { undoPackSent(s, id(flightId), ctx); return true; },
  postMessage: (s, ctx, [flightId, body]) => { postMessage(s, id(flightId), text(body, 5000, 'The message'), ctx); return true; },
  markThreadRead: (s, ctx, [flightId]) => markThreadRead(s, id(flightId), ctx),
  markNotificationsRead: (s, ctx, [which]) => markNotificationsRead(s, ctx.user, which === undefined ? 'all' : text(which, 200, 'The message')),
});
export const COMMAND_NAMES = Object.freeze(Object.keys(COMMANDS));

/** @param {any} state @param {any} user the account the server found, never one the browser sent @param {string} name @param {any[]} args @param {number} now */
export function runCommand(state, user, name, args, now) {
  if (!isAirlineAccount(user)) throw new ServiceError('NOT_AN_AIRLINE', 'Only an airline account can use the airline portal.');
  if (!Object.hasOwn(COMMANDS, name)) throw new ServiceError('BAD_REQUEST', 'Unknown action.');
  return COMMANDS[name](state, { user, now }, Array.isArray(args) ? args : []);
}
