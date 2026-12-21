/**
 * transportService — the Transport Manager's whole console: drivers, trucks, dispatch, reroute,
 * the window board, AND running each trip (pickup count match -> load -> depart -> arrive). There
 * is no separate Transport Staff role; the Manager both assigns a trip and works it through.
 *
 * Collection trips move checked-in bags from a residence pickup point (CollectionArea) to the
 * warehouse. There is no per-bag scan at the pickup point (checkinService.handToTransport already
 * counted the bags) — only a count match against that log, enforced before any bag status moves.
 *
 * Airport trips (warehouse -> airport) are dispatched to a driver + truck: the warehouse loads and
 * closes the truck, the Manager seals it, drives it ("In Transit to Airport") and hands it to the
 * Airport Coordinator, who offloads it (shared/services/airportService.js).
 */
import { assertCan, scopeFilter } from '../rbac.js';
import { makeDriver, makeTruck, makeTrip } from '../models.js';
import { advanceBag } from './bagService.js';
import { audit, nextCounter, nowIso } from './audit.js';
import { notify } from './notify.js';
import { raiseException } from './exceptionService.js';
import { forecast, computeAlerts } from '../time/window.js';
import { recordScan } from './scanService.js';
import { ServiceError } from './errors.js';

const ACTIVE_TRIP_STATUSES = ['Dispatched', 'Loaded', 'En Route'];

function findArea(state, id) {
  const a = (state.collectionAreas || []).find((x) => x.id === id);
  if (!a) throw new ServiceError('NOT_FOUND', `Collection area ${id} not found.`);
  return a;
}
function findDriver(state, id) {
  const d = (state.drivers || []).find((x) => x.id === id);
  if (!d) throw new ServiceError('NOT_FOUND', `Driver ${id} not found.`);
  return d;
}
function findTruck(state, id) {
  const t = (state.trucks || []).find((x) => x.id === id);
  if (!t) throw new ServiceError('NOT_FOUND', `Truck ${id} not found.`);
  return t;
}
function findTrip(state, id, user) {
  const t = (state.trips || []).find((x) => x.id === id);
  if (!t) throw new ServiceError('NOT_FOUND', `Trip ${id} not found.`);
  assertCan(user, 'trip:read', t);
  return t;
}

/** Next free id for a prefix, based on existing rows — safe even when some were seeded directly (not via a counter). */
function nextId(rows, prefix, pad = 3) {
  const used = rows.map((r) => r.id).filter((id) => id?.startsWith(`${prefix}-`)).map((id) => Number(id.slice(prefix.length + 1))).filter(Number.isFinite);
  return `${prefix}-${String(Math.max(0, ...used) + 1).padStart(pad, '0')}`;
}

/* ───────────────────────── drivers ───────────────────────── */

export function listDrivers(state, user) {
  assertCan(user, 'driver:read');
  return [...state.drivers].sort((a, b) => a.id.localeCompare(b.id));
}

export function createDriver(state, input, ctx) {
  assertCan(ctx.user, 'driver:create');
  const name = String(input?.name || '').trim();
  if (name.length < 2) throw new ServiceError('INVALID', "The driver's name is required.");
  const id = nextId(state.drivers, 'DRV');
  const driver = makeDriver({ id, name, phone: input.phone || null, license_no: input.license_no || null, area_id: input.area_id || null });
  state.drivers.push(driver);
  audit(state, ctx, { action: 'driver.create', entity: 'Driver', entityId: driver.id, after: { name: driver.name } });
  return driver;
}

/** @param {'Available'|'Off duty'} status a Busy driver must finish or be rerouted off their trip first */
export function setDriverStatus(state, id, status, ctx) {
  assertCan(ctx.user, 'driver:update');
  const d = findDriver(state, id);
  if (!['Available', 'Off duty'].includes(status)) throw new ServiceError('INVALID', 'Status must be Available or Off duty.');
  if (d.status === 'Busy') throw new ServiceError('BUSY', `${d.name} is on an active trip — reroute the trip first.`);
  const before = { status: d.status };
  d.status = status;
  audit(state, ctx, { action: 'driver.status', entity: 'Driver', entityId: d.id, before, after: { status } });
  return d;
}

/* ───────────────────────── trucks ───────────────────────── */

export function listTrucks(state, user) {
  assertCan(user, 'truck:read');
  return [...state.trucks].sort((a, b) => a.id.localeCompare(b.id));
}

export function createTruck(state, input, ctx) {
  assertCan(ctx.user, 'truck:create');
  const plate = String(input?.plate_no || '').trim();
  if (plate.length < 2) throw new ServiceError('INVALID', 'A plate number is required.');
  const id = nextId(state.trucks, 'TRK');
  const truck = makeTruck({ id, plate_no: plate, capacity_bags: Number(input.capacity_bags) || 80 });
  state.trucks.push(truck);
  audit(state, ctx, { action: 'truck.create', entity: 'Truck', entityId: truck.id, after: { plate_no: truck.plate_no } });
  return truck;
}

