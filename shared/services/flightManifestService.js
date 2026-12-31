/**
 * The flight manifest (docs/printed-documents-plan.md §6): every passenger of one flight with seat, document, bag tags,
 * pieces and weight, the list the office used to type in Excel. Read-only and worked out on every call. Not the same as
 * the airline manifest check (`backendService.manifestStatus`), which compares the airline's own list with SGS.
 */
import { assertCan } from '../rbac.js';
import { SIDE_STATUSES } from '../constants.js';
import { airportInfo, destinationOf } from '../airports.js';
import { flightLabel } from '../flight.js';
import { collectionOpen, countedBags } from '../time/window.js';
import { sgsState } from '../transportVoucher.js';
import { ServiceError } from './errors.js';

const ms = (at) => new Date(at).getTime();
const kg = (bags) => Math.round(bags.reduce((n, b) => n + (Number(b.weight_kg) || 0), 0) * 10) / 10;
/** The paper always has two tag columns, as the owner's list; more when someone has more bags. */
const MIN_TAGS = 2;

/** The flight's passengers and whether their bags were checked in. Someone rebooked was checked in for their first flight. */
export function passengersOf(state, flightId) {
  const collected = new Set((state.collectionAssignments || []).filter((a) => a.collected_at).map((a) => a.traveler_id));
  return (state.travelers || []).filter((t) => !t.legacy && !t.data_rejected && t.flight_id === flightId)
    .map((traveler) => ({ traveler, checkedIn: collected.has(traveler.id) }));
}

/** Bags that were checked in and are not going: bag id → why. */
function leftBehind(state, flightId, bags) {
  const why = new Map();
  const words = { [SIDE_STATUSES.REFUSED]: 'Refused at screening', [SIDE_STATUSES.RETURNED]: 'Returned to the passenger', [SIDE_STATUSES.HELD]: 'Held' };
  for (const b of bags) if (words[b.status]) why.set(b.id, words[b.status]);
  const mine = new Map(bags.map((b) => [b.id, b]));
  for (const trip of state.trips || []) {
    if (!(trip.bag_ids || []).some((id) => mine.has(id))) continue;
    for (const id of trip.offload?.missing_bag_ids || []) if (mine.get(id)?.status === 'In Transit to Airport') why.set(id, 'Missing at the airport');
    for (const r of sgsState(state, trip)?.refused || []) if (mine.has(r.bag.id)) why.set(r.bag.id, `Not taken by SGS: ${r.reason}`);
  }
  return why;
}

/**
 * One flight's manifest. It is a **draft** while something on it can still change at the door: `waiting` says what.
 * @param {any} state @param {any} user @param {string} flightId
 */
