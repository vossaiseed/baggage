import { describe, it, expect } from 'vitest';
import { validateState } from '../../shared/seed/validate.js';
import { createStaff, disableStaff, enableStaff, resetPin, moveArea, nextEmployeeId, authenticate, StaffError, ALL_AREAS } from '../../shared/services/staffService.js';
import { PermissionError } from '../../shared/rbac.js';
import { freshState, users, withConfig } from './helpers.js';

describe('staffService', () => {
  it('generates the next id per prefix and creates audit-logged staff', () => withConfig({ singleAccountPerRole: false }, () => {
    const s = freshState();
    s.collectionAreas.push({ id: 'AREA-A' });
    const u1 = createStaff(s, { role: 'checkin', name: 'Omar', area_id: 'AREA-A' }, { user: users.ops });
    const u2 = createStaff(s, { role: 'checkin', name: 'Yusuf', area_id: 'AREA-A' }, { user: users.ops });
    expect([u1.employee_id, u2.employee_id]).toEqual(['CHK-001', 'CHK-002']);
    expect(nextEmployeeId(s, 'checkin')).toBe('CHK-003');
    expect(createStaff(s, { role: 'backend', name: 'B' }, { user: users.ops }).employee_id).toBe('BE-001');
    expect(s.auditLog.filter((a) => a.action === 'staff.create')).toHaveLength(3);
  }));

  it('enforces prefix, uniqueness, area for check-in staff, and who may manage whom', () => {
    const s = freshState();
    s.collectionAreas.push({ id: 'AREA-A' });
    expect(() => createStaff(s, { role: 'checkin', name: 'X', employee_id: 'WH-001', area_id: 'AREA-A' }, { user: users.ops })).toThrowError(expect.objectContaining({ code: 'INVALID_PREFIX' }));
    expect(() => createStaff(s, { role: 'checkin', name: 'X' }, { user: users.ops })).toThrowError(expect.objectContaining({ code: 'INVALID' }));
    createStaff(s, { role: 'checkin', name: 'X', employee_id: 'CHK-010', area_id: 'AREA-A' }, { user: users.ops });
    expect(() => createStaff(s, { role: 'checkin', name: 'Y', employee_id: 'CHK-010', area_id: 'AREA-A' }, { user: users.ops })).toThrowError(expect.objectContaining({ code: 'DUPLICATE' }));
    expect(() => createStaff(s, { role: 'checkin', name: 'Z', area_id: 'AREA-A' }, { user: users.tm })).toThrow(PermissionError);
    expect(() => createStaff(s, { role: 'ops_manager', name: 'Z' }, { user: users.ops })).toThrow(PermissionError);
    expect(createStaff(s, { role: 'ops_manager', name: 'Z' }, { user: users.admin }).employee_id).toBe('OPS-001');
    // Transport Staff was retired: nobody, the Transport Manager included, can create one.
    expect(() => createStaff(s, { role: 'transport_staff', name: 'T' }, { user: users.tm })).toThrowError(/Unknown role/);
    expect(() => createStaff(s, { role: 'transport_manager', name: 'T' }, { user: users.tm })).toThrow(PermissionError);
  });

  it('disable needs a reason; enable, reset PIN, move area are audited; PIN is never logged', () => {
    const s = freshState();
    s.collectionAreas.push({ id: 'AREA-A' }, { id: 'AREA-B' });
    const u = createStaff(s, { role: 'checkin', name: 'Omar', area_id: 'AREA-A' }, { user: users.ops });
    expect(() => disableStaff(s, u.id, ' ', { user: users.ops })).toThrow(StaffError);
    disableStaff(s, u.id, 'On leave', { user: users.ops });
    expect(u).toMatchObject({ status: 'Disabled', disabled_reason: 'On leave' });
    enableStaff(s, u.id, { user: users.ops });
    expect(u.status).toBe('Active');
    resetPin(s, u.id, '4321', { user: users.ops });
    expect(u.pin).toBe('4321');
    expect(() => resetPin(s, u.id, '12', { user: users.ops })).toThrow(StaffError);
    moveArea(s, u.id, 'AREA-B', { user: users.ops });
    expect(u.area_id).toBe('AREA-B');
    expect(() => moveArea(s, u.id, 'NOPE', { user: users.ops })).toThrow(StaffError);
    expect(JSON.stringify(s.auditLog)).not.toContain('4321');
    expect(s.auditLog.map((a) => a.action)).toEqual(['staff.create', 'staff.disable', 'staff.enable', 'staff.reset_pin', 'staff.move_area']);
  });

  it('authenticate: legacy WH- id logs in as WM-, wrong PIN fails, disabled accounts are refused', () => {
    const s = freshState();
    s.users.push({ id: 'WM-001', employee_id: 'WM-001', legacy_id: 'WH-001', role: 'warehouse_manager', pin: '1234', status: 'Active' });
    s.users.push({ id: 'DRV-001', employee_id: 'DRV-001', role: 'driver_legacy', pin: '1234', status: 'Disabled', disabled_reason: 'Moved to Driver records' });
    expect(authenticate(s, 'WH-001', '1234').employee_id).toBe('WM-001');
    expect(authenticate(s, 'wm-001', '1234')).not.toBeNull();
    expect(authenticate(s, 'WM-001', '0000')).toBeNull();
    expect(() => authenticate(s, 'DRV-001', '1234')).toThrowError(/Moved to Driver records/);
  });
});