/** @param {'Available'|'Off duty'} status a Busy truck must finish or be rerouted off its trip first */
export function setTruckStatus(state, id, status, ctx) {
  assertCan(ctx.user, 'truck:update');
  const t = findTruck(state, id);
  if (!['Available', 'Off duty'].includes(status)) throw new ServiceError('INVALID', 'Status must be Available or Off duty.');
  if (t.status === 'Busy') throw new ServiceError('BUSY', `${t.id} is on an active trip — reroute the trip first.`);
  const before = { status: t.status };
  t.status = status;
  audit(state, ctx, { action: 'truck.status', entity: 'Truck', entityId: t.id, before, after: { status } });
  return t;
}

/* ───────────────────────── pickup stops (read model) ───────────────────────── */

/**
 * How ready one building is for a truck. Derived, never stored — `Verified` onward is what the
 * Manager may dispatch; `Blocked` must never be dispatched (there is nobody there to collect from).
 */
export const STOP_READINESS = Object.freeze(['Verified', 'Checking in', 'Ready', 'Collected', 'Blocked']);

/** Assignment statuses that mean "do not send a truck". */
const BLOCKED_ASSIGNMENT_STATUSES = Object.freeze(['Traveler Absent', 'Rescheduled', 'Cancelled']);
/** Assignment statuses that mean check-in is on site but has not handed over yet. */
const ON_SITE_ASSIGNMENT_STATUSES = Object.freeze(['En Route', 'Arrived', 'Collected']);

/** @param {object[]} assignments every assignment at one residence @returns {string} a STOP_READINESS */
function readinessOf(assignments, bags) {
  if (bags.loaded && bags.loaded === bags.total) return 'Collected';
  if (assignments.some((a) => a.status === 'Handed to Transport')) return 'Ready';
  if (assignments.some((a) => ON_SITE_ASSIGNMENT_STATUSES.includes(a.status))) return 'Checking in';
  if (assignments.every((a) => BLOCKED_ASSIGNMENT_STATUSES.includes(a.status))) return 'Blocked';
  return 'Verified';
}

/**
 * One row per BUILDING with a collection open — the unit a truck is sent to. A stop is a read
 * model derived from `collectionAssignments` grouped by `residence_id` (the same shape
 * `collectionDataService.collectionRows` uses), so the Dispatch screen and the trip screen can
 * never disagree about what is waiting where.
 *
 * `bags.checkedIn` is what a truck can actually load right now; `bags.total` is what the building
 * owes the flight. The two differ exactly while check-in is still working the door.
 * @param {object} state @param {object} user @param {{now?:number, areaId?:string|null}} [opts]
 */
export function pickupStops(state, user, { now = Date.now(), areaId = null } = {}) {
  assertCan(user, 'assignment:read');
  const ranks = new Map(forecast(state.flights, state.bags, now).map((f) => [f.id, f.priority_rank]));
  const live = scopeFilter(user, 'collectionAssignments', state.collectionAssignments)
    .filter((a) => a.residence_id && (!areaId || a.collection_area_id === areaId));

  const byResidence = new Map();
  for (const a of live) {
    if (!byResidence.has(a.residence_id)) byResidence.set(a.residence_id, []);
    byResidence.get(a.residence_id).push(a);
  }

  const rows = [];
  for (const [residenceId, assignments] of byResidence) {
    const residence = (state.residences || []).find((r) => r.id === residenceId);
    if (!residence) continue;
    const travelerIds = new Set(assignments.map((a) => a.traveler_id));
    const bagRows = (state.bags || []).filter((b) => travelerIds.has(b.traveler_id) && !b.legacy && !b.withdrawn);
    const bags = {
      total: bagRows.length,
      tagged: bagRows.filter((b) => b.status === 'Tag Assigned').length,
      checkedIn: bagRows.filter((b) => b.status === 'Checked-in' && !b.collection_trip_id).length,
      loaded: bagRows.filter((b) => b.collection_trip_id).length,
    };
    const flightIds = [...new Set(assignments.map((a) => a.flight_id).filter(Boolean))];
    const flights = flightIds.map((id) => state.flights.find((f) => f.id === id)).filter(Boolean);
    const flight = flights.slice().sort((a, b) => String(a.cut_off_at).localeCompare(String(b.cut_off_at)))[0] || null;
    let alertLevel = null;
    for (const f of flights) {
      for (const al of computeAlerts(now, f, state.bags)) {
        if (al.level === 'red') alertLevel = 'red';
        else if (al.level === 'amber' && alertLevel !== 'red') alertLevel = 'amber';
      }
    }
    rows.push({
      residence,
      area: (state.collectionAreas || []).find((x) => x.id === residence.collection_area_id) || null,
      flight,
      travelers: assignments.map((a) => ({
        assignment: a,
        traveler: (state.travelers || []).find((t) => t.id === a.traveler_id) || null,
      })),
      assignments,
      bags,
      readiness: readinessOf(assignments, bags),
      priorityRank: flightIds.length ? Math.min(...flightIds.map((id) => ranks.get(id) ?? 99)) : 99,
      alertLevel,
      openTrip: state.trips.find((t) => t.type === 'Collection' && ACTIVE_TRIP_STATUSES.includes(t.status)
        && (t.residence_ids || []).includes(residenceId)) || null,
    });
  }
  return rows.sort((a, b) => a.priorityRank - b.priorityRank
    || String(a.residence.building).localeCompare(String(b.residence.building)));
}

