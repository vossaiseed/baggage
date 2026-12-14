import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import * as adm from '../../shared/services/adminService.js';
import { createStore as emptyStore } from '../../shared/store.js';
import * as staff from '../../shared/services/staffService.js';
import * as cd from '../../shared/services/collectionDataService.js';
import { validateLpn } from '../../shared/tags/validateLpn.js';
import { PermissionError } from '../../shared/rbac.js';

const NOW = new Date('2026-06-01T06:00:00Z').getTime();

let s; let ADM; let OPS; let WM;
const ctx = (user, now = NOW) => ({ user, now });

beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: NOW });
  ADM = s.users.find((u) => u.id === 'ADM-001');
  OPS = s.users.find((u) => u.id === 'OPS-001');
  WM = s.users.find((u) => u.id === 'WM-001');
});

describe('integrations', () => {
  it('reports the configured mode, the wired adapter and what each one has done', () => {
    const rows = adm.integrationStatus(s, ADM);
    expect(rows.map((r) => r.id)).toEqual(['nusuk', 'airlineFeed', 'hajjMission', 'sgs', 'sms']);
    expect(rows.every((r) => r.mode === 'simulated' && r.adapter === 'wired')).toBe(true);
    expect(rows.find((r) => r.id === 'nusuk').usage.n).toBeGreaterThan(0);
    expect(rows.find((r) => r.id === 'hajjMission').usage).toEqual({ label: 'travelers on the mission list', n: 13 });
    expect(rows.find((r) => r.id === 'nusuk').lastCheck).toBeNull();
  });

  it('a connection test asks the adapter for something real and keeps the answer', () => {
    const res = adm.testIntegration(s, 'nusuk', ctx(ADM));
    expect(res.ok).toBe(true);
    expect(res.note).toMatch(/traveler record/);
    const row = adm.integrationStatus(s, ADM).find((r) => r.id === 'nusuk');
    expect(row.lastCheck).toMatchObject({ ok: true, by: 'ADM-001' });
    expect(s.auditLog.some((a) => a.action === 'integration.test' && a.entity_id === 'nusuk')).toBe(true);
    expect(() => adm.testIntegration(s, 'nope', ctx(ADM))).toThrowError(expect.objectContaining({ code: 'NOT_FOUND' }));
    expect(() => adm.testIntegration(s, 'nusuk', ctx(OPS))).toThrow(PermissionError);
    expect(adm.testIntegration(s, 'hajjMission', ctx(ADM))).toMatchObject({ ok: true, note: expect.stringMatching(/mission record/) });
  });
});

