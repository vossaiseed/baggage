/**
 * The warehouse's Transport voucher on the airport screens (docs/transport-voucher-plan.md §5). SGS signs it on `sgs.js`.
 * The seal number is on it, so nothing here shows the seal or prints the paper before the Coordinator has typed the
 * number on the door.
 */
import { S, chip, esc } from './data.js';
import { roadChanges, sgsState, voucherNo, voucherStatus } from '../../../shared/transportVoucher.js';
import { printVoucher } from '../../../shared/ui/transportVoucherPrint.js';
import { fmtTime } from '../ui.js';
import { flightLabel } from '../../../shared/flight.js';

/** "SV 1821 (12), GA 981 (8)" as on the paper; `fallback` for a truck that travels without a voucher. */
export const flightsText = (trip, fallback) => trip.transport_voucher?.flights.map((f) => `${flightLabel(f) || '—'} (${f.bags.length})`).join(', ') || fallback.join(', ') || 'no flight yet';

/** Number, state and what changed on the road. Empty when the truck has no voucher. */
export function voucherLines(trip) {
  const status = voucherStatus(trip);
  if (!status) return '';
  const sgs = sgsState(S(), trip);
  return `<div class="stack gap-1" data-tv="${esc(voucherNo(trip))}">
    <div class="fs-sm row gap-2 wrap" style="align-items:center">Transport voucher <strong class="mono">${esc(voucherNo(trip))}</strong> ${chip(status.label, status.tone)} ${sgs ? chip(sgs.label, sgs.tone) : ''}</div>
    ${roadChanges(S(), trip).map((c) => `<div class="fs-sm" data-road-change><strong>${esc(fmtTime(c.at))}:</strong> ${esc(c.text)}${c.seal ? (trip.seal_check ? ` New seal ${esc(c.seal)}.` : ' A new seal was fitted.') : ''} The paper names the first one.</div>`).join('')}</div>`;
}

export const printButtonHtml = (trip) => (trip.transport_voucher && trip.seal_check ? '<button type="button" class="btn btn-ghost" data-print-tv>Print transport voucher</button>' : '');

export function wirePrint(root, trip) {
  root.querySelector('[data-print-tv]')?.addEventListener('click', () => printVoucher(trip, trip.transport_voucher, roadChanges(S(), trip)));
}
