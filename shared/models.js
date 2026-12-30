/**
 * Departure v7 data model: collection list + small factories.
 * Entities are plain objects in arrays on the shared store state.
 */
import { AIRLINE_DEFAULTS, WINDOW } from './constants.js';
import { riyadhDate } from './flight.js';

/** Every collection the v7 store owns (arrays unless noted). */
export const COLLECTIONS = Object.freeze([
  'users', 'airlines', 'flights', 'travelers', 'residences', 'collectionAreas', 'collectionSlots',
  'collectionAssignments', 'bags', 'bagTags', 'tagImportBatches', 'scanEvents', 'drivers', 'trucks', 'trips',
  'sgsVouchers', 'rerouteLogs', 'exceptions', 'notifications', 'auditLog', 'warehouses', 'airports', 'integrations',
  'handovers', 'prohibitedItems', 'airlineSubmissions', 'airlineMessages',
]);

/** @param {{code?:string,name?:string,bags_allowed?:number,extra_bags_max?:number,max_bag_weight_kg?:number,btic_codes?:string[],data_feed_status?:string}} [p] */
export function makeAirline(p = {}) {
  return {
    code: p.code, name: p.name || p.code,
    bags_allowed: p.bags_allowed ?? AIRLINE_DEFAULTS.bags_allowed,
    extra_bags_max: p.extra_bags_max ?? AIRLINE_DEFAULTS.extra_bags_max,
    max_bag_weight_kg: p.max_bag_weight_kg ?? AIRLINE_DEFAULTS.max_bag_weight_kg,
    btic_codes: p.btic_codes || [],
    data_feed_status: p.data_feed_status || 'Not connected',
  };
}

/**
 * @param {object} p
 * @returns {object} Flight with window_start_at derived from cut_off_at (cut-off − 12 h)
 */
export function makeFlight(p = {}) {
  const cut = p.cut_off_at ? new Date(p.cut_off_at) : null;
  return {
    id: p.id, code: p.code || null, airline_code: p.airline_code || null, route: p.route || null,
    flight_date: p.flight_date || (cut ? riyadhDate(cut) : null), // code + flight_date = one departure (shared/flight.js)
    flight_date_provisional: !!p.flight_date_provisional, // guessed by an import whose file had no date
    former_dates: p.former_dates || [], // dates Ops moved it away from: files still naming one mean this departure
    status: p.status || 'Scheduled',
    cut_off_at: cut ? cut.toISOString() : null,
    window_start_at: cut ? new Date(cut.getTime() - WINDOW.totalHours * 3600e3).toISOString() : null,
    priority_rank: p.priority_rank ?? null,
    cancelled_at: p.cancelled_at ?? null, cancel_reason: p.cancel_reason ?? null,
    rebooked_to_flight_id: p.rebooked_to_flight_id ?? null,
    no_airline_tag: !!p.no_airline_tag,
    cut_off_provisional: !!p.cut_off_provisional, // a guess made by an import; Ops saving a cut-off clears it
    departure_at: p.departure_at ?? null, airport_id: p.airport_id ?? null, // from the airline's flight schedule (Ops)
    from_schedule: !!p.from_schedule,
  };
}

/** @param {object} p */
export function makeBag(p = {}) {
  return {
    id: p.id, traveler_id: p.traveler_id ?? null, flight_id: p.flight_id ?? null,
    collection_area_id: p.collection_area_id ?? null, warehouse_id: p.warehouse_id ?? null, airport_id: p.airport_id ?? null,
    status: p.status || 'Declared',
    tag_no: p.tag_no ?? null, airline_tag_no: p.airline_tag_no != null ? String(p.airline_tag_no) : null,
    weight_kg: p.weight_kg ?? null, meets_airline_criteria: p.meets_airline_criteria ?? null, tag_verified: !!p.tag_verified,
    holding_area: p.holding_area ?? null, holding_rack: p.holding_rack ?? null,
    extra: !!p.extra, status_history: p.status_history || [],
    created_at: p.created_at || new Date().toISOString(), updated_at: p.updated_at || null,
  };
}

/** @param {{id?:string,name?:string,phone?:string,license_no?:string,status?:string,truck_id?:string|null,area_id?:string|null,created_at?:string}} [p] */
export function makeDriver(p = {}) {
  return {
    id: p.id, name: p.name, phone: p.phone ?? null, license_no: p.license_no ?? null,
    status: p.status || 'Available', truck_id: p.truck_id ?? null, area_id: p.area_id ?? null,
    created_at: p.created_at || new Date().toISOString(),
  };
}

/** @param {{id?:string,plate_no?:string,capacity_bags?:number,status?:string,driver_id?:string|null,created_at?:string}} [p] */
export function makeTruck(p = {}) {
  return {
    id: p.id, plate_no: p.plate_no || p.id, capacity_bags: p.capacity_bags ?? 80,
    status: p.status || 'Available', driver_id: p.driver_id ?? null,
    created_at: p.created_at || new Date().toISOString(),
  };
}