/** The stops a truck may still be sent to: not already collected, not blocked, no open trip. */
export function dispatchableStops(state, user, opts = {}) {
  return pickupStops(state, user, opts).filter((s) => !s.openTrip && !['Collected', 'Blocked'].includes(s.readiness));
}

/* ───────────────────────── window board (read-only) ───────────────────────── */

/**
 * One row per collection area: bags waiting for pickup, the most urgent flight behind them, and
 * the worst time-rule alert among the flights those bags belong to.
 * @returns {{ area: object, pendingPickups: number, priorityRank: number, alertLevel: string|null, openTrips: object[] }[]}
 */
export function windowBoard(state, user, { now = Date.now() } = {}) {
  assertCan(user, 'collectionArea:read');
  const ranks = new Map(forecast(state.flights, state.bags, now).map((f) => [f.id, f.priority_rank]));
  return state.collectionAreas.map((area) => {
    const waiting = eligibleBags(state, { areaId: area.id });
    const flightIds = [...new Set(waiting.map((b) => b.flight_id))];
    const priorityRank = flightIds.length ? Math.min(...flightIds.map((id) => ranks.get(id) ?? 99)) : 99;
    let alertLevel = null;
    for (const fid of flightIds) {
      const flight = state.flights.find((f) => f.id === fid);
      for (const a of computeAlerts(now, flight, state.bags)) {
        if (a.level === 'red') alertLevel = 'red';
        else if (a.level === 'amber' && alertLevel !== 'red') alertLevel = 'amber';
      }
    }
    const openTrips = state.trips.filter((t) => t.area_from === area.id && ACTIVE_TRIP_STATUSES.includes(t.status));
    return { area, pendingPickups: waiting.length, priorityRank, alertLevel, openTrips };
  }).sort((a, b) => a.priorityRank - b.priorityRank || a.area.id.localeCompare(b.area.id));
}

/* ───────────────────────── dispatch (Manager) ───────────────────────── */

/**
 * Bags actually handed to Transport at this pickup point (checkinService.handToTransport's log)
 * that no trip has claimed yet. This is "the check-in log" the pickup count is matched against —
 * not just any "Checked-in" bag, which may still be with check-in staff mid-flow.
 */
function eligibleBags(state, { areaId = null, residenceId = null } = {}) {
  const handed = new Set(
    state.collectionAssignments
      .filter((a) => a.status === 'Handed to Transport')
      .filter((a) => (areaId ? a.collection_area_id === areaId : true))
      .filter((a) => (residenceId ? a.residence_id === residenceId : true))
      .flatMap((a) => a.handed_bag_ids || []),
  );
  return state.bags.filter((b) => handed.has(b.id) && b.status === 'Checked-in' && !b.collection_trip_id);
}

/** @param {object} state @param {string} id @returns {object} the Residence */
function findResidence(state, id) {
  const r = (state.residences || []).find((x) => x.id === id);
  if (!r) throw new ServiceError('NOT_FOUND', `Residence ${id} not found.`);
  return r;
}

/**
 * Send a driver + truck to one or more BUILDINGS — creates a Collection trip with a stop per
 * residence, in the order given. Dispatch is allowed from `Verified` onward: the truck and the
 * Check-in Staff meet at the address, and the truck loads whatever check-in has handed over by the
 * time it is there.
 *
 * Every stop must sit in the same collection area — `area_from` is what routes the trip to a
 * warehouse and what `rbac`'s `area` scope matches on.
 * @param {object} state
 * @param {{residenceIds:string[], driverId:string, truckId:string}} input
 * @param {object} ctx
 */
