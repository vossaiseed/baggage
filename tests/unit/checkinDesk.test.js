/** Backend → Check-in: flight order, the groups, every fix, and what Backend must never be able to do. */
import { beforeEach, describe, expect, it } from 'vitest';
import { schedule } from './helpers.js';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import { PermissionError } from '../../shared/rbac.js';
import * as desk from '../../shared/services/checkinDeskService.js';
import * as ck from '../../shared/services/checkinService.js';
import * as be from '../../shared/services/backendService.js';
import * as tags from '../../shared/services/tagService.js';
import * as fl from '../../shared/services/flightService.js';

const NOW = new Date('2026-06-01T08:00:00Z').getTime();
const H = 3600e3;
let s; let BE; let CHK; let OPS;
const ctx = (user, now = NOW) => ({ user, now });
const trv = (n) => s.travelers.find((t) => t.nusuk_id === n);
const asg = (n) => s.collectionAssignments.find((a) => a.traveler_id === trv(n).id);
const bagsOf = (n) => s.bags.filter((b) => b.traveler_id === trv(n).id && !b.withdrawn);
const item = (n, now = NOW) => desk.deskTraveler(s, BE, trv(n).id, { now });
const groupIn = (n, now = NOW) => desk.deskFlight(s, BE, trv(n).flight_id, { now }).groups.find((g) => g.items.some((i) => i.traveler.id === trv(n).id))?.id;
const kinds = (n, now = NOW) => item(n, now).needs.map((x) => x.kind);
const SITI = '2000000001'; // SV 1821, has a visit

/** Verified and tagged, with a boarding pass that needs nothing: the desk has nothing to do. */
function ready(n = SITI) {
  be.matchAndVerify(s, trv(n).id, ctx(BE));
  trv(n).boarding_pass_verified = true;
}
function atDoor(n = SITI) {
  ready(n);
  ck.startRoute(s, asg(n).id, {}, ctx(CHK));
  ck.markArrived(s, asg(n).id, {}, ctx(CHK));
  ck.confirmIdentity(s, asg(n).id, { nusukId: trv(n).nusuk_id, last4: trv(n).passport.slice(-4), photoOk: true }, ctx(CHK)); if (ck.boardingPassOf(trv(n))) ck.handBoardingPass(s, asg(n).id, { value: ck.boardingPassOf(trv(n)), method: 'MANUAL' }, ctx(CHK));
}
const lpn = (b) => ({ value: b.airline_tag_no, method: 'HANDHELD' });
function checkIn(n = SITI) {
  atDoor(n);
  ck.checkBagCount(s, asg(n).id, { presented: bagsOf(n).length }, ctx(CHK));
  ck.recordWeights(s, asg(n).id, Object.fromEntries(bagsOf(n).map((b) => [b.id, 15])), ctx(CHK));
  for (const b of bagsOf(n)) expect(ck.scanTag(s, asg(n).id, b.id, lpn(b), ctx(CHK))).toMatchObject({ ok: true });
  ck.completeCheckin(s, asg(n).id, ctx(CHK));
}

beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: NOW });
  [BE, CHK, OPS] = ['BE-001', 'CHK-001', 'OPS-001'].map((id) => s.users.find((u) => u.id === id));
});

describe('flight order', () => {
  it('the desk and the Check-in Staff home agree on order, number and band', () => {
    for (const now of [NOW, NOW + 3 * H, NOW + 7 * H]) {
      const theirs = ck.listFlights(s, CHK, { now });
      const mine = desk.deskFlights(s, BE, { now }).filter((f) => theirs.some((r) => r.flight.id === f.flight.id));
      expect(mine.map((f) => [f.flight.code, f.priority, f.band])).toEqual(theirs.map((r) => [r.flight.code, r.priority, r.band]));
    }
  });
  it('seven hours on, the flight that missed its collections is first, not last', () => {
    const [top] = desk.deskFlights(s, BE, { now: NOW + 7 * H });
    expect(top).toMatchObject({ flight: { code: 'SV 1821' }, band: 'overdue', priority: 1 });
    expect(ck.listFlights(s, CHK, { now: NOW + 7 * H })[0]).toMatchObject({ flight: { code: 'SV 1821' }, priority: 1 });
  });
  it('cancelled and closed flights are not listed; a filter never renumbers', () => {
    const codes = desk.deskFlights(s, BE, { now: NOW }).map((f) => f.flight.code);
    expect(codes).toContain('PK 760');
    for (const f of s.flights.filter((x) => x.status === 'Cancelled')) expect(codes).not.toContain(f.code);
    const pk = desk.deskFlights(s, BE, { now: NOW }).find((f) => f.flight.code === 'PK 760');
    expect(desk.deskFlights(s, BE, { now: NOW, airlineCode: 'PK' }).map((f) => f.priority)).toEqual([pk.priority]);
    s.flights.find((f) => f.code === 'PK 760').status = 'Completed';
    expect(desk.deskFlights(s, BE, { now: NOW }).map((f) => f.flight.code)).not.toContain('PK 760');
  });
  it('the measured pace replaces the setting after 10 finished visits', () => {
    expect(ck.visitMinutes(s, NOW)).toEqual({ minutes: 30, measured: false });
    const add = (n) => { for (let i = 0; i < n; i++) s.collectionAssignments.push({ id: `X${i}`, check_in_staff_id: `C${i}`, route_started_at: new Date(NOW - 2 * H).toISOString(), collected_at: new Date(NOW - 2 * H + (18 + i) * 60e3).toISOString() }); };
    add(9);
    expect(ck.visitMinutes(s, NOW).measured).toBe(false);
    s.collectionAssignments.length -= 9; add(11);
    expect(ck.visitMinutes(s, NOW)).toEqual({ minutes: 23, measured: true });
  });
});

