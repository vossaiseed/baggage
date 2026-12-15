/** Tags: every tagged bag's QR label + airline tag (made by Match & verify — nothing to import), flight filter, print, extra-bag requests, damaged tag void/replace, problem scans. */
import { S, run, chip, flightOptions } from '../data.js';
import * as tags from '../../../shared/services/tagService.js';
import { esc, toast, fmtDateTime } from '../ui.js';

let el = null;
let flightId = '';
export function render(params, app) { el = app; draw(); return { destroy, refresh: draw, poll: draw }; }
export function destroy() { el = null; }

function draw() {
  if (!el) return;
  const rows = tags.taggedBags(S(), { flightId: flightId || null });
  const extra = tags.extraBagRequests(S());
  const rebooked = tags.rebookedAwaitingTag(S());
  const damaged = S().exceptions.filter((e) => e.type === 'Damaged Tag' && e.status === 'Open');
  const bad = tags.problemScans(S());
  const typed = { lpn: el.querySelector('#void-lpn')?.value || '', why: el.querySelector('#void-why')?.value || '' }; // the page refreshes itself: keep a half-typed void form
  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Tags</h1><p class="page-subtitle">Match &amp; verify gives every bag its QR label and the airline’s tag — there is nothing to import. A bag exists only after its traveler books a collection</p></div></div>
    <div class="toolbar">
      <button type="button" class="btn btn-primary" id="print-all" ${rows.length ? '' : 'disabled'}>Print tags${flightId ? ' for this flight' : ''}</button>
      <select id="flt" aria-label="Flight"><option value="">All flights</option>${flightOptions(flightId)}</select>
      <span class="muted fs-sm">${rows.length} tagged bag(s)</span>
    </div>

    ${extra.length ? `<h2 class="section-title">Extra-bag tag requests <span class="chip chip-amber">${extra.length}</span></h2>
    <div class="card stack gap-2" style="margin-block-end:var(--s5)"><p class="fs-sm muted">Check-in staff accepted extra bag(s) at the residence (within the airline's extra-bag limit). Issue the tag(s) — the airline supplies them (a QR label only if the flight has no airline tags).</p>
      ${extra.map((x) => `<div class="row gap-2 wrap" style="justify-content:space-between"><span><strong>${esc(x.traveler.name)}</strong> · ${esc(x.flight?.code || '')} · ${x.bags.length} bag(s)</span><button type="button" class="btn btn-secondary" data-extra="${esc(x.traveler.id)}">Issue tag(s)</button></div>`).join('')}</div>` : ''}

    ${rebooked.length ? `<h2 class="section-title">Rebooked bags — new tag needed <span class="chip chip-amber">${rebooked.length}</span></h2>
    <div class="card stack gap-2" style="margin-block-end:var(--s5)"><p class="fs-sm muted">Ops moved these held bags to another flight. Each needs a <strong>new</strong> Check In label and a new airline tag for that flight (the old ones are voided) before the Warehouse Manager can release it back onto the line.</p>
      ${rebooked.map((x) => `<div class="row gap-2 wrap" style="justify-content:space-between"><span><strong>${esc(x.traveler.name)}</strong> · ${esc(x.fromFlight?.code || '—')} → ${esc(x.flight?.code || '—')} · ${x.bags.length} bag(s)</span><button type="button" class="btn btn-secondary" data-rebook-tag="${esc(x.traveler.id)}">Issue new tag(s)</button></div>`).join('')}</div>` : ''}

    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>Traveler</th><th>Flight</th><th>Bag</th><th>QR label</th><th>Airline tag</th><th>Status</th><th>Print</th></tr></thead>
      <tbody>${rows.map((r) => `<tr>
        <td><strong>${esc(r.traveler?.name || '—')}</strong></td>
        <td data-label="Flight">${esc(r.flight?.code || '—')}</td>
        <td data-label="Bag">Bag ${r.bag_no}</td>
        <td data-label="QR label"><div class="tag-qr"><div class="qr" data-qr="${esc(r.tag_no)}"></div><span class="mono fs-xs">${esc(r.tag_no)}</span></div></td>
        <td data-label="Airline tag">${r.airline_tag_no ? `<span class="mono">${esc(r.airline_tag_no)}</span>` : r.qr_only ? chip('QR only', 'amber') : r.bag.status === 'Data Verified' ? chip('Waiting', 'amber') : '—'}</td>
        <td data-label="Status">${chip(r.bag.status, 'blue')}</td>
        <td><button type="button" class="btn btn-secondary" data-print="${esc(r.bag.id)}" aria-label="Print the tag for ${esc(r.traveler?.name || 'this traveler')}, bag ${r.bag_no}">Print</button></td></tr>`).join('') || '<tr><td colspan="7" class="muted">No tagged bags yet. A bag exists only once its traveler has <strong>booked a collection</strong>; then <strong>Match &amp; verify</strong> on Data collection tags it and it appears here. A verified traveler who shows <em>No bags yet — waiting for booking</em> has not booked.</td></tr>'}</tbody></table></div>

    <h2 class="section-title mt">Damaged tag — void &amp; replace</h2>
    <div class="card stack gap-3">
      <p class="fs-sm muted">Check-in staff report a damaged tag; you void the old airline tag and a replacement is issued and released.</p>
      ${damaged.length ? `<ul class="stack gap-2">${damaged.map((e) => `<li class="row gap-2 wrap fs-sm" style="justify-content:space-between"><span>${esc(e.notes || e.id)}</span>${e.tag_id ? `<button type="button" class="btn btn-secondary" data-void-exc="${esc(e.id)}">Void &amp; replace</button>` : ''}</li>`).join('')}</ul>` : '<p class="fs-sm muted">No open requests from check-in.</p>'}
      <form class="row gap-2 wrap" id="void-form"><input id="void-lpn" class="mono" placeholder="10-digit tag number" maxlength="10" style="min-width:200px" />
        <input id="void-why" placeholder="Reason (required)" style="min-width:220px" /><button type="submit" class="btn btn-secondary">Void &amp; replace</button></form>
    </div>

    ${bad.length ? `<h2 class="section-title mt">Problem scans <span class="chip chip-red">${bad.length}</span></h2>
    <p class="fs-sm muted">Scans at the residence that did not go through (unknown, duplicate, wrong-flight or not-released tags). Check-in staff saw the error and Ops has the exception — void and replace the tag above if it is damaged.</p>
    <div class="table-wrap"><table class="data-table"><thead><tr><th>When</th><th>Value</th><th>Step</th><th>Result</th></tr></thead><tbody>
      ${bad.map((e) => `<tr><td>${esc(fmtDateTime(e.at))}</td><td class="mono">${esc(e.raw_value)}</td><td>${esc(e.step)}</td><td>${chip(e.result, 'red')}</td></tr>`).join('')}
    </tbody></table></div>` : ''}`;
  el.querySelector('#void-lpn').value = typed.lpn;
  el.querySelector('#void-why').value = typed.why;

  el.querySelectorAll('[data-qr]').forEach((n) => {
    try { if (window.QRCode) new window.QRCode(n, { text: n.dataset.qr, width: 56, height: 56 }); } catch { /* library unavailable offline: the label text under it still shows */ }
  });
  el.querySelector('#flt').addEventListener('change', (e) => { flightId = e.target.value; draw(); });
  el.querySelector('#print-all').addEventListener('click', () => printTags(rows));
  el.querySelectorAll('[data-print]').forEach((b) => b.addEventListener('click', () => printTags(rows.filter((r) => r.bag.id === b.dataset.print))));
  el.querySelectorAll('[data-rebook-tag]').forEach((b) => b.addEventListener('click', () => run((s, c) => tags.issueRebookTags(s, b.dataset.rebookTag, c), (r) => `${r.issued} rebooked bag(s) re-tagged${r.waiting ? `, ${r.waiting} waiting for an airline tag` : ''}.`, draw)));
  el.querySelectorAll('[data-extra]').forEach((b) => b.addEventListener('click', () => run((s, c) => tags.issueExtraBagTags(s, b.dataset.extra, c), (r) => `${r.issued} extra bag(s) tagged${r.waiting ? `, ${r.waiting} waiting for an airline tag` : ''}.`, draw)));
  el.querySelectorAll('[data-void-exc]').forEach((b) => b.addEventListener('click', () => {
    const e = S().exceptions.find((x) => x.id === b.dataset.voidExc);
    run((s, c) => tags.voidAndReplace(s, e.tag_id, 'Damaged at the residence', c), (r) => `Voided ${r.voided.lpn}; replacement ${r.replacement.lpn} released.`, draw);
  }));
  el.querySelector('#void-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const lpn = el.querySelector('#void-lpn').value.trim();
    const t = S().bagTags.find((x) => x.lpn === lpn);
    if (!t) { toast('No tag with that number.', 'error'); return; }
    run((s, c) => tags.voidAndReplace(s, t.id, el.querySelector('#void-why').value, c), (r) => `Voided ${lpn}; replaced by ${r.replacement.lpn}.`, draw);
  });
}

/** One cut-out label: the QR and a Code 128 barcode of the QR label's number, who the bag belongs to, and the airline tag. */
function labelHtml(r) {
  return `<div class="label"><strong class="label-no">${esc(r.tag_no)}</strong>
    <svg class="bc" data-bc="${esc(r.tag_no)}"></svg><div class="qr" data-pqr="${esc(r.tag_no)}"></div>
    <span class="fs-sm">${esc(r.traveler?.name || '')} · ${esc(r.flight?.code || '')} · Bag ${r.bag_no}</span>
    ${r.airline_tag_no ? `<span class="fs-xs mono">Airline tag ${esc(r.airline_tag_no)}</span>` : ''}</div>`;
}

/** Print these tags: a sheet of labels is built off-screen, shown only to the printer, then removed. */
function printTags(rows) {
  if (!rows.length) { toast('There are no tags to print.', 'error'); return; }
  const root = document.createElement('div');
  root.id = 'label-print';
  root.innerHTML = `<div class="label-sheet">${rows.map(labelHtml).join('')}</div>`;
  document.body.appendChild(root);
  root.querySelectorAll('[data-bc]').forEach((n) => {
    try { window.JsBarcode?.(n, n.dataset.bc, { format: 'CODE128', displayValue: false, height: 40, margin: 0 }); } catch { /* library unavailable offline: the QR and the number still print */ }
  });
  root.querySelectorAll('[data-pqr]').forEach((n) => {
    try { if (window.QRCode) new window.QRCode(n, { text: n.dataset.pqr, width: 72, height: 72 }); } catch { /* library unavailable offline: the number still prints */ }
  });
  const cleanup = () => { root.remove(); window.removeEventListener('afterprint', cleanup); };
  window.addEventListener('afterprint', cleanup);
  setTimeout(() => window.print(), 150); // let the QR images settle
}