export function dispatchCollectionTrip(state, input, ctx) {
  assertCan(ctx.user, 'dispatch:assign');
  const residenceIds = [...new Set(input?.residenceIds || [])];
  if (!residenceIds.length) throw new ServiceError('NO_STOPS', 'Choose at least one building for this truck.');

  const residences = residenceIds.map((id) => findResidence(state, id));
  const areaIds = [...new Set(residences.map((r) => r.collection_area_id))];
  if (areaIds.length > 1) throw new ServiceError('MIXED_AREAS', 'Every stop on one truck must be in the same collection area.');
  const area = findArea(state, areaIds[0]);

  const stopRows = pickupStops(state, ctx.user, { now: ctx.now ?? Date.now(), areaId: area.id });
  const byId = new Map(stopRows.map((r) => [r.residence.id, r]));
  for (const id of residenceIds) {
    const row = byId.get(id);
    if (!row) throw new ServiceError('NOTHING_TO_COLLECT', `${findResidence(state, id).building} has no collection to pick up.`);
    if (row.openTrip) throw new ServiceError('ALREADY_DISPATCHED', `${row.residence.building} is already on trip ${row.openTrip.id}.`);
    if (row.readiness === 'Collected') throw new ServiceError('NOTHING_TO_COLLECT', `${row.residence.building} has already been collected.`);
    if (row.readiness === 'Blocked') throw new ServiceError('STOP_BLOCKED', `Nobody is expecting a truck at ${row.residence.building} — the collection was cancelled or rescheduled.`);
  }

  const driver = findDriver(state, input.driverId);
  if (driver.status !== 'Available') throw new ServiceError('DRIVER_BUSY', `${driver.name} is not available.`);
  const truck = findTruck(state, input.truckId);
  if (truck.status !== 'Available') throw new ServiceError('TRUCK_BUSY', `${truck.id} is not available.`);

  // What the run is going to collect if every stop is ready by the time the truck gets there.
  const n = residenceIds.reduce((sum, id) => sum + (byId.get(id)?.bags.total ?? 0) - (byId.get(id)?.bags.loaded ?? 0), 0);

  const at = nowIso(ctx);
  const trip = makeTrip({
    id: `TRIP-${String(nextCounter(state, 'trip')).padStart(6, '0')}`, type: 'Collection', status: 'Dispatched',
    area_from: area.id, warehouse_id: area.warehouse_id, driver_id: driver.id, truck_id: truck.id,
    residence_ids: residenceIds,
    stops: residenceIds.map((id) => ({ residence_id: id, status: 'Pending', arrived_at: null, presented: null, loaded_count: 0, note: null })),
    expected_count: n, dispatched_at: at,
  });
  state.trips.push(trip);
  driver.status = 'Busy'; driver.truck_id = truck.id;
  truck.status = 'Busy'; truck.driver_id = driver.id;
  const where = residences.map((r) => r.building).join(', ');
  notify(state, { role: 'transport_manager', title: `Pickup dispatched — ${where}`, body: `${truck.id} / ${driver.name} is on the way to ${residenceIds.length} building(s) in ${area.name} for ${n} bag(s).`, link: `#/trips/${trip.id}` }, ctx);
  audit(state, ctx, { action: 'trip.dispatch', entity: 'Trip', entityId: trip.id, after: { area_from: area.id, residence_ids: residenceIds, driver_id: driver.id, truck_id: truck.id, expected_count: n } });
  return trip;
}

/**
 * Assign a driver + truck to the warehouse → airport leg. The Manager may send it to the screening
 * area as soon as bags are received — screening need not have happened, and the warehouse does not
 * ask for it. The warehouse screens, loads screened bags onto it ("Loaded to Airport Truck") and
 * closes the load; then the Manager seals and drives it (`departForAirport`).
 * @param {object} state @param {{warehouseId:string, driverId:string, truckId:string, airportId?:string}} input @param {object} ctx
 */
export function dispatchAirportTrip(state, input, ctx) {
  assertCan(ctx.user, 'dispatch:assign');
  const warehouseId = input?.warehouseId;
  if (!state.warehouses.some((w) => w.id === warehouseId)) throw new ServiceError('NOT_FOUND', `Warehouse ${warehouseId} not found.`);
  const cancelled = new Set(state.flights.filter((f) => f.status === 'Cancelled').map((f) => f.id));
  const here = state.bags.filter((b) => b.warehouse_id === warehouseId && !cancelled.has(b.flight_id));
  const unscreened = here.filter((b) => b.status === 'Received at Warehouse').length;
  const waiting = unscreened + here.filter((b) => b.status === 'Screened').length;
  if (waiting === 0) throw new ServiceError('NOTHING_TO_LOAD', 'No bags are waiting at this warehouse for the airport run.');
  if (state.trips.some((t) => t.type === 'Airport' && t.warehouse_id === warehouseId && ACTIVE_TRIP_STATUSES.includes(t.status))) {
    throw new ServiceError('ALREADY_DISPATCHED', 'An airport truck is already open at this warehouse.');
  }
  const driver = findDriver(state, input.driverId);
  if (driver.status !== 'Available') throw new ServiceError('DRIVER_BUSY', `${driver.name} is not available.`);
  const truck = findTruck(state, input.truckId);
  if (truck.status !== 'Available') throw new ServiceError('TRUCK_BUSY', `${truck.id} is not available.`);

  const at = nowIso(ctx);
  const trip = makeTrip({
    id: `TRIP-${String(nextCounter(state, 'trip')).padStart(6, '0')}`, type: 'Airport', status: 'Dispatched',
    warehouse_id: warehouseId, airport_id: input.airportId || state.airports[0]?.id || null,
    driver_id: driver.id, truck_id: truck.id, expected_count: waiting, dispatched_at: at,
  });
  state.trips.push(trip);
  driver.status = 'Busy'; driver.truck_id = truck.id;
  truck.status = 'Busy'; truck.driver_id = driver.id;
  notify(state, {
    role: 'warehouse_manager', title: `Airport truck ${truck.id} is at the screening area`,
    body: unscreened ? `${driver.name} is waiting. ${unscreened} bag(s) to screen, then scan them onto the truck.` : `${driver.name} is ready to load for the airport run.`,
    link: unscreened ? '#/screening' : '#/loading',
  }, ctx);
  notify(state, { role: 'transport_manager', title: `Airport run — ${truck.id}`, body: `${driver.name} is loading at the warehouse. Seal and drive it once the load is closed.`, link: `#/airport-trips` }, ctx);
  audit(state, ctx, { action: 'trip.dispatch_airport', entity: 'Trip', entityId: trip.id, after: { warehouse_id: warehouseId, driver_id: driver.id, truck_id: truck.id, expected_count: waiting } });
  return trip;
}

