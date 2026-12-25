/**
 * areaService — collection areas, the residence pickup points (Operations Manager).
 *
 *   listAreas / areaDetail        who works an area, what is waiting there, how it is doing
 *   createArea / updateArea       the areas themselves
 */
import { assertCan, scopeFilter } from '../rbac.js';
import { ROLE, PRE_COLLECTION_ASSIGNMENT_STATUSES } from '../constants.js';
import { forecast, computeAlerts, countedBags } from '../time/window.js';
import { outlookContext, outlookFor, worstOutlook } from './forecastService.js';
import { audit, nowIso } from './audit.js';
import { ServiceError } from './errors.js';

const ACTIVE_TRIP_STATUSES = ['Dispatched', 'Loaded', 'En Route'];

function findArea(state, id) {
  const a = (state.collectionAreas || []).find((x) => x.id === id);
  if (!a) throw new ServiceError('NOT_FOUND', `Collection area ${id} not found.`);
  return a;
}

/** `Al-Awali` -> `AREA-AL-AWALI` (the id format the seed and the base accounts use). */
function areaId(name) {
  const slug = String(name).trim().toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `AREA-${slug}`;
}

/* ───────────────────────── read models ───────────────────────── */

/**
 * One row per collection area: its staff, its residences, the bags waiting for pickup and the
 * worst time-rule alert among the flights those bags belong to.
 * @param {object} state @param {object} user @param {{ now?: number|string|Date }} [opts]
 */
export function listAreas(state, user, { now = Date.now() } = {}) {
  assertCan(user, 'collectionArea:read');
  const ranks = new Map(forecast(state.flights, state.bags, now).map((f) => [f.id, f.priority_rank]));
  const handed = new Set((state.collectionAssignments || [])
    .filter((a) => a.status === 'Handed to Transport').flatMap((a) => a.handed_bag_ids || []));
  const handedWaiting = (state.bags || []).filter((b) => handed.has(b.id) && b.status === 'Checked-in' && !b.collection_trip_id);
  const ctx = outlookContext(state, new Date(now).getTime());
  return scopeFilter(user, 'collectionAreas', state.collectionAreas).map((area) => {
    const assignments = (state.collectionAssignments || []).filter((a) => a.collection_area_id === area.id);
    const open = assignments.filter((a) => PRE_COLLECTION_ASSIGNMENT_STATUSES.includes(a.status));
    const bags = countedBags(state.bags).filter((b) => b.collection_area_id === area.id);
    const flightIds = [...new Set(open.map((a) => a.flight_id).filter(Boolean))];
    const alerts = flightIds.flatMap((fid) => computeAlerts(now, (state.flights || []).find((f) => f.id === fid), bags));
    // The area's outlook (docs/forecast-plan.md): the worst of its open flights', judged on this area's bags, with the flight named.
    const outlooks = flightIds.map((fid) => (state.flights || []).find((f) => f.id === fid)).filter(Boolean).map((f) => {
      const mine = bags.filter((b) => b.flight_id === f.id);
      const o = outlookFor({ flight: f, alerts: computeAlerts(now, f, mine) }, mine, ctx);
      return { ...o, flightCode: f.code, reason: o.level === 'green' ? '' : `${f.code}: ${o.reason}` };
    });
    return {
      area,
      warehouse: (state.warehouses || []).find((w) => w.id === area.warehouse_id) || null,
      staff: (state.users || []).filter((u) => (u.area_id === area.id || (u.all_areas && u.role === ROLE.CHECKIN)) && u.status !== 'Disabled'),
      checkinStaff: (state.users || []).filter((u) => u.role === ROLE.CHECKIN && (u.all_areas || u.area_id === area.id) && u.status !== 'Disabled').length,
      residences: (state.residences || []).filter((r) => r.collection_area_id === area.id).length,
      assignmentsOpen: open.length,
      assignmentsTotal: assignments.length,
      // Derived, not stored: the bags handed to Transport at this area's doors and not yet on a
      // truck. One source of truth with transportService.pickupStops.
      pendingPickups: handedWaiting.filter((b) => b.collection_area_id === area.id).length,
      bags: bags.length,
      activeTrips: (state.trips || []).filter((t) => [t.area_from, t.area_to].includes(area.id) && ACTIVE_TRIP_STATUSES.includes(t.status)).length,
      priorityRank: Math.min(99, ...flightIds.map((fid) => ranks.get(fid) ?? 99)),
      alertLevel: alerts.some((a) => a.level === 'red') ? 'red' : (alerts.some((a) => a.level === 'amber') ? 'amber' : null),
      outlook: worstOutlook(outlooks),
    };
  }).sort((a, b) => a.priorityRank - b.priorityRank || String(a.area.name).localeCompare(String(b.area.name)));
}

