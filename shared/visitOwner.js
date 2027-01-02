/**
 * Whose visit is it? (docs/ops-assign-checkin-plan.md). Ops' choice is `assigned_staff_id` on the visit.
 * `check_in_staff_id` is something else: who started it (before that, a name the app filled in by itself). Derived on
 * every call: a person who was disabled or moved to another area no longer counts as assigned.
 */
import { ROLE } from './constants.js';
import { addressKey } from './address.js';

/** Nobody is on the way yet, so Ops may still decide who goes. */
export const NOT_STARTED = Object.freeze(['Assigned', 'Rescheduled', 'Traveler Absent']);

/** The status word on a visit. "Assigned" would read as "Ops gave it to someone", so a visit not started is "To visit". */
export const visitWord = (status) => ({ Assigned: 'To visit', Rescheduled: 'To visit again' })[status] || status;

/** May this account visit residences in the area? */
export const canVisit = (user, areaId) => !!user && user.role === ROLE.CHECKIN && user.status !== 'Disabled' && (!!user.all_areas || user.area_id === areaId);

/** The person Ops chose for this visit, or null. @param {any} state @param {any} visit @returns {any|null} */
export function assignedTo(state, visit) {
  if (!visit?.assigned_staff_id) return null;
  const u = state.users.find((x) => x.id === visit.assigned_staff_id);
  return canVisit(u, visit.collection_area_id) ? u : null;
}

/**
 * For this user the visit is `mine`, `other` (a colleague's) or `open` (Ops chose nobody: anyone in the area may go).
 * Once started it belongs to whoever started it, also when two devices crossed and Ops had chosen someone else.
 * @returns {'mine'|'open'|'other'}
 */
export function whoseVisit(state, visit, user) {
  const person = assignedTo(state, visit);
  if (!person) return 'open';
  return (NOT_STARTED.includes(visit.status) ? person.id : visit.check_in_staff_id) === user.id ? 'mine' : 'other';
}

/** Who has the visit, as a name for the screen. @returns {any|null} */
export const visitHolder = (state, visit) => (NOT_STARTED.includes(visit.status) ? assignedTo(state, visit) : state.users.find((u) => u.id === visit.check_in_staff_id) || null);

/**
 * Whose time the visit takes, for planning (truck times, "At risk"): whoever started it, else the person Ops chose.
 * Null when Ops chose nobody: that work is shared out over the area, as it always was.
 */
export function plannedFor(state, visit) {
  const person = assignedTo(state, visit);
  if (!person || NOT_STARTED.includes(visit.status)) return person;
  const holder = visitHolder(state, visit);
  return canVisit(holder, visit.collection_area_id) ? holder : person;
}

/** The names for a paper or a list: who did or has the visits Ops gave to someone. Also once that person's account is closed. */
export const assignedNames = (state, visits) => [...new Set(visits.filter((a) => a.assigned_staff_id && a.status !== 'Cancelled').map((a) => visitHolder(state, a)?.name).filter(Boolean))].sort((a, b) => a.localeCompare(b));

/** Started by someone who can no longer go there (disabled, or moved to another area): nobody is really on it. */
export const isStranded = (state, visit) => ['En Route', 'Arrived', 'Collected'].includes(visit.status) && !canVisit(visitHolder(state, visit), visit.collection_area_id);

/**
 * A traveler verified later joins whoever has the rest of the building on the same flight. Nobody when the building is
 * shared by several people, or when part of it is still open: that is for Ops to decide.
 * @returns {{ assigned_staff_id: string, assigned_by: string, assigned_at: string }|null}
 */
export function joinAssignment(state, flightId, residence) {
  const key = addressKey(residence);
  if (!key) return null;
  const homes = new Set(state.residences.filter((r) => addressKey(r) === key).map((r) => r.id));
  const there = state.collectionAssignments.filter((a) => a.flight_id === flightId && a.status !== 'Cancelled' && homes.has(a.residence_id));
  const chosen = there.filter((a) => assignedTo(state, a));
  if (!chosen.length || new Set(chosen.map((a) => a.assigned_staff_id)).size > 1) return null;
  if (there.some((a) => NOT_STARTED.includes(a.status) && !chosen.includes(a))) return null;
  const { assigned_staff_id, assigned_by, assigned_at } = chosen.at(-1);
  return { assigned_staff_id, assigned_by, assigned_at };
}
