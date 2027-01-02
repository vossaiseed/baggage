/**
 * checkinDeskService — the Backend check-in desk (Backend → Check-in): every residence visit, most urgent flight first,
 * and what only the desk can clear.
 *
 *   deskFlights     one row per flight, in `flightPriorities` order (the Check-in Staff home uses the same)
 *   deskFlight      one flight's travelers, grouped by what they need
 *   deskTraveler    one traveler: the visit's timeline, bags, open exceptions, receipt
 *   deskSummary     the numbers behind "Do this next" and the menu badge
 *   tellOps         the one thing it writes: Ops is told about a visit that can no longer happen
 *
 * It decides nothing new. Matching, tags, boarding passes and visits keep their own services, and the desk's buttons
 * call those. Backend never performs a check-in: it holds `assignment:manage`, not `assignment:update`.
 */
import { assertCan } from '../rbac.js';
import { addressKey } from '../address.js';
import { ROLE } from '../constants.js';
import { assignedTo, NOT_STARTED } from '../visitOwner.js';
import { collectionRows } from './collectionDataService.js';
import { bagsPastTheDoor, flightPriorities, visitMinutes } from './checkinService.js';
import { collectionOpenFor } from './travelerService.js';
import { isOpenException } from './exceptionService.js';
import { audit, nowIso } from './audit.js';
import { notify } from './notify.js';
import { ServiceError } from './errors.js';

const ms = (d) => new Date(d).getTime();
const at = (list) => list.filter(Boolean).sort().at(-1) || null;

/** A visit in progress with no recorded step for this long is shown as stuck. */
export const STUCK_AFTER_MIN = 45;

/** The groups of a flight page, in the order they are worked. */
export const DESK_GROUPS = Object.freeze([
  { id: 'needs', label: 'Needs Backend', hint: 'Only you can clear these.' },
  { id: 'absent', label: 'Absent', hint: 'Nobody was home. Send the collector back while collection is open.' },
  { id: 'progress', label: 'In progress', hint: 'A collector is on it. Nothing for you to do.' },
  { id: 'to_visit', label: 'To visit', hint: 'Ready, waiting for a collector.' },
  { id: 'not_ready', label: 'Not ready', hint: 'No visit yet: their data is not verified.' },
  { id: 'done', label: 'Done', hint: 'Handed to Transport.' },
]);

/**
 * What the desk has to clear for one traveler, most pressing first. `waiting: true` = a collector is standing at the
 * door until it is done.
 * @returns {{ kind: string, label: string, waiting: boolean, [k: string]: any }[]}
 */
function needsOf(state, row, a, bags, exceptions, now) {
  const t = row.traveler;
  const done = a?.status === 'Handed to Transport';
  const door = a?.status === 'Arrived';
  const out = [];
  if (done) return out;
  const add = (kind, label, more = {}) => out.push({ kind, label, waiting: door, ...more });

  if (a && !t.data_verified) {
    if (row.canVerify && row.match.status === 'matched') add('verify', 'Not verified yet');
    else if (row.stage === 'mismatch') add('fix', `Mismatch: ${row.match.fields.join(', ')}`);
    else add('data', row.match.status === 'missing' ? `Not in ${row.match.missing_from} data` : row.stageLabel);
  } else if (row.stage === 'recheck') {
    if (row.match.status === 'mismatch') add('fix', `Nusuk disagrees: ${row.match.fields.join(', ')}`, { waiting: false });
    else add('data', `Not in ${row.match.missing_from} data`, { waiting: false });
  }
  if (t.data_verified) {
    const extra = bags.filter((b) => b.status === 'Declared');
    if (extra.length) add('extra_tag', `${extra.length} added bag${extra.length === 1 ? ' needs' : 's need'} a tag`, { bags: extra.length });
    const untagged = bags.filter((b) => b.status === 'Data Verified' && !b.airline_tag_no);
    if (untagged.length) add('no_tag', `${untagged.length} bag${untagged.length === 1 ? '' : 's'} without an airline tag`, { bags: untagged.length });
  }
  for (const e of exceptions.filter((x) => x.type === 'Damaged Tag' && x.tag_id)) {
    const tag = state.bagTags.find((x) => x.id === e.tag_id);
    if (tag && !['Void', 'Unused'].includes(tag.status)) add('damaged_tag', `Damaged tag ${tag.lpn}`, { tagId: tag.id });
  }
  if (!a && t.data_verified && row.bags === 0) {
    if (row.canOpenCollection) add('arrange', 'Verified, but no visit yet');
    else if (row.noCollectionReason) {
      const open = collectionOpenFor(row.flight, { now });
      // The visit asks the address itself, not the copy on the traveler (`row.mapped` accepts either).
      const linked = state.collectionAreas.some((x) => x.id === row.residence?.collection_area_id);
      if (row.residence && !linked && open) add('area', 'The address has no collection area');
      else add('blocked', row.noCollectionReason, { toldAt: t.ops_told_at || null });
    }
  }
  // Nothing to check against until the airline sends a number, so that is not on the desk yet.
  if (t.data_verified && t.airline?.boarding_pass_no && !t.boarding_pass_verified && a?.status !== 'Collected') {
    add(t.boarding_pass_flag ? 'boarding_fix' : 'boarding', t.boarding_pass_flag ? 'Boarding pass does not match' : 'Boarding pass not verified', { waiting: false });
  }
  return out.sort((x, y) => Number(y.waiting) - Number(x.waiting));
}

