import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import { makeBag } from '../../shared/models.js';
import * as cd from '../../shared/services/collectionDataService.js';
import * as be from '../../shared/services/backendService.js';
import * as adm from '../../shared/services/adminService.js';
import { PermissionError } from '../../shared/rbac.js';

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
  CHK1 = s.users.find((u) => u.id === 'CHK-001');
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
    expect(groups.map((g) => g.label)).toEqual(['SV 1821', 'SV 1944', 'GA 981', 'PK 760', 'GA 7005']);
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
    expect(groups[0].label).toBe('GA 7005');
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
    expect(az.flights.map((f) => f.label)).toContain('SV 1821');
  });

  it('the summary agrees with the groups and carries the Nusuk standing', () => {
    const sum = cd.collectionSummary(s, BE);
    const groups = cd.byFlight(s, BE);
    expect(sum.travelers).toBe(groups.reduce((n, g) => n + g.travelers, 0));
    expect(sum.verified).toBe(groups.reduce((n, g) => n + g.verified, 0));
    expect(sum.unmapped).toBe(be.unmappedAddresses(s).length);
    expect(sum.nusuk.ok).toBe(true);
    expect(sum.areas).toBe(3);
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
    expect(s.bags.find((b) => b.id === 'BAG-AO-1').tag_no).toMatch(/^RBL-D-\d{6}$/);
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

  it('refuses when the airline record names a flight Rabel does not have', () => {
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
    t.nusuk = { name: 'Bilal Haque', passport: t.passport, flight_code: 'GA 7005' };
    expect(rowFor(BE, t.id)).toMatchObject({ stage: 'recheck', source: 'both' });
    // fixing the mismatch settles it
    be.fixMismatch(s, t.id, { name: 'nusuk' }, 'Nusuk is the system of record', ctx(BE));
    expect(rowFor(BE, t.id).stage).toBe('verified');
  });
});
