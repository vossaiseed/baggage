/**
 * The airline's pre-printed boarding passes and bag tags: the airline sends their numbers in its documents file, due
 * 48 h before the cut-off (shared/services/airlineDocsService.js). Backend imports and verifies it; the tags it brings
 * are the only tags. Ops is told when it arrives; Ops and Backend are warned once when it has not.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import * as docs from '../../shared/services/airlineDocsService.js';
import * as be from '../../shared/services/backendService.js';
import { importAirlinePolicyFile } from '../../shared/services/adminService.js';
import { PermissionError } from '../../shared/rbac.js';
import { schedule, users, withConfig } from './helpers.js';

const NOW = new Date('2026-06-01T06:00:00Z').getTime();
const H = 3600_000;
let s; let BE;
const ctx = (user, now = NOW) => ({ user, now });
const told = (title) => s.notifications.filter((n) => title.test(n.title));

/** A seeded flight with travelers, its cut-off set `hours` from NOW and confirmed. */
function flightIn(hours) {
  const f = s.flights.find((x) => x.status !== 'Cancelled' && s.travelers.some((t) => t.flight_id === x.id && !t.legacy));
  f.cut_off_at = new Date(NOW + hours * H).toISOString();
  f.cut_off_provisional = false;
  return f;
}

beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: NOW });
  BE = s.users.find((u) => u.id === 'BE-001');
});

describe('what the airline must hand over', () => {
  it('is due 48 h before the cut-off: a boarding pass per traveler who has one, a tag per bag', () => {
    const f = flightIn(72);
    const row = docs.docsBoard(s, BE, NOW).find((r) => r.flight.id === f.id);
    expect(row.dueAt).toBe(new Date(NOW + 24 * H).toISOString());
    expect(row.status).toBe('due');
    expect(row.minutesLeft).toBe(24 * 60);
    const travelers = s.travelers.filter((t) => t.flight_id === f.id && !t.legacy && !t.data_rejected);
    expect(row.expected.boardingPasses).toBe(travelers.filter((t) => t.airline?.boarding_pass_no || t.boarding_pass_no).length);
    expect(row.expected.boardingPasses).toBeGreaterThan(0);
    expect(row.expected.tags).toBeGreaterThan(0);
  });
  it('is overdue once the 48 h mark has passed with nothing received', () => {
    flightIn(30);
    expect(docs.docsBoard(s, BE, NOW).some((r) => r.status === 'overdue')).toBe(true);
  });
  it('is read by Backend, Ops and System Admin, and imported by Backend only', () => {
    for (const u of [users.ops, users.admin]) expect(() => docs.docsBoard(s, u, NOW)).not.toThrow();
    expect(() => docs.docsBoard(s, users.checkin, NOW)).toThrow(PermissionError);
    for (const u of [users.ops, users.admin, users.checkin]) {
      expect(() => docs.importAirlineDocsFile(s, 'booking_ref,flight,tag_no\nX,SV 1821,0650000001', ctx(u))).toThrow(PermissionError);
    }
  });
});

/**
 * From an empty database, as in the apps (no sample records, so the simulated airline gives no tag): Admin's policy,
 * Ops' schedule, Backend's three files for two SV travelers, verified. Their bags then wait for the airline's tags.
 */
function emptyStart() {
  s = createStore({ storage: null, baseAccounts: true, demoData: false }).get();
  BE = s.users.find((u) => u.id === 'BE-001');
  const admin = s.users.find((u) => u.id === 'ADM-001');
  importAirlinePolicyFile(s, 'code,name,btic_codes,bags_allowed,extra_bags_max,max_bag_weight_kg,data_feed_status\nSV,Saudia,065,2,1,23,Connected', ctx(admin));
  schedule(s, [{ code: 'SV 1821', date: '2026-06-04', departure: '12:00', cutOff: '06:00' }], NOW);
  const people = [['2700000001', 'Amal Saeed', 'K1000001', 'SV1001', 'BP1821701'], ['2700000002', 'Basim Odeh', 'K1000002', 'SV1002', 'BP1821702']];
  be.importNusukFile(s, ['nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark', ...people.map(([n, name, p]) => `${n},${name},${p},SV 1821,Burj Al Noor,1,,Aziziyah,,`)].join('\n'), ctx(BE));
  be.importAirlineFile(s, ['booking_ref,passport,name,flight,boarding_pass_no', ...people.map(([, name, p, ref, bp]) => `${ref},${p},${name},SV 1821,${bp}`)].join('\n'), ctx(BE));
  be.importHajjMissionFile(s, ['passport,name,group_no', ...people.map(([, name, p]) => `${p},${name},G1`)].join('\n'), ctx(BE));
  for (const t of s.travelers) be.matchAndVerify(s, t.id, ctx(BE));
  return s.flights.find((f) => f.code === 'SV 1821');
}
const FILE = (...lines) => ['booking_ref,passport,flight,flight_date,boarding_pass_no,tag_no', ...lines].join('\n');
const GOOD = ['SV1001,K1000001,SV 1821,2026-06-04,BP1821701,0651000011', 'SV1001,K1000001,SV 1821,2026-06-04,BP1821701,0651000022',
  'SV1002,K1000002,SV 1821,2026-06-04,BP1821702,0651000033', ',K1000002,SV 1821,,BP 1821 702,0651000044'];