/* ───────────────────────── Collection trip flow (Manager) ───────────────────────── */

/** Collection trips, newest first. Scoped — the Manager's scope is `all`, so that is every area. */
export function listCollectionTrips(state, user, { includeDone = false } = {}) {
  const mine = scopeFilter(user, 'trips', state.trips).filter((t) => t.type === 'Collection');
  return mine.filter((t) => includeDone || ACTIVE_TRIP_STATUSES.includes(t.status))
    .sort((a, b) => b.dispatched_at.localeCompare(a.dispatched_at));
}

/** @param {object} trip @param {string} residenceId @returns {object} the stop row on the trip */
function findStop(trip, residenceId) {
  const stop = (trip.stops || []).find((x) => x.residence_id === residenceId);
  if (!stop) throw new ServiceError('NOT_FOUND', `${residenceId} is not a stop on trip ${trip.id}.`);
  return stop;
}

/**
 * Count match at ONE building, then load that building's bags (Checked-in -> Loaded to Collection
 * Truck). There is no per-bag scan here — the count is matched against check-in's hand-off log.
 *
 * Three outcomes, and they mean different things:
 *   `NOT_READY`  the truck is early — check-in has not handed anything over yet. A scheduling
 *                miss, NOT a missing bag, so it raises no exception.
 *   `ok: false`  the counts disagree — a Count Mismatch exception, and THIS STOP is blocked.
 *                The rest of the run is unaffected.
 *   `ok: true`   loaded; the stop is Collected and the truck can move on.
 * @returns {{ ok: boolean, code?: string, expected: number, presented: number, bagsLoaded?: number, message?: string, readiness?: string }}
 */
/**
 * Optional at the pickup building: scan the COLLECTION truck's QR (its id or plate) to confirm which truck
 * is taking the bags. The count match in `loadStop` is unchanged and does not require this scan.
 * @param {{ value:string, method:string, symbology?:string, device_id?:string }} scan
 * @returns {{ ok: boolean, result: string, message: string }}
 */
export function scanCollectionTruck(state, tripId, scan, ctx) {
  const trip = findTrip(state, tripId, ctx.user);
  assertCan(ctx.user, 'trip:update', trip);
  if (trip.type !== 'Collection') throw new ServiceError('INVALID_STATE', 'This is not a collection trip.');
  if (!['Dispatched', 'Loaded'].includes(trip.status)) throw new ServiceError('INVALID_STATE', `This trip is "${trip.status}" — it has already left the area.`);
  const truck = findTruck(state, trip.truck_id);
  const base = { step: 'COLLECTION_TRUCK_QR', method: scan.method, symbology: scan.symbology || 'QR', device_id: scan.device_id, raw_value: scan.value };
  const value = String(scan.value ?? '').trim().toUpperCase();
  if (value !== String(truck.id).toUpperCase() && value !== String(truck.plate_no ?? '').toUpperCase()) {
    recordScan(state, { ...base, result: 'UNKNOWN', note: `Expected ${truck.id}` }, ctx);
    return { ok: false, result: 'UNKNOWN', message: `That is not ${truck.id}'s QR code. Scan the truck at the building.` };
  }
  recordScan(state, { ...base, result: 'OK' }, ctx);
  trip.truck_scan_at = trip.truck_scan_at || nowIso(ctx);
  return { ok: true, result: 'OK', message: `${truck.id} confirmed.` };
}

