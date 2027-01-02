/**
 * airportService — everything the Airport Coordinator does at the airport, the last Check In stage
 * before the bags belong to the airline:
 *
 *   incoming airport trucks → the truck's QR scanned once (that is its arrival) → seal check → offload (a typed
 *   count against the truck's load) → the SGS officer signs the truck's Transport voucher, which is
 *   the bags' "Handed to Airport Authority" step (docs/sgs-signature-plan.md).
 *
 * No bag's tag is scanned here — it is scanned once, at check-in (docs/checkin-only-tag-scan-plan.md).
 * Every bag status change goes through bagService, every scan through scanService.recordScan,
 * every permission through rbac, and fleet (driver/truck) state only ever changes in
 * transportService — this service calls `releaseTripResources` rather than touching it.
 */
import { assertCan, scopeFilter } from '../rbac.js';
import { SIDE_STATUSES } from '../constants.js';
import { forecast, computeAlerts } from '../time/window.js';
import { advanceBag, holdForCancelledFlight, tagOf } from './bagService.js';
import { markAtAirport, releaseTripResources } from './transportService.js';
import { audit, nowIso } from './audit.js';
import { notify } from './notify.js';
import { raiseException } from './exceptionService.js';
import { recordScan } from './scanService.js';
import { checkPhoto } from './securityCheckService.js';
import { onVoucher, sgsState, voucherNo } from '../transportVoucher.js';
import { ServiceError } from './errors.js';
import { flightLabel } from '../flight.js';

const norm = (s) => String(s ?? '').trim().toUpperCase();
const ms = (d) => new Date(d).getTime();

/** Airport trips that have not finished their offload yet. */
const INBOUND_STATUSES = ['Dispatched', 'Loaded', 'En Route', 'Arrived'];

/* ───────────────────────── scope helpers ───────────────────────── */

const myAirportId = (user) => user?.airport_id ?? null;
const myBags = (state, user) => scopeFilter(user, 'bags', state.bags);
const myTrips = (state, user) => scopeFilter(user, 'trips', state.trips).filter((t) => t.type === 'Airport');

function findTrip(state, id, user, permission = 'trip:read') {
  const t = (state.trips || []).find((x) => x.id === id);
  if (!t) throw new ServiceError('NOT_FOUND', `Trip ${id} not found.`);
  if (t.type !== 'Airport') throw new ServiceError('INVALID_STATE', 'Only an airport truck is handled here.');
  assertCan(user, permission, t);
  return t;
}

const flightOf = (state, bag) => state.flights.find((f) => f.id === bag.flight_id) || null;
const isCancelled = (state, bag) => flightOf(state, bag)?.status === 'Cancelled';

/** flight id → priority rank (1 = most urgent) for the next 24 h. */
function ranks(state, now) {
  return new Map(forecast(state.flights, state.bags, now).map((f) => [f.id, f.priority_rank]));
}

/** Group bags by flight, most urgent flight first. */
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

/** Worst time-rule alert across the flights these bags belong to. @returns {'red'|'amber'|null} */
function worstAlert(state, bags, now) {
  /** @type {'red'|'amber'|null} */
  let level = null;
  for (const fid of new Set(bags.map((b) => b.flight_id))) {
    for (const a of computeAlerts(now, state.flights.find((f) => f.id === fid), state.bags)) {
      if (a.level === 'red') level = 'red';
      else if (a.level === 'amber' && level !== 'red') level = 'amber';
    }
  }
  return level;
}

/* ───────────────────────── Incoming ───────────────────────── */

/**
 * Airport trucks heading to my airport (and those at the gate that are not emptied yet), most
 * urgent flight first. Read-only.
 * @returns {{ trip: object, warehouse: object|null, driver: object|null, truck: object|null, bags: object[],
 *             flights: string[], priority: number, alertLevel: string|null, sealChecked: boolean, offloaded: boolean }[]}
 */
