import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture, SAMPLE_TAG_FILES } from '../../shared/seed/departure.js';
import * as tags from '../../shared/services/tagService.js';
import * as be from '../../shared/services/backendService.js';
import { closureChecklist } from '../../shared/services/flightService.js';
import * as tv from '../../shared/services/travelerService.js';
import * as ck from '../../shared/services/checkinService.js';
import * as ar from '../../shared/services/areaService.js';
import * as transport from '../../shared/services/transportService.js';
import { recordScan } from '../../shared/services/scanService.js';
import { createReadFilter, inferSymbology, symbologyFromFormat } from '../../shared/scan/readFilter.js';
import { PermissionError } from '../../shared/rbac.js';
import { ServiceError } from '../../shared/services/errors.js';
import { areaStaff } from './helpers.js';

const NOW = new Date('2026-06-01T06:00:00Z').getTime();
let s; let BE; let CHK1; let CHK2;
const ctx = (user) => ({ user, now: NOW });
const trav = (nid) => s.travelers.find((t) => t.nusuk_id === nid);
const csv = (id) => SAMPLE_TAG_FILES.find((f) => f.id === id).csv;
const asg = (nid) => s.collectionAssignments.find((a) => a.traveler_id === trav(nid).id);
const hand = (value, method = 'HANDHELD', symbology) => ({ value, method, symbology, device_id: 'DEV-TEST' });

/** Backend prepares a flight: Match & verify tags its bags (QR + airline tag, released). The CSV import only adds spare, unreleased tags. */
function prepare(code, file) {
  for (const r of be.dataRows(s)) if (r.flight === code && r.match.status === 'matched' && !r.traveler.data_verified) be.matchAndVerify(s, r.traveler.id, ctx(BE));
  tags.importTagBatch(s, { csv: csv(file) }, ctx(BE));
  tags.assignTags(s, code, ctx(BE));
  tags.releaseTags(s, code, ctx(BE));
}
/** Book Ahmad (GA 981) so we have a GA collection. */
function bookAhmad(bags = 2) {
  const t = trav('2000000004');
  return tv.openCollection(s, t.id, { bags }, { system: true, now: NOW }).assignment;
}
/** Walk an assignment to "Arrived + identity verified" (Nusuk ID scanned) + the boarding pass handed over. */
function arrive(a, user) {
  ck.startRoute(s, a.id, {}, ctx(user));
  ck.markArrived(s, a.id, { gps: { lat: 21.4, lng: 39.8 } }, ctx(user));
  const t = s.travelers.find((x) => x.id === a.traveler_id);
  ck.confirmIdentity(s, a.id, { nusukId: t.nusuk_id, method: 'CAMERA', symbology: 'QR', photoOk: true }, ctx(user));
  if (ck.boardingPassOf(t)) ck.handBoardingPass(s, a.id, { value: ck.boardingPassOf(t), method: 'HANDHELD' }, ctx(user));
}
/** Weigh all + scan the airline tag of every bag. */
function weighAndTag(a, user, kg = 20) {
  const bags = ck.activeBags(s, a);
  ck.recordWeights(s, a.id, Object.fromEntries(bags.map((b) => [b.id, kg])), ctx(user));
  for (const b of bags) {
    if (b.airline_tag_no) expect(ck.scanTag(s, a.id, b.id, hand(b.airline_tag_no, 'HANDHELD', 'ITF'), ctx(user)).ok).toBe(true);
  }
}

beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: NOW });
  BE = s.users.find((u) => u.id === 'BE-001');
  ({ CHK1, CHK2 } = areaStaff(s)); // Aziziyah, Al-Awali (and Shisha) — the demo's one account is narrowed to test area scope
});

