import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import { makeBag } from '../../shared/models.js';
import * as cd from '../../shared/services/collectionDataService.js';
import * as be from '../../shared/services/backendService.js';
import * as adm from '../../shared/services/adminService.js';
import { PermissionError } from '../../shared/rbac.js';
import { areaStaff } from './helpers.js';

const NOW = new Date('2026-06-01T06:00:00Z').getTime();
const GA7005 = 'FLT-GA-7005';
const AZIZIYAH = 'AREA-AZIZIYAH';

/** A traveler only the airline's flight data holds — Nusuk has never returned them. */
const AIRLINE_ONLY_CSV = [
  'booking_ref,passport,name,flight,boarding_pass_no',
  'GAN6V9,ZZ9999999,Bilal Haq,GA 7005,BP-GA7005-009',
].join('\n');

let s; let BE; let OPS; let CHK1; let ADM;
const ctx = (user, now = NOW) => ({ user, now });

const putOnMission = (name = 'Bilal Haq', address = '') => be.importHajjMissionFile(s, `passport,name,group_no,building,flat_no,district,phone\nZZ9999999,${name},G-12,${address}`, ctx(BE));
const importNusuk = (name, passport = 'ZZ9999999', address = '') => be.importNusukFile(s, `nusuk_id,name,passport,flight,building,flat_no,district\n2000000777,${name},${passport},GA 7005,${address}`, ctx(BE));

/** Import the airline-only traveler and give them one Declared bag. @returns {any} the traveler */
function addAirlineOnlyTraveler() {
  be.importAirlineFile(s, AIRLINE_ONLY_CSV, ctx(BE));
  const t = s.travelers.find((x) => x.booking_ref === 'GAN6V9');
  s.bags.push(makeBag({ id: 'BAG-AO-1', traveler_id: t.id, flight_id: t.flight_id, status: 'Declared' }));
  return t;
}

const takeNusukDown = () => adm.setIntegrationOutage(s, 'nusuk', true, ctx(ADM));
const rowFor = (user, travelerId) => cd.collectionRows(s, user).find((r) => r.traveler.id === travelerId);

beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: NOW });
  BE = s.users.find((u) => u.id === 'BE-001');
  OPS = s.users.find((u) => u.id === 'OPS-001');
  ({ CHK1 } = areaStaff(s)); // narrowed to Aziziyah: these tests check area scope
  ADM = s.users.find((u) => u.id === 'ADM-001');
});

describe('Nusuk availability', () => {
  it('reports the simulated adapter as answering', () => {
    const st = cd.nusukStatus(s);
    expect(st).toMatchObject({ ok: true, mode: 'simulated', offline: false });
    expect(st.note).toMatch(/record\(s\) available/);
  });

  it('a simulated outage turns every Nusuk read off, and the connection test with it', () => {
    expect(adm.setIntegrationOutage(s, 'nusuk', true, ctx(ADM))).toMatchObject({ id: 'nusuk', offline: true });
    expect(cd.nusukStatus(s)).toMatchObject({ ok: false, offline: true });
    expect(() => be.syncNusuk(s, ctx(BE))).toThrowError(expect.objectContaining({ code: 'NUSUK_UNAVAILABLE' }));
    expect(adm.testIntegration(s, 'nusuk', ctx(ADM)).ok).toBe(false);
    expect(adm.integrationStatus(s, ADM).find((r) => r.id === 'nusuk')).toMatchObject({ simulatedOutage: true, canSimulateOutage: true });

    adm.setIntegrationOutage(s, 'nusuk', false, ctx(ADM));
    expect(cd.nusukStatus(s).ok).toBe(true);
    expect(be.syncNusuk(s, ctx(BE)).checked).toBe(14);
  });

  it('only an adapter with a probe can be taken down, and only by an admin', () => {
    expect(() => adm.setIntegrationOutage(s, 'sms', true, ctx(ADM))).toThrowError(expect.objectContaining({ code: 'NOT_SIMULABLE' }));
    expect(() => adm.setIntegrationOutage(s, 'nope', true, ctx(ADM))).toThrowError(expect.objectContaining({ code: 'NOT_FOUND' }));
    expect(() => adm.setIntegrationOutage(s, 'nusuk', true, ctx(BE))).toThrow(PermissionError);
  });
});

