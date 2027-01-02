/** The flight summary report (docs/flight-summary-report-plan.md): bags, movement, trucks and drivers per flight. */
import { beforeEach, describe, expect, it } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import { makeBag, makeFlight, makeTrip } from '../../shared/models.js';
import { BAG_STATUSES, SIDE_STATUS_LIST } from '../../shared/constants.js';
import { can, PermissionError } from '../../shared/rbac.js';
import { tripProgress } from '../../shared/tripStatus.js';
import * as be from '../../shared/services/backendService.js';
import * as fl from '../../shared/services/flightService.js';
import * as sum from '../../shared/services/flightSummaryService.js';
import * as tags from '../../shared/services/tagService.js';
import * as tr from '../../shared/services/transportService.js';
import * as wh from '../../shared/services/warehouseService.js';
import { summariesHtml, summaryHtml } from '../../shared/ui/flightSummaryPrint.js';
import { toCsv } from '../../shared/services/reportService.js';

const NOW = Date.parse('2026-06-02T01:00:00Z');
const AT = '2026-06-02T00:30:00.000Z';
let s; let OPS;
const one = (id = 'F1') => sum.flightSummary(s, OPS, id, { now: NOW });
const line = (r, key) => r.movement.find((l) => l.key === key);
const bag = (id) => s.bags.find((b) => b.id === id);
const addBag = (id, status, extra = {}) => s.bags.push(makeBag({ id, traveler_id: 'T1', flight_id: 'F1', status, airline_tag_no: `065000${id.slice(1).padStart(4, '0')}`, ...extra }));
const addTrip = (id, type, bagIds, extra = {}) => {
  const trip = Object.assign(makeTrip({ id, type, status: 'En Route', bag_ids: bagIds, truck_id: 'TRK-001', driver_id: 'DRV-001', area_from: 'AREA-AZIZIYAH', warehouse_id: 'WH-MAKKAH', airport_id: 'JED', dispatched_at: AT }), extra);
  s.trips.push(trip);
  return trip;
};

beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: true, demoData: false }).get();
  OPS = s.users.find((u) => u.id === 'OPS-001');
  const flight = (id, code, extra) => s.flights.push(makeFlight({ id, code, airline_code: 'SV', flight_date: '2026-06-02', cut_off_at: '2026-06-02T09:00:00Z', status: 'Scheduled', ...extra }));
  flight('F1', 'SV 1821'); flight('F2', 'SV 1900', { flight_date: '2026-06-03', cut_off_at: '2026-06-03T09:00:00Z' });
  s.travelers.push({ id: 'T1', name: 'Zaid', flight_id: 'F1' });
});

describe('baggage movement', () => {
  it('puts every bag status on exactly one line, and the lines add up to the bags', () => {
    const all = sum.MOVEMENT_LINES.flatMap((l) => l.statuses);
    expect([...all].sort()).toEqual([...BAG_STATUSES, ...SIDE_STATUS_LIST].sort());
    all.forEach((status, i) => addBag(`B${i}`, status));
    const r = one();
    expect(r.total).toBe(all.length);
    expect(r.movement.reduce((n, l) => n + l.count, 0)).toBe(all.length);
    expect(r.movement.map((l) => l.count)).toEqual([3, 1, 1, 3, 1, 2, 1, 4]);
  });

  it('leaves out withdrawn and pre-v7 bags; a flight with no bags shows 0 percent', () => {
    addBag('B1', 'Checked-in'); bag('B1').withdrawn = true; addBag('B2', 'Checked-in'); bag('B2').legacy = true;
    expect(one()).toMatchObject({ total: 0, runs: [] });
    expect(one().movement.every((l) => l.percent === 0 && l.lastAt === null)).toBe(true);
  });

  it('a re-tagged rebooked bag is waiting in holding, not with the traveler', () => {
    addBag('B1', 'Tag Assigned'); addBag('B2', 'Tag Assigned'); bag('B2').held_from_status = 'Screened';
    expect(line(one(), 'with_traveler').count).toBe(1);
    expect(line(one(), 'not_travelling').statuses).toEqual([{ status: sum.IN_HOLDING, count: 1 }]);
  });

  it('marks bags set aside at screening and bags missing at the airport', () => {
    addBag('B1', 'Received at Warehouse'); bag('B1').security_check = { status: 'Open' };
    addBag('B2', 'In Transit to Airport'); addBag('B3', 'Received at Airport');
    addTrip('TRIP-1', 'Airport', ['B2', 'B3'], { status: 'Arrived', offload: { completed_at: AT, missing_bag_ids: ['B2'] } });
    const r = one();
    expect(line(r, 'warehouse').setAside).toBe(1);
    expect(line(r, 'to_airport').missing).toBe(1);
    expect(r.runs[0]).toMatchObject({ missing: 1, progress: { label: 'Received 1 of 2', tone: 'red' } });
    bag('B2').status = 'Received at Airport'; // found after all
    expect(line(one(), 'airport')).toMatchObject({ count: 2, missing: 0 });
  });
});