describe('assignment list', () => {
  it('shows only my area, grouped by flight, with P-rank, boarding pass, address and a maps link', () => {
    const groups = ck.listAssignments(s, CHK1, { now: NOW });
    const items = groups.flatMap((g) => g.items);
    expect(items.map((i) => i.traveler.nusuk_id).sort()).toEqual(['2000000001', '2000000007']); // Siti (SV), Rizwan (PK) — Aziziyah
    const siti = items.find((i) => i.traveler.nusuk_id === '2000000001');
    expect(siti).toMatchObject({ priority: 1, boardingPass: 'Verified', bags: expect.any(Array) });
    expect(siti.bags).toHaveLength(2);
    expect(siti.mapsUrl).toMatch(/maps\?q=21\.42/);
    expect(items.find((i) => i.traveler.nusuk_id === '2000000007').priority).toBe(3);
    expect(ck.listAssignments(s, CHK2, { now: NOW }).flatMap((g) => g.items).map((i) => i.traveler.nusuk_id)).toEqual(['2000000002']);
  });
  it('groups by flight, the most urgent flight first', () => {
    const g = ck.listAssignments(s, CHK1, { now: NOW });
    expect(g.map((x) => [x.flight.code, x.items.map((i) => i.priority)])).toEqual([['SV 1821', [1]], ['PK 760', [3]]]);
  });
  it('lists my flights most urgent first, with customers, bags and what is left to collect', () => {
    const rows = ck.listFlights(s, CHK1, { now: NOW });
    expect(rows.map((r) => [r.flight.code, r.priority, r.customers, r.toCollect, r.done, r.bags])).toEqual([['SV 1821', 1, 1, 1, 0, 2], ['PK 760', 3, 1, 1, 0, 2]]);
    expect(ck.listFlights(s, CHK2, { now: NOW }).map((r) => r.flight.code)).toEqual(['SV 1821']); // only my area
  });
  it('a flight with nothing left to collect drops below the flights that still need a visit; absent counts as absent; cancelled is left out', () => {
    asg('2000000001').status = 'Handed to Transport'; // Siti — SV 1821 is now finished in my area
    let rows = ck.listFlights(s, CHK1, { now: NOW });
    expect(rows.map((r) => r.flight.code)).toEqual(['PK 760', 'SV 1821']);
    expect(rows[1]).toMatchObject({ toCollect: 0, done: 1, band: 'done', priority: null });
    asg('2000000007').status = 'Traveler Absent'; // Rizwan — PK 760 still needs attention (another visit)
    rows = ck.listFlights(s, CHK1, { now: NOW });
    expect(rows[0]).toMatchObject({ flight: { code: 'PK 760' }, toCollect: 0, absent: 1 });
    asg('2000000007').status = 'Cancelled';
    expect(ck.listFlights(s, CHK1, { now: NOW }).map((r) => r.flight.code)).toEqual(['SV 1821']);
  });
  it('shows one flight’s customers, still-to-collect first; nothing for a flight I have no collections on', () => {
    const siti = asg('2000000001'); const asif = asg('2000000002');
    asif.collection_area_id = siti.collection_area_id; // two SV 1821 customers in my area
    siti.status = 'Collected';
    const data = ck.flightCustomers(s, CHK1, 'FLT-SV-1821', { now: NOW });
    expect(data).toMatchObject({ customers: 2, toCollect: 1, done: 1, priority: 1 });
    expect(data.flight.code).toBe('SV 1821');
    expect(data.items.map((i) => i.traveler.nusuk_id)).toEqual(['2000000002', '2000000001']); // Asif still to collect, Siti collected
    expect(data.items[0]).toMatchObject({ mapsUrl: expect.stringMatching(/maps/), bags: expect.any(Array) });
    expect(ck.flightCustomers(s, CHK1, 'FLT-GA-981', { now: NOW })).toBeNull();
    expect(ck.flightCustomers(s, CHK1, 'FLT-PK-760', { now: NOW }).items.map((i) => i.traveler.nusuk_id)).toEqual(['2000000007']);
  });
  it('released tags ready are shown per traveler', () => {
    prepare('SV 1821', 'sv');
    const item = ck.listAssignments(s, CHK1, { now: NOW }).flatMap((g) => g.items).find((i) => i.traveler.nusuk_id === '2000000001');
    expect(item.releasedTags).toBe(2);
  });
  it('nearest-neighbour route order', () => {
    const ord = ck.routeOrder({ lat: 0, lng: 0 }, [{ id: 'far', lat: 0, lng: 0.3 }, { id: 'near', lat: 0, lng: 0.05 }, { id: 'mid', lat: 0, lng: 0.15 }, { id: 'nopos' }]);
    expect(ord).toEqual(['near', 'mid', 'far', 'nopos']);
  });
  it('RBAC: a Check-in Staff cannot touch another area’s assignment', () => {
    expect(() => ck.startRoute(s, asg('2000000001').id, {}, ctx(CHK2))).toThrow(PermissionError);
  });
});

