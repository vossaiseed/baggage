/** Tags: every bag's airline tag (made by Match & verify — nothing to import), flight-wise with a search and a flight filter, bags waiting for a tag, unused tags to give back, extra-bag requests, damaged tag void/replace, problem scans.
 * Nothing is printed here: the airline prints the tags (and the boarding passes) and hands them to Backend — see the
 * From the airline tab. The Print buttons were removed at the owner's request. */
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
  const unused = tags.unusedTagsToReturn(S());
  const damaged = S().exceptions.filter((e) => e.type === 'Damaged Tag' && e.status === 'Open' && S().bagTags.find((t) => t.id === e.tag_id)?.status !== 'Unused');
  const bad = tags.problemScans(S());
  const typed = { lpn: el.querySelector('#void-lpn')?.value || '', why: el.querySelector('#void-why')?.value || '' }; // the page refreshes itself: keep a half-typed void form
  el.innerHTML = `
    ${sectionHeaderHtml('tags', 'Match &amp; verify gives every bag the airline’s tag — there is nothing to import')}
    <div class="toolbar">
      <span class="muted fs-sm">${rows.length} tagged bag(s)${groups.length > 1 ? ` on ${groups.length} flights` : ''}</span>
    </div>
    <div class="align-grid filter-grid">
      <select id="flt" aria-label="Flight"><option value="">All flights</option>${flightOptions(flightId)}</select>
      ${searchHtml(query, 'Search tag, name or passport')}
      ${foldAllHtml(folds, keys)}
    </div>

    ${extra.length ? `<h2 class="section-title">Extra-bag tag requests <span class="chip chip-amber">${extra.length}</span></h2>
    <div class="card stack gap-2" style="margin-block-end:var(--s5)"><p class="fs-sm muted">Check-in staff accepted extra bag(s) at the residence (within the airline's extra-bag limit). <strong>Issue tag(s)</strong> gives each one a tag the airline sent in its documents file; if there is none on file yet, ask the airline for one and import it under <a href="#/airline-docs">From the airline</a>.</p>
      ${extra.map((x) => `<div class="row gap-2 wrap" style="justify-content:space-between"><span><strong>${esc(x.traveler.name)}</strong> · ${esc(flightLabel(x.flight) || '')} · ${x.bags.length} bag(s)</span><button type="button" class="btn btn-secondary" data-extra="${esc(x.traveler.id)}">Issue tag(s)</button></div>`).join('')}</div>` : ''}

    ${rebooked.length ? `<h2 class="section-title">Rebooked bags — new tag needed <span class="chip chip-amber">${rebooked.length}</span></h2>
    <div class="card stack gap-2" style="margin-block-end:var(--s5)"><p class="fs-sm muted">Ops moved these held bags to another flight. Each needs a <strong>new</strong> airline tag for that flight, from the airline's documents file (the old ones are voided) before the Warehouse Manager can release it back onto the line.</p>
      ${rebooked.map((x) => `<div class="row gap-2 wrap" style="justify-content:space-between"><span><strong>${esc(x.traveler.name)}</strong> · ${esc(flightLabel(x.fromFlight) || '—')} → ${esc(flightLabel(x.flight) || '—')} · ${x.bags.length} bag(s)</span><button type="button" class="btn btn-secondary" data-rebook-tag="${esc(x.traveler.id)}">Issue new tag(s)</button></div>`).join('')}</div>` : ''}

    ${waiting.length ? `<h2 class="section-title">Waiting for an airline tag <span class="chip chip-amber">${waiting.length}</span></h2>
    <div class="card stack gap-2" style="margin-block-end:var(--s5)"><p class="fs-sm muted">Verified, but the airline has not sent their tags yet. Import its documents file under <a href="#/airline-docs">From the airline</a>: the bags are tagged as soon as it is in. <strong>Issue tag(s)</strong> uses tags already on file. These bags cannot be checked in until they have one.</p>
      ${waiting.map((x) => `<div class="row gap-2 wrap" style="justify-content:space-between"><span><strong>${esc(x.traveler.name)}</strong> · ${esc(flightLabel(x.flight) || '')} · ${x.bags.length} bag(s)</span><button type="button" class="btn btn-secondary" data-waiting="${esc(x.traveler.id)}">Issue tag(s)</button></div>`).join('')}</div>` : ''}

    ${unused.length ? `<h2 class="section-title">Unused tags to give back <span class="chip chip-amber">${unused.length}</span></h2>
    <div class="card stack gap-2" id="unused-tags" style="margin-block-end:var(--s5)"><p class="fs-sm muted">These travelers brought fewer bags than the airline packed tags for. The collector gives the left-over tags back to you. They can never be scanned onto another bag.</p>
      ${unused.map((x) => `<div class="row gap-2 wrap" style="justify-content:space-between"><span><strong class="mono">${esc(x.tag.lpn)}</strong> · ${esc(x.traveler?.name || '—')} · ${esc(flightLabel(x.flight) || '—')} · with ${esc(x.collector?.name || 'the collector')}</span>${x.inProgress ? '<span class="chip chip-grey">Collector still at the door</span>' : `<button type="button" class="btn btn-secondary" data-returned="${esc(x.tag.id)}">Mark returned</button>`}</div>`).join('')}</div>` : ''}

    ${groups.map((g) => flightCard(g)).join('') || (query
    ? `<p class="muted">No tagged bag matches “${esc(query)}”.</p>`
    : '<p class="muted">No tagged bags yet. <strong>Match &amp; verify</strong> on Data collection creates a traveler’s bags and tags them; then they appear here. A verified traveler who shows <em>No bags yet</em> has the reason beside it.</p>')}

    <h2 class="section-title mt">Damaged tag — void &amp; replace</h2>
    <div class="card stack gap-3">
      <p class="fs-sm muted">Check-in staff report a damaged tag; you void the old airline tag and a spare tag the airline sent for that traveler or flight replaces it.</p>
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
  window.lucide?.createIcons?.();
  el.querySelectorAll('[data-rebook-tag]').forEach((b) => b.addEventListener('click', () => run((s, c) => tags.issueRebookTags(s, b.dataset.rebookTag, c), (r) => `${r.issued} rebooked bag(s) re-tagged${r.waiting ? `, ${r.waiting} waiting for an airline tag` : ''}.`, draw)));
  el.querySelectorAll('[data-waiting]').forEach((b) => b.addEventListener('click', () => run((s, c) => tags.tagVerifiedTraveler(s, b.dataset.waiting, c), (r) => `${r.tagged} bag(s) tagged${r.waiting ? `, ${r.waiting} still waiting for an airline tag` : ''}.`, draw)));
  el.querySelectorAll('[data-returned]').forEach((b) => b.addEventListener('click', () => run((s, c) => tags.returnUnusedTag(s, b.dataset.returned, c), (t) => `Tag ${t.lpn} is back.`, draw)));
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

/** One flight's tagged bags: the title folds the table away; the counts stay. */
function flightCard(g) {
  const id = panelId('tags', g.key);
  const shut = folds.has(g.key);
  const travelers = new Set(g.rows.map((r) => r.traveler?.id)).size;
  return `<section class="card" style="margin-block-end:var(--s4)">
    <div class="row wrap" style="justify-content:space-between;gap:var(--s3);align-items:flex-start">
      <div><h2 class="section-title" style="margin:0">${foldTitle(folds, g.key, g.label, id)}</h2>
        ${g.cutOffAt ? `<p class="fs-sm muted" style="margin:2px 0 0">${cutOffLine(g)}</p>` : ''}</div>
      <div class="row gap-2 wrap" style="align-items:center">${chip(`${g.rows.length} bag(s)`, 'grey')} ${chip(`${travelers} traveler(s)`, 'grey')}</div>
    </div>
    <div id="${id}"${shut ? ' hidden' : ''}><div class="table-wrap"><table class="data-table">
      <thead><tr><th>Traveler</th><th>Flight</th><th>Bag</th><th>Airline tag</th><th>Status</th></tr></thead>
      <tbody>${g.rows.map((r) => `<tr>
        <td><strong>${esc(r.traveler?.name || '—')}</strong>${r.traveler?.passport ? `<div class="fs-sm muted mono">${esc(r.traveler.passport)}</div>` : ''}</td>
        <td data-label="Flight">${esc(flightLabel(r.flight) || '—')}</td>
        <td data-label="Bag">Bag ${r.bag_no}</td>
        <td data-label="Airline tag"><span class="mono">${esc(r.airline_tag_no)}</span></td>
        <td data-label="Status">${chip(r.bag.status, 'blue')}</td></tr>`).join('')}</tbody></table></div></div>
  </section>`;
}
