/**
 * The Transport voucher of an airport truck: its number, whether it still fits the truck run, and how it is withdrawn
 * (docs/transport-voucher-plan.md). SGS, the Airport Authority, signs this voucher; it issues none of its own.
 * Issuing and cancelling by a person are in services/transportVoucherService.js. This half is apart because
 * transportService and securityCheckService must withdraw a voucher too, and that service imports them.
 */
import { audit, nowIso } from './services/audit.js';
import { notify } from './services/notify.js';
import { flightLabel } from './flight.js';

/**
 * The number comes from the run (TRIP-000012 → TRV-000012, the second one TRV-000012-2). It is never stored, so a run
 * renumbered after two devices clashed takes its vouchers with it.
 * @param {any} trip @param {any} [voucher] the current one when left out
 */
export function voucherNo(trip, voucher = trip.transport_voucher) {
  if (!voucher) return '';
  return `TRV-${String(trip.id).replace(/^\D+/, '')}${voucher.seq > 1 ? `-${voucher.seq}` : ''}`;
}

const sameBags = (trip, v) => {
  const bags = v.flights.flatMap((f) => f.bags.map((b) => b.id));
  return bags.length === trip.bag_ids.length && bags.every((id) => trip.bag_ids.includes(id));
};

/** Were the doors opened after this cancelled voucher's seal was fitted? Then that seal cannot be used again. */
export const sealOpened = (trip, v) => !!v.new_seal || v.truck.id !== trip.truck_id || !sameBags(trip, v);

/** Why this truck may not leave on its voucher, or null. Compared on every call: no change can go around it. */
export function voucherProblem(trip) {
  const v = trip.transport_voucher;
  if (!v) return 'The warehouse must issue the transport voucher first.';
  const wrong = v.truck.id !== trip.truck_id ? 'truck'
    : v.driver.id !== trip.driver_id ? 'driver'
      : !sameBags(trip, v) ? 'list of bags' : null;
  return wrong && `Transport voucher ${voucherNo(trip)} names a different ${wrong}. The warehouse must issue a new one.`;
}

/**
 * Where a voucher is now, always worked out from the truck run. Null when there is none.
 * @param {any} trip @param {any} [voucher] the current one when left out
 * @returns {{ key: string, label: string, tone: string, received?: number, total?: number, missing?: string[] }|null}
 */
export function voucherStatus(trip, voucher = trip.transport_voucher) {
  if (!voucher) return null;
  if (voucher.cancelled_at) return { key: 'cancelled', label: 'Cancelled', tone: 'grey' };
  if (trip.offload?.completed_at) {
    const missing = trip.offload.missing_bag_ids || [];
    const total = voucher.bag_count;
    return { key: missing.length ? 'difference' : 'received', label: `Received ${total - missing.length} of ${total}`, tone: missing.length ? 'red' : 'green', received: total - missing.length, total, missing };
  }
  if (trip.status === 'Arrived') return { key: 'airport', label: 'At the airport', tone: 'amber' };
  return trip.status === 'En Route' ? { key: 'road', label: 'On the road', tone: 'amber' } : { key: 'issued', label: 'Issued', tone: 'blue' };
}

/**
 * What SGS signed for on this truck, always worked out from the bags. Null before the offload, and when nothing of this
 * truck was ever theirs to sign (all missing, or a cancelled flight). A bag that travelled again belongs to its last truck.
 * @param {any} state @param {any} trip
 * @returns {{ key: string, label: string, tone: string, signed: number, toSign: any[], refused: { bag: any, tag: string, reason: string }[] }|null}
 */
export function sgsState(state, trip) {
  const done = trip.offload?.completed_at;
  if (!done) return null;
  const signedIds = new Set((trip.sgs_signatures || []).flatMap((x) => x.bag_ids));
  const cancelled = new Set(state.flights.filter((f) => f.status === 'Cancelled').map((f) => f.id));
  const later = new Set(state.trips.filter((o) => o.id !== trip.id && o.type === 'Airport' && o.offload?.completed_at > done).flatMap((o) => o.bag_ids));
  const here = state.bags.filter((b) => trip.bag_ids.includes(b.id) && b.status === 'Received at Airport' && !signedIds.has(b.id) && !cancelled.has(b.flight_id) && !later.has(b.id));
  const open = new Map((trip.sgs_refused || []).filter((r) => !r.cleared_at).map((r) => [r.bag_id, r]));
  const refused = here.filter((b) => open.has(b.id)).map((bag) => ({ bag, tag: open.get(bag.id).tag, reason: open.get(bag.id).reason }));
  const toSign = here.filter((b) => !open.has(b.id));
  const signed = signedIds.size;
  if (!here.length && !signed) return null;
  const [key, label, tone] = toSign.length ? ['to_sign', signed ? `${toSign.length} more bag(s) for SGS to sign` : 'Waiting for the SGS signature', 'amber']
    : refused.length ? ['refused', `${signed ? `Signed by SGS: ${signed}, ` : ''}${refused.length} refused`, 'red'] : ['signed', 'Signed by SGS', 'green'];
  return { key, label, tone, signed, toSign, refused };
}