export function incomingTrips(state, user, { now = Date.now() } = {}) {
  assertCan(user, 'trip:read');
  const r = ranks(state, now);
  return myTrips(state, user)
    .filter((t) => INBOUND_STATUSES.includes(t.status) && !t.offload?.completed_at)
    .map((trip) => {
      const bags = state.bags.filter((b) => trip.bag_ids.includes(b.id));
      const flightIds = [...new Set(bags.map((b) => b.flight_id))];
      return {
        trip,
        warehouse: state.warehouses.find((w) => w.id === trip.warehouse_id) || null,
        driver: state.drivers.find((d) => d.id === trip.driver_id) || null,
        truck: state.trucks.find((t) => t.id === trip.truck_id) || null,
        bags,
        flights: flightIds.map((id) => flightLabel(state.flights.find((f) => f.id === id))).filter(Boolean),
        priority: flightIds.length ? Math.min(...flightIds.map((id) => r.get(id) ?? 99)) : 99,
        alertLevel: worstAlert(state, bags, now),
        sealChecked: !!trip.seal_check,
        offloaded: !!trip.offload?.completed_at,
      };
    })
    .sort((a, b) => a.priority - b.priority || ms(a.trip.dispatched_at) - ms(b.trip.dispatched_at));
}

/* ───────────────────────── Seal check ───────────────────────── */

/** Trucks at the gate whose seal has not been checked yet. */
export function sealQueue(state, user, opts = {}) {
  return incomingTrips(state, user, opts).filter((r) => r.trip.status === 'Arrived' && !r.sealChecked);
}

/**
 * Check the seal fitted at the warehouse against what is on the door. A broken or wrong seal raises
 * a High "Seal Broken" exception and tells Ops — it does NOT block the offload: leaving bags on a
 * truck past the cut-off is worse than unloading them under an open exception. The trip stays
 * flagged (`seal_check.intact === false`) so every later screen shows it.
 * @param {object} state @param {string} tripId
 * @param {{ sealNo?: string, intact?: boolean, note?: string }} input @param {object} ctx
 * @returns {{ ok: boolean, matched: boolean, message: string, trip: object }}
 */
export function checkSeal(state, tripId, input, ctx) {
  assertCan(ctx.user, 'seal:check');
  const trip = findTrip(state, tripId, ctx.user, 'trip:update');
  if (trip.status !== 'Arrived') throw new ServiceError('INVALID_STATE', `This truck is "${trip.status}" — it is not at the gate yet.`);
  if (trip.seal_check) throw new ServiceError('ALREADY_CHECKED', 'This truck\'s seal has already been checked.');
  const seen = String(input?.sealNo || '').trim();
  if (!seen) throw new ServiceError('SEAL_REQUIRED', 'Enter the seal number on the truck door.');
  const intact = input?.intact !== false;
  const matched = norm(seen) === norm(trip.seal_no);
  const ok = intact && matched;

  trip.seal_check = {
    at: nowIso(ctx), by: ctx.user?.id ?? null, expected: trip.seal_no ?? null, seen,
    intact: ok, note: String(input?.note || '').trim() || null,
  };
  if (!ok) {
    const why = !intact ? 'the seal was reported broken' : `the seal reads ${seen} but ${trip.truck_id} left sealed ${trip.seal_no || '—'}`;
    const exc = raiseException(state, {
      type: 'Seal Broken', severity: 'High', flight_id: state.bags.find((b) => trip.bag_ids.includes(b.id))?.flight_id ?? null,
      value: seen, notes: `${trip.truck_id} at ${trip.airport_id}${onVoucher(trip)}: ${why}. ${trip.bag_ids.length} bag(s) on board.`,
    }, ctx);
    trip.seal_check.exception_id = exc.id;
    notify(state, {
      role_list: ['ops_manager', 'transport_manager'], severity: 'critical',
      title: `Seal problem on ${trip.truck_id}`, body: `${why}. Offloading continues under exception ${exc.id}.`, link: '#/exceptions',
    }, ctx);
  }
  audit(state, ctx, { action: 'airport.seal_check', entity: 'Trip', entityId: trip.id, after: { ...trip.seal_check } });
  return {
    ok, matched, trip,
    message: ok ? `Seal ${seen} matches — start the offload.` : `Seal problem recorded. Ops has been told; offload the truck and keep the bags together.`,
  };
}

/* ───────────────────────── Offload ───────────────────────── */

/** Trucks whose seal has been checked and whose bags are not all off yet. */
export function offloadQueue(state, user, opts = {}) {
  return incomingTrips(state, user, opts).filter((r) => r.trip.status === 'Arrived' && r.sealChecked && !r.offloaded);
}

