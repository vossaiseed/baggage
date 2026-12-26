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
    const by = (id) => rows.filter((r) => r.source === id);
    expect(by('both').length).toBe(13);        // 13 Nusuk records also in the airline file
    expect(by('nusuk_only').length).toBe(1);   // Khalid Rahman is deliberately absent from it
    expect(by('airline_only').length).toBe(1); // the flight-data-only import above
    expect(by('none')).toHaveLength(0);
    expect(by('nusuk_only')[0].traveler.name).toBe('Khalid Rahman');
    expect(by('airline_only')[0].sourceLabel).toBe('Flight data only');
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

  it('an airline-only traveler waits for Nusuk while Nusuk answers, and becomes actionable when it does not', () => {
    const t = addAirlineOnlyTraveler();
    expect(rowFor(BE, t.id)).toMatchObject({ stage: 'awaiting_nusuk', canVerifyFromFlightData: false });
    takeNusukDown();
    expect(rowFor(BE, t.id)).toMatchObject({ stage: 'flight_data_only', canVerifyFromFlightData: true });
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

  it('nusuk-wise: flight-data-only first, then both, then Nusuk-only', () => {
    addAirlineOnlyTraveler();
    const groups = cd.byNusuk(s, BE);
    expect(groups.map((g) => g.key)).toEqual(['airline_only', 'both', 'nusuk_only']);
    expect(groups[0]).toMatchObject({ label: 'Flight data only', travelers: 1 });
    expect(groups[0].what).toMatch(/no Nusuk record/);
    expect(groups[1].travelers).toBe(13);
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

describe('verify from flight data (Nusuk unavailable)', () => {
  it('verifies the traveler and their bags from the airline flight data, with a reason on the record', () => {
    const t = addAirlineOnlyTraveler();
    takeNusukDown();
    const res = cd.verifyFromFlightData(s, t.id, 'Nusuk outage — checked against the airline manifest', ctx(BE));
    expect(res.bagsVerified).toBe(1);
    expect(t.data_verified).toBe(true);
    expect(t.verified_source).toBe('airline_only');
    expect(t.verified_from_flight_data).toMatchObject({ by: BE.id, flight_code: 'GA 7005' });
    expect(t.verified_from_flight_data.reason).toMatch(/Nusuk outage/);
    expect(s.bags.find((b) => b.id === 'BAG-AO-1').status).toBe('Data Verified');
    expect(s.bags.find((b) => b.id === 'BAG-AO-1').airline_tag_no).toBeFalsy(); // it waits on Backend → Tags for the airline’s tag
    expect(rowFor(BE, t.id)).toMatchObject({ stage: 'verified', verifiedSource: 'airline_only' });
    expect(cd.collectionSummary(s, BE).airlineOnlyVerified).toBe(1);
  });

  it('audits it and tells Operations', () => {
    const t = addAirlineOnlyTraveler();
    takeNusukDown();
    cd.verifyFromFlightData(s, t.id, 'Nusuk outage — airline manifest', ctx(BE));
    expect(s.auditLog.at(-1)).toMatchObject({ action: 'traveler.verify_flight_data_only', entity_id: t.id });
    expect(s.notifications.at(-1)).toMatchObject({ roles: ['ops_manager'], severity: 'warning' });
    expect(s.notifications.at(-1).title).toMatch(/flight data only/i);
  });

  it('refuses while Nusuk is answering, without a reason, for a Nusuk traveler, twice, or to a non-Backend user', () => {
    const t = addAirlineOnlyTraveler();
    expect(() => cd.verifyFromFlightData(s, t.id, 'because', ctx(BE))).toThrowError(expect.objectContaining({ code: 'NUSUK_AVAILABLE' }));

    takeNusukDown();
    expect(() => cd.verifyFromFlightData(s, t.id, '', ctx(BE))).toThrowError(expect.objectContaining({ code: 'REASON_REQUIRED' }));
    expect(() => cd.verifyFromFlightData(s, t.id, 'ab', ctx(BE))).toThrowError(expect.objectContaining({ code: 'REASON_REQUIRED' })); // too short to be a reason
    expect(() => cd.verifyFromFlightData(s, 'TRV-2000000001', 'has a Nusuk record', ctx(BE))).toThrowError(expect.objectContaining({ code: 'HAS_NUSUK' }));
    expect(() => cd.verifyFromFlightData(s, 'TRV-NOPE', 'missing', ctx(BE))).toThrowError(expect.objectContaining({ code: 'NOT_FOUND' }));
    expect(() => cd.verifyFromFlightData(s, t.id, 'no permission', ctx(CHK1))).toThrow(PermissionError);

    cd.verifyFromFlightData(s, t.id, 'Nusuk outage', ctx(BE));
    expect(() => cd.verifyFromFlightData(s, t.id, 'again', ctx(BE))).toThrowError(expect.objectContaining({ code: 'ALREADY_VERIFIED' }));
  });

  it('refuses when the airline record names a flight Check In does not have', () => {
    be.importAirlineFile(s, ['booking_ref,passport,name,flight,boarding_pass_no', 'XX1111,YY8888888,Ghost Flyer,QR 404,BP-X'].join('\n'), ctx(BE));
    const t = s.travelers.find((x) => x.booking_ref === 'XX1111');
    expect(t.flight_id).toBe(null);
    takeNusukDown();
    expect(() => cd.verifyFromFlightData(s, t.id, 'Nusuk outage', ctx(BE))).toThrowError(expect.objectContaining({ code: 'NO_FLIGHT' }));
  });

  it('verifies the whole batch with one reason, then has nothing left to do', () => {
    addAirlineOnlyTraveler();
    takeNusukDown();
    expect(cd.verifyAllFromFlightData(s, { flightId: GA7005 }, 'Nusuk outage — airline manifest', ctx(BE))).toMatchObject({ verified: 1, bags: 1 });
    expect(() => cd.verifyAllFromFlightData(s, {}, 'Nusuk outage', ctx(BE))).toThrowError(expect.objectContaining({ code: 'NOTHING_TO_VERIFY' }));
  });

  it('when Nusuk comes back and disagrees, the traveler comes back as "re-check" instead of staying quietly verified', () => {
    const t = addAirlineOnlyTraveler();
    takeNusukDown();
    cd.verifyFromFlightData(s, t.id, 'Nusuk outage', ctx(BE));
    adm.setIntegrationOutage(s, 'nusuk', false, ctx(ADM));
    // Nusuk is back and returns a different name for this passport (what a sync would write).
    // The Hajj Mission roster holds them too, so this is a disagreement about the name and not a
    // traveler who is simply off the third list.
    t.nusuk = { name: 'Bilal Haque', passport: t.passport, flight_code: 'GA 7005' };
    t.mission = { name: t.name, passport: t.passport, group_no: 'G-12' };
    expect(rowFor(BE, t.id)).toMatchObject({ stage: 'recheck', source: 'both' });
    // fixing the mismatch settles it
    be.fixMismatch(s, t.id, { name: 'nusuk' }, 'Nusuk is the system of record', ctx(BE));
    expect(rowFor(BE, t.id).stage).toBe('verified');
  });

  it('a Nusuk file that names the same passport attaches to the airline-only traveler — no duplicate — and is re-checked', () => {
    const t = addAirlineOnlyTraveler();
    takeNusukDown();
    cd.verifyFromFlightData(s, t.id, 'Nusuk outage', ctx(BE));
    adm.setIntegrationOutage(s, 'nusuk', false, ctx(ADM));
    const before = s.travelers.length;
    be.importNusukFile(s, `nusuk_id,name,passport,flight\n2000000777,Bilal Haque,${t.passport},GA 7005`, ctx(BE));
    expect(s.travelers).toHaveLength(before);
    expect(t.nusuk_id).toBe('2000000777');
    expect(t.nusuk.name).toBe('Bilal Haque');
    t.mission = { name: t.name, passport: t.passport, group_no: 'G-12' };
    expect(rowFor(BE, t.id)).toMatchObject({ stage: 'recheck' });
    // importing the same file again updates that traveler instead of making another
    be.importNusukFile(s, `nusuk_id,name,passport,flight\n2000000777,Bilal Haque,${t.passport},GA 7005`, ctx(BE));
    expect(s.travelers).toHaveLength(before);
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
    expect(sum.stages.to_verify).toBeGreaterThan(sum.matchedToVerify);
    expect(cd.verifyAllMatched(s, {}, ctx(BE))).toMatchObject({ verified: sum.matchedToVerify });
    expect(cd.collectionSummary(s, BE).matchedToVerify).toBe(0);
  });
});
