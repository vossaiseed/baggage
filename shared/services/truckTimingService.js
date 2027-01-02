/**
 * truckTimingService — when each truck should leave, and when it will be there. Read-only: it works everything out
 * from the visits, trips and flights each time it is asked, so a slower check-in or an absent traveler moves the time
 * by itself. Nothing is sent from here; the Transport Manager does that (transportService).
 *
 *   collectionPlan   per building: when its bags will be ready
 *   sendPlan         per building: when to send the truck
 *   tripTimes        a truck on the road: due at each building and at the warehouse
 *   airportPlan      per warehouse: when screening starts, when to send the airport truck
 */
import { ROLE } from '../constants.js';
import { addressKey } from '../address.js';
import { plannedFor } from '../visitOwner.js';
import { isSetAside } from '../securityBlock.js';
import { stageAt, windowFor } from '../time/window.js';
import { sendWindow, truckTiming } from '../time/truckTiming.js';
import { truckTimes } from './truckTimesService.js';
import { flightPriorities, visitMinutes } from './checkinService.js';
import { inboundTrips, truckAtBuilding, truckShares, truckHolds } from './transportService.js';

const M = 60e3;
const ms = (d) => new Date(d).getTime();
const TO_VISIT = ['Assigned', 'Rescheduled', 'En Route', 'Arrived'];
const MOVING = ['En Route', 'Arrived'];
const OPEN = [...TO_VISIT, 'Collected', 'Handed to Transport'];
const BEFORE_TRUCK = ['Declared', 'Data Verified', 'Tag Assigned', 'Checked-in'];

/** Everyone written at one address; a residence with no building name stands alone. */
export const buildingKey = (residence) => addressKey(residence) || residence?.id || null;

/**
 * When the last bags of each building will be handed over, so loading can start.
 *
 * A collector at a building finishes the person they are with, then the others there, at the pace Backend → Check-in
 * uses. A building nobody has set off for is an ESTIMATE: it takes its turn behind the collector's other work, most
 * urgent flight first. Visits Ops gave to one person wait for that person, also when a colleague is free or already at
 * the building; the building is ready when the last of them is done. A flight whose collection has not opened yet does not hold the building back.
 * @param {any} state @param {number} now
 * @returns {Map<string, { readyAt: number|null, basis: 'waiting'|'firm'|'estimate'|'none', visitsLeft: number, closesAt: number|null, afterClose: boolean }>}
 */
