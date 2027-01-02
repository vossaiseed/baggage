/**
 * warehouseService — everything the Warehouse Manager does at the Check In warehouse, between the
 * collection truck and the airport truck:
 *
 *   upcoming trucks → receiving (truck QR once, the whole load at once)
 *   → screening → loading onto the airport truck (truck QR once, bags counted) → the Transport
 *   voucher, which closes the load (transportVoucherService)
 *   and, for cancelled flights only, the holding area (hold / return to traveler / release a
 *   rebooked bag back to loading).
 *
 * Every bag status change goes through bagService; every scan through scanService.recordScan;
 * every permission through rbac. The 2-hour warehouse stage is timed per flight (amber 90 min,
 * red 120 min) on the Monitor screen.
 */
import { assertCan, scopeFilter } from '../rbac.js';
import { WINDOW, SIDE_STATUSES } from '../constants.js';
import { forecast, computeAlerts } from '../time/window.js';
import { advanceBag, holdForCancelledFlight, returnToTraveler, releaseRebookedToLoading, statusIndex, tagOf, unloadFromAirportTruck } from './bagService.js';
import { isSetAside, securityBlock } from '../securityBlock.js';
import { audit, nowIso } from './audit.js';
import { notify } from './notify.js';
import { raiseException } from './exceptionService.js';
import { recordScan } from './scanService.js';
import { alertAirportTruckFull, roomOn, truckCapacity } from './transportService.js';
import { ServiceError } from './errors.js';

const norm = (s) => String(s ?? '').trim().toUpperCase();
const ms = (d) => new Date(d).getTime();
const MIN = 60e3;

/** Trip statuses that still occupy a driver/truck. */
const OPEN_TRIP = ['Dispatched', 'Loaded', 'En Route'];

/* ───────────────────────── scope helpers ───────────────────────── */

/** The warehouse this user runs. Scoped roles without one see nothing (rbac enforces it too). */
function myWarehouseId(user) { return user?.warehouse_id ?? null; }

/** @returns {object[]} bags in my warehouse (scope: warehouse) */
function myBags(state, user) { return scopeFilter(user, 'bags', state.bags); }

/** @returns {object[]} trips to/from my warehouse (scope: warehouse) */
function myTrips(state, user) { return scopeFilter(user, 'trips', state.trips); }

function findTrip(state, id, user, permission = 'trip:read') {
  const t = (state.trips || []).find((x) => x.id === id);
  if (!t) throw new ServiceError('NOT_FOUND', `Trip ${id} not found.`);
  assertCan(user, permission, t);
  return t;
}

/**
 * When a bag arrived at the warehouse. Normally stamped by completeReceiving; bags put here by the
 * seed or a migration only have their status history, so fall back to that rather than show no timer.
 * @returns {number|null} epoch ms
 */
function receivedAtMs(bag) {
  if (bag.received_at_warehouse_at) return ms(bag.received_at_warehouse_at);
  const entry = (bag.status_history || []).filter((h) => h.to === 'Received at Warehouse').pop();
  return entry?.at ? ms(entry.at) : null;
}

const flightOf = (state, bag) => state.flights.find((f) => f.id === bag.flight_id) || null;
const isCancelled = (state, bag) => flightOf(state, bag)?.status === 'Cancelled';

/** flight id → priority rank (1 = most urgent) for the next 24 h. */
function ranks(state, now) {
  return new Map(forecast(state.flights, state.bags, now).map((f) => [f.id, f.priority_rank]));
}

/**
 * Group bags by flight, most urgent flight first.
 * @returns {{ flight: object|null, priority: number, bags: object[] }[]}
 */
function byFlight(state, bags, now) {
  const r = ranks(state, now);
  const groups = new Map();
  for (const b of bags) {
    if (!groups.has(b.flight_id)) groups.set(b.flight_id, []);
    groups.get(b.flight_id).push(b);
  }
  return [...groups.entries()]
    .map(([flightId, rows]) => ({
      flight: state.flights.find((f) => f.id === flightId) || null,
      priority: r.get(flightId) ?? 99,
      bags: rows.sort((a, b) => a.id.localeCompare(b.id)),
    }))
    .sort((a, b) => a.priority - b.priority || String(a.flight?.code).localeCompare(String(b.flight?.code)));
}

/* ───────────────────────── Upcoming trucks ───────────────────────── */

/**
 * Collection trucks on their way to my warehouse, plus any that have arrived and are not received
 * yet. Read-only; sorted by the most urgent flight on board.
 * @returns {{ trip: object, area: object|null, driver: object|null, truck: object|null, bags: number, priority: number, alertLevel: string|null, received: boolean }[]}
 */
