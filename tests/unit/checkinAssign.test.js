/** Ops assigns Check-in Staff to residences (docs/ops-assign-checkin-plan.md §5, Phase 1). */
import { beforeEach, describe, expect, it } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import { PermissionError, ROLE_PRESETS, can } from '../../shared/rbac.js';
import * as as from '../../shared/services/checkinAssignService.js';
import * as av from '../../shared/services/addressVisitService.js';
import * as ck from '../../shared/services/checkinService.js';
import * as be from '../../shared/services/backendService.js';
import { deskFlight } from '../../shared/services/checkinDeskService.js';
import { cancelFlight } from '../../shared/services/flightService.js';
import { createStaff, disableStaff, moveArea } from '../../shared/services/staffService.js';
import { notificationsFor } from '../../shared/services/notify.js';
import { mergeRecord } from '../../shared/sync/merge.js';
import { assignedTo, whoseVisit } from '../../shared/visitOwner.js';

const NOW = new Date('2026-06-01T08:00:00Z').getTime();
const SV = 'FLT-SV-1821';
let s; let BE; let OPS; let OMAR; let YUSUF; let next;
const ctx = (user, min = 0) => ({ user, now: NOW + min * 60e3 });

/** Import and verify one traveler per building named, all on SV 1821 in Aziziyah. Returns their visits. */
function guests(buildings) {
  const rows = buildings.map((building) => { const i = next++; return { id: 2990000000 + i, name: `Guest ${i}`, pass: `Q${1000000 + i}`, building }; });
  const csv = (head, f) => [head, ...rows.map(f)].join('\n');
  be.importNusukFile(s, csv('nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark', (r) => [r.id, r.name, r.pass, 'SV 1821', r.building, r.id % 100, '', 'Aziziyah', '+966500000099', ''].join()), ctx(BE));
  be.importAirlineFile(s, csv('booking_ref,passport,name,flight,boarding_pass_no', (r) => [`Z${r.id}`, r.pass, r.name, 'SV 1821', `BP${r.id}`].join()), ctx(BE));
  be.importHajjMissionFile(s, csv('passport,name,group_no', (r) => [r.pass, r.name, 'G1'].join()), ctx(BE));
  return rows.map((r) => {
    const t = s.travelers.find((x) => x.passport === r.pass);
    be.matchAndVerify(s, t.id, ctx(BE));
    return s.collectionAssignments.find((a) => a.traveler_id === t.id);
  });
}
const ids = (list) => list.map((a) => a.id);
const give = (list, user, min = 1) => as.assignResidences(s, { ids: ids(list), staffId: user.id }, ctx(OPS, min));
const row = (building, now = NOW) => as.residenceBoard(s, OPS, SV, { now }).rows.find((r) => r.residence?.building === building);
const code = (fn) => { try { fn(); } catch (e) { return e.code; } return null; };
const inbox = (u) => notificationsFor(s, u).filter((n) => n.user_id === u.id).map((n) => n.title);

beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: NOW });
  next = 0;
  [BE, OPS, OMAR] = ['BE-001', 'OPS-001', 'CHK-001'].map((id) => s.users.find((u) => u.id === id));
  YUSUF = createStaff(s, { role: 'checkin', name: 'Yusuf', area_id: 'AREA-AZIZIYAH' }, ctx(OPS));
});

