import { expectedDocs } from '../../shared/services/airlineDocsService.js';
import { importFlightSchedule } from '../../shared/services/flightService.js';
import { makeBag, makeUser } from '../../shared/models.js';
import { createEmptyState } from '../../shared/store.js';
import { runMigrations } from '../../shared/migrations/index.js';
import { ROLE } from '../../shared/constants.js';

export function freshState() { return runMigrations(createEmptyState(), {}); }

export const users = {
  backend: makeUser({ id: 'BE-001', employee_id: 'BE-001', name: 'Backend', role: ROLE.BACKEND }),
  checkin: makeUser({ id: 'CHK-001', employee_id: 'CHK-001', name: 'Omar', role: ROLE.CHECKIN, area_id: 'AREA-A' }),
  checkinB: makeUser({ id: 'CHK-002', employee_id: 'CHK-002', name: 'Yusuf', role: ROLE.CHECKIN, area_id: 'AREA-B' }),
  wm: makeUser({ id: 'WM-001', employee_id: 'WM-001', name: 'W', role: ROLE.WAREHOUSE_MANAGER, warehouse_id: 'WH-1' }),
  apc: makeUser({ id: 'APC-001', employee_id: 'APC-001', name: 'A', role: ROLE.AIRPORT_COORDINATOR, airport_id: 'JED' }),
  ops: makeUser({ id: 'OPS-001', employee_id: 'OPS-001', name: 'Layla', role: ROLE.OPS_MANAGER }),
  admin: makeUser({ id: 'ADM-001', employee_id: 'ADM-001', name: 'Zaid', role: ROLE.SYSTEM_ADMIN }),
  tm: makeUser({ id: 'TM-001', employee_id: 'TM-001', name: 'TM', role: ROLE.TRANSPORT_MANAGER }),
  monitor: makeUser({ id: 'MON-001', employee_id: 'MON-001', name: 'M', role: ROLE.WINDOW_MONITOR }),
  traveler: makeUser({ id: 'TRV-1', employee_id: 'TRV-1', name: 'T', role: ROLE.TRAVELER, traveler_id: 'TRV-1', flight_id: 'F1' }),
};

export function stateWithBag(over = {}) {
  const s = freshState();
  s.flights.push({ id: 'F1', status: 'Scheduled' }, { id: 'F2', status: 'Scheduled' }, { id: 'FC', status: 'Cancelled' });
  s.bags.push(makeBag({
    id: 'B1', traveler_id: 'TRV-1', flight_id: 'F1', collection_area_id: 'AREA-A', warehouse_id: 'WH-1', airport_id: 'JED',
    airline_tag_no: '0650000001', weight_kg: 20, meets_airline_criteria: true, tag_verified: true, ...over,
  }));
  return s;
}

/** Run `fn` with `window.CHECKIN_CONFIG` set (the services read it through getConfig). */
export function withConfig(over, fn) {
  const prev = globalThis.window;
  globalThis.window = { CHECKIN_CONFIG: over };
  try { return fn(); } finally { if (prev === undefined) delete globalThis.window; else globalThis.window = prev; }
}

/**
 * The demo ships ONE check-in account that works every area. The area scoping is still in the code (a real
 * deployment can have one per area), so the tests that check it make those accounts here: CHK-001 is narrowed to
 * Aziziyah and CHK-002 / CHK-003 are added for Al-Awali and Shisha.
 */
export function areaStaff(state) {
  const one = state.users.find((u) => u.id === 'CHK-001');
  one.all_areas = false;
  one.area_id = 'AREA-AZIZIYAH';
  const add = (id, name, area) => {
    let u = state.users.find((x) => x.id === id);
    if (!u) { u = makeUser({ id, employee_id: id, name, role: ROLE.CHECKIN, area_id: area }); state.users.push(u); }
    return u;
  };
  return { CHK1: one, CHK2: add('CHK-002', 'Yusuf', 'AREA-AL-AWALI'), CHK3: add('CHK-003', 'Bilal', 'AREA-SHISHA') };
}

/**
 * Ops uploads the airline's flight schedule (flights come only from it): `[{ code, date?, departure?, cutOff?, airport? }]`.
 * The date defaults to tomorrow (Riyadh) of `now`, the departure to 12:00 and the cut-off to 06:00 of that day.
 */
export function schedule(state, flights, now = Date.now()) {
  const ops = state.users.find((u) => u.id === 'OPS-001');
  const tomorrow = new Date(now + 27 * 3600e3).toISOString().slice(0, 10);
  const csv = ['flight,flight_date,departure_time,baggage_cutoff_time,airport',
    ...flights.map((f) => [f.code, f.date || tomorrow, f.departure || '12:00', f.cutOff || '06:00', f.airport || 'JED'].join(','))].join('\n');
  return importFlightSchedule(state, csv, { user: ops, now });
}

/**
 * The sample flights carry no airline documents, so from cut-off − 24 h they read **At risk** ("airline documents
 * missing", forecastService). Tests about the other outlook rules call this after seeding: every live flight's
 * boarding passes and tags count as received in full.
 */
export function docsReceived(state, now = Date.now()) {
  for (const f of state.flights.filter((x) => !x.legacy && !['Cancelled', 'Completed'].includes(x.status))) {
    const e = expectedDocs(state, f.id);
    f.airline_docs = { first_received_at: new Date(now).toISOString(), received_at: new Date(now).toISOString(), received_by: 'TEST', boarding_passes: e.boardingPasses, tags: e.tags, due_at: null, late: false, note: null };
    f.airline_pack_received = { at: new Date(now).toISOString(), by: 'TEST', by_name: null, due_at: null, late: false };
  }
  return state;
}