export function upcomingTrucks(state, user, { now = Date.now() } = {}) {
  assertCan(user, 'trip:read');
  const r = ranks(state, now);
  return myTrips(state, user)
    .filter((t) => t.type === 'Collection' && (OPEN_TRIP.includes(t.status) || (t.status === 'Arrived' && !t.receiving?.completed_at)))
    .map((trip) => {
      const bags = trip.bag_ids.length ? state.bags.filter((b) => trip.bag_ids.includes(b.id)) : [];
      const flightIds = [...new Set(bags.map((b) => b.flight_id))];
      let alertLevel = null;
      for (const fid of flightIds) {
        for (const a of computeAlerts(now, state.flights.find((f) => f.id === fid), state.bags)) {
          if (a.level === 'red') alertLevel = 'red';
          else if (a.level === 'amber' && alertLevel !== 'red') alertLevel = 'amber';
        }
      }
      return {
        trip,
        area: state.collectionAreas.find((a) => a.id === trip.area_from) || null,
        driver: state.drivers.find((d) => d.id === trip.driver_id) || null,
        truck: state.trucks.find((t) => t.id === trip.truck_id) || null,
        bags: trip.bag_ids.length || trip.expected_count || 0,
        priority: flightIds.length ? Math.min(...flightIds.map((f) => r.get(f) ?? 99)) : 99,
        alertLevel,
        received: !!trip.receiving?.completed_at,
      };
    })
    .sort((a, b) => a.priority - b.priority || ms(a.trip.dispatched_at) - ms(b.trip.dispatched_at));
}

/* ───────────────────────── Receiving ───────────────────────── */

/** Trucks parked at the gate waiting to be received (arrived, not yet counted in). */
export function receivingQueue(state, user, opts = {}) {
  return upcomingTrucks(state, user, opts).filter((r) => r.trip.status === 'Arrived' && !r.received);
}

function receivableTrip(state, tripId, user) {
  // `trip:update` alone is not enough — the Transport Manager holds it for every trip. Receiving
  // is the Warehouse Manager's step, so require the status they alone may set.
  assertCan(user, 'bag:advance:Received at Warehouse');
  const trip = findTrip(state, tripId, user, 'trip:update');
  if (trip.type !== 'Collection') throw new ServiceError('INVALID_STATE', 'Only a collection truck is received here.');
  if (trip.status !== 'Arrived') throw new ServiceError('INVALID_STATE', `This truck is "${trip.status}" — it has not arrived at the warehouse yet.`);
  if (trip.receiving?.completed_at) throw new ServiceError('ALREADY_RECEIVED', 'This truck has already been received.');
  return trip;
}

/**
 * One truck-QR scan opens the receiving session. The QR carries the truck id or its plate; anything
 * else is refused so bags are never counted against the wrong truck.
 * @param {{ value:string, method:string, symbology?:string, device_id?:string }} scan
 * @returns {{ ok: boolean, result: string, message: string, trip?: object }}
 */
export function startReceiving(state, tripId, scan, ctx) {
  const trip = receivableTrip(state, tripId, ctx.user);
  const truck = state.trucks.find((t) => t.id === trip.truck_id);
  const base = { step: 'WAREHOUSE_TRUCK_QR', method: scan.method, symbology: scan.symbology || 'QR', device_id: scan.device_id, raw_value: scan.value };
  const value = norm(scan.value);
  if (value !== norm(truck?.id) && value !== norm(truck?.plate_no)) {
    recordScan(state, { ...base, result: 'UNKNOWN', note: `Expected ${truck?.id || 'the arriving truck'}` }, ctx);
    return { ok: false, result: 'UNKNOWN', message: `That is not ${truck?.id || 'this truck'}'s QR code. Scan the truck parked at this bay.` };
  }
  recordScan(state, { ...base, result: 'OK' }, ctx);
  trip.receiving = trip.receiving || { started_at: nowIso(ctx), truck_scan_at: null, completed_at: null };
  trip.receiving.truck_scan_at = nowIso(ctx);
  audit(state, ctx, { action: 'warehouse.receiving_start', entity: 'Trip', entityId: trip.id, after: { truck_id: trip.truck_id, expected: trip.bag_ids.length } });
  return { ok: true, result: 'OK', message: `${truck.id} confirmed — ${trip.bag_ids.length} bag(s) on board.`, trip };
}

