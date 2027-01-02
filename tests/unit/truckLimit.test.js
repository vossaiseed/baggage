/** 50 bags per collection truck: loading stops, and the right people are asked for another truck (docs/truck-limit-plan.md). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import { markNotificationsRead, notificationsFor } from '../../shared/services/notify.js';
import * as be from '../../shared/services/backendService.js';
import * as choice from '../../shared/services/truckChoiceService.js';
import * as tr from '../../shared/services/transportService.js';
import * as tt from '../../shared/services/truckTimingService.js';
import * as wh from '../../shared/services/warehouseService.js';

const at = (hhmm) => new Date(`2026-06-01T${hhmm}:00Z`).getTime();
let s; let BE; let TM; let OPS;
const ctx = (user, time) => ({ user, now: at(time) });

/** `n` verified travelers (2 bags each) in one building. */
function hotel(n, building = 'Big Hotel') {
  const first = 2990000000 + s.travelers.length;
  const rows = Array.from({ length: n }, (_, i) => ({ id: first + i, name: `Guest ${first + i}` }));
  const csv = (head, f) => [head, ...rows.map(f)].join('\n');
  const c = ctx(BE, '08:00');
  be.importNusukFile(s, csv('nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark', (r) => [r.id, r.name, `Q${r.id}`, 'SV 1821', building, '1', '', 'Aziziyah', '', ''].join()), c);
  be.importAirlineFile(s, csv('booking_ref,passport,name,flight,boarding_pass_no', (r) => [`Z${r.id}`, `Q${r.id}`, r.name, 'SV 1821', `BP${r.id}`].join()), c);
  be.importHajjMissionFile(s, csv('passport,name,group_no', (r) => [`Q${r.id}`, r.name, 'G1'].join()), c);
  return rows.map((r) => {
    const t = s.travelers.find((x) => x.passport === `Q${r.id}`);
    be.matchAndVerify(s, t.id, c);
    return s.collectionAssignments.find((a) => a.traveler_id === t.id);
  });
}
/** Check-in's work, put straight into the records: these bags are handed over. */
const handOver = (as) => as.forEach((a) => {
  const bags = s.bags.filter((b) => b.traveler_id === a.traveler_id);
  bags.forEach((b) => { b.status = 'Checked-in'; });
  Object.assign(a, { status: 'Handed to Transport', handed_bag_ids: bags.map((b) => b.id), handed_at: new Date(at('10:00')).toISOString() });
});
const send = (as, truck, time) => tr.dispatchCollectionTrip(s, { residenceIds: as.map((a) => a.residence_id), driverId: `DRV-00${truck}`, truckId: `TRK-00${truck}` }, ctx(TM, time));
const load = (trip, a, presented, time) => tr.loadStop(s, trip.id, a.residence_id, { presented }, ctx(TM, time));
const toTM = (re) => notificationsFor(s, TM).filter((n) => re.test(n.title));
const toOps = (re) => notificationsFor(s, OPS).filter((n) => re.test(n.title));
const ANOTHER = /^Send another truck to|needs more than one truck/;

beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: at('08:00') });
  s.collectionAssignments.forEach((a) => { a.status = 'Cancelled'; });
  s.bags.forEach((b) => { b.legacy = true; });
  s.flights.find((f) => f.code === 'SV 1821').cut_off_at = new Date(at('19:00')).toISOString();
  [BE, TM, OPS] = ['BE-001', 'TM-001', 'OPS-001'].map((id) => s.users.find((u) => u.id === id));
});
afterEach(() => { delete globalThis.window; });

