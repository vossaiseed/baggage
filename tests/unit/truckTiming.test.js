/** Trucks on time: the two worked examples of docs/truck-timing-plan.md, and what moves the times. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import { PermissionError } from '../../shared/rbac.js';
import { sendWindow } from '../../shared/time/truckTiming.js';
import { updateArea } from '../../shared/services/areaService.js';
import { assignResidences } from '../../shared/services/checkinAssignService.js';
import { createStaff } from '../../shared/services/staffService.js';
import * as av from '../../shared/services/addressVisitService.js';
import * as be from '../../shared/services/backendService.js';
import * as ck from '../../shared/services/checkinService.js';
import * as tr from '../../shared/services/transportService.js';
import * as tt from '../../shared/services/truckTimingService.js';
import { shownTripStatus } from '../../shared/tripStatus.js';
import * as wh from '../../shared/services/warehouseService.js';

const DAY = '2026-06-01T';
const at = (hhmm) => new Date(`${DAY}${hhmm}:00Z`).getTime();
const hm = (t) => (t == null ? t : new Date(t).toISOString().slice(11, 16));
const WH = 'WH-MAKKAH';
let s; let BE; let CHK; let TM; let WM; let OPS;
const ctx = (user, time) => ({ user, now: at(time) });

/** Guests in one building each named by `building`, verified; returns their visits. Only they are in the state. */
function guests(people) {
  const rows = people.map((p, i) => ({ id: 2990000000 + s.travelers.length + i, name: `Guest ${s.travelers.length + i}`, building: 'Time Hotel', flight: 'SV 1821', ...p }));
  const csv = (head, f) => [head, ...rows.map(f)].join('\n');
  const c = ctx(BE, '08:00');
  be.importNusukFile(s, csv('nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark', (r) => [r.id, r.name, `Q${r.id}`, r.flight, r.building, '1', '', 'Aziziyah', '', ''].join()), c);
  be.importAirlineFile(s, csv('booking_ref,passport,name,flight,boarding_pass_no', (r) => [`Z${r.id}`, `Q${r.id}`, r.name, r.flight, `BP${r.id}`].join()), c);
  be.importHajjMissionFile(s, csv('passport,name,group_no', (r) => [`Q${r.id}`, r.name, 'G1'].join()), c);
  return rows.map((r) => {
    const t = s.travelers.find((x) => x.passport === `Q${r.id}`);
    be.matchAndVerify(s, t.id, c);
    return s.collectionAssignments.find((a) => a.traveler_id === t.id);
  });
}
const hotel = (n, over = {}) => guests(Array.from({ length: n }, () => ({ ...over })));
const ids = (as) => as.map((a) => a.id);
const arrive = (as, time) => av.arriveAtAddress(s, ids(as), {}, ctx(CHK, time));
function checkIn(a, time) {
  const c = ctx(CHK, time);
  const bags = ck.activeBags(s, a);
  ck.confirmIdentity(s, a.id, { nusukId: s.travelers.find((x) => x.id === a.traveler_id).nusuk_id, last4: s.travelers.find((x) => x.id === a.traveler_id).passport.slice(-4), photoOk: true }, c); if (ck.boardingPassOf(s.travelers.find((x) => x.id === a.traveler_id))) ck.handBoardingPass(s, a.id, { value: ck.boardingPassOf(s.travelers.find((x) => x.id === a.traveler_id)), method: 'MANUAL' }, c);
  ck.checkBagCount(s, a.id, { presented: bags.length }, c);
  ck.recordWeights(s, a.id, Object.fromEntries(bags.map((b) => [b.id, 15])), c);
  for (const b of bags) ck.scanTag(s, a.id, b.id, { value: b.airline_tag_no, method: 'HANDHELD' }, c);
  ck.completeCheckin(s, a.id, c);
}
const send = (as, time) => tr.dispatchCollectionTrip(s, { residenceIds: as.map((a) => a.residence_id), driverId: 'DRV-001', truckId: 'TRK-001' }, ctx(TM, time));
const airport = (time, n = 2) => tr.dispatchAirportTrip(s, { warehouseId: WH, driverId: `DRV-00${n}`, truckId: `TRK-00${n}` }, ctx(TM, time));
const plan = (a, time) => {
  const p = tt.sendPlan(s, at(time)).get(tt.buildingKey(s.residences.find((r) => r.id === a.residence_id)));
  return p && { ready: hm(p.readyAt), from: hm(p.from), to: hm(p.to), label: p.label, basis: p.basis };
};
const configure = (o) => { globalThis.window = /** @type {any} */ ({ CHECKIN_CONFIG: { simulatedAirlineTags: true, ...o } }); }; // the simulated airline still tags