/** Told Ops, but the visit is out of the desk's hands: it stays listed without counting as work waiting. */
const settled = (n) => n.kind === 'blocked' && !!n.toldAt;

function groupOf(a, needs) {
  const st = a?.status;
  if (st === 'Handed to Transport') return 'done';
  if (needs.some((n) => n.waiting)) return 'needs';
  if (st === 'Traveler Absent') return 'absent';
  if (needs.length) return 'needs';
  if (!a) return 'not_ready';
  return ['En Route', 'Arrived', 'Collected'].includes(st) ? 'progress' : 'to_visit';
}

const STATE_LABEL = {
  Assigned: 'To visit', Rescheduled: 'To visit again', 'En Route': 'On the way', Arrived: 'At the door',
  Collected: 'Checked in, not handed over yet', 'Handed to Transport': 'Handed to Transport', 'Traveler Absent': 'Absent',
};

/** Everything looked up once, so a flight of hundreds does not search the whole log per traveler. */
function indexes(state) {
  const lastStep = new Map();
  const seen = (id, when) => { if (id && when && (!lastStep.has(id) || lastStep.get(id) < when)) lastStep.set(id, when); };
  for (const e of state.auditLog || []) if (e.entity === 'CollectionAssignment') seen(e.entity_id, e.at);
  for (const e of state.scanEvents || []) seen(e.assignment_id, e.at);
  const byTraveler = (list) => {
    const m = new Map();
    for (const x of list) { if (!m.has(x.traveler_id)) m.set(x.traveler_id, []); m.get(x.traveler_id).push(x); }
    return m;
  };
  // One collector works a whole address at once: their latest step there counts for everyone still in the queue.
  const residences = new Map((state.residences || []).map((r) => [r.id, r]));
  const placeOf = (a) => `${a.check_in_staff_id}|${addressKey(residences.get(a.residence_id)) || a.id}`;
  const lastAtPlace = new Map();
  for (const a of state.collectionAssignments || []) {
    const step = ['Assigned', 'Rescheduled', 'Cancelled'].includes(a.status) ? null : at([a.route_started_at, a.arrived_at, a.collected_at, a.handed_at, lastStep.get(a.id)]);
    if (step && !(lastAtPlace.get(placeOf(a)) > step)) lastAtPlace.set(placeOf(a), step);
  }
  return {
    lastStep, placeOf, lastAtPlace,
    open: byTraveler((state.exceptions || []).filter(isOpenException)),
    visits: byTraveler((state.collectionAssignments || []).filter((a) => a.status !== 'Cancelled')),
    bags: byTraveler((state.bags || []).filter((b) => !b.withdrawn && !b.legacy)),
  };
}