describe('collection rows', () => {
  it('classifies every traveler by which source holds them', () => {
    addAirlineOnlyTraveler();
    const rows = cd.collectionRows(s, BE);
    const by = (id) => rows.filter((r) => r.source === id).map((r) => r.traveler.name).sort();
    expect(by('all')).toHaveLength(12);
    expect(by('no_airline')).toEqual(['Khalid Rahman']);
    expect(by('no_mission')).toEqual(['Bilal Haq', 'Mariam Khan']);
    expect(by('none')).toHaveLength(0);
    putOnMission();
    expect(cd.collectionRows(s, BE).filter((r) => r.source === 'required').map((r) => r.traveler.name)).toEqual(['Bilal Haq']);
  });

  it('gives each traveler exactly one stage, with the action the desk takes next', () => {
    const rows = cd.collectionRows(s, BE);
    const stages = new Set(rows.map((r) => r.stage));
    expect(stages.has('to_verify')).toBe(true);
    expect(stages.has('mismatch')).toBe(true);        // 2 seeded mismatches
    expect(stages.has('awaiting_airline')).toBe(true); // Khalid Rahman
    expect(rows.every((r) => cd.STAGE_IDS.includes(r.stage))).toBe(true);
    expect(cd.STAGES[rows.find((r) => r.stage === 'mismatch').stage].action).toBe('Fix');
    // a verified traveler reports where the verification came from
    const ver = rows.find((r) => r.stage === 'verified');
    expect(ver.verifiedSource).toBe('matched');
  });

  it('an airline-only traveler waits for the Hajj Mission, never for Nusuk, whether Nusuk answers or not', () => {
    const t = addAirlineOnlyTraveler();
    expect(rowFor(BE, t.id)).toMatchObject({ stage: 'awaiting_mission', canVerify: false });
    takeNusukDown();
    expect(rowFor(BE, t.id)).toMatchObject({ stage: 'awaiting_mission', canVerify: false });
    putOnMission();
    expect(rowFor(BE, t.id)).toMatchObject({ stage: 'to_verify', source: 'required', canVerify: true });
  });

  it('is scoped: area staff only ever see their own area, Ops and Backend see everything', () => {
    const mine = cd.collectionRows(s, CHK1);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r) => r.traveler.collection_area_id === AZIZIYAH)).toBe(true);
    expect(cd.collectionRows(s, OPS).length).toBe(cd.collectionRows(s, BE).length);
  });
});

