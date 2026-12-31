/** The Transport voucher of an airport truck, Phases 1 to 3 (docs/transport-voucher-plan.md): every row of both tables in §4, then the airport, then the records. */
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import { makeBag } from '../../shared/models.js';
import { PermissionError } from '../../shared/rbac.js';
import { validateState } from '../../shared/seed/validate.js';
import { mergeStates } from '../../shared/sync/merge.js';
import { cancelFlight } from '../../shared/services/flightService.js';
import { paperNotes, roadChanges, voucherNo, voucherProblem, voucherStatus } from '../../shared/transportVoucher.js';
import { voucherHtml } from '../../shared/ui/transportVoucherPrint.js';
import * as tv from '../../shared/services/transportVoucherService.js';
import * as rec from '../../shared/services/transportVoucherRecords.js';
import { opsReport, toCsv } from '../../shared/services/reportService.js';
import * as wh from '../../shared/services/warehouseService.js';
import * as tr from '../../shared/services/transportService.js';
import * as ap from '../../shared/services/airportService.js';
import * as sc from '../../shared/services/securityCheckService.js';

const NOW = new Date('2026-06-01T06:00:00Z').getTime();
const WH = 'WH-MAKKAH';
const FORM = { sealNo: 'SEAL-4471', idChecked: true };

let s; let WM; let TM; let t; let ids; let who; let trip;
const c = (user = WM) => ({ user, now: (t += 1000) });
const bag = (id) => s.bags.find((b) => b.id === id);
const run = () => s.trips.find((x) => x.id === trip.id);
const issue = (input = {}) => tv.issueVoucher(s, trip.id, { ...FORM, ...input }, c());
const depart = () => tr.departForAirport(s, trip.id, c(TM));
const toRole = (role) => s.notifications.filter((n) => n.roles.includes(role));
const code = (fn) => { try { fn(); } catch (e) { return e.code; } return null; };
const reroute = (change) => tr.rerouteTrip(s, trip.id, { reason: 'Driver is ill', ...change }, c(TM));

beforeEach(() => {
  t = NOW;
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: NOW });
  [WM, TM] = ['WM-001', 'TM-001'].map((id) => s.users.find((u) => u.id === id));
  who = s.travelers.find((x) => x.nusuk_id === '2000000001');
  const other = s.flights.find((f) => f.id !== who.flight_id && f.status !== 'Cancelled');
  s.exceptions = [];
  ids = ['BAG-900001', 'BAG-900002', 'BAG-900003'];
  ids.forEach((id, i) => s.bags.push(makeBag({
    id, traveler_id: who.id, flight_id: i === 2 ? other.id : who.flight_id, warehouse_id: WH, status: 'Received at Warehouse',
    airline_tag_no: `065900000${i}`, weight_kg: i === 1 ? null : 20.5,
  })));
  trip = tr.dispatchAirportTrip(s, { warehouseId: WH, driverId: 'DRV-002', truckId: 'TRK-002' }, c(TM));
});

const load = (...bagIds) => {
  if (!run().loading?.truck_scan_at) wh.scanAirportTruck(s, trip.id, { value: run().truck_id, method: 'HANDHELD' }, c());
  wh.screenBags(s, bagIds, c());
  wh.loadBagsOntoTruck(s, trip.id, { bagIds, counted: bagIds.length }, c());
};