describe('trucks and drivers', () => {
  it('names truck, plate and driver, this flight\'s bags and the whole truck', () => {
    addBag('B1', 'Loaded to Collection Truck'); addBag('B2', 'Loaded to Collection Truck', { flight_id: 'F2' });
    addTrip('TRIP-1', 'Collection', ['B1', 'B2']);
    const driver = s.drivers.find((d) => d.id === 'DRV-001');
    expect(one().runs).toMatchObject([{ truckId: 'TRK-001', plate: 'RBL 1001', driver: driver.name, bags: 1, onTruck: 2, progress: { label: 'On the road' } }]);
    expect(one('F2').runs).toMatchObject([{ bags: 1, onTruck: 2 }]);
  });

  it('a bag that rode two trucks is one bag, with both drivers on its row', () => {
    addBag('B1', 'In Transit to Airport');
    addTrip('TRIP-2', 'Airport', ['B1'], { truck_id: 'TRK-002', driver_id: 'DRV-002' });
    addTrip('TRIP-1', 'Collection', ['B1'], { status: 'Arrived', received_at: AT });
    const r = one();
    expect(r.total).toBe(1);
    expect(r.runs.map((x) => x.type)).toEqual(['Collection', 'Airport']);
    expect(r.bags[0]).toMatchObject({ collection: { truckId: 'TRK-001' }, airport: { truckId: 'TRK-002' } });
  });

  it('a bag taken off an airport truck is no longer on it, whatever the bag still says', () => {
    addBag('B1', 'Screened'); bag('B1').airport_trip_id = 'TRIP-1';
    addTrip('TRIP-1', 'Airport', [], { status: 'Dispatched' });
    expect(one()).toMatchObject({ runs: [], noAirportTruck: 1, bags: [{ airport: null }] });
  });

  it('notes a changed truck or driver, before departure too', () => {
    addBag('B1', 'Loaded to Collection Truck');
    addTrip('TRIP-1', 'Collection', ['B1'], { truck_id: 'TRK-002' });
    s.rerouteLogs.push({ trip_id: 'TRIP-1', from_truck_id: 'TRK-001', to_truck_id: 'TRK-002', from_driver_id: 'DRV-001', to_driver_id: 'DRV-001', reason: 'breakdown', at: AT });
    expect(one().runs[0].changes).toEqual([{ at: AT, reason: 'breakdown', text: 'TRK-002 replaced TRK-001' }]);
  });

  it.each([
    ['Sent', 'Collection', { status: 'Dispatched' }, []],
    ['Arrived at building', 'Collection', { status: 'Dispatched', stops: [{ arrived_marked: true, status: 'Pending' }] }, []],
    ['Loading', 'Collection', { status: 'Loaded' }, ['B1']],
    ['Loading', 'Airport', { status: 'Dispatched' }, ['B1']],
    ['Ready to leave', 'Airport', { status: 'Loaded' }, ['B1']],
    ['On the road', 'Airport', { status: 'En Route' }, ['B1']],
    ['At the warehouse gate', 'Collection', { status: 'Arrived' }, ['B1']],
    ['At the airport', 'Airport', { status: 'Arrived' }, ['B1']],
    ['Received 1 of 1', 'Collection', { status: 'Arrived', received_at: AT }, ['B1']],
    ['Received 1 of 1', 'Airport', { status: 'Arrived', offload: { completed_at: AT } }, ['B1']],
  ])('%s (%s)', (label, type, extra, ids) => {
    expect(tripProgress(addTrip('TRIP-1', type, ids, extra)).label).toBe(label);
  });
});

