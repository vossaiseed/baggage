import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture, SAMPLE_TAG_FILES } from '../../shared/seed/departure.js';
import * as be from '../../shared/services/backendService.js';
import * as tags from '../../shared/services/tagService.js';
import * as ck from '../../shared/services/checkinService.js';
import * as tr from '../../shared/services/transportService.js';
import { PermissionError } from '../../shared/rbac.js';
import { ServiceError } from '../../shared/services/errors.js';

const NOW = new Date('2026-06-01T06:00:00Z').getTime();
let s; let BE; let CHK1; let CHK2; let TM; let OPS;
const ctx = (user) => ({ user, now: NOW });
const trav = (nid) => s.travelers.find((t) => t.nusuk_id === nid);
const asg = (nid) => s.collectionAssignments.find((a) => a.traveler_id === trav(nid).id);
const csv = (id) => SAMPLE_TAG_FILES.find((f) => f.id === id).csv;
const AZIZIYAH = 'AREA-AZIZIYAH';

function prepare(code, file) {
  for (const r of be.dataRows(s)) if (r.flight === code && r.match.status === 'matched' && !r.traveler.data_verified) be.matchAndVerify(s, r.traveler.id, ctx(BE));
  tags.importTagBatch(s, { csv: csv(file) }, ctx(BE));
  tags.assignTags(s, code, ctx(BE));
  tags.releaseTags(s, code, ctx(BE));
}

/** Drives a prebooked traveler all the way to "handed to Transport" at the residence. */
function fullCheckin(nid, user) {
  const a = asg(nid);
  const t = trav(nid);
  ck.startRoute(s, a.id, {}, ctx(user));
  ck.markArrived(s, a.id, { gps: { lat: 21.4, lng: 39.8 } }, ctx(user));
  ck.confirmIdentity(s, a.id, { last4: t.passport.slice(-4), photoOk: true }, ctx(user));
  const bags = ck.activeBags(s, a);
  ck.recordWeights(s, a.id, Object.fromEntries(bags.map((b) => [b.id, 20])), ctx(user));
  for (const b of bags) {
    if (b.airline_tag_no) expect(ck.scanTag(s, a.id, b.id, 'AIRLINE', { value: b.airline_tag_no, method: 'HANDHELD', symbology: 'ITF' }, ctx(user)).ok).toBe(true);
    expect(ck.scanTag(s, a.id, b.id, 'INTERNAL', { value: b.tag_no, method: 'HANDHELD', symbology: 'CODE128' }, ctx(user)).ok).toBe(true);
  }
  ck.completeCheckin(s, a.id, ctx(user));
  ck.handToTransport(s, a.id, ctx(user));
  return a;
}

beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: NOW });
  BE = s.users.find((u) => u.id === 'BE-001');
  CHK1 = s.users.find((u) => u.id === 'CHK-001'); // Aziziyah
  CHK2 = s.users.find((u) => u.id === 'CHK-002'); // Al-Awali
  TM = s.users.find((u) => u.id === 'TM-001');
  OPS = s.users.find((u) => u.id === 'OPS-001');
  prepare('SV 1821', 'sv'); // flight of traveler 2000000001 (Aziziyah, P1)
});

/** The residence id of a traveler, for naming a stop. */
const resOf = (nid) => trav(nid).residence_id;

/** Send a truck to one or more buildings, by the Nusuk ids of the travelers living there. */
function dispatchTo(nids, { driverId = 'DRV-001', truckId = 'TRK-001', user = TM } = {}) {
  return tr.dispatchCollectionTrip(s, { residenceIds: nids.map(resOf), driverId, truckId }, ctx(user));
}

describe('fleet management', () => {
  it('lists the seeded drivers and trucks', () => {
    expect(tr.listDrivers(s, TM).map((d) => d.id)).toEqual(['DRV-001', 'DRV-002', 'DRV-003']);
    expect(tr.listTrucks(s, TM).map((t) => t.id)).toEqual(['TRK-001', 'TRK-002', 'TRK-003']);
  });
  it('Transport Manager creates drivers and trucks; nobody else can', () => {
    const d = tr.createDriver(s, { name: 'New Driver', phone: '+966500000199' }, ctx(TM));
    expect(d.id).toBe('DRV-004');
    expect(d.status).toBe('Available');
    const t = tr.createTruck(s, { plate_no: 'RBL 1099' }, ctx(TM));
    expect(t.id).toBe('TRK-004');
    expect(() => tr.createDriver(s, { name: 'Nope' }, ctx(OPS))).toThrow(PermissionError);
    expect(() => tr.createTruck(s, { plate_no: 'X' }, ctx(CHK1))).toThrow(PermissionError);
  });
  it('rejects a busy driver/truck status change until rerouted off their trip', () => {
    fullCheckin('2000000001', CHK1);
    const trip = dispatchTo(['2000000001']);
    expect(trip.driver_id).toBe('DRV-001');
    expect(() => tr.setDriverStatus(s, 'DRV-001', 'Off duty', ctx(TM))).toThrow(ServiceError);
    expect(() => tr.setTruckStatus(s, 'TRK-001', 'Off duty', ctx(TM))).toThrow(ServiceError);
  });
});