describe('groupings', () => {
  it('flight-wise: one group per flight, earliest cut-off first, counts adding up', () => {
    const groups = cd.byFlight(s, BE);
    expect(groups.map((g) => g.label)).toEqual(['SV 1821 · 1 Jun', 'SV 1944 · 1 Jun', 'GA 981 · 1 Jun', 'PK 760 · 2 Jun', 'GA 7005 · 2 Jun']);
    const sv = groups[0];
    expect(sv.travelers).toBe(3);
    expect(sv.rows.every((r) => r.flight.id === 'FLT-SV-1821')).toBe(true);
    for (const g of groups) {
      expect(Object.values(g.stages).reduce((a, b) => a + b, 0)).toBe(g.travelers);
      expect(g.verified + g.pending).toBe(g.travelers);
    }
    expect(groups.reduce((n, g) => n + g.travelers, 0)).toBe(14);
  });

  it('flight-wise honours the flight filter', () => {
    const groups = cd.byFlight(s, BE, { flightId: GA7005 });
    expect(groups).toHaveLength(1);
    expect(groups[0].label).toBe('GA 7005 · 2 Jun');
  });

  it('source-wise: those missing a required source first', () => {
    addAirlineOnlyTraveler();
    putOnMission();
    const groups = cd.bySource(s, BE);
    expect(groups.map((g) => [g.key, g.travelers])).toEqual([['no_mission', 1], ['no_airline', 1], ['required', 1], ['all', 12]]);
    expect(groups[2].what).toMatch(/optional/);
  });

  it('area-wise: unmapped travelers last, each area carrying its own flight breakdown', () => {
    const groups = cd.byArea(s, OPS);
    expect(groups.at(-1).key).toBe('__unmapped__');
    expect(groups.at(-1).travelers).toBe(1); // the Kudai residence has no collection area
    const az = groups.find((g) => g.key === AZIZIYAH);
    expect(az.travelers).toBeGreaterThan(0);
    expect(az.rows.every((r) => r.area.id === AZIZIYAH)).toBe(true);
    expect(az.flights.reduce((n, f) => n + f.travelers, 0)).toBe(az.travelers);
    expect(az.flights.map((f) => f.label)).toContain('SV 1821 · 1 Jun');
  });

  it('airline-wise: one group per airline company, by code, carrying its policy', () => {
    const groups = cd.byAirline(s, BE);
    expect(groups.map((g) => g.code)).toEqual(['GA', 'PK', 'SV']);
    const sv = groups.find((g) => g.code === 'SV');
    expect(sv.label).toBe('SV · Saudia');
    expect(sv.known).toBe(true);
    expect(sv.policy).toMatchObject({ bags_allowed: 2, extra_bags_max: 2, max_bag_weight_kg: 23, btic_codes: ['065'] });
    expect(sv.feedStatus).toBe('Connected');
    // SV 1821 + SV 1944 are both Saudia, and the group's flight breakdown says so
    expect(sv.flights.map((f) => f.label)).toEqual(['SV 1821 · 1 Jun', 'SV 1944 · 1 Jun']);
    expect(sv.flights.reduce((n, f) => n + f.travelers, 0)).toBe(sv.travelers);
    expect(groups.find((g) => g.code === 'PK').feedStatus).toBe('Not connected');
    for (const g of groups) {
      expect(Object.values(g.stages).reduce((a, b) => a + b, 0)).toBe(g.travelers);
      expect(g.rows.every((r) => r.airlineCode === g.code)).toBe(true);
    }
    expect(groups.reduce((n, g) => n + g.travelers, 0)).toBe(14);
  });

  it('airline-wise agrees with flight-wise, airline by airline', () => {
    const byAir = cd.byAirline(s, BE);
    const byFlt = cd.byFlight(s, BE);
    for (const g of byAir) {
      const fromFlights = byFlt.filter((f) => f.flight?.airline_code === g.code);
      expect(g.travelers).toBe(fromFlights.reduce((n, f) => n + f.travelers, 0));
      expect(g.verified).toBe(fromFlights.reduce((n, f) => n + f.verified, 0));
    }
  });

  it('the airline filter narrows every grouping, and a traveler Check In has no airline for is still shown', () => {
    expect(cd.collectionRows(s, BE, { airlineCode: 'GA' }).every((r) => r.airlineCode === 'GA')).toBe(true);
    expect(cd.byFlight(s, BE, { airlineCode: 'SV' }).map((g) => g.label)).toEqual(['SV 1821 · 1 Jun', 'SV 1944 · 1 Jun']);
    expect(cd.collectionSummary(s, BE, { airlineCode: 'PK' }).airlines).toBe(1);
    expect(cd.collectionRows(s, BE, { airlineCode: 'ZZ' })).toHaveLength(0);

    // the airline record names a flight Check In does not have → no airline resolves, and it sorts last
    be.importAirlineFile(s, ['booking_ref,passport,name,flight,boarding_pass_no', 'ZZ9001,QQ7777777,Nadir Khan,QR 404,BP-Z'].join('\n'), ctx(BE));
    const groups = cd.byAirline(s, BE);
    expect(groups.at(-1)).toMatchObject({ key: '__none__', label: 'No airline', travelers: 1, known: false });
    expect(groups.at(-1).rows[0].traveler.booking_ref).toBe('ZZ9001');
  });

  it('an airline with no policy row groups under its code and says so', () => {
    s.flights.push({ id: 'FLT-QR-1', code: 'QR 404', airline_code: 'QR', status: 'Scheduled', cut_off_at: new Date(NOW + 20 * 3600e3).toISOString() });
    be.importAirlineFile(s, ['booking_ref,passport,name,flight,boarding_pass_no', 'QR9001,QQ7777777,Nadir Khan,QR 404,BP-Q'].join('\n'), ctx(BE));
    const qr = cd.byAirline(s, BE).find((g) => g.code === 'QR');
    expect(qr).toMatchObject({ known: false, policy: null, feedStatus: 'Unknown', travelers: 1 });
    expect(qr.label).toBe('QR — no airline policy');
  });

  it('airline-wise is scoped like every other grouping', () => {
    const mine = cd.byAirline(s, CHK1);
    expect(mine.reduce((n, g) => n + g.travelers, 0)).toBe(cd.collectionRows(s, CHK1).length);
    expect(mine.every((g) => g.rows.every((r) => r.traveler.collection_area_id === AZIZIYAH))).toBe(true);
    expect(() => cd.byAirline(s, ADM)).toThrow(PermissionError); // a System Admin holds no traveler:read
  });

  it('airlineBreakdown is the same numbers with no traveler identity in them', () => {
    const scoped = cd.byAirline(s, BE);
    const flat = cd.airlineBreakdown(s);
    expect(flat.map((g) => g.key)).toEqual(scoped.map((g) => g.key));
    expect(flat.map((g) => g.travelers)).toEqual(scoped.map((g) => g.travelers));
    expect(flat.map((g) => g.verified)).toEqual(scoped.map((g) => g.verified));
    expect(flat.every((g) => !('rows' in g))).toBe(true);
  });

  it('the summary agrees with the groups and carries the Nusuk standing', () => {
    const sum = cd.collectionSummary(s, BE);
    const groups = cd.byFlight(s, BE);
    expect(sum.travelers).toBe(groups.reduce((n, g) => n + g.travelers, 0));
    expect(sum.verified).toBe(groups.reduce((n, g) => n + g.verified, 0));
    expect(sum.unmapped).toBe(be.unmappedAddresses(s).length);
    expect(sum.nusuk.ok).toBe(true);
    expect(sum.areas).toBe(3);
    expect(sum.airlines).toBe(3);
  });
});

