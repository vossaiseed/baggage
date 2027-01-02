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
 * closes the truck with a sealed Transport voucher, the Manager drives it ("In Transit to Airport") and hands it to the
 * Airport Coordinator, who offloads it (shared/services/airportService.js).
 */
import { getConfig } from '../config.js';
import { assertCan, scopeFilter } from '../rbac.js';
import { makeDriver, makeTruck, makeTrip } from '../models.js';
import { advanceBag } from './bagService.js';
import { audit, nextCounter, nowIso } from './audit.js';
import { notify } from './notify.js';
import { raiseException } from './exceptionService.js';
import { forecast, computeAlerts, stageAt } from '../time/window.js';
import { truckTiming } from '../time/truckTiming.js';
import { truckTimes } from './truckTimesService.js';
import { outlookContext, areaOutlook, areaFlightIds } from './forecastService.js';
import { addressKey } from '../address.js';
import { recordScan } from './scanService.js';
import { assertLoadClear } from './securityCheckService.js';
import { isSetAside } from '../securityBlock.js';
import { onVoucher, voucherNo, voucherProblem, withdrawVoucher } from '../transportVoucher.js';
import { ServiceError } from './errors.js';
import { flightLabel } from '../flight.js';
import { truckIsAt } from '../tripStatus.js';

const ACTIVE_TRIP_STATUSES = ['Dispatched', 'Loaded', 'En Route'];
/** The truck has not left the area: it can still load. */
const AT_THE_DOOR = ['Dispatched', 'Loaded'];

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

/** The number decides which buildings a truck is suggested for and how much it may load. */
function wholeCapacity(value) {
  const n = String(value ?? '').trim() === '' ? NaN : Number(value);
  if (!Number.isInteger(n) || n < 1) throw new ServiceError('INVALID', 'Enter how many bags the truck holds, as a whole number.');
  return n;
}

export function createTruck(state, input, ctx) {
  assertCan(ctx.user, 'truck:create');
  const plate = String(input?.plate_no || '').trim();
  if (plate.length < 2) throw new ServiceError('INVALID', 'A plate number is required.');
  const id = nextId(state.trucks, 'TRK');
  const capacity = String(input.capacity_bags ?? '').trim() === '' ? 80 : wholeCapacity(input.capacity_bags); // empty = the usual 80
  const truck = makeTruck({ id, plate_no: plate, capacity_bags: capacity });
  state.trucks.push(truck);
  audit(state, ctx, { action: 'truck.create', entity: 'Truck', entityId: truck.id, after: { plate_no: truck.plate_no } });
  return truck;
}

/**
 * Change how many bags a truck holds. Allowed on a trip too — Dispatch and the trip work it out again — but never below
 * what is on board.
 */