describe('provisional cut-off', () => {
  it('an imported flight is marked; Ops saving a cut-off clears it, editing the route does not', () => {
    globalThis.window = /** @type {any} */ ({ CHECKIN_CONFIG: { flightsFromSchedule: false, demoData: true } }); // imports make flights
    try {
    be.importNusukFile(s, 'nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark\n2999999999,New One,Z1234567,SV 4444,B,1,S,Aziziyah,+966500000000,', ctx(BE));
    const f = s.flights.find((x) => x.code === 'SV 4444');
    expect(f.cut_off_provisional).toBe(true);
    fl.updateFlight(s, f.id, { route: 'JED → CGK' }, ctx(OPS));
    expect(f.cut_off_provisional).toBe(true);
    fl.updateFlight(s, f.id, { cut_off_at: NOW + 20 * H }, ctx(OPS));
    expect(f.cut_off_provisional).toBe(false);
    } finally { delete globalThis.window; }
  });
  it('a flight from the schedule is not provisional, and an import never makes one', () => {
    be.importNusukFile(s, 'nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark\n2999999999,New One,Z1234567,SV 4444,B,1,S,Aziziyah,+966500000000,', ctx(BE));
    expect(s.flights.find((x) => x.code === 'SV 4444')).toBeUndefined();
    expect(s.notifications.some((n) => n.title.startsWith('Flight not in the schedule: SV 4444'))).toBe(true);
    schedule(s, [{ code: 'SV 4444' }], NOW);
    const f = s.flights.find((x) => x.code === 'SV 4444');
    expect(f.cut_off_provisional).toBe(false);
    expect(s.travelers.find((t) => t.nusuk_id === '2999999999').flight_id).toBe(f.id);
  });
});