describe('the airline and the Hajj Mission are required, Nusuk is optional', () => {
  const ADDRESS = 'Mission House,12,Aziziyah,+966500000099';

  it('verifies a traveler Nusuk does not hold, on the other two', () => {
    const t = addAirlineOnlyTraveler();
    expect(() => be.matchAndVerify(s, t.id, ctx(BE))).toThrowError(/missing from Hajj Mission data/);
    putOnMission();
    expect(be.matchStatus(t)).toMatchObject({ status: 'matched', missing: [] });
    expect(be.matchAndVerify(s, t.id, ctx(BE)).bagsVerified).toBe(1);
    expect(t).toMatchObject({ data_verified: true, verified_without_nusuk: true });
    expect(s.bags.find((b) => b.id === 'BAG-AO-1').status_history.at(-1).note).not.toMatch(/Nusuk/);
    expect(rowFor(BE, t.id)).toMatchObject({ stage: 'verified', verifiedSource: 'matched' });
  });

  it('a traveler in Nusuk and the Hajj Mission still needs the airline', () => {
    const khalid = s.travelers.find((x) => x.nusuk_id === '2000000013');
    expect(rowFor(BE, khalid.id)).toMatchObject({ stage: 'awaiting_airline', source: 'no_airline' });
    expect(() => be.matchAndVerify(s, khalid.id, ctx(BE))).toThrowError(/missing from airline data/);
  });

  it('a mismatch between the two is fixed without Nusuk, which cannot be chosen', () => {
    const t = addAirlineOnlyTraveler();
    putOnMission('Bilal Haque');
    expect(rowFor(BE, t.id)).toMatchObject({ stage: 'mismatch', match: { fields: ['name'] } });
    expect(be.sourcesFor(t, 'name')).toEqual(['airline', 'mission']);
    expect(() => be.fixMismatch(s, t.id, { name: 'nusuk' }, 'why', ctx(BE))).toThrowError(expect.objectContaining({ code: 'CHOICE_REQUIRED' }));
    be.fixMismatch(s, t.id, { name: 'mission' }, 'As on the passport', ctx(BE));
    expect(t.name).toBe('Bilal Haque');
    expect(rowFor(BE, t.id).stage).toBe('to_verify');
  });

  it('a Nusuk record, when there is one, must agree', () => {
    const t = addAirlineOnlyTraveler();
    putOnMission();
    importNusuk('Bilal Haqq');
    expect(rowFor(BE, t.id)).toMatchObject({ stage: 'mismatch', source: 'all' });
  });

  it('Nusuk naming a verified traveler: no second record, quiet when it agrees, a re-check when it does not', () => {
    const t = addAirlineOnlyTraveler();
    putOnMission();
    be.matchAndVerify(s, t.id, ctx(BE));
    const before = s.travelers.length;
    importNusuk('Bilal Haq');
    expect(s.travelers).toHaveLength(before);
    expect(t.nusuk_id).toBe('2000000777');
    expect(rowFor(BE, t.id).stage).toBe('verified');
    importNusuk('Bilal Haque');
    expect(rowFor(BE, t.id).stage).toBe('recheck');
    be.fixMismatch(s, t.id, { name: 'airline' }, 'Checked by phone', ctx(BE));
    expect(rowFor(BE, t.id).stage).toBe('verified');
  });

  it('a fix made before Nusuk does not hide a third answer from Nusuk', () => {
    const t = addAirlineOnlyTraveler();
    putOnMission('Bilal Haque');
    be.fixMismatch(s, t.id, { name: 'mission' }, 'As on the passport', ctx(BE));
    importNusuk('Bilal Haque');
    expect(be.matchStatus(t).status).toBe('matched'); // the value already chosen
    importNusuk('Somebody Else');
    expect(be.matchStatus(t)).toMatchObject({ status: 'mismatch', fields: ['name'] });
    be.fixMismatch(s, t.id, { name: 'mission' }, 'Nusuk is wrong', ctx(BE));
    expect(be.matchStatus(t).status).toBe('matched');
  });

  it('Nusuk with another passport but the same name and flight is the same person, to review', () => {
    const t = addAirlineOnlyTraveler();
    const before = s.travelers.length;
    importNusuk('Bilal Haq', 'ZZ1111111');
    expect(s.travelers).toHaveLength(before);
    putOnMission();
    expect(rowFor(BE, t.id)).toMatchObject({ stage: 'mismatch', match: { fields: ['passport'] } });
  });

  it('the Hajj Mission file can carry the address, so the bags can be collected', () => {
    be.importAirlineFile(s, AIRLINE_ONLY_CSV, ctx(BE));
    const t = s.travelers.find((x) => x.booking_ref === 'GAN6V9');
    putOnMission();
    expect(be.matchAndVerify(s, t.id, ctx(BE)).collectionBlocked).toMatch(/No address yet/);
    putOnMission('Bilal Haq', ADDRESS); // the same file again, now with the address
    expect(t.collection_area_id).toBe(AZIZIYAH);
    expect(cd.openMissingCollections(s, {}, ctx(BE)).travelers).toBe(1);
    expect(s.collectionAssignments.find((a) => a.traveler_id === t.id)).toMatchObject({ status: 'Assigned', collection_area_id: AZIZIYAH });
  });

  it("Nusuk's address wins over the mission's, until a visit is open", () => {
    be.importAirlineFile(s, AIRLINE_ONLY_CSV, ctx(BE));
    const t = s.travelers.find((x) => x.booking_ref === 'GAN6V9');
    const home = () => s.residences.find((r) => r.id === t.residence_id);
    putOnMission('Bilal Haq', ADDRESS);
    importNusuk('Bilal Haq', 'ZZ9999999', 'Nusuk House,3,Shisha');
    expect(home()).toMatchObject({ building: 'Nusuk House', source: 'Nusuk' });
    expect(t.collection_area_id).not.toBe(AZIZIYAH);
    putOnMission('Bilal Haq', ADDRESS);
    expect(home().building).toBe('Nusuk House');

    const other = be.importAirlineFile(s, AIRLINE_ONLY_CSV.replace('GAN6V9,ZZ9999999,Bilal Haq', 'GAN6V8,ZZ8888888,Omar Said'), ctx(BE));
    expect(other.created).toBe(1);
    be.importHajjMissionFile(s, 'passport,name,building,flat_no,district\nZZ8888888,Omar Said,Mission House,12,Aziziyah', ctx(BE));
    const omar = s.travelers.find((x) => x.booking_ref === 'GAN6V8');
    be.matchAndVerify(s, omar.id, ctx(BE)); // the visit opens: a collector is sent to this address
    be.importNusukFile(s, 'nusuk_id,name,passport,flight,building,flat_no,district\n2000000778,Omar Said,ZZ8888888,GA 7005,Nusuk House,3,Shisha', ctx(BE));
    expect(s.residences.find((r) => r.id === omar.residence_id)).toMatchObject({ building: 'Mission House', collection_area_id: AZIZIYAH });
  });

  it('a traveler verified from flight data alone before this rule keeps the badge and is asked about', () => {
    const t = addAirlineOnlyTraveler();
    Object.assign(t, { data_verified: true, verified_source: 'airline_only' });
    expect(rowFor(BE, t.id)).toMatchObject({ stage: 'verified', verifiedSource: 'airline_only' });
    importNusuk('Bilal Haque');
    expect(rowFor(BE, t.id).stage).toBe('recheck');
  });
});

