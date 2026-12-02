/**
 * Data collection — Nusuk + the airline's flight data, grouped flight-wise, Nusuk-wise or
 * area-wise (collectionDataService owns the grouping, so Ops sees the same numbers).
 *
 * Normal path:  Sync Nusuk → Import airline file → match & verify (fix / reject a mismatch).
 * Nusuk down:   Import airline file → "Verify from flight data" with a reason; the traveler is
 *               badged "Flight data only" everywhere afterwards.
 */
import { S, run, read, chip, flightOptions } from '../data.js';
import * as be from '../../../shared/services/backendService.js';
import * as cd from '../../../shared/services/collectionDataService.js';
import { esc, openDrawer, closeDrawer, toast, confirmDialog } from '../ui.js';
import { overflowHtml, mountOverflows } from '../../../shared/ui/overflow.js';

let el = null;
let flightId = '';
let view = 'flight'; // flight | nusuk | area | all

export function render(params, app) { el = app; draw(); return { destroy, refresh: draw }; }
export function destroy() { el = null; }

const VIEWS = [
  { id: 'flight', label: 'By flight' },
  { id: 'nusuk', label: 'By Nusuk source' },
  { id: 'area', label: 'By collection area' },
  { id: 'all', label: 'All travelers' },
];

const MATCH_COLOR = { matched: 'green', mismatch: 'amber', missing: 'grey' };

function stageChip(r) {
  const st = cd.STAGES[r.stage];
  return chip(st.label, st.color);
}

function sourceChip(r) {
  const color = { both: 'green', nusuk_only: 'blue', airline_only: 'amber', none: 'red' }[r.source];
  return chip(r.sourceLabel, color);
}

/** The column the current grouping already answers is dropped from the rows. */
const HIDDEN_COLUMN = { flight: 'flight', nusuk: 'source', area: 'area', all: null };

function rowsTable(rows) {
  if (!rows.length) return '<p class="fs-sm muted">No travelers in this group.</p>';
  const hide = HIDDEN_COLUMN[view];
  const col = (id, html) => (hide === id ? '' : html);
  return `<div class="table-wrap"><table class="data-table">
    <thead><tr><th>Traveler</th>${col('flight', '<th>Flight</th>')}${col('area', '<th>Collection area</th>')}${col('source', '<th>Source</th>')}<th>Data</th><th>State</th><th>Actions</th></tr></thead>
    <tbody>${rows.map((r) => {
    const t = r.traveler;
    const detail = r.match.status === 'mismatch' ? ` · ${r.match.fields.join(', ')}`
      : r.match.status === 'missing' ? ` · not in ${r.match.missing_from}` : '';
    return `<tr><td><strong>${esc(t.name)}</strong>
        <div class="fs-xs muted">${esc(t.nusuk_id || t.booking_ref || t.id)} · ${esc(t.passport || '—')}${r.bags ? ` · ${r.bags} bag(s)` : ''}</div></td>
      ${col('flight', `<td style="white-space:nowrap">${esc(r.flightCode || '—')}</td>`)}
      ${col('area', `<td>${r.areaName ? esc(r.areaName) : chip('Unmapped', 'red')}</td>`)}
      ${col('source', `<td>${sourceChip(r)}</td>`)}
      <td>${chip(r.match.status + detail, MATCH_COLOR[r.match.status])}${t.data_rejected ? ` ${chip('Rejected', 'red')}` : ''}</td>
      <td>${stageChip(r)}${r.verifiedSource === 'airline_only' ? ` ${chip('Flight data only', 'amber')}` : ''}</td>
      <td><div class="row gap-2 wrap" style="align-items:center">
        ${mainActionHtml(rowActions(r, t).main)}
        <span class="row-actions">${overflowHtml({ label: `More actions for ${t.name}`, items: rowActions(r, t).rest })}</span>
      </div></td></tr>`;
  }).join('')}</tbody></table></div>`;
}

