/** Everyone at the same address is one stop: matching, the three group taps, and what they must never do. */
import { beforeEach, describe, expect, it } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import { PermissionError } from '../../shared/rbac.js';
import { addressKey, residenceOrder } from '../../shared/address.js';
import * as av from '../../shared/services/addressVisitService.js';
import * as ck from '../../shared/services/checkinService.js';
import * as be from '../../shared/services/backendService.js';
import * as desk from '../../shared/services/checkinDeskService.js';
import * as tr from '../../shared/services/transportService.js';
import { notificationsFor } from '../../shared/services/notify.js';
import { areaStaff, schedule } from './helpers.js';

const NOW = new Date('2026-06-01T08:00:00Z').getTime();
const MIN = 60e3;
let s; let BE; let CHK; let TM;
const ctx = (user, min = 0) => ({ user, now: NOW + min * MIN });
const NAMES = ['Al-Safwa Hotel', 'Al Safwa  Hotel', 'AL-SAFWA HOTEL', 'al.safwa hotel'];
const PHONE = '+966500000099';

/** Import and verify `people` = [{ flight, building?, district?, phone? }] through the real files. Returns their visits. */
function guests(people) {
  const rows = people.map((p, i) => ({ id: 2990000000 + i, name: `Guest ${String.fromCharCode(65 + i)}`, pass: `Q${1000000 + i}`, building: NAMES[i % 4], district: 'Aziziyah', phone: PHONE, ...p }));
  const csv = (head, f) => [head, ...rows.map(f)].join('\n');
  be.importNusukFile(s, csv('nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark', (r) => [r.id, r.name, r.pass, r.flight, r.building, 500 + (r.id % 100), '', r.district, r.phone, ''].join()), ctx(BE));
  be.importAirlineFile(s, csv('booking_ref,passport,name,flight,boarding_pass_no', (r) => [`Z${r.id}`, r.pass, r.name, r.flight, `BP${r.id}`].join()), ctx(BE));
  be.importHajjMissionFile(s, csv('passport,name,group_no', (r) => [r.pass, r.name, 'G1'].join()), ctx(BE));
  return rows.map((r) => {
    const t = s.travelers.find((x) => x.passport === r.pass);
    be.matchAndVerify(s, t.id, ctx(BE));
    return s.collectionAssignments.find((a) => a.traveler_id === t.id);
  });
}
const many = (n, flight = 'SV 1821') => guests(Array.from({ length: n }, () => ({ flight })));
const ids = (as) => as.map((a) => a.id);
/** The truck stops these visits belong to. */
const stopsOf = (as) => tr.pickupStops(s, TM, { now: NOW }).filter((x) => as.some((a) => x.residenceIds.includes(a.residence_id)));
const statuses = (as) => as.map((a) => a.status);
function checkIn(a, min = 0) {
  const c = ctx(CHK, min);
  const t = s.travelers.find((x) => x.id === a.traveler_id);
  ck.confirmIdentity(s, a.id, { nusukId: t.nusuk_id, last4: t.passport.slice(-4), photoOk: true }, c); if (ck.boardingPassOf(t)) ck.handBoardingPass(s, a.id, { value: ck.boardingPassOf(t), method: 'MANUAL' }, c);
  const bags = ck.activeBags(s, a);
  ck.checkBagCount(s, a.id, { presented: bags.length }, c);
  ck.recordWeights(s, a.id, Object.fromEntries(bags.map((b) => [b.id, 15])), c);
  for (const b of bags) ck.scanTag(s, a.id, b.id, { value: b.airline_tag_no, method: 'HANDHELD' }, c);
  ck.completeCheckin(s, a.id, c);
}

beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: NOW });
  [BE, CHK, TM] = ['BE-001', 'CHK-001', 'TM-001'].map((id) => s.users.find((u) => u.id === id));
});