/**
 * Everything on the truck, shown once its QR has been scanned. Bags are not scanned one by one at the
 * warehouse: the truck's load was already count-matched when Transport loaded it, so the QR scan opens
 * the list and the receipt takes all of it. `blocked` are bags that are no longer
 * "Loaded to Collection Truck" (held, moved on…) and stop the receipt until they are sorted out.
 * @returns {{ bags: object[], ready: object[], blocked: object[], ok: boolean }}
 */
export function truckLoad(state, tripId, user) {
  const trip = findTrip(state, tripId, user);
  if (!trip.receiving?.truck_scan_at) throw new ServiceError('SCAN_TRUCK_FIRST', 'Scan the truck QR code to see what is on board.');
  const bags = state.bags.filter((b) => trip.bag_ids.includes(b.id));
  const ready = bags.filter((b) => b.status === 'Loaded to Collection Truck');
  const blocked = bags.filter((b) => b.status !== 'Loaded to Collection Truck');
  return { bags, ready, blocked, ok: bags.length > 0 && blocked.length === 0 };
}

/**
 * Receive every bag on the truck in one step (Loaded to Collection Truck → Received at Warehouse).
 * An empty truck, or a bag that is no longer on board, raises a Count Mismatch exception naming the
 * labels and blocks the receipt.
 * @returns {{ ok: boolean, expected: number, received?: number, blocked?: string[], message?: string }}
 */
export function completeReceiving(state, tripId, ctx) {
  const trip = receivableTrip(state, tripId, ctx.user);
  if (!trip.receiving?.truck_scan_at) throw new ServiceError('SCAN_TRUCK_FIRST', 'Scan the truck QR code before receiving.');
  const { bags, ready, blocked } = truckLoad(state, tripId, ctx.user);
  if (blocked.length || !bags.length) {
    const labels = blocked.map((b) => `${tagOf(b)} (${b.status})`);
    raiseException(state, {
      type: 'Count Mismatch', severity: 'High', flight_id: blocked[0]?.flight_id ?? null, bag_id: blocked[0]?.id ?? null,
      notes: `Warehouse receiving ${trip.truck_id}: ${bags.length} bag(s) on the load, ${ready.length} can be received. Not receivable: ${labels.join(', ') || 'none — nothing was loaded'}.`,
    }, ctx);
    return {
      ok: false, expected: bags.length, blocked: labels,
      message: bags.length
        ? `${blocked.length} of the ${bags.length} bag(s) on ${trip.truck_id} cannot be received: ${labels.join(', ')}. Sort them out before receiving.`
        : `Nothing was loaded onto ${trip.truck_id}.`,
    };
  }
  const at = nowIso(ctx);
  const warehouseId = myWarehouseId(ctx.user) || trip.warehouse_id;
  for (const b of ready) {
    advanceBag(state, b.id, 'Received at Warehouse', { user: ctx.user, now: ctx.now, countMatch: true, note: `Off ${trip.truck_id}` });
    b.warehouse_id = warehouseId;
    b.received_at_warehouse_at = at;
    b.collection_trip_id = trip.id;
  }
  trip.receiving.completed_at = at;
  trip.received_at = at;
  const cancelled = ready.filter((b) => isCancelled(state, b)).length;
  if (cancelled) {
    notify(state, { role: 'warehouse_manager', title: `${cancelled} bag(s) belong to a cancelled flight`, body: 'Move them to the holding area instead of screening.', severity: 'warning', link: '#/holding' }, ctx);
  }
  audit(state, ctx, { action: 'warehouse.receiving_complete', entity: 'Trip', entityId: trip.id, after: { received: ready.length, cancelled } });
  tellTransportBagsAreIn(state, warehouseId, trip.truck_id, ctx);
  return { ok: true, expected: bags.length, received: ready.length };
}

/**
 * A received load is Transport's cue to send the airport truck: the Manager may dispatch it to the
 * screening area before anything is screened, and nobody has to ask. Quiet while one is already open.
 */
function tellTransportBagsAreIn(state, warehouseId, offTruckId, ctx) {
  const open = state.trips.some((t) => t.type === 'Airport' && t.warehouse_id === warehouseId && ['Dispatched', 'Loaded'].includes(t.status));
  const waiting = state.bags.filter((b) => b.warehouse_id === warehouseId && ['Received at Warehouse', 'Screened'].includes(b.status) && !isCancelled(state, b)).length;
  if (open || !waiting) return;
  notify(state, {
    role: 'transport_manager', title: `Airport truck can go to ${state.warehouses.find((w) => w.id === warehouseId)?.name || 'the warehouse'}`,
    body: `${waiting} bag(s) are waiting for the airport run (${offTruckId} has just been received). Send a truck to the screening area.`, link: '#/',
  }, ctx);
}