describe('issuing', () => {
  it('closes the load, is numbered after the run, and tells Transport and the airport', () => {
    load(...ids);
    issue();
    expect(run()).toMatchObject({ status: 'Loaded', seal_no: 'SEAL-4471' });
    expect(voucherNo(run())).toBe(`TRV-${trip.id.replace('TRIP-', '')}`);
    expect(toRole('transport_manager').some((n) => n.body.includes(voucherNo(run())))).toBe(true);
    expect(toRole('airport_coordinator').some((n) => n.body.includes(voucherNo(run())))).toBe(true);
    expect(toRole('airport_coordinator').some((n) => n.body.includes('SEAL-4471'))).toBe(false);
    expect(validateState(s)).toEqual([]);
  });

  it('prints the same bags as are saved and on the truck, with no traveler name', () => {
    load(...ids);
    const v = issue().transport_voucher;
    expect(v.flights.flatMap((f) => f.bags.map((b) => b.id)).sort()).toEqual([...run().bag_ids].sort());
    expect(v).toMatchObject({ bag_count: 3, weight_kg: 41, not_weighed: 1, issued_by: 'WM-001', truck: { id: 'TRK-002' }, driver: { id: 'DRV-002' } });
    const html = voucherHtml(run());
    ids.forEach((id) => expect(html).toContain(bag(id).airline_tag_no));
    expect(html).toContain('1 bag(s) not weighed');
    expect(html + JSON.stringify(v)).not.toContain(who.name);
  });

  it('fills the owner\'s form: truck size, departure, destination and who sent the truck; the airport\'s part follows later', () => {
    const f = s.flights.find((x) => x.id === who.flight_id);
    Object.assign(f, { departure_at: '2026-06-01T15:00:00.000Z', route: 'JED → NDJ' });
    load(ids[0]);
    const v = issue().transport_voucher;
    expect(v).toMatchObject({ transport_manager: TM.name, truck: { capacity_bags: 80 }, flights: [{ departure_at: f.departure_at, destination: 'NDJ' }] });
    const html = voucherHtml(run());
    for (const x of ['سند نقل', '80 bags', "N&#39;Djamena (NDJ)", 'Jeddah (JED)', TM.name, WM.name, 'SEAL-4471']) expect(html).toContain(x);
    expect(html).not.toContain('<table><thead><tr><th>Flight No.');
    expect(paperNotes(s, run())).toEqual({ changes: [], departures: [], coordinator: null });

    f.departure_at = '2026-06-01T16:00:00.000Z'; // a delay does not cancel the voucher, the next print says so
    expect(voucherProblem(run())).toBeNull();
    expect(voucherHtml(run())).toBe(html);
    expect(voucherHtml(run(), run().transport_voucher, paperNotes(s, run()))).toContain('is now');

    run().offload = { completed_at: '2026-06-01T12:00:00.000Z', completed_by: 'APC-001' };
    expect(paperNotes(s, run()).coordinator).toBe(s.users.find((u) => u.id === 'APC-001').name);
  });

  it('gives each flight its own line when the truck carries several, and still prints a voucher saved before the new form', () => {
    load(...ids);
    const v = issue().transport_voucher;
    expect(voucherHtml(run())).toContain('<table><thead><tr><th>Flight No.');
    delete v.transport_manager; delete v.truck.capacity_bags;
    v.flights.forEach((f) => { delete f.departure_at; delete f.destination; });
    const old = voucherHtml(run(), v, paperNotes(s, run()));
    expect(old).toContain(voucherNo(run()));
    expect(old).not.toMatch(/undefined|null|NaN/);
  });

  it('is a fixed copy: a plate, phone or tag changed later does not rewrite it', () => {
    load(ids[0]);
    issue();
    const before = voucherHtml(run());
    s.trucks.find((x) => x.id === 'TRK-002').plate_no = 'NEW 1';
    s.drivers.find((x) => x.id === 'DRV-002').phone = '000';
    bag(ids[0]).airline_tag_no = '0650000000';
    expect(voucherHtml(run())).toBe(before);
  });

  it('is refused with nothing loaded, with a wrong count open, without a seal, and without the ID check', () => {
    wh.scanAirportTruck(s, trip.id, { value: 'TRK-002', method: 'HANDHELD' }, c());
    expect(code(issue)).toBe('NOTHING_LOADED');
    load(ids[0]);
    wh.screenBags(s, [ids[1], ids[2]], c());
    try { wh.loadBagsOntoTruck(s, trip.id, { bagIds: [ids[1], ids[2]], counted: 1 }, c()); } catch { /* a wrong count */ }
    expect(code(issue)).toBe('COUNT_OPEN');
    wh.loadCheckedBags(s, trip.id, { bagIds: [ids[1]] }, c());
    expect(code(() => issue({ sealNo: '  ' }))).toBe('SEAL_REQUIRED');
    expect(code(() => issue({ idChecked: false }))).toBe('INVALID');
    expect(run()).toMatchObject({ status: 'Dispatched', transport_voucher: null });
    expect(code(issue)).toBe(null);
  });

  it('is refused while a bag on the truck is set aside, and names the bag', () => {
    load(ids[0]);
    bag(ids[0]).security_check = { status: 'Open', opened_at: new Date(t).toISOString() };
    expect(issue).toThrow(/0659000000.*must be cleared first/);
    expect(run().transport_voucher).toBe(null);
  });

  it('twice gives one voucher: the second attempt gets the first', () => {
    load(ids[0]);
    issue();
    expect(issue({ sealNo: 'SEAL-9' }).transport_voucher.seal_no).toBe('SEAL-4471');
    expect(run().cancelled_vouchers).toEqual([]);
  });

  it('on two devices at once gives one voucher that agrees with itself', () => {
    load(...ids);
    const base = structuredClone(s);
    const other = structuredClone(s);
    issue();
    tv.issueVoucher(other, trip.id, { ...FORM, sealNo: 'SEAL-5000' }, c());
    s = mergeStates(base, s, other);
    expect(voucherProblem(run())).toBe(null);
    expect(run().transport_voucher.seal_no).toBe(run().seal_no);
    expect(run().transport_voucher.seq).toBe(1);
  });

  it('and cancelling are for the Warehouse Manager only', () => {
    load(ids[0]);
    const others = s.users.filter((u) => u.active !== false && u.role !== 'warehouse_manager');
    expect(others.length).toBeGreaterThan(5);
    others.forEach((u) => expect(() => tv.issueVoucher(s, trip.id, FORM, c(u)), u.id).toThrow(PermissionError));
    issue();
    others.forEach((u) => expect(() => tv.cancelVoucher(s, trip.id, 'A mistake', c(u)), u.id).toThrow(PermissionError));
  });

  it('is not for a truck of another warehouse, nor for a collection truck', () => {
    load(ids[0]);
    expect(() => tv.issueVoucher(s, trip.id, FORM, c({ ...WM, warehouse_id: 'WH-OTHER' }))).toThrow(PermissionError);
    run().type = 'Collection';
    expect(issue).toThrow();
  });
});