export function loadStop(state, tripId, residenceId, { presented }, ctx) {
  const trip = findTrip(state, tripId, ctx.user);
  assertCan(ctx.user, 'trip:update', trip);
  if (!['Dispatched', 'Loaded'].includes(trip.status)) throw new ServiceError('INVALID_STATE', `This trip is "${trip.status}" — it has already left the area.`);
  const stop = findStop(trip, residenceId);
  if (stop.status === 'Collected') throw new ServiceError('ALREADY_LOADED', `${findResidence(state, residenceId).building} has already been loaded onto this truck.`);

  const residence = findResidence(state, residenceId);
  const bags = eligibleBags(state, { residenceId });

  // Early arrival: nothing has been handed over yet. Not an exception — nothing is missing.
  if (!bags.length) {
    const row = pickupStops(state, ctx.user, { now: ctx.now ?? Date.now() }).find((r) => r.residence.id === residenceId);
    const readiness = row?.readiness ?? 'Verified';
    return {
      ok: false, code: 'NOT_READY', readiness, expected: 0, presented: Number(presented) || 0,
      message: `Nothing has been handed over at ${residence.building} yet — check-in is "${readiness}". Wait, or move on and come back.`,
    };
  }

  const n = Number(presented);
  if (!Number.isInteger(n) || n < 0) throw new ServiceError('INVALID', 'Enter how many bags were handed over at this building.');
  if (n !== bags.length) {
    raiseException(state, {
      type: 'Count Mismatch', severity: 'Medium', area_id: trip.area_from,
      notes: `Pickup at ${residence.building} (${residence.district}): ${bags.length} bag(s) logged as checked-in, ${n} presented to ${trip.truck_id}.`,
    }, ctx);
    stop.status = 'Mismatch';
    stop.presented = n;
    return {
      ok: false, code: 'COUNT_MISMATCH', expected: bags.length, presented: n,
      message: `${bags.length} bag(s) expected from the check-in log at ${residence.building}; ${n} were presented. Resolve the mismatch before loading this building.`,
    };
  }

  const at = nowIso(ctx);
  for (const b of bags) {
    advanceBag(state, b.id, 'Loaded to Collection Truck', { user: ctx.user, now: ctx.now, countMatch: true, note: `Trip ${trip.id} · ${residence.building}` });
    b.collection_trip_id = trip.id;
  }
  trip.bag_ids = [...new Set([...(trip.bag_ids || []), ...bags.map((b) => b.id)])];
  stop.status = 'Collected';
  stop.presented = n;
  stop.loaded_count = bags.length;
  stop.arrived_at = stop.arrived_at || at;
  trip.status = 'Loaded';
  trip.loaded_at = trip.loaded_at || at;
  audit(state, ctx, { action: 'trip.load_stop', entity: 'Trip', entityId: trip.id, after: { residence_id: residenceId, bags: bags.length } });
  return { ok: true, expected: bags.length, presented: n, bagsLoaded: bags.length };
}

/**
 * Give up on one stop and leave it behind (nobody home, bags not ready and the window is closing).
 * Ops is told, because a skipped building still owes the flight its bags.
 */
export function skipStop(state, tripId, residenceId, reason, ctx) {
  const trip = findTrip(state, tripId, ctx.user);
  assertCan(ctx.user, 'trip:update', trip);
  if (!String(reason || '').trim()) throw new ServiceError('REASON_REQUIRED', 'Say why this building is being left behind.');
  const stop = findStop(trip, residenceId);
  if (stop.status === 'Collected') throw new ServiceError('ALREADY_LOADED', 'This building has already been loaded.');
  const residence = findResidence(state, residenceId);
  stop.status = 'Skipped';
  stop.note = String(reason).trim();
  raiseException(state, {
    type: 'Pickup Skipped', severity: 'Medium', area_id: trip.area_from,
    notes: `${trip.truck_id} left ${residence.building} (${residence.district}) without its bags: ${stop.note}`,
  }, ctx);
  audit(state, ctx, { action: 'trip.skip_stop', entity: 'Trip', entityId: trip.id, after: { residence_id: residenceId }, note: stop.note });
  return { trip, stop };
}

/**
 * Leave the area for the warehouse. Allowed once AT LEAST ONE stop is loaded — a truck that
 * collected two of its three buildings should not be held at the kerb. Stops still Pending are
 * recorded as Skipped and Ops is told, so nothing is silently abandoned.
 */
export function departTrip(state, tripId, ctx) {
  const trip = findTrip(state, tripId, ctx.user);
  assertCan(ctx.user, 'trip:update', trip);
  if (trip.status !== 'Loaded') throw new ServiceError('INVALID_STATE', 'Load at least one building before departing.');
  const left = (trip.stops || []).filter((x) => x.status === 'Pending' || x.status === 'Mismatch');
  for (const stop of left) {
    const residence = findResidence(state, stop.residence_id);
    const was = stop.status;
    stop.status = 'Skipped';
    stop.note = stop.note || (was === 'Mismatch' ? 'Count mismatch unresolved at departure.' : 'Not collected before the truck left.');
    raiseException(state, {
      type: 'Pickup Skipped', severity: 'Medium', area_id: trip.area_from,
      notes: `${trip.truck_id} departed without ${residence.building} (${residence.district}): ${stop.note}`,
    }, ctx);
  }
  trip.status = 'En Route';
  trip.departed_at = nowIso(ctx);
  const collected = (trip.stops || []).filter((x) => x.status === 'Collected').length;
  notify(state, {
    role: 'warehouse_manager', title: `${trip.truck_id} en route`,
    body: `${trip.bag_ids.length} bag(s) from ${collected} building(s) in ${findArea(state, trip.area_from).name}, ETA shortly.`,
  }, ctx);
  audit(state, ctx, { action: 'trip.depart', entity: 'Trip', entityId: trip.id, after: { stops_collected: collected, stops_skipped: left.length } });
  return trip;
}

