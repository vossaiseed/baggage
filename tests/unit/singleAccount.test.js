/**
 * One account per login role. The demo ships a single Check-in account that works every collection area; the other
 * accounts that used to sit beside it (CHK-002, CHK-003, WM-002, APC-002) are retired by migration 006.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore } from '../../shared/store.js';
import { seedDeparture } from '../../shared/seed/departure.js';
import { validateState } from '../../shared/seed/validate.js';
import migration6 from '../../shared/migrations/006-single-account-per-role.js';
import { scopeFilter, can, ROLE_PRESETS } from '../../shared/rbac.js';
import * as ck from '../../shared/services/checkinService.js';
import * as tv from '../../shared/services/travelerService.js';
import * as ar from '../../shared/services/areaService.js';
import { withConfig, areaStaff } from './helpers.js';

const NOW = Date.parse('2026-12-14T09:00:00Z');
let s; let CHK; let OPS;

beforeEach(() => {
  s = createStore({ storage: null, baseAccounts: false }).get();
  seedDeparture(s, { now: NOW });
  CHK = s.users.find((u) => u.id === 'CHK-001');
  OPS = s.users.find((u) => u.id === 'OPS-001');
});

describe('the seeded accounts', () => {
  it('has exactly one ACTIVE account for each login role', () => {
    const active = s.users.filter((u) => u.status !== 'Disabled');
    // Airline accounts are made by Admin for an airline in the policy, so a fresh start has none.
    const roles = Object.keys(ROLE_PRESETS).filter((r) => ROLE_PRESETS[r].prefix && r !== 'airline');
    expect(active.map((u) => u.role).sort()).toEqual([...roles].sort());
    expect(active.map((u) => u.id).sort()).toEqual(['ADM-001', 'APC-001', 'BE-001', 'CHK-001', 'MON-001', 'OPS-001', 'TM-001', 'WM-001']);
    expect(validateState(s)).toEqual([]);
  });
  it('the validator flags a second active account, and says nothing when the setting is off', () => {
    s.users.push({ ...s.users.find((u) => u.id === 'WM-001'), id: 'WM-002', employee_id: 'WM-002' });
    expect(validateState(s).join('\n')).toMatch(/role warehouse_manager has 2 active accounts \(WM-001, WM-002\)/);
    expect(withConfig({ singleAccountPerRole: false }, () => validateState(s))).toEqual([]);
  });
});

describe('CHK-001 works every collection area', () => {
  it('lists the collections of every area, and each is ordered from its own area centre', () => {
    const items = ck.listAssignments(s, CHK, { now: NOW }).flatMap((g) => g.items);
    expect(new Set(items.map((i) => i.assignment.collection_area_id))).toEqual(new Set(['AREA-AZIZIYAH', 'AREA-AL-AWALI', 'AREA-SHISHA']));
    expect(items.every((i) => i.routeOrder >= 1)).toBe(true);
    const sv = items.filter((i) => i.flight?.code === 'SV 1821').map((i) => i.routeOrder);
    expect(new Set(sv).size).toBe(sv.length); // one route per flight, no two stops with the same number
  });
  it('a booking in any area is assigned to the one account', () => {
    const t = s.travelers.find((x) => x.nusuk_id === '2000000014');
    const res = s.residences.find((r) => r.id === t.residence_id);
    res.collection_area_id = 'AREA-SHISHA';
    t.collection_area_id = 'AREA-SHISHA';
    const { assignment } = tv.openCollection(s, t.id, { bags: 1 }, { system: true, now: NOW });
    expect(assignment).toMatchObject({ collection_area_id: 'AREA-SHISHA', check_in_staff_id: 'CHK-001' });
  });
  it('opens only the collections the area scope already lists — nothing more', () => {
    expect(scopeFilter(CHK, 'collectionAssignments', s.collectionAssignments)).toHaveLength(s.collectionAssignments.length);
    expect(scopeFilter(CHK, 'sgsVouchers', [{ id: 'V' }])).toEqual([]);
    expect(scopeFilter(CHK, 'users', s.users)).toEqual([]);
    expect(can(CHK, 'bag:advance:Screened')).toBe(false);
    expect(can(CHK, 'staff:manage')).toBe(false);
  });
  it('an area-scoped account (a real deployment) still sees only its own area', () => {
    const { CHK1 } = areaStaff(s);
    const areas = new Set(ck.listAssignments(s, CHK1, { now: NOW }).flatMap((g) => g.items).map((i) => i.assignment.collection_area_id));
    expect([...areas]).toEqual(['AREA-AZIZIYAH']);
  });
  it('Ops → Areas counts the one account in every area', () => {
    const rows = ar.listAreas(s, OPS, { now: NOW });
    expect(rows.map((r) => r.checkinStaff)).toEqual([1, 1, 1]);
  });
});

describe('migration 006', () => {
  const old = () => {
    const st = createStore({ storage: null, baseAccounts: false }).get();
    const mk = (id, role, extra = {}) => ({ id, employee_id: id, name: id, role, pin: '1234', status: 'Active', ...extra });
    st.users = [
      mk('CHK-001', 'checkin', { area_id: 'AREA-AZIZIYAH' }), mk('CHK-002', 'checkin', { area_id: 'AREA-AL-AWALI' }), mk('CHK-003', 'checkin', { area_id: 'AREA-SHISHA' }),
      mk('WM-001', 'warehouse_manager'), mk('WM-002', 'warehouse_manager'), mk('APC-001', 'airport_coordinator'), mk('APC-002', 'airport_coordinator'),
    ];
    st.collectionAssignments = [{ id: 'ASG-1', check_in_staff_id: 'CHK-003' }, { id: 'ASG-2', check_in_staff_id: 'CHK-002' }, { id: 'ASG-3', check_in_staff_id: 'CHK-001' }];
    st.scanEvents = [{ id: 'SCN-1', user_id: 'CHK-003' }];
    return st;
  };
  it('disables the four extra accounts with a reason, widens CHK-001, and hands the waiting work to it', () => {
    const st = old();
    migration6.up(st);
    const u = (id) => st.users.find((x) => x.id === id);
    expect(u('CHK-001')).toMatchObject({ all_areas: true, area_id: null, status: 'Active' });
    for (const [id, into] of [['CHK-002', 'CHK-001'], ['CHK-003', 'CHK-001'], ['WM-002', 'WM-001'], ['APC-002', 'APC-001']]) {
      expect(u(id)).toMatchObject({ status: 'Disabled', disabled_reason: `Merged into ${into} for testing` });
    }
    expect(['WM-001', 'APC-001'].map((id) => u(id).status)).toEqual(['Active', 'Active']);
    expect(st.collectionAssignments.map((a) => a.check_in_staff_id)).toEqual(['CHK-001', 'CHK-001', 'CHK-001']);
    expect(st.scanEvents[0].user_id).toBe('CHK-003'); // history keeps its actor
  });
  it('is idempotent, and leaves an account that was already disabled alone', () => {
    const st = old();
    st.users.find((x) => x.id === 'WM-002').status = 'Disabled';
    st.users.find((x) => x.id === 'WM-002').disabled_reason = 'On leave';
    migration6.up(st);
    const once = JSON.stringify(st);
    migration6.up(st);
    expect(JSON.stringify(st)).toBe(once);
    expect(st.users.find((x) => x.id === 'WM-002').disabled_reason).toBe('On leave');
  });
  it('is a no-op on an empty store, which gets its accounts from the seed', () => {
    const st = { users: [], collectionAssignments: [] };
    expect(() => migration6.up(st)).not.toThrow();
    expect(st.users).toEqual([]);
  });
});