describe('Backend imports the airline documents file', () => {
  it('no tag is made by Check In: verified bags wait at Data Verified until the file brings theirs', () => withConfig({}, () => {
    const f = emptyStart();
    expect(s.bags.filter((b) => b.flight_id === f.id).map((b) => [b.status, b.airline_tag_no ?? null])).toEqual(Array(4).fill(['Data Verified', null]));
    expect(s.bagTags).toHaveLength(0);
    const r = docs.importAirlineDocsFile(s, FILE(...GOOD), ctx(BE));
    expect(r).toMatchObject({ rows: 4, accepted: 4, already: 0, rejected: [], flights: ['SV 1821 · 4 Jun'], tagged: 4 });
    expect(s.bags.filter((b) => b.flight_id === f.id).every((b) => b.status === 'Tag Assigned' && /^065\d{7}$/.test(b.airline_tag_no))).toBe(true);
    expect(s.bagTags.every((t) => t.source === 'Airline documents' && t.status === 'Released')).toBe(true);
    // the second traveler, found by passport on the last line, got that tag
    const basim = s.travelers.find((t) => t.passport === 'K1000002');
    expect(s.bags.filter((b) => b.traveler_id === basim.id).map((b) => b.airline_tag_no).sort()).toEqual(['0651000033', '0651000044']);
    expect(f.airline_docs).toMatchObject({ boarding_passes: 2, tags: 4, late: false, received_by: 'BE-001' });
    expect(docs.docsRow(s, f, NOW).status).toBe('pack'); // the numbers are in, the printed pack is not
    docs.receivePack(s, f.id, ctx(BE));
    expect(docs.docsRow(s, f, NOW).status).toBe('received');
    const n = told(/Airline documents received/);
    expect(n).toHaveLength(1);
    expect(n[0].roles).toEqual(['ops_manager']);
  }));
  it('every line is verified; a wrong one is refused with its reason and the rest are kept', () => withConfig({}, () => {
    const f = emptyStart();
    const r = docs.importAirlineDocsFile(s, FILE(
      GOOD[0],
      'SV1001,,SV 9999,,BP1821701,0651000055', // flight not in the schedule
      'NOPE,,SV 1821,,BP1821701,0651000066', // nobody with that booking ref
      'SV1002,,SV 1821,,BP1821701,0651000077', // Amal's pass on Basim's line
      'SV1002,,SV 1821,,BP1821702,651000088', // 9 digits
      'SV1002,,SV 1821,,BP1821702,1261000099', // another airline's issuer code
      'SV1002,,SV 1821,,BP1821702,0651000011', // on line 2 already
      'SV1001,,SV 1821,,BP1821701,0651000111', 'SV1001,,SV 1821,,BP1821701,0651000122', // 2nd and 3rd ok (2 + 1 extra)
      'SV1001,,SV 1821,,BP1821701,0651000133', // the 4th is one too many
    ), ctx(BE));
    expect(r.accepted).toBe(3);
    expect(r.rejected.map((x) => [x.line, x.reason])).toEqual([
      [3, 'SV 9999 is not in the flight schedule.'],
      [4, 'No traveler with booking ref NOPE is on SV 1821 · 4 Jun.'],
      [5, "Boarding pass BP1821701 is not Basim Odeh's (the airline file gave BP1821702)."],
      [6, '"651000088" is not a 10-digit tag number.'],
      [7, "Issuer code 126 is not in SV's allowed list (065)."],
      [8, 'Tag 0651000011 is on two lines of this file.'],
      [11, 'Amal Saeed may check in 3 bag(s) on SV (2 + 1 extra): this tag is one too many.'],
    ]);
    expect(docs.docsRow(s, f, NOW).status).toBe('short'); // Basim has no tags yet
    const n = told(/Airline documents short/);
    expect(n[0].roles).toEqual(['ops_manager', 'backend']);
    // the airline has a message of its own, for its own flight only
    expect(told(/^Documents still missing/).map((x) => [x.roles, x.airline_code])).toEqual([[['airline'], 'SV']]);
  }));
  it('the same file twice adds nothing twice; a file before verifying tags the bags when Backend verifies', () => withConfig({}, () => {
    emptyStart();
    docs.importAirlineDocsFile(s, FILE(...GOOD), ctx(BE));
    const again = docs.importAirlineDocsFile(s, FILE(...GOOD), ctx(BE, NOW + H));
    expect(again).toMatchObject({ accepted: 0, already: 4, rejected: [] });
    expect(s.bagTags).toHaveLength(4);
    // a fresh start: the file arrives first, Backend verifies after
    s = createStore({ storage: null, baseAccounts: true, demoData: false }).get();
    BE = s.users.find((u) => u.id === 'BE-001');
    const admin = s.users.find((u) => u.id === 'ADM-001');
    importAirlinePolicyFile(s, 'code,name,btic_codes,bags_allowed,extra_bags_max,max_bag_weight_kg,data_feed_status\nSV,Saudia,065,2,1,23,Connected', ctx(admin));
    schedule(s, [{ code: 'SV 1821', date: '2026-06-04' }], NOW);
    be.importNusukFile(s, 'nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark\n2700000001,Amal Saeed,K1000001,SV 1821,Burj Al Noor,1,,Aziziyah,,', ctx(BE));
    be.importAirlineFile(s, 'booking_ref,passport,name,flight,boarding_pass_no\nSV1001,K1000001,Amal Saeed,SV 1821,BP1821701', ctx(BE));
    be.importHajjMissionFile(s, 'passport,name,group_no\nK1000001,Amal Saeed,G1', ctx(BE));
    expect(docs.importAirlineDocsFile(s, FILE(GOOD[0], GOOD[1]), ctx(BE))).toMatchObject({ accepted: 2, tagged: 0 });
    be.matchAndVerify(s, s.travelers[0].id, ctx(BE));
    expect(s.bags.map((b) => [b.status, b.airline_tag_no])).toEqual([['Tag Assigned', '0651000011'], ['Tag Assigned', '0651000022']]);
  }));
  it('refuses a file without the columns it needs, and an empty one', () => withConfig({}, () => {
    emptyStart();
    expect(() => docs.importAirlineDocsFile(s, 'flight,tag_no\nSV 1821,0651000011', ctx(BE))).toThrowError(/booking_ref or passport/);
    expect(() => docs.importAirlineDocsFile(s, '', ctx(BE))).toThrowError(/no rows/);
  }));
  it('late: recorded as late and the alert is a warning', () => withConfig({}, () => {
    const f = emptyStart();
    expect(docs.importAirlineDocsFile(s, FILE(...GOOD), ctx(BE, new Date(f.cut_off_at).getTime() - 10 * H)).tagged).toBe(4);
    docs.receivePack(s, f.id, ctx(BE)); // the pack came in time, its numbers did not
    expect(docs.docsRow(s, f, NOW).status).toBe('received_late');
    expect(told(/Airline documents received/)[0]).toMatchObject({ severity: 'warning' });
    expect(told(/Airline documents received/)[0].body).toMatch(/after the 48 h deadline/);
  }));
});