function groupCounts(g) {
  const s = g.stages;
  return [
    chip(`${g.travelers} traveler(s)`, 'grey'),
    s.verified ? chip(`${s.verified} verified`, 'green') : '',
    s.to_verify ? chip(`${s.to_verify} to verify`, 'blue') : '',
    s.mismatch ? chip(`${s.mismatch} mismatch`, 'amber') : '',
    s.flight_data_only ? chip(`${s.flight_data_only} flight data only`, 'amber') : '',
    s.awaiting_nusuk ? chip(`${s.awaiting_nusuk} awaiting Nusuk`, 'grey') : '',
    s.awaiting_airline ? chip(`${s.awaiting_airline} awaiting flight data`, 'grey') : '',
    s.recheck ? chip(`${s.recheck} to re-check`, 'amber') : '',
    s.rejected ? chip(`${s.rejected} rejected`, 'red') : '',
    g.unmapped ? chip(`${g.unmapped} unmapped`, 'red') : '',
  ].filter(Boolean).join(' ');
}

function groupCard(g, sub = '') {
  return `<section class="card" style="margin-block-end:var(--s4)">
    <div class="row wrap" style="justify-content:space-between;gap:var(--s3);align-items:flex-start">
      <div><h2 class="section-title" style="margin:0">${esc(g.label)}</h2>
        ${sub ? `<p class="fs-sm muted" style="margin:2px 0 0">${sub}</p>` : ''}</div>
      <div class="row gap-2 wrap">${groupCounts(g)}</div>
    </div>
    ${rowsTable(g.rows)}
  </section>`;
}

function banner(n) {
  return n.ok
    ? `<div class="card" style="margin-block-end:var(--s4);border-inline-start:4px solid var(--success)">
        <strong>Nusuk connected</strong> <span class="fs-sm muted">(${esc(n.mode)}) — ${esc(n.note)}</span>
        <div class="fs-sm muted">Travelers are matched against Nusuk before they are verified.</div></div>`
    : `<div class="card" style="margin-block-end:var(--s4);border-inline-start:4px solid var(--danger)">
        <strong>Nusuk is not answering</strong> <span class="fs-sm muted">— ${esc(n.note)}</span>
        <div class="fs-sm">Collect from the airline's flight data only: import the airline file, then
        <em>Verify from flight data</em> (a reason is required and Operations is notified).</div></div>`;
}

function tiles(sum) {
  const t = (n, label, tone = '') => `<div class="tile ${tone}"><span class="n">${n}</span><span class="l">${esc(label)}</span></div>`;
  return `<div class="kpi-grid">
    ${t(sum.travelers, 'Travelers')}
    ${t(sum.verified, 'Verified', sum.verified ? 'ok' : '')}
    ${t(sum.stages.to_verify, 'To verify', sum.stages.to_verify ? 'warn' : 'ok')}
    ${t(sum.stages.mismatch, 'Mismatch', sum.stages.mismatch ? 'warn' : 'ok')}
    ${t(sum.stages.flight_data_only + sum.airlineOnlyVerified, 'Flight data only', (sum.stages.flight_data_only + sum.airlineOnlyVerified) ? 'warn' : 'ok')}
    ${t(sum.unmapped, 'Unmapped address', sum.unmapped ? 'bad' : 'ok')}
  </div>`;
}