/* ───────────────────────── Monitor (the 2 h warehouse stage) ───────────────────────── */

/**
 * One row per flight with bags in my warehouse: how many are at each stage, how long the oldest bag
 * has been here (amber 90 min, red 120 min) and the flight's own window alerts.
 * @returns {{ flight: object|null, priority: number, received: number, screened: number, loaded: number, held: number, inWarehouse: number, dwellMinutes: number|null, timerLevel: string|null, alerts: object[] }[]}
 */
export function monitorRows(state, user, { now = Date.now() } = {}) {
  assertCan(user, 'bag:read');
  const here = myBags(state, user).filter((b) => ['Received at Warehouse', 'Screened', 'Loaded to Airport Truck'].includes(b.status) || b.status === SIDE_STATUSES.HELD);
  return byFlight(state, here, now).map((g) => {
    const received = g.bags.filter((b) => b.status === 'Received at Warehouse').length;
    const screened = g.bags.filter((b) => b.status === 'Screened').length;
    const loaded = g.bags.filter((b) => b.status === 'Loaded to Airport Truck').length;
    const held = g.bags.filter((b) => b.status === SIDE_STATUSES.HELD).length;
    const stamps = g.bags.filter((b) => ['Received at Warehouse', 'Screened'].includes(b.status)).map(receivedAtMs).filter((t) => t != null);
    const oldest = stamps.length ? Math.min(...stamps) : null;
    const dwellMinutes = oldest == null ? null : Math.max(0, Math.round((now - oldest) / MIN));
    let timerLevel = null;
    if (dwellMinutes != null) {
      if (dwellMinutes >= WINDOW.warehouseRedMin) timerLevel = 'red';
      else if (dwellMinutes >= WINDOW.warehouseAmberMin) timerLevel = 'amber';
    }
    return { ...g, received, screened, loaded, held, inWarehouse: received + screened, dwellMinutes, timerLevel, alerts: computeAlerts(now, g.flight, state.bags) };
  });
}

/* ───────────────────────── Screening ───────────────────────── */

/**
 * Received bags waiting for screening, most urgent flight first. Cancelled-flight bags are not
 * screened — they go to the holding area — so they are excluded here. So are the bags set aside with a problem
 * (`securityCheckService.setAsideQueue`).
 */
export function screeningQueue(state, user, { now = Date.now() } = {}) {
  assertCan(user, 'bag:read');
  const rows = myBags(state, user).filter((b) => b.status === 'Received at Warehouse' && !isCancelled(state, b) && !isSetAside(state, b));
  return byFlight(state, rows, now);
}

/**
 * Screening begins now, for every received bag it has not begun for yet. Records the real start, which the airport
 * truck is timed against. No bag changes status, and bags can still be marked screened without it.
 * @returns {{ started: number }}
 */
export function startScreening(state, ctx) {
  assertCan(ctx.user, 'bag:advance:Screened');
  const bags = myBags(state, ctx.user).filter((b) => b.status === 'Received at Warehouse' && !isCancelled(state, b) && !isSetAside(state, b) && !b.screening_started_at);
  if (!bags.length) throw new ServiceError('NOTHING_TO_SCREEN', 'There are no received bags waiting for screening to start.');
  for (const b of bags) b.screening_started_at = nowIso(ctx);
  audit(state, ctx, { action: 'warehouse.screening_start', entity: 'Warehouse', entityId: myWarehouseId(ctx.user), after: { bags: bags.length } });
  return { started: bags.length };
}

/**
 * Screened: Received at Warehouse → Screened, one or many bags at a time (no per-bag scan at this
 * step — the bags were scanned on the way in and are scanned again onto the airport truck).
 * @param {string[]} bagIds @returns {{ screened: number, skipped: {bag_id:string, reason:string}[] }}
 */
export function screenBags(state, bagIds, ctx) {
  assertCan(ctx.user, 'bag:advance:Screened');
  const ids = [...new Set(bagIds || [])];
  if (!ids.length) throw new ServiceError('NOTHING_SELECTED', 'Select the bags that have been screened.');
  const out = { screened: 0, skipped: /** @type {{bag_id:string, reason:string}[]} */ ([]) };
  for (const id of ids) {
    const bag = state.bags.find((b) => b.id === id);
    if (!bag) { out.skipped.push({ bag_id: id, reason: 'Bag not found.' }); continue; }
    if (isCancelled(state, bag)) { out.skipped.push({ bag_id: id, reason: 'Flight is cancelled — move the bag to holding.' }); continue; }
    try {
      advanceBag(state, id, 'Screened', { user: ctx.user, now: ctx.now, note: ctx.note || 'Screened at the warehouse' });
      bag.screened_at = nowIso(ctx);
      bag.screening_started_at = bag.screening_started_at || bag.screened_at;
      out.screened++;
    } catch (err) { out.skipped.push({ bag_id: id, reason: err.message }); }
  }
  audit(state, ctx, { action: 'warehouse.screen', entity: 'Bag', entityId: ids.join(','), after: out });
  return out;
}

