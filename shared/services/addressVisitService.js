/**
 * addressVisitService — one stop for everyone at the same address (docs/same-address-checkin-plan.md).
 *
 *   addressStops         a flight's customers as stops: one per address, in route order
 *   addressGroup         everyone I may confirm together with one traveler
 *   startRouteAtAddress · arriveAtAddress · handOverAtAddress    one tap for the ticked visits
 *   nextAtAddress        who is still waiting at this address after the one I just finished
 *
 * A group confirmation only ever says "the collector is at this address" or "these bags are on the pile". Each visit
 * still goes through checkinService's own `startRoute` / `markArrived` / `handToTransport`, with its own permission
 * check, times and history. Identity, count, weights, scans and the receipt stay one person at a time.
 */
import { assertCan, scopeFilter } from '../rbac.js';
import { addressKey, residenceOrder } from '../address.js';
import { activeBags, handToTransport, markArrived, startRoute } from './checkinService.js';
import { nowIso } from './audit.js';
import { notify } from './notify.js';
import { ServiceError } from './errors.js';
import { visitHolder, whoseVisit } from '../visitOwner.js';

const TO_START = ['Assigned', 'Rescheduled'];
/** Which statuses each tap moves. Arriving also takes a visit whose route was never started: one tap records both. */
export const ADDRESS_STEPS = Object.freeze({
  start: Object.freeze([...TO_START]),
  arrive: Object.freeze([...TO_START, 'En Route']),
  handover: Object.freeze(['Collected']),
});
/** Can I take this step for the visit? One Ops gave to a colleague cannot be started (arriving starts it too). */
export const canStep = (v, step) => ADDRESS_STEPS[step].includes(v.assignment.status) && !(v.whose === 'other' && TO_START.includes(v.assignment.status));

const flatOrder = (a, b) => String(a.residence?.flat_no ?? '').localeCompare(String(b.residence?.flat_no ?? ''), undefined, { numeric: true })
  || String(a.traveler?.name).localeCompare(String(b.traveler?.name));

/* ───────────────────────── read models ───────────────────────── */

/**
 * Group the items of `flightCustomers` into stops. Unfinished stops first; `number` counts the stops.
 * `order: 'route'` keeps the route order (nearest next); `'residence'` sorts by area, district, building and, inside a
 * shared address, by flat (`residenceOrder`). Imported addresses all carry their area's centre, so their route order
 * says little: the residence order is what the Check-in Staff see by default.
 * @param {any[]} items @param {{ order?: 'route'|'residence' }} [opts]
 */
export function addressStops(items, { order = 'route' } = {}) {
  const stops = new Map();
  for (const it of items) {
    const key = addressKey(it.residence) || `visit:${it.assignment.id}`;
    if (!stops.has(key)) stops.set(key, { key, residence: it.residence, mapsUrl: it.mapsUrl, items: [] });
    stops.get(key).items.push(it);
  }
  const rows = [...stops.values()].map((s) => {
    const count = (...st) => s.items.filter((i) => st.includes(i.assignment.status)).length;
    return {
      ...s,
      bags: s.items.reduce((n, i) => n + i.bags.length, 0),
      toStart: count(...TO_START), onTheWay: count('En Route'), atDoor: count('Arrived'), toHandOver: count('Collected'),
      absent: count('Traveler Absent'), done: count('Handed to Transport'),
      finished: s.items.every((i) => i.assignment.status === 'Handed to Transport'),
    };
  });
  if (order === 'residence') for (const r of rows) r.items.sort(flatOrder);
  // `items` arrive in route order, so the first seen is the nearest; only finished stops have to move down.
  return rows.sort((a, b) => Number(a.finished) - Number(b.finished) || (order === 'residence' ? residenceOrder(a.residence, b.residence) : 0))
    .map((s, i) => ({ ...s, number: i + 1 }));
}

/**
 * Everyone at this visit's address I may work on: the same flight, and other live flights of the same airline.
 * @returns {{ residence: any, flight: any, visits: { assignment: any, traveler: any, residence: any, flight: any, bags: any[], sameFlight: boolean, by: any, whose: string, holder: any }[] }}
 *   the visit asked for is first
 */
export function addressGroup(state, user, assignmentId) {
  const own = state.collectionAssignments.find((a) => a.id === assignmentId);
  if (!own) throw new ServiceError('NOT_FOUND', 'Assignment not found.');
  assertCan(user, 'assignment:update', own);
  const residences = new Map(state.residences.map((r) => [r.id, r]));
  const flights = new Map(state.flights.map((f) => [f.id, f]));
  const travelers = new Map(state.travelers.map((t) => [t.id, t]));
  const flight = flights.get(own.flight_id) || null;
  const key = addressKey(residences.get(own.residence_id));
  const visits = scopeFilter(user, 'collectionAssignments', state.collectionAssignments).filter((a) => {
    if (a.id === own.id) return true;
    const f = flights.get(a.flight_id);
    return key !== null && a.status !== 'Cancelled' && travelers.has(a.traveler_id) && !!f && !['Cancelled', 'Completed'].includes(f.status)
      && f.airline_code === flight?.airline_code && addressKey(residences.get(a.residence_id)) === key;
  }).map((a) => ({
    assignment: a, traveler: travelers.get(a.traveler_id), residence: residences.get(a.residence_id) || null, flight: flights.get(a.flight_id) || null,
    bags: activeBags(state, a), sameFlight: a.flight_id === own.flight_id,
    by: ['En Route', 'Arrived'].includes(a.status) ? state.users.find((u) => u.id === a.check_in_staff_id) || null : null,
    whose: whoseVisit(state, a, user), holder: visitHolder(state, a),
  })).sort((x, y) => Number(y.assignment.id === own.id) - Number(x.assignment.id === own.id) || Number(y.sameFlight) - Number(x.sameFlight)
    || String(x.flight?.cut_off_at).localeCompare(String(y.flight?.cut_off_at)) || flatOrder(x, y));
  return { residence: residences.get(own.residence_id) || null, flight, visits };
}