export function flightManifest(state, user, flightId, { now = Date.now() } = {}) {
  assertCan(user, 'flight_manifest:read');
  const flight = (state.flights || []).find((f) => f.id === flightId && !f.legacy);
  if (!flight) throw new ServiceError('NOT_FOUND', 'Flight not found.');
  if (flight.status === 'Cancelled') throw new ServiceError('FLIGHT_CANCELLED', `${flightLabel(flight)} is cancelled: it has no manifest.`);

  const visits = new Map((state.collectionAssignments || []).filter((a) => a.flight_id === flight.id).map((a) => [a.traveler_id, a.status]));
  const over = flight.status === 'Completed' || (!!flight.cut_off_at && !flight.cut_off_provisional && ms(now) >= ms(flight.cut_off_at));
  const open = !over && (!flight.cut_off_at || flight.cut_off_provisional || collectionOpen(flight.cut_off_at, now));
  const bags = countedBags((state.bags || []).filter((b) => b.flight_id === flight.id));
  /** @type {Map<string, any[]>} */ const bagsOf = new Map();
  for (const b of bags) bagsOf.set(b.traveler_id, [...(bagsOf.get(b.traveler_id) || []), b]);
  const lineOf = (b) => ({ id: b.id, tag: b.retag_required ? '' : b.airline_tag_no || '', weight: b.weight_kg ?? null, retag: !!b.retag_required });

  const people = passengersOf(state, flight.id);
  const rows = people.map(({ traveler: t, checkedIn }) => {
    const visit = visits.get(t.id);
    const atDoor = !over && ['En Route', 'Arrived'].includes(visit);
    /** @type {'checked_in'|'no_show'|'to_visit'} */
    const status = checkedIn ? 'checked_in' : visit === 'Traveler Absent' || !(open || atDoor) ? 'no_show' : 'to_visit';
    const own = checkedIn ? (bagsOf.get(t.id) || []).sort((a, b) => a.id.localeCompare(b.id)) : [];
    return {
      travelerId: t.id, name: t.name || '', document: t.passport || '', gender: t.gender || '', seat: t.seat && t.seat_flight_id === flight.id ? t.seat : '',
      state: status, bags: own.map(lineOf), pcs: own.length, weight: kg(own),
    };
  }).sort((a, b) => a.name.localeCompare(b.name) || a.document.localeCompare(b.document));

  const count = (key) => rows.filter((r) => r.state === key).length;
  const nameOf = (b) => state.travelers.find((t) => t.id === b.traveler_id)?.name || '';
  const listed = new Set(rows.flatMap((r) => r.bags.map((b) => b.id)));
  const here = new Set(people.map((p) => p.traveler.id));
  const why = leftBehind(state, flight.id, bags);
  const leaving = (b) => ({ ...lineOf(b), name: nameOf(b), reason: why.get(b.id) || '' });
  // A passenger rebooked with only some of their bags stays on the other flight; the bags fly here without them.
  const alone = bags.filter((b) => !here.has(b.traveler_id) && !why.has(b.id));
  const going = [...bags.filter((b) => listed.has(b.id) && !why.has(b.id)), ...alone];

  const absent = rows.filter((r) => r.state === 'no_show').length;
  const retag = flight.status === 'Completed' ? 0 : bags.filter((b) => b.retag_required).length;
  const waiting = [
    count('to_visit') && `${count('to_visit')} passenger(s) not visited yet`,
    open && absent && `${absent} absent passenger(s) can still be visited`,
    open && rows.some((r) => r.state !== 'checked_in') && (!flight.cut_off_at || flight.cut_off_provisional) && 'the cut-off is not confirmed',
    retag && `${retag} bag(s) need a new tag`,
  ].filter(Boolean);

  return {
    flight, airline: state.airlines.find((a) => a.code === flight.airline_code)?.name || flight.airline_code || '',
    origin: airportInfo(state.airports.find((a) => a.id === flight.airport_id)?.code || String(flight.route || '').match(/^([A-Z]{3})\b.+/)?.[1]),
    destination: airportInfo(destinationOf(flight)),
    draft: waiting.length > 0, waiting, rows, tagColumns: Math.max(MIN_TAGS, ...rows.map((r) => r.pcs)),
    totals: { pax: rows.length, noShow: absent, checkedIn: count('checked_in'), toVisit: count('to_visit'), pcs: rows.reduce((n, r) => n + r.pcs, 0), weight: kg(bags.filter((b) => listed.has(b.id))) },
    notTravelling: bags.filter((b) => why.has(b.id)).map(leaving), withoutPassenger: alone.map(leaving),
    travelling: { pcs: going.length, weight: kg(going) },
  };
}

/** The word printed where someone has no bags to show. */
export const ROW_WORDS = Object.freeze({ checked_in: 'Checked in', no_show: 'No show', to_visit: 'Not visited yet' });

/** Column names and one line per passenger for `toCsv`. @param {ReturnType<typeof flightManifest>} m */
export function manifestLedger(m) {
  const tags = Array.from({ length: m.tagColumns }, (_, i) => `tag_${i + 1}`);
  const why = new Map(m.notTravelling.map((b) => [b.id, `${b.tag || b.id}: ${b.reason}`]));
  return {
    columns: ['flight', 'flight_date', 'manifest', 'no', 'seat', 'gender', 'name', 'document_no', 'status', ...tags, 'pcs', 'weight_kg', 'bags_not_travelling'],
    rows: m.rows.map((r, i) => ({
      flight: m.flight.code, flight_date: m.flight.flight_date || '', manifest: m.draft ? 'Draft' : 'Final', no: i + 1, seat: r.seat, gender: r.gender, name: r.name, document_no: r.document,
      status: ROW_WORDS[r.state], ...Object.fromEntries(tags.map((k, n) => [k, r.bags[n]?.tag || ''])),
      pcs: r.state === 'checked_in' ? r.pcs : '', weight_kg: r.pcs ? r.weight : '', bags_not_travelling: r.bags.map((b) => why.get(b.id)).filter(Boolean).join('; '),
    })),
  };
}