/** One traveler as a desk row. */
function deskItem(state, row, ix, now) {
  const t = row.traveler;
  const a = (ix.visits.get(t.id) || []).filter((x) => x.flight_id === t.flight_id).at(-1) || null;
  const bags = (ix.bags.get(t.id) || []).filter((b) => !a || b.flight_id === a.flight_id);
  const exceptions = (ix.open.get(t.id) || []).filter((e) => !e.flight_id || e.flight_id === t.flight_id);
  const needs = needsOf(state, row, a, bags, exceptions, now);
  const group = groupOf(a, needs);
  const since = a ? at([a.created_at, a.route_started_at, a.arrived_at, a.absent_at, a.collected_at, a.handed_at, ix.lastStep.get(a.id)]) : null;
  const minutes = since ? Math.max(0, Math.round((ms(now) - ms(since)) / 60e3)) : null;
  const moving = ['En Route', 'Arrived', 'Collected'].includes(a?.status);
  const quietSince = moving ? at([since, ix.lastAtPlace.get(ix.placeOf(a))]) : null;
  const quietMinutes = quietSince ? Math.max(0, Math.round((ms(now) - ms(quietSince)) / 60e3)) : 0;
  const collector = a && a.status !== 'Assigned' && a.status !== 'Rescheduled' ? state.users.find((u) => u.id === a.check_in_staff_id) || null : null;
  const open = collectionOpenFor(row.flight, { now });
  return {
    row, traveler: t, assignment: a, bags, exceptions, needs, group, since, minutes,
    residence: row.residence, areaName: row.areaName, collector,
    assigned: a && NOT_STARTED.includes(a.status) ? assignedTo(state, a) : null, // Ops' choice, until someone is on the way
    status: a?.status || null,
    stateLabel: a ? STATE_LABEL[a.status] || a.status : row.stageLabel,
    tagged: bags.filter((b) => b.airline_tag_no).length,
    boardingPass: t.boarding_pass_verified ? 'Verified' : t.boarding_pass_flag ? 'Flagged' : t.airline?.boarding_pass_no ? 'Not verified' : 'No airline data',
    // Only while the collector is the one who has to move: at the door waiting for the desk is not "stuck".
    quietMinutes, place: a ? ix.placeOf(a) : null,
    stuck: moving && quietMinutes >= STUCK_AFTER_MIN && !needs.some((n) => n.waiting),
    identityFailed: a?.status === 'Arrived' && !a.identity?.verified && (a.identity_attempts || 0) >= 3,
    waitingForTruck: a?.status === 'Handed to Transport' && bags.some((b) => b.status === 'Checked-in'),
    canRevisit: a?.status === 'Traveler Absent' && open,
    missed: a?.status === 'Traveler Absent' && !open,
    toldAt: a ? a.ops_told_at || null : t.ops_told_at || null,
  };
}

/** Travelers nobody should visit: rejected ones (with Ops), and rebooked ones whose bags have left the residence. */
const onTheDesk = (i) => i.assignment || (!i.traveler.data_rejected && !bagsPastTheDoor(i.bags));

const areaOf = (i) => i.assignment?.collection_area_id ?? i.residence?.collection_area_id ?? null;

/** Is this traveler waiting for something the desk can do now? (Absent with collection closed and Ops told: no.) */
const needsDesk = (i) => i.needs.some((n) => !settled(n)) || i.canRevisit || (i.missed && !i.toldAt);

function tally(items) {
  const n = (f) => items.filter(f).length;
  const kinds = {};
  for (const i of items) for (const x of i.needs.filter((y) => !settled(y))) kinds[x.kind] = (kinds[x.kind] || 0) + 1;
  return {
    travelers: items.length,
    toVisit: n((i) => ['Assigned', 'Rescheduled'].includes(i.status)),
    onTheWay: n((i) => i.status === 'En Route'),
    atTheDoor: n((i) => i.status === 'Arrived'),
    toHandOver: n((i) => i.status === 'Collected'),
    absent: n((i) => i.status === 'Traveler Absent'),
    noVisit: n((i) => !i.assignment),
    done: n((i) => i.status === 'Handed to Transport'),
    waitingForTruck: n((i) => i.waitingForTruck),
    // Collectors, not travelers: one of them may be waiting with ten people of the same hotel.
    collectorWaiting: new Set(items.filter((i) => i.needs.some((x) => x.waiting)).map((i) => i.place)).size,
    stuck: n((i) => i.stuck),
    needsDesk: n(needsDesk),
    canVerify: n((i) => i.group === 'not_ready' && i.row.canVerify && i.row.match.status === 'matched'),
    needs: kinds,
  };
}

