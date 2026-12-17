import { describe, it, expect } from 'vitest';
import { migrateStatus } from '../../shared/migrations/statusMap.js';
import { runMigrations, MIGRATIONS, LATEST_VERSION } from '../../shared/migrations/index.js';
import { createEmptyState, createStore } from '../../shared/store.js';
import { BAG_STATUSES, LEGACY_STATUSES, SIDE_STATUSES } from '../../shared/constants.js';

describe('status migration map', () => {
  it('Tagged -> Checked-in', () => expect(migrateStatus('Tagged')).toBe('Checked-in'));
  it('Tag Pre-printed -> Tag Assigned', () => expect(migrateStatus('Tag Pre-printed')).toBe('Tag Assigned'));
  it('Handed to Airline -> Handed to Airport Authority', () => expect(migrateStatus('Handed to Airline')).toBe('Handed to Airport Authority'));
  it('Stored -> Held – Cancelled Flight when flight cancelled', () => {
    expect(migrateStatus('Stored', { flightCancelled: true })).toBe(SIDE_STATUSES.HELD);
  });
  it('Stored -> Screened otherwise', () => {
    expect(migrateStatus('Stored', { flightCancelled: false })).toBe('Screened');
    expect(migrateStatus('Stored')).toBe('Screened');
  });
  it('old untagged Checked-in -> Data Verified; tagged stays Checked-in', () => {
    expect(migrateStatus('Checked-in', { hasTag: false })).toBe('Data Verified');
    expect(migrateStatus('Checked-in', { hasTag: true })).toBe('Checked-in');
  });
  it('v7 statuses are unchanged; unknown values are never dropped', () => {
    for (const s of BAG_STATUSES.filter((x) => x !== 'Checked-in')) expect(migrateStatus(s)).toBe(s);
    expect(migrateStatus('Something Odd')).toBe('Something Odd');
  });
  it('every legacy status maps to a known v7 status', () => {
    for (const s of LEGACY_STATUSES) {
      const out = migrateStatus(s, { hasTag: true });
      expect(BAG_STATUSES.includes(out) || out === SIDE_STATUSES.HELD).toBe(true);
    }
  });
});

describe('migrations', () => {
  it('run on a fresh DB: all collections + counters exist, version latest', () => {
    const s = runMigrations(createEmptyState(), {});
    expect(s.__v).toBe(LATEST_VERSION);
    for (const c of ['users', 'flights', 'bags', 'bagTags', 'scanEvents', 'trips', 'auditLog']) expect(Array.isArray(s[c])).toBe(true);
    expect(s.counters.internalTag).toBe(0);
  });

  it('are idempotent (re-running changes nothing)', () => {
    const s = runMigrations(createEmptyState(), {});
    const snap = JSON.stringify(s);
    runMigrations(s, {});
    expect(JSON.stringify(s)).toBe(snap);
  });

  it('versions are unique and strictly ascending', () => {
    const vs = MIGRATIONS.map((m) => m.v);
    expect(vs).toEqual([...vs].sort((a, b) => a - b));
    expect(new Set(vs).size).toBe(vs.length);
  });

  it('normalises legacy bag statuses in existing state (migration 003)', () => {
    const s = { __v: 2, bags: [
      { id: 'a', status: 'Tagged', tag_no: 'x' }, { id: 'b', status: 'Stored', flight_id: 'FC', tag_no: 'x' },
      { id: 'c', status: 'Stored', flight_id: 'F1' }, { id: 'd', status: 'Handed to Airline' },
    ], flights: [{ id: 'FC', status: 'Cancelled' }, { id: 'F1', status: 'Scheduled' }] };
    runMigrations(s, {});
    expect(s.bags.map((b) => b.status)).toEqual(['Checked-in', SIDE_STATUSES.HELD, 'Screened', 'Handed to Airport Authority']);
    expect(s.bags[0].legacy_status).toBe('Tagged');
  });
});

/** In-memory localStorage with the real shape of the old per-app stores. */
function memStorage(data = {}) {
  const m = new Map(Object.entries(data).map(([k, v]) => [k, JSON.stringify(v)]));
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), dump: () => Object.fromEntries(m) };
}