describe('window board', () => {
  it('shows no pending pickups before any hand-off', () => {
    const board = tr.windowBoard(s, TM, { now: NOW });
    const row = board.find((r) => r.area.id === AZIZIYAH);
    expect(row.pendingPickups).toBe(0);
  });
  it('shows pending pickups and priority once bags are handed to Transport', () => {
    fullCheckin('2000000001', CHK1); // SV 1821 is priority 1
    const board = tr.windowBoard(s, TM, { now: NOW });
    const row = board.find((r) => r.area.id === AZIZIYAH);
    expect(row.pendingPickups).toBe(2);
    expect(row.priorityRank).toBe(1);
  });
});

describe('dispatch', () => {
  it('sends a truck to a building as soon as Backend verified it — before check-in arrives', () => {
    // No fullCheckin: the seed has already verified and tagged this traveler's bags.
    const stop = tr.pickupStops(s, TM).find((r) => r.residence.id === resOf('2000000001'));
    expect(stop.readiness).toBe('Verified');
    expect(stop.bags.checkedIn).toBe(0);
    const trip = dispatchTo(['2000000001']);
    expect(trip).toMatchObject({ type: 'Collection', status: 'Dispatched', area_from: AZIZIYAH });
    expect(trip.residence_ids).toEqual([resOf('2000000001')]);
    expect(trip.stops).toEqual([expect.objectContaining({ residence_id: resOf('2000000001'), status: 'Pending' })]);
  });
  it('refuses a building with no collection booked, and one nobody is expecting a truck at', () => {
    s.residences.push({ id: 'RES-EMPTY', building: 'Empty Block', district: 'Aziziyah', collection_area_id: AZIZIYAH });
    expect(() => dispatchTo([])).toThrow(/at least one building/i);
    expect(() => tr.dispatchCollectionTrip(s, { residenceIds: ['RES-EMPTY'], driverId: 'DRV-001', truckId: 'TRK-001' }, ctx(TM)))
      .toThrow(/no collection booked/i);
    asg('2000000001').status = 'Traveler Absent';
    expect(() => dispatchTo(['2000000001'])).toThrow(/Nobody is expecting a truck/i);
  });
  it('refuses to put two collection areas on one truck', () => {
    expect(() => dispatchTo(['2000000001', '2000000002'])).toThrow(/same collection area/i);
  });
  it('dispatches a driver + truck, marking both Busy', () => {
    fullCheckin('2000000001', CHK1);
    const trip = dispatchTo(['2000000001']);
    expect(trip).toMatchObject({ type: 'Collection', status: 'Dispatched', area_from: AZIZIYAH, expected_count: 2 });
    expect(s.drivers.find((d) => d.id === 'DRV-001').status).toBe('Busy');
    expect(s.trucks.find((t) => t.id === 'TRK-001').status).toBe('Busy');
  });
  it('refuses a driver/truck that is not available, and refuses to double-dispatch an area', () => {
    fullCheckin('2000000001', CHK1);
    fullCheckin('2000000002', CHK2); // Al-Awali, same flight
    dispatchTo(['2000000001']);
    expect(() => dispatchTo(['2000000001'], { driverId: 'DRV-002', truckId: 'TRK-002' })).toThrow(ServiceError); // already dispatched
    expect(() => dispatchTo(['2000000002'], { driverId: 'DRV-001', truckId: 'TRK-002' })).toThrow(/not available/); // DRV-001 is Busy
  });
  it('RBAC: only the Transport Manager may dispatch', () => {
    fullCheckin('2000000001', CHK1);
    expect(() => dispatchTo(['2000000001'], { user: CHK1 })).toThrow(PermissionError);
    expect(() => dispatchTo(['2000000001'], { user: OPS })).toThrow(PermissionError);
  });
});