export function collectionPlan(state, now) {
  const pace = visitMinutes(state, now).minutes * M;
  const residences = new Map(state.residences.map((r) => [r.id, r]));
  const flights = new Map(state.flights.filter((f) => !['Cancelled', 'Completed'].includes(f.status)).map((f) => [f.id, f]));
  const owing = new Set(state.bags.filter((b) => !b.legacy && !b.withdrawn && !b.collection_trip_id && BEFORE_TRUCK.includes(b.status)).map((b) => b.traveler_id));

  const buildings = new Map();
  for (const a of state.collectionAssignments) {
    const residence = residences.get(a.residence_id);
    const flight = flights.get(a.flight_id);
    if (!residence || !flight || !OPEN.includes(a.status) || !owing.has(a.traveler_id)) continue;
    const key = buildingKey(residence);
    if (!buildings.has(key)) buildings.set(key, { key, name: String(residence.building || ''), areaId: a.collection_area_id, all: [] });
    buildings.get(key).all.push({ a, flight });
  }

  const place = new Map(flightPriorities(state, { now }).map((r, i) => [r.flight.id, i]));
  for (const b of buildings.values()) {
    const opened = ({ a, flight }) => !TO_VISIT.includes(a.status) || MOVING.includes(a.status) || !flight.cut_off_at || stageAt(now, flight.cut_off_at) !== 'before';
    const open = b.all.filter(opened);
    const mine = open.length ? open : b.all;
    b.visits = mine.map((x) => x.a);
    b.opensAt = open.length ? now : Math.min(...mine.map((x) => ms(windowFor(x.flight.cut_off_at).start)));
    b.closesAt = Math.min(...mine.map((x) => (x.flight.cut_off_at ? ms(windowFor(x.flight.cut_off_at).collection.end) : Infinity)));
    b.place = Math.min(...mine.map((x) => place.get(x.flight.id) ?? 99));
    b.toVisit = b.visits.filter((a) => TO_VISIT.includes(a.status)).length;
    /** Visits still to make per person; the key null is the work nobody was given. @type {Map<string|null, number>} */
    b.todo = new Map();
    for (const a of b.visits.filter((x) => TO_VISIT.includes(x.status))) { const id = plannedFor(state, a)?.id ?? null; b.todo.set(id, (b.todo.get(id) || 0) + 1); }
    b.toHandOver = b.visits.filter((a) => a.status === 'Collected').length;
  }

  // Collectors already on it: at a door first, then the ones on their way.
  const freeAt = new Map(state.users.filter((u) => u.role === ROLE.CHECKIN && u.status !== 'Disabled').map((u) => [u.id, now]));
  const working = [];
  for (const b of buildings.values()) {
    // Somebody checked in but not handed over also means the collector is still there.
    const team = [...new Set(b.visits.filter((a) => MOVING.includes(a.status) || (a.status === 'Collected' && b.toVisit)).map((a) => a.check_in_staff_id).filter(Boolean))];
    for (const id of team) {
      const own = b.visits.filter((a) => a.check_in_staff_id === id);
      const atDoor = own.filter((a) => a.status === 'Arrived');
      const finished = own.filter((a) => a.collected_at).map((a) => ms(a.collected_at));
      const here = atDoor.length > 0 || !own.some((a) => a.status === 'En Route');
      const since = Math.max(...finished, ...(atDoor.length ? [Math.min(...atDoor.map((a) => ms(a.arrived_at)))] : []));
      const eta = Math.min(...own.filter((a) => a.status === 'En Route').map((a) => ms(a.eta || now)));
      working.push({ b, id, here, begins: here ? since : eta, people: (b.todo.get(id) || 0) + Math.ceil((b.todo.get(null) || 0) / team.length) });
    }
    if (team.length) for (const id of [...team, null]) b.todo.delete(id); // what stays waits for someone who has not set off
  }
  working.sort((x, y) => Number(y.here) - Number(x.here) || x.begins - y.begins);
  const seen = new Set();
  for (const w of working) {
    const cursor = freeAt.get(w.id) ?? now;
    // The person at the door may be nearly done; one who takes longer than usual is taken as finishing now.
    if (!w.people) { // the rest here is a colleague's: this one only hands over
      w.b.readyAt = Math.max(w.b.readyAt ?? 0, now);
      w.b.basis = 'firm';
      continue;
    }
    const done = w.here && !seen.has(w.id) ? Math.max(w.begins + pace, now) + (w.people - 1) * pace
      : Math.max(w.begins, cursor, now) + w.people * pace;
    seen.add(w.id);
    if (freeAt.has(w.id)) freeAt.set(w.id, done);
    w.b.readyAt = Math.max(w.b.readyAt ?? 0, done);
    w.b.basis = 'firm';
  }

  for (const b of [...buildings.values()].filter((x) => !x.basis || x.todo.size).sort((x, y) => x.opensAt - y.opensAt || x.place - y.place || x.name.localeCompare(y.name))) {
    if (!b.toVisit) {
      b.basis = b.toHandOver ? 'firm' : 'waiting';
      b.readyAt = b.toHandOver ? now : Math.max(...b.visits.map((a) => ms(a.handed_at || now)));
      continue;
    }
    b.basis = 'estimate';
    for (const [id, count] of [...b.todo].sort((x, y) => Number(y[0] !== null) - Number(x[0] !== null))) { // given to someone first, then whoever is free
      const who = id ?? state.users.filter((u) => freeAt.has(u.id) && (u.all_areas || u.area_id === b.areaId)).sort((x, y) => freeAt.get(x.id) - freeAt.get(y.id))[0]?.id;
      if (!who) { b.basis = 'none'; b.readyAt = null; break; }
      const done = Math.max(freeAt.get(who), b.opensAt) + truckTiming().collectorTravelMinutes * M + count * pace;
      freeAt.set(who, done);
      b.readyAt = Math.max(b.readyAt ?? 0, done);
    }
  }

  return new Map([...buildings.values()].map((b) => [b.key, {
    readyAt: b.readyAt, basis: b.basis, visitsLeft: b.toVisit,
    closesAt: Number.isFinite(b.closesAt) ? b.closesAt : null, afterClose: b.readyAt !== null && b.readyAt > b.closesAt,
  }]));
}

