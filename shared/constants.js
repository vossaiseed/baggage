/**
 * Departure v7 — shared constants. Single source of truth for statuses,
 * roles, exception types and rule numbers. Never hard-code these elsewhere.
 */

/** The 12 forward-only departure bag statuses, in order. */
export const BAG_STATUSES = Object.freeze([
  'Declared',
  'Data Verified',
  'Tag Assigned',
  'Checked-in',
  'Loaded to Collection Truck',
  'Received at Warehouse',
  'Screened',
  'Loaded to Airport Truck',
  'In Transit to Airport',
  'Received at Airport',
  'Handed to Airport Authority',
  'Loaded on Aircraft',
]);

/**
 * What the Traveler sees instead of the 12 statuses: three stages, each a run of
 * consecutive statuses (`from`..`to`, inclusive). Display only — the bag still
 * moves through all 12 and every service keeps using BAG_STATUSES.
 */
export const TRAVELER_STAGES = Object.freeze([
  Object.freeze({ key: 'preparing', label: 'Preparing', from: 'Declared', to: 'Tag Assigned' }),
  Object.freeze({ key: 'on-the-way', label: 'On the way', from: 'Checked-in', to: 'In Transit to Airport' }),
  Object.freeze({ key: 'at-airport', label: 'At the airport', from: 'Received at Airport', to: 'Loaded on Aircraft' }),
]);

/** Side statuses — reachable ONLY through the named helpers in bagService. */
export const SIDE_STATUSES = Object.freeze({
  HELD: 'Held – Cancelled Flight',
  REBOOKED: 'Rebooked',
  RETURNED: 'Returned to Traveler',
  /** may not travel: found at screening (securityCheckService.refuseBag) */
  REFUSED: 'Refused at Screening',
});
export const SIDE_STATUS_LIST = Object.freeze(Object.values(SIDE_STATUSES));

/**
 * Statuses that count as "accounted for" when a flight closes. `Rebooked` is NOT one: the bag now belongs to the new
 * flight, still has no tag for it and stands on its rack, so that flight must wait for it.
 */
export const ACCOUNTED_STATUSES = Object.freeze([
  'Loaded on Aircraft', SIDE_STATUSES.HELD, SIDE_STATUSES.RETURNED, SIDE_STATUSES.REFUSED,
]);

/** The bag stays behind for good: the traveler's other bags go on without it. */
export const LEFT_BEHIND_STATUSES = Object.freeze([SIDE_STATUSES.RETURNED, SIDE_STATUSES.REFUSED]);

/** Only this status may be "advanced" to itself (trip start is idempotent). */
export const IDEMPOTENT_STATUSES = Object.freeze(['In Transit to Airport']);

/** Role ids for the departure workflow. */
export const ROLE = Object.freeze({
  TRAVELER: 'traveler',
  BACKEND: 'backend',
  CHECKIN: 'checkin',
  TRANSPORT_MANAGER: 'transport_manager',
  WAREHOUSE_MANAGER: 'warehouse_manager',
  AIRPORT_COORDINATOR: 'airport_coordinator',
  WINDOW_MONITOR: 'window_monitor',
  OPS_MANAGER: 'ops_manager',
  SYSTEM_ADMIN: 'system_admin',
  AIRLINE: 'airline',
});

export const FLIGHT_STATUSES = Object.freeze(['Scheduled', 'New', 'Cancelled', 'Rebooked', 'Completed']);

/**
 * The four groups of the Ops Flights page, in the order they are shown (docs/ops-flight-groups-plan.md).
 * Derived on every call by `flightService.flightGroup`, never stored.
 */
export const FLIGHT_GROUPS = Object.freeze(['delayed', 'on_time', 'completed', 'cancelled']);
export const FLIGHT_GROUP_LABELS = Object.freeze({ delayed: 'Delayed', on_time: 'On time', completed: 'Completed', cancelled: 'Cancelled' });

export const ASSIGNMENT_STATUSES = Object.freeze([
  'Assigned', 'En Route', 'Arrived', 'Collected', 'Handed to Transport', 'Traveler Absent', 'Rescheduled', 'Cancelled',
]);
/** A collection that has not happened yet — these are the ones a flight cancellation calls off. */
export const PRE_COLLECTION_ASSIGNMENT_STATUSES = Object.freeze(['Assigned', 'En Route', 'Arrived', 'Rescheduled']);

