/**
 * The Transport voucher of an airport truck: its number, whether it still fits the truck run, and how it is withdrawn
 * (docs/transport-voucher-plan.md). Not the SGS voucher, which the Airport Authority issues.
 * Issuing and cancelling by a person are in services/transportVoucherService.js. This half is apart because
 * transportService and securityCheckService must withdraw a voucher too, and that service imports them.
 */
import { audit, nowIso } from './services/audit.js';
import { notify } from './services/notify.js';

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
