/** What SGS signed on a Transport voucher, drawn the same on the Airport screen, the vouchers page and the paper. */
import { esc, fmtDateTime } from './format.js';

/** @param {any} trip @param {{ photo?: boolean }} [opts] the paper leaves the photo out */
export function signaturesHtml(trip, { photo = true } = {}) {
  return (trip.sgs_signatures || []).map((x) => `<div data-sgs-signature>
      <img src="${esc(x.signature)}" alt="Signature of ${esc(x.officer)}" style="display:block;background:#fff;height:56px;max-width:100%;object-fit:contain" />
      <div class="fs-sm">${esc(x.officer)} (SGS) · ${esc(fmtDateTime(x.at))} · ${x.bag_ids.length} bag(s)</div>
      ${photo && x.photo ? `<details class="fs-sm"><summary>Photo of the signed paper</summary><img src="${esc(x.photo)}" alt="Signed paper" style="max-width:min(100%,480px);height:auto" /></details>` : ''}</div>`).join('');
}