describe('which addresses are the same', () => {
  const r = (over = {}) => ({ building: 'Al-Safwa Hotel', district: 'Aziziyah', collection_area_id: 'A', flat_no: '1', ...over });
  it('capitals, spaces and punctuation do not matter; neither do flat and street', () => {
    for (const building of NAMES) expect(addressKey(r({ building, flat_no: '99', street: 'x' }))).toBe(addressKey(r()));
    expect(addressKey(r({ building: 'فندق الصفوة' }))).toBe(addressKey(r({ building: 'فندق  الصفوة ' })));
  });
  it('another building, number, spelling, district or area is another address; no building is never grouped', () => {
    for (const over of [{ building: 'Al-Safwah Hotel' }, { building: 'Al-Safwa Hotel 2' }, { district: 'Shisha' }, { collection_area_id: 'B' }]) expect(addressKey(r(over))).not.toBe(addressKey(r()));
    for (const building of ['', '  ', '-', null, undefined]) expect(addressKey(r({ building }))).toBeNull();
    expect(addressKey(null)).toBeNull();
  });
});

describe('one tap for everyone', () => {
  it('residence order: district, building, then flat (numbers in order), finished stops last; route order untouched', () => {
    const as = guests([{ flight: 'SV 1821', building: 'Zamzam Tower' }, { flight: 'SV 1821', building: 'Al Noor' }, { flight: 'SV 1821', building: 'zamzam tower' }, { flight: 'SV 1821', building: 'Hilton' }]);
    const res = (a) => s.residences.find((r) => r.id === a.residence_id);
    ['10', '3', '2', '1'].forEach((flat, n) => { res(as[n]).flat_no = flat; });
    const items = ck.flightCustomers(s, CHK, 'FLT-SV-1821', { now: NOW }).items;
    const mine = (stops) => stops.filter((x) => x.items.some((i) => as.some((a) => a.id === i.assignment.id)));
    // Al Noor, Hilton, then Zamzam Tower (two spellings, one stop), whose flats come 2 then 10
    expect(mine(av.addressStops(items, { order: 'residence' })).map((x) => x.items.map((i) => res(i.assignment).flat_no))).toEqual([['3'], ['1'], ['2', '10']]);
    // the district comes before the building; an address with no building name comes last
    const r = (district, building, flat_no = '1') => ({ collection_area_id: 'A1', district, building, flat_no });
    expect([r('Aziziyah', 'Al Noor'), r('', ''), r('Ajyad', 'Zamzam'), r('ajyad', 'zamzam', '10'), r('Ajyad', 'Zamzam', '9')].sort(residenceOrder).map((x) => `${x.district}/${x.building}/${x.flat_no}`))
      .toEqual(['Ajyad/Zamzam/1', 'Ajyad/Zamzam/9', 'ajyad/zamzam/10', 'Aziziyah/Al Noor/1', '//1']);
    expect(av.addressStops(items).map((x) => x.key)).toEqual(av.addressStops(items, { order: 'route' }).map((x) => x.key)); // route stays the default
    const all = av.addressStops(items, { order: 'residence' });
    expect(all.map((x) => x.number)).toEqual(all.map((_, n) => n + 1));
    const firstDone = all.findIndex((x) => x.finished);
    if (firstDone >= 0) expect(all.slice(firstDone).every((x) => x.finished)).toBe(true); // finished stops still sink
  });
  it('ten travelers in one hotel: two confirmations, each visit with its own times and one location', () => {
    const as = many(10);
    const stop = av.addressStops(ck.flightCustomers(s, CHK, 'FLT-SV-1821', { now: NOW }).items).find((x) => x.items.length === 10 || x.items.length === 11);
    expect(stop).toMatchObject({ onTheWay: 0, finished: false });
    expect(av.startRouteAtAddress(s, ids(as), {}, ctx(CHK)).done).toHaveLength(10);
    expect(new Set(statuses(as))).toEqual(new Set(['En Route']));
    av.arriveAtAddress(s, ids(as), { gps: { lat: 21.4, lng: 39.8 } }, ctx(CHK, 5));
    for (const a of as) {
      expect(a).toMatchObject({ status: 'Arrived', gps: { lat: 21.4, lng: 39.8 }, arrived_at: new Date(NOW + 5 * MIN).toISOString() });
      expect(s.auditLog.filter((e) => e.entity_id === a.id && e.action === 'assignment.arrived')).toHaveLength(1);
      // nothing about the person or the bags was confirmed
      expect(a.identity?.verified).toBeFalsy();
      expect(a.count_check).toBeFalsy();
      expect(ck.activeBags(s, a).every((b) => b.weight_kg == null && !b.airline_scanned && b.status === 'Tag Assigned')).toBe(true);
    }
    expect(s.scanEvents.filter((e) => ids(as).includes(e.assignment_id))).toEqual([]);
  });
  it('a shared phone gets one SMS; every traveler still gets their own notice', () => {
    const as = guests([{ flight: 'SV 1821' }, { flight: 'SV 1821' }, { flight: 'SV 1821', phone: '+966500000111' }]);
    const from = s.notifications.length;
    av.startRouteAtAddress(s, ids(as), {}, ctx(CHK));
    const sent = s.notifications.slice(from);
    expect(sent.filter((n) => n.channel === 'sms')).toHaveLength(2);
    expect(sent.filter((n) => n.channel !== 'sms').map((n) => n.traveler_id).sort()).toEqual(as.map((a) => a.traveler_id).sort());
  });
  it('arriving also takes someone whose route was never started, and does not say "on the way"', () => {
    const as = many(3);
    ck.startRoute(s, as[0].id, {}, ctx(CHK));
    const from = s.notifications.length;
    av.arriveAtAddress(s, ids(as), {}, ctx(CHK, 5));
    expect(statuses(as)).toEqual(['Arrived', 'Arrived', 'Arrived']);
    expect(as[1].route_started_at).toBe(as[1].arrived_at);
    expect(s.notifications.slice(from).map((n) => n.title)).toEqual(['Your collector is at your building', 'Your collector is at your building']);
  });
  it('absent people are not swept in; someone already moved is skipped and named; nobody left is refused', () => {
    const as = many(3);
    av.arriveAtAddress(s, ids(as).slice(0, 2), {}, ctx(CHK));
    ck.markAbsent(s, as[1].id, ctx(CHK));
    const r = av.arriveAtAddress(s, ids(as), {}, ctx(CHK));
    expect(ids(r.done)).toEqual([as[2].id]);
    expect(r.skipped.map((x) => x.status).sort()).toEqual(['Arrived', 'Traveler Absent']);
    expect(statuses(as)).toEqual(['Arrived', 'Traveler Absent', 'Arrived']);
    expect(() => av.arriveAtAddress(s, ids(as), {}, ctx(CHK))).toThrowError(/Already done/);
    expect(() => av.arriveAtAddress(s, [], {}, ctx(CHK))).toThrowError(/Tick at least one/);
  });
  it('another address is refused as a whole: nobody is moved', () => {
    const as = guests([{ flight: 'SV 1821' }, { flight: 'SV 1821', building: 'Other House' }]);
    expect(() => av.arriveAtAddress(s, ids(as), {}, ctx(CHK))).toThrowError(/same address/);
    expect(statuses(as)).toEqual(['Assigned', 'Assigned']);
  });
  it('offers another flight of the same airline, marked; never another airline or a cancelled flight', () => {
    schedule(s, [{ code: 'SV 1830' }, { code: 'SV 1840' }], NOW); // flights the seed does not have: Ops uploads them first
    const as = guests([{ flight: 'SV 1821' }, { flight: 'SV 1830' }, { flight: 'GA 981' }, { flight: 'SV 1840' }]);
    s.flights.find((f) => f.code === 'SV 1840').status = 'Cancelled';
    const g = av.addressGroup(s, CHK, as[0].id).visits.filter((v) => ids(as).includes(v.assignment.id));
    expect(g.map((v) => [v.flight.code, v.sameFlight])).toEqual([['SV 1821', true], ['SV 1830', false]]);
  });
  it('only the Check-in Staff of the area may do it', () => {
    const as = many(2);
    const { CHK2 } = areaStaff(s); // Al-Awali
    for (const u of [BE, TM, CHK2]) {
      for (const fn of [av.startRouteAtAddress, av.arriveAtAddress]) expect(() => fn(s, ids(as), {}, ctx(u))).toThrow(PermissionError);
      expect(() => av.handOverAtAddress(s, ids(as), ctx(u))).toThrow(PermissionError);
    }
    expect(statuses(as)).toEqual(['Assigned', 'Assigned']);
  });
  it('one hand-over: only finished check-ins, Transport told once with the total; the rest follow later', () => {
    const as = many(3);
    av.arriveAtAddress(s, ids(as), {}, ctx(CHK));
    checkIn(as[0]);
    expect(av.nextAtAddress(s, CHK, as[0].id).assignment.id).toBe(as[1].id);
    checkIn(as[1]);
    const told = () => s.notifications.filter((n) => n.roles.includes('transport_manager') && /ready at/.test(n.title));
    const before = told().length;
    const r = av.handOverAtAddress(s, ids(as), ctx(CHK));
    expect(r).toMatchObject({ bags: 4, skipped: [{ id: as[2].id, status: 'Arrived' }] });
    expect(told().length).toBe(before + 1);
    expect(told().at(-1).title).toMatch(/^4 bag/);
    expect(statuses(as)).toEqual(['Handed to Transport', 'Handed to Transport', 'Arrived']);
    expect(stopsOf(as)).toMatchObject([{ readiness: 'Ready', bags: { handedOver: 4, total: 8 } }]); // one truck stop, with the seed's own guest there
    checkIn(as[2]);
    expect(av.nextAtAddress(s, CHK, as[2].id)).toBeNull();
    expect(av.handOverAtAddress(s, [as[2].id], ctx(CHK)).bags).toBe(2);
  });
});