describe('route → arrived → identity', () => {
  it('start route sets En Route + ETA, notifies the traveler; arrived captures GPS; order is enforced', () => {
    const a = asg('2000000001');
    expect(() => ck.markArrived(s, a.id, {}, ctx(CHK1))).toThrowError(/Start the route/);
    ck.startRoute(s, a.id, { etaMinutes: 15 }, ctx(CHK1));
    expect(a).toMatchObject({ status: 'En Route', route_order: 1, check_in_staff_id: 'CHK-001' });
    expect(new Date(a.eta).getTime() - NOW).toBe(15 * 60e3);
    expect(s.notifications.some((n) => n.traveler_id === a.traveler_id && /on the way/.test(n.title))).toBe(true);
    expect(tv.trackingFor(s, a.traveler_id).collector).toMatchObject({ name: 'Omar' });
    ck.markArrived(s, a.id, { gps: { lat: 21.4231, lng: 39.8742, accuracy: 8 } }, ctx(CHK1));
    expect(a).toMatchObject({ status: 'Arrived', gps: { lat: 21.4231, lng: 39.8742 } });
    expect(a.arrived_at).toBeTruthy();
  });
  it('identity: the Nusuk ID card is scanned; a wrong ID / no photo is refused; 3 wrong IDs raise Data Mismatch', () => {
    be.matchAndVerify(s, trav('2000000001').id, ctx(BE));
    const a = asg('2000000001');
    ck.startRoute(s, a.id, {}, ctx(CHK1)); ck.markArrived(s, a.id, {}, ctx(CHK1));
    expect(() => ck.confirmIdentity(s, a.id, { nusukId: '2000000001', method: 'CAMERA', photoOk: false }, ctx(CHK1))).toThrowError(/photo/);
    expect(() => ck.confirmIdentity(s, a.id, { nusukId: '', method: 'CAMERA', photoOk: true }, ctx(CHK1))).toThrowError(/Nusuk ID card/);
    // the passport no longer opens the door for a traveler Nusuk named
    expect(() => ck.confirmIdentity(s, a.id, { last4: '4567', photoOk: true }, ctx(CHK1))).toThrowError(/Nusuk ID card/);
    for (let i = 0; i < 2; i++) expect(() => ck.confirmIdentity(s, a.id, { nusukId: '2000000002', method: 'CAMERA', photoOk: true }, ctx(CHK1))).toThrowError(expect.objectContaining({ persist: true, message: expect.stringMatching(/does not match/) }));
    expect(s.exceptions.some((e) => e.type === 'Data Mismatch')).toBe(false);
    expect(() => ck.confirmIdentity(s, a.id, { nusukId: '2000000002', method: 'MANUAL', photoOk: true }, ctx(CHK1))).toThrowError(/does not match/);
    expect(s.exceptions.some((e) => e.type === 'Data Mismatch' && e.assignment_id === a.id && /Nusuk ID/.test(e.notes))).toBe(true);
    // typed by hand when the card will not scan: spaces and dashes do not matter, it is logged MANUAL
    ck.confirmIdentity(s, a.id, { nusukId: '2000-000 001', method: 'MANUAL', photoOk: true }, ctx(CHK1));
    expect(a.identity).toMatchObject({ verified: true, by_document: 'nusuk_id', method: 'MANUAL' });
    const reads = s.scanEvents.filter((e) => e.step === 'RESIDENCE_NUSUK_ID' && e.assignment_id === a.id);
    expect(reads.map((e) => e.result)).toEqual(['UNKNOWN', 'UNKNOWN', 'UNKNOWN', 'OK']);
    expect(reads.at(-1)).toMatchObject({ method: 'MANUAL', bag_id: null });
  });
  it('identity: a traveler with no Nusuk ID (verified from flight data) is checked by passport instead', () => {
    const t = trav('2000000001');
    be.matchAndVerify(s, t.id, ctx(BE));
    const a = asg('2000000001');
    t.nusuk_id = null;
    ck.startRoute(s, a.id, {}, ctx(CHK1)); ck.markArrived(s, a.id, {}, ctx(CHK1));
    expect(() => ck.confirmIdentity(s, a.id, { last4: '0000', photoOk: true }, ctx(CHK1))).toThrowError(/passport do not match/);
    ck.confirmIdentity(s, a.id, { last4: '4567', photoOk: true }, ctx(CHK1));
    expect(a.identity).toMatchObject({ verified: true, by_document: 'passport_last4' });
  });
  it('boarding pass: the airline\'s pre-printed pass is scanned and handed over; the bags wait for it', () => {
    prepare('SV 1821', 'sv');
    const a = asg('2000000001'); const t = trav('2000000001');
    ck.startRoute(s, a.id, {}, ctx(CHK1)); ck.markArrived(s, a.id, {}, ctx(CHK1));
    expect(() => ck.handBoardingPass(s, a.id, { value: 'BP-SV1821-001', method: 'HANDHELD' }, ctx(CHK1))).toThrowError(/identity/);
    ck.confirmIdentity(s, a.id, { nusukId: t.nusuk_id, method: 'CAMERA', photoOk: true }, ctx(CHK1));
    const [first] = ck.activeBags(s, a);
    const early = expect.objectContaining({ code: 'BOARDING_PASS_FIRST' });
    expect(() => ck.checkBagCount(s, a.id, { presented: 2 }, ctx(CHK1))).toThrowError(early);
    expect(() => ck.recordWeights(s, a.id, { [first.id]: 20 }, ctx(CHK1))).toThrowError(early);
    expect(() => ck.scanTag(s, a.id, first.id, hand(first.airline_tag_no), ctx(CHK1))).toThrowError(early);
    expect(first.weight_kg ?? null).toBeNull();
    expect(ck.countMatch(s, a.id)).toMatchObject({ ok: false, boardingPass: 'to_hand' });
    expect(() => ck.completeCheckin(s, a.id, ctx(CHK1))).toThrowError(/Boarding pass not given/);
    // another traveler's pass is refused and recorded
    const wrong = ck.handBoardingPass(s, a.id, { value: 'BP-SV1821-002', method: 'HANDHELD' }, ctx(CHK1));
    expect(wrong).toMatchObject({ ok: false });
    expect(wrong.message).toMatch(/not Siti/);
    const right = ck.handBoardingPass(s, a.id, { value: 'bp sv1821 001', method: 'MANUAL' }, ctx(CHK1));
    expect(right.ok).toBe(true);
    expect(a.boarding_pass).toMatchObject({ handed: true, no: ck.boardingPassOf(t), method: 'MANUAL' });
    expect(ck.handBoardingPass(s, a.id, { value: ck.boardingPassOf(t), method: 'HANDHELD' }, ctx(CHK1)).message).toMatch(/already/);
    expect(s.scanEvents.filter((e) => e.step === 'RESIDENCE_BOARDING_PASS').map((e) => e.result)).toEqual(['UNKNOWN', 'OK', 'DUPLICATE']);
    weighAndTag(a, CHK1);
    ck.completeCheckin(s, a.id, ctx(CHK1));
    expect(a.receipt.boarding_pass_no).toBe(ck.boardingPassOf(t));
  });
  it('boarding pass: a traveler the airline gave none has nothing to hand over and is not held', () => {
    prepare('SV 1821', 'sv');
    const a = asg('2000000001'); const t = trav('2000000001');
    t.boarding_pass_no = null; if (t.airline) t.airline.boarding_pass_no = null;
    ck.startRoute(s, a.id, {}, ctx(CHK1)); ck.markArrived(s, a.id, {}, ctx(CHK1));
    ck.confirmIdentity(s, a.id, { nusukId: t.nusuk_id, method: 'CAMERA', photoOk: true }, ctx(CHK1));
    expect(() => ck.handBoardingPass(s, a.id, { value: 'X', method: 'MANUAL' }, ctx(CHK1))).toThrowError(/no boarding pass/);
    weighAndTag(a, CHK1);
    expect(ck.countMatch(s, a.id)).toMatchObject({ ok: true, boardingPass: 'none' });
  });
  it('not verified by Backend → "call supervisor" and STOP; Ops is notified; nothing else works', () => {
    const a = asg('2000000001');
    ck.startRoute(s, a.id, {}, ctx(CHK1)); ck.markArrived(s, a.id, {}, ctx(CHK1));
    expect(() => ck.confirmIdentity(s, a.id, { nusukId: '2000000001', photoOk: true }, ctx(CHK1))).toThrowError(/call your supervisor/i);
    expect(a.supervisor_called).toBe(true);
    // the screen saves a refusal flagged `persist`, so the alert and the attempt count are not lost with the tab
    try { ck.confirmIdentity(s, a.id, { nusukId: '2000000001', photoOk: true }, ctx(CHK1)); } catch (e) { expect(e.persist).toBe(true); }
    expect(s.notifications.some((n) => n.roles.includes('ops_manager') && /Supervisor needed/.test(n.title))).toBe(true);
    expect(() => ck.recordWeights(s, a.id, {}, ctx(CHK1))).toThrowError(/identity/);
  });
});