/** One area with its residences and open assignments listed out. */
export function areaDetail(state, id, user, { now = Date.now() } = {}) {
  const row = listAreas(state, user, { now }).find((r) => r.area.id === id);
  if (!row) throw new ServiceError('NOT_FOUND', `Collection area ${id} not found.`);
  return {
    ...row,
    residenceRows: (state.residences || []).filter((r) => r.collection_area_id === id),
    assignmentRows: (state.collectionAssignments || []).filter((a) => a.collection_area_id === id)
      .map((a) => ({
        assignment: a,
        traveler: (state.travelers || []).find((t) => t.id === a.traveler_id) || null,
        flight: (state.flights || []).find((f) => f.id === a.flight_id) || null,
      })),
  };
}

/* ───────────────────────── areas ───────────────────────── */

/**
 * @param {object} state
 * @param {{ name: string, district?: string, warehouse_id?: string, lat?: number, lng?: number }} input
 * @param {object} ctx
 */
export function createArea(state, input, ctx) {
  assertCan(ctx.user, 'collectionArea:create');
  const name = String(input?.name || '').trim();
  if (name.length < 2) throw new ServiceError('INVALID', 'The area name is required.');
  const id = areaId(name);
  if ((state.collectionAreas || []).some((a) => a.id === id || String(a.name).toLowerCase() === name.toLowerCase())) {
    throw new ServiceError('DUPLICATE', `${name} already exists.`);
  }
  const warehouseId = input?.warehouse_id || (state.warehouses || [])[0]?.id || null;
  if (warehouseId && !(state.warehouses || []).some((w) => w.id === warehouseId)) throw new ServiceError('NOT_FOUND', `Warehouse ${warehouseId} not found.`);
  const area = {
    id, name, district: String(input?.district || name).trim(), warehouse_id: warehouseId,
    lat: input?.lat != null ? Number(input.lat) : null, lng: input?.lng != null ? Number(input.lng) : null,
    priority_score: 0,
  };
  state.collectionAreas.push(area);
  audit(state, ctx, { action: 'area.create', entity: 'CollectionArea', entityId: area.id, after: { name: area.name, warehouse_id: area.warehouse_id } });
  return { area };
}

/** Whole minutes, or empty for the usual time (`getConfig().truckTiming`). */
function minutesOrUsual(value, what) {
  if (value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 300) throw new ServiceError('INVALID', `${what} must be whole minutes from 0 to 300.`);
  return n;
}

/**
 * @param {object} state @param {string} id
 * @param {{ name?: string, district?: string, warehouse_id?: string, lat?: number, lng?: number, truck_drive_min?: number|string|null, truck_hop_min?: number|string|null }} patch @param {object} ctx
 */
export function updateArea(state, id, patch, ctx) {
  assertCan(ctx.user, 'collectionArea:update');
  const area = findArea(state, id);
  const before = { name: area.name, warehouse_id: area.warehouse_id, lat: area.lat, lng: area.lng, truck_drive_min: area.truck_drive_min ?? null, truck_hop_min: area.truck_hop_min ?? null };
  const drive = patch?.truck_drive_min === undefined ? undefined : minutesOrUsual(patch.truck_drive_min, 'The drive from the warehouse');
  const hop = patch?.truck_hop_min === undefined ? undefined : minutesOrUsual(patch.truck_hop_min, 'The drive between two buildings');
  if (patch?.name !== undefined) {
    const name = String(patch.name).trim();
    if (name.length < 2) throw new ServiceError('INVALID', 'The area name is required.');
    if ((state.collectionAreas || []).some((a) => a.id !== id && String(a.name).toLowerCase() === name.toLowerCase())) {
      throw new ServiceError('DUPLICATE', `${name} already exists.`);
    }
    area.name = name; // the id never changes — scan logs, bags and users point at it
  }
  if (patch?.district !== undefined) area.district = String(patch.district).trim() || area.name;
  if (patch?.warehouse_id !== undefined) {
    if (!(state.warehouses || []).some((w) => w.id === patch.warehouse_id)) throw new ServiceError('NOT_FOUND', `Warehouse ${patch.warehouse_id} not found.`);
    area.warehouse_id = patch.warehouse_id;
  }
  if (patch?.lat !== undefined) area.lat = patch.lat == null ? null : Number(patch.lat);
  if (patch?.lng !== undefined) area.lng = patch.lng == null ? null : Number(patch.lng);
  // A new number counts from now: only trips made after it can replace it with a measured one (truckTimesService).
  if (drive !== undefined && drive !== (area.truck_drive_min ?? null)) Object.assign(area, { truck_drive_min: drive, truck_drive_set_at: drive === null ? null : nowIso(ctx) });
  if (hop !== undefined && hop !== (area.truck_hop_min ?? null)) Object.assign(area, { truck_hop_min: hop, truck_hop_set_at: hop === null ? null : nowIso(ctx) });
  audit(state, ctx, { action: 'area.update', entity: 'CollectionArea', entityId: area.id, before, after: { name: area.name, warehouse_id: area.warehouse_id, lat: area.lat, lng: area.lng, truck_drive_min: area.truck_drive_min ?? null, truck_hop_min: area.truck_hop_min ?? null } });
  return area;
}
