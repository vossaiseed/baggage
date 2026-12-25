/** Real drive times and the on-time report (docs/truck-timing-plan.md Phase 4). */
import { beforeEach, describe, expect, it } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import { makeTrip } from '../../shared/models.js';
import { PermissionError } from '../../shared/rbac.js';
import { updateArea } from '../../shared/services/areaService.js';
import { opsReport } from '../../shared/services/reportService.js';
import * as tr from '../../shared/services/transportService.js';
import { truckReport, truckTimes } from '../../shared/services/truckTimesService.js';

const T0 = Date.parse('2026-06-02T12:00:00Z');
const min = (n) => new Date(T0 + n * 60e3).toISOString(); // minutes from T0
const AREA = 'AREA-AZIZIYAH';
let s; let TM; let OPS; let CHK; let n;
const area = () => s.collectionAreas.find((a) => a.id === AREA);
const now = (m = 0) => T0 + m * 60e3;

/**
 * One finished collection trip: sent at `sent`, `out` minutes to the building, bags ready `ready` minutes after the
 * truck, loaded in `load`, `back` minutes to the warehouse, received in `receive`.
 */
function trip({ sent, out = 40, ready = 10, load = 10, back = 40, receive = 20, marked = true, bags = 10, area_from = AREA } = {}) {
  const id = `T${++n}`;
  const arrived = sent + out; const handed = arrived + ready; const left = Math.max(arrived, handed) + load;
  const bag_ids = Array.from({ length: bags }, (_, i) => `${id}-B${i}`);
  s.residences.push({ ...s.residences[0], id: `${id}-R`, building: `House ${id}`, collection_area_id: area_from });
  s.collectionAssignments.push({ id: `${id}-A`, traveler_id: `${id}-P`, residence_id: `${id}-R`, collection_area_id: area_from, status: 'Handed to Transport', handed_at: min(handed), handed_bag_ids: bag_ids });
  const t = makeTrip({
    id, type: 'Collection', status: 'Arrived', area_from, truck_id: 'TRK-001', driver_id: 'DRV-001', bag_ids,
    stops: [{ residence_id: `${id}-R`, residence_ids: [`${id}-R`], status: 'Collected', loaded_count: bags, presented: bags, note: null, arrived_at: min(marked ? arrived : left), loaded_at: min(left), ...(marked ? { arrived_marked: true } : {}) }],
    dispatched_at: min(sent), departed_at: min(left), arrived_at: min(left + back),
  });
  Object.assign(t, { receiving: { completed_at: min(left + back + receive) } });
  s.trips.push(t);
  return t;
}
const many = (count, over = {}) => Array.from({ length: count }, (_, i) => trip({ sent: -900 + i * 20, ...over }));
const report = (opts = {}) => truckReport(s, TM, { now: now(), ...opts });

beforeEach(() => {
  n = 0;
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: T0 });
  s.trips = [];
  [TM, OPS, CHK] = ['TM-001', 'OPS-001', 'CHK-001'].map((id) => s.users.find((u) => u.id === id));
});

