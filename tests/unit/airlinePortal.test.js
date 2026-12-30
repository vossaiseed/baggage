/**
 * The airline portal, Phase 1 (docs/airline-portal-plan.md): an airline account sees only its own flights, sends its
 * schedule (which waits for Ops), its passenger list and its documents file (both imported at once through Backend's
 * own checks), and never another airline's lines or Check In's private data.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import * as portal from '../../shared/services/airlinePortalService.js';
import * as be from '../../shared/services/backendService.js';
import { importAirlinePolicyFile, listAirlines } from '../../shared/services/adminService.js';
import { createStaff, enableStaff, disableStaff, authenticate, resetPin, changeOwnPassword, noteSignIn } from '../../shared/services/staffService.js';
import { notificationsFor, notify } from '../../shared/services/notify.js';
import { scopeFilter, can, PermissionError, roleFromEmployeeId } from '../../shared/rbac.js';
import { validateState } from '../../shared/seed/validate.js';
import { ROLE } from '../../shared/constants.js';
import { schedule, users, withConfig } from './helpers.js';

const NOW = new Date('2026-06-01T06:00:00Z').getTime();
const ctx = (user, now = NOW) => ({ user, now });
let s; let SV; let GA; let OPS; let BE; let ADM;

const SCHEDULE = (...lines) => ['flight,flight_date,departure_time,baggage_cutoff_time,airport', ...lines].join('\n');
const DOCS = (...lines) => ['booking_ref,passport,flight,flight_date,boarding_pass_no,tag_no', ...lines].join('\n');
const PAX = (...lines) => ['booking_ref,passport,name,flight,flight_date,boarding_pass_no', ...lines].join('\n');

beforeEach(() => withConfig({}, () => {
  s = createStore({ storage: null, baseAccounts: true, demoData: false }).get();
  ADM = s.users.find((u) => u.id === 'ADM-001');
  OPS = s.users.find((u) => u.id === 'OPS-001');
  BE = s.users.find((u) => u.id === 'BE-001');
  importAirlinePolicyFile(s, 'code,name,btic_codes,bags_allowed,extra_bags_max,max_bag_weight_kg,data_feed_status\nSV,Saudia,065,2,1,23,Connected\nGA,Garuda Indonesia,126,2,0,20,Connected', ctx(ADM));
  SV = createStaff(s, { role: ROLE.AIRLINE, name: 'Saudia baggage desk', airline_code: 'SV', pin: 'first-pass-sv' }, ctx(ADM));
  GA = createStaff(s, { role: ROLE.AIRLINE, name: 'Garuda baggage desk', airline_code: 'ga' }, ctx(ADM));
  schedule(s, [{ code: 'SV 1821', date: '2026-06-04' }, { code: 'GA 981', date: '2026-06-04' }], NOW);
  const people = [['2700000001', 'Amal Saeed', 'K1000001', 'SV1001', 'BP1821701', 'SV 1821'], ['2700000002', 'Budi Santoso', 'K2000002', 'GA2002', 'BP981702', 'GA 981']];
  be.importNusukFile(s, ['nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark', ...people.map(([n, name, p, , , f]) => `${n},${name},${p},${f},Burj Al Noor,1,,Aziziyah,0551234567,`)].join('\n'), ctx(BE));
}));

describe('the airline account', () => {
  it('is made by System Admin for one airline, uses AIR-, and signs in', () => {
    expect([SV.employee_id, SV.airline_code, GA.airline_code]).toEqual(['AIR-SV', 'SV', 'GA']);
    expect(['AIR-SV', 'AIR-SV-2', 'AIR-001', 'CHK-SV'].map(roleFromEmployeeId)).toEqual([ROLE.AIRLINE, ROLE.AIRLINE, ROLE.AIRLINE, null]);
    expect(authenticate(s, 'air-sv', 'first-pass-sv')?.id).toBe(SV.id);
    expect(authenticate(s, 'AIR-SV', '1234')).toBeNull();
    expect(() => createStaff(s, { role: ROLE.AIRLINE, name: 'X', airline_code: 'SV' }, ctx(OPS))).toThrow(PermissionError);
    expect(() => createStaff(s, { role: ROLE.AIRLINE, name: 'X' }, ctx(ADM))).toThrow(/must name its airline/);
    expect(() => createStaff(s, { role: ROLE.AIRLINE, name: 'X', airline_code: 'QR' }, ctx(ADM))).toThrow(/not in the airline policy/);
  });
  it('one active account per airline, not per role', () => withConfig({}, () => {
    expect(() => createStaff(s, { role: ROLE.AIRLINE, name: 'Second SV', airline_code: 'SV' }, ctx(ADM))).toThrow(/Airline SV already has an active account \(AIR-SV\)/);
    expect(validateState(s)).toEqual([]);
    disableStaff(s, SV.id, 'Replaced', ctx(ADM));
    const two = createStaff(s, { role: ROLE.AIRLINE, name: 'Second SV', airline_code: 'SV' }, ctx(ADM));
    expect(() => enableStaff(s, SV.id, ctx(ADM))).toThrow(/ONE_PER_ROLE|already has/);
    expect(two.employee_id).toBe('AIR-SV-2');
  }));
  it('gets a first password that must be changed: given by Admin or made up, never the shared 1234', () => {
    expect(SV.must_change_pin).toBe(true);
    expect(GA.pin).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
    disableStaff(s, SV.id, 'Replaced', ctx(ADM));
    for (const pin of ['1234', 'has a space', 'x'.repeat(65)]) expect(() => createStaff(s, { role: ROLE.AIRLINE, name: 'X', airline_code: 'SV', pin }, ctx(ADM))).toThrow(/password/);
    expect(s.users.filter((u) => u.airline_code === 'SV')).toHaveLength(1); // a refused one leaves nothing behind
  });
  it('changes its own password; the old one stops working and neither is ever in the audit', () => {
    const change = (current, next, repeat = next) => changeOwnPassword(s, { current, next, repeat }, ctx(SV));
    expect(() => change('wrong', 'my-own-pass')).toThrow(/current password/);
    expect(() => change('first-pass-sv', 'short')).toThrow(/8 to 64/);
    expect(() => change('first-pass-sv', 'my-own-pass', 'my-own-pasS')).toThrow(/not the same/);
    expect(() => change('first-pass-sv', 'first-pass-sv')).toThrow(/different/);
    expect(SV.must_change_pin).toBe(true);
    change('first-pass-sv', 'my-own-pass');
    expect(SV.must_change_pin).toBe(false);
    expect(authenticate(s, 'AIR-SV', 'first-pass-sv')).toBeNull();
    expect(authenticate(s, 'AIR-SV', 'my-own-pass')?.id).toBe(SV.id);
    expect(() => changeOwnPassword(s, { current: '1234', next: 'ops-password', repeat: 'ops-password' }, ctx(OPS))).toThrow(PermissionError);
    resetPin(s, SV.id, null, ctx(ADM)); // forgotten: Admin gives a new first password
    expect([SV.must_change_pin, authenticate(s, 'AIR-SV', 'my-own-pass')]).toEqual([true, null]);
    expect(() => resetPin(s, SV.id, 'another-pass', ctx(OPS))).toThrow(PermissionError);
    const log = JSON.stringify(s.auditLog);
    for (const secret of ['first-pass-sv', 'my-own-pass', SV.pin, GA.pin]) expect(log).not.toContain(secret);
  });
  it('a login made before usernames named the airline keeps working', () => {
    Object.assign(SV, { id: 'AIR-001', employee_id: 'AIR-001', pin: '1234', must_change_pin: undefined });
    expect(authenticate(s, 'AIR-001', '1234')?.airline_code).toBe('SV');
    expect(validateState(s)).toEqual([]);
    expect(listAirlines(s, ADM).find((r) => r.airline.code === 'SV').login).toMatchObject({ username: 'AIR-001', must_change: false });
  });
  it('Admin sees each airline beside its login, without the password', () => {
    const login = (code) => listAirlines(s, ADM).find((r) => r.airline.code === code).login;
    expect(login('SV')).toMatchObject({ username: 'AIR-SV', status: 'Active', must_change: true, last_sign_in_at: null });
    noteSignIn(s, SV.id, { now: NOW });
    expect(login('SV').last_sign_in_at).toBe(new Date(NOW).toISOString());
    expect(JSON.stringify(listAirlines(s, ADM))).not.toContain('first-pass-sv');
    disableStaff(s, SV.id, 'Contact left', ctx(ADM));
    expect(login('SV')).toMatchObject({ status: 'Disabled', disabled_reason: 'Contact left' });
    createStaff(s, { role: ROLE.AIRLINE, name: 'New SV desk', airline_code: 'SV' }, ctx(ADM));
    expect(login('SV')).toMatchObject({ username: 'AIR-SV-2', status: 'Active' });
    s.users = s.users.filter((u) => u.airline_code !== 'GA');
    expect(login('GA')).toBeNull();
  });
  it('sees only its own flights and uploads, and no traveler, bag, tag, residence or exception at all', () => {
    expect(scopeFilter(SV, 'flights', s.flights).map((f) => f.code)).toEqual(['SV 1821']);
    expect(scopeFilter(GA, 'flights', s.flights).map((f) => f.code)).toEqual(['GA 981']);
    for (const c of ['travelers', 'bags', 'bagTags', 'residences', 'exceptions', 'collectionAssignments', 'users']) expect(scopeFilter(SV, c, s[c])).toEqual([]);
    expect(can(SV, 'traveler:read')).toBe(false);
    expect(can(SV, 'tag:import')).toBe(false);
    expect(can(SV, 'flight:create')).toBe(false);
    expect(can(SV, 'airline_docs:receive')).toBe(false);
  });
  it('a message to the airline role reaches only the airline it names', () => {
    notify(s, { role: ROLE.AIRLINE, airline_code: 'SV', title: 'For SV' });
    notify(s, { role: ROLE.AIRLINE, title: 'For nobody' });
    expect(notificationsFor(s, SV).map((n) => n.title)).toEqual(['For SV']);
    expect(notificationsFor(s, GA).map((n) => n.title)).toEqual([]);
  });
});

describe('My flights', () => {
  it('lists its own departures with counts only, and what is missing by passenger (name + booking ref)', () => {
    be.importAirlineFile(s, PAX('SV1001,K1000001,Amal Saeed,SV 1821,2026-06-04,BP1821701'), ctx(BE));
    const rows = portal.myFlights(s, SV, NOW);
    expect(rows.map((r) => r.label)).toEqual(['SV 1821 · 4 Jun']);
    expect(rows[0]).toMatchObject({ passengers: 1, boardingPasses: { received: 0, expected: 1 }, tags: { received: 0, expected: 2 }, status: 'due' });
    expect(JSON.stringify(rows)).not.toMatch(/2700000001|Burj|0551234567|Aziziyah/);
    const m = portal.missingByPassenger(s, SV, rows[0].id);
    expect(m.rows).toEqual([{ name: 'Amal Saeed', booking_ref: 'SV1001', tags: { received: 0, expected: 2 }, boardingPass: 'missing', gaps: ['0 of 2 tag(s)', 'no boarding pass'], complete: false }]);
    const ga = s.flights.find((f) => f.code === 'GA 981');
    expect(() => portal.missingByPassenger(s, SV, ga.id)).toThrow(/not one of yours/);
    expect(() => portal.myFlights(s, BE, NOW)).toThrow(PermissionError);
  });
});

describe('the flight schedule waits for Ops', () => {
  it('is checked at upload and changes no flight until Ops accepts it; the airline is told', () => {
    const sub = portal.submitSchedule(s, SCHEDULE('SV 1822,2026-06-05,14:00,08:00,JED', 'SV 1821,2026-06-04,13:00,07:00,JED'), ctx(SV), { fileName: 'sv.csv' });
    expect(sub).toMatchObject({ kind: 'schedule', status: 'Pending', rows: 2, airline_code: 'SV', file_name: 'sv.csv', submitted_by: 'AIR-SV' });
    expect(sub.result).toMatchObject({ created: ['SV 1822 · 5 Jun'], updated: ['SV 1821 · 4 Jun'] });
    expect(s.flights.some((f) => f.code === 'SV 1822')).toBe(false);
    expect(s.notifications.at(-1)).toMatchObject({ roles: ['ops_manager'], title: 'SV sent a flight schedule (2 lines)' });
    expect(portal.pendingSchedules(s, OPS).map((x) => x.id)).toEqual([sub.id]);
    expect(() => portal.acceptSchedule(s, sub.id, ctx(SV))).toThrow(PermissionError);
    expect(() => portal.acceptSchedule(s, sub.id, ctx(BE))).toThrow(PermissionError);
    portal.acceptSchedule(s, sub.id, ctx(OPS));
    expect(sub.status).toBe('Accepted');
    expect(s.flights.find((f) => f.code === 'SV 1822')).toMatchObject({ from_schedule: true, airline_code: 'SV' });
    expect(notificationsFor(s, SV)[0].title).toBe('Flight schedule accepted');
    expect(notificationsFor(s, GA)).toEqual([]);
    expect(() => portal.acceptSchedule(s, sub.id, ctx(OPS))).toThrow(/already accepted/);
  });
  it('Ops refuses with a reason the airline sees; nothing changes', () => {
    const sub = portal.submitSchedule(s, SCHEDULE('SV 1822,2026-06-05,14:00,08:00,JED'), ctx(SV));
    expect(() => portal.refuseSchedule(s, sub.id, ' ', ctx(OPS))).toThrow(/Say why/);
    portal.refuseSchedule(s, sub.id, 'Wrong cut-off: send 07:00.', ctx(OPS));
    expect(sub).toMatchObject({ status: 'Refused', review_note: 'Wrong cut-off: send 07:00.', reviewed_by: 'OPS-001' });
    expect(s.flights.some((f) => f.code === 'SV 1822')).toBe(false);
    expect(notificationsFor(s, SV)[0].body).toMatch(/Wrong cut-off/);
  });
  it('another airline\'s line, or any line Ops\' import would refuse, refuses the file and is kept as a record', () => {
    expect(() => portal.submitSchedule(s, SCHEDULE('SV 1822,2026-06-05,14:00,08:00,JED', 'GA 982,2026-06-05,14:00,08:00,JED'), ctx(SV))).toThrow(/line 3: GA 982 is not a SV flight/);
    expect(() => portal.submitSchedule(s, SCHEDULE('SV 1822,2026-05-01,14:00,08:00,JED'), ctx(SV))).toThrow(/line 2: SV 1822 on 2026-05-01 is in the past/);
    const history = portal.submissionsFor(s, SV);
    expect(history.map((h) => h.status)).toEqual(['Not accepted', 'Not accepted']);
    expect(portal.pendingSchedules(s, OPS)).toEqual([]);
    expect(portal.submissionsFor(s, GA)).toEqual([]);
    expect(portal.submissionsFor(s, OPS)).toHaveLength(2);
  });
});

describe('the passenger list and the documents file go in at once, through Backend\'s own checks', () => {
  it('passenger list: another airline\'s lines are refused, the rest are imported; Backend is told', () => {
    const sub = portal.submitAirlineFile(s, PAX('SV1001,K1000001,Amal Saeed,SV 1821,2026-06-04,BP1821701', 'GA2002,K2000002,Budi Santoso,GA 981,2026-06-04,BP981702'), ctx(SV));
    expect(sub).toMatchObject({ kind: 'passengers', status: 'Imported', rows: 2, refused: [{ line: 3, reason: 'GA 981 is not a SV flight: send only your own flights.' }] });
    expect(s.travelers.find((t) => t.passport === 'K1000001').airline).toMatchObject({ booking_ref: 'SV1001' });
    expect(s.travelers.find((t) => t.passport === 'K2000002').airline).toBeFalsy();
    expect(s.notifications.at(-1)).toMatchObject({ roles: ['backend'], title: 'SV sent a passenger list (1 passenger)' });
    expect(s.auditLog.some((a) => a.action === 'data.airline_import' && a.user_id === 'AIR-SV')).toBe(true);
  });
  it('documents: the refused lines come back with their reasons, the good ones tag the verified bags', () => withConfig({}, () => {
    be.importAirlineFile(s, PAX('SV1001,K1000001,Amal Saeed,SV 1821,2026-06-04,BP1821701'), ctx(BE));
    be.importHajjMissionFile(s, 'passport,name,group_no\nK1000001,Amal Saeed,G1', ctx(BE));
    const amal = s.travelers.find((t) => t.passport === 'K1000001');
    be.matchAndVerify(s, amal.id, ctx(BE));
    const sub = portal.submitDocuments(s, DOCS(
      'SV1001,K1000001,SV 1821,2026-06-04,BP1821701,0651000011',
      'GA2002,K2000002,GA 981,2026-06-04,BP981702,1261000022',
      'SV1001,K1000001,SV 1821,2026-06-04,BP1821701,651000033',
      'SV1001,K1000001,SV 1821,2026-06-04,BP1821701,0651000044',
    ), ctx(SV), { fileName: 'docs.csv' });
    expect(sub.result).toMatchObject({ rows: 4, accepted: 2, already: 0, tagged: 2 });
    expect(sub.refused).toEqual([
      { line: 3, reason: 'GA 981 is not a SV flight: send only your own flights.' },
      { line: 4, reason: '"651000033" is not a 10-digit tag number.' },
    ]);
    expect(s.bags.filter((b) => b.traveler_id === amal.id).every((b) => b.status === 'Tag Assigned')).toBe(true);
    expect(s.bagTags.some((t) => t.lpn === '1261000022')).toBe(false);
    const row = portal.myFlights(s, SV, NOW)[0];
    expect(row).toMatchObject({ status: 'pack', packSentAt: null, packReceivedAt: null, boardingPasses: { received: 1, expected: 1 }, tags: { received: 2, expected: 2 } });
    expect(portal.missingByPassenger(s, SV, row.id).missing).toBe(0);
    // sent again: nothing twice
    const again = portal.submitDocuments(s, DOCS('SV1001,K1000001,SV 1821,2026-06-04,BP1821701,0651000011'), ctx(SV));
    expect(again.result).toMatchObject({ accepted: 0, already: 1 });
  }));
  it('a file with only another airline\'s lines, or no flight column, is refused whole and kept', () => {
    expect(() => portal.submitDocuments(s, DOCS('GA2002,K2000002,GA 981,2026-06-04,BP981702,1261000022'), ctx(SV))).toThrow(/send only SV flights/);
    expect(() => portal.submitAirlineFile(s, 'name\nX', ctx(SV))).toThrow(/"flight" column/);
    expect(portal.submissionsFor(s, SV).map((x) => [x.kind, x.status])).toEqual([['passengers', 'Not accepted'], ['documents', 'Not accepted']]);
  });
  it('only an airline account can submit, and only with its own permission', () => {
    for (const u of [BE, OPS, ADM, users.checkin]) {
      expect(() => portal.submitDocuments(s, DOCS('SV1001,,SV 1821,,,0651000011'), ctx(u))).toThrow(PermissionError);
      expect(() => portal.submitSchedule(s, SCHEDULE('SV 1822,2026-06-05,14:00,08:00,JED'), ctx(u))).toThrow(PermissionError);
    }
  });
});

describe('Phase 2b: one airline can never change another\'s passenger, and no upload undoes a newer one', () => {
  const by = (passport) => s.travelers.find((t) => t.passport === passport);
  const ga = () => s.flights.find((f) => f.code === 'GA 981');
  beforeEach(() => { be.importAirlineFile(s, PAX('GA2002,K2000002,Budi Santoso,GA 981,2026-06-04,BP981702'), ctx(BE)); s.notifications.length = 0; });

  it('a line with another airline\'s passenger (by passport) is refused, changes nothing, and Backend is told', () => {
    const was = JSON.stringify(by('K2000002'));
    const sub = portal.submitAirlineFile(s, PAX('SV1001,K1000001,Amal Saeed,SV 1821,2026-06-04,BP1821701', 'SV9,k2000002,Budi Santoso,SV 1821,2026-06-04,BP9'), ctx(SV));
    expect(sub.refused).toEqual([{ line: 3, reason: expect.stringMatching(/passport k2000002 is on another airline's flight/) }]);
    expect(sub.refused[0].reason).not.toMatch(/GA|Garuda/);
    expect(JSON.stringify(by('K2000002'))).toBe(was);
    expect(notificationsFor(s, BE).map((n) => n.title)).toEqual(expect.arrayContaining(['SV listed 1 passenger(s) of another airline', 'SV sent a passenger list (1 passenger)']));
  });
  it('a file whose every line is refused is kept, and Backend is still told', () => {
    expect(() => portal.submitAirlineFile(s, PAX('SV9,K2000002,Budi Santoso,SV 1821,2026-06-04,BP9'), ctx(SV))).toThrow(/No line could be imported\. Line 2: The passenger/);
    expect(portal.submissionsFor(s, SV)[0]).toMatchObject({ status: 'Not accepted', refused: [{ line: 2 }] });
    expect(notificationsFor(s, BE)[0].title).toBe('SV listed 1 passenger(s) of another airline');
    expect(by('K2000002').flight_id).toBe(ga().id);
  });
  it('the same booking reference at two airlines is two passengers', () => {
    portal.submitAirlineFile(s, PAX('GA2002,K7777777,Chandra Ali,SV 1821,2026-06-04,BP7'), ctx(SV));
    expect(by('K2000002')).toMatchObject({ name: 'Budi Santoso', flight_id: ga().id, booking_ref: 'GA2002' });
    expect(by('K7777777')).toMatchObject({ name: 'Chandra Ali', booking_ref: 'GA2002' });
    expect(new Set(s.travelers.map((t) => t.id)).size).toBe(s.travelers.length);
  });
  it('Backend may still move a passenger who really changed airline', () => {
    expect(() => be.importAirlineFile(s, PAX('SV9,K2000002,Budi Santoso,SV 1821,2026-06-04,BP9'), ctx(BE))).not.toThrow();
    expect(s.travelers.filter((t) => t.passport === 'K2000002')).toHaveLength(1);
  });
  it('a line with an empty name, passport or booking reference is refused; the rest go in', () => {
    const n = s.travelers.length;
    const sub = portal.submitAirlineFile(s, PAX('SV1001,K1000001,Amal Saeed,SV 1821,2026-06-04,BP1821701', 'SV3,,No Passport,SV 1821,2026-06-04,', 'SV4,K4,,SV 1821,2026-06-04,', ',K5,No Ref,SV 1821,2026-06-04,'), ctx(SV));
    expect(sub.refused.map((r) => [r.line, r.reason])).toEqual([[3, '"passport" is empty.'], [4, '"name" is empty.'], [5, '"booking_ref" is empty.']]);
    expect(s.travelers).toHaveLength(n);
    expect(() => be.importAirlineFile(s, PAX('SV3,,No Passport,SV 1821,2026-06-04,'), ctx(BE))).toThrow(/line 2: "passport" is empty/);
  });

  it('a newer schedule for the same departures replaces the one still waiting', () => {
    const old = portal.submitSchedule(s, SCHEDULE('SV 1821,2026-06-04,13:00,07:00,JED'), ctx(SV));
    const other = portal.submitSchedule(s, SCHEDULE('GA 981,2026-06-04,13:00,07:00,JED'), ctx(GA));
    const next = portal.submitSchedule(s, SCHEDULE('SV1821,2026-06-04,15:00,09:00,JED', 'SV 1822,2026-06-05,14:00,08:00,JED'), ctx(SV));
    expect(old).toMatchObject({ status: 'Replaced', review_note: `Replaced by a newer schedule (${next.id}).` });
    expect(portal.pendingSchedules(s, OPS).map((x) => x.id).sort()).toEqual([other.id, next.id].sort());
    expect(() => portal.acceptSchedule(s, old.id, ctx(OPS))).toThrow(/already replaced/);
  });
  it('one that also names other flights stays, and Ops must settle it first', () => {
    const old = portal.submitSchedule(s, SCHEDULE('SV 1821,2026-06-04,13:00,07:00,JED', 'SV 1822,2026-06-05,14:00,08:00,JED'), ctx(SV));
    const next = portal.submitSchedule(s, SCHEDULE('SV 1821,2026-06-04,15:00,09:00,JED'), ctx(SV));
    expect(old.status).toBe('Pending');
    expect(() => portal.acceptSchedule(s, next.id, ctx(OPS))).toThrow(/older schedule .* Accept or refuse that one first/);
    portal.acceptSchedule(s, old.id, ctx(OPS));
    portal.acceptSchedule(s, next.id, ctx(OPS));
    expect(new Date(s.flights.find((f) => f.code === 'SV 1821').cut_off_at).toISOString()).toBe('2026-06-04T06:00:00.000Z'); // 09:00 Riyadh, the newer one
    expect(s.flights.some((f) => f.code === 'SV 1822')).toBe(true);
  });
});
