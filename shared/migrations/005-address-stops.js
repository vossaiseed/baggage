/**
 * A Collection trip now visits BUILDINGS, not a district: `residence_ids` lists the stops and
 * `stops` logs what happened at each door. Existing trips were dispatched per collection area, so
 * their stops are reconstructed from the assignments that area handed over.
 *
 * `area.pending_pickups` was a stored counter mutated in three places. It is derived now
 * (`transportService.pickupStops`, `areaService.listAreas`), so the field is dropped rather than
 * left to rot out of step with the truth.
 */
const ACTIVE = ['Dispatched', 'Loaded', 'En Route'];

/** Idempotent: a trip that already has stops is left exactly as it is. */
export default {
  v: 5,
  name: 'address-stops',
  up(state) {
    for (const trip of state.trips || []) {
      if (trip.type !== 'Collection') continue;
      if (!Array.isArray(trip.residence_ids)) trip.residence_ids = [];
      if (!Array.isArray(trip.stops)) trip.stops = [];
      if (trip.stops.length) continue;

      // Which buildings did this area's trip actually serve? The bags it carries name them;
      // an active trip that has not loaded yet falls back to every door the area handed over.
      const onBoard = new Set(trip.bag_ids || []);
      const assignments = (state.collectionAssignments || []).filter((a) => a.collection_area_id === trip.area_from);
      const served = assignments.filter((a) => (a.handed_bag_ids || []).some((id) => onBoard.has(id)));
      const rows = served.length ? served : (ACTIVE.includes(trip.status) ? assignments.filter((a) => a.status === 'Handed to Transport') : []);

      const residenceIds = [...new Set(rows.map((a) => a.residence_id).filter(Boolean))];
      trip.residence_ids = residenceIds;
      trip.stops = residenceIds.map((id) => {
        const loaded = (state.bags || []).filter((b) => b.collection_trip_id === trip.id
          && rows.some((a) => a.residence_id === id && (a.handed_bag_ids || []).includes(b.id))).length;
        return {
          residence_id: id,
          status: loaded ? 'Collected' : (ACTIVE.includes(trip.status) ? 'Pending' : 'Skipped'),
          arrived_at: trip.loaded_at ?? null,
          presented: loaded || null,
          loaded_count: loaded,
          note: null,
        };
      });
    }

    for (const area of state.collectionAreas || []) delete area.pending_pickups;
  },
};
