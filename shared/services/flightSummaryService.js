/**
 * The flight summary report (docs/flight-summary-report-plan.md): each flight's bags, where they are, and the trucks
 * and drivers that carry them. Read-only and worked out on every call, never stored.
 *
 * Which bags a truck carries is read from `trip.bag_ids`. `bag.airport_trip_id` is not cleared when a bag is taken off
 * a truck, so it must not be used here. A bag rides two trucks: never add truck counts up to a number of bags.
 */
import { assertCan } from '../rbac.js';
import { BAG_STATUSES, OPEN_EXCEPTION_STATUSES, SIDE_STATUS_LIST } from '../constants.js';
import { airportInfo, destinationOf } from '../airports.js';
import { flightLabel } from '../flight.js';
import { isSetAside } from '../securityBlock.js';
import { countedBags } from '../time/window.js';
import { tripProgress } from '../tripStatus.js';
import { voucherNo } from '../transportVoucher.js';
import { flightState } from './departureUpdateService.js';
import { ServiceError } from './errors.js';
import { listFlights } from './flightService.js';
import { BLOCKED_ASSIGNMENT_STATUSES, truckShares } from './transportService.js';

const ms = (at) => new Date(at).getTime();
const riyadh = (at) => (at ? new Date(ms(at) + 3 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : '');
const unique = (list) => [...new Set(list.filter(Boolean))];

/** Every bag status is on exactly one line, so the lines add up to the flight's bags. */
export const MOVEMENT_LINES = Object.freeze([
  { key: 'with_traveler', label: 'With the traveler', statuses: ['Declared', 'Data Verified', 'Tag Assigned'] },
  { key: 'waiting_truck', label: 'Checked in, waiting for the truck', statuses: ['Checked-in'] },
  { key: 'collection_truck', label: 'On the collection truck', statuses: ['Loaded to Collection Truck'] },
  { key: 'warehouse', label: 'At the warehouse', statuses: ['Received at Warehouse', 'Screened', 'Loaded to Airport Truck'] },
  { key: 'to_airport', label: 'On the way to the airport', statuses: ['In Transit to Airport'] },
  { key: 'airport', label: 'At the airport', statuses: ['Received at Airport', 'Handed to Airport Authority'] },
  { key: 'aircraft', label: 'On the aircraft', statuses: ['Loaded on Aircraft'] },
  { key: 'not_travelling', label: 'Not travelling on this flight', statuses: [...SIDE_STATUS_LIST] },
]);
const LINE_OF = new Map(MOVEMENT_LINES.flatMap((l) => l.statuses.map((s) => [s, l.key])));
/** A rebooked bag with its new tag reads "Tag Assigned", but it is still on its rack and not with the traveler. */
export const IN_HOLDING = 'New tag, waiting in holding';
const shownStatus = (bag) => (bag.status === 'Tag Assigned' && bag.held_from_status ? IN_HOLDING : bag.status);

/** @param {any} bag @returns {string} the key of its line */
export const lineOf = (bag) => (shownStatus(bag) === IN_HOLDING ? 'not_travelling' : LINE_OF.get(bag.status) || 'not_travelling');

/** What every flight needs, read once per call: the bags by flight, and the trucks of each bag (oldest first). */
function indexOf(state, now) {
  /** @type {Map<string, any[]>} */ const bagsOf = new Map();
  for (const b of countedBags(state.bags)) bagsOf.set(b.flight_id, [...(bagsOf.get(b.flight_id) || []), b]);
  const trips = [...(state.trips || [])].sort((a, b) => String(a.dispatched_at).localeCompare(String(b.dispatched_at)) || String(a.id).localeCompare(String(b.id)));
  /** @type {Map<string, any[]>} */ const tripsOf = new Map();
  for (const t of trips) for (const id of new Set(t.bag_ids || [])) tripsOf.set(id, [...(tripsOf.get(id) || []), t]);
  const shares = truckShares(state, now);
  const visits = new Map((state.collectionAssignments || []).map((a) => [`${a.traveler_id}|${a.flight_id}`, a]));
  return { bagsOf, trips, tripsOf, shares, visits, missing: new Set(trips.flatMap((t) => t.offload?.missing_bag_ids || [])) };
}

const isMissing = (ix, bag) => bag.status === 'In Transit to Airport' && ix.missing.has(bag.id);

/** This truck carried the bag for its old flight: the bag was rebooked after it. */
function beforeRebooking(ix, trip, bag) {
  const history = bag.status_history || [];
  const rebooked = history.map((h) => h.to).lastIndexOf('Rebooked');
  if (rebooked < 0) return false;
  const loaded = trip.type === 'Collection' ? 'Loaded to Collection Truck' : 'Loaded to Airport Truck';
  return !history.slice(rebooked).some((h) => h.to === loaded) || ix.tripsOf.get(bag.id).filter((t) => t.type === trip.type).at(-1) !== trip;
}

/** Another truck or driver took over, before or after it left. */
function changesOf(state, trip) {
  const driver = (id) => (state.drivers || []).find((d) => d.id === id)?.name || id || 'no driver';
  return (state.rerouteLogs || []).filter((r) => r.trip_id === trip.id).sort((a, b) => String(a.at).localeCompare(String(b.at))).map((r) => ({
    at: r.at, reason: r.reason || '',
    text: [r.to_truck_id !== r.from_truck_id && `${r.to_truck_id} replaced ${r.from_truck_id}`, r.to_driver_id !== r.from_driver_id && `${driver(r.to_driver_id)} replaced ${driver(r.from_driver_id)}`].filter(Boolean).join(', '),
  }));
}

function runsOf(state, ix, bags) {
  const mine = new Map(bags.map((b) => [b.id, b]));
  return ix.trips.flatMap((trip) => {
    const own = unique(trip.bag_ids || []).map((id) => mine.get(id)).filter(Boolean);
    const expected = (trip.stops || []).flatMap((stop) => ix.shares.ofStop.get(stop) || []).filter((b) => mine.has(b.id)).length;
    if (!own.length && !expected) return [];
    const truck = (state.trucks || []).find((t) => t.id === trip.truck_id);
    const driver = (state.drivers || []).find((d) => d.id === trip.driver_id);
    const collection = trip.type === 'Collection';
    const warehouse = (state.warehouses || []).find((w) => w.id === trip.warehouse_id)?.name || trip.warehouse_id || '';
    return [{
      tripId: trip.id, type: trip.type, truckId: trip.truck_id || '', plate: truck?.plate_no || '', driver: driver?.name || '', driverPhone: driver?.phone || '',
      from: collection ? (state.collectionAreas || []).find((a) => a.id === trip.area_from)?.name || trip.area_from || '' : warehouse,
      buildings: collection ? (trip.stops || []).filter((x) => x.status !== 'Skipped').length : 0,
      to: collection ? warehouse : (state.airports || []).find((a) => a.id === trip.airport_id)?.code || trip.airport_id || '',
      /** this flight's bags on it · everything on it · this flight's bags it is still to load */
      bags: own.length, onTruck: unique(trip.bag_ids || []).length, expected,
      beforeRebooking: own.filter((b) => beforeRebooking(ix, trip, b)).length,
      missing: own.filter((b) => isMissing(ix, b) && (trip.offload?.missing_bag_ids || []).includes(b.id)).length,
      progress: tripProgress(trip), sentAt: trip.dispatched_at || null, leftAt: trip.departed_at || null, arrivedAt: trip.arrived_at || null,
      voucher: voucherNo(trip), changes: changesOf(state, trip),
    }];
  }).sort((a, b) => Number(a.type !== 'Collection') - Number(b.type !== 'Collection')); // stable: oldest first inside each part
}

function movementOf(state, ix, bags) {
  return MOVEMENT_LINES.map(({ key, label, statuses }) => {
    const here = bags.filter((b) => lineOf(b) === key);
    const moved = here.map((b) => (b.status_history || []).at(-1)?.at || b.updated_at).filter(Boolean).sort((a, b) => ms(a) - ms(b));
    return {
      key, label, count: here.length, percent: bags.length ? Math.round((here.length / bags.length) * 100) : 0, lastAt: moved.at(-1) || null,
      statuses: [...statuses, ...(key === 'not_travelling' ? [IN_HOLDING] : [])].map((status) => ({ status, count: here.filter((b) => shownStatus(b) === status).length })).filter((x) => x.count),
      missing: here.filter((b) => isMissing(ix, b)).length,
      setAside: key === 'warehouse' ? here.filter((b) => isSetAside(state, b)).length : 0,
    };
  });
}

/** One flight, for both pages. @param {any} row from `listFlights` */
function summaryRow(state, ix, row) {
  const f = row.flight;
  const bags = ix.bagsOf.get(f.id) || [];
  const over = ['Cancelled', 'Completed'].includes(f.status);
  const needsCollection = (b) => {
    const visit = ix.visits.get(`${b.traveler_id}|${f.id}`);
    return ['with_traveler', 'waiting_truck'].includes(lineOf(b)) && !!visit && !BLOCKED_ASSIGNMENT_STATUSES.includes(visit.status) && !ix.shares.taken.has(b.id);
  };
  /** @type {Map<string, number>} */ const away = new Map();
  for (const b of countedBags(state.bags)) if (b.previous_flight_id === f.id && b.flight_id !== f.id) away.set(b.flight_id, (away.get(b.flight_id) || 0) + 1);
  return {
    flight: f, label: flightLabel(f), airline: row.airline?.name || f.airline_code || '', ...flightState(row), total: bags.length,
    movement: movementOf(state, ix, bags), runs: runsOf(state, ix, bags),
    /** verified travelers' bags no truck was sent for · bags at the warehouse that are on no airport truck */
    noCollectionTruck: over ? 0 : bags.filter(needsCollection).length,
    noAirportTruck: over ? 0 : bags.filter((b) => ['Received at Warehouse', 'Screened'].includes(b.status)).length,
    rebookedAway: [...away].map(([id, count]) => ({ flightId: id, label: flightLabel(state.flights.find((x) => x.id === id)) || id, count })),
  };
}

/**
 * Page 1: one row per flight, in the order of the Flights page.
 * @param {any} state @param {any} user
 * @param {{ now?: number, date?: string|null, query?: string }} [opts] `date` YYYY-MM-DD: that day's flights, closed and
 *   cancelled ones too; without it every live flight. `query` is a flight, driver, truck or plate, or part of one.
 */
export function flightSummaries(state, user, { now = Date.now(), date = null, query = '' } = {}) {
  assertCan(user, 'flight_summary:read');
  const plain = (v) => String(v || '').toUpperCase().replace(/[\s-]+/g, '');
  const q = plain(query);
  const ix = indexOf(state, now);
  return listFlights(state, user, { now })
    .filter(({ flight: f }) => (date ? f.flight_date === date : !['Cancelled', 'Completed'].includes(f.status)))
    .map((r) => summaryRow(state, ix, r))
    .filter((r) => !q || [r.label, ...r.runs.flatMap((x) => [x.driver, x.truckId, x.plate])].some((v) => plain(v).includes(q)));
}

/** Page 2: one flight in full, with its bags and who carried each. @param {any} state @param {any} user @param {string} flightId */
export function flightSummary(state, user, flightId, { now = Date.now() } = {}) {
  assertCan(user, 'flight_summary:read');
  const found = listFlights(state, user, { now }).find((r) => r.flight.id === flightId);
  if (!found) throw new ServiceError('NOT_FOUND', 'Flight not found.');
  const ix = indexOf(state, now);
  const row = summaryRow(state, ix, found);
  const runs = new Map(row.runs.map((r) => [r.tripId, r]));
  const travelers = new Map(state.travelers.map((t) => [t.id, t]));
  const nameOf = (b) => travelers.get(b.traveler_id)?.name || '';
  const ride = (b, type) => {
    const trip = (ix.tripsOf.get(b.id) || []).filter((t) => t.type === type).at(-1);
    const run = trip && runs.get(trip.id);
    return run ? { tripId: run.tripId, truckId: run.truckId, plate: run.plate, driver: run.driver, voucher: run.voucher, beforeRebooking: beforeRebooking(ix, trip, b) } : null;
  };
  const step = (b) => MOVEMENT_LINES.findIndex((l) => l.key === lineOf(b)) * 100 + BAG_STATUSES.indexOf(b.status);
  return {
    ...row,
    destination: airportInfo(destinationOf(found.flight)), departureAt: found.flight.departure_at || null,
    openExceptions: (state.exceptions || []).filter((e) => e.flight_id === flightId && OPEN_EXCEPTION_STATUSES.includes(e.status)).length,
    bags: [...(ix.bagsOf.get(flightId) || [])].sort((a, b) => step(a) - step(b) || nameOf(a).localeCompare(nameOf(b)) || a.id.localeCompare(b.id)).map((b) => ({
      id: b.id, tag: b.retag_required ? '' : b.airline_tag_no || '', traveler: nameOf(b), weight: b.weight_kg ?? null,
      status: shownStatus(b), line: lineOf(b), missing: isMissing(ix, b), setAside: lineOf(b) === 'warehouse' && isSetAside(state, b),
      collection: ride(b, 'Collection'), airport: ride(b, 'Airport'),
    })),
  };
}

/* ───────────────────────── rows for CSV (times in Riyadh) ───────────────────────── */

export const SUMMARY_COLUMNS = Object.freeze(['flight', 'flight_date', 'airline', 'cut_off', 'state', 'bags', ...MOVEMENT_LINES.map((l) => l.key), 'missing', 'set_aside', 'rebooked_to_other_flights',
  'collection_trucks', 'collection_drivers', 'airport_trucks', 'airport_drivers', 'vouchers', 'no_collection_truck', 'no_airport_truck']);

/** One line per flight. @param {ReturnType<typeof flightSummaries>} rows */
export function summaryLedger(rows) {
  return rows.map((r) => {
    const list = (type, key) => unique(r.runs.filter((x) => x.type === type).map((x) => x[key])).join('; ');
    const sum = (key) => r.movement.reduce((n, l) => n + l[key], 0);
    return {
      flight: r.flight.code, flight_date: r.flight.flight_date || '', airline: r.airline, cut_off: riyadh(r.flight.cut_off_at), state: r.state.word, bags: r.total,
      ...Object.fromEntries(r.movement.map((l) => [l.key, l.count])), missing: sum('missing'), set_aside: sum('setAside'), rebooked_to_other_flights: r.rebookedAway.reduce((n, x) => n + x.count, 0),
      collection_trucks: list('Collection', 'truckId'), collection_drivers: list('Collection', 'driver'), airport_trucks: list('Airport', 'truckId'), airport_drivers: list('Airport', 'driver'), vouchers: list('Airport', 'voucher'),
      no_collection_truck: r.noCollectionTruck, no_airport_truck: r.noAirportTruck,
    };
  });
}

export const SUMMARY_BAG_COLUMNS = Object.freeze(['flight', 'flight_date', 'airline_tag_no', 'bag_id', 'traveler', 'weight_kg', 'movement', 'status', 'note',
  'collection_truck', 'collection_plate', 'collection_driver', 'airport_truck', 'airport_plate', 'airport_driver', 'voucher']);

/** One line per bag of one flight. @param {ReturnType<typeof flightSummary>} summary */
export function summaryBagLedger(summary) {
  const label = new Map(MOVEMENT_LINES.map((l) => [l.key, l.label]));
  return summary.bags.map((b) => ({
    flight: summary.flight.code, flight_date: summary.flight.flight_date || '', airline_tag_no: b.tag, bag_id: b.id, traveler: b.traveler, weight_kg: b.weight ?? '',
    movement: label.get(b.line), status: b.status,
    note: [b.missing && 'Reported missing', b.setAside && 'Set aside at screening', b.collection?.beforeRebooking && 'Collection truck was before rebooking', b.airport?.beforeRebooking && 'Airport truck was before rebooking'].filter(Boolean).join('; '),
    collection_truck: b.collection?.truckId || '', collection_plate: b.collection?.plate || '', collection_driver: b.collection?.driver || '',
    airport_truck: b.airport?.truckId || '', airport_plate: b.airport?.plate || '', airport_driver: b.airport?.driver || '', voucher: b.airport?.voucher || '',
  }));
}