describe('the Backend desk is not misled', () => {
  it('ten visits of ten minutes measure as ten minutes, not fifty-five — also with one hand-over at the end', () => {
    const as = many(10);
    av.startRouteAtAddress(s, ids(as), {}, ctx(CHK));
    av.arriveAtAddress(s, ids(as), {}, ctx(CHK));
    as.forEach((a, i) => checkIn(a, (i + 1) * 10));
    av.handOverAtAddress(s, ids(as), ctx(CHK, 101));
    expect(ck.visitMinutes(s, NOW + 102 * MIN)).toEqual({ minutes: 10, measured: true });
  });
  it('people in the queue are not "stuck" while their collector is working at that address', () => {
    const as = many(3);
    av.arriveAtAddress(s, ids(as), {}, ctx(CHK));
    checkIn(as[0], 40);
    const at = (min) => desk.deskTraveler(s, BE, as[2].traveler_id, { now: NOW + min * MIN });
    expect(at(50)).toMatchObject({ stuck: false, quietMinutes: 10 });
    expect(at(85).stuck).toBe(true); // 45 minutes after the last step anywhere here
  });
  it('one waiting collector counts once, and the person being checked in is listed first', () => {
    const as = many(3);
    av.arriveAtAddress(s, ids(as), {}, ctx(CHK));
    for (const a of as) s.travelers.find((t) => t.id === a.traveler_id).boarding_pass_verified = true;
    const last = as[2];
    ck.confirmIdentity(s, last.id, { nusukId: s.travelers.find((t) => t.id === last.traveler_id).nusuk_id, last4: s.travelers.find((t) => t.id === last.traveler_id).passport.slice(-4), photoOk: true }, ctx(CHK)); if (ck.boardingPassOf(s.travelers.find((t) => t.id === last.traveler_id))) ck.handBoardingPass(s, last.id, { value: ck.boardingPassOf(s.travelers.find((t) => t.id === last.traveler_id)), method: 'MANUAL' }, ctx(CHK));
    ck.checkBagCount(s, last.id, { presented: 3 }, ctx(CHK));
    ck.requestDamagedTag(s, ck.activeBags(s, as[0])[0].id, 'torn', ctx(CHK));
    expect(desk.deskSummary(s, BE, { now: NOW }).collectorWaiting).toBe(1);
    const needs = desk.deskFlight(s, BE, 'FLT-SV-1821', { now: NOW }).groups[0];
    expect(needs.items[0].traveler.id).toBe(last.traveler_id);
  });
});