describe('traveler detail — Nusuk beside the airline company\'s record', () => {
  it('compares the fields both sources hold and marks what only the airline carries', () => {
    const t = s.travelers.find((x) => x.nusuk_id === '2000000001');
    const d = cd.travelerDetail(s, BE, t.id);
    expect(d.fields.map((f) => f.field)).toEqual(['name', 'passport', 'flight', 'booking_ref', 'boarding_pass_no']);
    const name = d.fields.find((f) => f.field === 'name');
    expect(name).toMatchObject({ nusuk: t.nusuk.name, airline: t.airline.name, agree: true, disputed: false, airlineOnly: false });
    const ref = d.fields.find((f) => f.field === 'booking_ref');
    expect(ref).toMatchObject({ airlineOnly: true, nusuk: null, agree: null });
    expect(ref.airline).toBe(t.booking_ref);
  });

  it('carries the airline company, its policy and the traveler\'s bags and tags', () => {
    const t = s.travelers.find((x) => x.flight_id === 'FLT-SV-1944'); // the cancelled flight: 2 seeded bags
    const d = cd.travelerDetail(s, BE, t.id);
    expect(d.airlineCode).toBe('SV');
    expect(d.airline.name).toBe('Saudia');
    expect(d.policy).toMatchObject({ bags_allowed: 2, extra_bags_max: 2, max_bag_weight_kg: 23, data_feed_status: 'Connected' });
    expect(d.allowance).toMatchObject({ allowed: 2, extraMax: 2, declared: 2, overLimit: 0 });
    expect(d.bagCount).toBe(2);
    expect(d.bags.every((b) => typeof b.airlineTagNo === 'string')).toBe(true);
    expect(d.boarding).toMatchObject({ verified: true });
    // it is a collectionRows row too, so the drawer can reuse every chip the table uses
    expect(d.stage).toBe('verified');
    expect(d.sourceLabel).toBe(cd.DATA_SOURCES[d.source]);
  });

  it('reports an over-limit declaration against the airline that set the limit', () => {
    const t = s.travelers.find((x) => x.flight_id === 'FLT-PK-760'); // PK allows 2 + 0
    const before = cd.travelerDetail(s, BE, t.id);
    expect(before.policy).toMatchObject({ bags_allowed: 2, extra_bags_max: 0 });
    for (let i = 0; i < 3; i++) s.bags.push(makeBag({ id: `BAG-PK-${i}`, traveler_id: t.id, flight_id: t.flight_id, status: 'Declared' }));
    const d = cd.travelerDetail(s, BE, t.id);
    expect(d.allowance.declared).toBe(before.bagCount + 3);
    expect(d.allowance.overLimit).toBe(before.bagCount + 3 - 2);
  });

  it('shows the unresolved mismatch fields, and stops showing them once Backend has fixed them', () => {
    const row = cd.collectionRows(s, BE).find((r) => r.stage === 'mismatch');
    const field = row.match.fields[0];
    expect(cd.travelerDetail(s, BE, row.traveler.id).fields.find((f) => f.field === field)).toMatchObject({ disputed: true, resolved: false, agree: false });
    be.fixMismatch(s, row.traveler.id, Object.fromEntries(row.match.fields.map((f) => [f, 'nusuk'])), 'Nusuk is the system of record', ctx(BE));
    expect(cd.travelerDetail(s, BE, row.traveler.id).fields.find((f) => f.field === field)).toMatchObject({ disputed: false, resolved: true });
  });

  it('is scoped and refuses a traveler the user may not see', () => {
    const outside = cd.collectionRows(s, BE).find((r) => r.traveler.collection_area_id !== AZIZIYAH);
    expect(() => cd.travelerDetail(s, CHK1, outside.traveler.id)).toThrowError(expect.objectContaining({ code: 'NOT_FOUND' }));
    expect(() => cd.travelerDetail(s, ADM, outside.traveler.id)).toThrow(PermissionError);
    expect(() => cd.travelerDetail(s, BE, 'TRV-NOPE')).toThrowError(expect.objectContaining({ code: 'NOT_FOUND' }));
  });
});