beforeEach(() => {
  configure({ minutesPerVisit: 10 });
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: at('08:00') });
  s.collectionAssignments.forEach((a) => { a.status = 'Cancelled'; });          // the seed's own visits
  s.bags.forEach((b) => { b.legacy = true; });
  s.flights.find((f) => f.code === 'SV 1821').cut_off_at = new Date(at('19:00')).toISOString(); // collection 07:00–15:00
  [BE, CHK, TM, WM, OPS] = ['BE-001', 'CHK-001', 'TM-001', 'WM-001', 'OPS-001'].map((id) => s.users.find((u) => u.id === id));
});
afterEach(() => { delete globalThis.window; });

describe('the send window', () => {
  it('goes later → get ready → send now → late, and an estimate never says send now', () => {
    const label = (time, estimate) => sendWindow({ readyAt: at('11:40'), drive: 25, now: at(time), estimate }).label;
    expect(['10:44', '10:45', '10:59', '11:00', '11:05', '11:15', '11:16'].map((t) => label(t, false))).toEqual(['later', 'get_ready', 'get_ready', 'send_now', 'send_now', 'send_now', 'late']);
    expect(label('11:30', true)).toBe('get_ready');
    expect(sendWindow({ readyAt: at('11:40'), drive: 25, now: at('11:30') }).waitMinutes).toBe(15);
  });
});