describe('every workflow lands in its group', () => {
  it('ready, on the way, checked in, handed over', () => {
    ready();
    expect(kinds(SITI)).toEqual([]);
    expect(groupIn(SITI)).toBe('to_visit');
    ck.startRoute(s, asg(SITI).id, {}, ctx(CHK));
    expect(groupIn(SITI)).toBe('progress');
    expect(item(SITI, NOW + 44 * 60e3).stuck).toBe(false);
    expect(item(SITI, NOW + 45 * 60e3).stuck).toBe(true);
  });
  it('checked in stays in progress until handed over, then is done and waits for the truck', () => {
    checkIn();
    expect(groupIn(SITI)).toBe('progress');
    expect(item(SITI).receipt.no).toMatch(/^RCPT-/);
    ck.handToTransport(s, asg(SITI).id, ctx(CHK));
    expect(groupIn(SITI)).toBe('done');
    expect(item(SITI).waitingForTruck).toBe(true);
    expect(item(SITI).timeline.every((x) => x.at)).toBe(true);
    // the order things happen at the door
    const labels = item(SITI).timeline.map((x) => x.label);
    const at = (l) => labels.findIndex((x) => x.startsWith(l));
    expect([at('Identity confirmed'), at('Boarding pass given'), at('Bags counted'), at('Bags tagged and weighed')]).toEqual([0, 1, 2, 3].map((n) => at('Identity confirmed') + n));
    expect(at('Identity confirmed')).toBeGreaterThan(-1);
  });
  it('a visit opened before its traveler was verified needs the desk; verifying clears it', () => {
    trv(SITI).data_verified = false;
    expect(kinds(SITI)[0]).toBe('verify');
    expect(groupIn(SITI)).toBe('needs');
    ready();
    expect(kinds(SITI)).toEqual([]);
  });
  it('unverified with no visit is not ready, and is not counted as work for this desk', () => {
    const t = s.travelers.find((x) => x.nusuk_id === '2000000004');
    expect(groupIn('2000000004')).toBe('not_ready');
    be.matchAndVerify(s, t.id, ctx(BE));
    expect(['to_visit', 'needs']).toContain(groupIn('2000000004'));
  });
  it('an extra bag at the door: collector waiting, top of the list, cleared by issuing the tag', () => {
    atDoor();
    ck.checkBagCount(s, asg(SITI).id, { presented: bagsOf(SITI).length + 1 }, ctx(CHK));
    expect(item(SITI).needs[0]).toMatchObject({ kind: 'extra_tag', waiting: true });
    expect(desk.deskFlight(s, BE, trv(SITI).flight_id, { now: NOW }).groups[0]).toMatchObject({ id: 'needs' });
    expect(desk.deskFlight(s, BE, trv(SITI).flight_id, { now: NOW }).groups[0].items[0].traveler.id).toBe(trv(SITI).id);
    expect(desk.deskSummary(s, BE, { now: NOW }).collectorWaiting).toBe(1);
    expect(item(SITI, NOW + 2 * H).stuck).toBe(false); // it is the desk that is late, not the collector
    tags.issueExtraBagTags(s, trv(SITI).id, ctx(BE));
    expect(kinds(SITI)).toEqual([]);
    expect(groupIn(SITI)).toBe('progress');
  });
  it('a damaged tag at the door: collector waiting, cleared by void & replace', () => {
    atDoor();
    ck.requestDamagedTag(s, bagsOf(SITI)[0].id, 'torn', ctx(CHK));
    const need = item(SITI).needs[0];
    expect(need).toMatchObject({ kind: 'damaged_tag', waiting: true });
    tags.voidAndReplace(s, need.tagId, 'Damaged at the residence', ctx(BE));
    expect(kinds(SITI)).toEqual([]);
  });
  it('no airline tag', () => {
    s.airlines.find((a) => a.code === 'SV').btic_codes = [];
    be.matchAndVerify(s, trv(SITI).id, ctx(BE));
    expect(kinds(SITI)).toContain('no_tag');
    expect(groupIn(SITI)).toBe('needs');
  });
  it('verified without a visit: arrange it, link the address, or tell Ops when neither is possible', () => {
    const t = trv('2000000004');
    be.matchAndVerify(s, t.id, ctx(BE));
    s.collectionAssignments = s.collectionAssignments.filter((a) => a.traveler_id !== t.id);
    s.bags = s.bags.filter((b) => b.traveler_id !== t.id);
    expect(kinds('2000000004')).toContain('arrange');
    const res = s.residences.find((r) => r.id === t.residence_id);
    const area = res.collection_area_id;
    res.collection_area_id = null;
    expect(kinds('2000000004')).toContain('area');
    be.mapResidence(s, t.id, area, ctx(BE)); // links it and opens the visit
    expect(item('2000000004').assignment).toBeTruthy();
    expect(kinds('2000000004')).not.toContain('area');
  });
  it('a visit that cannot open any more: Ops is told once, and it stops asking for the desk', () => {
    const t = trv('2000000004');
    be.matchAndVerify(s, t.id, ctx(BE));
    s.collectionAssignments = s.collectionAssignments.filter((a) => a.traveler_id !== t.id);
    s.bags = s.bags.filter((b) => b.traveler_id !== t.id);
    t.boarding_pass_verified = true;
    const late = new Date(s.flights.find((f) => f.id === t.flight_id).cut_off_at).getTime() - 2 * H;
    expect(kinds('2000000004', late)).toEqual(['blocked']);
    const before = desk.deskSummary(s, BE, { now: late }).needsDesk;
    desk.tellOps(s, t.id, ctx(BE, late));
    expect(desk.deskSummary(s, BE, { now: late }).needsDesk).toBe(before - 1);
    expect(s.notifications.at(-1)).toMatchObject({ roles: ['ops_manager'], severity: 'critical' });
    expect(() => desk.tellOps(s, t.id, ctx(BE, late))).toThrowError(/already been told/);
  });
  it('boarding pass: verify, then fix when it does not match', () => {
    ready();
    const t = trv(SITI);
    t.boarding_pass_verified = false;
    expect(kinds(SITI)).toEqual(['boarding']);
    t.boarding_pass_no = 'WRONG';
    be.verifyBoardingPass(s, t.id, ctx(BE));
    expect(kinds(SITI)).toEqual(['boarding_fix']);
    be.fixBoardingPass(s, t.id, t.airline.boarding_pass_no, 'typo', ctx(BE));
    expect(kinds(SITI)).toEqual([]);
  });
  it('absent: Visit again while collection is open, Tell Ops after it closes', () => {
    ready();
    ck.startRoute(s, asg(SITI).id, {}, ctx(CHK));
    ck.markAbsent(s, asg(SITI).id, ctx(CHK));
    expect(groupIn(SITI)).toBe('absent');
    expect(item(SITI)).toMatchObject({ canRevisit: true, missed: false });
    expect(() => desk.tellOps(s, trv(SITI).id, ctx(BE))).toThrowError(/still open/);
    const late = new Date(s.flights.find((f) => f.id === trv(SITI).flight_id).cut_off_at).getTime() - 3 * H;
    expect(item(SITI, late)).toMatchObject({ canRevisit: false, missed: true });
    ck.revisitAssignment(s, asg(SITI).id, ctx(BE));
    expect(asg(SITI).status).toBe('Rescheduled');
    expect(groupIn(SITI)).toBe('to_visit');
    expect(item(SITI).timeline.find((x) => x.label === 'Route started').at).toBeNull(); // the first visit is over
    ck.startRoute(s, asg(SITI).id, {}, ctx(CHK, late));
    ck.markAbsent(s, asg(SITI).id, ctx(CHK, late));
    desk.tellOps(s, trv(SITI).id, ctx(BE, late));
    expect(item(SITI, late).toldAt).toBeTruthy();
  });
  it('identity failed three times is red, and still in progress', () => {
    ready();
    ck.startRoute(s, asg(SITI).id, {}, ctx(CHK));
    ck.markArrived(s, asg(SITI).id, {}, ctx(CHK));
    for (let i = 0; i < 3; i++) expect(() => ck.confirmIdentity(s, asg(SITI).id, { nusukId: '0000000000', method: 'MANUAL', photoOk: true }, ctx(CHK))).toThrow();
    expect(item(SITI).identityFailed).toBe(true);
    expect(groupIn(SITI)).toBe('progress');
  });
  it('every traveler of a flight is in exactly one group, and the counts add up', () => {
    for (const f of desk.deskFlights(s, BE, { now: NOW })) {
      const items = desk.deskFlight(s, BE, f.flight.id, { now: NOW }).groups.flatMap((g) => g.items);
      expect(new Set(items.map((i) => i.traveler.id)).size).toBe(items.length);
      expect(items.length).toBe(f.counts.travelers);
      const c = f.counts;
      expect(c.toVisit + c.onTheWay + c.atTheDoor + c.toHandOver + c.absent + c.noVisit + c.done).toBe(c.travelers);
    }
  });
});