/** Arrival at the warehouse ends Transport's responsibility for this trip; the driver/truck free up. */
export function arriveAtWarehouse(state, tripId, ctx) {
  const trip = findTrip(state, tripId, ctx.user);
  assertCan(ctx.user, 'trip:update', trip);
  if (trip.status !== 'En Route') throw new ServiceError('INVALID_STATE', 'Depart the pickup point before arriving at the warehouse.');
  trip.status = 'Arrived';
  trip.arrived_at = nowIso(ctx);
  const driver = state.drivers.find((d) => d.id === trip.driver_id);
  const truck = state.trucks.find((t) => t.id === trip.truck_id);
  if (driver) { driver.status = 'Available'; }
  if (truck) { truck.status = 'Available'; }
  notify(state, { role: 'warehouse_manager', title: `${trip.truck_id} arrived`, body: `${trip.bag_ids.length} bag(s) from ${findArea(state, trip.area_from).name} are at the gate.` }, ctx);
  audit(state, ctx, { action: 'trip.arrive', entity: 'Trip', entityId: trip.id, after: { bags: trip.bag_ids.length } });
  return trip;
}

/* ───────────────────────── Airport trip flow (Manager) ───────────────────────── */

/** Airport runs, newest first. */
export function listAirportTrips(state, user, { includeDone = false } = {}) {
  const mine = scopeFilter(user, 'trips', state.trips).filter((t) => t.type === 'Airport');
  return mine.filter((t) => includeDone || ACTIVE_TRIP_STATUSES.includes(t.status))
    .sort((a, b) => b.dispatched_at.localeCompare(a.dispatched_at));
}

/**
 * Seal the loaded airport truck and drive it. Every bag on board goes
 * "Loaded to Airport Truck" → "In Transit to Airport" (an idempotent status: re-confirming the
 * departure never fails). The seal number is what the Airport Coordinator checks on arrival.
 * @param {object} state @param {string} tripId @param {{sealNo:string}} input @param {object} ctx
 */
export function departForAirport(state, tripId, input, ctx) {
  const trip = findTrip(state, tripId, ctx.user);
  assertCan(ctx.user, 'trip:update', trip);
  if (trip.type !== 'Airport') throw new ServiceError('INVALID_STATE', 'This is not an airport run.');
  if (trip.status !== 'Loaded') throw new ServiceError('INVALID_STATE', `This truck is "${trip.status}" — the warehouse has not closed its load yet.`);
  const sealNo = String(input?.sealNo || '').trim();
  if (!sealNo) throw new ServiceError('SEAL_REQUIRED', 'Record the seal number fitted to the truck door.');
  if (!trip.bag_ids.length) throw new ServiceError('NOTHING_LOADED', 'There are no bags on this truck.');

  for (const id of trip.bag_ids) advanceBag(state, id, 'In Transit to Airport', { user: ctx.user, now: ctx.now, note: `Sealed ${sealNo} on ${trip.truck_id}` });
  trip.seal_no = sealNo;
  trip.status = 'En Route';
  trip.departed_at = nowIso(ctx);
  const airport = state.airports.find((a) => a.id === trip.airport_id);
  notify(state, {
    role: 'airport_coordinator', title: `${trip.truck_id} en route to ${airport?.code || 'the airport'}`,
    body: `${trip.bag_ids.length} bag(s), seal ${sealNo}.`, link: '#/dep/incoming',
  }, ctx);
  audit(state, ctx, { action: 'trip.depart_airport', entity: 'Trip', entityId: trip.id, after: { seal_no: sealNo, bags: trip.bag_ids.length } });
  return trip;
}

/** Arrival at the airport gate. The Coordinator checks the seal and offloads; the truck stays Busy until then. */
export function arriveAtAirport(state, tripId, ctx) {
  const trip = findTrip(state, tripId, ctx.user);
  assertCan(ctx.user, 'trip:update', trip);
  if (trip.type !== 'Airport') throw new ServiceError('INVALID_STATE', 'This is not an airport run.');
  if (trip.status !== 'En Route') throw new ServiceError('INVALID_STATE', 'Depart the warehouse before arriving at the airport.');
  trip.status = 'Arrived';
  trip.arrived_at = nowIso(ctx);
  notify(state, {
    role: 'airport_coordinator', title: `${trip.truck_id} at the gate`,
    body: `${trip.bag_ids.length} bag(s) — check seal ${trip.seal_no || '—'} before offloading.`, severity: 'warning', link: '#/dep/seal',
  }, ctx);
  audit(state, ctx, { action: 'trip.arrive_airport', entity: 'Trip', entityId: trip.id, after: { bags: trip.bag_ids.length } });
  return trip;
}

/**
 * Free the driver and truck a trip is holding. Fleet state only ever changes in this service —
 * the Airport Coordinator calls this once the truck has actually been emptied.
 * @param {object} state @param {object} trip
 */