/* ───────────────────────── Loading onto the airport truck ───────────────────────── */

/**
 * Screened bags waiting for the airport, plus the airport truck(s) open at my warehouse.
 * @returns {{ groups: ReturnType<typeof byFlight>, trips: object[], waiting: number }}
 */
export function loadingQueue(state, user, { now = Date.now() } = {}) {
  assertCan(user, 'bag:read');
  const rows = myBags(state, user).filter((b) => b.status === 'Screened' && !isSetAside(state, b));
  const trips = myTrips(state, user).filter((t) => t.type === 'Airport' && ['Dispatched', 'Loaded'].includes(t.status))
    .sort((a, b) => ms(a.dispatched_at) - ms(b.dispatched_at));
  return { groups: byFlight(state, rows, now), trips, waiting: rows.length };
}

function loadableTrip(state, tripId, user) {
  assertCan(user, 'bag:advance:Loaded to Airport Truck');
  const trip = findTrip(state, tripId, user, 'trip:update');
  if (trip.type !== 'Airport') throw new ServiceError('INVALID_STATE', 'Bags are loaded onto an airport truck here.');
  if (trip.status !== 'Dispatched') throw new ServiceError('INVALID_STATE', `This truck is "${trip.status}" — its load is already closed.`);
  return trip;
}

/**
 * Step 1 of loading: scan the AIRPORT truck's QR once (the truck id or its plate). Bags are not scanned
 * one by one any more — a bag is scanned once, at check-in; here the truck is scanned and the count is
 * matched (`loadBagsOntoTruck`). Anything but this truck's own code is refused.
 * @param {{ value:string, method:string, symbology?:string, device_id?:string }} scan
 * @returns {{ ok: boolean, result: string, message: string, trip?: object }}
 */
export function scanAirportTruck(state, tripId, scan, ctx) {
  const trip = loadableTrip(state, tripId, ctx.user);
  const truck = state.trucks.find((t) => t.id === trip.truck_id);
  const base = { step: 'WAREHOUSE_AIRPORT_TRUCK_QR', method: scan.method, symbology: scan.symbology || 'QR', device_id: scan.device_id, raw_value: scan.value };
  const value = norm(scan.value);
  if (value !== norm(truck?.id) && value !== norm(truck?.plate_no)) {
    recordScan(state, { ...base, result: 'UNKNOWN', note: `Expected ${truck?.id || trip.truck_id}` }, ctx);
    return { ok: false, result: 'UNKNOWN', message: `That is not ${truck?.id || trip.truck_id}'s QR code. Scan the airport truck parked at the loading bay.` };
  }
  recordScan(state, { ...base, result: 'OK' }, ctx);
  trip.loading = { ...(trip.loading || {}), truck_scan_at: nowIso(ctx) };
  audit(state, ctx, { action: 'warehouse.loading_start', entity: 'Trip', entityId: trip.id, after: { truck_id: trip.truck_id } });
  return { ok: true, result: 'OK', message: `${trip.truck_id} confirmed — pick the bags going on it.`, trip };
}

/** One truck takes at most `truckHolds` bags (docs/truck-limit-plan.md): more than that loads nothing. */
function assertRoom(state, trip, bags) {
  const room = roomOn(state, trip);
  if (bags <= room) return;
  throw new ServiceError('TRUCK_FULL', room
    ? `${trip.truck_id} takes at most ${truckCapacity(state, trip.truck_id)} bags and has room for ${room} more. You picked ${bags}: leave ${bags - room} for the next truck.`
    : `${trip.truck_id} is full (${trip.bag_ids.length} bags). The other bags need the next truck.`);
}