describe('traveler absent', () => {
  it('marks Traveler Absent, raises the exception, tells the traveler, and the staff can visit again while collection is open', () => {
    const a = asg('2000000003'); // Fatima, SV 1821 (Shisha) — the demo absentee
    const chk3 = s.users.find((u) => u.id === 'CHK-003');
    expect(a.demo_absent).toBe(true);
    ck.startRoute(s, a.id, {}, ctx(chk3));
    const r = ck.markAbsent(s, a.id, ctx(chk3));
    expect(r).toMatchObject({ revisitOffered: true, opsNotified: false });
    expect(a.status).toBe('Traveler Absent');
    expect(s.exceptions.some((e) => e.type === 'Traveler Absent' && e.assignment_id === a.id)).toBe(true);
    expect(tv.trackingFor(s, a.traveler_id, { now: NOW })).toMatchObject({ canRevisit: true, banners: [expect.objectContaining({ kind: 'absent' })] });
    ck.revisitAssignment(s, a.id, ctx(chk3));
    expect(a).toMatchObject({ status: 'Rescheduled', eta: null });
    expect(s.notifications.some((n) => n.traveler_id === a.traveler_id && /visit again/i.test(n.title))).toBe(true);
  });
  it('collection window over → no second visit, Ops is notified instead', () => {
    const a = asg('2000000001');
    ck.startRoute(s, a.id, {}, ctx(CHK1));
    const late = { ...ctx(CHK1), now: NOW + 3 * 3600e3 }; // SV 1821 cut-off +6h → collection closes at +2h
    const r = ck.markAbsent(s, a.id, late);
    expect(r).toMatchObject({ revisitOffered: false, opsNotified: true });
    expect(s.notifications.some((n) => n.roles.includes('ops_manager') && /Window closing/.test(n.title))).toBe(true);
    expect(() => ck.revisitAssignment(s, a.id, late)).toThrowError(expect.objectContaining({ code: 'COLLECTION_CLOSED' }));
  });
  it('only a collection in progress can be marked absent', () => {
    expect(() => ck.markAbsent(s, asg('2000000001').id, ctx(CHK1))).toThrow(ServiceError);
  });
});

describe('weigh — airline criteria per row', () => {
  it('GA 21 kg is rejected (max 20), SV 21 kg is accepted (max 23); only the heavy row says "repack"', () => {
    const ga = bookAhmad(2);
    prepare('GA 981', 'ga'); prepare('SV 1821', 'sv');
    arrive(ga, CHK1);
    const gaBags = ck.activeBags(s, ga);
    const rows = ck.recordWeights(s, ga.id, { [gaBags[0].id]: 21, [gaBags[1].id]: 19.5 }, ctx(CHK1));
    expect(rows).toEqual([
      { bag_id: gaBags[0].id, weight_kg: 21, meets: false, max: 20, repack: true },
      { bag_id: gaBags[1].id, weight_kg: 19.5, meets: true, max: 20, repack: false },
    ]);
    const sv = asg('2000000001');
    arrive(sv, CHK1);
    const [b1] = ck.activeBags(s, sv);
    expect(ck.recordWeights(s, sv.id, { [b1.id]: 21 }, ctx(CHK1))[0]).toMatchObject({ meets: true, max: 23, repack: false });
  });
  it('repack: re-weighing a bag under the limit clears the block', () => {
    const a = bookAhmad(1);
    prepare('GA 981', 'ga'); arrive(a, CHK1);
    const [b] = ck.activeBags(s, a);
    ck.recordWeights(s, a.id, { [b.id]: 22 }, ctx(CHK1));
    expect(ck.countMatch(s, a.id).blockers.join()).toMatch(/Bag 1 is over the weight limit: repack it/);
    ck.recordWeights(s, a.id, { [b.id]: 18 }, ctx(CHK1));
    expect(b.meets_airline_criteria).toBe(true);
  });
  it('rejects nonsense weights', () => {
    prepare('SV 1821', 'sv'); const a = asg('2000000001'); arrive(a, CHK1);
    const [b] = ck.activeBags(s, a);
    for (const w of [0, -1, 'abc', 61]) expect(() => ck.recordWeights(s, a.id, { [b.id]: w }, ctx(CHK1))).toThrowError(/weight/i);
  });
});