/** The next person waiting at the same address: my flight's first, then by flat. Null when nobody is. */
export function nextAtAddress(state, user, assignmentId) {
  return addressGroup(state, user, assignmentId).visits.find((v) => v.assignment.id !== assignmentId && v.assignment.status === 'Arrived' && v.whose !== 'other') || null;
}

/* ───────────────────────── one tap for several ───────────────────────── */

/**
 * The ticked visits that can take this step, checked before anything changes. Someone else may have moved one since
 * the list was opened: it is skipped and named, never an error, unless nobody is left.
 */
function pick(state, ids, step, ctx) {
  const wanted = [...new Set(ids || [])];
  if (!wanted.length) throw new ServiceError('NOTHING_SELECTED', 'Tick at least one traveler.');
  const { visits } = addressGroup(state, ctx.user, wanted[0]);
  const rows = wanted.map((id) => visits.find((v) => v.assignment.id === id));
  if (rows.some((r) => !r)) throw new ServiceError('NOT_SAME_ADDRESS', 'Only travelers at the same address, on the same airline, can be confirmed together.');
  for (const r of rows) assertCan(ctx.user, 'assignment:update', r.assignment);
  const ready = rows.filter((r) => canStep(r, step));
  const skipped = rows.filter((r) => !ready.includes(r)).map((r) => ({ id: r.assignment.id, name: r.traveler.name, status: ADDRESS_STEPS[step].includes(r.assignment.status) ? `assigned to ${r.holder.name}` : r.assignment.status, by: r.by && r.by.id !== ctx.user.id ? r.by.name : null }));
  if (rows.every((r) => ADDRESS_STEPS[step].includes(r.assignment.status)) && !ready.length) throw new ServiceError('NOT_YOURS', `Assigned to ${rows[0].holder.name}. Ask Operations to change it.`);
  if (!ready.length) throw new ServiceError('ALREADY_DONE', `Already done: ${skipped.map((x) => `${x.name} is "${x.status}"`).join(', ')}.`);
  return { ready, skipped };
}

/** One SMS per phone number: a group leader's phone is often on every pilgrim's record. */
function oncePerPhone() {
  const sent = new Set();
  return (residence) => {
    const phone = String(residence?.contact_phone || '').replace(/[^\d+]/g, '');
    if (!phone) return true;
    if (sent.has(phone)) return false;
    sent.add(phone);
    return true;
  };
}

/** Start the route to this address for the ticked visits. @returns {{ done: any[], skipped: any[] }} */
export function startRouteAtAddress(state, ids, opts, ctx) {
  const { ready, skipped } = pick(state, ids, 'start', ctx);
  const sms = oncePerPhone();
  return { done: ready.map((r) => startRoute(state, r.assignment.id, { ...opts, sms: sms(r.residence) }, ctx)), skipped };
}

/**
 * At the address: the ticked visits are all "Arrived" with the one location reading. A visit whose route was never
 * started is started here too; its traveler is told the collector is in the building, not that they are on the way.
 * @returns {{ done: any[], skipped: any[] }}
 */
export function arriveAtAddress(state, ids, { gps = null } = {}, ctx) {
  const { ready, skipped } = pick(state, ids, 'arrive', ctx);
  const done = ready.map((r) => {
    if (r.assignment.status !== 'En Route') {
      startRoute(state, r.assignment.id, { etaMinutes: 0, announce: false }, ctx);
      notify(state, { traveler_id: r.traveler.id, title: 'Your collector is at your building', body: `${ctx.user.name} is collecting bags at ${r.residence?.building || 'your address'} now. Please stay in your room.` }, ctx);
    }
    return markArrived(state, r.assignment.id, { gps }, ctx);
  });
  return { done, skipped };
}

/**
 * One pile, one hand-over: every ticked traveler's checked-in bags go to Transport, who get one message.
 * @returns {{ done: any[], skipped: any[], bags: number }}
 */
export function handOverAtAddress(state, ids, ctx) {
  const { ready, skipped } = pick(state, ids, 'handover', ctx);
  if (ready.length === 1) {
    const r = handToTransport(state, ready[0].assignment.id, ctx);
    return { done: [r.assignment], skipped, bags: r.bags };
  }
  const results = ready.map((r) => handToTransport(state, r.assignment.id, { ...ctx, now: nowIso(ctx) }, { announce: false }));
  const bags = results.reduce((n, r) => n + r.bags, 0);
  const res = ready[0].residence;
  notify(state, { role: 'transport_manager', title: `${bags} bag(s) ready at ${res.building}`, body: `${res.building}, ${res.district || ''} — ${ready.length} travelers, ready for the truck.`, link: '#/' }, ctx);
  return { done: results.map((r) => r.assignment), skipped, bags };
}