describe('"Pickup verified": one message per building', () => {
  const told = () => s.notifications.filter((n) => /^Pickup verified/.test(n.title) && /hotel/i.test(n.title) && /message/i.test(n.title));
  const verify = (people) => guests(people.map((p, i) => ({ flight: 'SV 1821', building: ['Message Hotel', 'MESSAGE-HOTEL'][i % 2], ...p })));
  const late = { id: 2990000900, name: 'Late Guest', pass: 'Q9000000' };

  it('ten travelers are one message with the total, back at the top of the bell', () => {
    verify([...Array.from({ length: 9 }, () => ({})), { flight: 'PK 760' }]);
    expect(told()).toHaveLength(1);
    expect(told()[0].body).toBe('20 bag(s) for 10 travelers at MESSAGE-HOTEL, Aziziyah. Flight SV 1821 · 1 Jun, PK 760 · 2 Jun.');
    expect(told()[0].unread).toBe(true);
    told()[0].at = new Date(NOW + MIN).toISOString();
    expect(notificationsFor(s, TM)[0].id).toBe(told()[0].id);
  });
  it('one traveler is named, and another building has its own message', () => {
    verify([{}, { building: 'Message Hotel 2' }]);
    expect(told().map((n) => n.body)).toEqual([
      '2 bag(s) for Guest A at Message Hotel, Aziziyah. Flight SV 1821 · 1 Jun.', '2 bag(s) for Guest B at Message Hotel 2, Aziziyah. Flight SV 1821 · 1 Jun.']);
  });
  it('a new message once the first was read, counting only the newcomer', () => {
    verify([{}, {}]);
    told()[0].unread = false;
    verify([late]);
    expect(told()).toHaveLength(2);
    expect(told()[1].body).toMatch(/^2 bag\(s\) for Late Guest/);
  });
  it('a new message once a truck was sent there', () => {
    const as = verify([{}, {}]);
    tr.dispatchCollectionTrip(s, { residenceIds: [as[0].residence_id], driverId: 'DRV-001', truckId: 'TRK-001' }, ctx(TM));
    verify([late]);
    expect(told()).toHaveLength(2);
  });
});