describe('bags booked after the data was verified', () => {
  /** The matched traveler the desk verifies first, and their booked bags. */
  const matchedRow = () => cd.collectionRows(s, BE).find((r) => r.stage === 'to_verify' && r.match.status === 'matched');

  it('keeps asking for the bags a traveler booked after the verdict, and the same action clears them', () => {
    const t = matchedRow().traveler;
    be.matchAndVerify(s, t.id, ctx(BE));
    expect(rowFor(BE, t.id)).toMatchObject({ stage: 'verified', bagsToTag: 0, canVerify: false });

    // the traveler books again (or presents an extra bag at the door): a new Declared bag
    s.bags.push(makeBag({ id: 'BAG-LATE-1', traveler_id: t.id, flight_id: t.flight_id, status: 'Declared' }));
    const row = rowFor(BE, t.id);
    expect(row).toMatchObject({ stage: 'verified', bagsToTag: 1, canVerify: true });
    expect(cd.collectionSummary(s, BE)).toMatchObject({ bagsToTag: 1, travelersToTag: 1 });

    // the row's own action is Match & verify again — it advances and tags what is waiting
    expect(be.matchAndVerify(s, t.id, ctx(BE)).bagsVerified).toBe(1);
    expect(s.bags.find((b) => b.id === 'BAG-LATE-1')).toMatchObject({ status: 'Tag Assigned' });
    expect(rowFor(BE, t.id)).toMatchObject({ bagsToTag: 0, canVerify: false });
  });

  it('never counts a withdrawn bag, and never asks while the data itself is in question', () => {
    const t = matchedRow().traveler;
    be.matchAndVerify(s, t.id, ctx(BE));
    s.bags.push(makeBag({ id: 'BAG-GONE', traveler_id: t.id, flight_id: t.flight_id, status: 'Declared' }));
    Object.assign(s.bags.find((b) => b.id === 'BAG-GONE'), { withdrawn: true, withdrawn_reason: 'Not presented at the residence' });
    expect(rowFor(BE, t.id)).toMatchObject({ bagsToTag: 0, canVerify: false });

    // a verified traveler whose sources no longer agree is a data question first
    s.bags.push(makeBag({ id: 'BAG-LATE-2', traveler_id: t.id, flight_id: t.flight_id, status: 'Declared' }));
    t.airline.name = 'Someone Else';
    expect(rowFor(BE, t.id)).toMatchObject({ bagsToTag: 1, canVerify: false });
  });

  it('the bulk tag action takes only the late bags and verifies nobody new', () => {
    const t = matchedRow().traveler;
    be.matchAndVerify(s, t.id, ctx(BE));
    s.bags.push(makeBag({ id: 'BAG-LATE-3', traveler_id: t.id, flight_id: t.flight_id, status: 'Declared' }));
    s.bags.push(makeBag({ id: 'BAG-GONE-3', traveler_id: t.id, flight_id: t.flight_id, status: 'Declared' }));
    Object.assign(s.bags.find((b) => b.id === 'BAG-GONE-3'), { withdrawn: true });
    const unverified = () => s.travelers.filter((x) => !x.data_verified).length;
    const before = unverified();
    expect(cd.collectionSummary(s, BE).stages.to_verify).toBeGreaterThan(0); // there is somebody it could sweep up

    expect(cd.tagLateBookedBags(s, {}, ctx(BE))).toEqual({ travelers: 1, bags: 1 });
    expect(unverified()).toBe(before);
    expect(s.bags.find((b) => b.id === 'BAG-LATE-3')).toMatchObject({ status: 'Tag Assigned' });
    expect(s.bags.find((b) => b.id === 'BAG-GONE-3')).toMatchObject({ status: 'Declared' });
    expect(cd.collectionSummary(s, BE)).toMatchObject({ bagsToTag: 0, travelersToTag: 0 });
  });

  it('the bulk tag action stays inside the filter, and Verify all leaves late bags alone', () => {
    const t = matchedRow().traveler;
    be.matchAndVerify(s, t.id, ctx(BE));
    s.bags.push(makeBag({ id: 'BAG-LATE-4', traveler_id: t.id, flight_id: t.flight_id, status: 'Declared' }));
    const otherAirline = rowFor(BE, t.id).airlineCode === 'SV' ? 'GA' : 'SV';

    expect(cd.tagLateBookedBags(s, { airlineCode: otherAirline }, ctx(BE))).toEqual({ travelers: 0, bags: 0 });
    cd.verifyAllMatched(s, {}, ctx(BE));
    expect(s.bags.find((b) => b.id === 'BAG-LATE-4')).toMatchObject({ status: 'Declared' });
  });
});