/** " (Transport voucher TRV-000012)" for the text of an exception or message; empty for a truck without one. */
export const onVoucher = (trip) => (trip.transport_voucher ? ` (Transport voucher ${voucherNo(trip)})` : '');

/**
 * The notes on a voucher: another truck or driver took over on the road. Read from the reroute log, so the voucher
 * itself stays the copy that was printed. `seal` is apart: the airport must not see it before the seal check.
 * @returns {{ at: string, text: string, seal: string|null }[]}
 */
export function roadChanges(state, trip) {
  return (state.rerouteLogs || []).filter((r) => r.trip_id === trip.id && r.on_road).sort((a, b) => String(a.at).localeCompare(String(b.at))).map((r) => {
    const to = [
      r.to_truck_id !== r.from_truck_id && `truck ${r.to_truck_id}`,
      r.to_driver_id !== r.from_driver_id && `driver ${(state.drivers || []).find((d) => d.id === r.to_driver_id)?.name || r.to_driver_id}`,
    ].filter(Boolean).join(' and ');
    return { at: r.at, text: `Changed on the road to ${to}: ${String(r.reason).replace(/[.\s]+$/, '')}.`, seal: r.new_seal_no || null };
  });
}

/**
 * What the paper shows beside the fixed copy, read from the truck run each time it is printed: the changes on the road,
 * a departure time moved since (it does not cancel the voucher), and who counted the bags at the airport.
 * @returns {{ changes: { at: string, text: string, seal: string|null }[], departures: { flight: string, at: string }[], coordinator: string|null }}
 */
export function paperNotes(state, trip, voucher = trip.transport_voucher) {
  if (!voucher || voucher.cancelled_at) return { changes: [], departures: [], coordinator: null };
  const departures = voucher.flights.flatMap((f) => {
    const now = (state.flights || []).find((x) => x.id === f.flight_id)?.departure_at;
    return now && f.departure_at && now !== f.departure_at ? [{ flight: flightLabel(f), at: now }] : [];
  });
  return { changes: roadChanges(state, trip), departures, coordinator: (state.users || []).find((u) => u.id === trip.offload?.completed_by)?.name || null };
}

/**
 * Something changed before the truck left: the voucher is cancelled and kept, never deleted.
 * @param {any} state @param {any} trip
 * @param {{ reason: string, reopen?: boolean, recount?: boolean, newSeal?: boolean, rescan?: boolean }} change
 *   reopen: the load opens again · recount: every bag on board is counted before the next voucher ·
 *   newSeal: the doors were opened, so the old seal cannot be used again · rescan: another truck, scan its QR
 */
export function withdrawVoucher(state, trip, { reason, reopen = false, recount = false, newSeal = false, rescan = false }, ctx) {
  const no = voucherNo(trip);
  if (trip.transport_voucher) {
    trip.cancelled_vouchers = [...(trip.cancelled_vouchers || []), {
      ...trip.transport_voucher, cancelled_at: nowIso(ctx), cancelled_by: ctx.user?.id ?? null, cancel_reason: reason, new_seal: newSeal,
    }];
    trip.transport_voucher = null;
    trip.seal_no = null;
  }
  if (reopen && trip.status === 'Loaded') Object.assign(trip, { status: 'Dispatched', loaded_at: null });
  if (recount || rescan) {
    trip.loading = { ...(trip.loading || {}), mismatch: null, ...(recount ? { recount: true } : {}), ...(rescan ? { truck_scan_at: null } : {}) };
  }
  if (!no) return;
  notify(state, {
    role_list: ['warehouse_manager', 'transport_manager'], severity: 'warning', title: `Transport voucher ${no} cancelled`,
    body: `${reason}. ${trip.truck_id} cannot leave until the warehouse issues a new one.`,
  }, ctx);
  audit(state, ctx, { action: 'transport_voucher.cancel', entity: 'Trip', entityId: trip.id, before: { voucher: no }, note: reason });
}
