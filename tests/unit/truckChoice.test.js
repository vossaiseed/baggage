/** The right truck: the smallest that fits, never one that is full or on the road, two for a big building (docs/truck-timing-plan.md Phase 3). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import * as av from '../../shared/services/addressVisitService.js';
import * as be from '../../shared/services/backendService.js';
import * as choice from '../../shared/services/truckChoiceService.js';
import * as tr from '../../shared/services/transportService.js';
import * as tt from '../../shared/services/truckTimingService.js';

const at = (hhmm) => new Date(`2026-06-01T${hhmm}:00Z`).getTime();
const hm = (t) => (t == null ? t : new Date(t).toISOString().slice(11, 16));
const WH = 'WH-MAKKAH';
let s; let BE; let CHK; let TM;
const ctx = (user, time) => ({ user, now: at(time) });

/** `n` verified travelers (2 bags each) in one building. */
function hotel(n, building = 'Big Hotel', flight = 'SV 1821') {
  const first = 2990000000 + s.travelers.length;
  const rows = Array.from({ length: n }, (_, i) => ({ id: first + i, name: `Guest ${first + i}` }));
  const csv = (head, f) => [head, ...rows.map(f)].join('\n');
  const c = ctx(BE, '08:00');
  be.importNusukFile(s, csv('nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark', (r) => [r.id, r.name, `Q${r.id}`, flight, building, '1', '', 'Aziziyah', '', ''].join()), c);
  be.importAirlineFile(s, csv('booking_ref,passport,name,flight,boarding_pass_no', (r) => [`Z${r.id}`, `Q${r.id}`, r.name, flight, `BP${r.id}`].join()), c);
  be.importHajjMissionFile(s, csv('passport,name,group_no', (r) => [`Q${r.id}`, r.name, 'G1'].join()), c);
  return rows.map((r) => {
    const t = s.travelers.find((x) => x.passport === `Q${r.id}`);
    be.matchAndVerify(s, t.id, c);
    return s.collectionAssignments.find((a) => a.traveler_id === t.id);
  });
}
const arrive = (as, time) => av.arriveAtAddress(s, as.map((a) => a.id), {}, ctx(CHK, time));
/** Check-in's work, put straight into the records: these bags are handed over. */
const handOver = (as) => as.forEach((a) => {
  const bags = s.bags.filter((b) => b.traveler_id === a.traveler_id);
  bags.forEach((b) => { b.status = 'Checked-in'; });
  Object.assign(a, { status: 'Handed to Transport', handed_bag_ids: bags.map((b) => b.id), handed_at: new Date(at('10:00')).toISOString() });
});
const key = (a) => tt.buildingKey(s.residences.find((r) => r.id === a.residence_id));
const pick = (a, time) => {
  const c = choice.truckPlan(s, TM, at(time)).get(typeof a === 'string' ? a : key(a));
  return c && { trucks: c.picks.map((p) => p.truck.id), free: c.picks.map((p) => p.free), short: c.short, next: c.next && [c.next.truck.id, hm(c.next.at)] };
};
const send = (as, truck, time) => tr.dispatchCollectionTrip(s, { residenceIds: as.map((a) => a.residence_id), driverId: `DRV-00${truck}`, truckId: `TRK-00${truck}` }, ctx(TM, time));
const sizes = (...n) => s.trucks.forEach((t, i) => { t.capacity_bags = n[i]; });
const stop = (a) => tr.dispatchableStops(s, TM, { now: at('10:00') }).find((r) => r.residenceIds.includes(a.residence_id));

beforeEach(() => {
  globalThis.window = /** @type {any} */ ({ CHECKIN_CONFIG: { minutesPerVisit: 10 } });
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: at('08:00') });
  s.collectionAssignments.forEach((a) => { a.status = 'Cancelled'; });
  s.bags.forEach((b) => { b.legacy = true; });
  s.flights.find((f) => f.code === 'SV 1821').cut_off_at = new Date(at('19:00')).toISOString();
  [BE, CHK, TM] = ['BE-001', 'CHK-001', 'TM-001'].map((id) => s.users.find((u) => u.id === id));
  sizes(20, 12, 8);
});
afterEach(() => { delete globalThis.window; });

