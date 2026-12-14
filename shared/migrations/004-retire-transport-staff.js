/**
 * Transport Staff stopped being a login role: the Transport Manager now dispatches a trip AND
 * runs it. Mirrors how Driver was retired in 002 — the account is Disabled with a reason, never
 * deleted, so the scans, trips and audit entries that name a TS id keep their actor.
 *
 * Role ids are written as literals on purpose: `ROLE.TRANSPORT_STAFF` no longer exists, and a
 * shipped migration must keep meaning the same thing forever.
 */
const RETIRED_ROLE = 'transport_staff';
const LEGACY_ROLE = 'transport_staff_legacy';
const REASON = 'Moved to Transport Manager';

/** Idempotent: a user already moved to the legacy role is left alone. */
export default {
  v: 4,
  name: 'retire-transport-staff-role',
  up(state) {
    for (const u of state.users || []) {
      if (u.role !== RETIRED_ROLE) continue;
      u.legacy_role = u.legacy_role ?? RETIRED_ROLE;
      u.role = LEGACY_ROLE;
      u.status = 'Disabled';
      u.disabled_reason = u.disabled_reason || REASON;
    }
    // `airport_trip_staff_id` existed only to scope an airport run to the staff member driving it.
    // The Manager's scope is `all`, so the field no longer decides anything.
    for (const bag of state.bags || []) if ('airport_trip_staff_id' in bag) delete bag.airport_trip_staff_id;
  },
};