describe('the collection truck', () => {
  it('10 travelers from 10:00, 25 min drive: ready 11:40, send 11:00–11:05', () => {
    const as = hotel(10);
    arrive(as, '10:00');
    expect(plan(as[0], '10:00')).toEqual({ ready: '11:40', from: '11:00', to: '11:05', label: 'later', basis: 'firm' });
    ['10:10', '10:20', '10:30', '10:40', '10:50', '11:00'].forEach((x, i) => checkIn(as[i], x));
    expect(plan(as[0], '11:00')).toMatchObject({ ready: '11:40', label: 'send_now' });
  });

  it('slower check-in moves it later; an absent traveler moves it earlier; a late addition moves it later', () => {
    const as = hotel(10);
    arrive(as, '10:00');
    ['10:10', '10:20', '10:30', '10:50'].forEach((t, i) => checkIn(as[i], t));
    expect(plan(as[0], '10:50')).toMatchObject({ ready: '11:50', from: '11:10', to: '11:15' });
    ck.markAbsent(s, as[9].id, ctx(CHK, '10:50'));
    expect(plan(as[0], '10:50').ready).toBe('11:40');
    hotel(2);
    expect(plan(as[0], '10:50').ready).toBe('12:00');
  });

  it('a traveler who takes longer than usual is taken as finishing now, never in the past', () => {
    const as = hotel(3);
    arrive(as, '10:00');
    expect(plan(as[0], '10:45').ready).toBe('11:05');
  });

  it('on the way: counts from the collector’s arrival time', () => {
    const as = hotel(2);
    ck.startRoute(s, as[0].id, { etaMinutes: 20 }, ctx(CHK, '10:00'));
    expect(plan(as[0], '10:00')).toMatchObject({ ready: '10:40', basis: 'firm', label: 'send_now' });
  });

  it('not started: an estimate behind the collector’s present work, never "send now"', () => {
    const first = hotel(3);
    const second = hotel(1, { building: 'Other House' });
    arrive(first, '10:00');
    expect(plan(second[0], '10:06')).toMatchObject({ ready: '11:00', basis: 'estimate', label: 'get_ready' }); // 10:30 + 20 + 10
  });

  it('bags already handed over are waiting now', () => {
    const as = hotel(1);
    arrive(as, '10:00');
    checkIn(as[0], '10:10');
    expect(plan(as[0], '10:12')).toMatchObject({ ready: '10:12', basis: 'firm' });
    ck.handToTransport(s, as[0].id, ctx(CHK, '10:15'));
    expect(plan(as[0], '10:20')).toMatchObject({ ready: '10:15', basis: 'waiting', label: 'late' });
  });

  it('nobody to visit the area gives no time; a later flight waits for its own window', () => {
    const as = hotel(1);
    const later = s.flights.find((f) => f.code === 'PK 760');
    later.cut_off_at = new Date(at('23:00')).toISOString(); // opens 11:00
    const pk = hotel(1, { flight: 'PK 760', building: 'Later House' });
    expect(plan(pk[0], '08:00')).toMatchObject({ ready: '11:30', basis: 'estimate', label: 'later' });
    s.users.filter((u) => u.role === 'checkin').forEach((u) => { u.status = 'Disabled'; });
    expect(plan(as[0], '10:00')).toMatchObject({ ready: null, basis: 'none' });
  });

  describe('visits Ops gave to one person', () => {
    const second = () => createStaff(s, { role: 'checkin', name: 'Yusuf', area_id: 'AREA-AZIZIYAH' }, ctx(OPS, '08:00'));
    const give = (as, user) => assignResidences(s, { ids: ids(as), staffId: user.id }, ctx(OPS, '08:00'));

    it('wait for that person, also when a colleague is free', () => {
      const yusuf = second();
      const busy = hotel(3);
      const next = hotel(1, { building: 'Other House' });
      arrive(busy, '10:00'); // the first collector, until 10:30
      expect(plan(next[0], '10:00').ready).toBe('10:30'); // Yusuf is free: 20 min to get there + 10
      give(next, CHK);
      expect(plan(next[0], '10:00')).toMatchObject({ ready: '11:00', basis: 'estimate' });
      give(next, yusuf);
      expect(plan(next[0], '10:00').ready).toBe('10:30');
    });

    it('a building shared by two is ready when the last one is done', () => {
      const yusuf = second();
      const as = hotel(6);
      give(as.slice(0, 4), CHK);
      give(as.slice(4), yusuf);
      expect(plan(as[0], '10:00').ready).toBe('11:00'); // 20 + 4 × 10, not 20 + 6 × 10
    });

    it('a colleague’s visits at the same door are not counted as done by whoever is there', () => {
      const yusuf = second();
      const as = hotel(4);
      give(as.slice(0, 2), CHK);
      give(as.slice(2), yusuf);
      arrive(as.slice(0, 2), '10:00');
      expect(plan(as[0], '10:00')).toMatchObject({ ready: '10:40', basis: 'estimate' }); // his own two would be 10:20
      av.arriveAtAddress(s, ids(as.slice(2)), {}, ctx(yusuf, '10:05'));
      expect(plan(as[0], '10:05')).toMatchObject({ ready: '10:25', basis: 'firm' });
      checkIn(as[0], '10:10'); checkIn(as[1], '10:20');
      expect(plan(as[0], '10:20').ready).toBe('10:30'); // the one who is done does not take the other's work
    });

    it('giving everything to the only collector changes no time', () => {
      const first = hotel(3);
      const other = hotel(2, { building: 'Other House' });
      const all = () => [first, other].map((x) => plan(x[0], '10:00'));
      const before = all();
      give([...first, ...other], CHK);
      expect(all()).toEqual(before);
    });

    it('a person who is disabled no longer holds the building back', () => {
      const yusuf = second();
      const as = hotel(1);
      give(as, yusuf);
      s.users.find((u) => u.id === yusuf.id).status = 'Disabled';
      expect(plan(as[0], '10:00')).toMatchObject({ ready: '10:30', basis: 'estimate' });
    });
  });

  it('warns when the building is ready only after collection closes', () => {
    const as = hotel(10);
    arrive(as, '13:30');
    const row = [...tt.collectionPlan(s, at('13:30')).values()][0];
    expect([hm(row.readyAt), hm(row.closesAt), row.afterClose]).toEqual(['15:10', '15:00', true]);
  });

  it('each area has its own drive time, set by Ops, whole minutes only', () => {
    const as = hotel(10);
    arrive(as, '10:00');
    updateArea(s, 'AREA-AZIZIYAH', { truck_drive_min: '40' }, ctx(OPS, '10:00'));
    expect(plan(as[0], '10:00')).toMatchObject({ from: '10:45', to: '10:50' });
    expect(() => updateArea(s, 'AREA-AZIZIYAH', { truck_drive_min: '4.5' }, ctx(OPS, '10:00'))).toThrow(/whole minutes/);
    updateArea(s, 'AREA-AZIZIYAH', { truck_drive_min: '' }, ctx(OPS, '10:00'));
    expect(plan(as[0], '10:00').from).toBe('11:00');
  });
});