/**
 * When to send a truck to each building, straight from the warehouse.
 * @returns {Map<string, any>} building key → its `collectionPlan` row + `drive`, `from`, `to`, `label`, `waitMinutes`
 */
export function sendPlan(state, now, plan = collectionPlan(state, now)) {
  const areaOf = new Map(state.residences.map((r) => [buildingKey(r), state.collectionAreas.find((a) => a.id === r.collection_area_id)]));
  const times = truckTimes(state, now);
  return new Map([...plan].map(([key, row]) => {
    const { minutes: drive, measured: driveMeasured } = times.drive(areaOf.get(key));
    if (row.readyAt === null) return [key, { ...row, drive, driveMeasured, from: null, to: null, label: 'later', waitMinutes: 0 }];
    return [key, { ...row, drive, driveMeasured, ...sendWindow({ readyAt: row.readyAt, drive, now, estimate: row.basis === 'estimate' }) }];
  }));
}

/**
 * A collection truck's times: due at each building in turn, then at the warehouse. A time that has passed without
 * being confirmed is taken as "now", never as something that already happened.
 * @returns {{ stops: { stop: any, eta: number, arrived: boolean, readyAt: number|null, waitMinutes: number }[], warehouseAt: number, estimate: boolean }}
 */
export function tripTimes(state, trip, now, plan = collectionPlan(state, now), shares = truckShares(state, now), times = truckTimes(state, now)) {
  const area = state.collectionAreas.find((a) => a.id === trip.area_from);
  const drive = times.drive(area).minutes * M;
  if (trip.status === 'Arrived') return { stops: [], warehouseAt: ms(trip.arrived_at), estimate: false };
  if (trip.status === 'En Route') return { stops: [], warehouseAt: Math.max(ms(trip.departed_at) + drive, now), estimate: false };
  let next = ms(trip.dispatched_at) + drive;
  let leaves = next;
  let estimate = false;
  const stops = [];
  for (const stop of (trip.stops || []).filter((x) => x.status !== 'Skipped')) {
    const row = plan.get(buildingKey(state.residences.find((r) => r.id === stop.residence_id)));
    const arrived = !!stop.arrived_at;
    const eta = arrived ? ms(stop.arrived_at) : Math.max(next, now);
    const readyAt = row?.readyAt ?? null;
    const collected = stop.status === 'Collected';
    if (collected) leaves = ms(stop.loaded_at || trip.loaded_at || now);
    else {
      leaves = Math.max(eta, readyAt ?? 0, now) + times.load((shares.ofStop.get(stop) || []).length) * M;
      if (row?.basis === 'estimate') estimate = true;
    }
    stops.push({ stop, eta, arrived, readyAt: collected ? null : readyAt, waitMinutes: readyAt && !collected ? Math.round((eta - readyAt) / M) : 0 });
    next = leaves + times.hop(area).minutes * M;
  }
  return { stops, warehouseAt: Math.max(leaves, now) + drive, estimate };
}