describe('the list, who may open it, and the CSV', () => {
  it('shows live flights, or every flight of one day; finds by driver, truck and plate', () => {
    addBag('B1', 'In Transit to Airport'); addTrip('TRIP-1', 'Airport', ['B1']);
    s.flights[1].status = 'Cancelled';
    const ids = (opts) => sum.flightSummaries(s, OPS, { now: NOW, ...opts }).map((r) => r.flight.id);
    expect(ids({})).toEqual(['F1']);
    expect(ids({ date: '2026-06-03' })).toEqual(['F2']);
    for (const query of ['sv1821', 'trk 001', 'RBL1001', s.drivers.find((d) => d.id === 'DRV-001').name]) expect(ids({ query }), query).toEqual(['F1']);
    expect(ids({ query: 'TRK-003' })).toEqual([]);
  });

  it('keeps one code on two dates apart', () => {
    s.flights[1].code = 'SV 1821';
    expect(new Set(sum.flightSummaries(s, OPS, { now: NOW }).map((r) => r.label)).size).toBe(2);
  });

  it('is for Ops only', () => {
    expect([...new Set(s.users.filter((u) => can(u, 'flight_summary:read')).map((u) => u.role))]).toEqual(['ops_manager']);
    const TM = s.users.find((u) => u.id === 'TM-001');
    expect(() => sum.flightSummaries(s, TM)).toThrow(PermissionError);
    expect(() => sum.flightSummary(s, TM, 'F1')).toThrow(PermissionError);
    expect(() => one('nope')).toThrow(/not found/);
  });

  it('the CSV columns match the rows, and adding them up gives the bags', () => {
    addBag('B1', 'In Transit to Airport'); addBag('B2', 'Checked-in');
    addTrip('TRIP-1', 'Airport', ['B1']);
    const flights = sum.summaryLedger(sum.flightSummaries(s, OPS, { now: NOW }));
    expect(Object.keys(flights[0]).sort()).toEqual([...sum.SUMMARY_COLUMNS].sort());
    expect(flights[0]).toMatchObject({ cut_off: '2026-06-02 12:00', bags: 2, to_airport: 1, airport_trucks: 'TRK-001', collection_trucks: '' });
    const bags = sum.summaryBagLedger(one());
    expect(Object.keys(bags[0]).sort()).toEqual([...sum.SUMMARY_BAG_COLUMNS].sort());
    expect(bags).toHaveLength(2);
    expect(toCsv([...sum.SUMMARY_BAG_COLUMNS], bags)).toContain('TRK-001');
  });
});

describe('on paper', () => {
  it('never prints a phone number, escapes names, and lists the bags only when asked', () => {
    addBag('B1', 'In Transit to Airport'); addTrip('TRIP-1', 'Airport', ['B1']);
    s.travelers.find((t) => t.id === 'T1').name = '<b>Zaid</b>';
    const driver = s.drivers.find((d) => d.id === 'DRV-001'); driver.name = '<i>Ali</i>'; driver.phone = '+966500000101';
    const list = summariesHtml(sum.flightSummaries(s, OPS, { now: NOW }), 'all live flights', NOW);
    const short = summaryHtml(one(), {}, NOW);
    const full = summaryHtml(one(), { bags: true }, NOW);
    for (const html of [list, short, full]) { expect(html).toContain('&lt;i&gt;Ali'); expect(html).not.toContain('+966500000101'); expect(html).not.toMatch(/undefined|null|NaN/); }
    expect(short).not.toContain('Zaid');
    expect(full).toContain('&lt;b&gt;Zaid');
  });
});