describe('Collection trip flow (Transport Manager)', () => {
  function dispatched() {
    fullCheckin('2000000001', CHK1);
    return dispatchTo(['2000000001']);
  }

  it('the Manager sees every area’s trips, not just one', () => {
    const azTrip = dispatched();
    fullCheckin('2000000002', CHK2); // Al-Awali
    const awTrip = dispatchTo(['2000000002'], { driverId: 'DRV-002', truckId: 'TRK-002' });
    const ids = tr.listCollectionTrips(s, TM).map((t) => t.id);
    expect(ids).toContain(azTrip.id);
    expect(ids).toContain(awTrip.id);
  });

  it('blocks loading on a count mismatch and raises an exception', () => {
    const trip = dispatched();
    const r = tr.loadStop(s, trip.id, resOf('2000000001'), { presented: 1 }, ctx(TM));
    expect(r).toMatchObject({ ok: false, expected: 2, presented: 1 });
    expect(s.exceptions.some((e) => e.type === 'Count Mismatch' && e.area_id === AZIZIYAH)).toBe(true);
    expect(s.trips.find((t) => t.id === trip.id).status).toBe('Dispatched');
  });

  it('loads on a matching count: bags advance, the waiting count clears, trip is Loaded', () => {
    const trip = dispatched();
    const waiting = () => tr.windowBoard(s, TM, { now: NOW }).find((r) => r.area.id === AZIZIYAH).pendingPickups;
    // Derived, not stored — there is no area.pending_pickups field any more.
    expect(s.collectionAreas.find((a) => a.id === AZIZIYAH).pending_pickups).toBeUndefined();
    expect(waiting()).toBe(2);
    const r = tr.loadStop(s, trip.id, resOf('2000000001'), { presented: 2 }, ctx(TM));
    expect(r).toMatchObject({ ok: true, bagsLoaded: 2 });
    expect(waiting()).toBe(0);
    const loaded = s.trips.find((t) => t.id === trip.id);
    expect(loaded.status).toBe('Loaded');
    expect(loaded.bag_ids).toHaveLength(2);
    expect(loaded.stops[0]).toMatchObject({ status: 'Collected', loaded_count: 2, presented: 2 });
    for (const bagId of loaded.bag_ids) expect(s.bags.find((b) => b.id === bagId).status).toBe('Loaded to Collection Truck');
  });

  it('depart then arrive: bag flow completes and the driver/truck free up', () => {
    const trip = dispatched();
    tr.loadStop(s, trip.id, resOf('2000000001'), { presented: 2 }, ctx(TM));
    expect(() => tr.arriveAtWarehouse(s, trip.id, ctx(TM))).toThrow(ServiceError); // not departed yet
    const departed = tr.departTrip(s, trip.id, ctx(TM));
    expect(departed.status).toBe('En Route');
    expect(s.notifications.some((n) => n.roles.includes('warehouse_manager'))).toBe(true);
    const arrived = tr.arriveAtWarehouse(s, trip.id, ctx(TM));
    expect(arrived.status).toBe('Arrived');
    expect(s.drivers.find((d) => d.id === 'DRV-001').status).toBe('Available');
    expect(s.trucks.find((t) => t.id === 'TRK-001').status).toBe('Available');
  });

  it('RBAC: Check-in Staff cannot operate a transport trip', () => {
    const trip = dispatched();
    expect(() => tr.loadStop(s, trip.id, resOf('2000000001'), { presented: 2 }, ctx(CHK1))).toThrow(PermissionError);
  });
});