describe('A verified traveler with no bags', () => {
  it('says why when the visit cannot open, and offers to arrange it when it can', () => {
    const at = { now: NOW };
    const row = (id) => cd.collectionRows(s, BE, at).find((r) => r.traveler.id === id);
    const t = s.travelers.find((x) => x.nusuk_id === '2000000014'); // unmapped address
    expect(cd.verifyAllMatched(s, {}, ctx(BE)).withoutBags).toBeGreaterThan(0);
    expect(row(t.id)).toMatchObject({ stage: 'verified', bags: 0, canOpenCollection: false, canVerify: false, noCollectionReason: expect.stringMatching(/not linked/) });

    // Verified before verifying opened visits: mapped, but nothing was ever created.
    const res = s.residences.find((r) => r.id === t.residence_id);
    res.collection_area_id = 'AREA-AL-AWALI';
    expect(row(t.id)).toMatchObject({ canOpenCollection: true, canVerify: true, noCollectionReason: null });
    expect(cd.collectionSummary(s, BE, at).collectionsToOpen).toBe(1);
    expect(cd.openMissingCollections(s, {}, ctx(BE))).toEqual({ travelers: 1, bags: 2 });
    expect(row(t.id)).toMatchObject({ bags: 2, canOpenCollection: false, canVerify: false });
  });
});