/** Trucks emptied here in the last 24 hours, newest first: how each Transport voucher ended. */
export function receivedTrips(state, user, { now = Date.now() } = {}) {
  assertCan(user, 'trip:read');
  return myTrips(state, user).filter((t) => t.offload?.completed_at && now - ms(t.offload.completed_at) < 24 * 60 * 60e3)
    .sort((a, b) => ms(b.offload.completed_at) - ms(a.offload.completed_at));
}

function offloadableTrip(state, tripId, user) {
  // `trip:update` alone is not enough — the Transport Manager holds it for the run. Offloading is
  // the Coordinator's step, so require the status only they may set.
  assertCan(user, 'bag:advance:Received at Airport');
  const trip = findTrip(state, tripId, user, 'trip:update');
  if (trip.status !== 'Arrived') throw new ServiceError('INVALID_STATE', `This truck is "${trip.status}" — it is not at the gate yet.`);
  if (!trip.seal_check) throw new ServiceError('SEAL_FIRST', 'Check the seal before opening the truck.');
  if (trip.offload?.completed_at) throw new ServiceError('ALREADY_OFFLOADED', 'This truck has already been offloaded.');
  return trip;
}

/**
 * The truck is at the airport: scan its QR once (its id or plate). That scan marks the trip Arrived (owner's request:
 * the Coordinator confirms it, not the Transport Manager) and is the only truck scan here: the seal check and then the
 * typed count (`confirmOffloadCount`) follow. Another truck's code is refused and changes nothing.
 * A truck marked arrived before this rule, and never scanned, is still scanned here; its arrival time stays.
 * @param {{ value:string, method:string, symbology?:string, device_id?:string }} scan
 * @returns {{ ok: boolean, result: string, message: string, trip?: object }}
 */
export function scanTruckAtAirport(state, tripId, scan, ctx) {
  // `trip:update` is not enough: the Transport Manager holds it too, and this is the Coordinator's step.
  assertCan(ctx.user, 'bag:advance:Received at Airport');
  const trip = findTrip(state, tripId, ctx.user, 'trip:update');
  if (!['En Route', 'Arrived'].includes(trip.status)) throw new ServiceError('INVALID_STATE', `This truck is "${trip.status}" — it has not left the warehouse yet.`);
  if (trip.offload?.completed_at) throw new ServiceError('ALREADY_OFFLOADED', 'This truck has already been offloaded.');
  const truck = state.trucks.find((t) => t.id === trip.truck_id);
  const base = { step: 'AIRPORT_TRUCK_QR', method: scan.method, symbology: scan.symbology || 'QR', device_id: scan.device_id, raw_value: scan.value };
  const value = norm(scan.value);
  if (value !== norm(truck?.id) && value !== norm(truck?.plate_no)) {
    recordScan(state, { ...base, result: 'UNKNOWN', note: `Expected ${truck?.id || trip.truck_id}` }, ctx);
    return { ok: false, result: 'UNKNOWN', message: `That is not ${truck?.id || trip.truck_id}'s QR code. Scan the truck at the gate.` };
  }
  if (trip.offload?.truck_scan_at) {
    recordScan(state, { ...base, result: 'DUPLICATE', note: 'Arrival already confirmed' }, ctx);
    return { ok: false, result: 'DUPLICATE', message: `${trip.truck_id} has already been scanned here.` };
  }
  recordScan(state, { ...base, result: 'OK' }, ctx);
  if (trip.status === 'En Route') markAtAirport(state, trip, ctx);
  trip.offload = trip.offload || { started_at: nowIso(ctx), completed_at: null };
  trip.offload.truck_scan_at = nowIso(ctx);
  audit(state, ctx, { action: 'airport.truck_scan', entity: 'Trip', entityId: trip.id, after: { truck_id: trip.truck_id, expected: trip.bag_ids.length } });
  return { ok: true, result: 'OK', message: `${trip.truck_id} arrived. ${trip.seal_check ? 'Count the bags that come off.' : 'Check its seal next.'}`, trip };
}