/**
 * Step 2 of loading: load the picked screened bags in one step, once the person has COUNTED them on the
 * truck and typed the number. The number must equal the bags picked, else nothing moves: a Count Mismatch
 * is raised and the screen switches to "find the difference": a checklist of the picked bags, where the person
 * ticks the ones that really are on the truck (`loadCheckedBags`). No bag's tag is scanned here — a bag's airline
 * tag is scanned once, at check-in (docs/checkin-only-tag-scan-plan.md).
 * @param {{ bagIds: string[], counted: number|string }} input
 * @returns {{ ok: boolean, code?: string, message: string, loaded?: number, onBoard?: number, expected?: number, counted?: number }}
 */
export function loadBagsOntoTruck(state, tripId, input, ctx) {
  const trip = loadableTrip(state, tripId, ctx.user);
  if (!trip.loading?.truck_scan_at) throw new ServiceError('SCAN_TRUCK_FIRST', 'Scan the airport truck\'s QR code before loading it.');
  const ids = [...new Set(input?.bagIds || [])];
  if (!ids.length) throw new ServiceError('NOTHING_SELECTED', 'Pick the screened bags that are going on this truck.');
  const counted = Number(input?.counted);
  if (input?.counted === '' || input?.counted == null || !Number.isInteger(counted) || counted < 0) {
    throw new ServiceError('INVALID', 'Count the bags on the truck and type the number.');
  }
  const eligible = new Map(loadingQueue(state, ctx.user).groups.flatMap((g) => g.bags).map((b) => [b.id, b]));
  const bags = ids.map((id) => {
    const b = eligible.get(id);
    if (!b) {
      const known = state.bags.find((x) => x.id === id);
      const block = known && securityBlock(state, known);
      throw new ServiceError('WRONG_STEP', block ? `${tagOf(known)}: ${block}` : `${known ? tagOf(known) : id} is not a screened bag waiting for the airport.`);
    }
    return b;
  });
  assertRoom(state, trip, bags.length);
  if (counted !== bags.length) {
    raiseException(state, {
      type: 'Count Mismatch', severity: 'Medium', flight_id: bags[0]?.flight_id ?? null,
      notes: `Loading ${trip.truck_id}: ${bags.length} screened bag(s) picked, ${counted} counted on the truck.`,
    }, ctx);
    trip.loading = { ...trip.loading, mismatch: { picked: bags.length, counted, at: nowIso(ctx), bag_ids: bags.map((b) => b.id) } };
    return {
      ok: false, code: 'COUNT_MISMATCH', expected: bags.length, counted,
      message: counted < bags.length
        ? `${bags.length} bag(s) picked but ${counted} counted on ${trip.truck_id}. Tick the bags that really are on the truck to find the difference.`
        : `${bags.length} bag(s) picked but ${counted} counted on ${trip.truck_id}. There are more bags on the truck than you picked — count again and pick the extra ones.`,
    };
  }
  for (const bag of bags) {
    advanceBag(state, bag.id, 'Loaded to Airport Truck', { user: ctx.user, now: ctx.now, countMatch: true, note: `Airport truck ${trip.truck_id}` });
    bag.airport_trip_id = trip.id;
    if (trip.airport_id) bag.airport_id = trip.airport_id;
    trip.bag_ids.push(bag.id);
  }
  if (trip.loading?.mismatch) trip.loading = { ...trip.loading, mismatch: null };
  alertAirportTruckFull(state, trip, ctx);
  audit(state, ctx, { action: 'warehouse.load_count_match', entity: 'Trip', entityId: trip.id, after: { loaded: bags.length, onBoard: trip.bag_ids.length } });
  return { ok: true, message: `${bags.length} bag(s) loaded (${trip.bag_ids.length} on board).`, loaded: bags.length, onBoard: trip.bag_ids.length };
}

/**
 * Find the difference after a wrong count (the fallback to `loadBagsOntoTruck`): the person ticks, on a checklist of
 * the picked bags, the ones that really are on the truck, and those are loaded. Nothing is scanned — the bag's tag
 * is read off the list, and the number ticked must equal the number they counted on the truck. Picked bags that are
 * not ticked stay Screened for another truck; the Count Mismatch stays open for Ops.
 * @param {{ bagIds: string[] }} input the bags ticked as on the truck
 * @returns {{ ok: boolean, message: string, loaded: number, onBoard: number, leftBehind: string[] }}
 */
