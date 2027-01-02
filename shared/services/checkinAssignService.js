/**
 * checkinAssignService — Ops decides which Check-in Staff member goes to which residence
 * (docs/ops-assign-checkin-plan.md). The only place `assigned_staff_id` changes, apart from a traveler verified later,
 * who joins the building's person (`joinAssignment`).
 *
 *   assignFlights        live flights with visits, in the collection order, with how many travelers nobody has
 *   residenceBoard       one flight's residences: who has them and how far they are
 *   staffLoad            who can go there, and how much work each already has
 *   flightsToAssign      flights whose collection has opened with residences nobody has ("Do this next")
 *   workLeftBehind       what would be left without a person if this account were disabled or moved
 *   assignResidences · unassignResidences    everything is checked before anything changes. Before a visit has started,
 *                        or, with a reason, while the person is still on the way: the visit then goes back to "To visit"
 *
 * A residence = a building on one flight (`addressKey`). Assigning never touches a bag, an identity, a count or a scan.
 */
import { assertCan } from '../rbac.js';
import { ROLE } from '../constants.js';
import { addressKey, residenceOrder } from '../address.js';
import { flightLabel } from '../flight.js';
import { windowFor } from '../time/window.js';
import { assignedTo, canVisit, isStranded, NOT_STARTED, visitHolder } from '../visitOwner.js';
import { activeBags, flightPriorities, visitMinutes } from './checkinService.js';
import { audit, nowIso } from './audit.js';
import { notify } from './notify.js';
import { ServiceError } from './errors.js';

const ms = (at) => new Date(at).getTime();
const TO_VISIT = ['Assigned', 'Rescheduled', 'En Route', 'Arrived'];
const isLive = (f) => !!f && !f.legacy && !['Cancelled', 'Completed'].includes(f.status);
const visitsOf = (state, flightId) => state.collectionAssignments.filter((a) => a.flight_id === flightId && a.status !== 'Cancelled');
const LIVE = [...TO_VISIT, 'Traveler Absent', 'Collected'];
/** Free to give: not started, or the one who set off can no longer go there. */
const isFree = (state, a) => NOT_STARTED.includes(a.status) || (a.status === 'En Route' && isStranded(state, a));
const nobody = (state, a) => (NOT_STARTED.includes(a.status) ? !assignedTo(state, a) : a.status === 'En Route' && isStranded(state, a));

/* ───────────────────────── read models ───────────────────────── */

/** @returns {{ flight: any, travelers: number, unassigned: number, band: string, priority: number|null }[]} */
export function assignFlights(state, user, { now = Date.now() } = {}) {
  assertCan(user, 'assignment:assign');
  return flightPriorities(state, { now }).filter((r) => isLive(r.flight)).map((r) => {
    const visits = visitsOf(state, r.flight.id);
    return { flight: r.flight, band: r.band, priority: r.priority, travelers: visits.length, unassigned: visits.filter((a) => nobody(state, a)).length };
  }).filter((r) => r.travelers);
}

/**
 * One flight's residences. `state` of a row: `none` (at least one traveler nobody has) · `assigned` · `done` (no visit left).
 * `assignable` = the visits Ops may give to someone; `onTheWay` = the ones it may still change, with a reason;
 * `stuck` = people who are at the door but can no longer finish (a colleague in the area can).
 */
