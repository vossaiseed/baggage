/**
 * transportVoucherService — the paper an airport truck travels with (docs/transport-voucher-plan.md). The Warehouse
 * Manager issues it when the truck is loaded, sealed and closed; `transportService.departForAirport` refuses a truck
 * without a valid one. It is a fixed copy of the truck, driver, seal and bags at that moment: a later change never
 * rewrites it, it withdraws it (shared/transportVoucher.js). It names no traveler, because the paper can be lost.
 */
import { assertCan } from '../rbac.js';
import { audit, nowIso } from './audit.js';
import { notify } from './notify.js';
import { raiseException } from './exceptionService.js';
import { assertLoadClear } from './securityCheckService.js';
import { sealOpened, voucherNo, voucherProblem, withdrawVoucher } from '../transportVoucher.js';
import { ServiceError } from './errors.js';
import { flightLabel } from '../flight.js';
import { destinationOf } from '../airports.js';

const norm = (v) => String(v ?? '').trim().toUpperCase();
const round = (n) => Math.round(n * 10) / 10;

function findRun(state, tripId, ctx) {
  const trip = (state.trips || []).find((t) => t.id === tripId);
  if (!trip) throw new ServiceError('NOT_FOUND', `Trip ${tripId} not found.`);
  assertCan(ctx.user, 'transport_voucher:issue', trip);
  if (trip.type !== 'Airport') throw new ServiceError('INVALID_STATE', 'Only an airport truck gets a transport voucher.');
  return trip;
}

/** Everything printed on it, copied. */
function makeVoucher(state, trip, sealNo, ctx) {
  const by = (list, id) => (state[list] || []).find((x) => x.id === id) || {};
  const [warehouse, airport, truck, driver, sender] = [by('warehouses', trip.warehouse_id), by('airports', trip.airport_id), by('trucks', trip.truck_id), by('drivers', trip.driver_id), by('users', trip.dispatched_by)];
  const onBoard = state.bags.filter((b) => trip.bag_ids.includes(b.id));
  const weigh = (bags) => round(bags.reduce((n, b) => n + (Number(b.weight_kg) || 0), 0));
  const flights = [...new Set(onBoard.map((b) => b.flight_id))].map((id) => {
    const flight = by('flights', id);
    const bags = onBoard.filter((b) => b.flight_id === id).sort((a, b) => String(a.airline_tag_no).localeCompare(String(b.airline_tag_no)));
    return { flight_id: id, code: flight.code || null, flight_date: flight.flight_date || null, cut_off_at: flight.cut_off_at || null,
      departure_at: flight.departure_at || null, destination: destinationOf(flight), weight_kg: weigh(bags), bags: bags.map((b) => ({ id: b.id, tag: b.airline_tag_no || null })) };
  }).sort((a, b) => String(a.cut_off_at).localeCompare(String(b.cut_off_at)));
  return {
    seq: (trip.cancelled_vouchers || []).length + 1, issued_at: nowIso(ctx), issued_by: ctx.user.id, issued_by_name: ctx.user.name || ctx.user.id,
    warehouse: { id: trip.warehouse_id, name: warehouse.name || null }, airport: { id: trip.airport_id, code: airport.code || null, name: airport.name || null },
    transport_manager: sender.name || null,
    truck: { id: trip.truck_id, plate_no: truck.plate_no || null, capacity_bags: truck.capacity_bags ?? null },
    driver: { id: trip.driver_id, name: driver.name || null, phone: driver.phone || null, license_no: driver.license_no || null, id_checked: true },
    seal_no: sealNo, flights, bag_count: onBoard.length, weight_kg: weigh(onBoard), not_weighed: onBoard.filter((b) => !Number(b.weight_kg)).length,
  };
}

/** What the issue form must ask for on this truck. */
export function voucherNeeds(trip) {
  const last = (trip.cancelled_vouchers || []).at(-1);
  const newSeal = !!last && sealOpened(trip, last);
  return { count: !!trip.loading?.recount, newSeal, seal: last && !newSeal ? last.seal_no : '' };
}

/**
 * Issue the voucher and close the load. Asked again for a truck that already has a valid one, it changes nothing and
 * returns the truck with the first voucher, so a double tap or a second device cannot make two.
 * @param {any} state @param {string} tripId
 * @param {{ sealNo?: string, idChecked?: boolean, counted?: number|string }} input `counted` only after `voucherNeeds().count`
 * @returns {any} the trip
 */