describe('who may do what', () => {
  it('Backend is refused every step at the door', () => {
    atDoor();
    const a = asg(SITI); const c = ctx(BE); const b = bagsOf(SITI)[0];
    const steps = {
      startRoute: () => ck.startRoute(s, a.id, {}, c), markArrived: () => ck.markArrived(s, a.id, {}, c), markAbsent: () => ck.markAbsent(s, a.id, c),
      confirmIdentity: () => ck.confirmIdentity(s, a.id, { nusukId: '0000000000', photoOk: true }, c), handBoardingPass: () => ck.handBoardingPass(s, a.id, { value: 'X', method: 'MANUAL' }, c), checkBagCount: () => ck.checkBagCount(s, a.id, { presented: 1 }, c),
      recordWeights: () => ck.recordWeights(s, a.id, { [b.id]: 10 }, c), scanTag: () => ck.scanTag(s, a.id, b.id, lpn(b), c),
      requestDamagedTag: () => ck.requestDamagedTag(s, b.id, 'x', c), completeCheckin: () => ck.completeCheckin(s, a.id, c), handToTransport: () => ck.handToTransport(s, a.id, c),
    };
    const before = JSON.stringify(a);
    for (const [name, fn] of Object.entries(steps)) expect(fn, name).toThrow(PermissionError);
    expect(JSON.stringify(a)).toBe(before);
  });
  it('only Backend reads the desk and tells Ops', () => {
    for (const u of [CHK, OPS]) {
      expect(() => desk.deskFlights(s, u, { now: NOW })).toThrow(PermissionError);
      expect(() => desk.tellOps(s, trv(SITI).id, ctx(u))).toThrow(PermissionError);
    }
  });
});