describe('the truck: one stop and one count per building', () => {
  /** The seed's own guest lives in the Al-Safwa Hotel, so these tests use a hotel of their own. */
  const hotel = (n) => guests(Array.from({ length: n }, (_, i) => ({ flight: 'SV 1821', building: ['Truck Hotel', 'TRUCK  HOTEL', 'truck-hotel'][i % 3] })));
  const send = (as, n = 1) => tr.dispatchCollectionTrip(s, { residenceIds: as.map((a) => a.residence_id), driverId: `DRV-00${n}`, truckId: `TRK-00${n}` }, ctx(TM));
  const load = (trip, a, presented) => tr.loadStop(s, trip.id, a.residence_id, { presented }, ctx(TM));
  const skipped = () => s.exceptions.filter((e) => e.type === 'Pickup Skipped');
  const onTruck = () => s.bags.filter((b) => b.status === 'Loaded to Collection Truck').length;
  function handOver(as) {
    av.arriveAtAddress(s, ids(as), {}, ctx(CHK));
    as.forEach((a) => checkIn(a));
    av.handOverAtAddress(s, ids(as), ctx(CHK));
  }

  it('10 travelers are 1 stop and 1 count; a wrong count loads nothing', () => {
    const as = hotel(10);
    expect(stopsOf(as)).toHaveLength(1);
    const trip = send(as);
    expect(trip.stops).toHaveLength(1);
    expect(trip).toMatchObject({ expected_count: 20 });
    expect(trip.residence_ids).toHaveLength(10);
    handOver(as);
    expect(load(trip, as[7], 19)).toMatchObject({ ok: false, code: 'COUNT_MISMATCH', expected: 20 });
    expect(onTruck()).toBe(0);
    expect(s.exceptions.filter((e) => e.type === 'Count Mismatch')).toHaveLength(1);
    expect(load(trip, as[3], 20)).toMatchObject({ ok: true, bagsLoaded: 20 }); // any of them names the building
    expect(onTruck()).toBe(20);
    expect(stopsOf(as)[0].readiness).toBe('Collected');
    tr.departTrip(s, trip.id, ctx(TM));
    expect(skipped()).toHaveLength(0);
  });

  it('naming one traveler sends the truck for the whole building, and a second truck is refused', () => {
    const as = hotel(3);
    const trip = send([as[1]]);
    expect(trip.residence_ids).toHaveLength(3);
    expect(() => send([as[2]], 2)).toThrow(/already on trip/);
  });

  it('a different hotel is a different stop; no building name is never grouped', () => {
    const as = guests([{ flight: 'SV 1821', building: 'Truck Hotel' }, { flight: 'SV 1821', building: 'Other Hotel' }, { flight: 'SV 1821', building: 'Truck Hotel' }, { flight: 'SV 1821', building: 'Truck Hotel' }]);
    expect(stopsOf(as)).toHaveLength(2);
    for (const a of as.slice(2)) s.residences.find((r) => r.id === a.residence_id).building = '';
    expect(stopsOf(as)).toHaveLength(4);
    expect(send(as).stops).toHaveLength(4);
  });

  it('partly ready: loads what is handed over, then counts only the new bags at the same stop', () => {
    const as = hotel(3);
    const trip = send(as);
    handOver(as.slice(0, 1));
    expect(load(trip, as[0], 2).ok).toBe(true);
    expect(() => load(trip, as[0], 2)).toThrow(/already been loaded/);
    handOver(as.slice(1, 2));
    expect(load(trip, as[0], 4)).toMatchObject({ ok: false, expected: 2 }); // the first two are on the truck already
    expect(load(trip, as[0], 2)).toMatchObject({ ok: true, bagsLoaded: 2 });
    expect(trip.stops[0]).toMatchObject({ status: 'Collected', loaded_count: 4, presented: 4 });
    expect(trip.bag_ids).toHaveLength(4);
  });

  it('bags checked in but not handed over are not in the count', () => {
    const as = hotel(2);
    const trip = send(as);
    handOver(as.slice(0, 1));
    av.arriveAtAddress(s, [as[1].id], {}, ctx(CHK));
    checkIn(as[1]);
    expect(stopsOf(as)[0].bags).toMatchObject({ checkedIn: 4, handedOver: 2, outstanding: 4 });
    expect(load(trip, as[0], 2).ok).toBe(true);
  });

  it('leaving with part of a building tells Ops once and offers the rest to the next truck at once', () => {
    const as = hotel(3);
    const trip = send(as);
    handOver(as.slice(0, 1));
    load(trip, as[0], 2);
    expect(tr.dispatchableStops(s, TM, { now: NOW }).some((x) => x.residenceIds.includes(as[1].residence_id))).toBe(false);
    tr.departTrip(s, trip.id, ctx(TM));
    expect(skipped()).toHaveLength(1);
    expect(skipped()[0].notes).toMatch(/with 2 bag\(s\); 4 more/);
    const second = send([as[0]], 2);
    expect(second.expected_count).toBe(4);
    handOver(as.slice(1));
    expect(load(second, as[2], 4).ok).toBe(true);
    expect(trip.bag_ids).toHaveLength(2);
  });

  it('a wrong second count does not lose the first load, also when the rest is given up', () => {
    const as = hotel(2);
    const trip = send(as);
    handOver(as.slice(0, 1));
    load(trip, as[0], 2);
    handOver(as.slice(1));
    load(trip, as[0], 1);
    expect(trip.stops[0]).toMatchObject({ status: 'Mismatch', loaded_count: 2 });
    tr.departTrip(s, trip.id, ctx(TM));
    expect(tr.stopLoaded(trip.stops[0])).toBe(true);
    expect(skipped()).toHaveLength(1);
    expect(skipped()[0].notes).toMatch(/with 2 bag\(s\) but without the rest/);
    expect(s.notifications.at(-1).body).toMatch(/2 bag\(s\) from 1 building/);
  });

  it('someone absent or cancelled does not keep the building open, nor block the others', () => {
    const as = hotel(3);
    as[2].status = 'Traveler Absent';
    expect(stopsOf(as)[0]).toMatchObject({ readiness: 'Verified', bags: { outstanding: 4 } });
    const trip = send(as);
    handOver(as.slice(0, 2));
    load(trip, as[0], 4);
    expect(stopsOf(as)[0].readiness).toBe('Collected');
    tr.departTrip(s, trip.id, ctx(TM));
    expect(skipped()).toHaveLength(0);
    as[2].status = 'Assigned'; // visit again
    expect(stopsOf(as)[0]).toMatchObject({ readiness: 'Verified', openTrip: null });
    for (const a of as) a.status = 'Cancelled';
    expect(['Blocked', 'Collected']).toContain(stopsOf(as)[0].readiness);
  });

  it('a traveler verified after the truck was sent is part of the same stop', () => {
    const as = hotel(1);
    const trip = send(as);
    const late = guests([{ flight: 'SV 1821', building: 'TRUCK-HOTEL', id: 2990000900, name: 'Late Guest', pass: 'Q9000000' }]);
    expect(stopsOf(late)[0].openTrip.id).toBe(trip.id);
    handOver([...as, ...late]);
    expect(load(trip, as[0], 4)).toMatchObject({ ok: true, bagsLoaded: 4 });
  });

  it('two flights in one hotel: ranked by the earliest cut-off still waiting; a flight not yet open is not "left behind"', () => {
    const as = guests([{ flight: 'SV 1821', building: 'Truck Hotel' }, { flight: 'PK 760', building: 'Truck Hotel' }]);
    const later = s.flights.find((f) => f.code === 'PK 760');
    later.cut_off_at = new Date(NOW + 20 * 60 * MIN).toISOString();
    expect(stopsOf(as)[0].flights.map((f) => f.code)).toEqual(['SV 1821', 'PK 760']);
    const trip = send(as);
    handOver(as.slice(0, 1));
    load(trip, as[0], 2);
    expect(stopsOf(as)[0].flight.code).toBe('PK 760');
    tr.departTrip(s, trip.id, ctx(TM));
    expect(skipped()).toHaveLength(0);
    expect(stopsOf(as)[0]).toMatchObject({ openTrip: null, readiness: 'Verified' });
  });

  it('a trip saved before this change keeps one stop and one count per residence', () => {
    const as = hotel(2);
    const trip = send(as);
    trip.stops = as.map((a) => ({ residence_id: a.residence_id, status: 'Pending', arrived_at: null, presented: null, loaded_count: 0, note: null }));
    handOver(as);
    expect(load(trip, as[0], 4)).toMatchObject({ ok: false, expected: 2 });
    expect(load(trip, as[0], 2).ok).toBe(true);
    expect(load(trip, as[1], 2).ok).toBe(true);
    expect(trip.stops.map((x) => x.status)).toEqual(['Collected', 'Collected']);
  });
});