describe('airline policy', () => {
  it('lists each airline with the flights and travelers behind it', () => {
    const rows = adm.listAirlines(s, ADM);
    expect(rows.map((r) => r.airline.code)).toEqual(['GA', 'PK', 'SV']);
    expect(rows.find((r) => r.airline.code === 'SV').flights).toBe(2);
    expect(rows.find((r) => r.airline.code === 'SV').travelers).toBeGreaterThan(0);
  });

  it('excludes pre-v7 flights, as every other count on the row does', () => {
    s.flights.push({ id: 'FLT-SV-OLD', code: 'SV 2077', airline_code: 'SV', status: 'Scheduled', legacy: true });
    expect(adm.listAirlines(s, ADM).find((r) => r.airline.code === 'SV').flights).toBe(2);
  });

  it('each row carries that airline\'s data-collection standing, from the one read model', () => {
    const rows = adm.listAirlines(s, ADM);
    const breakdown = new Map(cd.airlineBreakdown(s).map((g) => [g.key, g]));
    for (const r of rows) {
      const g = breakdown.get(r.airline.code);
      expect(r.travelers).toBe(g.travelers);
      expect(r.verified).toBe(g.verified);
      expect(r.bags).toBe(g.bags);
      expect(r.verified + r.pending).toBe(r.travelers);
      expect(r.flightRows.reduce((n, f) => n + f.travelers, 0)).toBe(r.travelers);
    }
    // counts only — the table names no traveler
    expect(rows.every((r) => !('rows' in r))).toBe(true);
    expect(JSON.stringify(rows)).not.toContain('nusuk_id');
  });

  it('names the travelers whose airline the policy table does not hold', () => {
    expect(adm.unknownAirlines(s, ADM)).toHaveLength(0);
    s.flights.push({ id: 'FLT-QR-1', code: 'QR 404', airline_code: 'QR', status: 'Scheduled', cut_off_at: new Date(NOW + 20 * 3600e3).toISOString() });
    s.travelers.push({ id: 'TRV-QR-1', name: 'Nadir Khan', flight_id: 'FLT-QR-1', airline_code: 'QR', nusuk: null, airline: null, data_verified: false, data_rejected: false });
    const gaps = adm.unknownAirlines(s, ADM);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ code: 'QR', known: false, travelers: 1 });
    // adding the policy closes the gap, and the row appears in the table
    adm.createAirline(s, { code: 'QR', name: 'Qatar Airways', btic_codes: '157' }, ctx(ADM));
    expect(adm.unknownAirlines(s, ADM)).toHaveLength(0);
    expect(adm.listAirlines(s, ADM).find((r) => r.airline.code === 'QR').travelers).toBe(1);
  });

  it('refuses the airline standing to anyone but a System Admin', () => {
    expect(() => adm.unknownAirlines(s, s.users.find((u) => u.id === 'BE-001'))).toThrow(PermissionError);
  });

  it('validates every field before it changes the rules travelers are held to', () => {
    expect(() => adm.updateAirlinePolicy(s, 'SV', { bags_allowed: 2.5 }, ctx(ADM))).toThrowError(expect.objectContaining({ code: 'INVALID' }));
    expect(() => adm.updateAirlinePolicy(s, 'SV', { max_bag_weight_kg: 0 }, ctx(ADM))).toThrowError(expect.objectContaining({ code: 'INVALID' }));
    expect(() => adm.updateAirlinePolicy(s, 'SV', { btic_codes: '65' }, ctx(ADM))).toThrowError(expect.objectContaining({ code: 'INVALID' }));
    expect(() => adm.updateAirlinePolicy(s, 'SV', { data_feed_status: 'Maybe' }, ctx(ADM))).toThrowError(expect.objectContaining({ code: 'INVALID' }));
    expect(() => adm.updateAirlinePolicy(s, 'ZZ', { bags_allowed: 1 }, ctx(ADM))).toThrowError(expect.objectContaining({ code: 'NOT_FOUND' }));
    expect(() => adm.updateAirlinePolicy(s, 'SV', {}, ctx(ADM))).toThrowError(expect.objectContaining({ code: 'INVALID' }));
    expect(() => adm.updateAirlinePolicy(s, 'SV', { bags_allowed: 1 }, ctx(WM))).toThrow(PermissionError);
  });

  it('a new BTIC code is what the tag validator accepts from then on', () => {
    const lpn = '9990012345';
    expect(validateLpn(lpn, { airline: s.airlines.find((a) => a.code === 'SV'), mode: 'import' }).ok).toBe(false);
    adm.updateAirlinePolicy(s, 'SV', { btic_codes: '065, 999' }, ctx(ADM));
    expect(s.airlines.find((a) => a.code === 'SV').btic_codes).toEqual(['065', '999']);
    expect(validateLpn(lpn, { airline: s.airlines.find((a) => a.code === 'SV'), mode: 'import' }).ok).toBe(true);
    expect(s.auditLog.some((a) => a.action === 'airline.policy' && a.entity_id === 'SV')).toBe(true);
  });

  it('creates an airline on the v7 defaults, and refuses a bad or duplicate code', () => {
    const a = adm.createAirline(s, { code: 'ek', name: 'Emirates', btic_codes: ['176'] }, ctx(ADM));
    expect(a.code).toBe('EK');
    expect(a.bags_allowed).toBe(2);
    expect(a.max_bag_weight_kg).toBe(23);
    expect(a.data_feed_status).toBe('Not connected');
    expect(() => adm.createAirline(s, { code: 'EK' }, ctx(ADM))).toThrowError(expect.objectContaining({ code: 'DUPLICATE' }));
    expect(() => adm.createAirline(s, { code: 'TOOLONG' }, ctx(ADM))).toThrowError(expect.objectContaining({ code: 'INVALID' }));
  });
});