describe('pickup stops (the read model)', () => {
  it('groups every traveler in one building into a single stop', () => {
    // Put a second traveler in the first one's building — the Residence model already allows it.
    const other = trav('2000000007'); // Aziziyah, PK 760
    const shared = resOf('2000000001');
    asg('2000000007').residence_id = shared;
    other.residence_id = shared;

    const stops = tr.pickupStops(s, TM, { now: NOW });
    const stop = stops.find((r) => r.residence.id === shared);
    expect(stop.travelers.map((x) => x.traveler.nusuk_id).sort()).toEqual(['2000000001', '2000000007']);
    expect(stops.filter((r) => r.residence.id === shared)).toHaveLength(1); // one stop, one truck
    expect(stop.bags.total).toBe(
      s.bags.filter((b) => [trav('2000000001').id, other.id].includes(b.traveler_id)).length,
    );
    // The earliest cut-off wins, so the stop is prioritised by the flight that leaves first.
    expect(stop.flight.code).toBe('SV 1821');
  });

  it('walks the readiness ladder as check-in works the door', () => {
    const at = () => tr.pickupStops(s, TM, { now: NOW }).find((r) => r.residence.id === resOf('2000000001')).readiness;
    const a = asg('2000000001');
    expect(at()).toBe('Verified');          // Backend verified + tagged, nobody on site
    a.status = 'En Route'; expect(at()).toBe('Checking in');
    a.status = 'Arrived'; expect(at()).toBe('Checking in');
    a.status = 'Collected'; expect(at()).toBe('Checking in'); // tagged, not handed over yet
    a.status = 'Handed to Transport'; expect(at()).toBe('Ready');
    a.status = 'Traveler Absent'; expect(at()).toBe('Blocked');
  });

  it('a blocked or already-collected stop is never offered for dispatch', () => {
    asg('2000000001').status = 'Traveler Absent';
    const offered = tr.dispatchableStops(s, TM, { areaId: AZIZIYAH }).map((r) => r.residence.id);
    expect(offered).not.toContain(resOf('2000000001'));
    // …and a stop already on a truck drops out too
    asg('2000000001').status = 'Assigned';
    dispatchTo(['2000000001']);
    expect(tr.dispatchableStops(s, TM, { areaId: AZIZIYAH }).map((r) => r.residence.id)).not.toContain(resOf('2000000001'));
  });

  it('two trucks can work two buildings in the same area at once', () => {
    fullCheckin('2000000001', CHK1);
    const first = dispatchTo(['2000000001']);
    // 2000000007 lives in Aziziyah too — the old "one active trip per area" rule would refuse this.
    const second = dispatchTo(['2000000007'], { driverId: 'DRV-002', truckId: 'TRK-002' });
    expect(second.id).not.toBe(first.id);
    expect(second.area_from).toBe(AZIZIYAH);
    expect(tr.listCollectionTrips(s, TM).map((t) => t.id)).toEqual(expect.arrayContaining([first.id, second.id]));
  });
});

describe('loading a run stop by stop', () => {
  it('an early arrival is NOT_READY, not a count mismatch', () => {
    const trip = dispatchTo(['2000000001']); // dispatched at Verified, check-in has not been
    const r = tr.loadStop(s, trip.id, resOf('2000000001'), { presented: 0 }, ctx(TM));
    expect(r).toMatchObject({ ok: false, code: 'NOT_READY', readiness: 'Verified' });
    expect(s.exceptions.filter((e) => e.type === 'Count Mismatch')).toHaveLength(0); // nothing is missing
    expect(s.trips.find((t) => t.id === trip.id).status).toBe('Dispatched');
  });

  it('loads one building and leaves the other Pending, then departs with what it has', () => {
    fullCheckin('2000000001', CHK1);
    const trip = dispatchTo(['2000000001', '2000000007'], { driverId: 'DRV-001', truckId: 'TRK-001' });
    expect(trip.stops).toHaveLength(2);

    const loaded = tr.loadStop(s, trip.id, resOf('2000000001'), { presented: 2 }, ctx(TM));
    expect(loaded.ok).toBe(true);
    const mid = s.trips.find((t) => t.id === trip.id);
    expect(mid.stops.find((x) => x.residence_id === resOf('2000000001')).status).toBe('Collected');
    expect(mid.stops.find((x) => x.residence_id === resOf('2000000007')).status).toBe('Pending');

    tr.departTrip(s, trip.id, ctx(TM));
    const out = s.trips.find((t) => t.id === trip.id);
    expect(out.status).toBe('En Route');
    expect(out.stops.find((x) => x.residence_id === resOf('2000000007'))).toMatchObject({ status: 'Skipped' });
    expect(s.exceptions.some((e) => e.type === 'Pickup Skipped')).toBe(true); // Ops is told
    expect(out.bag_ids).toHaveLength(2); // only what was actually collected
  });

  it('a mismatch blocks only its own stop', () => {
    prepare('PK 760', 'pk'); // 2000000007 is Aziziyah too, but on the later flight
    fullCheckin('2000000001', CHK1);
    fullCheckin('2000000007', CHK1);
    const trip = dispatchTo(['2000000001', '2000000007']);
    const bad = tr.loadStop(s, trip.id, resOf('2000000001'), { presented: 1 }, ctx(TM));
    expect(bad).toMatchObject({ ok: false, code: 'COUNT_MISMATCH', expected: 2, presented: 1 });
    expect(s.exceptions.some((e) => e.type === 'Count Mismatch' && e.area_id === AZIZIYAH)).toBe(true);
    // the other building is untouched and still loadable
    const good = tr.loadStop(s, trip.id, resOf('2000000007'), { presented: 2 }, ctx(TM));
    expect(good.ok).toBe(true);
    expect(s.trips.find((t) => t.id === trip.id).status).toBe('Loaded');
  });

  it('skipStop needs a reason and tells Ops', () => {
    const trip = dispatchTo(['2000000001']);
    expect(() => tr.skipStop(s, trip.id, resOf('2000000001'), '  ', ctx(TM))).toThrow(/why/i);
    tr.skipStop(s, trip.id, resOf('2000000001'), 'Street closed for roadworks.', ctx(TM));
    const stop = s.trips.find((t) => t.id === trip.id).stops[0];
    expect(stop).toMatchObject({ status: 'Skipped', note: 'Street closed for roadworks.' });
    expect(s.exceptions.some((e) => e.type === 'Pickup Skipped' && /roadworks/.test(e.notes))).toBe(true);
  });

  it('refuses to depart with nothing on board', () => {
    const trip = dispatchTo(['2000000001']);
    expect(() => tr.departTrip(s, trip.id, ctx(TM))).toThrow(/at least one building/i);
  });
});