describe('which truck', () => {
  it('the smallest that takes every bag, and never the same truck for two buildings at once', () => {
    const a = hotel(5); const b = hotel(3, 'Small House'); // 10 and 6 bags
    arrive(a, '10:00'); arrive(b, '10:00');
    expect(pick(a[0], '10:00')).toMatchObject({ trucks: ['TRK-002'], free: [true], short: 0 });
    expect(pick(b[0], '10:00')).toMatchObject({ trucks: ['TRK-003'], free: [true], short: 0 });
    const c = hotel(1, 'Third House'); arrive(c, '10:00');
    const all = [a, b, c].map((x) => pick(x[0], '10:00').trucks[0]);
    expect(new Set(all).size).toBe(3);
  });

  it('two trucks when one cannot hold them all; what is still missing is said', () => {
    const as = hotel(13); arrive(as, '10:00'); // 26 bags
    expect(pick(as[0], '11:00')).toMatchObject({ trucks: ['TRK-001', 'TRK-003'], short: 0 });
    s.trucks[2].status = 'Off duty';
    expect(pick(as[0], '11:00')).toMatchObject({ trucks: ['TRK-001', 'TRK-002'], short: 0 });
    s.trucks[1].status = 'Off duty';
    expect(pick(as[0], '11:00')).toMatchObject({ trucks: ['TRK-001'], short: 6 });
    s.drivers.forEach((d) => { d.status = 'Off duty'; });
    expect(pick(as[0], '11:00')).toMatchObject({ trucks: [], short: 26, next: null });
  });

  it('a truck on the road or still full is not suggested as free; the app says when it is back', () => {
    s.trucks.slice(1).forEach((t) => { t.status = 'Off duty'; });
    const a = hotel(2); const b = hotel(2, 'Other House');
    handOver(a); handOver(b);
    const trip = send([a[0]], 1, '10:00');
    expect(pick(b[0], '10:05')).toEqual({ trucks: [], free: [], short: 4, next: ['TRK-001', '11:07'] }); // there 10:25, 7 min loading, 25 min back, 10 min to unload
    tr.loadStop(s, trip.id, a[0].residence_id, { presented: 4 }, ctx(TM, '10:30'));
    tr.departTrip(s, trip.id, ctx(TM, '10:32'));
    tr.arriveAtWarehouse(s, trip.id, ctx(TM, '10:57'));
    expect(pick(b[0], '10:58')).toMatchObject({ trucks: [], next: ['TRK-001', '11:07'] });
    expect(pick(b[0], '11:30').free).toEqual([false]); // overdue at the gate: still not here to be sent
  });

  it('after an airport run the return drive counts', () => {
    const a = hotel(2); handOver(a);
    s.trucks.slice(1).forEach((t) => { t.status = 'Off duty'; });
    s.trips.push({ id: 'TRIP-A', type: 'Airport', status: 'Arrived', truck_id: 'TRK-001', driver_id: 'DRV-001', warehouse_id: WH, bag_ids: [], stops: [], residence_ids: [], dispatched_at: new Date(at('07:00')).toISOString(), offload: { completed_at: new Date(at('10:00')).toISOString() } });
    expect(pick(a[0], '10:30')).toMatchObject({ trucks: [], next: ['TRK-001', '12:00'] });
    expect(pick(a[0], '12:00')).toMatchObject({ trucks: ['TRK-001'], free: [true] });
  });

  it('the airport truck is kept apart from the collection trucks', () => {
    const a = hotel(4); handOver(a);
    const trip = send([a[0]], 2, '10:00');
    tr.loadStop(s, trip.id, a[0].residence_id, { presented: 8 }, ctx(TM, '10:30'));
    tr.departTrip(s, trip.id, ctx(TM, '10:30'));
    const b = hotel(3, 'Other House'); handOver(b);
    const run = pick(WH, '10:50'); const house = pick(b[0], '10:50');
    expect([run.trucks.length, house.trucks.length]).toEqual([1, 1]);
    expect(run.trucks[0]).not.toBe(house.trucks[0]);
  });
});