/** @returns {Map<string, any[]>} flight id → its desk rows */
function itemsByFlight(state, user, { now, areaId = null, airlineCode = null }) {
  assertCan(user, 'assignment:manage');
  const ix = indexes(state);
  const map = new Map();
  for (const row of collectionRows(state, user, { airlineCode, now })) {
    if (!row.flight) continue;
    const item = deskItem(state, row, ix, now);
    if (!onTheDesk(item) || (areaId && areaOf(item) !== areaId)) continue;
    if (!map.has(row.flight.id)) map.set(row.flight.id, []);
    map.get(row.flight.id).push(item);
  }
  return map;
}

/**
 * Flights with residence collections, in the order to work them. The filters hide travelers and flights; they never
 * change a flight's band or number, so P1 is the same flight whatever is filtered.
 * @param {object} state @param {object} user
 * @param {{ now?: number|string|Date, flightId?: string|null, areaId?: string|null, airlineCode?: string|null }} [opts]
 */
export function deskFlights(state, user, { now = Date.now(), flightId = null, areaId = null, airlineCode = null } = {}) {
  const items = itemsByFlight(state, user, { now, areaId, airlineCode });
  return flightPriorities(state, { now: ms(now) })
    .filter((r) => items.has(r.flight.id) && (!flightId || r.flight.id === flightId))
    .map((r) => ({ ...r, counts: tally(items.get(r.flight.id)) }));
}

/**
 * Within a group: the person being checked in while the collector waits, then the others at that door, then failed
 * identity and stuck visits, then whoever has waited longest.
 */
const urgency = (i) => (i.needs.some((n) => n.waiting) ? (i.assignment?.identity?.verified ? 0 : 1) : i.identityFailed ? 2 : i.stuck ? 3 : 4);

/**
 * One flight's travelers, grouped by what they need. Empty groups are left out.
 * @returns {(object & { groups: { id: string, label: string, hint: string, items: any[] }[] }) | null} null when it has none
 */
export function deskFlight(state, user, flightId, { now = Date.now(), areaId = null } = {}) {
  const items = itemsByFlight(state, user, { now, areaId }).get(flightId);
  const rank = flightPriorities(state, { now }).find((r) => r.flight.id === flightId);
  if (!items || !rank) return null;
  items.sort((x, y) => urgency(x) - urgency(y)
    || (x.assignment?.route_order ?? 99) - (y.assignment?.route_order ?? 99)
    || String(x.since || '9').localeCompare(String(y.since || '9')) || String(x.traveler.name).localeCompare(String(y.traveler.name)));
  return {
    ...rank, counts: tally(items),
    groups: DESK_GROUPS.map((g) => ({ ...g, items: items.filter((i) => i.group === g.id) })).filter((g) => g.items.length),
  };
}

/** The desk's workload: every flight's counts added up, and the flights themselves. */
export function deskSummary(state, user, { now = Date.now() } = {}) {
  const flights = deskFlights(state, user, { now });
  const sum = (k) => flights.reduce((n, f) => n + f.counts[k], 0);
  return { flights, needsDesk: sum('needsDesk'), collectorWaiting: sum('collectorWaiting'), pace: visitMinutes(state, now) };
}

/**
 * One traveler's visit from start to end. Read-only.
 * `timeline` lists every step; the ones not reached yet have `at: null`.
 */