export function loadCheckedBags(state, tripId, input, ctx) {
  const trip = loadableTrip(state, tripId, ctx.user);
  const mismatch = trip.loading?.mismatch;
  if (!mismatch) throw new ServiceError('INVALID_STATE', 'There is no count difference to resolve on this truck.');
  const ids = [...new Set(input?.bagIds || [])];
  if (!ids.length) throw new ServiceError('NOTHING_SELECTED', 'Tick the bags that really are on the truck.');
  const eligible = new Map(loadingQueue(state, ctx.user).groups.flatMap((g) => g.bags).map((b) => [b.id, b]));
  const allowed = mismatch.bag_ids ? new Set(mismatch.bag_ids) : null; // an older record has no list: any waiting bag
  const bags = ids.map((id) => {
    const b = eligible.get(id);
    if (!b || (allowed && !allowed.has(id))) {
      const known = state.bags.find((x) => x.id === id);
      const block = known && securityBlock(state, known);
      throw new ServiceError('WRONG_STEP', block ? `${tagOf(known)}: ${block}` : `${known ? tagOf(known) : id} is not one of the screened bags picked for this truck.`);
    }
    return b;
  });
  if (bags.length !== mismatch.counted) {
    throw new ServiceError('COUNT_MISMATCH', `You counted ${mismatch.counted} bag(s) on ${trip.truck_id} but ticked ${bags.length}. Tick exactly the ones on the truck, or count again.`);
  }
  assertRoom(state, trip, bags.length);
  for (const bag of bags) {
    advanceBag(state, bag.id, 'Loaded to Airport Truck', { user: ctx.user, now: ctx.now, countMatch: true, note: `Airport truck ${trip.truck_id} (ticked after a count difference)` });
    bag.airport_trip_id = trip.id;
    if (trip.airport_id) bag.airport_id = trip.airport_id;
    trip.bag_ids.push(bag.id);
  }
  const leftBehind = (mismatch.bag_ids || []).filter((id) => !ids.includes(id)).map((id) => tagOf(state.bags.find((b) => b.id === id)));
  trip.loading = { ...trip.loading, mismatch: null };
  alertAirportTruckFull(state, trip, ctx);
  audit(state, ctx, { action: 'warehouse.load_checked', entity: 'Trip', entityId: trip.id, after: { loaded: bags.length, onBoard: trip.bag_ids.length, leftBehind } });
  return {
    ok: true, loaded: bags.length, onBoard: trip.bag_ids.length, leftBehind,
    message: `${bags.length} bag(s) loaded (${trip.bag_ids.length} on board).${leftBehind.length ? ` ${leftBehind.length} stay screened for another truck.` : ''}`,
  };
}

/**
 * Take one bag off while the load is open: a wrong bag was loaded, or it is on the list and not on the truck. It is
 * Screened again and waits for another truck. A truck whose voucher is issued must have it cancelled first.
 */
export function takeOffBag(state, tripId, bagId, ctx) {
  const trip = loadableTrip(state, tripId, ctx.user);
  if (!trip.bag_ids.includes(bagId)) throw new ServiceError('NOT_FOUND', `That bag is not on ${trip.truck_id}.`);
  const bag = unloadFromAirportTruck(state, bagId, { user: ctx.user, now: ctx.now, note: `Taken off ${trip.truck_id}` });
  trip.bag_ids = trip.bag_ids.filter((id) => id !== bagId);
  return bag;
}

/* ───────────────────────── Holding area (cancelled flights only) ───────────────────────── */

/**
 * Only bags of a CANCELLED flight are stored, in a separate holding area.
 *  toHold        — cancelled-flight bags still on the main line here
 *  held          — already in holding (area + rack)
 *  awaitingRetag  — rebooked by Ops, waiting for Backend's new tag
 *  readyToRelease — re-tagged after a rebooking: release them back onto the line where they left it
 * @returns {{ toHold: object[], held: object[], awaitingRetag: object[], readyToRelease: object[] }}
 */
export function holdingQueue(state, user) {
  assertCan(user, 'bag:read');
  const mine = myBags(state, user);
  const inHoldRange = (b) => statusIndex(b.status) >= statusIndex('Checked-in') && statusIndex(b.status) <= statusIndex('Received at Airport');
  return {
    toHold: mine.filter((b) => isCancelled(state, b) && inHoldRange(b)),
    held: mine.filter((b) => b.status === SIDE_STATUSES.HELD).sort((a, b) => String(a.holding_rack).localeCompare(String(b.holding_rack))),
    awaitingRetag: mine.filter((b) => b.status === SIDE_STATUSES.REBOOKED),
    readyToRelease: mine.filter((b) => b.status === 'Tag Assigned' && !b.retag_required && (b.previous_tags || []).length
      && statusIndex(b.held_from_status || '') >= statusIndex('Received at Warehouse')),
  };
}

/**
 * Move cancelled-flight bags into the holding area (rack recorded per bag).
 * @param {string[]} bagIds @param {{ area?: string, rack?: string }} place
 */