describe('assigning', () => {
  it('gives a whole building to one person, with one message, and changes nothing else', () => {
    const hilton = guests(['Hilton', 'HILTON', 'hilton']);
    const before = JSON.stringify([s.bags, s.scanEvents, s.bagTags, s.travelers, s.residences]);
    expect(row('Hilton')).toMatchObject({ state: 'none', travelers: 3, unassigned: 3, people: [] });
    const r = give(hilton, YUSUF);
    expect(r).toMatchObject({ places: 1, skipped: [] });
    expect(hilton.every((a) => a.assigned_staff_id === YUSUF.id && a.assigned_by === OPS.id && a.status === 'Assigned')).toBe(true);
    expect(row('Hilton')).toMatchObject({ state: 'assigned', unassigned: 0, people: [{ id: YUSUF.id }] });
    expect(inbox(YUSUF)).toEqual(['1 residence assigned to you']);
    expect(inbox(OMAR)).toEqual([]);
    expect(JSON.stringify([s.bags, s.scanEvents, s.bagTags, s.travelers, s.residences])).toBe(before);
    expect(s.auditLog.filter((e) => e.action === 'assignment.assign')).toHaveLength(1);
    give(hilton, YUSUF); // again: nothing to do, nobody told twice
    expect(inbox(YUSUF)).toHaveLength(1);
  });

  it('only Ops may assign, and Ops gets no step at the door', () => {
    const [a] = guests(['Hilton']);
    expect(Object.values(ROLE_PRESETS).filter((p) => p.permissions.includes('assignment:assign')).map((p) => p.id)).toEqual(['ops_manager']);
    for (const u of [BE, OMAR, s.users.find((x) => x.id === 'TM-001')]) {
      expect(() => as.assignResidences(s, { ids: [a.id], staffId: YUSUF.id }, ctx(u))).toThrow(PermissionError);
      expect(() => as.unassignResidences(s, { ids: [a.id] }, ctx(u))).toThrow(PermissionError);
      expect(() => as.residenceBoard(s, u, SV)).toThrow(PermissionError);
    }
    expect(can(OPS, 'assignment:update', a)).toBe(false);
    expect(() => ck.startRoute(s, a.id, {}, ctx(OPS))).toThrow(PermissionError);
  });

  it('checks everything first: a wrong person or area changes nothing', () => {
    const list = guests(['Hilton', 'Al Noor']);
    const bilal = createStaff(s, { role: 'checkin', name: 'Bilal', area_id: 'AREA-SHISHA' }, ctx(OPS));
    expect(code(() => give(list, bilal))).toBe('WRONG_AREA');
    expect(code(() => give(list, BE))).toBe('NO_PERSON');
    expect(code(() => give([], YUSUF))).toBe('NOTHING_SELECTED');
    disableStaff(s, bilal.id, 'Left', ctx(OPS));
    expect(code(() => give(list, bilal))).toBe('DISABLED');
    const other = s.collectionAssignments.find((a) => a.flight_id !== SV && a.status === 'Assigned');
    expect(code(() => give([list[0], other], YUSUF))).toBe('ONE_FLIGHT');
    expect(list.some((a) => a.assigned_staff_id)).toBe(false);
    cancelFlight(s, SV, { reason: 'Weather' }, ctx(OPS));
    expect(code(() => give(list, YUSUF))).toBe('FLIGHT_CLOSED');
  });

  it('change and remove tell the person who loses it; removing opens it to everyone', () => {
    const list = guests(['Hilton', 'Al Noor']);
    give(list, YUSUF); give(list, OMAR, 2);
    expect(inbox(OMAR)).toEqual(['2 residences assigned to you']);
    expect(inbox(YUSUF)).toEqual(['2 residences no longer yours', '2 residences assigned to you']);
    as.unassignResidences(s, { ids: ids(list) }, ctx(OPS, 3));
    expect(inbox(OMAR)[0]).toBe('2 residences no longer yours');
    expect(list.map((a) => whoseVisit(s, a, YUSUF))).toEqual(['open', 'open']);
    expect(code(() => as.unassignResidences(s, { ids: ids(list) }, ctx(OPS, 4)))).toBe('NOT_ASSIGNED');
  });
});