describe('the truck cannot leave', () => {
  it('without a voucher, and leaves with one', () => {
    load(...ids);
    expect(depart).toThrow('The warehouse must issue the transport voucher first.');
    expect(bag(ids[0]).status).toBe('Loaded to Airport Truck');
    issue();
    depart();
    expect(run()).toMatchObject({ status: 'En Route', seal_no: 'SEAL-4471' });
    expect(() => tv.cancelVoucher(s, trip.id, 'Too late', c())).toThrow(/already left/);
  });

  it('when closed before vouchers existed; the warehouse issues one and it is not stuck', () => {
    load(ids[0]);
    Object.assign(run(), { status: 'Loaded' });
    delete run().transport_voucher; delete run().cancelled_vouchers;
    expect(depart).toThrow(/must issue the transport voucher first/);
    issue();
    depart();
    expect(run().status).toBe('En Route');
  });

  it.each([['truck', { truck_id: 'TRK-003' }], ['driver', { driver_id: 'DRV-003' }], ['list of bags', { bag_ids: ['BAG-900001'] }]])('when the %s is not the one on the voucher, however it changed', (what, change) => {
    load(ids[0], ids[1]);
    issue();
    Object.assign(run(), change);
    expect(depart).toThrow(`names a different ${what}`);
  });
});