describe('base accounts', () => {
  it('provide every v7 role, are idempotent and never overwrite existing data', async () => {
    const { createStore } = await import('../../shared/store.js');
    const { ROLE_PRESETS, roleFromEmployeeId } = await import('../../shared/rbac.js');
    const mem = new Map();
    const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
    const store = createStore({ storage, baseAccounts: true });
    const s = store.get();
    const roles = new Set(s.users.map((u) => u.role));
    for (const r of Object.keys(ROLE_PRESETS).filter((x) => x !== 'traveler' && x !== 'airline')) expect(roles.has(r)).toBe(true); // airline accounts are made by Admin
    const live = s.users.filter((u) => ROLE_PRESETS[u.role]);
    expect(live.every((u) => u.pin === '1234' && roleFromEmployeeId(u.employee_id) === u.role)).toBe(true);
    // The retired Transport Staff accounts stay as Disabled rows, so TS- no longer maps to a role.
    const retired = s.users.filter((u) => !ROLE_PRESETS[u.role]);
    expect(retired.map((u) => u.id)).toEqual(['TS-001', 'TS-002']);
    expect(retired.every((u) => u.status === 'Disabled' && u.disabled_reason === 'Moved to Transport Manager')).toBe(true);
    expect(roleFromEmployeeId('TS-001')).toBe(null);
    expect(s.collectionAreas.map((a) => a.name)).toEqual(['Aziziyah', 'Al-Awali', 'Shisha']);
    s.users.find((u) => u.id === 'CHK-001').name = 'Edited';
    store.save();
    const n = s.users.length;
    const again = createStore({ storage, baseAccounts: true }).get();
    expect(again.users).toHaveLength(n);
    expect(again.users.find((u) => u.id === 'CHK-001').name).toBe('Edited');
  });

  describe('one account per role (singleAccountPerRole, on by default)', () => {
    it('refuses a second ACTIVE account in a role and names the one that exists', () => {
      const s = freshState();
      createStaff(s, { role: 'backend', name: 'Khalid' }, { user: users.ops });
      expect(() => createStaff(s, { role: 'backend', name: 'Second' }, { user: users.ops }))
        .toThrowError(expect.objectContaining({ code: 'ONE_PER_ROLE', message: expect.stringContaining('BE-001') }));
      expect(s.users).toHaveLength(1);
    });
    it('Check-in Staff may be several: Ops shares the residences out between them', () => {
      const s = freshState();
      s.collectionAreas.push({ id: 'AREA-A' });
      createStaff(s, { role: 'checkin', name: 'Omar', area_id: 'AREA-A' }, { user: users.ops });
      expect(createStaff(s, { role: 'checkin', name: 'Yusuf', area_id: 'AREA-A' }, { user: users.ops }).employee_id).toBe('CHK-002');
      expect(validateState(s).filter((x) => /active accounts/.test(x))).toEqual([]);
      withConfig({ severalAccountsFor: [] }, () => {
        expect(validateState(s).join()).toMatch(/role checkin has 2 active accounts/);
        expect(() => createStaff(s, { role: 'checkin', name: 'Bilal', area_id: 'AREA-A' }, { user: users.ops })).toThrow(/already has an active account/);
      });
    });
    it('a Disabled account does not count, but switching it back on is refused while another is active', () => {
      const s = freshState();
      const first = createStaff(s, { role: 'backend', name: 'A' }, { user: users.ops });
      disableStaff(s, first.id, 'Left', { user: users.ops });
      const second = createStaff(s, { role: 'backend', name: 'B' }, { user: users.ops });
      expect(second.employee_id).toBe('BE-002');
      expect(() => enableStaff(s, first.id, { user: users.ops })).toThrowError(expect.objectContaining({ code: 'ONE_PER_ROLE' }));
      expect(first.status).toBe('Disabled');
      disableStaff(s, second.id, 'Swap', { user: users.ops });
      expect(enableStaff(s, first.id, { user: users.ops }).status).toBe('Active');
    });
    it('is a setting: switched off, a role may have several accounts', () => withConfig({ singleAccountPerRole: false }, () => {
      const s = freshState();
      createStaff(s, { role: 'backend', name: 'A' }, { user: users.ops });
      expect(createStaff(s, { role: 'backend', name: 'B' }, { user: users.ops }).employee_id).toBe('BE-002');
    }));
  });

  describe('all areas', () => {
    it('a check-in account can be created for every area, and moved between one area and all of them', () => {
      const s = freshState();
      s.collectionAreas.push({ id: 'AREA-A' });
      const u = createStaff(s, { role: 'checkin', name: 'Omar', area_id: ALL_AREAS }, { user: users.ops });
      expect(u).toMatchObject({ all_areas: true, area_id: null });
      moveArea(s, u.id, 'AREA-A', { user: users.ops });
      expect(u).toMatchObject({ all_areas: false, area_id: 'AREA-A' });
      moveArea(s, u.id, ALL_AREAS, { user: users.ops });
      expect(u).toMatchObject({ all_areas: true, area_id: null });
      expect(() => createStaff(s, { role: 'checkin', name: 'X', area_id: 'AREA-NOPE', employee_id: 'CHK-009' }, { user: users.ops })).toThrow(StaffError);
    });
  });
});