describe('the limit', () => {
  it('an 80-bag truck takes 50; a smaller truck keeps its own size', () => {
    expect(tr.truckHolds({ capacity_bags: 80 })).toBe(50);
    expect(tr.truckHolds({ capacity_bags: 40 })).toBe(40);
    const trucks = [{ id: 'A', capacity_bags: 80 }, { id: 'B', capacity_bags: 60 }];
    expect(choice.bestTruck(trucks, 70)?.id).toBe('B');
  });

  it('loading stops at 50 and the rest waits for the next truck', () => {
    const as = hotel(30); handOver(as); // 60 bags
    const trip = send([as[0]], 1, '10:00');
    expect(trip.expected_count).toBe(50);
    expect(load(trip, as[0], 60, '10:30').ok).toBe(false);
    expect(load(trip, as[0], 50, '10:31')).toMatchObject({ ok: true, bagsLoaded: 50 });
    expect(() => load(trip, as[0], 10, '10:32')).toThrow(/is full/);
    expect(send([as[0]], 2, '10:33').expected_count).toBe(10);
  });

  it('buildings with more than 50 together are refused, and a bigger truck is not suggested', () => {
    const a = hotel(15); const b = hotel(15, 'Other House');
    expect(() => send([a[0], b[0]], 1, '10:00')).toThrow(/holds 50 bags.*have 60.*send two/);
  });
});

describe('a full truck: another one for the area', () => {
  it('tells Ops and Transport once, each with its own message, naming what still waits', () => {
    const a = hotel(25); const b = hotel(3, 'Other House'); handOver([...a, ...b]);
    const trip = send([a[0]], 1, '10:00');
    load(trip, a[0], 50, '10:30');
    for (const list of [toTM(/is full/), toOps(/is full/)]) {
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ severity: 'warning', title: expect.stringMatching(/^TRK-001 is full \(50 bags\): send another truck to /), body: expect.stringContaining('Other House (6)') });
    }
    markNotificationsRead(s, TM);
    expect(toOps(/is full/)[0].unread).toBe(true);
  });

  it('nothing at 48 bags; nothing waiting: it only says the truck is full', () => {
    const a = hotel(24); handOver(a);
    const trip = send([a[0]], 1, '10:00');
    load(trip, a[0], 48, '10:30');
    expect(toOps(/is full/)).toHaveLength(0);
    const late = hotel(1); handOver(late);
    load(trip, a[0], 2, '10:40');
    expect(toOps(/is full/).map((n) => [n.title, n.severity])).toEqual([['TRK-001 is full (50 bags)', 'info']]);
  });

  it('full at 49 when the next traveler has two bags: a traveler is never split', () => {
    const a = hotel(26);
    s.bags.find((b) => b.traveler_id === a[0].traveler_id).withdrawn = true; // 51 bags, one traveler with a single bag
    handOver(a);
    a[0].handed_bag_ids = a[0].handed_bag_ids.slice(1);
    const trip = send([a[0]], 1, '10:00');
    expect(load(trip, a[0], 49, '10:30').ok).toBe(true);
    expect(toOps(/is full \(49 bags\): send another truck/)).toHaveLength(1);
  });
});

describe('an address with more bags than its truck takes', () => {
  it('50 bags at the address: no alert; 52: one message to Transport only, kept up to date', () => {
    hotel(25);
    expect(toTM(ANOTHER)).toHaveLength(0);
    hotel(1);
    expect(toTM(ANOTHER).map((n) => n.title)).toEqual(['Big Hotel needs more than one truck']);
    hotel(4);
    expect(toTM(ANOTHER)).toHaveLength(1);
    expect(toTM(ANOTHER)[0].body).toContain('60 bag(s)');
    expect(toOps(ANOTHER)).toHaveLength(0);
  });

  it('after the first truck it says how many do not fit, and is settled when the second truck is sent', () => {
    const as = hotel(30); handOver(as);
    const trip = send([as[0]], 1, '10:00');
    expect(toTM(ANOTHER)[0]).toMatchObject({ title: 'Send another truck to Big Hotel', body: expect.stringContaining('10 bag(s)'), unread: true });
    expect(toTM(ANOTHER)[0].body).toContain('do not fit on TRK-001');
    load(trip, as[0], 50, '10:30');
    tr.departTrip(s, trip.id, ctx(TM, '10:35'));
    expect(toTM(ANOTHER)).toHaveLength(1);
    expect(toTM(ANOTHER)[0].unread).toBe(true);
    send([as[0]], 2, '10:40');
    expect(toTM(ANOTHER)).toHaveLength(1);
    expect(toTM(ANOTHER)[0].unread).toBe(false);
  });

  it('read already: no repeat for the same bags, a new message when more are added', () => {
    const as = hotel(30); handOver(as);
    const trip = send([as[0]], 1, '10:00');
    markNotificationsRead(s, TM);
    load(trip, as[0], 50, '10:30');
    expect(toTM(ANOTHER)).toHaveLength(1);
    hotel(1);
    expect(toTM(ANOTHER).map((n) => [n.need_truck.bags, n.unread]).sort()).toEqual([[10, false], [12, true]]);
  });

  it('a truck with room that later gets too many travelers: the alert comes when they are verified', () => {
    const as = hotel(20);
    send([as[0]], 1, '09:00');
    expect(toTM(ANOTHER)).toHaveLength(0);
    hotel(8); // 56 bags
    expect(toTM(ANOTHER).map((n) => n.title)).toEqual(['Send another truck to Big Hotel']);
    expect(toTM(ANOTHER)[0].body).toContain('6 bag(s)');
  });
});