describe('at the residence', () => {
  it('a colleague cannot start it, alone or with the group tap; the person can', () => {
    const list = guests(['Hilton', 'Hilton']);
    give(list, YUSUF);
    expect(() => ck.startRoute(s, list[0].id, {}, ctx(OMAR))).toThrow('Assigned to Yusuf. Ask Operations to change it.');
    expect(code(() => av.startRouteAtAddress(s, ids(list), {}, ctx(OMAR)))).toBe('NOT_YOURS');
    expect(code(() => av.arriveAtAddress(s, ids(list), {}, ctx(OMAR)))).toBe('NOT_YOURS');
    expect(list.map((a) => a.status)).toEqual(['Assigned', 'Assigned']);
    expect(av.startRouteAtAddress(s, ids(list), {}, ctx(YUSUF)).done).toHaveLength(2);
  });

  it('a shared building: the group tap takes only mine and the open ones, and names the rest', () => {
    const list = guests(['Hilton', 'Hilton', 'Hilton']);
    give([list[0]], YUSUF); give([list[1]], OMAR);
    const r = av.arriveAtAddress(s, ids([list[1], list[2], list[0]]), {}, ctx(OMAR));
    expect(ids(r.done).sort()).toEqual(ids([list[1], list[2]]).sort());
    expect(r.skipped).toMatchObject([{ status: 'assigned to Yusuf' }]);
    expect(list[0].status).toBe('Assigned');
  });

  it('the lists say whose it is, and the numbers are my own work', () => {
    const list = guests(['Hilton', 'Hilton', 'Al Noor']);
    const was = ck.listFlights(s, OMAR, { now: NOW }).find((r) => r.flight.id === SV);
    expect(was.others).toBe(0);
    give(list.slice(0, 2), YUSUF);
    const mine = (u) => ck.listFlights(s, u, { now: NOW }).find((r) => r.flight.id === SV);
    expect(mine(OMAR)).toMatchObject({ others: 2, customers: was.customers - 2, toCollect: was.toCollect - 2 });
    expect(mine(YUSUF).others).toBe(0);
    const items = (u) => Object.fromEntries(ck.flightCustomers(s, u, SV, { now: NOW }).items.map((i) => [i.assignment.id, i.whose]));
    expect(ids(list).map((id) => items(YUSUF)[id])).toEqual(['mine', 'mine', 'open']);
    expect(ids(list).map((id) => items(OMAR)[id])).toEqual(['other', 'other', 'open']);
  });

  it('once started it cannot be reassigned; only the rest of the building moves, and the started one is named', () => {
    const list = guests(['Hilton', 'Hilton']);
    give(list, YUSUF);
    ck.startRoute(s, list[0].id, {}, ctx(YUSUF));
    const r = give(list, OMAR);
    expect(ids(r.done)).toEqual([list[1].id]);
    expect(r.skipped).toMatchObject([{ status: 'En Route', by: 'Yusuf' }]);
    expect(code(() => give([list[0]], OMAR))).toBe('ALREADY_STARTED');
    expect(row('Hilton').people.map((u) => u.name).sort()).toEqual(['Omar', 'Yusuf']);
  });

  it('a phone that breaks at the door: a colleague in the area can still finish the visit', () => {
    const [a] = guests(['Hilton']);
    give([a], YUSUF);
    av.arriveAtAddress(s, [a.id], {}, ctx(YUSUF));
    const t = s.travelers.find((x) => x.id === a.traveler_id);
    expect(() => ck.confirmIdentity(s, a.id, { nusukId: t.nusuk_id, photoOk: true }, ctx(OMAR))).not.toThrow();
  });

  it('absent, then visited again: the same person keeps it, and Ops may change it in between', () => {
    const [a] = guests(['Hilton']);
    give([a], YUSUF);
    ck.startRoute(s, a.id, {}, ctx(YUSUF)); ck.markAbsent(s, a.id, ctx(YUSUF, 5));
    expect(whoseVisit(s, a, OMAR)).toBe('other');
    ck.revisitAssignment(s, a.id, ctx(BE, 6));
    expect(assignedTo(s, a)).toBe(YUSUF);
    give([a], OMAR);
    expect(() => ck.startRoute(s, a.id, {}, ctx(OMAR, 7))).not.toThrow();
  });
});