/**
 * The offload: the person COUNTS the bags that came off and types the number. Equal to what the
 * warehouse loaded → every bag is received in one step. Different → a High Count Mismatch is raised, nothing
 * is received, and the screen switches to "find the difference": a checklist of the loaded bags where the
 * ones that did come off are ticked (`receiveCheckedBags`). No bag's tag is scanned at the airport — it was
 * scanned once, at check-in (docs/checkin-only-tag-scan-plan.md).
 * @returns {{ ok: boolean, code?: string, expected: number, counted?: number, received?: number, message?: string }}
 */
export function confirmOffloadCount(state, tripId, counted, ctx) {
  const trip = offloadableTrip(state, tripId, ctx.user);
  if (!trip.offload?.truck_scan_at) throw new ServiceError('SCAN_TRUCK_FIRST', 'Scan the truck\'s QR code before counting its bags.');
  const n = Number(counted);
  if (counted === '' || counted == null || !Number.isInteger(n) || n < 0) throw new ServiceError('INVALID', 'Count the bags that came off the truck and type the number.');
  const bags = state.bags.filter((b) => trip.bag_ids.includes(b.id));
  if (!bags.length) throw new ServiceError('NOTHING_LOADED', 'Nothing was recorded as loaded on this truck.');
  if (n !== bags.length) {
    raiseException(state, {
      type: 'Count Mismatch', severity: 'High', flight_id: bags[0]?.flight_id ?? null,
      notes: `Airport offload ${trip.truck_id}${onVoucher(trip)}: ${bags.length} bag(s) left the warehouse, ${n} counted off the truck.`,
    }, ctx);
    trip.offload.mismatch = { loaded: bags.length, counted: n, at: nowIso(ctx), bag_ids: bags.map((b) => b.id) };
    return {
      ok: false, code: 'COUNT_MISMATCH', expected: bags.length, counted: n,
      message: n < bags.length
        ? `${bags.length} bag(s) were loaded but you counted ${n}. Tick the bags that came off ${trip.truck_id} to find the difference.`
        : `${bags.length} bag(s) were loaded but you counted ${n}. There are more bags than were loaded — count again.`,
    };
  }
  return receiveOffloaded(state, trip, bags, ctx);
}

/**
 * Find the difference after a wrong count (the fallback to `confirmOffloadCount`). The person ticks, on a checklist
 * of the bags that were loaded, the ones that really came off the truck, and the number ticked must equal the number
 * they counted. Nothing is scanned: the bag's tag is read off the list.
 *
 * The bags ticked are received. The ones not ticked are REPORTED MISSING — `reportMissing: true` is required, so
 * leaving bags behind is a deliberate act — a High Count Mismatch names their tags, and they stay
 * `In Transit to Airport` (the flight cannot close while they do). Nothing waits on one lost bag: the driver and
 * truck are freed with the rest.
 * @param {{ bagIds: string[], reportMissing?: boolean }} input the bags ticked as off the truck
 * @returns {{ ok: boolean, received: number, missing: string[], message: string }}
 */