describe('the 48-hour warning', () => {
  it('warns Ops, Backend and the airline once per cut-off, and not before the deadline', () => {
    const f = flightIn(50);
    const others = s.flights.filter((x) => x.id !== f.id);
    for (const o of others) o.cut_off_at = new Date(NOW + 200 * H).toISOString();
    expect(docs.warnMissingAirlineDocs(s, ctx(BE))).toBe(0);
    expect(docs.warnMissingAirlineDocs(s, ctx(users.ops, NOW + 3 * H))).toBe(1);
    expect(docs.warnMissingAirlineDocs(s, ctx(BE, NOW + 4 * H))).toBe(0); // already warned for this cut-off
    const n = told(/No airline documents yet/);
    expect(n).toHaveLength(1);
    expect(n[0].roles).toEqual(['ops_manager', 'backend']);
    expect(told(/^Your documents are overdue/).map((x) => [x.roles, x.airline_code])).toEqual([[['airline'], f.airline_code]]);
    // Ops moves the cut-off: a new deadline, a new warning once it passes
    f.cut_off_at = new Date(NOW + 40 * H).toISOString();
    expect(docs.warnMissingAirlineDocs(s, ctx(BE, NOW + 4 * H))).toBe(1);
  });
  it('never warns for documents already received, a cancelled flight or a provisional cut-off', () => {
    const f = flightIn(10);
    for (const o of s.flights.filter((x) => x.id !== f.id)) o.cut_off_at = new Date(NOW + 200 * H).toISOString();
    f.cut_off_provisional = true;
    expect(docs.warnMissingAirlineDocs(s, ctx(BE))).toBe(0);
    f.cut_off_provisional = false;
    f.status = 'Cancelled';
    expect(docs.warnMissingAirlineDocs(s, ctx(BE))).toBe(0);
    f.status = 'Scheduled';
    f.airline_docs = { received_at: new Date(NOW).toISOString(), boarding_passes: 1, tags: 1, late: false };
    expect(docs.warnMissingAirlineDocs(s, ctx(BE))).toBe(0);
  });
  it('is refused to roles that do not read the airline documents', () => {
    expect(() => docs.warnMissingAirlineDocs(s, ctx(users.checkin))).toThrow(PermissionError);
  });
});