export function residenceBoard(state, user, flightId, { areaId = null, now = Date.now() } = {}) {
  assertCan(user, 'assignment:assign');
  const flight = state.flights.find((f) => f.id === flightId);
  if (!isLive(flight)) throw new ServiceError('NOT_FOUND', 'This flight is not open any more.');
  const residences = new Map(state.residences.map((r) => [r.id, r]));
  const travelers = new Map(state.travelers.map((t) => [t.id, t]));
  const groups = new Map();
  for (const a of visitsOf(state, flightId)) {
    if (areaId && a.collection_area_id !== areaId) continue;
    const residence = residences.get(a.residence_id) || null;
    const key = addressKey(residence) || `visit:${a.id}`;
    if (!groups.has(key)) groups.set(key, { key, residence, areaId: a.collection_area_id, visits: [] });
    groups.get(key).visits.push({ assignment: a, traveler: travelers.get(a.traveler_id) || null, residence, bags: activeBags(state, a).length, person: visitHolder(state, a), chosen: assignedTo(state, a) });
  }
  const rows = [...groups.values()].map((g) => {
    const count = (...st) => g.visits.filter((v) => st.includes(v.assignment.status)).length;
    const unassigned = g.visits.filter((v) => nobody(state, v.assignment)).length;
    const left = count(...NOT_STARTED, 'En Route', 'Arrived');
    g.visits.sort((x, y) => residenceOrder(x.residence, y.residence));
    // Nobody is "going" to a visit Ops has not given to anyone: only real holders are named.
    const people = [...new Map(g.visits.filter((v) => v.person && (!left || v.assignment.status !== 'Handed to Transport')).map((v) => [v.person.id, v.person])).values()];
    return {
      ...g, areaName: state.collectionAreas.find((x) => x.id === g.areaId)?.name || '', travelers: g.visits.length, bags: g.visits.reduce((n, v) => n + v.bags, 0),
      unassigned, assignable: g.visits.filter((v) => isFree(state, v.assignment)).map((v) => v.assignment.id), people,
      onTheWay: g.visits.filter((v) => v.assignment.status === 'En Route' && !isFree(state, v.assignment)).map((v) => v.assignment.id),
      stuck: [...new Set(g.visits.filter((v) => ['Arrived', 'Collected'].includes(v.assignment.status) && isStranded(state, v.assignment)).map((v) => v.person?.name || 'The person'))],
      // Two devices crossed: started by one person, given to another.
      crossed: g.visits.filter((v) => v.chosen && v.person && ['En Route', 'Arrived'].includes(v.assignment.status) && v.chosen.id !== v.person.id).map((v) => ({ startedBy: v.person.name, assignedTo: v.chosen.name }))[0] || null,
      progress: { toVisit: count('Assigned', 'Rescheduled'), absent: count('Traveler Absent'), onTheWay: count('En Route'), atDoor: count('Arrived'), toHandOver: count('Collected'), done: count('Handed to Transport') },
      state: unassigned ? 'none' : left ? 'assigned' : 'done',
    };
  });
  const rank = { none: 0, assigned: 1, done: 2 };
  rows.sort((x, y) => rank[x.state] - rank[y.state] || residenceOrder(x.residence, y.residence));
  const w = flight.cut_off_at ? windowFor(flight.cut_off_at).collection : null;
  const tally = (st) => rows.filter((r) => r.state === st).length;
  return {
    flight, rows, opensAt: w?.start || null, closesAt: w?.end || null, closed: !!w && ms(now) >= ms(w.end),
    areas: [...new Set(visitsOf(state, flightId).map((a) => a.collection_area_id))].map((id) => state.collectionAreas.find((x) => x.id === id)).filter(Boolean),
    summary: { none: tally('none'), assigned: tally('assigned'), done: tally('done') },
  };
}

/** Flights whose collection has opened and that still have residences nobody goes to, most urgent first. None with a single account. */
export function flightsToAssign(state, user, { now = Date.now() } = {}) {
  const flights = assignFlights(state, user, { now });
  if (activeCheckinStaff(state).length < 2) return [];
  return flights.filter((r) => r.unassigned && ['overdue', 'at_risk', 'open'].includes(r.band))
    .map((r) => ({ flight: r.flight, residences: residenceBoard(state, user, r.flight.id, { now }).summary.none }));
}

/**
 * The residences this person has and could not do any more if the account were disabled (`areaId` left out) or moved
 * to `areaId` (`'*'` = every area). `started` = travelers they are already on the way to, or with.
 * @returns {{ residences: number, started: number, flights: { flight: any, residences: number }[] }}
 */
export function workLeftBehind(state, user, staffId, areaId = null) {
  assertCan(user, 'assignment:assign');
  const flights = new Map(state.flights.filter(isLive).map((f) => [f.id, f]));
  const residences = new Map(state.residences.map((r) => [r.id, r]));
  const lost = state.collectionAssignments.filter((a) => flights.has(a.flight_id) && LIVE.includes(a.status) && visitHolder(state, a)?.id === staffId
    && (!areaId || (areaId !== '*' && a.collection_area_id !== areaId)));
  const byFlight = new Map();
  for (const a of lost) byFlight.set(a.flight_id, (byFlight.get(a.flight_id) || new Set()).add(addressKey(residences.get(a.residence_id)) || a.id));
  const rows = [...byFlight].map(([id, places]) => ({ flight: flights.get(id), residences: places.size }));
  return { residences: rows.reduce((n, r) => n + r.residences, 0), started: lost.filter((a) => !NOT_STARTED.includes(a.status)).length, flights: rows };
}

/** Active Check-in accounts: with one there is nobody to choose between. */
export const activeCheckinStaff = (state) => state.users.filter((u) => u.role === ROLE.CHECKIN && u.status !== 'Disabled');