export function receiveCheckedBags(state, tripId, input, ctx) {
  const trip = offloadableTrip(state, tripId, ctx.user);
  const mismatch = trip.offload?.mismatch;
  if (!mismatch) throw new ServiceError('INVALID_STATE', 'There is no count difference to resolve on this truck.');
  const ids = [...new Set(input?.bagIds || [])];
  if (!ids.length) throw new ServiceError('NOTHING_SELECTED', 'Tick the bags that came off the truck.');
  const loaded = state.bags.filter((b) => trip.bag_ids.includes(b.id));
  const ticked = ids.map((id) => {
    const bag = loaded.find((b) => b.id === id);
    if (!bag) {
      const known = state.bags.find((b) => b.id === id);
      throw new ServiceError('WRONG_STEP', `${known ? tagOf(known) : id} did not travel on ${trip.truck_id}.`);
    }
    if (bag.status !== 'In Transit to Airport') throw new ServiceError('WRONG_STEP', `${tagOf(bag)} is "${bag.status}" — it cannot be offloaded here.`);
    return bag;
  });
  if (ticked.length !== mismatch.counted) {
    throw new ServiceError('COUNT_MISMATCH', `You counted ${mismatch.counted} bag(s) off ${trip.truck_id} but ticked ${ticked.length}. Tick exactly the ones that came off, or count again.`);
  }
  const missing = loaded.filter((b) => !ids.includes(b.id));
  if (missing.length && input?.reportMissing !== true) {
    throw new ServiceError('REPORT_MISSING', `${missing.length} bag(s) are not ticked. Report them missing to receive the rest.`);
  }
  const labels = missing.map(tagOf);
  if (missing.length) {
    raiseException(state, {
      type: 'Count Mismatch', severity: 'High', flight_id: missing[0].flight_id ?? null, bag_id: missing[0].id,
      notes: `Airport offload ${trip.truck_id}${onVoucher(trip)}: ${loaded.length} bag(s) left the warehouse, ${ticked.length} came off. Missing: ${labels.join(', ')}.`,
    }, ctx);
    notify(state, { role: 'ops_manager', severity: 'critical', title: `${missing.length} bag(s) missing off ${trip.truck_id}`, body: `Missing: ${labels.join(', ')}. They are still In Transit to Airport.`, link: '#/exceptions' }, ctx);
  }
  receiveOffloaded(state, trip, ticked, ctx);
  trip.offload.mismatch = null;
  trip.offload.missing_bag_ids = missing.map((b) => b.id);
  audit(state, ctx, { action: 'airport.offload_checked', entity: 'Trip', entityId: trip.id, after: { received: ticked.length, missing: labels } });
  return {
    ok: true, received: ticked.length, missing: labels,
    message: `${ticked.length} bag(s) received at the airport.${labels.length ? ` ${labels.length} reported missing: ${labels.join(', ')}.` : ''}`,
  };
}

/** Receive every given bag at the airport in one step and free the driver + truck. */
function receiveOffloaded(state, trip, scanned, ctx) {
  const at = nowIso(ctx);
  const airportId = myAirportId(ctx.user) || trip.airport_id;
  for (const b of scanned) {
    advanceBag(state, b.id, 'Received at Airport', { user: ctx.user, now: ctx.now, countMatch: true, note: `Off ${trip.truck_id}` });
    b.airport_id = airportId;
    b.received_at_airport_at = at;
  }
  trip.offload = trip.offload || { started_at: at, completed_at: null };
  trip.offload.completed_at = at;
  trip.offload.completed_by = ctx.user.id;
  releaseTripResources(state, trip);

  const cancelled = scanned.filter((b) => isCancelled(state, b)).length;
  if (cancelled) {
    notify(state, { role: 'airport_coordinator', severity: 'warning', title: `${cancelled} bag(s) belong to a cancelled flight`, body: 'Hold them at the airport instead of handing them to the Authority.', link: '#/dep/offload' }, ctx);
  }
  notify(state, { role: 'transport_manager', title: `${trip.truck_id} emptied at ${airportId}`, body: `${scanned.length} of ${trip.bag_ids.length} bag(s) received${onVoucher(trip)}. Driver and truck are free again.` }, ctx);
  audit(state, ctx, { action: 'airport.offload_complete', entity: 'Trip', entityId: trip.id, after: { received: scanned.length, cancelled } });
  return { ok: true, expected: scanned.length, scanned: scanned.length, received: scanned.length };
}

/** Ask Transport to take the empty truck back to the warehouse. */
export function requestReturnTrip(state, tripId, { note = '' } = {}, ctx) {
  assertCan(ctx.user, 'return_trip:request');
  const trip = findTrip(state, tripId, ctx.user, 'trip:update');
  if (!trip.offload?.completed_at) throw new ServiceError('INVALID_STATE', 'Finish the offload before sending the truck back.');
  notify(state, {
    role: 'transport_manager', title: `${trip.truck_id} is empty at ${trip.airport_id}`,
    body: `Ready to return to ${state.warehouses.find((w) => w.id === trip.warehouse_id)?.name || 'the warehouse'}.${note ? ` ${String(note).trim()}` : ''}`, link: '#/',
  }, ctx);
  audit(state, ctx, { action: 'airport.return_requested', entity: 'Trip', entityId: trip.id, note: String(note || '').trim() || null });
  return trip;
}

/* ───────────────────────── Holding at the airport (cancelled flights only) ───────────────────────── */