export function issueVoucher(state, tripId, input, ctx) {
  const trip = findRun(state, tripId, ctx);
  if (!['Dispatched', 'Loaded'].includes(trip.status)) throw new ServiceError('INVALID_STATE', `This truck is "${trip.status}". A voucher is issued before it leaves.`);
  if (trip.status === 'Loaded' && !voucherProblem(trip)) return trip;
  if (!trip.bag_ids.length) throw new ServiceError('NOTHING_LOADED', 'Load at least one bag onto the truck first.');
  if (trip.status === 'Dispatched' && !trip.loading?.truck_scan_at) throw new ServiceError('SCAN_TRUCK_FIRST', 'Scan the airport truck\'s QR code first.');
  if (trip.loading?.mismatch) throw new ServiceError('COUNT_OPEN', 'The last count was wrong. Finish “Find the difference” first.');
  assertLoadClear(state, trip, ctx);
  if (trip.transport_voucher) withdrawVoucher(state, trip, { reason: 'It no longer matched the truck' }, ctx);

  const sealNo = String(input?.sealNo ?? '').trim();
  if (!sealNo) throw new ServiceError('SEAL_REQUIRED', 'Type the seal number fitted to the truck door.');
  if ((trip.cancelled_vouchers || []).some((v) => sealOpened(trip, v) && norm(v.seal_no) === norm(sealNo))) throw new ServiceError('SEAL_USED', `The doors were opened after seal ${sealNo}. Fit a new seal and type its number.`);
  if (!input?.idChecked) throw new ServiceError('INVALID', 'Check the driver\'s ID.');
  if (trip.loading?.recount) {
    const counted = Number(input?.counted);
    if (String(input?.counted ?? '').trim() === '' || !Number.isInteger(counted) || counted < 0) throw new ServiceError('COUNT_REQUIRED', 'Count every bag on the truck again and type the number.');
    if (counted !== trip.bag_ids.length) {
      raiseException(state, { type: 'Count Mismatch', severity: 'Medium', value: trip.id, notes: `${trip.truck_id} at the warehouse: ${trip.bag_ids.length} bag(s) on the list, ${counted} counted before the transport voucher.` }, ctx);
      throw new ServiceError('COUNT_MISMATCH', `${trip.bag_ids.length} bag(s) are on the list but you counted ${counted}. Compare the list with the truck, take off or load what is wrong, and count again.`, { persist: true });
    }
    trip.loading = { ...trip.loading, recount: false };
  }

  trip.transport_voucher = makeVoucher(state, trip, sealNo, ctx);
  trip.seal_no = sealNo;
  trip.status = 'Loaded';
  trip.loaded_at = nowIso(ctx);
  const no = voucherNo(trip);
  const flights = trip.transport_voucher.flights.map((f) => flightLabel(f)).filter(Boolean).join(', ') || 'mixed';
  notify(state, { role: 'transport_manager', title: `${trip.truck_id} loaded for the airport`, body: `Transport voucher ${no}: ${trip.bag_ids.length} bag(s), ${flights}. Ready to depart.`, link: `#/trips/${trip.id}` }, ctx);
  notify(state, { role: 'airport_coordinator', title: `${trip.truck_id} on its way`, body: `Transport voucher ${no}: ${trip.bag_ids.length} bag(s), ${flights}.` }, ctx);
  audit(state, ctx, { action: 'transport_voucher.issue', entity: 'Trip', entityId: trip.id, after: { voucher: no, bags: trip.bag_ids.length, seal_no: sealNo, truck_id: trip.truck_id, driver_id: trip.driver_id } });
  return trip;
}

/** The Warehouse Manager saw a mistake and the truck is still here: the load opens again. */
export function cancelVoucher(state, tripId, reason, ctx) {
  const trip = findRun(state, tripId, ctx);
  if (!trip.transport_voucher) throw new ServiceError('INVALID_STATE', 'This truck has no transport voucher to cancel.');
  if (trip.status !== 'Loaded') throw new ServiceError('INVALID_STATE', 'The truck has already left. Its voucher cannot be cancelled.');
  const why = String(reason ?? '').trim();
  if (why.length < 4) throw new ServiceError('REASON_REQUIRED', 'Write why the voucher is cancelled.');
  withdrawVoucher(state, trip, { reason: why, reopen: true }, ctx);
  return trip;
}
