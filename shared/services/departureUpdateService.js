/**
 * The daily departure update (docs/printed-documents-plan.md §5): every flight of one day on one list, the way the
 * office used to type it in Excel. Read-only and worked out on every call, so it cannot disagree with the other
 * screens. The only typed parts are the duty manager and the remark, saved by `flightService.setFlightNotes`.
 */
import { assertCan } from '../rbac.js';
import { addressKey } from '../address.js';
import { airportInfo, destinationOf } from '../airports.js';
import { riyadhDate, shortDate } from '../flight.js';
import { countedBags, windowFor } from '../time/window.js';
import { PRE_COLLECTION_ASSIGNMENT_STATUSES } from '../constants.js';
import { voucherNo } from '../transportVoucher.js';
import { listFlights } from './flightService.js';
import { passengersOf } from './flightManifestService.js';

const HOUR = 3600e3;
const ms = (at) => new Date(at).getTime();

/** The buildings the passengers stay in, most passengers first. A map link searches the written address: imported map positions are only the centre of the area. */
export function placesOf(state, travelers) {
  /** @type {Map<string, { name: string, pax: number, residence: any, mapsUrl: string|null }>} */ const places = new Map();
  let unknown = 0;
  for (const t of travelers) {
    const r = state.residences.find((x) => x.id === t.residence_id);
    const key = r && addressKey(r);
    if (!key) { unknown++; continue; }
    const place = places.get(key) || { name: r.building, pax: 0, residence: r, mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([r.building, r.street, r.district, 'Makkah'].filter(Boolean).join(', '))}` };
    place.pax++;
    places.set(key, place);
  }
  return { places: [...places.values()].sort((a, b) => b.pax - a.pax || a.name.localeCompare(b.name)), unknown };
}

/** The hours the bags can be collected; once every visit is over, the first and last real collection. */
function collectionOf(state, flight) {
  const visits = (state.collectionAssignments || []).filter((a) => a.flight_id === flight.id);
  const done = visits.map((a) => a.collected_at).filter(Boolean).sort();
  if (done.length && !visits.some((a) => PRE_COLLECTION_ASSIGNMENT_STATUSES.includes(a.status))) return { from: done[0], to: done.at(-1), done: true };
  if (!flight.cut_off_at) return { from: null, to: null, done: false };
  const { start, end } = windowFor(flight.cut_off_at).collection;
  return { from: start, to: end, done: false };
}

/** Its vouchers that are not cancelled, and how many of the flight's bags they name. */
function vouchersOf(state, flightId, bags) {
  const mine = new Set(bags.map((b) => b.id));
  const vouchers = (state.trips || []).flatMap((trip) => {
    const named = trip.transport_voucher?.flights.find((f) => f.flight_id === flightId);
    return named ? [{ no: voucherNo(trip), tripId: trip.id, ids: named.bags.map((b) => b.id).filter((id) => mine.has(id)) }] : [];
  }).sort((a, b) => a.no.localeCompare(b.no));
  return { vouchers: vouchers.map(({ no, tripId, ids }) => ({ no, tripId, bags: ids.length })), covered: new Set(vouchers.flatMap((v) => v.ids)).size };
}

/** How a flight is doing in one word, and why. @param {any} row from `listFlights` @returns {{ state: { word: string, tone: string }, reason: string }} */
export function flightState({ flight, outlook }) {
  if (flight.status === 'Cancelled') return { state: { word: 'Cancelled', tone: 'red' }, reason: flight.cancel_reason || '' };
  if (flight.status === 'Completed') return { state: { word: 'Completed', tone: 'green' }, reason: outlook.reason };
  return { state: { word: outlook.word, tone: { red: 'red', amber: 'amber', risk: 'amber' }[outlook.level] || 'green' }, reason: outlook.reason };
}

/** The days that have flights, earliest first, and the one to open with: today, else the next one, else the last. */
export function departureDays(state, user, { now = Date.now() } = {}) {
  assertCan(user, 'departure_update:read');
  /** @type {Map<string, number>} */ const count = new Map();
  for (const f of state.flights) if (!f.legacy && f.flight_date) count.set(f.flight_date, (count.get(f.flight_date) || 0) + 1);
  const days = [...count].map(([date, flights]) => ({ date, flights })).sort((a, b) => a.date.localeCompare(b.date));
  const today = riyadhDate(now);
  return { days, start: (days.find((d) => d.date >= today) || days.at(-1))?.date || null };
}

/**
 * @param {any} state @param {any} user @param {string} date YYYY-MM-DD, the flight date in Riyadh
 * @returns {{ date: string, rows: any[], totals: any, missing: { what: string, flights: string[] }[] }}
 */
export function departureUpdate(state, user, date, { now = Date.now() } = {}) {
  assertCan(user, 'departure_update:read');
  const rows = listFlights(state, user, { now }).filter((r) => r.flight.flight_date === date).map((r) => {
    const f = r.flight;
    const people = passengersOf(state, f.id); // the flight manifest counts the same people
    const travelers = people.map((p) => p.traveler);
    const bags = countedBags(state.bags.filter((b) => b.flight_id === f.id));
    const cancelled = f.status === 'Cancelled';
    const missing = cancelled ? [] : [
      !destinationOf(f) && 'destination', !f.departure_at && 'departure time', (!f.cut_off_at || f.cut_off_provisional) && 'confirmed cut-off',
    ].filter(Boolean);
    return {
      flight: f, departureAt: f.departure_at || null, destination: airportInfo(destinationOf(f)),
      origin: state.airports.find((a) => a.id === f.airport_id)?.code || String(f.route || '').match(/^([A-Z]{3})\b.+/)?.[1] || null,
      pax: travelers.length, paxCheckedIn: people.filter((p) => p.checkedIn).length, bags: bags.length, ...vouchersOf(state, f.id, bags),
      collection: cancelled ? null : collectionOf(state, f), ...placesOf(state, travelers),
      dutyManager: f.duty_manager || '', remarks: f.remarks || '',
      ...flightState(r), missing,
    };
  }).sort((a, b) => ms(a.departureAt || a.flight.cut_off_at || 8e15) - ms(b.departureAt || b.flight.cut_off_at || 8e15) || a.flight.code.localeCompare(b.flight.code));
  const live = rows.filter((r) => r.flight.status !== 'Cancelled');
  const sum = (key) => live.reduce((n, r) => n + r[key], 0);
  return {
    date, rows,
    totals: { flights: live.length, cancelled: rows.length - live.length, pax: sum('pax'), paxCheckedIn: sum('paxCheckedIn'), bags: sum('bags'), covered: sum('covered') },
    missing: ['destination', 'departure time', 'confirmed cut-off'].map((what) => ({ what, flights: rows.filter((r) => r.missing.includes(what)).map((r) => r.flight.code) })).filter((m) => m.flights.length),
  };
}

export const DEPARTURE_COLUMNS = Object.freeze(['no', 'flight', 'flight_date', 'voucher_no', 'voucher_bags', 'bags', 'depart_time', 'destination', 'country', 'total_pax', 'checked_in_pax',
  'collection_from', 'collection_to', 'collection_done', 'hotels', 'origin', 'state', 'duty_manager', 'remarks']);

/** One line per flight for `toCsv`. Times are Riyadh time. @param {ReturnType<typeof departureUpdate>} update */
export function departureLedger(update) {
  const riyadh = (at) => (at ? new Date(ms(at) + 3 * HOUR).toISOString().slice(0, 16).replace('T', ' ') : '');
  return update.rows.map((r, i) => ({
    no: i + 1, flight: r.flight.code, flight_date: r.flight.flight_date, voucher_no: r.vouchers.map((v) => v.no).join(' '), voucher_bags: r.covered, bags: r.bags,
    depart_time: riyadh(r.departureAt).slice(11), destination: r.destination?.code || '', country: r.destination?.country || '', total_pax: r.pax, checked_in_pax: r.paxCheckedIn,
    collection_from: riyadh(r.collection?.from), collection_to: riyadh(r.collection?.to), collection_done: r.collection?.done ? 'yes' : 'no',
    hotels: r.places.map((p) => `${p.name} (${p.pax})`).join('; '), origin: r.origin || '', state: r.state.word, duty_manager: r.dutyManager, remarks: r.remarks,
  }));
}

/** "Fri 19 Jun 2026", for the page, its day list and the paper. @param {string} date */
export const dayTitle = (date) => `${new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })} ${shortDate(date)} ${date.slice(0, 4)}`;