/**
 * A truck run, dispatched and driven by the Transport Manager. Collection: area_from ->
 * warehouse_id. Airport: warehouse_id -> airport_id, sealed at the warehouse (`seal_no`),
 * seal-checked and offloaded at the airport (`seal_check`, `offload`).
 * `staff_id` is legacy: airport runs named one Transport Staff member before the role was retired.
 * A Collection trip visits one or more `residence_ids` — the buildings it collects from, in
 * visiting order — all inside the single `area_from`. `stops` is the per-stop log: which were
 * loaded, which were skipped and what was counted at each door.
 * @param {{id?:string,type?:string,status?:string,area_from?:string|null,area_to?:string|null,residence_ids?:string[],stops?:object[],warehouse_id?:string|null,airport_id?:string|null,driver_id?:string|null,truck_id?:string|null,staff_id?:string|null,bag_ids?:string[],expected_count?:number|null,dispatched_at?:string,loaded_at?:string|null,departed_at?:string|null,arrived_at?:string|null,seal_no?:string|null,note?:string|null}} [p]
 */
export function makeTrip(p = {}) {
  return {
    id: p.id, type: p.type, status: p.status || 'Dispatched',
    area_from: p.area_from ?? null, area_to: p.area_to ?? null,
    residence_ids: p.residence_ids || [],
    stops: p.stops || /** @type {{residence_id:string,residence_ids?:string[],status:string,arrived_at:string|null,arrived_marked?:boolean,presented:number|null,loaded_count:number,note:string|null}[]} */ ([]),
    warehouse_id: p.warehouse_id ?? null, airport_id: p.airport_id ?? null,
    driver_id: p.driver_id ?? null, truck_id: p.truck_id ?? null, staff_id: p.staff_id ?? null,
    bag_ids: p.bag_ids || [], expected_count: p.expected_count ?? null,
    dispatched_at: p.dispatched_at || new Date().toISOString(),
    loaded_at: p.loaded_at ?? null, departed_at: p.departed_at ?? null, arrived_at: p.arrived_at ?? null,
    transport_voucher: null, cancelled_vouchers: [],
    seal_no: p.seal_no ?? null, seal_check: null, offload: null,
    note: p.note ?? null,
  };
}

/**
 * The physical hand-off of a flight's bags to the Airport Authority (SGS) at the airport.
 * `tags` is the airline-tag manifest, reconciled as a list; a dispute is cleared with a note, never a scan.
 *
 * `bag_ids`/`tags` are the manifest AS OPENED and never change — the sheet the officer reads.
 * What actually crossed is `handed_bag_ids`/`handed_tags`; a bag on the manifest that did not
 * cross is in `disputed` (the Authority would not take it) or `withdrawn` (it left the line
 * before signing — held for a cancelled flight, returned to its traveler).
 * @param {{id?:string,flight_id?:string,airport_id?:string|null,bag_ids?:string[],tags?:string[],status?:string,created_at?:string,by?:string|null}} [p]
 */
export function makeHandover(p = {}) {
  return {
    id: p.id, flight_id: p.flight_id ?? null, airport_id: p.airport_id ?? null,
    bag_ids: p.bag_ids || [], tags: p.tags || [], status: p.status || 'Open',
    disputed: /** @type {{bag_id:string, reason:string, resolved_at:string|null, resolution?:string, resolved_by?:string|null}[]} */ ([]),
    handed_bag_ids: /** @type {string[]} */ ([]), handed_tags: /** @type {string[]} */ ([]),
    withdrawn: /** @type {{bag_id:string, tag:string, status:string, at:string}[]} */ ([]),
    officer: null, signature: null, handed_at: null, voucher_id: null,
    created_at: p.created_at || new Date().toISOString(), by: p.by ?? null,
  };
}

/**
 * The voucher SGS issues for a handover. Accepting it is the bags' "SGS Voucher Accepted" step.
 * @param {{id?:string,voucher_no?:string,handover_id?:string,flight_id?:string,airport_id?:string|null,bag_ids?:string[],counted_tags?:string[],status?:string,issued_at?:string}} [p]
 */
export function makeSgsVoucher(p = {}) {
  return {
    id: p.id, voucher_no: p.voucher_no, handover_id: p.handover_id ?? null,
    flight_id: p.flight_id ?? null, airport_id: p.airport_id ?? null,
    bag_ids: p.bag_ids || [], counted_tags: p.counted_tags || [],
    status: p.status || 'Pending', issued_at: p.issued_at || new Date().toISOString(),
    accepted_at: null, missing_tags: /** @type {string[]} */ ([]),
  };
}

/**
 * @param {object} p
 * @returns {object} User
 */
export function makeUser(p = {}) {
  return {
    id: p.id, employee_id: p.employee_id, legacy_id: p.legacy_id ?? null, name: p.name, role: p.role,
    pin: p.pin ?? '1234', phone: p.phone ?? null,
    area_id: p.area_id ?? null, all_areas: !!p.all_areas, warehouse_id: p.warehouse_id ?? null, airport_id: p.airport_id ?? null,
    traveler_id: p.traveler_id ?? null, flight_id: p.flight_id ?? null, airline_code: p.airline_code ?? null,
    status: p.status || 'Active', disabled_reason: p.disabled_reason ?? null,
    created_at: p.created_at || new Date().toISOString(),
  };
}
