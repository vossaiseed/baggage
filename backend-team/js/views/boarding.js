/** Boarding pass: each traveler's number against the airline's data, flight-wise, with a search and a flight filter. */
import { S, run, chip, flightOptions } from '../data.js';
import * as be from '../../../shared/services/backendService.js';
import { esc, openDrawer, closeDrawer } from '../ui.js';
import { sectionHeaderHtml } from '../tagsSection.js';
import { groupByFlight, cutOffLine, matches, searchHtml, wireSearch, foldTitle, foldAllHtml, wireFolds, panelId } from '../flightGroups.js';
import { flightLabel } from '../../../shared/flight.js';

let el = null;
let flightId = '';
let query = '';
/** Flights folded shut (by flight id); kept while the page refreshes itself. */
const folds = new Set();
export function render(params, app) { el = app; draw(); return { destroy, refresh: draw }; }
export function destroy() { el = null; }

/** Can "Verify" run on this traveler right now? */
const toCheck = (t) => !!t.airline?.boarding_pass_no && !t.boarding_pass_verified;

function draw() {
  if (!el) return;
  const flights = S().flights;
  const flightOf = (t) => flights.find((x) => x.id === t.flight_id) || null;
  const rows = S().travelers.filter((t) => !t.legacy && (!flightId || t.flight_id === flightId)
    && matches(query, t.name, t.passport, t.nusuk_id, t.booking_ref, t.boarding_pass_no, t.airline?.boarding_pass_no))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const groups = groupByFlight(rows, flightOf);
  const keys = groups.map((g) => g.key);
  const ready = rows.filter(toCheck);
  el.innerHTML = `
    ${sectionHeaderHtml('boarding', 'Verify each boarding-pass number against airline data, flight by flight')}
    ${ready.length ? `<div class="bulk-bar"><span class="bulk-label">Bulk actions</span>
      <button type="button" class="btn btn-secondary" id="verify-all">Verify ${ready.length} with airline data${flightId || query ? ' (shown)' : ''}</button></div>` : ''}
    <div class="align-grid filter-grid">
      <select id="flt" aria-label="Flight"><option value="">All flights</option>${flightOptions(flightId)}</select>
      ${searchHtml(query, 'Search name, passport, pass no.')}
      ${foldAllHtml(folds, keys)}
    </div>
    <p class="muted fs-sm" style="margin:0 0 var(--s3)">${rows.length} traveler(s)${groups.length > 1 ? ` on ${groups.length} flights` : ''}</p>
    ${groups.map(flightCard).join('') || `<p class="muted">${query ? `No traveler matches “${esc(query)}”.` : 'No travelers yet. Import the Nusuk and airline files on Data collection.'}</p>`}`;
  el.querySelector('#flt').addEventListener('change', (e) => { flightId = e.target.value; draw(); });
  wireSearch(el, (v) => { query = v; }, draw);
  wireFolds(el, folds, keys, draw);
  el.querySelector('#verify-all')?.addEventListener('click', () => {
    const ids = ready.map((t) => t.id);
    run((s, c) => {
      let ok = 0; let flagged = 0;
      for (const id of ids) { const r = be.verifyBoardingPass(s, id, c); if (r.boarding_pass_verified) ok++; else flagged++; }
      return { ok, flagged };
    }, (r) => `${r.ok} verified, ${r.flagged} flagged for the check-in supervisor.`, draw);
  });
  el.querySelectorAll('[data-verify]').forEach((b) => b.addEventListener('click', () => run((s, c) => be.verifyBoardingPass(s, b.dataset.verify, c), (t) => (t.boarding_pass_verified ? 'Boarding pass verified.' : 'Flagged for check-in supervisor.'), draw)));
  el.querySelectorAll('[data-fix]').forEach((b) => b.addEventListener('click', () => openBoardingFix(b.dataset.fix)));
  window.lucide?.createIcons?.();
}

/** One flight's travelers: the title folds the table away; the counts stay in view. */
function flightCard(g) {
  const id = panelId('bp', g.key);
  const shut = folds.has(g.key);
  const verified = g.rows.filter((t) => t.boarding_pass_verified).length;
  const flagged = g.rows.filter((t) => !t.boarding_pass_verified && t.boarding_pass_flag).length;
  const open = g.rows.length - verified - flagged;
  return `<section class="card" style="margin-block-end:var(--s4)">
    <div class="row wrap" style="justify-content:space-between;gap:var(--s3);align-items:flex-start">
      <div><h2 class="section-title" style="margin:0">${foldTitle(folds, g.key, g.label, id)}</h2>
        ${g.cutOffAt ? `<p class="fs-sm muted" style="margin:2px 0 0">${cutOffLine(g)}</p>` : ''}</div>
      <div class="row gap-2 wrap">${chip(`${g.rows.length} traveler(s)`, 'grey')}
        ${verified ? chip(`${verified} verified`, 'green') : ''} ${flagged ? chip(`${flagged} flagged`, 'amber') : ''} ${open ? chip(`${open} not verified`, 'grey') : ''}</div>
    </div>
    <div id="${id}"${shut ? ' hidden' : ''}><div class="table-wrap"><table class="data-table"><thead><tr><th>Traveler</th><th>Flight</th><th>Boarding pass</th><th>Airline data</th><th>Status</th><th>Actions</th></tr></thead><tbody>
    ${g.rows.map((t) => `<tr><td><strong>${esc(t.name)}</strong>${t.passport ? `<div class="fs-sm muted mono">${esc(t.passport)}</div>` : ''}</td><td>${esc(flightLabel(g.flight) || '—')}</td><td class="mono">${esc(t.boarding_pass_no || '—')}</td><td class="mono">${esc(t.airline?.boarding_pass_no || 'no airline data')}</td>
        <td>${t.boarding_pass_verified ? chip('Verified', 'green') : t.boarding_pass_flag ? chip(t.boarding_pass_flag, 'amber') : chip('Not verified', 'grey')}</td>
        <td><div class="row gap-2 wrap"><button type="button" class="btn btn-secondary" data-verify="${esc(t.id)}" ${t.airline?.boarding_pass_no ? '' : 'disabled'}>Verify</button>
        ${t.boarding_pass_flag ? `<button type="button" class="btn btn-secondary" data-fix="${esc(t.id)}">Fix &amp; re-verify</button>` : ''}</div></td></tr>`).join('')}</tbody></table></div></div>
  </section>`;
}

/** Correct a boarding-pass number and check it again. @param {string} id @param {() => void} [after] */
export function openBoardingFix(id, after = draw) {
  const t = S().travelers.find((x) => x.id === id);
  const d = openDrawer({ title: `Fix boarding pass — ${t.name}`, bodyHtml: `
      <p class="fs-sm">Airline data: <span class="mono">${esc(t.airline?.boarding_pass_no)}</span></p>
      <div class="field"><label for="n">Correct number <span class="req">*</span></label><input id="n" class="mono" value="${esc(t.airline?.boarding_pass_no || '')}" /></div>
      <div class="field"><label for="why">Reason <span class="req">*</span></label><textarea id="why" rows="3"></textarea></div>`,
  footerHtml: '<button type="button" class="btn btn-primary" id="save">Save &amp; re-verify</button>' });
  d.el.querySelector('#save').addEventListener('click', () => run((s, c) => be.fixBoardingPass(s, t.id, d.el.querySelector('#n').value, d.el.querySelector('#why').value, c),
    (r) => (r.boarding_pass_verified ? 'Fixed and verified.' : 'Still does not match airline data.'), () => { closeDrawer(); after(); }));
}
