/**
 * There is no separate SGS voucher any more (owner's request): the SGS officer signs the Transport voucher and the bags
 * are then "Handed to Airport Authority". The step that followed it, "SGS Voucher Accepted", is gone, so a bag standing
 * there goes back to the hand-over, from where Backend confirms it as loaded. What its history says happened stays, and
 * so do the old SGS vouchers and handovers: kept, no longer shown.
 *
 * Self-contained on purpose: a shipped migration must keep meaning the same thing forever. Idempotent.
 */
export default {
  v: 9,
  name: 'sgs-signs-transport-voucher',
  up(state) {
    for (const b of state.bags || []) if (b.status === 'SGS Voucher Accepted') b.status = 'Handed to Airport Authority';
  },
};