describe('something changes before the truck leaves', () => {
  it('a mistake: cancelling needs a reason, opens the load, keeps the old voucher, and the next number is new', () => {
    load(ids[0]);
    issue();
    const first = voucherNo(run());
    expect(code(() => tv.cancelVoucher(s, trip.id, ' ', c()))).toBe('REASON_REQUIRED');
    tv.cancelVoucher(s, trip.id, 'Wrong seal typed', c());
    expect(run()).toMatchObject({ status: 'Dispatched', seal_no: null, transport_voucher: null, cancelled_vouchers: [{ cancel_reason: 'Wrong seal typed', cancelled_by: 'WM-001' }] });
    expect(depart).toThrow(/must issue/);
    expect(voucherHtml(run(), run().cancelled_vouchers[0])).toContain('CANCELLED');
    expect(tv.voucherNeeds(run())).toEqual({ count: false, newSeal: false, seal: 'SEAL-4471' }); // nothing was opened
    issue();
    expect(voucherNo(run())).toBe(`${first}-2`);
    expect(voucherNo(run(), run().cancelled_vouchers[0])).toBe(first);
    depart();
  });

  it('a bag taken off after cancelling waits for a truck again, and the opened door needs a new seal', () => {
    load(ids[0], ids[1]);
    expect(() => wh.takeOffBag(s, trip.id, ids[0], c(TM))).toThrow(PermissionError);
    issue();
    expect(() => wh.takeOffBag(s, trip.id, ids[0], c())).toThrow();
    tv.cancelVoucher(s, trip.id, 'Wrong bag loaded', c());
    wh.takeOffBag(s, trip.id, ids[0], c());
    expect(bag(ids[0]).status).toBe('Screened');
    expect(run().bag_ids).toEqual([ids[1]]);
    expect(tv.voucherNeeds(run())).toMatchObject({ newSeal: true, seal: '' });
    expect(code(issue)).toBe('SEAL_USED');
    issue({ sealNo: 'SEAL-4472' });
    expect(run().transport_voucher.bag_count).toBe(1);
  });

  it('another driver: cancelled, the warehouse is told, and the same seal is enough', () => {
    load(ids[0]);
    issue();
    reroute({ newDriverId: 'DRV-003' });
    expect(run()).toMatchObject({ status: 'Loaded', transport_voucher: null });
    expect(run().cancelled_vouchers[0].cancel_reason).toMatch(/Driver changed: Driver is ill/);
    expect(toRole('warehouse_manager').some((n) => /cancelled/.test(n.title))).toBe(true);
    expect(depart).toThrow(/must issue/);
    expect(tv.voucherNeeds(run())).toEqual({ count: false, newSeal: false, seal: 'SEAL-4471' });
    issue();
    expect(run().transport_voucher.driver.id).toBe('DRV-003');
    depart();
  });

  it('another truck: scanned, counted again, and sealed with a new seal', () => {
    load(ids[0], ids[1]);
    issue();
    reroute({ newTruckId: 'TRK-003' });
    expect(run()).toMatchObject({ status: 'Dispatched', truck_id: 'TRK-003' });
    expect(code(issue)).toBe('SCAN_TRUCK_FIRST');
    wh.scanAirportTruck(s, trip.id, { value: 'TRK-003', method: 'HANDHELD' }, c());
    expect(code(issue)).toBe('SEAL_USED');
    const again = { sealNo: 'SEAL-4472' };
    expect(code(() => issue(again))).toBe('COUNT_REQUIRED');
    expect(code(() => issue({ ...again, counted: '' }))).toBe('COUNT_REQUIRED');
    let err; try { issue({ ...again, counted: 1 }); } catch (e) { err = e; }
    expect(err).toMatchObject({ code: 'COUNT_MISMATCH', persist: true });
    expect(s.exceptions.filter((e) => e.type === 'Count Mismatch')).toHaveLength(1);
    issue({ ...again, counted: '2' });
    expect(run().transport_voucher.truck.id).toBe('TRK-003');
    depart();
  });

  it('another truck before anything was issued: the bags already on board are still counted again', () => {
    load(ids[0]);
    reroute({ newTruckId: 'TRK-003' });
    expect(run().cancelled_vouchers).toEqual([]);
    expect(tv.voucherNeeds(run()).count).toBe(true);
  });

  it('a refused bag: cancelled, taken off, and the rest counted again under a new seal', () => {
    load(...ids);
    issue();
    bag(ids[1]).security_check = { status: 'Open', opened_at: new Date(t).toISOString(), since: new Date(t).toISOString() };
    sc.refuseBag(s, ids[1], { reason: 'Battery glued in', place: 'R-04' }, c());
    expect(run()).toMatchObject({ status: 'Dispatched', bag_ids: [ids[0], ids[2]], transport_voucher: null });
    expect(tv.voucherNeeds(run())).toMatchObject({ count: true, newSeal: true });
    issue({ sealNo: 'SEAL-4472', counted: 2 });
    depart();
  });

  it('a cancelled flight changes nothing: the bags are held at the airport', () => {
    load(ids[0]);
    issue();
    cancelFlight(s, who.flight_id, { reason: 'Weather' }, c(s.users.find((u) => u.id === 'OPS-001')));
    expect(voucherProblem(run())).toBe(null);
  });
});