describe('reroute', () => {
  it('swaps the truck mid-trip, freeing the old one and logging the change', () => {
    fullCheckin('2000000001', CHK1);
    const trip = dispatchTo(['2000000001']);
    const { trip: rerouted, log } = tr.rerouteTrip(s, trip.id, { reason: 'Breakdown', newTruckId: 'TRK-002' }, ctx(TM));
    expect(rerouted.truck_id).toBe('TRK-002');
    expect(s.trucks.find((t) => t.id === 'TRK-001').status).toBe('Off duty');
    expect(s.trucks.find((t) => t.id === 'TRK-002').status).toBe('Busy');
    expect(log).toMatchObject({ trip_id: trip.id, from_truck_id: 'TRK-001', to_truck_id: 'TRK-002' });
    expect(s.rerouteLogs).toHaveLength(1);
  });
  it('requires a reason, a real change, and an available replacement', () => {
    fullCheckin('2000000001', CHK1);
    const trip = dispatchTo(['2000000001']);
    expect(() => tr.rerouteTrip(s, trip.id, { newTruckId: 'TRK-002' }, ctx(TM))).toThrow(/reason/i);
    expect(() => tr.rerouteTrip(s, trip.id, { reason: 'x', newTruckId: 'TRK-001' }, ctx(TM))).toThrow(ServiceError); // no change
    s.trucks.find((t) => t.id === 'TRK-003').status = 'Off duty';
    expect(() => tr.rerouteTrip(s, trip.id, { reason: 'x', newTruckId: 'TRK-003' }, ctx(TM))).toThrow(/not available/);
  });
  it('cannot reroute a trip that has already arrived', () => {
    fullCheckin('2000000001', CHK1);
    const trip = dispatchTo(['2000000001']);
    tr.loadStop(s, trip.id, resOf('2000000001'), { presented: 2 }, ctx(TM));
    tr.departTrip(s, trip.id, ctx(TM));
    tr.arriveAtWarehouse(s, trip.id, ctx(TM));
    expect(() => tr.rerouteTrip(s, trip.id, { reason: 'late', newTruckId: 'TRK-002' }, ctx(TM))).toThrow(ServiceError);
  });
  it('RBAC: only the Transport Manager may reroute', () => {
    fullCheckin('2000000001', CHK1);
    const trip = dispatchTo(['2000000001']);
    expect(() => tr.rerouteTrip(s, trip.id, { reason: 'x', newTruckId: 'TRK-002' }, ctx(OPS))).toThrow(PermissionError);
  });
});

describe('reports', () => {
  it('summarizes dispatched/arrived trips and bags moved', () => {
    fullCheckin('2000000001', CHK1);
    const trip = dispatchTo(['2000000001']);
    tr.loadStop(s, trip.id, resOf('2000000001'), { presented: 2 }, ctx(TM));
    tr.departTrip(s, trip.id, ctx(TM));
    tr.arriveAtWarehouse(s, trip.id, ctx(TM));
    const r = tr.reportSummary(s, {});
    expect(r).toMatchObject({ tripsDispatched: 1, tripsArrived: 1, tripsActive: 0, bagsMoved: 2 });
    expect(r.avgMinutes).not.toBeNull();
  });
});

describe('Operations Manager visibility', () => {
  it('OPS can read the window board (scope: all)', () => {
    expect(() => tr.windowBoard(s, OPS, { now: NOW })).not.toThrow();
  });
});