/** What the collector at a building sees of the truck. @returns {{ truckId: string, arrived: boolean, eta: number }|null} null = none sent */
export function truckFor(state, residenceId, now) {
  const found = truckAtBuilding(state, residenceId);
  if (!found || found.stop.status === 'Collected') return null;
  const row = tripTimes(state, found.trip, now).stops.find((x) => x.stop === found.stop);
  return row ? { truckId: found.trip.truck_id, arrived: row.arrived, eta: row.eta } : null;
}

/**
 * The airport truck for one warehouse: aim it at the start of screening of the first load that has no truck yet.
 * @returns {null | { truck: any, screeningAt: number, started: boolean, basis: 'waiting'|'firm'|'estimate', bags: number, from: number, to: number,
 *   label: string, waitMinutes: number, leavesAt: number, leaveBy: number|null, tooLate: boolean, overCapacity: number|null }} null = nothing here or coming
 */
export function airportPlan(state, warehouseId, now, plan = collectionPlan(state, now), shares = truckShares(state, now)) {
  const t = truckTiming();
  const times = truckTimes(state, now);
  const live = new Set(state.flights.filter((f) => f.status !== 'Cancelled').map((f) => f.id));
  const here = state.bags.filter((b) => b.warehouse_id === warehouseId && !b.legacy && live.has(b.flight_id) && ['Received at Warehouse', 'Screened'].includes(b.status)
    && !isSetAside(state, b)); // the truck does not wait for a bag with a prohibited item
  const unscreened = here.filter((b) => b.status === 'Received at Warehouse');
  const loads = inboundTrips(state, warehouseId).map((trip) => {
    const road = tripTimes(state, trip, now, plan, shares, times);
    const onBoard = state.bags.filter((b) => trip.bag_ids.includes(b.id) && live.has(b.flight_id));
    const stillToLoad = ['Dispatched', 'Loaded'].includes(trip.status) ? (trip.stops || []).filter((x) => x.status !== 'Skipped' && x.status !== 'Collected').flatMap((x) => shares.ofStop.get(x) || []) : [];
    return { bags: [...onBoard, ...stillToLoad], at: Math.max(road.warehouseAt + times.receive().minutes * M, now), estimate: road.estimate };
  }).filter((l) => l.bags.length).sort((a, b) => a.at - b.at);
  if (!here.length && !loads.length) return null;

  const first = here.length ? null : loads[0];
  const startedAt = here.map((b) => b.screening_started_at || b.screened_at).filter(Boolean).map(ms);
  const screeningAt = first ? first.at : startedAt.length ? Math.min(...startedAt) : Math.min(...here.map((b) => ms(b.received_at_warehouse_at || now)));
  const basis = !first ? 'waiting' : first.estimate ? 'estimate' : 'firm';
  const bags = first ? first.bags : here;
  const cutOffs = [...new Set(bags.map((b) => b.flight_id))].map((id) => state.flights.find((f) => f.id === id)?.cut_off_at).filter(Boolean).map((c) => ms(windowFor(c).drive.start));
  const leaveBy = cutOffs.length ? Math.min(...cutOffs) : null;
  const leavesAt = Math.max(screeningAt, now) + (times.screen(first ? bags.length : unscreened.length) + times.load(bags.length)) * M;
  const largest = Math.max(0, ...state.trucks.filter((x) => x.status !== 'Off duty').map(truckHolds));
  return {
    truck: state.trips.find((x) => x.type === 'Airport' && x.warehouse_id === warehouseId && ['Dispatched', 'Loaded'].includes(x.status)) || null,
    screeningAt, started: startedAt.length > 0, basis, bags: bags.length,
    ...sendWindow({ readyAt: screeningAt, drive: t.baseToWarehouseMinutes, now, estimate: basis === 'estimate' }),
    leavesAt, leaveBy, tooLate: leaveBy !== null && leavesAt > leaveBy, overCapacity: bags.length > largest ? largest : null,
  };
}