export function releaseTripResources(state, trip) {
  const driver = state.drivers.find((d) => d.id === trip.driver_id);
  const truck = state.trucks.find((t) => t.id === trip.truck_id);
  if (driver && driver.status === 'Busy') driver.status = 'Available';
  if (truck && truck.status === 'Busy') truck.status = 'Available';
  return { driver, truck };
}

/* ───────────────────────── reroute (Manager) ───────────────────────── */

/**
 * Swap the driver and/or truck on an active trip (breakdown, driver unavailable, …). The
 * replaced resource goes "Off duty"; the new one must already be Available.
 * @param {{ reason: string, newDriverId?: string, newTruckId?: string }} input
 */
export function rerouteTrip(state, tripId, input, ctx) {
  const trip = findTrip(state, tripId, ctx.user);
  assertCan(ctx.user, 'reroute:create');
  if (!ACTIVE_TRIP_STATUSES.includes(trip.status)) throw new ServiceError('INVALID_STATE', `A trip that is "${trip.status}" cannot be rerouted.`);
  if (!String(input?.reason || '').trim()) throw new ServiceError('REASON_REQUIRED', 'A reason is required.');
  const fromDriverId = trip.driver_id;
  const fromTruckId = trip.truck_id;
  let toDriverId = fromDriverId;
  let toTruckId = fromTruckId;

  if (input.newTruckId && input.newTruckId !== fromTruckId) {
    const newTruck = findTruck(state, input.newTruckId);
    if (newTruck.status !== 'Available') throw new ServiceError('TRUCK_BUSY', `${newTruck.id} is not available.`);
    const oldTruck = state.trucks.find((t) => t.id === fromTruckId);
    if (oldTruck) { oldTruck.status = 'Off duty'; oldTruck.driver_id = null; }
    newTruck.status = 'Busy'; newTruck.driver_id = trip.driver_id;
    toTruckId = newTruck.id;
  }
  if (input.newDriverId && input.newDriverId !== fromDriverId) {
    const newDriver = findDriver(state, input.newDriverId);
    if (newDriver.status !== 'Available') throw new ServiceError('DRIVER_BUSY', `${newDriver.name} is not available.`);
    const oldDriver = state.drivers.find((d) => d.id === fromDriverId);
    if (oldDriver) { oldDriver.status = 'Available'; oldDriver.truck_id = null; }
    newDriver.status = 'Busy'; newDriver.truck_id = trip.truck_id;
    toDriverId = newDriver.id;
  }
  if (toDriverId === fromDriverId && toTruckId === fromTruckId) throw new ServiceError('NO_CHANGE', 'Choose a different driver or truck to reroute to.');

  trip.driver_id = toDriverId;
  trip.truck_id = toTruckId;
  const log = {
    id: `RRT-${String(nextCounter(state, 'reroute')).padStart(6, '0')}`, trip_id: trip.id, reason: input.reason.trim(),
    from_driver_id: fromDriverId, to_driver_id: toDriverId, from_truck_id: fromTruckId, to_truck_id: toTruckId,
    at: nowIso(ctx), by: ctx.user?.id ?? null,
  };
  state.rerouteLogs.push(log);
  audit(state, ctx, { action: 'trip.reroute', entity: 'Trip', entityId: trip.id, before: { driver_id: fromDriverId, truck_id: fromTruckId }, after: { driver_id: toDriverId, truck_id: toTruckId }, note: log.reason });
  return { trip, log };
}

/* ───────────────────────── reports ───────────────────────── */

/** Simple trip-history summary for the Transport Manager's Reports screen. */
export function reportSummary(state, { since } = /** @type {{since?:string|number|Date}} */ ({})) {
  const sinceMs = since ? new Date(since).getTime() : 0;
  const trips = state.trips.filter((t) => t.type === 'Collection' && new Date(t.dispatched_at).getTime() >= sinceMs);
  const arrived = trips.filter((t) => t.status === 'Arrived');
  const bagsMoved = arrived.reduce((n, t) => n + t.bag_ids.length, 0);
  const durations = arrived.filter((t) => t.arrived_at).map((t) => new Date(t.arrived_at).getTime() - new Date(t.dispatched_at).getTime());
  const avgMinutes = durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length / 60000) : null;
  const airport = state.trips.filter((t) => t.type === 'Airport' && new Date(t.dispatched_at).getTime() >= sinceMs);
  const airportArrived = airport.filter((t) => t.status === 'Arrived');
  return {
    tripsDispatched: trips.length, tripsArrived: arrived.length, tripsActive: trips.filter((t) => ACTIVE_TRIP_STATUSES.includes(t.status)).length,
    bagsMoved, avgMinutes, reroutes: state.rerouteLogs.filter((r) => trips.some((t) => t.id === r.trip_id)).length,
    airportTrips: airport.length, airportTripsArrived: airportArrived.length,
    airportBagsMoved: airportArrived.reduce((n, t) => n + t.bag_ids.length, 0),
    trips: [...trips, ...airport].sort((a, b) => b.dispatched_at.localeCompare(a.dispatched_at)),
  };
}