export function setTruckCapacity(state, id, capacityBags, ctx) {
  assertCan(ctx.user, 'truck:update');
  const t = findTruck(state, id);
  const capacity = wholeCapacity(capacityBags);
  const onBoard = Math.max(0, ...state.trips.filter((x) => x.truck_id === id
    && (ACTIVE_TRIP_STATUSES.includes(x.status) || notReceived(state, x) || (x.type === 'Airport' && x.status === 'Arrived' && !x.offload?.completed_at))).map((x) => x.bag_ids.length));
  if (capacity < onBoard) throw new ServiceError('TRUCK_TOO_SMALL', `${t.id} has ${onBoard} bags on board now, so it cannot hold fewer.`);
  const before = { capacity_bags: t.capacity_bags };
  t.capacity_bags = capacity;
  audit(state, ctx, { action: 'truck.capacity', entity: 'Truck', entityId: t.id, before, after: { capacity_bags: capacity } });
  return t;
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
export const BLOCKED_ASSIGNMENT_STATUSES = Object.freeze(['Traveler Absent', 'Rescheduled', 'Cancelled']);
/** Assignment statuses that mean check-in is on site but has not handed over yet. */
const ON_SITE_ASSIGNMENT_STATUSES = Object.freeze(['En Route', 'Arrived', 'Collected']);

/** Bag statuses before the collection truck: the bag is still at (or on its way out of) the residence. */
const BEFORE_TRUCK = Object.freeze(['Declared', 'Data Verified', 'Tag Assigned', 'Checked-in']);

/**
 * What one building owes and how ready it is, from its visits. Travelers who are absent, rescheduled or
 * cancelled are left out: they must not keep a building open that everybody else has finished with.
 *   `handedOver`  what a truck can load now (check-in's hand-off log) — the number the typed count must equal
 *   `outstanding` every bag still to come onto a truck, handed over or not
 * @param {any} state @param {any[]} assignments every visit at the address
 */
function buildingStatus(state, assignments) {
  const live = assignments.filter((a) => !BLOCKED_ASSIGNMENT_STATUSES.includes(a.status));
  const ids = new Set(live.map((a) => a.traveler_id));
  const all = (state.bags || []).filter((b) => ids.has(b.traveler_id) && !b.legacy && !b.withdrawn);
  const outstanding = all.filter((b) => !b.collection_trip_id && BEFORE_TRUCK.includes(b.status));
  const handedOver = eligibleBags(state, { assignments });
  const owing = new Set(outstanding.map((b) => b.traveler_id));
  const waiting = live.filter((a) => owing.has(a.traveler_id));
  const loaded = all.filter((b) => b.collection_trip_id).length;

  let readiness = 'Verified';
  if (!waiting.length) readiness = loaded ? 'Collected' : 'Blocked';
  else if (waiting.some((a) => a.status === 'Handed to Transport')) readiness = 'Ready';
  else if (waiting.some((a) => ON_SITE_ASSIGNMENT_STATUSES.includes(a.status))) readiness = 'Checking in';
  return {
    bags: {
      total: all.length, loaded, handedOver: handedOver.length, outstanding: outstanding.length,
      tagged: all.filter((b) => b.status === 'Tag Assigned').length,
      checkedIn: all.filter((b) => b.status === 'Checked-in' && !b.collection_trip_id).length,
    },
    waiting, outstanding, handedOver, readiness,
  };
}

/**
 * The residences one stop on a trip collects from. A stop is a BUILDING, and every traveler has their own residence
 * record, so it is everyone written at the same address — including anyone verified after the truck was sent.
 * A trip saved before stops were buildings has no `residence_ids` on its stops; those keep their one residence.
 * @param {any} state @param {any} stop @returns {Set<string>}
 */
function residencesAt(state, stop) {
  if (!Array.isArray(stop.residence_ids)) return new Set([stop.residence_id]);
  const residences = state.residences || [];
  const key = addressKey(residences.find((r) => r.id === stop.residence_id));
  return new Set([stop.residence_id, ...stop.residence_ids, ...(key ? residences.filter((r) => addressKey(r) === key).map((r) => r.id) : [])]);
}

/** The flights whose residence collection has not opened yet. */
const notYetOpen = (state, now) => new Set(state.flights.filter((f) => stageAt(now, f.cut_off_at) === 'before').map((f) => f.id));

/** The bags a truck is needed for now: a later flight waits for its own window, unless it is all there is. */
function dueBags(state, bags, now) {
  const later = notYetOpen(state, now);
  const open = bags.filter((b) => !later.has(b.flight_id));
  return open.length ? open : bags;
}

/** How many bags a truck takes, on a collection trip or to the airport: its own size, but never more than the limit for one truck. */
export const truckHolds = (truck) => Math.min(truck?.capacity_bags ?? Infinity, getConfig().maxBagsPerTruck);
export const truckCapacity = (state, truckId) => truckHolds(state.trucks.find((t) => t.id === truckId));
export const roomOn = (state, trip) => Math.max(0, truckCapacity(state, trip.truck_id) - (trip.bag_ids || []).length);

/**
 * What fits, one whole traveler at a time and in the order given, so the person at the door can be told exactly whose
 * bags go on this truck without scanning any. A traveler who does not fit is passed over for a smaller one.
 */
function pack(bags, room) {
  const groups = new Map();
  for (const b of bags) groups.set(b.traveler_id, [...(groups.get(b.traveler_id) || []), b]);
  const fits = [];
  for (const g of groups.values()) if (fits.length + g.length <= room) fits.push(...g);
  return fits;
}

/**
 * Which bags each truck still at the door is going to take. Trucks are filled in the order they were sent and buildings
 * in the order they are visited; what is already handed over goes first, a flight that has not opened yet last.
 * Whatever no truck has room for needs another truck.
 * @param {any} state @param {number} now @param {any} [except] leave this trip out
 * @returns {{ ofStop: Map<any, any[]>, taken: Set<string> }}
 */
export function truckShares(state, now, except = null) {
  const later = notYetOpen(state, now);
  const ofStop = new Map();
  const taken = new Set();
  const trips = state.trips.filter((t) => t !== except && t.type === 'Collection' && AT_THE_DOOR.includes(t.status))
    .sort((a, b) => String(a.dispatched_at).localeCompare(String(b.dispatched_at)) || String(a.id).localeCompare(String(b.id)));
  for (const trip of trips) {
    let room = roomOn(state, trip);
    for (const stop of (trip.stops || []).filter((x) => x.status !== 'Skipped')) {
      const at = residencesAt(state, stop);
      const { outstanding, handedOver } = buildingStatus(state, state.collectionAssignments.filter((a) => at.has(a.residence_id)));
      const ready = new Set(handedOver);
      const rank = (b) => (ready.has(b) ? 0 : later.has(b.flight_id) ? 2 : 1);
      const share = pack(outstanding.filter((b) => !taken.has(b.id)).sort((a, b) => rank(a) - rank(b)), room);
      share.forEach((b) => taken.add(b.id));
      room -= share.length;
      ofStop.set(stop, share);
    }
  }
  return { ofStop, taken };
}

/**
 * One row per BUILDING with a collection open — the unit a truck is sent to. A stop is a read model: the visits in
 * `collectionAssignments` grouped by written address (`addressKey`), so ten travelers in one hotel are one stop and
 * one count. No building name = never grouped. `residence` is one of them, for its name; `residenceIds` is all.
 *
 * `bags.handedOver` is what a truck can actually load right now; `bags.total` is what the building owes its flights.
 * The two differ exactly while check-in is still working the door.
 * `bags.toSend` is what still needs a truck: none has been sent for it, or the one sent is too small to take it.
 * @param {object} state @param {object} user @param {{now?:number, areaId?:string|null}} [opts]
 */
export function pickupStops(state, user, { now = Date.now(), areaId = null } = {}) {
  assertCan(user, 'assignment:read');
  const ranks = new Map(forecast(state.flights, state.bags, now).map((f) => [f.id, f.priority_rank]));
  const residences = new Map((state.residences || []).map((r) => [r.id, r]));
  const flightsById = new Map(state.flights.map((f) => [f.id, f]));
  const travelers = new Map((state.travelers || []).map((t) => [t.id, t]));
  const visits = scopeFilter(user, 'collectionAssignments', state.collectionAssignments)
    .filter((a) => residences.has(a.residence_id) && (!areaId || a.collection_area_id === areaId));

  const byBuilding = new Map();
  for (const a of visits) {
    const key = addressKey(residences.get(a.residence_id)) || a.residence_id;
    if (!byBuilding.has(key)) byBuilding.set(key, []);
    byBuilding.get(key).push(a);
  }

  // A truck holds a building only while it can still load there: once it has left, or given the building up,
  // whoever was not finished goes back on the list for the next truck.
  const heldBy = new Map();
  for (const trip of state.trips) {
    if (trip.type !== 'Collection' || !AT_THE_DOOR.includes(trip.status)) continue;
    for (const stop of trip.stops || []) {
      if (stop.status !== 'Skipped') for (const id of residencesAt(state, stop)) heldBy.set(id, trip);
    }
  }

  const { taken } = truckShares(state, now);
  const rows = [];
  for (const assignments of byBuilding.values()) {
    const residence = residences.get(assignments[0].residence_id);
    const residenceIds = [...new Set(assignments.map((a) => a.residence_id))];
    const { bags, waiting, readiness, outstanding } = buildingStatus(state, assignments);
    // Ranked by who is still waiting there; a flight already collected must not keep the building urgent.
    const flights = [...new Set((waiting.length ? waiting : assignments).map((a) => a.flight_id).filter(Boolean))]
      .map((id) => flightsById.get(id)).filter(Boolean)
      .sort((a, b) => String(a.cut_off_at).localeCompare(String(b.cut_off_at)));
    let alertLevel = null;
    for (const f of flights) {
      for (const al of computeAlerts(now, f, state.bags)) {
        if (al.level === 'red') alertLevel = 'red';
        else if (al.level === 'amber' && alertLevel !== 'red') alertLevel = 'amber';
      }
    }
    rows.push({
      residence, residenceIds,
      area: (state.collectionAreas || []).find((x) => x.id === residence.collection_area_id) || null,
      flight: flights[0] || null,
      flights,
      travelers: assignments.map((a) => ({ assignment: a, traveler: travelers.get(a.traveler_id) || null, residence: residences.get(a.residence_id) })),
      assignments,
      bags: { ...bags, toSend: dueBags(state, outstanding, now).filter((b) => !taken.has(b.id)).length },
      readiness,
      priorityRank: flights.length ? Math.min(...flights.map((f) => ranks.get(f.id) ?? 99)) : 99,
      alertLevel,
      openTrip: residenceIds.map((id) => heldBy.get(id)).find(Boolean) || null,
    });
  }
  return rows.sort((a, b) => a.priorityRank - b.priorityRank
    || String(a.residence.building).localeCompare(String(b.residence.building)));
}

/**
 * One stop of a trip as it stands now: what may be counted and loaded, who it belongs to, and what would be left
 * behind if the truck went. A later flight whose collection has not opened yet is not "left behind".
 *   `fits`      the handed-over bags this truck has room for — the number the typed count must equal
 *   `tooMany`   handed over, but no room on this truck
 *   `toCome`    what this truck is expected to take here in the end
 *   `needTruck` no truck sent so far has room for these
 * @param {any} state @param {any} stop @param {{now?:number}} [opts]
 */
export function tripStop(state, stop, { now = Date.now() } = {}) {
  const at = residencesAt(state, stop);
  const assignments = state.collectionAssignments.filter((a) => at.has(a.residence_id));
  const { bags, readiness, handedOver, outstanding, waiting } = buildingStatus(state, assignments);
  const later = notYetOpen(state, now);
  const trip = state.trips.find((t) => (t.stops || []).includes(stop)) || null;
  const fits = trip ? pack(handedOver, roomOn(state, trip)) : handedOver;
  const shares = truckShares(state, now);
  const others = truckShares(state, now, trip).taken;
  const per = (list) => waiting.map((a) => ({
    traveler: state.travelers.find((t) => t.id === a.traveler_id) || null,
    residence: state.residences.find((r) => r.id === a.residence_id) || null,
    bags: list.filter((b) => b.traveler_id === a.traveler_id).length,
  })).filter((x) => x.bags);
  const ready = new Set(handedOver);
  return {
    residence: state.residences.find((r) => r.id === stop.residence_id) || null,
    bags, readiness, handedOver, fits,
    tooMany: handedOver.length - fits.length,
    toCome: shares.ofStop.get(stop) || [],
    needTruck: dueBags(state, outstanding, now).filter((b) => !shares.taken.has(b.id)).length,
    toLoad: per(fits),
    withCheckin: per(outstanding.filter((b) => !ready.has(b))),
    leftBehind: outstanding.filter((b) => !others.has(b.id) && (ready.has(b) || !later.has(b.flight_id))).length,
  };
}

/** The collection truck now at, or on its way to, a residence. Of two, the one not loaded yet. @returns {{ trip: any, stop: any }|null} */
export function truckAtBuilding(state, residenceId) {
  let loaded = null;
  for (const trip of state.trips) {
    if (trip.type !== 'Collection' || !AT_THE_DOOR.includes(trip.status)) continue;
    const stop = (trip.stops || []).find((x) => x.status !== 'Skipped' && residencesAt(state, x).has(residenceId));
    if (stop && stop.status !== 'Collected') return { trip, stop };
    if (stop) loaded = loaded || { trip, stop };
  }
  return loaded;
}

const notReceived = (state, trip) => trip.type === 'Collection' && !trip.receiving?.completed_at
  && (ACTIVE_TRIP_STATUSES.includes(trip.status) || (trip.status === 'Arrived' && state.bags.some((b) => trip.bag_ids.includes(b.id) && b.status === 'Loaded to Collection Truck')));

/** Collection trucks heading for this warehouse, or at its gate and not unloaded yet. */
export const inboundTrips = (state, warehouseId) => state.trips.filter((t) => t.warehouse_id === warehouseId && notReceived(state, t));

/** At the warehouse gate with its bags still on board: marked Available, but it cannot be sent anywhere yet. */
const stillFull = (state, truck) => state.trips.some((t) => t.truck_id === truck.id && t.status === 'Arrived' && notReceived(state, t));

/** Trucks that can be sent now. */
export const freeTrucks = (state) => state.trucks.filter((t) => t.status === 'Available' && !stillFull(state, t));

function assertTruckFree(state, truck) {
  if (truck.status !== 'Available') throw new ServiceError('TRUCK_BUSY', `${truck.id} is not available.`);
  if (stillFull(state, truck)) throw new ServiceError('TRUCK_BUSY', `${truck.id} is still full — the warehouse has not received its bags yet.`);
}

/** The collectors working a building now: they are the ones waiting for the truck. */
function collectorsAt(state, stop) {
  const at = residencesAt(state, stop);
  return [...new Set(state.collectionAssignments.filter((a) => at.has(a.residence_id) && ON_SITE_ASSIGNMENT_STATUSES.concat('Handed to Transport').includes(a.status)).map((a) => a.check_in_staff_id).filter(Boolean))];
}

const riyadhTime = (at) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Riyadh' }).format(new Date(at));

/** Has this stop put anything on the truck? (It may have been loaded once and then left with a wrong second count.) */
export const stopLoaded = (stop) => stop.status === 'Collected' || (stop.loaded_count || 0) > 0;

/** The stops a truck may still be sent to: not already collected, not blocked, and no truck sent that can take it all. */
export function dispatchableStops(state, user, opts = {}) {
  return pickupStops(state, user, opts).filter((s) => (!s.openTrip || s.bags.toSend > 0) && !['Collected', 'Blocked'].includes(s.readiness));
}

/**
 * "Pickup verified" — ONE message per building. While the Transport Manager has not read it and no truck has been sent
 * there since, the next traveler verified at the same address is added to it; otherwise they get a new message.
 * @param {any} state @param {{ residence:any, traveler:any, bags:number }} input @param {any} ctx
 */
export function notifyPickupVerified(state, { residence, traveler, bags }, ctx) {
  const key = addressKey(residence) || residence.id;
  const here = new Set([residence.id, ...state.residences.filter((r) => addressKey(r) === key).map((r) => r.id)]);
  const open = state.notifications.find((n) => n.pickup?.key === key && n.unread
    && !state.trips.some((t) => t.type === 'Collection' && t.dispatched_at >= n.at && (t.residence_ids || []).some((id) => here.has(id))));
  const was = open?.pickup || { traveler_ids: [], flight_ids: [], bags: 0 };
  const pickup = {
    key, bags: was.bags + bags,
    traveler_ids: [...new Set([...was.traveler_ids, traveler.id])],
    flight_ids: [...new Set([...was.flight_ids, traveler.flight_id].filter(Boolean))],
  };
  const codes = pickup.flight_ids.map((id) => flightLabel(state.flights.find((f) => f.id === id))).filter(Boolean);
  const who = pickup.traveler_ids.length > 1 ? `${pickup.traveler_ids.length} travelers` : traveler.name;
  const body = `${pickup.bags} bag(s) for ${who} at ${residence.building}, ${residence.district}.${codes.length ? ` Flight ${codes.join(', ')}.` : ''}`;
  if (open) return Object.assign(open, { body, pickup, at: nowIso(ctx) });
  return Object.assign(notify(state, { role: 'transport_manager', title: `Pickup verified — ${residence.building}`, body, link: '#/' }, ctx), { pickup });
}

/* ───────────────────────── another truck is needed (docs/truck-limit-plan.md) ───────────────────────── */

/** The bags of these visits that no truck sent so far has room for. */
function bagsNeedingTruck(state, assignments, now) {
  const { taken } = truckShares(state, now);
  return dueBags(state, buildingStatus(state, assignments).outstanding, now).filter((b) => !taken.has(b.id));
}

/**
 * Tell the Transport Manager that an ADDRESS has more bags than its truck(s) can take, or, before any truck is sent,
 * more than one truck takes. Called after anything that changes the bags there or the room on a truck.
 * One message per address: updated while unread, sent again once read only if more bags need a truck, and marked read
 * when trucks have been sent for them all.
 * @param {any} state @param {string} residenceId any residence at the address @param {any} ctx @returns {any|null} the message
 */
export function alertAddressNeedsTruck(state, residenceId, ctx) {
  const residence = (state.residences || []).find((r) => r.id === residenceId);
  if (!residence) return null;
  const now = ctx.now ?? Date.now();
  const key = addressKey(residence) || residence.id;
  const here = new Set([residence.id, ...state.residences.filter((r) => addressKey(r) === key).map((r) => r.id)]);
  const bags = bagsNeedingTruck(state, state.collectionAssignments.filter((a) => here.has(a.residence_id)), now).length;
  const last = state.notifications.filter((n) => n.need_truck?.key === key && !n.need_truck.settled).at(-1) || null;
  if (!bags) {
    if (last) { last.unread = false; last.need_truck = { ...last.need_truck, settled: true }; }
    return null;
  }
  const sent = state.trips.filter((t) => t.type === 'Collection' && AT_THE_DOOR.includes(t.status)
    && (t.stops || []).some((x) => x.status !== 'Skipped' && residencesAt(state, x).has(residence.id))).map((t) => t.truck_id);
  const onDuty = state.trucks.filter((t) => t.status !== 'Off duty').map(truckHolds);
  const most = onDuty.length ? Math.max(...onDuty) : getConfig().maxBagsPerTruck;
  // Once asked for, it stays asked for: the first truck leaving does not make the rest fit anywhere.
  if (!sent.length && bags <= most && !last) return null;
  const place = [residence.building || 'this address', residence.district].filter(Boolean).join(', ');
  const message = sent.length || bags <= most
    ? { title: `Send another truck to ${residence.building || 'this address'}`, body: sent.length ? `${bags} bag(s) at ${place} do not fit on ${sent.join(' + ')}.` : `${bags} bag(s) are still waiting at ${place}.` }
    : { title: `${residence.building || 'This address'} needs more than one truck`, body: `${bags} bag(s) at ${place}; one truck takes at most ${most}.` };
  const need_truck = { key, bags, settled: false };
  if (last?.unread) return last.need_truck.bags === bags && last.title === message.title && last.body === message.body ? last : Object.assign(last, message, { need_truck, at: nowIso(ctx) });
  if (last && bags <= last.need_truck.bags) return null; // read already, and nothing more to send
  return Object.assign(notify(state, { role: 'transport_manager', ...message, severity: 'warning', link: '#/' }, ctx), { need_truck });
}

/** The same check for every building a trip visits. */
const alertStops = (state, trip, ctx) => (trip.stops || []).forEach((stop) => alertAddressNeedsTruck(state, stop.residence_id, ctx));

/**
 * The truck is full: Ops and the Transport Manager are told once per trip to send another one to the AREA, with the
 * buildings still waiting. Two messages, because a message has one read mark.
 */
function alertTruckFull(state, trip, ctx) {
  if (trip.full_alert_at) return;
  trip.full_alert_at = nowIso(ctx);
  const area = findArea(state, trip.area_from);
  const waiting = new Map();
  const visits = state.collectionAssignments.filter((a) => a.collection_area_id === area.id);
  const residenceOf = new Map(visits.map((a) => [a.traveler_id, state.residences.find((r) => r.id === a.residence_id)]));
  for (const b of bagsNeedingTruck(state, visits, ctx.now ?? Date.now())) {
    const name = residenceOf.get(b.traveler_id)?.building || 'no building name';
    waiting.set(name, (waiting.get(name) || 0) + 1);
  }
  const bags = [...waiting.values()].reduce((n, x) => n + x, 0);
  const full = `${trip.truck_id} is full (${trip.bag_ids.length} bags)`;
  const message = bags
    ? { title: `${full}: send another truck to ${area.name}`, body: `${bags} bag(s) there have no truck yet: ${[...waiting].map(([name, n]) => `${name} (${n})`).join(', ')}.`, severity: /** @type {const} */ ('warning') }
    : { title: full, body: `No other bags in ${area.name} are waiting for a truck now.` };
  notify(state, { role: 'transport_manager', ...message, link: bags ? '#/' : `#/trips/${trip.id}` }, ctx);
  notify(state, { role: 'ops_manager', ...message, link: '#/areas' }, ctx);
}

/* ───────────────────────── window board (read-only) ───────────────────────── */

/**
 * One row per collection area: bags waiting for pickup, the most urgent of its live flights (`areaFlightIds`), and
 * the worst time-rule alert among the flights those bags belong to, and the area's `outlook` (On time · At risk ·
 * Behind · Will miss cut-off — `forecastService.areaOutlook`, the one Ops → Areas shows).
 * @returns {{ area: object, pendingPickups: number, priorityRank: number, alertLevel: string|null, outlook: object, openTrips: object[] }[]}
 */
export function windowBoard(state, user, { now = Date.now() } = {}) {
  assertCan(user, 'collectionArea:read');
  const ranks = new Map(forecast(state.flights, state.bags, now).map((f) => [f.id, f.priority_rank]));
  const octx = outlookContext(state, new Date(now).getTime());
  return state.collectionAreas.map((area) => {
    const waiting = eligibleBags(state, { areaId: area.id });
    const flightIds = [...new Set(waiting.map((b) => b.flight_id))];
    // Ranked on the same flights as the outlook (collections still to do + bags waiting), so a row never says
    // "No live flights" while naming one that will miss its cut-off.
    const live = areaFlightIds(state, area.id);
    const priorityRank = live.length ? Math.min(99, ...live.map((id) => ranks.get(id) ?? 99)) : 99;
    let alertLevel = null;
    for (const fid of flightIds) {
      const flight = state.flights.find((f) => f.id === fid);
      for (const a of computeAlerts(now, flight, state.bags)) {
        if (a.level === 'red') alertLevel = 'red';
        else if (a.level === 'amber' && alertLevel !== 'red') alertLevel = 'amber';
      }
    }
    const openTrips = state.trips.filter((t) => t.area_from === area.id && ACTIVE_TRIP_STATUSES.includes(t.status));
    return { area, pendingPickups: waiting.length, priorityRank, alertLevel, outlook: areaOutlook(state, area.id, octx), openTrips };
  }).sort((a, b) => a.priorityRank - b.priorityRank || a.area.id.localeCompare(b.area.id));
}

/* ───────────────────────── dispatch (Manager) ───────────────────────── */

/**
 * Bags actually handed to Transport at this pickup point (checkinService.handToTransport's log)
 * that no trip has claimed yet. This is "the check-in log" the pickup count is matched against —
 * not just any "Checked-in" bag, which may still be with check-in staff mid-flow.
 */
function eligibleBags(state, { areaId = null, assignments = state.collectionAssignments } = {}) {
  const handed = new Set(
    assignments
      .filter((a) => a.status === 'Handed to Transport')
      .filter((a) => (areaId ? a.collection_area_id === areaId : true))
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
 * The AIRPORT truck is full: Ops and the Transport Manager are told once per trip, with what still waits at the warehouse.
 * The next truck can only be sent when this one has left (one airport truck at a warehouse at a time).
 */
export function alertAirportTruckFull(state, trip, ctx) {
  if (trip.full_alert_at || roomOn(state, trip)) return;
  trip.full_alert_at = nowIso(ctx);
  const cancelled = new Set(state.flights.filter((f) => f.status === 'Cancelled').map((f) => f.id));
  const bags = state.bags.filter((b) => b.warehouse_id === trip.warehouse_id && !b.legacy && !cancelled.has(b.flight_id)
    && ['Received at Warehouse', 'Screened'].includes(b.status) && !isSetAside(state, b)).length;
  const where = state.warehouses.find((w) => w.id === trip.warehouse_id)?.name || 'the warehouse';
  const full = `Airport truck ${trip.truck_id} is full (${trip.bag_ids.length} bags)`;
  const message = bags
    ? { title: `${full}: another one is needed`, body: `${bags} bag(s) still wait at ${where}. Send the next airport truck as soon as ${trip.truck_id} leaves.`, severity: /** @type {const} */ ('warning') }
    : { title: full, body: `No other bags are waiting at ${where} now.` };
  notify(state, { role: 'transport_manager', ...message, link: '#/' }, ctx);
  notify(state, { role: 'ops_manager', ...message, link: '#/' }, ctx);
}

/**
 * Send a driver + truck to one or more BUILDINGS — creates a Collection trip with a stop per
 * building, in the order given (any residence at the address names it). Dispatch is allowed from `Verified` onward: the truck and the
 * Check-in Staff meet at the address, and the truck loads whatever check-in has handed over by the
 * time it is there.
 *
 * A building with more bags than the truck holds is allowed on its own: the truck takes what fits and the building stays
 * on the list for the next one. Several buildings must fit together, or the last would be visited for nothing.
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

  const rowOf = new Map(pickupStops(state, ctx.user, { now: ctx.now ?? Date.now(), areaId: area.id })
    .flatMap((r) => r.residenceIds.map((id) => [id, r])));
  for (const r of residences) {
    const row = rowOf.get(r.id);
    if (!row) throw new ServiceError('NOTHING_TO_COLLECT', `${r.building} has no collection to pick up.`);
    if (row.openTrip && !row.bags.toSend) throw new ServiceError('ALREADY_DISPATCHED', `${row.residence.building} is already on trip ${row.openTrip.id}.`);
    if (row.readiness === 'Collected') throw new ServiceError('NOTHING_TO_COLLECT', `${row.residence.building} has already been collected.`);
    if (row.readiness === 'Blocked') throw new ServiceError('STOP_BLOCKED', `Nobody is expecting a truck at ${row.residence.building} — the collection was cancelled or rescheduled.`);
  }
  // Two travelers of one building name the same stop once.
  const buildings = [...new Set(residences.map((r) => rowOf.get(r.id)))];

  const driver = findDriver(state, input.driverId);
  if (driver.status !== 'Available') throw new ServiceError('DRIVER_BUSY', `${driver.name} is not available.`);
  const truck = findTruck(state, input.truckId);
  assertTruckFree(state, truck);

  const wanted = buildings.reduce((sum, r) => sum + r.bags.toSend, 0);
  const holds = truckHolds(truck);
  if (buildings.length > 1 && wanted > holds) {
    throw new ServiceError('TRUCK_TOO_SMALL', `${truck.id} holds ${holds} bags and these ${buildings.length} buildings have ${wanted}. ${holds < getConfig().maxBagsPerTruck ? 'Choose a bigger truck, or send two.' : 'That is the most one truck may take: send two.'}`);
  }
  const allResidenceIds = buildings.flatMap((r) => r.residenceIds);

  const at = nowIso(ctx);
  const trip = makeTrip({
    id: `TRIP-${String(nextCounter(state, 'trip')).padStart(6, '0')}`, type: 'Collection', status: 'Dispatched',
    area_from: area.id, warehouse_id: area.warehouse_id, driver_id: driver.id, truck_id: truck.id,
    residence_ids: allResidenceIds,
    stops: buildings.map((r) => ({ residence_id: r.residence.id, residence_ids: r.residenceIds, status: 'Pending', arrived_at: null, presented: null, loaded_count: 0, note: null })),
    expected_count: 0, dispatched_at: at,
  });
  state.trips.push(trip);
  // What the run is going to collect if every stop is ready by the time the truck gets there.
  const shares = truckShares(state, ctx.now ?? Date.now()).ofStop;
  const n = trip.stops.reduce((sum, stop) => sum + (shares.get(stop) || []).length, 0);
  trip.expected_count = n;
  driver.status = 'Busy'; driver.truck_id = truck.id;
  truck.status = 'Busy'; truck.driver_id = driver.id;
  const where = buildings.map((r) => r.residence.building).join(', ');
  notify(state, { role: 'transport_manager', title: `Pickup dispatched — ${where}`, body: `${truck.id} / ${driver.name} is on the way to ${buildings.length} building(s) in ${area.name} for ${n} bag(s).`, link: `#/trips/${trip.id}` }, ctx);
  alertStops(state, trip, ctx);
  const due = new Date(at).getTime() + truckTimes(state, ctx.now ?? Date.now()).drive(area).minutes * 60e3;
  for (const id of collectorsAt(state, trip.stops[0])) {
    notify(state, { user_id: id, title: `Truck ${truck.id} is on its way`, body: `${buildings[0].residence.building}: about ${riyadhTime(due)} (Riyadh time).` }, ctx);
  }
  audit(state, ctx, { action: 'trip.dispatch', entity: 'Trip', entityId: trip.id, after: { area_from: area.id, residence_ids: allResidenceIds, stops: buildings.length, driver_id: driver.id, truck_id: truck.id, expected_count: n } });
  return trip;
}

/**
 * Assign a driver + truck to the warehouse → airport leg. The Manager may send it to the screening
 * area as soon as bags are received — screening need not have happened, and the warehouse does not
 * ask for it. The warehouse screens, loads screened bags onto it ("Loaded to Airport Truck") and
 * closes the load with a Transport voucher; then the Manager drives it (`departForAirport`).
 * @param {object} state @param {{warehouseId:string, driverId:string, truckId:string, airportId?:string}} input @param {object} ctx
 */
export function dispatchAirportTrip(state, input, ctx) {
  assertCan(ctx.user, 'dispatch:assign');
  const warehouseId = input?.warehouseId;
  if (!state.warehouses.some((w) => w.id === warehouseId)) throw new ServiceError('NOT_FOUND', `Warehouse ${warehouseId} not found.`);
  const cancelled = new Set(state.flights.filter((f) => f.status === 'Cancelled').map((f) => f.id));
  const here = state.bags.filter((b) => b.warehouse_id === warehouseId && !cancelled.has(b.flight_id) && !isSetAside(state, b));
  const unscreened = here.filter((b) => b.status === 'Received at Warehouse').length;
  const waiting = unscreened + here.filter((b) => b.status === 'Screened').length;
  // The truck may be sent while the bags are still on the road: it has to be there before they are screened.
  const coming = inboundTrips(state, warehouseId).reduce((n, t) => n + (t.bag_ids.length ? state.bags.filter((b) => t.bag_ids.includes(b.id) && !cancelled.has(b.flight_id)).length : t.expected_count || 0), 0);
  if (waiting + coming === 0) throw new ServiceError('NOTHING_TO_LOAD', 'No bags are waiting at this warehouse for the airport run.');
  if (state.trips.some((t) => t.type === 'Airport' && t.warehouse_id === warehouseId && AT_THE_DOOR.includes(t.status))) { // one that has left no longer blocks the next
    throw new ServiceError('ALREADY_DISPATCHED', 'An airport truck is already open at this warehouse.');
  }
  const driver = findDriver(state, input.driverId);
  if (driver.status !== 'Available') throw new ServiceError('DRIVER_BUSY', `${driver.name} is not available.`);
  const truck = findTruck(state, input.truckId);
  assertTruckFree(state, truck);

  const at = nowIso(ctx);
  const trip = makeTrip({
    id: `TRIP-${String(nextCounter(state, 'trip')).padStart(6, '0')}`, type: 'Airport', status: 'Dispatched',
    warehouse_id: warehouseId, airport_id: input.airportId || state.airports[0]?.id || null,
    driver_id: driver.id, truck_id: truck.id, expected_count: Math.min(waiting + coming, truckHolds(truck)), dispatched_at: at, dispatched_by: ctx.user.id,
  });
  state.trips.push(trip);
  driver.status = 'Busy'; driver.truck_id = truck.id;
  truck.status = 'Busy'; truck.driver_id = driver.id;
  notify(state, {
    role: 'warehouse_manager',
    title: truckTiming().baseToWarehouseMinutes ? `Airport truck ${truck.id} is on its way to the screening area` : `Airport truck ${truck.id} is at the screening area`,
    body: !waiting ? `${driver.name} is waiting for ${coming} bag(s) still on the way from the residences.` : unscreened ? `${driver.name} is waiting. ${unscreened} bag(s) to screen, then load them onto the truck.` : `${driver.name} is ready to load for the airport run.`,
    link: unscreened || !waiting ? '#/screening' : '#/loading',
  }, ctx);
  notify(state, { role: 'transport_manager', title: `Airport run — ${truck.id}`, body: `${driver.name} is loading at the warehouse. Seal and drive it once the load is closed.`, link: `#/airport-trips` }, ctx);
  audit(state, ctx, { action: 'trip.dispatch_airport', entity: 'Trip', entityId: trip.id, after: { warehouse_id: warehouseId, driver_id: driver.id, truck_id: truck.id, expected_count: trip.expected_count } });
  return trip;
}

/* ───────────────────────── Collection trip flow (Manager) ───────────────────────── */

/** Collection trips, newest first. Scoped — the Manager's scope is `all`, so that is every area. */
export function listCollectionTrips(state, user, { includeDone = false } = {}) {
  const mine = scopeFilter(user, 'trips', state.trips).filter((t) => t.type === 'Collection');
  return mine.filter((t) => includeDone || ACTIVE_TRIP_STATUSES.includes(t.status))
    .sort((a, b) => b.dispatched_at.localeCompare(a.dispatched_at));
}

/** The stop on this trip that collects from a residence (any one at the address). */
function findStop(state, trip, residenceId) {
  const stops = trip.stops || [];
  const stop = stops.find((x) => x.residence_id === residenceId) || stops.find((x) => residencesAt(state, x).has(residenceId));
  if (!stop) throw new ServiceError('NOT_FOUND', `${residenceId} is not a stop on trip ${trip.id}.`);
  return stop;
}

/**
 * The Check-in Staff at the building scan the COLLECTION truck's QR (its id or plate): that scan IS the truck's
 * arrival at this building. The collector at the door confirms it, not the Transport Manager (owner's request).
 * Any residence of the building works; the scanned truck says which trip it is when two trucks share a building.
 * Loading does not wait for it (`loadStop` fills in a missing arrival with the loading time) — but only a real scan
 * (`arrived_marked`) counts when judging whether a truck was on time.
 * @param {{ value:string, method:string, symbology?:string, device_id?:string }} scan
 * @returns {{ ok: boolean, result: string, message: string, trip?: any, stop?: any, building?: string }}
 */
export function confirmTruckArrival(state, residenceId, scan, ctx) {
  assertCan(ctx.user, 'truck_arrival:confirm');
  const residence = findResidence(state, residenceId);
  const key = addressKey(residence);
  const here = new Set(key ? state.residences.filter((r) => addressKey(r) === key).map((r) => r.id) : [residenceId]);
  const visit = scopeFilter(ctx.user, 'collectionAssignments', state.collectionAssignments).find((a) => here.has(a.residence_id) && a.status !== 'Cancelled');
  if (!visit) throw new ServiceError('NOT_FOUND', `You have no collection at ${residence.building || 'this address'}.`);
  const building = residence.building || 'this address';
  const waiting = state.trips.filter((t) => t.type === 'Collection' && AT_THE_DOOR.includes(t.status))
    .map((trip) => ({ trip, stop: (trip.stops || []).find((x) => x.status !== 'Skipped' && residencesAt(state, x).has(residenceId)) }))
    .filter((w) => w.stop);
  if (!waiting.length) throw new ServiceError('NO_TRUCK', `No truck has been sent to ${building} yet.`);
  const value = String(scan.value ?? '').trim().toUpperCase();
  const base = { step: 'COLLECTION_TRUCK_QR', method: scan.method, symbology: scan.symbology || 'QR', device_id: scan.device_id, raw_value: scan.value, assignment_id: visit.id, flight_id: visit.flight_id };
  const match = waiting.find((w) => { const t = findTruck(state, w.trip.truck_id); return value === String(t.id).toUpperCase() || (!!t.plate_no && value === String(t.plate_no).toUpperCase()); });
  if (!match) {
    const expected = waiting.map((w) => w.trip.truck_id).join(' or ');
    recordScan(state, { ...base, result: 'UNKNOWN', note: `Expected ${expected}` }, ctx);
    return { ok: false, result: 'UNKNOWN', message: `That is not the truck sent to ${building}. Scan ${expected}.` };
  }
  const { trip, stop } = match;
  if (stop.arrived_marked) {
    recordScan(state, { ...base, result: 'DUPLICATE', note: 'Arrival already confirmed' }, ctx);
    return { ok: false, result: 'DUPLICATE', message: `${trip.truck_id} is already confirmed at ${building}.` };
  }
  recordScan(state, { ...base, result: 'OK' }, ctx);
  stop.arrived_at = nowIso(ctx);
  stop.arrived_marked = true; // a real confirmation: `loadStop` fills in a missing arrival with the loading time, which measures nothing
  stop.arrived_by = ctx.user.id;
  trip.truck_scan_at = trip.truck_scan_at || stop.arrived_at;
  notify(state, { role: 'transport_manager', title: `Truck ${trip.truck_id} is at ${building}`, body: `${ctx.user.name} (Check-in) confirmed it at ${riyadhTime(stop.arrived_at)}. Count and load the bags handed over.`, link: `#/trips/${trip.id}` }, ctx);
  audit(state, ctx, { action: 'trip.truck_arrived', entity: 'Trip', entityId: trip.id, after: { residence_id: stop.residence_id, confirmed_by: ctx.user.id } });
  return { ok: true, result: 'OK', message: `${trip.truck_id} confirmed at ${building}.`, trip, stop, building };
}

/** The trucks a collector at this residence can confirm: sent here, not yet confirmed. Read-only, never throws. */
export function trucksToConfirm(state, user, residenceId) {
  const residence = (state.residences || []).find((r) => r.id === residenceId);
  if (!residence) return [];
  return state.trips.filter((t) => t.type === 'Collection' && AT_THE_DOOR.includes(t.status))
    .map((trip) => ({ trip, stop: (trip.stops || []).find((x) => x.status !== 'Skipped' && residencesAt(state, x).has(residenceId)) }))
    .filter((w) => w.stop).map((w) => ({ truckId: w.trip.truck_id, tripId: w.trip.id, confirmed: !!w.stop.arrived_marked, at: w.stop.arrived_marked ? w.stop.arrived_at : null }));
}

/**
 * ONE count for ONE building, whoever its bags belong to, then load them all (Checked-in -> Loaded to Collection
 * Truck). There is no per-bag scan here — the count is matched against check-in's hand-off log.
 *
 * Three outcomes, and they mean different things:
 *   `NOT_READY`  the truck is early — check-in has not handed anything over yet. A scheduling
 *                miss, NOT a missing bag, so it raises no exception.
 *   `ok: false`  the counts disagree — a Count Mismatch exception, and nothing at THIS BUILDING is loaded.
 *                The rest of the run is unaffected.
 *   `ok: true`   loaded; the stop is Collected and the truck can move on.
 * When check-in hands more over before the truck has left, the same stop is counted again for the new bags only.
 * More handed over than the truck has room for: the count is for the travelers who fit (`tripStop().toLoad` names them).
 * @returns {{ ok: boolean, code?: string, expected: number, presented: number, bagsLoaded?: number, message?: string, readiness?: string }}
 */
export function loadStop(state, tripId, residenceId, { presented }, ctx) {
  const trip = findTrip(state, tripId, ctx.user);
  assertCan(ctx.user, 'trip:update', trip);
  if (!AT_THE_DOOR.includes(trip.status)) throw new ServiceError('INVALID_STATE', `This trip is "${trip.status}" — it has already left the area.`);
  const stop = findStop(state, trip, residenceId);
  const residence = findResidence(state, stop.residence_id);
  const { fits: bags, tooMany, readiness } = tripStop(state, stop, { now: ctx.now });
  if (!bags.length && tooMany) throw new ServiceError('TRUCK_FULL', `${trip.truck_id} is full. ${tooMany} bag(s) at ${residence.building} need another truck.`);
  if (!bags.length && stop.status === 'Collected') throw new ServiceError('ALREADY_LOADED', `${residence.building} has already been loaded onto this truck.`);

  // Early arrival: nothing has been handed over yet. Not an exception — nothing is missing.
  if (!bags.length) {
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
  stop.loaded_count = (stop.loaded_count || 0) + bags.length;
  stop.presented = stop.loaded_count;
  stop.arrived_at = stop.arrived_at || at;
  stop.loaded_at = at;
  trip.status = 'Loaded';
  trip.loaded_at = trip.loaded_at || at;
  if (tooMany || !roomOn(state, trip)) alertTruckFull(state, trip, ctx);
  alertStops(state, trip, ctx);
  audit(state, ctx, { action: 'trip.load_stop', entity: 'Trip', entityId: trip.id, after: { residence_id: stop.residence_id, bags: bags.length } });
  return { ok: true, expected: bags.length, presented: n, bagsLoaded: bags.length };
}

/** "without its bags", or how much of the building did get on when some of it had been loaded already. */
const without = (stop) => (stop.loaded_count ? `with ${stop.loaded_count} bag(s) but without the rest` : 'without its bags');

/**
 * Give up on one stop and leave it behind (nobody home, bags not ready and the window is closing).
 * Ops is told, because a skipped building still owes the flight its bags.
 */
export function skipStop(state, tripId, residenceId, reason, ctx) {
  const trip = findTrip(state, tripId, ctx.user);
  assertCan(ctx.user, 'trip:update', trip);
  if (!String(reason || '').trim()) throw new ServiceError('REASON_REQUIRED', 'Say why this building is being left behind.');
  const stop = findStop(state, trip, residenceId);
  if (stop.status === 'Collected') throw new ServiceError('ALREADY_LOADED', 'This building has already been loaded.');
  const residence = findResidence(state, stop.residence_id);
  stop.status = 'Skipped';
  stop.note = String(reason).trim();
  raiseException(state, {
    type: 'Pickup Skipped', severity: 'Medium', area_id: trip.area_from,
    notes: `${trip.truck_id} left ${residence.building} (${residence.district}) ${without(stop)}: ${stop.note}`,
  }, ctx);
  audit(state, ctx, { action: 'trip.skip_stop', entity: 'Trip', entityId: trip.id, after: { residence_id: stop.residence_id }, note: stop.note });
  return { trip, stop };
}

/**
 * Leave the area for the warehouse. Allowed once AT LEAST ONE stop is loaded — a truck that
 * collected two of its three buildings should not be held at the kerb. Stops still Pending are
 * recorded as Skipped, and a building that was only partly ready is recorded with what stayed there:
 * Ops is told once per building, so nothing is silently abandoned, and Dispatch offers it again.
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
      notes: `${trip.truck_id} left ${residence.building} (${residence.district}) ${without(stop)}: ${stop.note}`,
    }, ctx);
  }
  for (const stop of (trip.stops || []).filter((x) => x.status === 'Collected')) {
    const { leftBehind, tooMany, residence } = tripStop(state, stop, { now: ctx.now });
    if (!leftBehind) continue;
    stop.left_count = leftBehind;
    raiseException(state, {
      type: 'Pickup Skipped', severity: 'Medium', area_id: trip.area_from,
      notes: `${trip.truck_id} left ${residence?.building} (${residence?.district}) with ${stop.loaded_count} bag(s); ${leftBehind} more ${tooMany ? 'did not fit' : 'were not ready'} and need another truck.`,
    }, ctx);
  }
  trip.status = 'En Route';
  trip.departed_at = nowIso(ctx);
  const collected = (trip.stops || []).filter(stopLoaded).length;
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
 * Drive the loaded airport truck. Refused without a Transport voucher that matches its truck, driver and bags. Every bag
 * on board goes "Loaded to Airport Truck" → "In Transit to Airport" (an idempotent status: re-confirming the departure
 * never fails). The seal the warehouse put on the voucher is what the Airport Coordinator checks on arrival.
 * @param {object} state @param {string} tripId @param {object} ctx
 */
export function departForAirport(state, tripId, ctx) {
  const trip = findTrip(state, tripId, ctx.user);
  assertCan(ctx.user, 'trip:update', trip);
  if (trip.type !== 'Airport') throw new ServiceError('INVALID_STATE', 'This is not an airport run.');
  if (!['Dispatched', 'Loaded'].includes(trip.status)) throw new ServiceError('INVALID_STATE', `This truck is "${trip.status}".`);
  const problem = () => (trip.status === 'Loaded' ? voucherProblem(trip) : 'The warehouse must issue the transport voucher first.');
  if (problem()) throw new ServiceError('VOUCHER_REQUIRED', problem());
  assertLoadClear(state, trip, ctx);
  // the last look can take a refused bag off the truck, and that cancels the voucher
  if (problem()) throw new ServiceError('VOUCHER_REQUIRED', problem(), { persist: true });

  const sealNo = trip.transport_voucher.seal_no;
  for (const id of trip.bag_ids) advanceBag(state, id, 'In Transit to Airport', { user: ctx.user, now: ctx.now, note: `Sealed ${sealNo} on ${trip.truck_id}` });
  trip.status = 'En Route';
  trip.departed_at = nowIso(ctx);
  const airport = state.airports.find((a) => a.id === trip.airport_id);
  notify(state, {
    role: 'airport_coordinator', title: `${trip.truck_id} en route to ${airport?.code || 'the airport'}`,
    body: `Transport voucher ${voucherNo(trip)}: ${trip.bag_ids.length} bag(s).`, link: '#/dep/incoming',
  }, ctx);
  audit(state, ctx, { action: 'trip.depart_airport', entity: 'Trip', entityId: trip.id, after: { voucher: voucherNo(trip), seal_no: sealNo, bags: trip.bag_ids.length } });
  return trip;
}

/**
 * The airport truck is at the airport: En Route -> Arrived. Called only by `airportService.scanTruckAtAirport`, which
 * checks the permission: the Airport Coordinator's scan of the truck IS its arrival (owner's request), and the
 * Transport Manager is told. The truck stays Busy until it is empty.
 * @param {object} state @param {any} trip @param {object} ctx
 */
export function markAtAirport(state, trip, ctx) {
  if (trip.status !== 'En Route') throw new ServiceError('INVALID_STATE', 'Depart the warehouse before arriving at the airport.');
  trip.status = 'Arrived';
  trip.arrived_at = nowIso(ctx);
  trip.arrived_by = ctx.user?.id ?? null;
  notify(state, {
    role: 'transport_manager', title: `${trip.truck_id} arrived at the airport`,
    body: `${ctx.user?.name || 'The Coordinator'} (Airport) scanned it at ${riyadhTime(trip.arrived_at)}${onVoucher(trip)}. It is free again once it is offloaded.`, link: `#/trips/${trip.id}`,
  }, ctx);
  audit(state, ctx, { action: 'trip.arrive_airport', entity: 'Trip', entityId: trip.id, after: { bags: trip.bag_ids.length, confirmed_by: trip.arrived_by } });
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
 * An airport truck that already left keeps its Transport voucher; the change is a note on it (`on_road`, see
 * `roadChanges`), and `newSealNo` is the seal fitted to the replacement truck: without it the airport check fails, rightly.
 * @param {{ reason: string, newDriverId?: string, newTruckId?: string, newSealNo?: string }} input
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
    assertTruckFree(state, newTruck);
    if (trip.bag_ids.length > newTruck.capacity_bags) throw new ServiceError('TRUCK_TOO_SMALL', `${trip.bag_ids.length} bags are on board and ${newTruck.id} holds ${newTruck.capacity_bags}.`);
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
  if (toTruckId !== fromTruckId) trip.full_alert_at = null; // the new truck may have room, or fill up itself
  if (trip.type === 'Collection' && toTruckId !== fromTruckId) {
    // The scan at the door was of the old truck: the new one has not arrived until Check-in scans it too.
    for (const stop of (trip.stops || []).filter(truckIsAt)) Object.assign(stop, { arrived_at: null, arrived_marked: false, arrived_by: null });
    if (AT_THE_DOOR.includes(trip.status)) alertStops(state, trip, ctx); // the new truck may take fewer
  }
  const onRoad = trip.type === 'Airport' && trip.status === 'En Route';
  const newSeal = onRoad && toTruckId !== fromTruckId ? String(input.newSealNo || '').trim() : '';
  const log = {
    id: `RRT-${String(nextCounter(state, 'reroute')).padStart(6, '0')}`, trip_id: trip.id, reason: input.reason.trim(),
    from_driver_id: fromDriverId, to_driver_id: toDriverId, from_truck_id: fromTruckId, to_truck_id: toTruckId,
    at: nowIso(ctx), by: ctx.user?.id ?? null, ...(onRoad ? { on_road: true, new_seal_no: newSeal || null } : {}),
  };
  state.rerouteLogs.push(log);
  if (newSeal) trip.seal_no = newSeal;
  if (onRoad) {
    notify(state, {
      role: 'airport_coordinator', severity: 'warning', title: `${toTruckId} is coming${toTruckId !== fromTruckId ? ` instead of ${fromTruckId}` : ' with another driver'}`,
      body: `Changed on the road${onVoucher(trip)}: ${log.reason}`, link: '#/dep/incoming',
    }, ctx);
  }
  if (trip.type === 'Airport' && ['Dispatched', 'Loaded'].includes(trip.status)) { // not left yet: the paper must be right
    const why = log.reason.replace(/[.\s]+$/, '');
    if (toTruckId !== fromTruckId) withdrawVoucher(state, trip, { reason: `Truck changed to ${toTruckId}: ${why}`, reopen: true, recount: trip.bag_ids.length > 0, newSeal: true, rescan: true }, ctx);
    else withdrawVoucher(state, trip, { reason: `Driver changed: ${why}` }, ctx);
  }
  audit(state, ctx, { action: 'trip.reroute', entity: 'Trip', entityId: trip.id, before: { driver_id: fromDriverId, truck_id: fromTruckId }, after: { driver_id: toDriverId, truck_id: toTruckId }, note: log.reason });
  return { trip, log };
}

/* ───────────────────────── reports ───────────────────────── */

/**
 * What the trucks did in a period, for the Transport and the Ops Reports pages. An event counts when it HAPPENED:
 * a truck sent before the period that arrives in it is an arrival of this period. Collection and airport journeys
 * are never added up: the same bag rides both.
 * @param {any} state @param {{ since?: string|number|Date|null, until?: string|number|Date|null }} [period]
 */
export function reportSummary(state, { since = null, until = null } = {}) {
  const from = since ? new Date(since).getTime() : -Infinity;
  const to = until ? new Date(until).getTime() : Infinity;
  const inPeriod = (iso) => { const t = new Date(iso).getTime(); return t >= from && t <= to; };
  const arrivedIn = (t) => t.status === 'Arrived' && !!t.arrived_at && inPeriod(t.arrived_at);
  const collection = state.trips.filter((t) => t.type === 'Collection');
  const airport = state.trips.filter((t) => t.type === 'Airport');
  const arrived = collection.filter(arrivedIn);
  const airportArrived = airport.filter(arrivedIn);
  const bagsOn = (trips) => new Set(trips.flatMap((t) => t.bag_ids.filter((id) => !(t.offload?.missing_bag_ids || []).includes(id)))).size;
  /** The drive only: from leaving the last building (or the warehouse) to the gate. */
  const avgDrive = (trips) => {
    const drives = trips.filter((t) => t.departed_at).map((t) => new Date(t.arrived_at).getTime() - new Date(t.departed_at).getTime());
    return drives.length ? Math.round(drives.reduce((a, b) => a + b, 0) / drives.length / 60000) : null;
  };
  return {
    tripsDispatched: collection.filter((t) => inPeriod(t.dispatched_at)).length, tripsArrived: arrived.length,
    /** Now, not in the period. */
    tripsActive: collection.filter((t) => ACTIVE_TRIP_STATUSES.includes(t.status)).length,
    bagsMoved: bagsOn(arrived), avgMinutes: avgDrive(arrived), airportAvgMinutes: avgDrive(airportArrived),
    reroutes: state.rerouteLogs.filter((r) => inPeriod(r.at)).length,
    airportTrips: airport.filter((t) => inPeriod(t.dispatched_at)).length, airportTripsArrived: airportArrived.length,
    airportBagsMoved: bagsOn(airportArrived),
    trips: [...collection, ...airport].filter((t) => inPeriod(t.dispatched_at) || arrivedIn(t)).sort((a, b) => b.dispatched_at.localeCompare(a.dispatched_at)),
  };
}