/**
 * Everyone who could take these visits, with the visits each still has to make on every flight (these ones left out).
 * `late`: what they have up to this flight's cut-off, plus these visits, needs longer than there is before collection
 * closes. A warning only, and none while the cut-off is not confirmed.
 * @returns {{ user: any, areaName: string, canGo: boolean, visitsLeft: number, minutes: number, late: boolean }[]}
 */
export function staffLoad(state, user, ids, { now = Date.now() } = {}) {
  assertCan(user, 'assignment:assign');
  const wanted = new Set(ids);
  const visits = state.collectionAssignments.filter((a) => wanted.has(a.id));
  const flights = new Map(state.flights.filter(isLive).map((f) => [f.id, f]));
  const flight = flights.get(visits[0]?.flight_id) || null;
  const pace = visitMinutes(state, now).minutes;
  const w = flight?.cut_off_at && !flight.cut_off_provisional ? windowFor(flight.cut_off_at).collection : null;
  const time = w ? (ms(w.end) - Math.max(ms(now), ms(w.start))) / 60e3 : Infinity;
  const load = state.collectionAssignments.filter((a) => !wanted.has(a.id) && flights.has(a.flight_id) && TO_VISIT.includes(a.status))
    .map((a) => ({ who: visitHolder(state, a)?.id, cutOff: flights.get(a.flight_id).cut_off_at }));
  const adding = visits.filter((a) => NOT_STARTED.includes(a.status) || a.status === 'En Route').length;
  return activeCheckinStaff(state).map((u) => {
    const own = load.filter((x) => x.who === u.id);
    const before = own.filter((x) => x.cutOff && flight?.cut_off_at && ms(x.cutOff) <= ms(flight.cut_off_at)).length;
    return {
      user: u, areaName: u.all_areas ? 'All areas' : state.collectionAreas.find((x) => x.id === u.area_id)?.name || 'No area',
      canGo: visits.every((a) => canVisit(u, a.collection_area_id)), visitsLeft: own.length, minutes: own.length * pace, late: (before + adding) * pace > time,
    };
  }).sort((x, y) => Number(y.canGo) - Number(x.canGo) || x.visitsLeft - y.visitsLeft || x.user.name.localeCompare(y.user.name));
}

/* ───────────────────────── assign / remove ───────────────────────── */

/** The visits that may change (`may`), checked before anything changes. One that was started meanwhile is skipped and named. */
function pick(state, ids, may, ctx) {
  assertCan(ctx.user, 'assignment:assign');
  const wanted = [...new Set(ids || [])];
  if (!wanted.length) throw new ServiceError('NOTHING_SELECTED', 'Tick at least one traveler.');
  const visits = wanted.map((id) => state.collectionAssignments.find((a) => a.id === id));
  if (visits.some((a) => !a)) throw new ServiceError('NOT_FOUND', 'A visit was not found. Open the page again.');
  if (new Set(visits.map((a) => a.flight_id)).size > 1) throw new ServiceError('ONE_FLIGHT', 'Assign one flight at a time.');
  const flight = state.flights.find((f) => f.id === visits[0].flight_id);
  if (!isLive(flight)) throw new ServiceError('FLIGHT_CLOSED', 'This flight is cancelled or completed.');
  const ready = visits.filter(may);
  const skipped = visits.filter((a) => !ready.includes(a)).map((a) => ({ name: state.travelers.find((t) => t.id === a.traveler_id)?.name || a.id, status: a.status, by: visitHolder(state, a)?.name || null }));
  if (!ready.length) throw new ServiceError('ALREADY_STARTED', `Already started: ${skipped.map((x) => `${x.name} is "${x.status}"${x.by ? ` (${x.by})` : ''}`).join(', ')}.`);
  return { flight, ready, skipped };
}

/** "Hilton, Al Noor and 2 more". */
function placeNames(state, visits) {
  const names = new Map();
  for (const a of visits) {
    const r = state.residences.find((x) => x.id === a.residence_id);
    names.set(addressKey(r) || a.id, r?.building || state.travelers.find((t) => t.id === a.traveler_id)?.name || 'a residence');
  }
  const list = [...names.values()];
  return { count: list.length, text: list.length > 3 ? `${list.slice(0, 3).join(', ')} and ${list.length - 3} more` : list.join(', ') };
}
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** One message per person who loses visits, whoever gets them. */
function tellPrevious(state, moved, flight, now, ctx, reason = '') {
  const by = new Map();
  for (const { visit, was } of moved) for (const u of was) if (u.id !== now?.id && u.status !== 'Disabled') by.set(u.id, [...(by.get(u.id) || []), visit]);
  for (const [id, visits] of by) {
    const p = placeNames(state, visits);
    const onTheWay = moved.some((m) => m.turned && visits.includes(m.visit) && m.was.some((u) => u.id === id));
    notify(state, { user_id: id, title: onTheWay ? `Do not go to ${p.text}` : `${plural(p.count, 'residence')} no longer yours`, severity: onTheWay ? 'warning' : 'info',
      body: `${p.text} (${flightLabel(flight)}): ${now ? `${now.name} goes there now.` : 'not assigned to you any more.'}${onTheWay && reason ? ` Reason: ${reason}` : ''}`, link: `#/f/${flight.id}` }, ctx);
  }
}