/** Bags of a cancelled flight that reached the airport and must not be handed over. */
export function cancelledAtAirport(state, user) {
  assertCan(user, 'bag:read');
  return myBags(state, user).filter((b) => b.status === 'Received at Airport' && isCancelled(state, b));
}

/**
 * Hold cancelled-flight bags at the airport (they go back to the warehouse holding area with the
 * return trip; the rack is recorded so they can be found).
 * @param {string[]} bagIds @param {{ area?: string, rack?: string }} place
 */
export function holdCancelledBags(state, bagIds, place, ctx) {
  assertCan(ctx.user, 'bag:hold');
  const ids = [...new Set(bagIds || [])];
  if (!ids.length) throw new ServiceError('NOTHING_SELECTED', 'Select the bags to hold.');
  const rack = String(place?.rack || '').trim();
  if (!rack) throw new ServiceError('RACK_REQUIRED', 'Record where the bags are being held.');
  const area = String(place?.area || '').trim() || 'Airport holding';
  const out = { held: 0, skipped: /** @type {{bag_id:string, reason:string}[]} */ ([]) };
  for (const id of ids) {
    try {
      holdForCancelledFlight(state, id, { user: ctx.user, now: ctx.now, holdingArea: area, holdingRack: rack, note: `Held at ${ctx.user?.airport_id || 'the airport'}` });
      out.held++;
    } catch (err) { out.skipped.push({ bag_id: id, reason: err.message }); }
  }
  audit(state, ctx, { action: 'airport.hold', entity: 'Bag', entityId: ids.join(','), after: { ...out, area, rack } });
  return out;
}

/* ───────────────────────── SGS signs the Transport voucher ───────────────────────── */

/**
 * SGS (the Airport Authority) issues no voucher: its officer signs our Transport voucher, once per truck, for the bags
 * that came off it. The signature is kept beside the voucher on the trip, never inside the printed copy.
 */

/** Longest signature drawing kept, in characters: it travels to every device. */
export const MAX_SIGNATURE_CHARS = 60_000;

/** How a truck is named to people: its voucher number, or the run for a truck from before vouchers. */
const paperOf = (trip) => voucherNo(trip) || trip.id;

/**
 * Trucks emptied here with bags SGS has not signed for, most urgent flight first. A truck stays while a bag is refused.
 * Cancelled-flight bags are not in it: they are held, not handed over.
 * @returns {{ trip: any, sgs: NonNullable<ReturnType<typeof sgsState>>, flights: ReturnType<typeof byFlight>, priority: number, alertLevel: string|null }[]}
 */
export function signQueue(state, user, { now = Date.now() } = {}) {
  assertCan(user, 'trip:read');
  return myTrips(state, user).flatMap((trip) => {
    const sgs = sgsState(state, trip);
    if (!sgs || sgs.key === 'signed') return [];
    const bags = [...sgs.toSign, ...sgs.refused.map((r) => r.bag)];
    const flights = byFlight(state, bags, now);
    return [{ trip, sgs, flights, priority: Math.min(...flights.map((f) => f.priority)), alertLevel: worstAlert(state, bags, now) }];
  }).sort((a, b) => a.priority - b.priority || ms(a.trip.offload.completed_at) - ms(b.trip.offload.completed_at));
}

/** Trucks SGS signed for, the latest signature first. */
export function signedTrips(state, user) {
  assertCan(user, 'trip:read');
  const last = (t) => t.sgs_signatures.at(-1).at;
  return myTrips(state, user).filter((t) => t.sgs_signatures?.length).sort((a, b) => last(b).localeCompare(last(a)));
}

/** @returns {{ trip: any, sgs: NonNullable<ReturnType<typeof sgsState>> }} */
function signableTrip(state, tripId, user) {
  const trip = findTrip(state, tripId, user, 'transport_voucher:sign');
  const sgs = sgsState(state, trip);
  if (!trip.offload?.completed_at) throw new ServiceError('OFFLOAD_FIRST', 'Count the bags off the truck before SGS signs.');
  if (!sgs || sgs.key === 'signed') throw new ServiceError('NOTHING_TO_SIGN', `No bag of ${paperOf(trip)} is waiting for SGS.`);
  return { trip, sgs };
}

