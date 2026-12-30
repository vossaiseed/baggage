/**
 * Messages between an airline and Check In, one thread per flight (docs/airline-portal-plan.md §5.3, Phase 3).
 * The airline writes on one side; Backend and Ops on the other. The documents follow-up writes the airline's own
 * reminders into the thread too (`postSystem`), so it is the whole story of that flight's documents.
 *
 * Plain text, no attachments; a message is never changed or deleted. Everything here is read by the airline: nothing
 * written for Check In only may be put in a thread. This file is the only writer of `state.airlineMessages`.
 */
import { assertCan, can, scopeFilter } from '../rbac.js';
import { ROLE } from '../constants.js';
import { flightLabel } from '../flight.js';
import { audit, nextCounter, nowIso } from './audit.js';
import { notify } from './notify.js';
import { ServiceError } from './errors.js';

export const MAX_MESSAGE = 1000;
/** Each reader's own mark: one side, or one role, reading a message must not mark it read for another. */
const SEEN = Object.freeze({ [ROLE.AIRLINE]: 'seen_airline_at', [ROLE.BACKEND]: 'seen_backend_at', [ROLE.OPS_MANAGER]: 'seen_ops_at' });
/** Where each role opens a thread. */
const LINK = Object.freeze({ [ROLE.AIRLINE]: '#/messages/', [ROLE.BACKEND]: '#/airline-docs/messages/', [ROLE.OPS_MANAGER]: '#/messages/' });

const sideOf = (user) => (user.role === ROLE.AIRLINE ? 'airline' : 'check_in');
const byTime = (a, b) => String(a.at).localeCompare(String(b.at)) || String(a.id).localeCompare(String(b.id));
const bellTitle = (user, flight) => (user.role === ROLE.AIRLINE ? `${flight.airline_code} wrote about ${flightLabel(flight)}` : `Check In wrote about ${flightLabel(flight)}`);
const snippet = (text) => (text.length > 140 ? `${text.slice(0, 139)}…` : text);

/** The flights this user may write about: an airline's own, any airline's for Backend and Ops. */
const myFlights = (state, user) => scopeFilter(user, 'flights', state.flights)
  .filter((f) => !f.legacy && f.airline_code && (user.role !== ROLE.AIRLINE || f.airline_code === user.airline_code));

function flightOf(state, user, flightId) {
  const flight = myFlights(state, user).find((f) => f.id === flightId);
  if (!flight) throw new ServiceError('NOT_FOUND', user.role === ROLE.AIRLINE ? 'That flight is not one of yours.' : 'Flight not found.');
  return flight;
}
/** The messages this user may read. */
const mine = (state, user) => (user.role === ROLE.AIRLINE ? scopeFilter(user, 'airlineMessages', state.airlineMessages || []) : state.airlineMessages || []);
/** Written by a person on the other side and not read yet by this reader. Check In's own reminders never count: the bell has them. */
const isUnread = (user) => { const field = SEEN[user.role]; const side = sideOf(user); return (m) => m.from !== 'system' && m.from !== side && !m[field]; };

function add(state, flight, m, ctx) {
  const row = {
    id: `AMSG-${String(nextCounter(state, 'airlineMessage')).padStart(6, '0')}`,
    flight_id: flight.id, airline_code: flight.airline_code, at: nowIso(ctx), from: m.from, title: m.title || null, text: m.text,
    author_id: m.author?.id || null, author_name: m.author?.name || null, author_role: m.author?.role || null,
    seen_airline_at: null, seen_backend_at: null, seen_ops_at: null,
  };
  (state.airlineMessages ||= []).push(row);
  return row;
}

/** One of Check In's automatic messages to the airline, kept in the flight's thread. The caller sends the bell. */
export function postSystem(state, flight, { title, text }, ctx) { return add(state, flight, { from: 'system', title, text }, ctx); }

/**
 * Write in a flight's thread. The other side's bell is told: an airline's message goes to Backend and to Ops, each with
 * a notification of its own; another message before it is read is added to the same one, so ten lines are not ten bells.
 */