describe('Verify all matched does what its number says', () => {
  const ready = (filters) => cd.collectionRows(s, BE, filters).filter((r) => r.stage === 'to_verify' && r.match.status === 'matched');
  const travelerById = (id) => s.travelers.find((t) => t.id === id);

  it('stays inside the airline filter', () => {
    const airlineCode = ready({})[0].airlineCode;
    const mine = ready({ airlineCode }).map((r) => r.traveler.id);
    const others = ready({}).filter((r) => r.airlineCode !== airlineCode).map((r) => r.traveler.id);
    expect(others.length).toBeGreaterThan(0); // there is another airline it could reach into

    expect(cd.collectionSummary(s, BE, { airlineCode }).matchedToVerify).toBe(mine.length);
    expect(cd.verifyAllMatched(s, { airlineCode }, ctx(BE))).toMatchObject({ verified: mine.length });
    expect(mine.map((id) => travelerById(id).data_verified)).toEqual(mine.map(() => true));
    expect(others.filter((id) => travelerById(id).data_verified)).toEqual([]);
  });

  it('does not count a traveler who is still off the Hajj Mission roster', () => {
    const sum = cd.collectionSummary(s, BE);
    expect(sum.stages.awaiting_mission).toBe(1); // Mariam Khan
    expect(sum.matchedToVerify).toBe(sum.stages.to_verify);
    expect(cd.verifyAllMatched(s, {}, ctx(BE))).toMatchObject({ verified: sum.matchedToVerify });
    expect(cd.collectionSummary(s, BE).matchedToVerify).toBe(0);
  });
});