describe('on the road and at the airport', () => {
  const APC = () => s.users.find((u) => u.id === 'APC-001');
  const label = () => voucherStatus(run()).label;
  const arrive = () => tr.arriveAtAirport(s, trip.id, c(TM));
  const openTruck = (seal = 'SEAL-4471') => {
    const r = ap.checkSeal(s, trip.id, { sealNo: seal, intact: true }, c(APC()));
    ap.scanTruckAtAirport(s, trip.id, { value: run().truck_id, method: 'HANDHELD' }, c(APC()));
    return r;
  };

  it('is followed from issue to the last bag', () => {
    load(...ids);
    expect(voucherStatus(run())).toBe(null);
    issue();
    expect(label()).toBe('Issued');
    depart();
    expect(label()).toBe('On the road');
    arrive();
    expect(label()).toBe('At the airport');
    openTruck();
    ap.confirmOffloadCount(s, trip.id, 3, c(APC()));
    expect(voucherStatus(run())).toEqual({ key: 'received', label: 'Received 3 of 3', tone: 'green', received: 3, total: 3, missing: [] });
    expect(ap.receivedTrips(s, APC(), { now: t }).map((x) => x.id)).toEqual([trip.id]);
    expect(ap.receivedTrips(s, APC(), { now: t + 25 * 3600e3 })).toEqual([]);
    expect(ap.receivedTrips(s, { ...APC(), airport_id: 'APT-OTHER' }, { now: t })).toEqual([]);
  });

  it('a missing bag is a difference, and every exception names the voucher', () => {
    load(...ids);
    issue();
    const no = voucherNo(run());
    depart(); arrive();
    expect(openTruck('SEAL-1').ok).toBe(false);
    ap.confirmOffloadCount(s, trip.id, 2, c(APC()));
    expect(label()).toBe('At the airport');
    ap.receiveCheckedBags(s, trip.id, { bagIds: [ids[0], ids[1]], reportMissing: true }, c(APC()));
    expect(voucherStatus(run())).toMatchObject({ label: 'Received 2 of 3', tone: 'red', missing: [ids[2]] });
    const raised = s.exceptions.filter((e) => ['Seal Broken', 'Count Mismatch'].includes(e.type));
    expect(raised.length).toBeGreaterThanOrEqual(2);
    raised.forEach((e) => expect(e.notes).toContain(no));
  });

  it('a cancelled voucher stays cancelled whatever its truck does later', () => {
    load(ids[0]);
    issue();
    tv.cancelVoucher(s, trip.id, 'Wrong seal typed', c());
    issue();
    depart();
    expect(voucherStatus(run(), run().cancelled_vouchers[0]).label).toBe('Cancelled');
  });

  it('another truck on the road: the voucher stays as printed and gets a note, and the airport is told without the seal', () => {
    load(...ids);
    issue();
    depart();
    const copy = structuredClone(run().transport_voucher);
    reroute({ newTruckId: 'TRK-003', newDriverId: 'DRV-003', newSealNo: 'SEAL-9' });
    expect(run().transport_voucher).toEqual(copy);
    expect(run()).toMatchObject({ status: 'En Route', cancelled_vouchers: [], seal_no: 'SEAL-9' });
    const [note, ...more] = roadChanges(s, run());
    expect(more).toEqual([]);
    expect(note.text).toMatch(/^Changed on the road to truck TRK-003 and driver .+: Driver is ill\.$/);
    expect(note.seal).toBe('SEAL-9');
    expect(voucherHtml(run(), run().transport_voucher, paperNotes(s, run()))).toContain('Changed on the road to truck TRK-003');
    const told = toRole('airport_coordinator').filter((n) => /instead of TRK-002/.test(n.title));
    expect(told).toHaveLength(1);
    expect(told[0].body).toContain(voucherNo(run()));
    arrive();
    expect(JSON.stringify(toRole('airport_coordinator'))).not.toMatch(/SEAL-(9|4471)/);
    expect(openTruck('SEAL-9').ok).toBe(true);
    expect(ap.confirmOffloadCount(s, trip.id, 3, c(APC())).ok).toBe(true);
    expect(validateState(s)).toEqual([]);
  });

  it('another truck with no new seal: the airport check fails, so nobody misses it', () => {
    load(ids[0]);
    issue();
    depart();
    reroute({ newTruckId: 'TRK-003' });
    expect(run().seal_no).toBe('SEAL-4471');
    arrive();
    expect(openTruck('SEAL-9').ok).toBe(false);
  });

  it('only another driver on the road: a typed seal is ignored, the doors were not opened', () => {
    load(ids[0]);
    issue();
    depart();
    reroute({ newDriverId: 'DRV-003', newSealNo: 'SEAL-9' });
    expect(run().seal_no).toBe('SEAL-4471');
    expect(roadChanges(s, run())[0]).toMatchObject({ seal: null });
  });

  it('a change before the truck left is no note: the paper was replaced', () => {
    load(ids[0]);
    issue();
    reroute({ newDriverId: 'DRV-003' });
    issue();
    depart();
    expect(roadChanges(s, run())).toEqual([]);
  });
});

