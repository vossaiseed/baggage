/**
 * The one list of Supabase tables: which part of the shared state each holds, and the fields shown as
 * readable columns in the Supabase Table Editor. The whole record is always in the `data` column.
 * `docs/supabase-schema.sql` is generated from this (a unit test checks they agree).
 *
 * `[state key, table name, readable fields]` — a field written `column:field` renames it.
 */
/** @type {ReadonlyArray<[string, string, string[]]>} */
export const TABLES = Object.freeze([
  ['users', 'staff_users', ['employee_id', 'name', 'role', 'status']],
  ['airlines', 'airlines', ['code', 'name', 'btic_codes', 'max_bag_weight_kg']],
  ['flights', 'flights', ['code', 'airline_code', 'route', 'status', 'cut_off_at']],
  ['travelers', 'travelers', ['name', 'passport', 'nusuk_id', 'booking_ref', 'flight_id', 'data_verified']],
  ['residences', 'residences', ['building', 'flat_no', 'street', 'district', 'contact_phone']],
  ['collectionAreas', 'collection_areas', ['name', 'district']],
  ['collectionSlots', 'collection_slots', ['collection_area_id', 'slot_date:date', 'starts:start', 'ends:end', 'booked_count', 'capacity_travelers']],
  ['collectionAssignments', 'collection_assignments', ['traveler_id', 'flight_id', 'status', 'bags_declared']],
  ['bags', 'bags', ['tag_no', 'airline_tag_no', 'status', 'traveler_id', 'flight_id', 'weight_kg']],
  ['bagTags', 'bag_tags', ['lpn', 'tag_no', 'status', 'bag_id']],
  ['tagImportBatches', 'tag_import_batches', ['airline_code', 'flight_id']],
  ['scanEvents', 'scan_events', ['step', 'result', 'raw_value', 'method', 'bag_id']],
  ['drivers', 'drivers', ['name', 'phone', 'status']],
  ['trucks', 'trucks', ['plate_no', 'status', 'capacity_bags']],
  ['trips', 'trips', ['type', 'status', 'truck_id', 'driver_id', 'area_from']],
  ['sgsVouchers', 'sgs_vouchers', ['voucher_no', 'status', 'flight_id']],
  ['rerouteLogs', 'reroute_logs', ['trip_id', 'reason']],
  ['exceptions', 'exceptions', ['type', 'severity', 'status', 'bag_id', 'notes']],
  ['notifications', 'notifications', ['title', 'body', 'unread', 'at']],
  ['auditLog', 'audit_log', ['action', 'entity', 'entity_id', 'user_id', 'at']],
  ['warehouses', 'warehouses', ['name']],
  ['airports', 'airports', ['code', 'name']],
  ['integrations', 'integrations', []],
  ['handovers', 'handovers', ['flight_id', 'status']],
  ['prohibitedItems', 'prohibited_items', ['airline_tag_no', 'type', 'quantity', 'status', 'outcome', 'bag_id', 'flight_id', 'found_at']],
  ['airlineSubmissions', 'airline_submissions', ['airline_code', 'kind', 'status', 'flight_id', 'submitted_by', 'submitted_at']],
  ['airlineMessages', 'airline_messages', ['airline_code', 'flight_id', 'sender:from', 'author_name', 'message:text', 'at']],
]);

/** Parts of the state that are not lists but must still be shared: id counters, simulator state, the Admin's item list and the
 *  data version (`__v`, so that data written by older code gets the upgrade steps run on it). */
export const META_TABLE = 'app_meta';
export const META_KEYS = Object.freeze(['counters', 'simulated', 'itemTypes', '__v']);