export const BAG_TAG_STATUSES = Object.freeze(['Imported', 'Assigned', 'Released', 'Attached', 'Scanned', 'Unused', 'Void']);
export const DRIVER_STATUSES = Object.freeze(['Available', 'Busy', 'Off duty']);
export const TRUCK_STATUSES = Object.freeze(['Available', 'Busy', 'Rerouting', 'Off duty']);
export const TRIP_TYPES = Object.freeze(['Collection', 'Airport', 'Return']);
/** Collection-trip lifecycle (Phase 4). Airport/Return trips are introduced in Phase 6. */
export const TRIP_STATUSES = Object.freeze(['Dispatched', 'Loaded', 'En Route', 'Arrived', 'Cancelled']);
export const SCAN_METHODS = Object.freeze(['HANDHELD', 'CAMERA', 'MANUAL']);
export const SCAN_RESULTS = Object.freeze(['OK', 'DUPLICATE', 'UNKNOWN', 'WRONG_FLIGHT', 'WRONG_STEP', 'INVALID_FORMAT']);

/** Exception types added in v7 (existing types are kept as-is by each app). `SGS Voucher Mismatch` is only on old records. */
export const EXCEPTION_TYPES_V7 = Object.freeze([
  'Traveler Absent', 'Data Mismatch', 'Over Airline Limit', 'Count Mismatch', 'Pickup Skipped',
  'Invalid Tag Format', 'Duplicate Tag', 'Tag Not Released', 'Wrong Flight Tag', 'Damaged Tag',
  'Seal Broken', 'SGS Voucher Mismatch', 'Manifest Gap', 'Prohibited Item',
]);

/**
 * What screening may find in a bag. `dangerous` tells Ops at once, and only the authorities may take it.
 * A starting list: the Admin adds to it and hides from it (services/itemTypeService.js), so read it through `itemTypes(state)`.
 * The owner still has to check it against each airline's and the airport's rules.
 */
export const PROHIBITED_ITEM_TYPES = Object.freeze([
  { name: 'Power bank or loose battery' }, { name: 'Lighter or matches' }, { name: 'Aerosol or gas can' }, { name: 'Sharp object' },
  { name: 'Liquid (for example Zamzam water)' }, { name: 'Other' },
  { name: 'Fuel or flammable liquid', dangerous: true }, { name: 'Weapon', dangerous: true },
  { name: 'Explosive or firework', dangerous: true }, { name: 'Suspected drugs', dangerous: true },
]);
/** Where a removed item went. The order matters: securityCheckService asks each for its own proof. */
export const ITEM_OUTCOMES = Object.freeze(['Kept in store', 'Given to the traveler', 'Destroyed', 'Handed to the authorities']);
export const ITEM_STATUSES = Object.freeze(['Found', 'Removed', 'Recorded by mistake']);

/** Exception lifecycle. Ops is the only role that moves an exception past "Open". */
export const EXCEPTION_STATUSES = Object.freeze(['Open', 'Assigned', 'Escalated', 'Resolved', 'Closed']);
/** Still needs work — `raiseException` dedupes against these, and they are what the Ops queue shows. */
export const OPEN_EXCEPTION_STATUSES = Object.freeze(['Open', 'Assigned', 'Escalated']);
export const EXCEPTION_SEVERITIES = Object.freeze(['Low', 'Medium', 'High', 'Critical']);

/** Time rules (hours / minutes). The 12 h window ends at the baggage cut-off. */
export const WINDOW = Object.freeze({
  totalHours: 12,
  collectionHours: 8,
  warehouseHours: 2,
  driveHours: 2,
  redBeforeCutoffMin: 30,
  forecastHours: 24,
  forecastRefreshMin: 5,
  warehouseAmberMin: 90,
  warehouseRedMin: 120,
  /** a bag set aside at screening: Ops is told when the last truck leaves in this many minutes */
  setAsideWarnMin: 30,
});

/** Airline defaults. */
export const AIRLINE_DEFAULTS = Object.freeze({ bags_allowed: 2, extra_bags_max: 0, max_bag_weight_kg: 23 });

/** Internal tag format: RBL-D-000123 */
export const INTERNAL_TAG_PREFIX = 'RBL-D-';
export const LPN_REGEX = /^\d{10}$/;

/** Old statuses that existed before v7 (used by the status migration). */
export const LEGACY_STATUSES = Object.freeze([
  'Declared', 'Checked-in', 'Tagged', 'Tag Pre-printed', 'Loaded to Collection Truck', 'Received at Warehouse',
  'Screened', 'Stored', 'Loaded to Airport Truck', 'In Transit to Airport', 'Received at Airport',
  'Handed to Airline', 'Loaded on Aircraft',
]);