export function postMessage(state, flightId, text, ctx) {
  const user = ctx.user;
  assertCan(user, 'airline_thread:write');
  const flight = flightOf(state, user, flightId);
  if (flight.status === 'Completed') throw new ServiceError('FLIGHT_CLOSED', `${flightLabel(flight)} is closed: its messages can only be read.`);
  const body = String(text ?? '').replace(/\r\n/g, '\n').trim();
  if (!body) throw new ServiceError('EMPTY', 'Write a message first.');
  if (body.length > MAX_MESSAGE) throw new ServiceError('TOO_LONG', `The message is ${body.length} characters: the limit is ${MAX_MESSAGE}.`);
  // An answer deals with what was asked, for the whole side: Ops need not open what Backend has answered.
  const readers = user.role === ROLE.AIRLINE ? [ROLE.AIRLINE] : [ROLE.BACKEND, ROLE.OPS_MANAGER];
  for (const role of readers) markSeen(state, flight, { ...user, role }, ctx);
  const row = add(state, flight, { from: sideOf(user), text: body, author: user }, ctx);
  const to = user.role === ROLE.AIRLINE ? [ROLE.BACKEND, ROLE.OPS_MANAGER] : [ROLE.AIRLINE];
  const title = bellTitle(user, flight);
  for (const role of to) {
    const open = state.notifications.find((n) => n.thread_flight_id === flight.id && n.unread && n.roles?.length === 1 && n.roles[0] === role);
    if (open) Object.assign(open, { title, body: snippet(body), at: nowIso(ctx) });
    else {
      Object.assign(notify(state, { role, airline_code: role === ROLE.AIRLINE ? flight.airline_code : null, title, body: snippet(body),
        link: `${LINK[role]}${encodeURIComponent(flight.id)}` }, ctx), { thread_flight_id: flight.id });
    }
  }
  audit(state, ctx, { action: 'airline_thread.post', entity: 'Flight', entityId: flight.id, after: { message_id: row.id } });
  return row;
}

function markSeen(state, flight, user, ctx) {
  let changed = 0;
  const field = SEEN[user.role];
  const unread = isUnread(user);
  for (const m of state.airlineMessages || []) if (m.flight_id === flight.id && unread(m)) { m[field] = nowIso(ctx); changed++; }
  for (const n of state.notifications) if (n.thread_flight_id === flight.id && n.unread && n.roles?.includes(user.role)) { n.unread = false; changed++; }
  return changed;
}

/** This reader has the thread open: its messages, and the bell's message about them, are read. @returns {number} how many changed */
export function markThreadRead(state, flightId, ctx) {
  assertCan(ctx.user, 'airline_thread:read');
  return markSeen(state, flightOf(state, ctx.user, flightId), ctx.user, ctx);
}

/** One flight's thread, oldest first. */
export function threadFor(state, user, flightId) {
  assertCan(user, 'airline_thread:read');
  const flight = flightOf(state, user, flightId);
  const messages = mine(state, user).filter((m) => m.flight_id === flight.id).sort(byTime)
    // Two devices can send the same reminder before either has seen the other's: shown once.
    .filter((m, i, all) => m.from !== 'system' || !all.slice(0, i).some((x) => x.from === 'system' && x.title === m.title && x.text === m.text));
  return {
    flight: { id: flight.id, label: flightLabel(flight), airline_code: flight.airline_code, cut_off_at: flight.cut_off_at, status: flight.status },
    messages, canWrite: can(user, 'airline_thread:write') && flight.status !== 'Completed',
    /** Nobody at the airline can read it yet. */
    noAccount: !state.users.some((u) => u.role === ROLE.AIRLINE && u.airline_code === flight.airline_code && u.status !== 'Disabled'),
  };
}

/** Every thread a person has written in, unread first, then the latest message first. */
export function threadsFor(state, user) {
  assertCan(user, 'airline_thread:read');
  const unread = isUnread(user);
  const flights = new Map(myFlights(state, user).map((f) => [f.id, f]));
  const byFlight = new Map();
  for (const m of mine(state, user)) if (m.from !== 'system' && flights.has(m.flight_id)) byFlight.set(m.flight_id, [...(byFlight.get(m.flight_id) || []), m]);
  return [...byFlight].map(([id, list]) => {
    const last = list.sort(byTime).at(-1);
    return { flightId: id, label: flightLabel(flights.get(id)), airline_code: flights.get(id).airline_code, last, unread: list.filter(unread).length };
  }).sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0) || byTime(b.last, a.last));
}

/** Flights a new conversation can be started on: not closed, no person has written yet. By cut-off. */
export function flightsToWriteAbout(state, user) {
  const has = new Set(threadsFor(state, user).map((t) => t.flightId));
  return myFlights(state, user).filter((f) => !has.has(f.id) && f.status !== 'Completed')
    .sort((a, b) => String(a.cut_off_at || '9').localeCompare(String(b.cut_off_at || '9')))
    .map((f) => ({ id: f.id, label: flightLabel(f) }));
}

/** Messages waiting for this reader: a badge, a card, a chip. `byFlight` = flight id → count. */
export function unreadMessages(state, user) {
  if (!user || !can(user, 'airline_thread:read')) return { count: 0, byFlight: {}, first: null };
  const waiting = threadsFor(state, user).filter((t) => t.unread);
  return { count: waiting.reduce((n, t) => n + t.unread, 0), byFlight: Object.fromEntries(waiting.map((t) => [t.flightId, t.unread])), first: waiting[0] || null };
}