export function deskTraveler(state, user, travelerId, { now = Date.now() } = {}) {
  assertCan(user, 'assignment:manage');
  const row = collectionRows(state, user, { now }).find((r) => r.traveler.id === travelerId);
  if (!row) throw new ServiceError('NOT_FOUND', 'Traveler not found.');
  const item = deskItem(state, row, indexes(state), now);
  const a = item.assignment;
  const log = (state.auditLog || []).filter((e) => (a && e.entity_id === a.id) || e.entity_id === travelerId);
  const last = (...actions) => log.filter((e) => actions.includes(e.action)).at(-1) || null;
  const scan = a ? (state.scanEvents || []).filter((e) => e.assignment_id === a.id && e.step === 'RESIDENCE_AIRLINE_TAG' && e.result === 'OK').at(-1) : null;
  const who = (id) => (id === 'SYSTEM' ? 'Check In' : state.users.find((u) => u.id === id)?.name || (id === travelerId ? row.traveler.name : null));
  const step = (label, when, by) => ({ label, at: when || null, by: when ? who(by) : null });
  // A second visit starts the story again: steps of the first one are older than the route it is on now.
  const waiting = !a || ['Assigned', 'Rescheduled'].includes(a.status);
  const routeAt = waiting ? null : a.route_started_at || last('assignment.start_route')?.at || a.arrived_at;
  const since = (when) => (routeAt && when && ms(when) >= ms(routeAt) ? when : null);
  const thisRun = (e) => (e && since(e.at) ? e : null);
  const absentNow = a?.status === 'Traveler Absent';
  const absent = a?.absent_at ? [step('Traveler was absent', a.absent_at, a.check_in_staff_id)] : [];
  const count = thisRun(last('checkin.bag_count'));
  // Each bag is tagged and weighed in one go, so it is one step: done when the last bag has both.
  const lastBag = [thisRun(last('checkin.weigh')), thisRun(scan)].filter(Boolean).sort((x, y) => ms(x.at) - ms(y.at)).at(-1);
  const bagsDone = !!a && (!!a.collected_at || (item.bags.length > 0 && item.bags.every((b) => b.tag_verified && b.weight_kg > 0)));
  const verify = last('traveler.verify', 'traveler.verify_flight_data_only');
  const revisit = last('assignment.revisit', 'assignment.reschedule');
  const timeline = [
    step('Data verified', verify?.at, verify?.user_id),
    step('Visit opened', a?.created_at, null),
    ...(absentNow ? [] : absent),
    ...(revisit ? [step('Put back on the list', revisit.at, revisit.user_id)] : []),
    step('Route started', routeAt, a?.check_in_staff_id),
    step('Arrived', since(a?.arrived_at), a?.check_in_staff_id),
    ...(absentNow ? absent : []),
    step('Identity confirmed', a?.identity?.verified ? since(a.identity.at) : null, a?.identity?.by),
    step('Boarding pass given', a?.boarding_pass?.handed ? since(a.boarding_pass.at) : null, a?.boarding_pass?.by),
    step('Bags counted', count?.at, count?.user_id),
    step('Bags tagged and weighed', bagsDone ? lastBag?.at : null, lastBag?.user_id),
    step('Checked in, receipt sent', a?.collected_at, a?.check_in_staff_id),
    step('Handed to Transport', a?.handed_at, a?.check_in_staff_id),
  ];
  return { ...item, timeline, receipt: a?.receipt || null };
}

/**
 * Tell Ops about a visit that can no longer happen: the traveler was absent and collection has closed, or it cannot
 * be opened at all. Once per visit.
 */
export function tellOps(state, travelerId, ctx) {
  assertCan(ctx.user, 'assignment:manage');
  const now = nowIso(ctx);
  const d = deskTraveler(state, ctx.user, travelerId, { now: ms(now) });
  const blocked = d.needs.find((n) => n.kind === 'blocked');
  if (!d.missed && !blocked) throw new ServiceError('INVALID_STATE', d.canRevisit ? 'Collection is still open: send the collector back instead.' : 'This visit does not need Ops.');
  if (d.toldAt) throw new ServiceError('ALREADY_TOLD', 'Ops has already been told about this traveler.');
  const code = d.row.flightCode || 'no flight';
  notify(state, {
    role: ROLE.OPS_MANAGER, severity: 'critical', title: `${code}: ${d.traveler.name}'s bags were not collected`,
    body: `${d.missed ? 'The traveler was absent and residence collection has closed.' : blocked.label} Decide what happens to the bags${d.residence?.contact_phone ? `. Phone ${d.residence.contact_phone}` : ''}.`,
  }, ctx);
  (d.assignment || d.traveler).ops_told_at = now;
  audit(state, ctx, { action: 'assignment.tell_ops', entity: d.assignment ? 'CollectionAssignment' : 'Traveler', entityId: d.assignment?.id || travelerId, after: { reason: d.missed ? 'absent, collection closed' : blocked.label } });
  return d.traveler;
}