describe('attach & scan tags', () => {
  it('a wrong-flight tag is BLOCKED, logged with its method, and raises Wrong Flight Tag', () => {
    prepare('SV 1821', 'sv'); prepare('GA 981', 'ga');
    const a = asg('2000000001'); arrive(a, CHK1);
    const [b] = ck.activeBags(s, a);
    const gaTag = s.bagTags.find((t) => t.lpn === '1260020001');
    const r = ck.scanTag(s, a.id, b.id, hand(gaTag.lpn, 'CAMERA', 'ITF'), ctx(CHK1));
    expect(r).toMatchObject({ ok: false, result: 'WRONG_FLIGHT' });
    expect(r.message).toMatch(/different flight/);
    expect(r.exception.type).toBe('Wrong Flight Tag');
    expect(b.airline_scanned).toBeFalsy();
    expect(s.scanEvents.at(-1)).toMatchObject({ step: 'RESIDENCE_AIRLINE_TAG', method: 'CAMERA', symbology: 'ITF', result: 'WRONG_FLIGHT', raw_value: '1260020001', bag_id: b.id });
  });
  it('exact errors: invalid format, duplicate, not released, unknown', () => {
    prepare('SV 1821', 'sv');
    const a = asg('2000000001'); arrive(a, CHK1);
    const [b1, b2] = ck.activeBags(s, a);
    expect(ck.scanTag(s, a.id, b1.id, hand('12345', 'MANUAL'), ctx(CHK1))).toMatchObject({ ok: false, result: 'INVALID_FORMAT', code: 'INVALID_FORMAT' });
    expect(ck.scanTag(s, a.id, b1.id, hand('0659999999'), ctx(CHK1))).toMatchObject({ ok: false, result: 'UNKNOWN' });
    // spare tag from the same file is Imported (not released)
    expect(ck.scanTag(s, a.id, b1.id, hand('0650012351'), ctx(CHK1))).toMatchObject({ ok: false, result: 'WRONG_STEP', code: 'NOT_RELEASED' });
    expect(s.exceptions.some((e) => e.type === 'Tag Not Released')).toBe(true);
    expect(ck.scanTag(s, a.id, b1.id, hand(b1.airline_tag_no), ctx(CHK1)).ok).toBe(true);
    // scanning the same tag onto the other bag again → duplicate
    expect(ck.scanTag(s, a.id, b2.id, hand(b1.airline_tag_no), ctx(CHK1))).toMatchObject({ ok: false, result: 'DUPLICATE' });
    expect(s.exceptions.some((e) => e.type === 'Duplicate Tag')).toBe(true);
    expect(s.exceptions.some((e) => e.type === 'Invalid Tag Format')).toBe(true);
    // the same failures, as Backend's "Problem scans" list: newest first, nothing that went through
    const bad = tags.problemScans(s);
    expect(bad.map((e) => e.result)).toEqual(['DUPLICATE', 'WRONG_STEP', 'UNKNOWN', 'INVALID_FORMAT']);
    expect(bad[0]).toMatchObject({ raw_value: b1.airline_tag_no, step: 'RESIDENCE_AIRLINE_TAG' });
    expect(tags.problemScans(s, { limit: 2 })).toHaveLength(2);
  });
  it('binds the tag to the bag being processed, swapping with the other bag when needed (no duplicates)', () => {
    prepare('SV 1821', 'sv');
    const a = asg('2000000001'); arrive(a, CHK1);
    const [b1, b2] = ck.activeBags(s, a);
    const t1 = b1.airline_tag_no; const t2 = b2.airline_tag_no;
    ck.scanTag(s, a.id, b1.id, hand(t2), ctx(CHK1)); // row 1 gets bag 2's tag → swap
    expect([b1.airline_tag_no, b2.airline_tag_no]).toEqual([t2, t1]);
    expect(b1.tag_verified).toBe(true);
    expect(s.bagTags.find((t) => t.lpn === t2).bag_id).toBe(b1.id);
    expect(s.bagTags.find((t) => t.lpn === t1).bag_id).toBe(b2.id);
    expect(ck.scanTag(s, a.id, b2.id, hand(t2), ctx(CHK1))).toMatchObject({ ok: false, result: 'DUPLICATE' });
  });
  it('another traveler’s tag is refused', () => {
    prepare('SV 1821', 'sv');
    const a = asg('2000000001'); arrive(a, CHK1);
    const [b] = ck.activeBags(s, a);
    const other = s.bagTags.find((t) => t.tag_type === 'IATA_LPN' && t.flight_id === a.flight_id && t.traveler_id !== a.traveler_id && t.bag_id);
    const r = ck.scanTag(s, a.id, b.id, hand(other.lpn), ctx(CHK1));
    expect(r).toMatchObject({ ok: false });
    expect(r.message).toMatch(/another traveler|this traveler/);
    expect(b.tag_verified).toBeFalsy();
  });
  it('Match & verify has already released the bags, so check-in never waits for a tag', () => {
    const a = asg('2000000001');
    be.matchAndVerify(s, trav('2000000001').id, ctx(BE));
    arrive(a, CHK1);
    const [b] = ck.activeBags(s, a);
    expect(b.status).toBe('Tag Assigned');
    expect(ck.scanTag(s, a.id, b.id, hand(b.airline_tag_no, 'HANDHELD', 'ITF'), ctx(CHK1)).ok).toBe(true);
  });
  it('a bag the airline has no tag for waits at "Data Verified" and cannot be scanned', () => {
    const t = trav('2000000014'); // GA 7005
    be.mapResidence(s, t.id, 'AREA-AL-AWALI', ctx(BE));
    const a = tv.openCollection(s, t.id, { bags: 1 }, { system: true, now: NOW }).assignment;
    s.airlines.find((x) => x.code === 'GA').btic_codes = [];
    expect(be.matchAndVerify(s, t.id, ctx(BE))).toMatchObject({ tagMode: 'waiting', tagged: 0, waiting: 1 });
    arrive(a, CHK2);
    const [b] = ck.activeBags(s, a);
    expect(b.status).toBe('Data Verified');
    expect(ck.scanTag(s, a.id, b.id, hand('1260020001'), ctx(CHK2))).toMatchObject({ ok: false, code: 'NOT_RELEASED' });
  });
  it('damaged tag → request to Backend → void & replace closes the request', () => {
    prepare('SV 1821', 'sv');
    const a = asg('2000000001'); arrive(a, CHK1);
    const [b] = ck.activeBags(s, a);
    const old = b.airline_tag_no;
    const exc = ck.requestDamagedTag(s, b.id, 'Torn handle', ctx(CHK1));
    expect(exc).toMatchObject({ type: 'Damaged Tag', status: 'Open', value: old });
    expect(s.notifications.some((n) => n.roles.includes('backend') && /Replacement tag/.test(n.title))).toBe(true);
    const { replacement } = tags.voidAndReplace(s, exc.tag_id, 'Torn handle', ctx(BE));
    expect(s.exceptions.find((e) => e.id === exc.id).status).toBe('Resolved');
    expect(b.airline_tag_no).toBe(replacement.lpn);
    expect(ck.scanTag(s, a.id, b.id, hand(replacement.lpn), ctx(CHK1)).ok).toBe(true);
  });
});