/** The same report over the real services, not hand-made records. */
describe('with the real workflow', () => {
  const T0 = Date.parse('2026-06-01T08:00:00Z');
  const by = (id) => ({ user: s.users.find((u) => u.id === id), now: T0 });
  const report = (id) => sum.flightSummary(s, by('OPS-001').user, id, { now: T0 });
  let F; let visit; let ids;
  beforeEach(() => {
    s = createStore({ storage: null, baseAccounts: false }).get();
    seedDeparture(s, { now: T0 });
    s.collectionAssignments.forEach((a) => { a.status = 'Cancelled'; });
    s.bags.forEach((b) => { b.legacy = true; });
    F = s.flights.find((f) => f.code === 'SV 1821');
    F.cut_off_at = '2026-06-01T19:00:00.000Z';
    const c = by('BE-001');
    be.importAirlineFile(s, 'booking_ref,passport,name,flight,boarding_pass_no\nZ1,Q1,Guest One,SV 1821,BP1', c);
    be.importHajjMissionFile(s, 'passport,name,group_no,building,flat_no,street,district,phone,landmark\nQ1,Guest One,G1,Big Hotel,1,,Aziziyah,,', c);
    const t = s.travelers.find((x) => x.passport === 'Q1');
    be.matchAndVerify(s, t.id, c);
    visit = s.collectionAssignments.find((a) => a.traveler_id === t.id);
    ids = s.bags.filter((b) => b.traveler_id === t.id).map((b) => b.id);
  });
  const handOver = () => {
    ids.forEach((id) => { bag(id).status = 'Checked-in'; });
    Object.assign(visit, { status: 'Handed to Transport', handed_bag_ids: ids });
  };
  const send = () => tr.dispatchCollectionTrip(s, { residenceIds: [visit.residence_id], driverId: 'DRV-001', truckId: 'TRK-001' }, by('TM-001'));

  it('counts the bags with no truck, then shows an empty truck with what it is to take; an absent traveler needs none', () => {
    expect(report(F.id)).toMatchObject({ noCollectionTruck: ids.length, runs: [] });
    visit.status = 'Traveler Absent';
    expect(report(F.id).noCollectionTruck).toBe(0);
    visit.status = 'Assigned';
    send();
    expect(report(F.id)).toMatchObject({ noCollectionTruck: 0, runs: [{ bags: 0, expected: ids.length, progress: { label: 'Sent' } }] });
  });

  it('a cancelled flight\'s bags move to the new flight, and the old truck is marked "before rebooking"', () => {
    handOver();
    const trip = send();
    tr.loadStop(s, trip.id, visit.residence_id, { presented: ids.length }, by('TM-001'));
    tr.departTrip(s, trip.id, by('TM-001')); tr.arriveAtWarehouse(s, trip.id, by('TM-001'));
    wh.startReceiving(s, trip.id, { value: 'TRK-001', method: 'HANDHELD', symbology: 'QR' }, by('WM-001'));
    wh.completeReceiving(s, trip.id, by('WM-001'));
    expect(report(F.id)).toMatchObject({ noAirportTruck: ids.length, runs: [{ bags: ids.length, beforeRebooking: 0, progress: { label: `Received ${ids.length} of ${ids.length}` } }] });

    fl.cancelFlight(s, F.id, { reason: 'Weather' }, by('OPS-001'));
    wh.holdBags(s, ids, { rack: 'R-1' }, by('WM-001'));
    const target = makeFlight({ id: 'NEW', code: 'SV 1835', airline_code: 'SV', flight_date: '2026-06-03', cut_off_at: '2026-06-02T19:00:00.000Z', status: 'Scheduled' });
    s.flights.push(target);
    fl.rebookBags(s, { bagIds: ids, newFlightId: target.id }, by('OPS-001'));
    expect(report(F.id)).toMatchObject({ total: 0, state: { word: 'Cancelled' }, rebookedAway: [{ flightId: target.id, count: ids.length }] });
    expect(report(target.id)).toMatchObject({ total: ids.length, runs: [{ beforeRebooking: ids.length }] });
    expect(report(target.id).bags[0]).toMatchObject({ tag: '', collection: { beforeRebooking: true } });

    tags.issueRebookTags(s, visit.traveler_id, by('BE-001'));
    expect(line(report(target.id), 'not_travelling').count).toBe(ids.length);
    ids.forEach((id) => wh.releaseRebooked(s, id, by('WM-001')));
    expect(line(report(target.id), 'warehouse').count).toBe(ids.length);
    expect(report(target.id).noCollectionTruck).toBe(0);
  });
});