/** The refused bags Ops has not heard of yet, as one exception. */
function reportRefused(state, trip, ctx) {
  const rows = sgsState(state, trip)?.refused || [];
  const fresh = (trip.sgs_refused || []).filter((r) => !r.reported_at && rows.some((x) => x.bag.id === r.bag_id));
  if (!fresh.length) return;
  for (const r of fresh) r.reported_at = nowIso(ctx);
  const list = fresh.map((r) => `${r.tag} (${r.reason})`).join(', ');
  raiseException(state, {
    type: 'Count Mismatch', severity: 'High', flight_id: state.bags.find((b) => b.id === fresh[0].bag_id)?.flight_id ?? null, bag_id: fresh[0].bag_id, value: paperOf(trip),
    notes: `SGS did not take ${fresh.length} bag(s) of ${trip.truck_id}${onVoucher(trip)}: ${list}. They stay with Check In at the airport.`,
  }, ctx);
  notify(state, { role: 'ops_manager', severity: 'critical', title: `SGS refused ${fresh.length} bag(s)`, body: `${paperOf(trip)}: ${list}.`, link: '#/exceptions' }, ctx);
}

/**
 * SGS will not take this bag (not on their count, tag unreadable …): it is left out of the signature and stays with
 * Check In until `acceptRefused`. Ops is told when SGS signs for the others, or at once when no other bag is left.
 */
export function refuseForSgs(state, tripId, bagId, { reason = '' } = {}, ctx) {
  const { trip, sgs } = signableTrip(state, tripId, ctx.user);
  const bag = sgs.toSign.find((b) => b.id === bagId);
  if (!bag) throw new ServiceError('NOT_FOUND', 'That bag is not waiting for the SGS signature on this truck.');
  const why = String(reason || '').trim();
  if (!why) throw new ServiceError('REASON_REQUIRED', 'Say why SGS does not take this bag.');
  const row = { bag_id: bagId, tag: tagOf(bag), reason: why, at: nowIso(ctx), by: ctx.user.id, reported_at: null, cleared_at: null, cleared_by: null, note: null };
  trip.sgs_refused = [...(trip.sgs_refused || []), row];
  audit(state, ctx, { action: 'airport.sgs_refused', entity: 'Trip', entityId: trip.id, after: { bag_id: bagId }, note: why });
  if (sgs.toSign.length === 1) reportRefused(state, trip, ctx);
  return row;
}

/** SGS takes the bag after all: the note is the only record of the check, since nothing is scanned. It still needs a signature. */
export function acceptRefused(state, tripId, bagId, { note = '' } = {}, ctx) {
  const { trip, sgs } = signableTrip(state, tripId, ctx.user);
  if (!sgs.refused.some((r) => r.bag.id === bagId)) throw new ServiceError('NOT_REFUSED', 'SGS has not refused that bag.');
  const why = String(note || '').trim();
  if (!why) throw new ServiceError('NOTE_REQUIRED', 'Say what you checked with SGS.');
  const row = trip.sgs_refused.find((r) => r.bag_id === bagId && !r.cleared_at);
  Object.assign(row, { cleared_at: nowIso(ctx), cleared_by: ctx.user.id, note: why });
  audit(state, ctx, { action: 'airport.sgs_refusal_cleared', entity: 'Trip', entityId: trip.id, after: { bag_id: bagId }, note: why });
  return row;
}

/**
 * The SGS officer signs the Transport voucher: every bag of the truck they take goes Received at Airport → Handed to
 * Airport Authority. Refused bags stay, and can be signed for later on the same voucher (another entry in the list).
 * @param {{ officer?: string, signature?: string|null, photo?: string|null }} proof the name, the finger signature (a PNG
 *   data URL) and, if wanted, a photo of the signed paper
 * @returns {{ trip: any, signed: number, refused: number }}
 */
