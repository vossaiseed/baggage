/** Everyone at the same address is one stop: matching, the three group taps, and what they must never do. */
import { beforeEach, describe, expect, it } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import { PermissionError } from '../../shared/rbac.js';
import { addressKey } from '../../shared/address.js';
import * as av from '../../shared/services/addressVisitService.js';
import * as ck from '../../shared/services/checkinService.js';
import * as be from '../../shared/services/backendService.js';
import * as desk from '../../shared/services/checkinDeskService.js';
import * as tr from '../../shared/services/transportService.js';
import { areaStaff } from './helpers.js';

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
const statuses = (as) => as.map((a) => a.status);
function checkIn(a, min = 0) {
  const c = ctx(CHK, min);
  const t = s.travelers.find((x) => x.id === a.traveler_id);
  ck.confirmIdentity(s, a.id, { last4: t.passport.slice(-4), photoOk: true }, c);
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
    expect(tr.pickupStops(s, TM, { now: NOW }).filter((x) => as.slice(0, 2).some((a) => a.residence_id === x.residence.id)).map((x) => x.readiness)).toEqual(['Ready', 'Ready']);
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
    ck.confirmIdentity(s, last.id, { last4: s.travelers.find((t) => t.id === last.traveler_id).passport.slice(-4), photoOk: true }, ctx(CHK));
    ck.checkBagCount(s, last.id, { presented: 3 }, ctx(CHK));
    ck.requestDamagedTag(s, ck.activeBags(s, as[0])[0].id, 'torn', ctx(CHK));
    expect(desk.deskSummary(s, BE, { now: NOW }).collectorWaiting).toBe(1);
    const needs = desk.deskFlight(s, BE, 'FLT-SV-1821', { now: NOW }).groups[0];
    expect(needs.items[0].traveler.id).toBe(last.traveler_id);
  });
});