describe('the truck on its way', () => {
  it('tells the collector, shows when it is due, and the collector confirms the arrival once by scanning the truck', () => {
    const as = hotel(10);
    arrive(as, '10:00');
    const trip = send(as, '11:00');
    expect(s.notifications.at(-1)).toMatchObject({ user_id: 'CHK-001', title: 'Truck TRK-001 is on its way' });
    expect(s.notifications.at(-1).body).toMatch(/14:25/); // 11:25 UTC in Riyadh
    const see = (time) => { const x = tt.truckFor(s, as[4].residence_id, at(time)); return x && [x.arrived, hm(x.eta)]; };
    expect(see('11:05')).toEqual([false, '11:25']);
    expect(see('11:31')).toEqual([false, '11:31']); // overdue and not confirmed: never in the past
    const qr = (value) => ({ value, method: 'HANDHELD' });
    const scans = () => s.scanEvents.filter((e) => e.step === 'COLLECTION_TRUCK_QR');
    // the collector at the building confirms it — not the Transport Manager, not the warehouse
    expect(() => tr.confirmTruckArrival(s, as[0].residence_id, qr('TRK-001'), ctx(TM, '11:28'))).toThrow(PermissionError);
    expect(() => tr.confirmTruckArrival(s, as[0].residence_id, qr('TRK-001'), ctx(WM, '11:28'))).toThrow(PermissionError);
    const elsewhere = { ...CHK, id: 'CHK-777', all_areas: false, area_id: 'AREA-SHISHA' }; // a Check-in account of another area
    expect(() => tr.confirmTruckArrival(s, as[0].residence_id, qr('TRK-001'), ctx(elsewhere, '11:28'))).toThrow(/no collection at/);
    expect(tr.confirmTruckArrival(s, as[0].residence_id, qr('TRK-002'), ctx(CHK, '11:27'))).toMatchObject({ ok: false, result: 'UNKNOWN', message: expect.stringMatching(/Scan TRK-001/) });
    expect(see('11:27')).toEqual([false, '11:27']); // a wrong truck confirms nothing
    const plate = s.trucks.find((t) => t.id === 'TRK-001').plate_no;
    expect(tr.confirmTruckArrival(s, as[3].residence_id, qr(String(plate).toLowerCase()), ctx(CHK, '11:28'))).toMatchObject({ ok: true }); // any flat of the building, by plate
    expect(see('11:35')).toEqual([true, '11:28']);
    expect(trip.stops[0]).toMatchObject({ arrived_marked: true, arrived_by: 'CHK-001' });
    expect(s.notifications.at(-1)).toMatchObject({ roles: ['transport_manager'], title: expect.stringMatching(/^Truck TRK-001 is at /), link: `#/trips/${trip.id}` });
    expect(tr.confirmTruckArrival(s, as[0].residence_id, qr('TRK-001'), ctx(CHK, '11:29'))).toMatchObject({ ok: false, result: 'DUPLICATE' });
    expect(scans().map((e) => [e.result, e.method, e.user_id])).toEqual([['UNKNOWN', 'HANDHELD', 'CHK-001'], ['OK', 'HANDHELD', 'CHK-001'], ['DUPLICATE', 'HANDHELD', 'CHK-001']]);
    expect(tr.trucksToConfirm(s, CHK, as[0].residence_id)).toEqual([{ truckId: 'TRK-001', tripId: trip.id, confirmed: true, at: trip.stops[0].arrived_at }]);
  });

  it('reads "Arrived at building" from the scan until it is loaded; the stored status is untouched', () => {
    const as = hotel(1);
    const scan = (truck, time) => tr.confirmTruckArrival(s, as[0].residence_id, { value: truck, method: 'HANDHELD' }, ctx(CHK, time));
    arrive(as, '10:00');
    const trip = send(as, '10:00');
    expect(shownTripStatus(trip)).toBe('Dispatched');
    scan('TRK-002', '10:25'); // not the truck sent here
    expect(shownTripStatus(trip)).toBe('Dispatched');
    scan('TRK-001', '10:26');
    expect([shownTripStatus(trip), trip.status]).toEqual(['Arrived at building', 'Dispatched']);
    expect(() => wh.startReceiving(s, trip.id, { value: 'TRK-001', method: 'CAMERA' }, ctx(WM, '10:27'))).toThrow(/not arrived at the warehouse/);

    // another driver is still the same truck at the door; another truck has to arrive and be scanned itself
    tr.rerouteTrip(s, trip.id, { reason: 'Driver ill', newDriverId: 'DRV-003' }, ctx(TM, '10:28'));
    expect(shownTripStatus(trip)).toBe('Arrived at building');
    tr.rerouteTrip(s, trip.id, { reason: 'Flat tyre', newTruckId: 'TRK-002' }, ctx(TM, '10:29'));
    expect(shownTripStatus(trip)).toBe('Dispatched');
    expect(scan('TRK-002', '10:50')).toMatchObject({ ok: true });
    expect(shownTripStatus(trip)).toBe('Arrived at building');

    checkIn(as[0], '10:51');
    ck.handToTransport(s, as[0].id, ctx(CHK, '10:52'));
    const n = as[0].handed_bag_ids.length;
    expect(tr.loadStop(s, trip.id, as[0].residence_id, { presented: n }, ctx(TM, '10:55')).ok).toBe(true);
    expect(shownTripStatus(trip)).toBe('Loaded');
    tr.departTrip(s, trip.id, ctx(TM, '10:56'));
    expect(shownTripStatus(trip)).toBe('En Route');
    tr.arriveAtWarehouse(s, trip.id, ctx(TM, '11:20'));
    expect(shownTripStatus(trip)).toBe('Arrived');
  });

  it('two buildings on one truck: the second is due after the first is ready, loaded and driven from', () => {
    const a = hotel(3);
    const b = hotel(1, { building: 'Other House' });
    arrive(a, '10:00'); // ready 10:30
    const trip = send([a[0], b[0]], '10:00');
    const t = tt.tripTimes(s, trip, at('10:05'));
    expect(t.stops.map((x) => hm(x.eta))).toEqual(['10:25', '10:48']); // 10:30 + 8 loading 6 bags + 10
    expect(t.estimate).toBe(true);
  });
});