describe('what happens later', () => {
  it('a traveler verified later joins the person of that building, and nobody in another building', () => {
    give(guests(['Hilton']), YUSUF);
    const [late, elsewhere, blank] = guests(['HILTON', 'Al Noor', '']);
    expect(late).toMatchObject({ assigned_staff_id: YUSUF.id, assigned_by: OPS.id });
    expect(elsewhere.assigned_staff_id).toBeUndefined();
    expect(blank?.assigned_staff_id).toBeUndefined();
  });

  it('a building shared by two people, or only partly assigned, is left for Ops to decide', () => {
    const list = guests(['Hilton', 'Hilton', 'Al Noor', 'Al Noor']);
    give([list[0]], YUSUF); give([list[1]], OMAR); give([list[2]], YUSUF);
    for (const a of guests(['Hilton', 'Al Noor'])) expect(a.assigned_staff_id).toBeUndefined();
    expect(row('Hilton')).toMatchObject({ state: 'none', unassigned: 1 });
  });

  it('a person who is disabled or moved away no longer counts: open to everyone again', () => {
    const list = guests(['Hilton', 'Hilton']);
    give(list, YUSUF);
    moveArea(s, YUSUF.id, 'AREA-SHISHA', ctx(OPS));
    expect(row('Hilton')).toMatchObject({ state: 'none', unassigned: 2 });
    moveArea(s, YUSUF.id, 'AREA-AZIZIYAH', ctx(OPS));
    expect(row('Hilton').state).toBe('assigned');
    disableStaff(s, YUSUF.id, 'Left', ctx(OPS));
    expect(row('Hilton').state).toBe('none');
    expect(() => ck.startRoute(s, list[0].id, {}, ctx(OMAR))).not.toThrow();
  });

  it('two devices crossed: whoever started it keeps it, and Ops sees both names', () => {
    const [a] = guests(['Hilton']);
    ck.startRoute(s, a.id, {}, ctx(OMAR));
    Object.assign(a, { assigned_staff_id: YUSUF.id, assigned_by: OPS.id }); // merged in from Ops' device
    expect([whoseVisit(s, a, OMAR), whoseVisit(s, a, YUSUF)]).toEqual(['mine', 'other']);
    expect(row('Hilton').crossed).toEqual({ startedBy: 'Omar', assignedTo: 'Yusuf' });
  });
});

describe('planning (Phase 3)', () => {
  const flight = () => s.flights.find((f) => f.id === SV);
  const before = (min) => new Date(flight().cut_off_at).getTime() - 4 * 3600e3 - min * 60e3; // minutes before collection closes
  const priority = (now) => ck.flightPriorities(s, { now }).find((r) => r.flight.id === SV);

  it('too many visits for one person turns the flight At risk; sharing them out puts it right', () => {
    s.collectionAssignments.forEach((a) => { a.status = 'Cancelled'; });
    s.travelers.forEach((t) => { t.legacy = true; });
    const list = guests(['Hilton', 'Hilton', 'Al Noor', 'Al Noor', 'Safa', 'Safa']);
    const now = before(100); // 6 × 30 min: 90 for two people, 180 for one
    expect(priority(now)).toMatchObject({ band: 'open', heldBy: null });
    give(list, YUSUF);
    expect(priority(now)).toMatchObject({ band: 'at_risk', visitsLeft: 6, heldBy: { id: YUSUF.id, minutes: 180 } });
    give(list.slice(3), OMAR);
    expect(priority(now)).toMatchObject({ band: 'open', visitsLeft: 6, heldBy: null });
    give(list, YUSUF);
    disableStaff(s, YUSUF.id, 'Ill', ctx(OPS));
    expect(priority(now)).toMatchObject({ band: 'at_risk', collectors: 1, heldBy: null }); // open to Omar again, who is alone
  });

  it('Backend → Check-in shows who was chosen, until someone is on the way', () => {
    const [a] = guests(['Hilton']);
    const item = () => deskFlight(s, BE, SV, { now: NOW }).groups.flatMap((g) => g.items).find((i) => i.assignment?.id === a.id);
    expect(item().assigned).toBeNull();
    give([a], YUSUF);
    expect(item()).toMatchObject({ assigned: { id: YUSUF.id }, collector: null });
    ck.startRoute(s, a.id, {}, ctx(YUSUF, 2));
    expect(item()).toMatchObject({ assigned: null, collector: { id: YUSUF.id } });
  });
});