describe('real times', () => {
  it('nine trips keep the setting, the tenth switches to the middle of what they took', () => {
    many(9);
    expect(truckTimes(s, now()).drive(area())).toEqual({ minutes: 25, measured: false, setting: 25, middle: 40, trips: 9 });
    trip({ sent: -450, out: 200, back: 200 }); // one bad jam does not move the middle
    const t = truckTimes(s, now());
    expect(t.drive(area())).toMatchObject({ minutes: 40, measured: true, trips: 10 });
    expect(t.receive()).toMatchObject({ minutes: 20, measured: true });
    expect(t.load(10)).toBeCloseTo(10); // the setting says 5 + 10 × 0.5 = 10
    expect(t.drive(s.collectionAreas.find((a) => a.id !== AREA)).measured).toBe(false); // each area its own
  });

  it('only the last 24 hours count', () => {
    many(10);
    expect(truckTimes(s, now()).drive(area()).measured).toBe(true);
    expect(truckTimes(s, now(24 * 60)).drive(area())).toMatchObject({ minutes: 25, measured: false, trips: 0 });
  });

  it('a number Ops enters counts at once, until ten newer trips; saving the same number again changes nothing', () => {
    many(10);
    updateArea(s, AREA, { truck_drive_min: '55' }, { user: OPS, now: now(-60) });
    expect(truckTimes(s, now(-59)).drive(area())).toMatchObject({ minutes: 55, measured: false });
    const setAt = area().truck_drive_set_at;
    updateArea(s, AREA, { name: 'Aziziyah', truck_drive_min: '55' }, { user: OPS, now: now(-30) });
    expect(area().truck_drive_set_at).toBe(setAt);
    for (let i = 0; i < 10; i++) trip({ sent: i * 10, out: 50, back: 50 });
    expect(truckTimes(s, now(400)).drive(area())).toMatchObject({ minutes: 50, measured: true, setting: 55 });
    updateArea(s, AREA, { truck_drive_min: '' }, { user: OPS, now: now(400) });
    expect(area()).toMatchObject({ truck_drive_min: null, truck_drive_set_at: null });
  });

  it('leaves out what is not a drive: no Truck arrived tap, buttons tapped together, a truck swapped on the way', () => {
    many(12, { marked: false, back: 0 });
    expect(truckTimes(s, now()).drive(area()).trips).toBe(0);
    const [a] = many(10);
    s.rerouteLogs.push({ id: 'RRT-1', trip_id: a.id });
    expect(truckTimes(s, now()).drive(area()).trips).toBe(9);
  });

  it('screening is measured per bag from Start screening to the last bag', () => {
    for (let i = 0; i < 10; i++) for (let b = 0; b < 4; b++) s.bags.push({ id: `S${i}-${b}`, status: 'Screened', screening_started_at: min(-600 + i * 20), screened_at: min(-600 + i * 20 + 8) });
    expect(truckTimes(s, now()).screen(10)).toBe(20); // 2 min a bag, not the usual 1
  });

  it('the plan uses them: the message to the collector and the tap that marks a real arrival', () => {
    many(10);
    const visit = s.collectionAssignments.find((a) => a.collection_area_id === AREA  && tr.dispatchableStops(s, TM, { now: now() }).some((r) => r.residenceIds.includes(a.residence_id)));
    visit.status = 'En Route'; visit.check_in_staff_id = 'CHK-001';
    const t = tr.dispatchCollectionTrip(s, { residenceIds: [visit.residence_id], driverId: 'DRV-002', truckId: 'TRK-002' }, { user: TM, now: now() });
    expect(s.notifications.at(-1).body).toMatch(/about 15:40/); // 12:00 UTC + 40 measured minutes, in Riyadh
    tr.confirmTruckArrival(s, visit.residence_id, { value: 'TRK-002', method: 'CAMERA' }, { user: CHK, now: now(38) }); // the collector scans it
    expect(t.stops[0]).toMatchObject({ arrived_marked: true, arrived_at: min(38) });
  });
});

describe('the on-time report', () => {
  it('on time up to 15 minutes before the bags, early beyond that, late when the bags waited', () => {
    trip({ sent: -500, ready: 0 }); trip({ sent: -480, ready: 15 }); trip({ sent: -460, ready: 16 }); trip({ sent: -440, ready: -20 }); trip({ sent: -420, marked: false });
    const r = report();
    expect(r.arrivals.map((a) => [a.verdict, a.early])).toEqual([['not_recorded', null], ['late', -20], ['early', 16], ['on_time', 15], ['on_time', 0]]);
    expect(r.collection).toEqual({ onTime: 2, early: 1, late: 1, notRecorded: 1, judged: 4, percent: 50, truckWaited: 31, bagsWaited: 20 });
    expect(r.arrivals[0].arrivedAt).toBeNull();
  });

  it('the airport truck is judged against the start of screening', () => {
    s.bags.push({ id: 'X1', status: 'Screened', screening_started_at: min(-88), screened_at: min(-70) });
    s.trips.push(makeTrip({ id: 'AIR', type: 'Airport', status: 'En Route', truck_id: 'TRK-002', warehouse_id: 'WH-MAKKAH', bag_ids: ['X1'], dispatched_at: min(-100) }));
    expect(report()).toMatchObject({ airport: { onTime: 1, judged: 1, percent: 100 }, arrivals: [{ early: 12, verdict: 'on_time' }] });
  });

  it('follows the period, reaches the Ops report, and is refused to roles without reports', () => {
    trip({ sent: -3000 }); trip({ sent: -300 });
    expect(report({ since: now(-1440) }).arrivals).toHaveLength(1);
    expect(report().arrivals).toHaveLength(2);
    expect(opsReport(s, OPS, { now: now(), sinceHours: 24 }).trucksOnTime.collection.judged).toBe(1);
    expect(() => truckReport(s, CHK, { now: now() })).toThrow(PermissionError);
    s.trips = [];
    expect(report().collection).toMatchObject({ percent: null, judged: 0 });
  });
});