describe('the airport truck', () => {
  /** The hotel of the worked example, loaded at 11:55 with 20 bags. */
  function loaded() {
    const as = hotel(10);
    arrive(as, '10:00');
    as.forEach((a, i) => checkIn(a, `${10 + Math.floor(((i + 1) * 10) / 60)}:${String(((i + 1) * 10) % 60).padStart(2, '0')}`));
    av.handOverAtAddress(s, ids(as), ctx(CHK, '11:40'));
    const trip = send(as, '11:00');
    return { as, trip };
  }
  const p = (time) => { const x = tt.airportPlan(s, WH, at(time)); return x && { screening: hm(x.screeningAt), from: hm(x.from), to: hm(x.to), label: x.label, leaves: hm(x.leavesAt), leaveBy: hm(x.leaveBy) }; };

  it('20 min from its base: screening 12:30, send 11:55–12:00, while the bags are still on the road', () => {
    configure({ minutesPerVisit: 10, truckTiming: { baseToWarehouseMinutes: 20 } });
    const { trip, as } = loaded();
    expect(p('11:40')).toEqual({ screening: '12:30', from: '11:55', to: '12:00', label: 'get_ready', leaves: '13:05', leaveBy: '17:00' });
    tr.loadStop(s, trip.id, as[0].residence_id, { presented: 20 }, ctx(TM, '11:55'));
    tr.departTrip(s, trip.id, ctx(TM, '11:55'));
    expect(p('11:55')).toMatchObject({ screening: '12:30', label: 'send_now' });
    expect(airport('11:55')).toMatchObject({ status: 'Dispatched', expected_count: 20 });
    expect(tt.airportPlan(s, WH, at('11:56')).truck.truck_id).toBe('TRK-002');
  });

  it('the real start of screening replaces the estimate; a full truck cannot be sent out; the next can go once the first has left', () => {
    const { trip, as } = loaded();
    tr.loadStop(s, trip.id, as[0].residence_id, { presented: 20 }, ctx(TM, '11:55'));
    tr.departTrip(s, trip.id, ctx(TM, '11:55'));
    tr.arriveAtWarehouse(s, trip.id, ctx(TM, '12:20'));
    expect(p('12:20').screening).toBe('12:30');
    expect(tr.freeTrucks(s).map((t) => t.id)).toEqual(['TRK-002', 'TRK-003']);
    expect(() => airport('12:20', 1)).toThrow(/still full/);
    const first = airport('12:20');
    wh.startReceiving(s, trip.id, { value: 'TRK-001', method: 'CAMERA' }, ctx(WM, '12:21'));
    wh.completeReceiving(s, trip.id, ctx(WM, '12:32'));
    expect(tr.freeTrucks(s).map((t) => t.id)).toEqual(['TRK-001', 'TRK-003']);
    expect(p('12:33').screening).toBe('12:32');
    expect(() => wh.startScreening(s, ctx(TM, '12:35'))).toThrow(PermissionError);
    expect(wh.startScreening(s, ctx(WM, '12:35'))).toEqual({ started: 20 });
    expect(() => wh.startScreening(s, ctx(WM, '12:36'))).toThrow(/no received bags/);
    expect(p('12:40').screening).toBe('12:35');
    expect(s.bags.filter((b) => b.status === 'Received at Warehouse')).toHaveLength(20); // no status moved

    expect(() => airport('12:40', 3)).toThrow(/already open/);
    first.status = 'En Route';
    expect(airport('12:40', 3).id).not.toBe(first.id);
  });

  it('says when one truck cannot hold the load, when it leaves too late, and nothing when nothing is coming', () => {
    expect(tt.airportPlan(s, WH, at('10:00'))).toBeNull();
    const { trip, as } = loaded();
    tr.loadStop(s, trip.id, as[0].residence_id, { presented: 20 }, ctx(TM, '11:40'));
    s.trucks.forEach((t) => { t.capacity_bags = 15; });
    s.flights.find((f) => f.code === 'SV 1821').cut_off_at = new Date(at('14:30')).toISOString();
    expect(tt.airportPlan(s, WH, at('11:40'))).toMatchObject({ overCapacity: 15, tooLate: true });
  });
});