describe('who has how much', () => {
  it('counts the visits still to make, without the ones being given, and says who cannot go', () => {
    const list = guests(['Hilton', 'Hilton', 'Al Noor']);
    createStaff(s, { role: 'checkin', name: 'Bilal', area_id: 'AREA-SHISHA' }, ctx(OPS));
    give(list.slice(0, 2), YUSUF);
    const load = (x) => Object.fromEntries(as.staffLoad(s, OPS, x, { now: NOW }).map((p) => [p.user.name, p]));
    expect(load([list[2].id])).toMatchObject({ Yusuf: { visitsLeft: 2, minutes: 60, canGo: true }, Omar: { visitsLeft: 0 }, Bilal: { canGo: false } });
    expect(load(ids(list)).Yusuf.visitsLeft).toBe(0);
  });

  it('warns when the work cannot be done before collection closes, never on an unconfirmed cut-off', () => {
    const [a] = guests(['Hilton']);
    const flight = s.flights.find((f) => f.id === SV);
    const at = (min) => new Date(flight.cut_off_at).getTime() - 4 * 3600e3 - min * 60e3; // minutes before collection closes
    const late = (min) => as.staffLoad(s, OPS, [a.id], { now: at(min) }).find((p) => p.user.id === YUSUF.id).late;
    expect([late(31), late(29)]).toEqual([false, true]);
    flight.cut_off_provisional = true;
    expect(late(29)).toBe(false);
  });

  it('the flight list follows the collection order and counts who has nobody', () => {
    const list = guests(['Hilton', 'Al Noor']);
    const f = () => as.assignFlights(s, OPS, { now: NOW }).find((r) => r.flight.id === SV);
    const before = f().unassigned;
    give(list, YUSUF);
    expect(f().unassigned).toBe(before - 2);
    expect(as.assignFlights(s, OPS, { now: NOW }).map((r) => r.flight.id)).toEqual(ck.flightPriorities(s, { now: NOW }).map((r) => r.flight.id).filter((id) => s.collectionAssignments.some((a) => a.flight_id === id && a.status !== 'Cancelled')));
  });
});