describe('a building bigger than the truck', () => {
  it('loads the travelers who fit, keeps the building on the list, and the second truck takes the rest', () => {
    const as = hotel(13); handOver(as); // 26 bags
    const first = send([as[0]], 1, '10:00');
    expect(first.expected_count).toBe(20);
    expect(stop(as[0]).bags).toMatchObject({ outstanding: 26, toSend: 6 });
    const second = send([as[5]], 3, '10:05');
    expect(second.expected_count).toBe(6);
    expect(stop(as[0])).toBeUndefined();
    expect(() => send([as[0]], 2, '10:06')).toThrow(/already on trip/);

    expect(tr.tripStop(s, first.stops[0], { now: at('10:25') })).toMatchObject({ tooMany: 6, needTruck: 0 });
    expect(tr.loadStop(s, first.id, as[0].residence_id, { presented: 26 }, ctx(TM, '10:25'))).toMatchObject({ ok: false, expected: 20 });
    expect(tr.loadStop(s, first.id, as[0].residence_id, { presented: 20 }, ctx(TM, '10:26'))).toMatchObject({ ok: true, bagsLoaded: 20 });
    expect(new Set(s.bags.filter((b) => first.bag_ids.includes(b.id)).map((b) => b.traveler_id)).size).toBe(10); // whole travelers
    expect(tr.tripStop(s, first.stops[0], { now: at('10:27') }).leftBehind).toBe(0);
    expect(() => tr.loadStop(s, first.id, as[0].residence_id, { presented: 6 }, ctx(TM, '10:27'))).toThrow(/is full\. 6 bag/);
    const skipped = () => s.exceptions.filter((e) => e.type === 'Pickup Skipped').length;
    const before = skipped();
    tr.departTrip(s, first.id, ctx(TM, '10:30'));
    expect(skipped()).toBe(before); // the other truck takes them: nothing was left behind
    expect(tr.loadStop(s, second.id, as[0].residence_id, { presented: 6 }, ctx(TM, '10:35'))).toMatchObject({ ok: true, bagsLoaded: 6 });
    expect(s.bags.filter((b) => as.some((a) => a.traveler_id === b.traveler_id)).every((b) => b.collection_trip_id)).toBe(true);
  });

  it('with no second truck, Ops is told what did not fit and the building is back on the list', () => {
    const as = hotel(13); handOver(as);
    const trip = send([as[0]], 1, '10:00');
    tr.loadStop(s, trip.id, as[0].residence_id, { presented: 20 }, ctx(TM, '10:26'));
    tr.departTrip(s, trip.id, ctx(TM, '10:30'));
    expect(s.exceptions.at(-1).notes).toMatch(/6 more did not fit/);
    expect(stop(as[0]).bags.toSend).toBe(6);
  });

  it('several buildings must fit together; a loaded truck is not swapped for a smaller one; a truck needs a real size', () => {
    const a = hotel(4); const b = hotel(4, 'Other House'); handOver(a);
    expect(() => send([a[0], b[0]], 2, '10:00')).toThrow(/holds 12 bags and these 2 buildings have 16/);
    const trip = send([a[0], b[0]], 1, '10:00');
    s.trucks[2].capacity_bags = 7;
    tr.loadStop(s, trip.id, a[0].residence_id, { presented: 8 }, ctx(TM, '10:25'));
    expect(() => tr.rerouteTrip(s, trip.id, { reason: 'Breakdown', newTruckId: 'TRK-003' }, ctx(TM, '10:30'))).toThrow(/8 bags are on board/);
    for (const capacity_bags of ['0', '-5', '7.5', 'x']) expect(() => tr.createTruck(s, { plate_no: 'AB 12', capacity_bags }, ctx(TM, '10:30'))).toThrow(/how many bags/);
    expect(tr.createTruck(s, { plate_no: 'AB 12', capacity_bags: '' }, ctx(TM, '10:30')).capacity_bags).toBe(80);
  });
});

describe('changing the size of a truck', () => {
  it('counts at once for the suggestion and the load, never below what is on board, and only for Transport', () => {
    const as = hotel(5); handOver(as); // 10 bags
    expect(pick(as[0], '10:00').trucks).toEqual(['TRK-002']);
    tr.setTruckCapacity(s, 'TRK-003', '10', ctx(TM, '10:00'));
    expect(pick(as[0], '10:00').trucks).toEqual(['TRK-003']);
    const trip = send([as[0]], 3, '10:00');
    tr.setTruckCapacity(s, 'TRK-003', 6, ctx(TM, '10:05')); // on its way: the rest goes back on the list
    expect(stop(as[0]).bags.toSend).toBe(4);
    tr.loadStop(s, trip.id, as[0].residence_id, { presented: 6 }, ctx(TM, '10:25'));
    expect(() => tr.setTruckCapacity(s, 'TRK-003', 5, ctx(TM, '10:26'))).toThrow(/6 bags on board/);
    tr.departTrip(s, trip.id, ctx(TM, '10:30')); tr.arriveAtWarehouse(s, trip.id, ctx(TM, '10:55'));
    expect(() => tr.setTruckCapacity(s, 'TRK-003', 5, ctx(TM, '10:56'))).toThrow(/6 bags on board/); // at the gate, still full
    for (const bad of ['', '0', '-1', '7.5', 'x']) expect(() => tr.setTruckCapacity(s, 'TRK-001', bad, ctx(TM, '11:00'))).toThrow(/how many bags/);
    expect(() => tr.setTruckCapacity(s, 'TRK-001', 90, ctx(CHK, '11:00'))).toThrow(/not allowed/);
    expect(s.auditLog.filter((a) => a.action === 'truck.capacity')).toHaveLength(2);
  });
});

describe('several buildings on one truck', () => {
  it('visits them as they become ready, picks a truck for all, and advises a second when bags would wait', () => {
    const slow = hotel(5, 'Slow House'); const quick = hotel(1, 'Quick House');
    handOver(quick); arrive(slow, '10:00'); // ready 10:50
    const run = (time) => choice.planRun(s, TM, [slow[0].residence_id, quick[0].residence_id], at(time));
    expect(run('10:00').stops.map((x) => [x.name, x.bags, hm(x.eta)])).toEqual([['Quick House', 2, '10:25'], ['Slow House', 10, '10:41']]);
    expect(run('10:00')).toMatchObject({ bags: 12, truck: { id: 'TRK-002' }, better: [] });
    expect(run('10:00').residenceIds).toEqual([quick[0].residence_id, slow[0].residence_id]);

    const big = hotel(4, 'Aaa House'); handOver(big); sizes(80, 80, 60);
    const both = choice.planRun(s, TM, [big[0].residence_id, quick[0].residence_id], at('10:30'));
    expect(both.better).toEqual([{ name: expect.any(String), minutes: expect.any(Number) }]);
    expect(both.truck.id).toBe('TRK-003');
  });
});