function draw() {
  if (!el) return;
  const filters = { flightId: flightId || null };
  const sum = read((s, u) => cd.collectionSummary(s, u, filters));
  if (!sum) return;
  const groups = view === 'flight' ? read((s, u) => cd.byFlight(s, u, filters), [])
    : view === 'nusuk' ? read((s, u) => cd.byNusuk(s, u, filters), [])
      : view === 'area' ? read((s, u) => cd.byArea(s, u, filters), [])
        : null;
  const unmapped = be.unmappedAddresses(S());
  const fallbackWaiting = sum.stages.flight_data_only;

  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Data collection</h1>
      <p class="page-subtitle">Nusuk + the airline's flight data → matched, mismatch, or flight data only</p></div></div>
    ${banner(sum.nusuk)}
    ${tiles(sum)}
    <div class="action-bar">
      <button type="button" class="btn btn-primary" id="sync">Sync Nusuk</button>
      <span class="action-alt"><button type="button" class="btn" id="import">Import airline file</button></span>
    </div>
    ${sum.stages.to_verify || fallbackWaiting ? `<div class="bulk-bar">
      <span class="bulk-label">Bulk actions</span>
      ${sum.stages.to_verify ? `<button type="button" class="btn btn-secondary" id="verify-all">Verify all ${sum.stages.to_verify} matched</button>` : ''}
      ${fallbackWaiting ? `<button type="button" class="btn btn-secondary" id="verify-fd">Verify ${fallbackWaiting} from flight data</button>` : ''}
    </div>` : ''}
    <div class="toolbar">
      <select id="flt" aria-label="Flight" style="max-width:260px"><option value="">All flights</option>${flightOptions(flightId)}</select>
      <select id="view" aria-label="Group by" style="max-width:220px">${VIEWS.map((v) => `<option value="${v.id}" ${v.id === view ? 'selected' : ''}>${v.label}</option>`).join('')}</select>
    </div>
    ${unmapped.length ? `<div class="card" style="margin-block-end:var(--s5)"><h2 class="section-title">Unmapped address <span class="chip chip-red">${unmapped.length}</span></h2>
      <p class="fs-sm muted">Every traveler needs a residence linked to a collection area before collection can be booked.</p>
      <ul class="stack gap-2">${unmapped.map((u) => `<li class="row" style="justify-content:space-between;gap:var(--s3);flex-wrap:wrap"><span><strong>${esc(u.traveler.name)}</strong> · ${esc(u.flight)} · ${u.residence ? `${esc(u.residence.building)}, ${esc(u.residence.district)}` : 'no residence'}</span>
        <span class="row gap-2"><select data-area="${esc(u.traveler.id)}">${S().collectionAreas.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select><button type="button" class="btn btn-secondary" data-map="${esc(u.traveler.id)}">Link area</button></span></li>`).join('')}</ul></div>` : ''}
    ${groups
    ? (groups.length ? groups.map((g) => groupCard(g, groupSub(g))).join('') : '<p class="muted">No travelers.</p>')
    : groupCard({ label: 'All travelers', rows: read((s, u) => cd.collectionRows(s, u, filters), []) || [], ...sum })}`;

  el.querySelector('#flt').addEventListener('change', (e) => { flightId = e.target.value; draw(); });
  el.querySelector('#view').addEventListener('change', (e) => { view = e.target.value; draw(); });
  el.querySelector('#sync').addEventListener('click', () => run((s, c) => be.syncNusuk(s, c), (r) => `Nusuk: ${r.checked} checked, ${r.created} new, ${r.updated} updated.`, draw));
  el.querySelector('#verify-all')?.addEventListener('click', async () => {
    const n = sum.stages.to_verify;
    if (!(await confirmDialog({
      title: `Verify all ${n} matched traveler(s)?`,
      body: 'Each one\u2019s bags advance to "Data Verified" and are issued an internal label. This cannot be undone from here.',
      confirmLabel: `Verify all ${n}`,
    }))) return;
    run((s, c) => be.verifyAllMatched(s, flightId || null, c), (r) => `${r.verified} traveler(s) verified.`, draw);
  });
  el.querySelector('#import').addEventListener('click', openImport);
  el.querySelector('#verify-fd')?.addEventListener('click', () => openFlightDataBulk(fallbackWaiting));
  el.querySelectorAll('[data-verify]').forEach((b) => b.addEventListener('click', () => run((s, c) => be.matchAndVerify(s, b.dataset.verify, c), (r) => `Verified — ${r.bagsVerified} bag(s) now "Data Verified".`, draw)));
  el.querySelectorAll('[data-fix]').forEach((b) => b.addEventListener('click', () => openFix(b.dataset.fix)));
  el.querySelectorAll('[data-flightdata]').forEach((b) => b.addEventListener('click', () => openFlightData(b.dataset.flightdata)));
  el.querySelectorAll('[data-reject]').forEach((b) => b.addEventListener('click', () => openReject(b.dataset.reject)));
  el.querySelectorAll('[data-map]').forEach((b) => b.addEventListener('click', () => {
    const area = el.querySelector(`[data-area="${b.dataset.map}"]`).value;
    run((s, c) => be.mapResidence(s, b.dataset.map, area, c), 'Address linked to the collection area.', draw);
  }));
  mountOverflows(el);
}

/**
 * Split a row's applicable actions into the one it is asking for and the rest.
 *
 * `main` is the first that applies, in the order the desk works them; everything else that
 * applies goes behind the row's ⋯ — never dropped, because a mismatch can also be verifiable
 * from flight data and the row must offer both. Reject is always last, and always in the menu.
 * A table of 14 rows used to render 14 primary buttons.
 */
function rowActions(r, t) {
  const avail = [];
  if (r.canVerify) avail.push({ label: 'Match & verify', data: { verify: t.id }, iconName: 'badge-check' });
  if (r.stage === 'mismatch' || r.stage === 'recheck') avail.push({ label: 'Fix the mismatch', data: { fix: t.id }, iconName: 'pencil' });
  if (r.canVerifyFromFlightData) avail.push({ label: 'Verify from flight data', data: { flightdata: t.id }, iconName: 'database' });
  const rest = avail.slice(1);
  if (!t.data_verified && !t.data_rejected) rest.push({ label: 'Reject & notify Ops', data: { reject: t.id }, iconName: 'ban', danger: true });
  return { main: avail[0] || null, rest };
}

/** The row's one visible button, carrying whatever `data-*` attribute the view already wires. */
function mainActionHtml(main) {
  if (!main) return '';
  const [[k, v]] = Object.entries(main.data);
  return `<button type="button" class="btn btn-secondary" data-${esc(k)}="${esc(v)}">${esc(main.label)}</button>`;
}

function groupSub(g) {
  if (g.what) return esc(g.what);
  if (g.cutOffAt) return `Cut-off ${esc(new Date(g.cutOffAt).toLocaleString())}${g.flightStatus ? ` · ${esc(g.flightStatus)}` : ''}`;
  if (g.flights) return g.flights.map((f) => `${esc(f.label)}: ${f.verified}/${f.travelers} verified`).join(' · ');
  return '';
}

function openImport() {
  const d = openDrawer({ title: 'Import airline file', bodyHtml: `
    <p class="fs-sm muted">CSV columns: <span class="mono">booking_ref, passport, name, flight, boarding_pass_no</span>. Leave empty to use the simulated airline feed.</p>
    <div class="field"><label for="f">File</label><input id="f" type="file" accept=".csv,text/csv" /></div>
    <div class="field"><label for="t">…or paste CSV</label><textarea id="t" class="mono-area"></textarea></div>`,
    footerHtml: '<button type="button" class="btn btn-secondary" id="feed">Use simulated airline feed</button><button type="button" class="btn btn-primary" id="go">Import</button>' });
  d.el.querySelector('#f').addEventListener('change', async (e) => { const f = e.target.files[0]; if (f) d.el.querySelector('#t').value = await f.text(); });
  const go = (csv) => run((s, c) => be.importAirlineFile(s, csv, c), (r) => `Airline data: ${r.rows} rows (${r.created} new).`, () => { closeDrawer(); draw(); });
  d.el.querySelector('#feed').addEventListener('click', () => go(''));
  d.el.querySelector('#go').addEventListener('click', () => { const v = d.el.querySelector('#t').value; if (!v.trim()) { toast('Choose a file, paste CSV or use the simulated feed.', 'error'); return; } go(v); });
}

function openFix(id) {
  const t = S().travelers.find((x) => x.id === id);
  const m = be.matchStatus(t);
  const d = openDrawer({ title: `Fix mismatch — ${t.name}`, bodyHtml: `
    ${m.fields.map((f) => `<fieldset class="card" style="margin-block-end:var(--s3)"><legend class="fw-semibold">${esc(f)}</legend>
      ${['nusuk', 'airline'].map((src) => `<label class="row gap-2" style="padding:6px 0"><input type="radio" name="c-${f}" value="${src}" /> <span><strong>${src === 'nusuk' ? 'Nusuk' : 'Airline'}:</strong> ${esc(f === 'flight' ? t[src].flight_code : t[src][f])}</span></label>`).join('')}</fieldset>`).join('')}
    <div class="field"><label for="why">Reason <span class="req">*</span></label><textarea id="why" rows="3"></textarea></div>`,
    footerHtml: '<button type="button" class="btn btn-primary" id="save">Apply fix</button>' });
  d.el.querySelector('#save').addEventListener('click', () => {
    const choices = Object.fromEntries(m.fields.map((f) => [f, d.el.querySelector(`input[name="c-${f}"]:checked`)?.value]));
    run((s, c) => be.fixMismatch(s, id, choices, d.el.querySelector('#why').value, c), 'Mismatch fixed — you can now match & verify.', () => { closeDrawer(); draw(); });
  });
}

function openFlightData(id) {
  const t = S().travelers.find((x) => x.id === id);
  const d = openDrawer({ title: `Verify from flight data — ${t.name}`, bodyHtml: `
    <p class="fs-sm">Nusuk has no record for this traveler and is not answering, so only the airline's flight data is available:</p>
    <ul class="fs-sm stack gap-1">
      <li>Name: <strong>${esc(t.airline?.name || '—')}</strong></li>
      <li>Passport: <strong>${esc(t.airline?.passport || '—')}</strong></li>
      <li>Flight: <strong>${esc(t.airline?.flight_code || '—')}</strong></li>
      <li>Booking ref: <strong>${esc(t.booking_ref || '—')}</strong></li>
    </ul>
    <p class="fs-sm muted">The traveler stays badged “Flight data only” until Nusuk confirms them. Operations is notified.</p>
    <div class="field"><label for="why">Reason <span class="req">*</span></label><textarea id="why" rows="3" placeholder="Nusuk unavailable — verified against the airline manifest"></textarea></div>`,
    footerHtml: '<button type="button" class="btn btn-primary" id="go">Verify from flight data</button>' });
  d.el.querySelector('#go').addEventListener('click', () => run(
    (s, c) => cd.verifyFromFlightData(s, id, d.el.querySelector('#why').value, c),
    (r) => (r.bagsVerified ? `Verified from flight data — ${r.bagsVerified} bag(s) now "Data Verified".` : 'Verified from flight data — no bags declared yet.'), () => { closeDrawer(); draw(); }));
}

function openFlightDataBulk(n) {
  const d = openDrawer({ title: `Verify ${n} traveler(s) from flight data`, bodyHtml: `
    <p class="fs-sm">Every traveler the airline's flight data holds that Nusuk has never returned${flightId ? ' on this flight' : ''}. One reason covers the batch — it is the outage being recorded.</p>
    <div class="field"><label for="why">Reason <span class="req">*</span></label><textarea id="why" rows="3" placeholder="Nusuk outage — verified against the airline manifest"></textarea></div>`,
    footerHtml: '<button type="button" class="btn btn-primary" id="go">Verify from flight data</button>' });
  d.el.querySelector('#go').addEventListener('click', () => run(
    (s, c) => cd.verifyAllFromFlightData(s, { flightId: flightId || null }, d.el.querySelector('#why').value, c),
    (r) => `${r.verified} traveler(s) verified from flight data${r.bags ? ` — ${r.bags} bag(s) now "Data Verified"` : ''}.`, () => { closeDrawer(); draw(); }));
}

function openReject(id) {
  const t = S().travelers.find((x) => x.id === id);
  const d = openDrawer({ title: `Reject — ${t.name}`, bodyHtml: '<div class="field"><label for="n">Note to Operations <span class="req">*</span></label><textarea id="n" rows="4"></textarea></div>',
    footerHtml: '<button type="button" class="btn btn-danger" id="rej">Reject &amp; notify Ops</button>' });
  d.el.querySelector('#rej').addEventListener('click', () => run((s, c) => be.rejectTraveler(s, id, d.el.querySelector('#n').value, c), 'Rejected — Ops notified.', () => { closeDrawer(); draw(); }));
}