describe('audit trail', () => {
  it('is newest first, filterable, and names who did it', () => {
    adm.testIntegration(s, 'sms', ctx(ADM));
    staff.resetPin(s, 'OPS-001', '4321', ctx(ADM));
    const rows = adm.auditTrail(s, ADM, {});
    expect(rows[0].entry.action).toBe('staff.reset_pin');
    expect(rows[0].by.id).toBe('ADM-001');
    expect(adm.auditTrail(s, ADM, { action: 'integration.test' })).toHaveLength(1);
    expect(adm.auditTrail(s, ADM, { q: 'ops-001' }).length).toBeGreaterThan(0);
    expect(adm.auditTrail(s, ADM, { limit: 2 })).toHaveLength(2);
    const facets = adm.auditFacets(s, ADM);
    expect(facets.actions).toContain('integration.test');
    expect(facets.entities).toContain('User');
    expect(() => adm.auditTrail(s, WM, {})).toThrow(PermissionError);
  });

  it('never records a PIN', () => {
    staff.resetPin(s, 'OPS-001', '4321', ctx(ADM));
    const entry = s.auditLog.find((a) => a.action === 'staff.reset_pin');
    expect(JSON.stringify(entry)).not.toContain('4321');
  });
});

describe('reset demo data', () => {
  it('rebuilds the store from the seed and logs who did it', () => {
    const store = createStore({ storage: null, baseAccounts: true });
    const before = store.get();
    before.flights.find((f) => f.id === 'FLT-SV-1821').status = 'Cancelled';
    before.bags.length = 0;
    const admin = before.users.find((u) => u.id === 'ADM-001');

    const next = adm.resetDemoData(store, { user: admin, now: NOW });
    expect(next.flights.find((f) => f.id === 'FLT-SV-1821').status).toBe('Scheduled');
    expect(next.bags.length).toBeGreaterThan(0);
    expect(next.auditLog.some((a) => a.action === 'demo.reset' && a.user_id === 'ADM-001')).toBe(true);
  });

  it('only a role with demo:reset may do it', () => {
    const store = createStore({ storage: null, baseAccounts: true });
    const wm = store.get().users.find((u) => u.id === 'WM-001');
    expect(() => adm.resetDemoData(store, { user: wm, now: NOW })).toThrow(PermissionError);
  });
});

describe('airline policy from a CSV file', () => {
  const fresh = () => emptyStore({ storage: null, baseAccounts: true, demoData: false }).get();
  const as = (state, id) => ({ user: state.users.find((u) => u.id === id), now: NOW });

  it('adds new airlines and updates listed ones, keeping what a blank cell does not name', () => {
    const state = fresh();
    const first = adm.importAirlinePolicyFile(state, 'code,name,btic_codes,bags_allowed,max_bag_weight_kg\nsv,Saudia,065,2,23\nGA,Garuda,126 127,,', as(state, 'ADM-001'));
    expect(first).toEqual({ rows: 2, added: 2, updated: 0, flights_created: [] });
    expect(state.airlines.map((a) => [a.code, a.btic_codes])).toEqual([['SV', ['065']], ['GA', ['126', '127']]]);
    const second = adm.importAirlinePolicyFile(state, 'code,name,btic_codes,bags_allowed\nSV,Saudia,065,1', as(state, 'ADM-001'));
    expect(second).toEqual({ rows: 1, added: 0, updated: 1, flights_created: [] });
    expect([state.airlines[0].bags_allowed, state.airlines[0].max_bag_weight_kg]).toEqual([1, 23]);
  });

  it('saves nothing when any row is wrong, and names the line', () => {
    const state = fresh();
    for (const [csv, why] of [
      ['code,name,btic_codes\nSV,Saudia,065\nGA,Garuda,65', /line 3: .*3 digits/],
      ['code,name,btic_codes\nSV,Saudia,065\nSV,Again,065', /line 3: SV is listed twice/],
      ['code,name\nSV,Saudia', /missing btic_codes/],
      ['code,name,btic_codes\n', /no rows/],
    ]) expect(() => adm.importAirlinePolicyFile(state, csv, as(state, 'ADM-001'))).toThrow(why);
    expect(state.airlines).toEqual([]);
  });

  it('only the System Admin may import it', () => {
    const state = fresh();
    expect(() => adm.importAirlinePolicyFile(state, 'code,name,btic_codes\nSV,Saudia,065', as(state, 'BE-001'))).toThrow();
    expect(state.airlines).toEqual([]);
  });
});