describe('count match → complete → receipt → hand to transport', () => {
  it('the button logic stays blocked until declared = weighed = tags scanned', () => {
    prepare('SV 1821', 'sv');
    const a = asg('2000000001'); arrive(a, CHK1);
    expect(ck.countMatch(s, a.id)).toMatchObject({ declared: 2, weighed: 0, tagged: 0, ok: false });
    expect(() => ck.completeCheckin(s, a.id, ctx(CHK1))).toThrowError(/Bag 1 has no tag scanned/);
    const [b1, b2] = ck.activeBags(s, a);
    ck.recordWeights(s, a.id, { [b1.id]: 20, [b2.id]: 20 }, ctx(CHK1));
    ck.scanTag(s, a.id, b1.id, hand(b1.airline_tag_no), ctx(CHK1));
    expect(ck.countMatch(s, a.id)).toMatchObject({ weighed: 2, tagged: 1, ok: false });
    expect(() => ck.completeCheckin(s, a.id, ctx(CHK1))).toThrowError(/Bag 2 has no tag scanned/);
    ck.scanTag(s, a.id, b2.id, hand(b2.airline_tag_no), ctx(CHK1));
    expect(ck.countMatch(s, a.id)).toMatchObject({ declared: 2, weighed: 2, tagged: 2, ok: true, blockers: [] });
  });
  it('complete check-in → every bag Checked-in via advanceBag, tags Scanned, receipt + SMS, assignment Collected; then hand-off', () => {
    prepare('SV 1821', 'sv');
    const a = asg('2000000001'); arrive(a, CHK1); weighAndTag(a, CHK1, 21);
    const lpns = ck.activeBags(s, a).map((b) => b.airline_tag_no).sort();
    ck.completeCheckin(s, a.id, ctx(CHK1));
    expect(a.status).toBe('Collected');
    expect(ck.activeBags(s, a).every((b) => b.status === 'Checked-in' && b.status_history.at(-1).role === 'checkin')).toBe(true);
    expect(s.bagTags.filter((t) => t.status === 'Scanned' && t.tag_type === 'IATA_LPN' && t.flight_id === 'FLT-SV-1821')).toHaveLength(2);
    expect(a.receipt.bags.map((x) => x.airline_tag_no).sort()).toEqual(lpns);
    const tr = tv.trackingFor(s, a.traveler_id);
    expect(tr.receipt.bags).toHaveLength(2);
    expect(s.notifications.some((n) => n.channel === 'sms' && /checked in/.test(n.body) && n.body.includes(lpns[0]))).toBe(true);
    // Bags waiting for pickup are DERIVED from the hand-off log now — no stored counter to keep
    // in step, so a re-seed or a double render can never double-count them.
    const area = s.collectionAreas.find((x) => x.id === 'AREA-AZIZIYAH');
    const waiting = () => ar.listAreas(s, s.users.find((u) => u.id === 'OPS-001'), { now: NOW }).find((r) => r.area.id === 'AREA-AZIZIYAH').pendingPickups;
    const before = waiting();
    const h = ck.handToTransport(s, a.id, ctx(CHK1));
    expect(h.bags).toBe(2);
    expect(a.status).toBe('Handed to Transport');
    expect(a.handed_bag_ids).toHaveLength(2);
    expect(area.pending_pickups).toBeUndefined();
    expect(waiting()).toBe(before + 2);
    expect(() => ck.handToTransport(s, a.id, ctx(CHK1))).toThrowError(/Complete check-in/);
    seedDeparture(s, { now: NOW });
    expect(waiting()).toBe(2);
    // and the building now reads as Ready for a truck
    expect(transport.pickupStops(s, s.users.find((u) => u.id === 'TM-001'), { now: NOW }).find((r) => r.residence.id === a.residence_id).readiness).toBe('Ready');
  });
  it('a repack-required bag blocks completion until fixed', () => {
    const a = bookAhmad(2);
    prepare('GA 981', 'ga');
    arrive(a, CHK1);
    const bags = ck.activeBags(s, a);
    ck.recordWeights(s, a.id, { [bags[0].id]: 21, [bags[1].id]: 19 }, ctx(CHK1));
    for (const b of bags) { ck.scanTag(s, a.id, b.id, hand(b.airline_tag_no), ctx(CHK1)); }
    expect(() => ck.completeCheckin(s, a.id, ctx(CHK1))).toThrowError(/repack it/);
    ck.recordWeights(s, a.id, { [bags[0].id]: 19.9 }, ctx(CHK1));
    ck.completeCheckin(s, a.id, ctx(CHK1));
    expect(bags.every((b) => b.status === 'Checked-in')).toBe(true);
  });
});