describe('changes during the day (Phase 2)', () => {
  const swap = (list, user, reason, min = 5) => as.assignResidences(s, { ids: ids(list), staffId: user.id, reason }, ctx(OPS, min));
  it('someone on the way can be replaced with a reason: back to "to visit", and everyone concerned is told once', () => {
    const list = guests(['Hilton', 'Hilton', 'Hilton']);
    give(list, YUSUF);
    av.startRouteAtAddress(s, ids(list.slice(0, 2)), {}, ctx(YUSUF, 2));
    expect(row('Hilton')).toMatchObject({ assignable: [list[2].id], onTheWay: ids(list.slice(0, 2)) });
    expect(swap(list, OMAR, '  ').done).toHaveLength(1); // no reason: only the one not started
    const r = swap(list, OMAR, 'Car broke down', 6);
    expect(ids(r.done)).toEqual(ids(list.slice(0, 2)));
    expect(list.every((a) => a.status === 'Assigned' && a.eta == null && whoseVisit(s, a, OMAR) === 'mine')).toBe(true);
    const told = notificationsFor(s, YUSUF).find((n) => n.title === 'Do not go to Hilton');
    expect(told).toMatchObject({ severity: 'warning', body: expect.stringContaining('Omar goes there now. Reason: Car broke down') });
    for (const a of list.slice(0, 2)) expect(s.notifications.filter((n) => n.traveler_id === a.traveler_id && n.title === 'Another collector will come')).toHaveLength(1);
    expect(s.notifications.some((n) => n.traveler_id === list[2].traveler_id && n.title === 'Another collector will come')).toBe(false);
    expect(s.auditLog.at(-1)).toMatchObject({ action: 'assignment.assign', note: 'Car broke down', after: { called_back: ids(list.slice(0, 2)) } });
    expect(() => ck.markArrived(s, list[0].id, {}, ctx(YUSUF, 7))).toThrow();
    expect(av.arriveAtAddress(s, ids(list), {}, ctx(OMAR, 8)).done).toHaveLength(3);
  });

  it('at the door nobody can be replaced, with or without a reason', () => {
    const list = guests(['Hilton']);
    give(list, YUSUF); av.arriveAtAddress(s, ids(list), {}, ctx(YUSUF, 2));
    expect(code(() => swap(list, OMAR, 'Too slow'))).toBe('ALREADY_STARTED');
    expect(list[0]).toMatchObject({ status: 'Arrived', assigned_staff_id: YUSUF.id });
  });

  it('a person disabled on the way: the residence shows as not assigned and needs no reason; at the door it says who cannot finish', () => {
    const list = guests(['Hilton', 'Al Noor']);
    give(list, YUSUF);
    ck.startRoute(s, list[0].id, {}, ctx(YUSUF, 2)); av.arriveAtAddress(s, [list[1].id], {}, ctx(YUSUF, 3));
    disableStaff(s, YUSUF.id, 'Ill', ctx(OPS, 4));
    expect(row('Hilton')).toMatchObject({ state: 'none', unassigned: 1, assignable: [list[0].id], onTheWay: [] });
    expect(row('Al Noor')).toMatchObject({ stuck: ['Yusuf'], assignable: [] });
    give([list[0]], OMAR, 5);
    expect(list[0]).toMatchObject({ status: 'Assigned', assigned_staff_id: OMAR.id });
    expect(whoseVisit(s, list[1], OMAR)).toBe('open');
  });

  it('before disabling or moving someone, Ops sees what would be left', () => {
    const list = guests(['Hilton', 'Hilton', 'Al Noor']);
    const left = (area) => as.workLeftBehind(s, OPS, YUSUF.id, area);
    expect(left()).toEqual({ residences: 0, started: 0, flights: [] });
    give(list, YUSUF); ck.startRoute(s, list[2].id, {}, ctx(YUSUF, 2));
    expect(left()).toMatchObject({ residences: 2, started: 1, flights: [{ flight: { id: SV }, residences: 2 }] });
    expect(left('AREA-SHISHA').residences).toBe(2);
    expect([left('AREA-AZIZIYAH').residences, left('*').residences]).toEqual([0, 0]);
    expect(() => as.workLeftBehind(s, OMAR, YUSUF.id)).toThrow(PermissionError);
  });

  it('"Do this next" names flights whose collection has opened, and only with two people to choose from', () => {
    const list = guests(['Hilton', 'Hilton']);
    const cut = new Date(s.flights.find((f) => f.id === SV).cut_off_at).getTime();
    const at = (h) => as.flightsToAssign(s, OPS, { now: cut - h * 3600e3 }).find((r) => r.flight.id === SV);
    expect(at(12.5)).toBeUndefined();
    const before = at(11).residences;
    give(list, YUSUF);
    expect(at(11).residences).toBe(before - 1);
    disableStaff(s, YUSUF.id, 'Left', ctx(OPS));
    expect(at(11)).toBeUndefined();
  });

  it('two devices, through the real merge: the one who started keeps it, and Ops can settle it without calling anyone back', () => {
    const [a] = guests(['Hilton']);
    const base = structuredClone(a);
    ck.startRoute(s, a.id, {}, ctx(OMAR, 2)); // Omar, without signal
    const omars = structuredClone(a);
    const ops = { ...structuredClone(base), assigned_staff_id: YUSUF.id, assigned_by: OPS.id, assigned_at: 'x' };
    for (const merged of [mergeRecord(base, omars, ops), mergeRecord(base, ops, omars)]) {
      Object.assign(a, merged);
      expect(a).toMatchObject({ status: 'En Route', check_in_staff_id: OMAR.id, assigned_staff_id: YUSUF.id });
      expect([whoseVisit(s, a, OMAR), whoseVisit(s, a, YUSUF)]).toEqual(['mine', 'other']);
    }
    swap([a], OMAR, 'Omar is nearly there');
    expect(a).toMatchObject({ status: 'En Route', assigned_staff_id: OMAR.id });
    expect(row('Hilton').crossed).toBeNull();
    expect(inbox(YUSUF)[0]).toBe('1 residence no longer yours');
  });
});