/**
 * Give these visits to one person. Everyone concerned gets one message, however many travelers were ticked.
 * With a `reason`, visits somebody is on the way to change too: they go back to "To visit" and the traveler is told.
 * @param {any} state @param {{ ids: string[], staffId: string, reason?: string }} input @param {any} ctx
 * @returns {{ person: any, done: any[], skipped: any[], places: number }}
 */
export function assignResidences(state, { ids, staffId, reason = '' }, ctx) {
  const why = String(reason || '').trim();
  const { flight, ready, skipped } = pick(state, ids, (a) => isFree(state, a) || (a.status === 'En Route' && !!why), ctx);
  const person = state.users.find((u) => u.id === staffId && u.role === ROLE.CHECKIN);
  if (!person) throw new ServiceError('NO_PERSON', 'Choose who goes there.');
  if (person.status === 'Disabled') throw new ServiceError('DISABLED', `${person.name}'s account is disabled.`);
  const far = ready.find((a) => !canVisit(person, a.collection_area_id));
  if (far) throw new ServiceError('WRONG_AREA', `${person.name} does not work in ${state.collectionAreas.find((x) => x.id === far.collection_area_id)?.name || 'this area'}. Change the area in Staff first.`);
  const moved = ready.map((visit) => {
    const holder = visitHolder(state, visit);
    // `was`: who has it now, and, when two devices crossed, also the one Ops had chosen. `turned`: someone is called back.
    const was = [...new Set([holder, assignedTo(state, visit)].filter(Boolean))];
    return { visit, was, turned: visit.status === 'En Route' && holder?.id !== person.id };
  }).filter((m) => m.turned || assignedTo(state, m.visit)?.id !== person.id);
  const places = placeNames(state, ready).count;
  if (!moved.length) return { person, done: [], skipped, places };
  for (const { visit, turned } of moved) {
    Object.assign(visit, { assigned_staff_id: person.id, assigned_by: ctx.user.id, assigned_at: nowIso(ctx) });
    if (!turned) continue;
    Object.assign(visit, { status: 'Assigned', eta: null, route_order: null });
    notify(state, { traveler_id: visit.traveler_id, title: 'Another collector will come', body: 'Please stay at your residence. You will get a message when your collector is on the way.' }, ctx);
  }
  const p = placeNames(state, moved.map((m) => m.visit));
  notify(state, { user_id: person.id, title: `${plural(p.count, 'residence')} assigned to you`, body: `${p.text} (${flightLabel(flight)}), ${plural(moved.length, 'traveler')}.`, link: `#/f/${flight.id}` }, ctx);
  tellPrevious(state, moved, flight, person, ctx, why);
  audit(state, ctx, { action: 'assignment.assign', entity: 'Flight', entityId: flight.id, before: { from: [...new Set(moved.flatMap((m) => m.was.map((u) => u.id)))] }, after: { to: person.id, visits: moved.map((m) => m.visit.id), called_back: moved.filter((m) => m.turned).map((m) => m.visit.id) }, note: why || undefined });
  return { person, done: moved.map((m) => m.visit), skipped, places };
}

/** Take the assignment off: the residence is open to everyone in the area again. */
export function unassignResidences(state, { ids }, ctx) {
  const { flight, ready, skipped } = pick(state, ids, (a) => NOT_STARTED.includes(a.status), ctx);
  const moved = ready.filter((a) => a.assigned_staff_id).map((visit) => ({ visit, was: [assignedTo(state, visit)].filter(Boolean) }));
  if (!moved.length) throw new ServiceError('NOT_ASSIGNED', 'Nobody is assigned here.');
  for (const { visit } of moved) Object.assign(visit, { assigned_staff_id: null, assigned_by: null, assigned_at: null });
  tellPrevious(state, moved, flight, null, ctx);
  audit(state, ctx, { action: 'assignment.unassign', entity: 'Flight', entityId: flight.id, before: { from: [...new Set(moved.flatMap((m) => m.was.map((u) => u.id)))] }, after: { visits: moved.map((m) => m.visit.id) } });
  return { done: moved.map((m) => m.visit), skipped };
}