describe('bag count vs allowance', () => {
  it('a count assumed from the airline allowance: fewer is no exception, a re-count brings the bag back, and what is left out drops off tracking and the flight', () => {
    be.matchAndVerify(s, trav('2000000004').id, ctx(BE)); // GA allows 2
    const a = asg('2000000004');
    expect(a).toMatchObject({ bags_declared: 2, count_assumed: true });
    arrive(a, CHK1);
    expect(() => ck.checkBagCount(s, a.id, { presented: '' }, ctx(CHK1))).toThrowError(expect.objectContaining({ code: 'INVALID' }));
    const mine = () => s.bags.filter((b) => b.traveler_id === a.traveler_id);

    expect(ck.checkBagCount(s, a.id, { presented: 1 }, ctx(CHK1))).toMatchObject({ outcome: 'fewer', withdrawn: 1 });
    expect(s.exceptions.filter((e) => e.assignment_id === a.id)).toEqual([]);
    expect(ck.checkBagCount(s, a.id, { presented: 2 }, ctx(CHK1))).toMatchObject({ outcome: 'ok', extraRequested: 0 });
    expect(mine()).toHaveLength(2); // the same bag came back; no "extra" bag was made
    ck.checkBagCount(s, a.id, { presented: 1 }, ctx(CHK1));

    weighAndTag(a, CHK1, 18);
    ck.completeCheckin(s, a.id, ctx(CHK1));
    const tr = tv.trackingFor(s, a.traveler_id);
    expect(tr.bags).toHaveLength(1);
    expect(tr.receipt).toMatchObject({ at: a.collected_at, bags: [expect.objectContaining({ weight_kg: 18 })] });
    const left = mine().find((b) => b.withdrawn).id;
    expect(closureChecklist(s, a.flight_id, s.users.find((u) => u.id === 'OPS-001')).outstanding.map((o) => o.bag.id)).not.toContain(left);
  });
  it('fewer bags presented than a known count → the missing ones are left out + Count Mismatch', () => {
    prepare('SV 1821', 'sv');
    const a = asg('2000000001'); arrive(a, CHK1);
    const r = ck.checkBagCount(s, a.id, { presented: 1 }, ctx(CHK1));
    expect(r).toMatchObject({ outcome: 'fewer', withdrawn: 1 });
    expect(ck.activeBags(s, a)).toHaveLength(1);
    expect(a.bags_declared).toBe(1);
    expect(s.exceptions.some((e) => e.type === 'Count Mismatch')).toBe(true);
  });
  it('more than declared but within the airline’s extra limit → extra bag declared + tag request to Backend → Backend issues it', () => {
    prepare('SV 1821', 'sv');
    const a = asg('2000000001'); arrive(a, CHK1);
    const r = ck.checkBagCount(s, a.id, { presented: 3 }, ctx(CHK1)); // SV: 2 + 2 extra allowed
    expect(r).toMatchObject({ outcome: 'extra_requested', extraRequested: 1, allowed: 4 });
    expect(a).toMatchObject({ bags_declared: 3, extra_approval: 'Requested' });
    expect(s.notifications.some((n) => n.roles.includes('backend') && /Extra tag request/.test(n.title))).toBe(true);
    expect(tags.extraBagRequests(s)).toHaveLength(1);
    const extra = ck.activeBags(s, a).find((b) => b.extra);
    expect(extra.status).toBe('Declared');
    expect(ck.scanTag(s, a.id, extra.id, hand('0650000000'), ctx(CHK1)).code).toBe('NOT_RELEASED');
    expect(tags.issueExtraBagTags(s, a.traveler_id, ctx(BE))).toEqual({ issued: 1, waiting: 0 });
    expect(extra).toMatchObject({ status: 'Tag Assigned' });
    expect(extra.airline_tag_no).toMatch(/^\d{10}$/);
    expect(tags.extraBagRequests(s)).toHaveLength(0);
  });
  it('beyond the limit → the extra bag stays with the traveler + Over Airline Limit; PK allows no extras', () => {
    prepare('SV 1821', 'sv');
    const a = asg('2000000001'); arrive(a, CHK1);
    expect(ck.checkBagCount(s, a.id, { presented: 5 }, ctx(CHK1))).toMatchObject({ extraRequested: 2, leftWithTraveler: 1 });
    expect(s.exceptions.some((e) => e.type === 'Over Airline Limit')).toBe(true);
    // PK 760, Rizwan: allowed 2, declared 2, presents 3
    for (const r of be.dataRows(s)) if (r.flight === 'PK 760' && r.match.status === 'matched') be.matchAndVerify(s, r.traveler.id, ctx(BE));
    const pk = asg('2000000007'); arrive(pk, CHK1);
    expect(ck.checkBagCount(s, pk.id, { presented: 3 }, ctx(CHK1))).toMatchObject({ outcome: 'over_limit', extraRequested: 0, leftWithTraveler: 1 });
    expect(ck.activeBags(s, pk)).toHaveLength(2);
  });
  it('one row saves one weight, and tags and weights can come in any order', () => {
    prepare('SV 1821', 'sv');
    const a = asg('2000000001'); arrive(a, CHK1);
    const [b1, b2] = ck.activeBags(s, a);
    ck.recordWeights(s, a.id, { [b1.id]: 20 }, ctx(CHK1));
    expect(b1.weight_kg).toBe(20);
    expect(b2.weight_kg ?? null).toBeNull();
    ck.scanTag(s, a.id, b1.id, hand(b1.airline_tag_no), ctx(CHK1));
    ck.scanTag(s, a.id, b2.id, hand(b2.airline_tag_no), ctx(CHK1));
    expect(ck.countMatch(s, a.id).blockers).toEqual(['Bag 2 has no weight']);
    ck.recordWeights(s, a.id, { [b2.id]: 21 }, ctx(CHK1));
    expect(ck.countMatch(s, a.id).ok).toBe(true);
  });
  it('a bag without a tag can be left with the traveler (reason required)', () => {
    prepare('SV 1821', 'sv');
    const a = asg('2000000001'); arrive(a, CHK1);
    ck.checkBagCount(s, a.id, { presented: 3 }, ctx(CHK1));
    const extra = ck.activeBags(s, a).find((b) => b.extra);
    expect(() => ck.withdrawBag(s, extra.id, '', ctx(CHK1))).toThrowError(/reason/);
    ck.withdrawBag(s, extra.id, 'Backend has not issued the tag', ctx(CHK1));
    expect(a.bags_declared).toBe(2);
  });
});