export function signTransportVoucher(state, tripId, proof, ctx) {
  const { trip, sgs } = signableTrip(state, tripId, ctx.user);
  if (!sgs.toSign.length) throw new ServiceError('NOTHING_TO_SIGN', 'SGS refused every bag that is left, so there is nothing to sign for.');
  const officer = String(proof?.officer || '').trim();
  if (!officer) throw new ServiceError('OFFICER_REQUIRED', 'Type the name of the SGS officer.');
  const signature = String(proof?.signature || '');
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(signature)) throw new ServiceError('SIGNATURE_REQUIRED', 'The SGS officer must sign in the box.');
  if (signature.length > MAX_SIGNATURE_CHARS) throw new ServiceError('INVALID', 'The signature is too large. Clear it and sign again.');
  const photo = proof?.photo ? checkPhoto(proof.photo) : null;

  const no = paperOf(trip);
  for (const b of sgs.toSign) advanceBag(state, b.id, 'Handed to Airport Authority', { user: ctx.user, now: ctx.now, note: `${no} signed by ${officer} (SGS)` });
  trip.sgs_signatures = [...(trip.sgs_signatures || []), {
    at: nowIso(ctx), by: ctx.user.id, officer, signature, photo, bag_ids: sgs.toSign.map((b) => b.id), tags: sgs.toSign.map(tagOf),
  }];
  reportRefused(state, trip, ctx);
  const late = (trip.sgs_refused || []).filter((r) => r.reported_at && r.cleared_at && sgs.toSign.some((b) => b.id === r.bag_id));
  if (late.length) notify(state, { role: 'ops_manager', title: `SGS took ${late.length} refused bag(s) after all`, body: `${no}: ${late.map((r) => `${r.tag} (${r.note})`).join(', ')}. The exception can be resolved.`, link: '#/exceptions' }, ctx);
  const flights = [...new Set(sgs.toSign.map((b) => flightLabel(flightOf(state, b))))].filter(Boolean).join(', ');
  notify(state, { role: 'backend', title: `SGS signed for ${flights || 'a truck'}`, body: `${sgs.toSign.length} bag(s) on Transport voucher ${no}. The airline manifest can be confirmed.`, link: '#/manifest' }, ctx);
  audit(state, ctx, { action: 'airport.sgs_signed', entity: 'Trip', entityId: trip.id, after: { voucher: no, officer, bags: sgs.toSign.length, refused: sgs.refused.length } });
  return { trip, signed: sgs.toSign.length, refused: sgs.refused.length };
}

/* ───────────────────────── Exceptions + summary (read-only) ───────────────────────── */

/** Open exceptions on bags at my airport, plus any I raised. The Coordinator cannot resolve them (Ops does). */
export function airportExceptions(state, user, { includeClosed = false } = {}) {
  assertCan(user, 'exception:read');
  const ids = new Set(myBags(state, user).map((b) => b.id));
  return state.exceptions
    .filter((e) => (includeClosed || e.status === 'Open') && ((e.bag_id && ids.has(e.bag_id)) || e.raised_by === user.id))
    .map((e) => ({ ...e, bag: state.bags.find((b) => b.id === e.bag_id) || null, flight: state.flights.find((f) => f.id === e.flight_id) || null }))
    .sort((a, b) => String(b.time).localeCompare(String(a.time)));
}

/** Tile numbers for the departure side of the Coordinator's dashboard. */
export function airportSummary(state, user, { now = Date.now() } = {}) {
  assertCan(user, 'bag:read');
  const mine = myBags(state, user);
  const inbound = incomingTrips(state, user, { now });
  const atAirport = mine.filter((b) => b.status === 'Received at Airport');
  const toSign = signQueue(state, user, { now });
  return {
    enRoute: inbound.filter((r) => r.trip.status === 'En Route').length,
    atGate: inbound.filter((r) => r.trip.status === 'Arrived' && !r.sealChecked).length,
    toOffload: inbound.filter((r) => r.trip.status === 'Arrived' && r.sealChecked).length,
    atAirport: atAirport.length,
    toSign: toSign.filter((r) => r.sgs.key === 'to_sign').length,
    refused: toSign.reduce((n, r) => n + r.sgs.refused.length, 0),
    withAuthority: mine.filter((b) => b.status === 'Handed to Airport Authority').length,
    held: mine.filter((b) => b.status === SIDE_STATUSES.HELD).length,
    cancelledHere: cancelledAtAirport(state, user).length,
    worstAlert: worstAlert(state, [...atAirport, ...inbound.flatMap((r) => r.bags)], now),
    openExceptions: airportExceptions(state, user).length,
  };
}