export function holdBags(state, bagIds, place, ctx) {
  assertCan(ctx.user, 'bag:hold');
  const ids = [...new Set(bagIds || [])];
  if (!ids.length) throw new ServiceError('NOTHING_SELECTED', 'Select the bags to move to holding.');
  const rack = String(place?.rack || '').trim();
  if (!rack) throw new ServiceError('RACK_REQUIRED', 'Record which rack the bags are stored on.');
  const area = String(place?.area || '').trim() || 'Holding area';
  const out = { held: 0, skipped: /** @type {{bag_id:string, reason:string}[]} */ ([]) };
  for (const id of ids) {
    try {
      holdForCancelledFlight(state, id, { user: ctx.user, now: ctx.now, holdingArea: area, holdingRack: rack, note: `Stored on ${rack}` });
      out.held++;
    } catch (err) { out.skipped.push({ bag_id: id, reason: err.message }); }
  }
  audit(state, ctx, { action: 'warehouse.hold', entity: 'Bag', entityId: ids.join(','), after: { ...out, area, rack } });
  return out;
}

/**
 * Hand a held bag back to its traveler (ID check + signature are required by bagService).
 * @param {object} state @param {string} bagId
 * @param {{ idChecked?: boolean, signature?: string, note?: string }} proof @param {object} ctx
 */
export function returnBag(state, bagId, proof, ctx) {
  const { idChecked, signature, note } = proof || {};
  const bag = returnToTraveler(state, bagId, { user: ctx.user, now: ctx.now, idChecked, signature, note });
  notify(state, { traveler_id: bag.traveler_id, title: 'Bag returned', body: `Bag ${tagOf(bag)} was handed back to you at the warehouse.` }, ctx);
  return bag;
}

/** A re-tagged rebooked bag goes back onto the line where it left it — it never left the warehouse. */
export function releaseRebooked(state, bagId, ctx) {
  const bag = releaseRebookedToLoading(state, bagId, { user: ctx.user, now: ctx.now, note: 'Released after rebooking' });
  notify(state, {
    role: 'transport_manager', title: 'Rebooked bag back on the line',
    body: bag.status === 'Screened' ? `${tagOf(bag)} is screened and waiting for the next airport truck.` : `${tagOf(bag)} is back in the warehouse and needs screening.`,
  }, ctx);
  return bag;
}

/* ───────────────────────── Exceptions (read-only) ───────────────────────── */

/** Open exceptions on bags in my warehouse, plus any I raised myself. Warehouse Manager cannot resolve them (Ops does). */
export function warehouseExceptions(state, user, { includeClosed = false } = {}) {
  assertCan(user, 'exception:read');
  const ids = new Set(myBags(state, user).map((b) => b.id));
  return state.exceptions
    .filter((e) => (includeClosed || e.status === 'Open') && ((e.bag_id && ids.has(e.bag_id)) || e.raised_by === user.id))
    .map((e) => ({ ...e, bag: state.bags.find((b) => b.id === e.bag_id) || null, flight: state.flights.find((f) => f.id === e.flight_id) || null }))
    .sort((a, b) => String(b.time).localeCompare(String(a.time)));
}

/* ───────────────────────── Dashboard summary ───────────────────────── */

/** Tile numbers for the Monitor header. */
export function warehouseSummary(state, user, { now = Date.now() } = {}) {
  assertCan(user, 'bag:read');
  const mine = myBags(state, user);
  const rows = monitorRows(state, user, { now });
  return {
    atGate: receivingQueue(state, user, { now }).length,
    inbound: upcomingTrucks(state, user, { now }).filter((r) => OPEN_TRIP.includes(r.trip.status)).length,
    toScreen: mine.filter((b) => b.status === 'Received at Warehouse' && !isCancelled(state, b) && !isSetAside(state, b)).length,
    setAside: mine.filter((b) => ['Received at Warehouse', 'Screened', 'Loaded to Airport Truck'].includes(b.status) && !isCancelled(state, b) && isSetAside(state, b)).length,
    toLoad: mine.filter((b) => b.status === 'Screened' && !isSetAside(state, b)).length,
    onAirportTruck: mine.filter((b) => b.status === 'Loaded to Airport Truck').length,
    held: mine.filter((b) => b.status === SIDE_STATUSES.HELD).length,
    worstTimer: rows.some((r) => r.timerLevel === 'red') ? 'red' : rows.some((r) => r.timerLevel === 'amber') ? 'amber' : null,
    openExceptions: warehouseExceptions(state, user).length,
  };
}
