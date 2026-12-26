/** Tags: every bag's airline tag (made by Match & verify — nothing to import), flight-wise with a search and a flight filter, print, bags waiting for a tag, extra-bag requests, damaged tag void/replace, problem scans. */
import { S, run, chip, flightOptions } from '../data.js';
import * as tags from '../../../shared/services/tagService.js';
import { esc, toast, fmtDateTime } from '../ui.js';
import { sectionHeaderHtml } from '../tagsSection.js';
import { groupByFlight, cutOffLine, matches, searchHtml, wireSearch, foldTitle, foldAllHtml, wireFolds, panelId } from '../flightGroups.js';
import { flightLabel } from '../../../shared/flight.js';

let el = null;
let flightId = '';
let query = '';
/** Flights folded shut (by flight id); kept while the page refreshes itself. */
const folds = new Set();
export function render(params, app) { el = app; draw(); return { destroy, refresh: draw, poll: draw }; }
export function destroy() { el = null; }

function draw() {
  if (!el) return;
  const rows = tags.taggedBags(S(), { flightId: flightId || null })
    .filter((r) => matches(query, r.airline_tag_no, r.traveler?.name, r.traveler?.passport, r.traveler?.nusuk_id, r.traveler?.booking_ref));
  const groups = groupByFlight(rows, (r) => r.flight);
  const keys = groups.map((g) => g.key);
  const extra = tags.extraBagRequests(S());
  const rebooked = tags.rebookedAwaitingTag(S());
  const waiting = tags.waitingForTag(S());
  const damaged = S().exceptions.filter((e) => e.type === 'Damaged Tag' && e.status === 'Open');
  const bad = tags.problemScans(S());
  const typed = { lpn: el.querySelector('#void-lpn')?.value || '', why: el.querySelector('#void-why')?.value || '' }; // the page refreshes itself: keep a half-typed void form
  el.innerHTML = `
    ${sectionHeaderHtml('tags', 'Match &amp; verify gives every bag the airline’s tag — there is nothing to import')}
    <div class="toolbar">
      <button type="button" class="btn btn-primary" id="print-all" ${rows.length ? '' : 'disabled'}>${rows.length ? `Print ${rows.length} tag(s)` : 'Print tags'}</button>
      <span class="muted fs-sm">${rows.length} tagged bag(s)${groups.length > 1 ? ` on ${groups.length} flights` : ''}</span>
    </div>
    <div class="align-grid filter-grid">
      <select id="flt" aria-label="Flight"><option value="">All flights</option>${flightOptions(flightId)}</select>
      ${searchHtml(query, 'Search tag, name or passport')}
      ${foldAllHtml(folds, keys)}
    </div>

    ${extra.length ? `<h2 class="section-title">Extra-bag tag requests <span class="chip chip-amber">${extra.length}</span></h2>
    <div class="card stack gap-2" style="margin-block-end:var(--s5)"><p class="fs-sm muted">Check-in staff accepted extra bag(s) at the residence (within the airline's extra-bag limit). Issue the tag(s) — the airline supplies them.</p>
      ${extra.map((x) => `<div class="row gap-2 wrap" style="justify-content:space-between"><span><strong>${esc(x.traveler.name)}</strong> · ${esc(flightLabel(x.flight) || '')} · ${x.bags.length} bag(s)</span><button type="button" class="btn btn-secondary" data-extra="${esc(x.traveler.id)}">Issue tag(s)</button></div>`).join('')}</div>` : ''}

    ${rebooked.length ? `<h2 class="section-title">Rebooked bags — new tag needed <span class="chip chip-amber">${rebooked.length}</span></h2>
    <div class="card stack gap-2" style="margin-block-end:var(--s5)"><p class="fs-sm muted">Ops moved these held bags to another flight. Each needs a <strong>new</strong> airline tag for that flight (the old ones are voided) before the Warehouse Manager can release it back onto the line.</p>
      ${rebooked.map((x) => `<div class="row gap-2 wrap" style="justify-content:space-between"><span><strong>${esc(x.traveler.name)}</strong> · ${esc(flightLabel(x.fromFlight) || '—')} → ${esc(flightLabel(x.flight) || '—')} · ${x.bags.length} bag(s)</span><button type="button" class="btn btn-secondary" data-rebook-tag="${esc(x.traveler.id)}">Issue new tag(s)</button></div>`).join('')}</div>` : ''}

    ${waiting.length ? `<h2 class="section-title">Waiting for an airline tag <span class="chip chip-amber">${waiting.length}</span></h2>
    <div class="card stack gap-2" style="margin-block-end:var(--s5)"><p class="fs-sm muted">Verified, but the airline gave no tag — check its tag code under Admin → Airline policy. These bags cannot be checked in until they have one.</p>
      ${waiting.map((x) => `<div class="row gap-2 wrap" style="justify-content:space-between"><span><strong>${esc(x.traveler.name)}</strong> · ${esc(flightLabel(x.flight) || '')} · ${x.bags.length} bag(s)</span><button type="button" class="btn btn-secondary" data-waiting="${esc(x.traveler.id)}">Issue tag(s)</button></div>`).join('')}</div>` : ''}

    ${groups.map((g) => flightCard(g, groups.length > 1)).join('') || (query
    ? `<p class="muted">No tagged bag matches “${esc(query)}”.</p>`
    : '<p class="muted">No tagged bags yet. <strong>Match &amp; verify</strong> on Data collection creates a traveler’s bags and tags them; then they appear here. A verified traveler who shows <em>No bags yet</em> has the reason beside it.</p>')}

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

  el.querySelector('#flt').addEventListener('change', (e) => { flightId = e.target.value; draw(); });
  wireSearch(el, (v) => { query = v; }, draw);
  wireFolds(el, folds, keys, draw);
  el.querySelectorAll('[data-print-flight]').forEach((b) => b.addEventListener('click', () => printTags(groups.find((g) => g.key === b.dataset.printFlight)?.rows || [])));
  el.querySelector('#print-all').addEventListener('click', () => printTags(rows));
  window.lucide?.createIcons?.();
  el.querySelectorAll('[data-print]').forEach((b) => b.addEventListener('click', () => printTags(rows.filter((r) => r.bag.id === b.dataset.print))));
  el.querySelectorAll('[data-rebook-tag]').forEach((b) => b.addEventListener('click', () => run((s, c) => tags.issueRebookTags(s, b.dataset.rebookTag, c), (r) => `${r.issued} rebooked bag(s) re-tagged${r.waiting ? `, ${r.waiting} waiting for an airline tag` : ''}.`, draw)));
  el.querySelectorAll('[data-waiting]').forEach((b) => b.addEventListener('click', () => run((s, c) => tags.tagVerifiedTraveler(s, b.dataset.waiting, c), (r) => `${r.tagged} bag(s) tagged${r.waiting ? `, ${r.waiting} still waiting for an airline tag` : ''}.`, draw)));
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

/** One flight's tagged bags: the title folds the table away; the counts and the flight's Print stay. */
function flightCard(g, ownPrint) {
  const id = panelId('tags', g.key);
  const shut = folds.has(g.key);
  const travelers = new Set(g.rows.map((r) => r.traveler?.id)).size;
  return `<section class="card" style="margin-block-end:var(--s4)">
    <div class="row wrap" style="justify-content:space-between;gap:var(--s3);align-items:flex-start">
      <div><h2 class="section-title" style="margin:0">${foldTitle(folds, g.key, g.label, id)}</h2>
        ${g.cutOffAt ? `<p class="fs-sm muted" style="margin:2px 0 0">${cutOffLine(g)}</p>` : ''}</div>
      <div class="row gap-2 wrap" style="align-items:center">${chip(`${g.rows.length} bag(s)`, 'grey')} ${chip(`${travelers} traveler(s)`, 'grey')}
        ${ownPrint ? `<button type="button" class="btn btn-secondary" data-print-flight="${esc(g.key)}">Print ${g.rows.length} tag(s)</button>` : ''}</div>
    </div>
    <div id="${id}"${shut ? ' hidden' : ''}><div class="table-wrap"><table class="data-table">
      <thead><tr><th>Traveler</th><th>Flight</th><th>Bag</th><th>Airline tag</th><th>Status</th><th>Print</th></tr></thead>
      <tbody>${g.rows.map((r) => `<tr>
        <td><strong>${esc(r.traveler?.name || '—')}</strong>${r.traveler?.passport ? `<div class="fs-sm muted mono">${esc(r.traveler.passport)}</div>` : ''}</td>
        <td data-label="Flight">${esc(flightLabel(r.flight) || '—')}</td>
        <td data-label="Bag">Bag ${r.bag_no}</td>
        <td data-label="Airline tag"><span class="mono">${esc(r.airline_tag_no)}</span></td>
        <td data-label="Status">${chip(r.bag.status, 'blue')}</td>
        <td><button type="button" class="btn btn-secondary" data-print="${esc(r.bag.id)}" aria-label="Print the tag for ${esc(r.traveler?.name || 'this traveler')}, bag ${r.bag_no}">Print</button></td></tr>`).join('')}</tbody></table></div></div>
  </section>`;
}

/** One cut-out tag: the airline tag as an ITF barcode (what every hand-off scans), and who the bag belongs to. */
function labelHtml(r) {
  return `<div class="label"><strong class="label-no">${esc(r.airline_tag_no)}</strong>
    <svg class="bc" data-bc="${esc(r.airline_tag_no)}"></svg>
    <span class="fs-sm">${esc(r.traveler?.name || '')} · ${esc(flightLabel(r.flight) || '')} · Bag ${r.bag_no}</span></div>`;
}

/** Print these tags: a sheet of labels is built off-screen, shown only to the printer, then removed. */
function printTags(rows) {
  if (!rows.length) { toast('There are no tags to print.', 'error'); return; }
  const root = document.createElement('div');
  root.id = 'label-print';
  root.innerHTML = `<div class="label-sheet">${rows.map(labelHtml).join('')}</div>`;
  document.body.appendChild(root);
  root.querySelectorAll('[data-bc]').forEach((n) => {
    try { window.JsBarcode?.(n, n.dataset.bc, { format: 'ITF', displayValue: false, height: 60, margin: 0 }); } catch { /* library unavailable offline: the number still prints */ }
  });
  const cleanup = () => { root.remove(); window.removeEventListener('afterprint', cleanup); };
  window.addEventListener('afterprint', cleanup);
  setTimeout(() => window.print(), 150); // let the barcodes settle
}
