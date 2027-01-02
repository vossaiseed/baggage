/**
 * The two papers for the collection teams (docs/printed-documents-plan.md §13): the team schedule of one day, one team
 * per flight and building, and the information sheet of one flight. Read-only and worked out on every call. Staff names
 * are the people Ops assigned (docs/ops-assign-checkin-plan.md); leaders and mobiles are not in Check In, so those boxes,
 * and the staff where nobody was assigned, are printed empty and filled in by hand.
 */
import { assertCan } from '../rbac.js';
import { addressKey, residenceOrder } from '../address.js';
import { airportInfo, destinationOf } from '../airports.js';
import { flightLabel, riyadhDate } from '../flight.js';
import { windowFor } from '../time/window.js';
import { placesOf } from './departureUpdateService.js';
import { passengersOf } from './flightManifestService.js';
import { assignedNames, assignedTo, NOT_STARTED } from '../visitOwner.js';
import { ServiceError } from './errors.js';

const ms = (at) => new Date(at).getTime();

/** The passengers whose bags are fetched for this flight: not those rebooked to it after their check-in. */
function toCollect(state, flightId) {
  const here = new Set((state.collectionAssignments || []).filter((a) => a.flight_id === flightId).map((a) => a.traveler_id));
  return passengersOf(state, flightId).filter((p) => !p.checkedIn || here.has(p.traveler.id)).map((p) => p.traveler);
}

/** Flights with a baggage cut-off and someone to collect. The day is the day collection **opens**: a flight at 02:00 is collected the day before. */
function collections(state) {
  return state.flights.filter((f) => !f.legacy && f.status !== 'Cancelled' && f.cut_off_at).map((flight) => {
    const { start, end } = windowFor(flight.cut_off_at).collection;
    return { flight, from: start, to: end, day: riyadhDate(start), travelers: toCollect(state, flight.id) };
  }).filter((c) => c.travelers.length);
}

/** Who Ops sent to these passengers, and how many visits still have nobody. `place`: one building only. */
function staffOf(state, flightId, travelers, place = null) {
  const key = place && addressKey(place.residence);
  const homes = key && new Set(state.residences.filter((r) => addressKey(r) === key).map((r) => r.id));
  const people = new Set(travelers.filter((t) => !homes || homes.has(t.residence_id)).map((t) => t.id));
  const visits = (state.collectionAssignments || []).filter((a) => a.flight_id === flightId && a.status !== 'Cancelled' && people.has(a.traveler_id));
  return { staff: assignedNames(state, visits), unassigned: visits.filter((a) => NOT_STARTED.includes(a.status) && !assignedTo(state, a)).length };
}

/** The days bags are collected, earliest first, and the one to open with: today, else the next one, else the last. */
export function collectionDays(state, user, { now = Date.now() } = {}) {
  assertCan(user, 'departure_update:read');
  /** @type {Map<string, number>} */ const count = new Map();
  for (const c of collections(state)) count.set(c.day, (count.get(c.day) || 0) + 1);
  const days = [...count].map(([date, flights]) => ({ date, flights })).sort((a, b) => a.date.localeCompare(b.date));
  const today = riyadhDate(now);
  return { days, start: (days.find((d) => d.date >= today) || days.at(-1))?.date || null };
}

/**
 * One day's teams, in the order collection opens: team 1, 2, 3… per flight and building.
 * @param {any} state @param {any} user @param {string} date YYYY-MM-DD in Riyadh
 */
export function teamSchedule(state, user, date) {
  assertCan(user, 'departure_update:read');
  const flights = collections(state).filter((c) => c.day === date)
    .sort((a, b) => ms(a.from) - ms(b.from) || a.flight.code.localeCompare(b.flight.code) || a.flight.id.localeCompare(b.flight.id));
  const teams = flights.flatMap((c) => placesOf(state, c.travelers).places.sort((a, b) => residenceOrder(a.residence, b.residence)).map((p) => {
    const area = state.collectionAreas.find((x) => x.id === p.residence.collection_area_id);
    return {
      flight: c.flight, destination: airportInfo(destinationOf(c.flight)), from: c.from, to: c.to,
      building: p.name, location: p.residence.district || area?.name || '', pax: p.pax,
      ...staffOf(state, c.flight.id, c.travelers, p),
      warehouse: state.warehouses.find((w) => w.id === area?.warehouse_id)?.name || '',
    };
  })).map((t, i) => ({ ...t, no: i + 1 }));
  const which = (test) => flights.filter(test).map((c) => c.flight.code);
  return {
    date, teams, flights: flights.map((c) => c.flight), pax: teams.reduce((n, t) => n + t.pax, 0),
    missing: [
      { what: 'departure time', flights: which((c) => !c.flight.departure_at) },
      { what: 'confirmed cut-off', flights: which((c) => c.flight.cut_off_provisional) },
      { what: 'address of some passengers', flights: which((c) => placesOf(state, c.travelers).unknown > 0) },
    ].filter((m) => m.flights.length),
  };
}

/** The drivers whose truck carries this flight's bags or, before it is loaded, was sent to its passengers. */
function driversOf(state, flightId, travelers) {
  const bags = new Set(state.bags.filter((b) => b.flight_id === flightId).map((b) => b.id));
  const homes = new Set(travelers.map((t) => t.residence_id).filter(Boolean));
  const carries = (trip) => (trip.bag_ids?.length ? trip.bag_ids.some((id) => bags.has(id))
    : (trip.stops || []).some((s) => s.status !== 'Skipped' && [s.residence_id, ...(s.residence_ids || [])].some((id) => homes.has(id))));
  const rows = (state.trips || []).filter((t) => t.status !== 'Cancelled' && t.driver_id && carries(t))
    .sort((a, b) => ms(a.dispatched_at) - ms(b.dispatched_at) || a.id.localeCompare(b.id))
    .map((t) => {
      const d = state.drivers.find((x) => x.id === t.driver_id);
      return { key: `${t.driver_id}|${t.truck_id}|${t.type}`, name: d?.name || t.driver_id, phone: d?.phone || '', truck: state.trucks.find((x) => x.id === t.truck_id)?.plate_no || t.truck_id || '', run: t.type === 'Airport' ? 'Warehouse to airport' : 'Hotels to warehouse' };
    });
  return rows.filter((r, i) => rows.findIndex((x) => x.key === r.key) === i);
}

/** One flight's information sheet. */
export function flightSheet(state, user, flightId) {
  assertCan(user, 'departure_update:read');
  const flight = state.flights.find((f) => f.id === flightId && !f.legacy);
  if (!flight) throw new ServiceError('NOT_FOUND', 'Flight not found.');
  if (flight.status === 'Cancelled') throw new ServiceError('FLIGHT_CANCELLED', `${flightLabel(flight)} is cancelled: it has no information sheet.`);
  const travelers = toCollect(state, flight.id);
  const { places, unknown } = placesOf(state, travelers);
  const collection = flight.cut_off_at ? windowFor(flight.cut_off_at).collection : null;
  return {
    flight, destination: airportInfo(destinationOf(flight)), from: collection?.start || null, to: collection?.end || null,
    places: places.sort((a, b) => residenceOrder(a.residence, b.residence)).map((p) => ({ building: p.name, location: p.residence.district || '', pax: p.pax })),
    staff: staffOf(state, flight.id, travelers).staff,
    pax: travelers.length, unknown, drivers: driversOf(state, flight.id, travelers), dutyManager: flight.duty_manager || '', remarks: flight.remarks || '',
  };
}