describe('the airport truck', () => {
  let WM;
  /** `n` travelers' bags screened at the warehouse, and TRK-001 scanned at the bay. */
  const atBay = (n) => {
    WM = s.users.find((u) => u.id === 'WM-001');
    const mine = new Set(hotel(n).map((a) => a.traveler_id));
    const bags = s.bags.filter((b) => mine.has(b.traveler_id));
    bags.forEach((b) => Object.assign(b, { status: 'Screened', warehouse_id: 'WH-MAKKAH' }));
    const trip = tr.dispatchAirportTrip(s, { warehouseId: 'WH-MAKKAH', driverId: 'DRV-001', truckId: 'TRK-001' }, ctx(TM, '12:00'));
    wh.scanAirportTruck(s, trip.id, { value: 'TRK-001', method: 'HANDHELD' }, ctx(WM, '12:01'));
    return { trip, ids: bags.map((b) => b.id) };
  };
  const put = (trip, ids, counted = ids.length) => wh.loadBagsOntoTruck(s, trip.id, { bagIds: ids, counted }, ctx(WM, '12:05'));

  it('loads 50 and no more; Ops and Transport are told once that another is needed', () => {
    const { trip, ids } = atBay(30);
    expect(trip.expected_count).toBe(50);
    expect(() => put(trip, ids)).toThrow(/at most 50 bags.*leave 10/);
    expect(trip.bag_ids).toHaveLength(0);
    expect(s.exceptions.filter((e) => e.type === 'Count Mismatch')).toHaveLength(0);
    put(trip, ids.slice(0, 48));
    expect(toOps(/Airport truck/)).toHaveLength(0);
    put(trip, ids.slice(48, 50));
    expect(() => put(trip, ids.slice(50, 51))).toThrow(/is full \(50 bags\)/);
    for (const list of [toOps(/^Airport truck/), toTM(/^Airport truck/)]) {
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ title: 'Airport truck TRK-001 is full (50 bags): another one is needed', body: expect.stringContaining('10 bag(s) still wait') });
    }
    wh.takeOffBag(s, trip.id, ids[0], ctx(WM, '12:06'));
    put(trip, ids.slice(50, 51));
    expect(toOps(/^Airport truck/)).toHaveLength(1);
  });

  it('the difference list stays within the limit, and a full truck with nothing waiting only says so', () => {
    const { trip, ids } = atBay(25);
    expect(put(trip, ids, 49).ok).toBe(false);
    wh.loadCheckedBags(s, trip.id, { bagIds: ids.slice(1) }, ctx(WM, '12:06'));
    put(trip, ids.slice(0, 1));
    expect(toOps(/^Airport truck/).map((n) => n.title)).toEqual(['Airport truck TRK-001 is full (50 bags)']);
  });

  it('Dispatch says when one run is not enough', () => {
    const { trip } = atBay(30);
    expect(tt.airportPlan(s, 'WH-MAKKAH', at('12:02'))).toMatchObject({ truck: trip, overCapacity: 50 });
  });
});