describe('legacy import (existing data)', () => {
  const before = {
    'rabel_ui_checkin-staff': {
      __v: 1,
      centres: [{ id: 'AZIZIYAH', name: 'Aziziyah' }, { id: 'MADINAH', name: 'Madinah' }],
      staff: [{ id: 'CHK-001', employeeId: 'CHK-001', name: 'Omar', pin: '1234', homeCentre: 'AZIZIYAH', role: 'staff' },
        { id: 'CHK-003', employeeId: 'CHK-003', name: 'Bilal', pin: '1234', homeCentre: 'MADINAH', role: 'staff' }],
      flights: [{ code: 'SV 1821' }],
      appointments: [{ id: 'APT-1' }], checkinSessions: [{ id: 'S1' }], carts: [{ id: 'CART-1' }],
      nusukRecords: [{ nusukId: 'NSK1', name: 'Idris', passportNo: 'P1', flightCode: 'SV 1821' }],
      bags: [{ id: 'BAG-1', appointmentId: 'APT-1', centreId: 'AZIZIYAH', flightCode: 'SV 1821', tagNumber: 'RBTAG-1', weightKg: 18, status: 'Tagged' }],
      exceptions: [{ id: 'EXC-1', type: 'Missing Bag' }],
    },
    'rabel_ui_warehouse-staff': {
      __v: 1, warehouse: { name: 'Check In Central Warehouse — Makkah' },
      staff: [{ id: 'WH-001', employeeId: 'WH-001', name: 'Faisal', pin: '1234' }],
      drivers: [{ id: 'DRV-001', name: 'Tariq' }],
      bags: [{ id: 'WB-1', tagNumber: 'RBTAG-9', flightCode: 'GA 981', status: 'Stored', weightKg: 21 }],
      outboundTrucks: [{ id: 'TRK-41', code: 'TRK-41', status: 'Available' }],
    },
    'rabel_ui_driver': { __v: 1, staff: [{ id: 'DRV-001', employeeId: 'DRV-001', name: 'Tariq', pin: '1234' }], trips: [{ id: 'T1' }] },
    'rabel_ui_system-admin': { __v: 1, users: [
      { employeeId: 'DRV-004', name: 'Sal', roleId: 'driver', pin: '1111', status: 'Active' },
      { employeeId: 'WH-002', name: 'Imran', roleId: 'warehouse', pin: '2222', status: 'Active' },
      { employeeId: 'DLV-001', name: 'Sameer', roleId: 'delivery', pin: '3333', status: 'Active' },
    ] },
  };

  it('imports without touching or deleting old keys', () => {
    const storage = memStorage(before);
    const snap = JSON.stringify(storage.dump());
    const state = createStore({ storage }).get();
    expect(JSON.stringify({ ...storage.dump(), rabel_v7: undefined })).toBe(JSON.stringify({ ...JSON.parse(snap) , rabel_v7: undefined }));
    expect(state.legacy.centres).toHaveLength(2);
    expect(state.legacy.appointments).toHaveLength(1);
    expect(state.legacy.carts).toHaveLength(1);
  });

  it('maps centres to areas, check-in staff to areas, bag statuses to v7, and tags to RBL-D-', () => {
    const state = createStore({ storage: memStorage(before) }).get();
    expect(state.collectionAreas.map((a) => a.id)).toEqual(['AREA-AZIZIYAH']);
    // migration 006 then merges the area accounts into one that works every area
    expect(state.users.find((u) => u.id === 'CHK-001')).toMatchObject({ all_areas: true, area_id: null, status: 'Active' });
    expect(state.users.find((u) => u.id === 'CHK-003')).toMatchObject({ status: 'Disabled', disabled_reason: 'Merged into CHK-001 for testing' });
    const b = state.bags.find((x) => x.id === 'BAG-1');
    expect(b.status).toBe('Checked-in');
    expect(b.tag_no).toBe('RBL-D-000001');
    expect(b.legacy_tag_no).toBe('RBTAG-1');
    expect(state.bags.find((x) => x.id === 'WB-1').status).toBe('Screened');
    expect(state.exceptions.some((e) => e.id === 'EXC-1')).toBe(true);
  });

  it('Warehouse Staff become Warehouse Managers with WM- ids (legacy id kept)', () => {
    const state = createStore({ storage: memStorage(before) }).get();
    const wm = state.users.find((u) => u.employee_id === 'WM-001');
    expect(wm.role).toBe('warehouse_manager');
    expect(wm.legacy_id).toBe('WH-001');
    expect(state.users.find((u) => u.employee_id === 'WM-002').role).toBe('warehouse_manager');
  });

  it('Driver users are Disabled ("Moved to Driver records") with a matching Driver record', () => {
    const state = createStore({ storage: memStorage(before) }).get();
    for (const id of ['DRV-001', 'DRV-004']) {
      const u = state.users.find((x) => x.employee_id === id);
      expect(u.status).toBe('Disabled');
      expect(u.disabled_reason).toBe('Moved to Driver records');
      expect(state.drivers.some((d) => d.id === id)).toBe(true);
    }
    expect(state.legacy.adminUsers.map((u) => u.employeeId)).toEqual(['DLV-001']);
  });

  it('Transport Staff users are Disabled ("Moved to Transport Manager") and keep their identity', () => {
    const state = {
      __v: 0,
      users: [
        { id: 'TS-001', employee_id: 'TS-001', name: 'Hamza', role: 'transport_staff', area_id: 'AREA-AZIZIYAH', pin: '1234' },
        { id: 'CHK-001', employee_id: 'CHK-001', name: 'Omar', role: 'checkin', area_id: 'AREA-AZIZIYAH', pin: '1234' },
      ],
      bags: [{ id: 'B1', status: 'Declared', airport_trip_staff_id: 'TS-001' }],
    };
    runMigrations(state, {});

    const ts = state.users.find((u) => u.id === 'TS-001');
    expect(ts.role).toBe('transport_staff_legacy');
    expect(ts.legacy_role).toBe('transport_staff');
    expect(ts.status).toBe('Disabled');
    expect(ts.disabled_reason).toBe('Moved to Transport Manager');
    expect(ts.name).toBe('Hamza'); // the row survives so old trips and scans keep their actor
    expect(state.users.find((u) => u.id === 'CHK-001').status).toBeUndefined();
    // the field that only ever scoped an airport run to one staff member is gone
    expect('airport_trip_staff_id' in state.bags.find((b) => b.id === 'B1')).toBe(false);

    MIGRATIONS.find((m) => m.v === 4).up(state); // idempotent: a second pass changes nothing
    expect(state.users.find((u) => u.id === 'TS-001').legacy_role).toBe('transport_staff');
    expect(state.users.find((u) => u.id === 'CHK-001').role).toBe('checkin');
  });

  it('005 rebuilds a pre-stops collection trip into buildings and drops the stale counter', () => {
    const state = {
      __v: 0,
      collectionAreas: [{ id: 'AREA-AZIZIYAH', name: 'Aziziyah', pending_pickups: 7 }],
      residences: [{ id: 'RES-1', building: 'Al-Safwa Hotel' }, { id: 'RES-2', building: 'Aziziyah Towers' }],
      collectionAssignments: [
        { id: 'ASG-1', residence_id: 'RES-1', collection_area_id: 'AREA-AZIZIYAH', status: 'Handed to Transport', handed_bag_ids: ['B1', 'B2'] },
        { id: 'ASG-2', residence_id: 'RES-2', collection_area_id: 'AREA-AZIZIYAH', status: 'Handed to Transport', handed_bag_ids: ['B3'] },
      ],
      bags: [
        { id: 'B1', status: 'Loaded to Collection Truck', collection_trip_id: 'TRIP-1' },
        { id: 'B2', status: 'Loaded to Collection Truck', collection_trip_id: 'TRIP-1' },
        { id: 'B3', status: 'Checked-in' },
      ],
      trips: [{ id: 'TRIP-1', type: 'Collection', status: 'Loaded', area_from: 'AREA-AZIZIYAH', bag_ids: ['B1', 'B2'] }],
    };
    runMigrations(state, {});

    const trip = state.trips[0];
    // Only the building whose bags are actually on board becomes a stop.
    expect(trip.residence_ids).toEqual(['RES-1']);
    expect(trip.stops).toEqual([expect.objectContaining({ residence_id: 'RES-1', status: 'Collected', loaded_count: 2 })]);
    // The stored counter is gone — it is derived from the hand-off log now.
    expect('pending_pickups' in state.collectionAreas[0]).toBe(false);

    const before = JSON.stringify(state.trips);
    MIGRATIONS.find((m) => m.v === 5).up(state); // idempotent
    expect(JSON.stringify(state.trips)).toBe(before);
  });

  it('005 gives an active, not-yet-loaded trip every door its area handed over', () => {
    const state = {
      __v: 0,
      collectionAreas: [{ id: 'AREA-A', pending_pickups: 2 }],
      residences: [{ id: 'RES-1', building: 'One' }, { id: 'RES-2', building: 'Two' }],
      collectionAssignments: [
        { id: 'ASG-1', residence_id: 'RES-1', collection_area_id: 'AREA-A', status: 'Handed to Transport', handed_bag_ids: ['B1'] },
        { id: 'ASG-2', residence_id: 'RES-2', collection_area_id: 'AREA-A', status: 'Assigned', handed_bag_ids: [] },
      ],
      bags: [{ id: 'B1', status: 'Checked-in' }],
      trips: [{ id: 'TRIP-1', type: 'Collection', status: 'Dispatched', area_from: 'AREA-A', bag_ids: [] }],
    };
    runMigrations(state, {});
    // RES-2 has not handed anything over, so it is not a stop on a truck already rolling.
    expect(state.trips[0].residence_ids).toEqual(['RES-1']);
    expect(state.trips[0].stops[0]).toMatchObject({ residence_id: 'RES-1', status: 'Pending' });
  });

  it('is persisted once and reload does not re-import or duplicate', () => {
    const storage = memStorage(before);
    const a = createStore({ storage }).get();
    const n = a.bags.length;
    const b = createStore({ storage }).get();
    expect(b.bags).toHaveLength(n);
    expect(b.counters.internalTag).toBe(a.counters.internalTag);
  });
});