describe('the records', () => {
  const who2 = (id) => s.users.find((u) => u.id === id);
  const nos = (filters, id = 'WM-001') => rec.voucherRecords(s, who2(id), filters).map((r) => r.no);
  let first; let second;
  /** One voucher cancelled, the second on the road with another truck. */
  const story = () => {
    load(...ids);
    issue();
    first = voucherNo(run());
    tv.cancelVoucher(s, trip.id, 'Wrong bag loaded', c());
    wh.takeOffBag(s, trip.id, ids[2], c());
    issue({ sealNo: 'SEAL-7001' });
    second = voucherNo(run());
    depart();
    reroute({ newTruckId: 'TRK-003', newSealNo: 'SEAL-9000' });
  };
  const receive = (n, bagIds) => {
    ap.checkSeal(s, trip.id, { sealNo: 'SEAL-9000', intact: true }, c(who2('APC-001')));
    ap.scanTruckAtAirport(s, trip.id, { value: 'TRK-003', method: 'HANDHELD' }, c(who2('APC-001')));
    ap.confirmOffloadCount(s, trip.id, n, c(who2('APC-001')));
    if (bagIds) ap.receiveCheckedBags(s, trip.id, { bagIds, reportMissing: true }, c(who2('APC-001')));
  };

  it('list current and cancelled vouchers, newest first, and find them by any number on the paper', () => {
    story();
    expect(nos()).toEqual([second, first]);
    expect(nos({ query: '0659000002' })).toEqual([first]); // the bag that was taken off
    expect(nos({ query: ' 0659000001 ' })).toEqual([second, first]);
    expect(nos({ query: 'seal-7001' })).toEqual([second]);
    expect(nos({ query: 'seal-9000' })).toEqual([second]); // fitted on the road
    expect(nos({ query: 'TRK-003' })).toEqual([second]); // took over on the road
    expect(nos({ query: first })).toEqual([second, first]); // TRV-…-2 holds the first number too
    expect(nos({ query: run().transport_voucher.truck.plate_no.toLowerCase() })).toEqual([second, first]);
    expect(nos({ query: 'nothing' })).toEqual([]);
    expect(nos({ filter: 'cancelled' })).toEqual([first]);
    expect(nos({ filter: 'road' })).toEqual([second]);
    expect(nos({ flightId: bag(ids[2]).flight_id })).toEqual([first]);
  });

  it('a tag replaced since is found by both numbers, and says where the bag is now', () => {
    story();
    bag(ids[0]).airline_tag_no = '0657777777';
    for (const query of ['0659000000', '0657777777']) {
      expect(rec.voucherRecords(s, WM, { query })[0].matched).toMatchObject([{ id: ids[0], tag: '0659000000', now: '0657777777', status: 'In Transit to Airport' }]);
    }
  });

  it('show each role its own trucks, and nobody else', () => {
    story();
    for (const id of ['WM-001', 'TM-001', 'APC-001', 'OPS-001']) expect(nos({}, id), id).toHaveLength(2);
    for (const id of ['CHK-001', 'BE-001', 'MON-001', 'ADM-001']) expect(() => nos({}, id), id).toThrow(PermissionError);
    expect(rec.voucherRecords(s, { ...WM, warehouse_id: 'WH-OTHER' })).toEqual([]);
    expect(rec.voucherRecords(s, { ...who2('APC-001'), airport_id: 'APT-OTHER' })).toEqual([]);
  });

  it('hide every seal from the Coordinator until the seal check: on the list, in the CSV and in the search', () => {
    story();
    tr.arriveAtAirport(s, trip.id, c(TM));
    const APC = who2('APC-001');
    const all = () => JSON.stringify([rec.voucherLedger(s, APC), rec.voucherRecords(s, APC).map((r) => [r.seal, r.changes])]);
    expect(all()).not.toContain('SEAL-');
    for (const query of ['SEAL-9000', 'SEAL-7001', 'SEAL-4471']) expect(nos({ query }, 'APC-001')).toEqual([]);
    receive(2);
    expect(all()).toContain('SEAL-9000');
    expect(nos({ query: 'SEAL-9000' }, 'APC-001')).toEqual([second]);
  });

  it('the CSV has every column and the whole result', () => {
    story();
    tr.arriveAtAirport(s, trip.id, c(TM));
    receive(1, [ids[0]]);
    const [now, old] = rec.voucherLedger(s, WM);
    for (const row of [now, old]) expect(Object.keys(row)).toEqual([...rec.VOUCHER_COLUMNS]);
    expect(now).toMatchObject({ voucher: second, state: 'Received 1 of 2', received: 1, missing: 1, missing_tags: '0659000001', new_seal: 'SEAL-9000', airline_tags: '0659000000 0659000001' });
    expect(old).toMatchObject({ voucher: first, state: 'Cancelled', departed_at: '', received_at: '', received: '', cancelled_by: WM.name, cancel_reason: 'Wrong bag loaded', bags: 3 });
    expect(toCsv([...rec.VOUCHER_COLUMNS], [now, old]).split('\r\n')).toHaveLength(3);
    expect(JSON.stringify([now, old])).not.toContain(who.name);
  });

  it('the Ops report counts them in its time range', () => {
    story();
    const report = (opts = {}) => opsReport(s, who2('OPS-001'), { now: t + 1000, sinceHours: 24, ...opts }).transportVouchers;
    expect(report()).toEqual({ issued: 2, cancelled: 1, received: 0, difference: 0, missingBags: 0, sgsSigned: 0, sgsToSign: 0, onRoad: 1 });
    tr.arriveAtAirport(s, trip.id, c(TM));
    receive(1, [ids[0]]);
    expect(report()).toEqual({ issued: 2, cancelled: 1, received: 0, difference: 1, missingBags: 1, sgsSigned: 0, sgsToSign: 1, onRoad: 0 });
    expect(report({ now: t + 48 * 3600e3 })).toMatchObject({ issued: 0, cancelled: 0, difference: 0, missingBags: 0 });
  });
});