describe('scanService + scan filter', () => {
  it('every scan is saved with a valid method; bad enums are refused; RBAC applies', () => {
    expect(() => recordScan(s, { step: 'X', method: 'TELEPATHY', raw_value: '1', result: 'OK' }, ctx(CHK1))).toThrowError(/method/);
    expect(() => recordScan(s, { step: 'X', method: 'MANUAL', raw_value: '1', result: 'MAYBE' }, ctx(CHK1))).toThrowError(/result/);
    expect(() => recordScan(s, { step: 'X', method: 'MANUAL', symbology: 'PDF417', raw_value: '1', result: 'OK' }, ctx(CHK1))).toThrowError(/symbology/);
    const ops = s.users.find((u) => u.id === 'OPS-001');
    expect(() => recordScan(s, { step: 'X', method: 'MANUAL', raw_value: '1', result: 'OK' }, ctx(ops))).toThrow(PermissionError);
    prepare('SV 1821', 'sv');
    const a = asg('2000000001'); arrive(a, CHK1); weighAndTag(a, CHK1);
    ck.scanTag(s, a.id, ck.activeBags(s, a)[0].id, hand('0659999999', 'MANUAL'), ctx(CHK1));
    expect(s.scanEvents.length).toBeGreaterThan(2);
    expect(s.scanEvents.every((e) => ['HANDHELD', 'CAMERA', 'MANUAL'].includes(e.method) && e.device_id !== undefined)).toBe(true);
    expect(s.scanEvents.at(-1)).toMatchObject({ method: 'MANUAL', result: 'UNKNOWN' });
  });
  it('camera ITF needs 2 identical consecutive reads; other symbologies accept at once; pause after accept', () => {
    const f = createReadFilter({ pauseMs: 1000 });
    expect(f.feed('0650012345', 'ITF', 0)).toBeNull();
    expect(f.feed('0650012345', 'ITF', 100)).toBe('0650012345');
    expect(f.feed('0650012345', 'ITF', 200)).toBeNull(); // paused
    expect(f.feed('0650012345', 'ITF', 1300)).toBeNull();
    expect(f.feed('0650012345', 'ITF', 1400)).toBe('0650012345');
    const g = createReadFilter();
    expect(g.feed('0650012345', 'ITF', 0)).toBeNull();
    expect(g.feed('0650012346', 'ITF', 50)).toBeNull(); // a different value restarts the count
    expect(g.feed('0650012346', 'ITF', 80)).toBe('0650012346');
    expect(createReadFilter().feed('RBL-D-000001', 'CODE128', 0)).toBe('RBL-D-000001');
    expect(createReadFilter().feed('TRK-101', 'QR', 0)).toBe('TRK-101');
    const slow = createReadFilter({ consecutiveWindowMs: 500 });
    slow.feed('0650012345', 'ITF', 0);
    expect(slow.feed('0650012345', 'ITF', 900)).toBeNull(); // too slow to count as consecutive
  });
  it('symbology helpers', () => {
    expect(inferSymbology('0650012345')).toBe('ITF');
    expect(inferSymbology('RBL-D-000123')).toBe('CODE128');
    expect(inferSymbology('TRK-101')).toBe('QR');
    expect(symbologyFromFormat('ITF')).toBe('ITF');
    expect(symbologyFromFormat('CODE_128')).toBe('CODE128');
    expect(symbologyFromFormat('QR_CODE')).toBe('QR');
  });
});

describe('unused tags: the traveler brings fewer bags than the airline sent tags for', () => {
  const tagOn = (lpn) => s.bagTags.find((t) => t.lpn === lpn);
  /** Siti at the door with her pass, bringing one bag of two. */
  function oneOfTwo() {
    prepare('SV 1821', 'sv');
    const a = asg('2000000001'); arrive(a, CHK1);
    const lpns = ck.activeBags(s, a).map((b) => b.airline_tag_no);
    ck.checkBagCount(s, a.id, { presented: 1 }, ctx(CHK1));
    const kept = ck.activeBags(s, a)[0].airline_tag_no;
    return { a, kept, left: lpns.find((l) => l !== kept) };
  }
  it('the left-over tag is Unused (not Void), listed for the collector, and refused at the scanner', () => {
    const { a, kept, left } = oneOfTwo();
    expect(tagOn(left)).toMatchObject({ status: 'Unused', unused_assignment_id: a.id, unused_by: CHK1.id });
    expect(tagOn(kept).status).not.toBe('Unused');
    expect(ck.unusedTags(s, a).map((t) => t.lpn)).toEqual([left]);
    const [bag] = ck.activeBags(s, a);
    const r = ck.scanTag(s, a.id, bag.id, hand(left), ctx(CHK1));
    expect(r).toMatchObject({ ok: false, code: 'UNUSED' });
    expect(r.message).toMatch(/left unused at Siti.*Give it back to Backend/);
    expect(bag.airline_tag_no).toBe(kept);
  });
  it('a re-count that finds the bag again brings its tag back into use', () => {
    const { a, left } = oneOfTwo();
    ck.checkBagCount(s, a.id, { presented: 2 }, ctx(CHK1));
    expect(ck.unusedTags(s, a)).toEqual([]);
    const bag = ck.activeBags(s, a).find((b) => b.airline_tag_no === left);
    expect(ck.scanTag(s, a.id, bag.id, hand(left), ctx(CHK1)).ok).toBe(true);
  });
  it('a bag whose tag is already scanned stays when the count drops', () => {
    prepare('SV 1821', 'sv');
    const a = asg('2000000001'); arrive(a, CHK1);
    const last = ck.activeBags(s, a).at(-1);
    ck.scanTag(s, a.id, last.id, hand(last.airline_tag_no), ctx(CHK1));
    ck.checkBagCount(s, a.id, { presented: 1 }, ctx(CHK1));
    expect(ck.activeBags(s, a).map((b) => b.id)).toEqual([last.id]);
  });
  it('Backend marks it returned once; only Backend may; it is never voided or replaced', () => {
    const { a, left } = oneOfTwo();
    const tag = tagOn(left);
    expect(tags.unusedTagsToReturn(s)).toEqual([expect.objectContaining({ inProgress: true })]);
    weighAndTag(a, CHK1); ck.completeCheckin(s, a.id, ctx(CHK1));
    expect(tags.unusedTagsToReturn(s)).toEqual([expect.objectContaining({ inProgress: false })]);
    expect(() => tags.voidAndReplace(s, tag.id, 'x', ctx(BE))).toThrowError(expect.objectContaining({ code: 'TAG_UNUSED' }));
    expect(() => tags.returnUnusedTag(s, tag.id, ctx(CHK1))).toThrowError(PermissionError);
    tags.returnUnusedTag(s, tag.id, ctx(BE));
    expect(tag).toMatchObject({ status: 'Unused', returned_by: BE.id });
    expect(tags.unusedTagsToReturn(s)).toEqual([]);
  });
  it('a tag already given back and then needed again tells Backend', () => {
    const { a, left } = oneOfTwo();
    tags.returnUnusedTag(s, tagOn(left).id, ctx(BE));
    ck.checkBagCount(s, a.id, { presented: 2 }, ctx(CHK1));
    expect(tagOn(left).status).not.toBe('Unused');
    expect(s.notifications.some((n) => n.roles.includes('backend') && `${n.title} ${n.body}`.includes(left) && /needed again/.test(`${n.title} ${n.body}`))).toBe(true);
  });
});
