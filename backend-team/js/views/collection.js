/**
 * Data collection — Nusuk + the airline's flight data, grouped flight-wise, airline-wise,
 * Nusuk-wise or area-wise (collectionDataService owns the grouping, so Ops and Admin see the
 * same numbers).
 *
 * Normal path:  Sync Nusuk → Import airline file → match & verify (fix / reject a mismatch).
 * Nusuk down:   Import airline file → "Verify from flight data" with a reason; the traveler is
 *               badged "Flight data only" everywhere afterwards.
 *
 * Any row opens a detail drawer: what Nusuk returned beside what the airline company's flight
 * data holds, field by field, against that airline's policy and the traveler's bags and tags.
 */
import { sampleRecordsOn } from '../../../shared/sample.js';
import { S, run, read, chip, flightOptions } from '../data.js';
import * as be from '../../../shared/services/backendService.js';
import * as cd from '../../../shared/services/collectionDataService.js';
import { whereIsIt } from '../../../shared/services/securityCheckService.js';
import { photosHtml, wirePhotos } from '../../../shared/ui/itemPhotos.js';
import { esc, fmtDateTime, openDrawer, closeDrawer, toast, confirmDialog } from '../ui.js';
import { overflowHtml, mountOverflows } from '../../../shared/ui/overflow.js';
import { foldTitle, foldAllHtml, wireFolds, panelId } from '../flightGroups.js';
import { flightLabel, sourceFlightLabel } from '../../../shared/flight.js';

let el = null;
let flightId = '';
let airlineCode = '';
let view = 'flight'; // flight | airline | nusuk | area | all
/** Groups folded shut, as `view|key`; kept while the page polls and redraws. */
const collapsed = new Set();
const foldKey = (g) => `${view}|${g.key ?? g.label}`;

export function render(params, app) { el = app; draw(); return { destroy, refresh: draw }; }
export function destroy() { el = null; }

const VIEWS = [
  { id: 'flight', label: 'By flight' },
  { id: 'airline', label: 'By airline' },
  { id: 'nusuk', label: 'By Nusuk source' },
  { id: 'area', label: 'By collection area' },
  { id: 'all', label: 'All travelers' },
];

const MATCH_COLOR = { matched: 'green', mismatch: 'amber', missing: 'grey' };
const SOURCE_LABEL = { nusuk: 'Nusuk', airline: 'Airline', mission: 'Hajj Mission' };

function stageChip(r) {
  const st = cd.STAGES[r.stage];
  return chip(st.label, st.color);
}

function sourceChip(r) {
  const color = { both: 'green', nusuk_only: 'blue', airline_only: 'amber', none: 'red' }[r.source];
  return chip(r.sourceLabel, color);
}

/** The columns the current grouping (or filter) already answers are dropped from the rows. */
const HIDDEN_COLUMNS = { flight: ['flight'], airline: ['airline'], nusuk: ['source'], area: ['area'], all: [] };

/** Which columns this render drops: what the grouping answers, plus what a filter has pinned. */
function hiddenColumns() {
  const hide = [...(HIDDEN_COLUMNS[view] || [])];
  if (flightId) hide.push('flight');
  if (airlineCode) hide.push('airline');
  return hide;
}

function rowsTable(rows) {
  if (!rows.length) return '<p class="fs-sm muted">No travelers in this group.</p>';
  const hide = hiddenColumns();
  const col = (id, html) => (hide.includes(id) ? '' : html);
  return `<div class="table-wrap"><table class="data-table">
    <thead><tr><th>Traveler</th>${col('flight', '<th>Flight</th>')}${col('airline', '<th>Airline</th>')}${col('area', '<th>Collection area</th>')}${col('source', '<th>Source</th>')}<th>Data</th><th>State</th><th>Actions</th></tr></thead>
    <tbody>${rows.map((r) => {
    const t = r.traveler;
    const detail = r.match.status === 'mismatch' ? ` · ${r.match.fields.join(', ')}`
      : r.match.status === 'missing' ? ` · not in ${r.match.missing_from}` : '';
    return `<tr><td><strong>${esc(t.name)}</strong>
        <div class="fs-xs muted">${esc(t.nusuk_id || t.booking_ref || t.id)} · ${esc(t.passport || '—')}${r.bags ? ` · ${r.bags} bag(s)` : ''}</div></td>
      ${col('flight', `<td style="white-space:nowrap">${esc(r.flightCode || '—')}</td>`)}
      ${col('airline', `<td style="white-space:nowrap">${r.airlineCode ? `<span class="mono">${esc(r.airlineCode)}</span>${r.airline ? '' : ` ${chip('no policy', 'red')}`}` : chip('No airline', 'grey')}</td>`)}
      ${col('area', `<td>${r.areaName ? esc(r.areaName) : chip('Unmapped', 'red')}</td>`)}
      ${col('source', `<td>${sourceChip(r)}</td>`)}
      <td>${chip(r.match.status + detail, MATCH_COLOR[r.match.status])}${t.data_rejected ? ` ${chip('Rejected', 'red')}` : ''}</td>
      <td>${stageChip(r)}${r.verifiedSource === 'airline_only' ? ` ${chip('Flight data only', 'amber')}` : ''}${r.bagsToTag ? ` ${chip(`${r.bagsToTag} bag(s) to tag`, 'blue')}` : ''}${r.canOpenCollection ? ` ${chip('No collection yet', 'amber')}` : ''}${r.noCollectionReason ? ` ${chip(`No bags yet — ${r.noCollectionReason}`, 'amber')}` : ''}</td>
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
    g.bagsToTag ? chip(`${g.bagsToTag} bag(s) to tag`, 'blue') : '',
    s.mismatch ? chip(`${s.mismatch} mismatch`, 'amber') : '',
    s.flight_data_only ? chip(`${s.flight_data_only} flight data only`, 'amber') : '',
    s.awaiting_nusuk ? chip(`${s.awaiting_nusuk} awaiting Nusuk`, 'grey') : '',
    s.awaiting_airline ? chip(`${s.awaiting_airline} awaiting flight data`, 'grey') : '',
    s.recheck ? chip(`${s.recheck} to re-check`, 'amber') : '',
    s.rejected ? chip(`${s.rejected} rejected`, 'red') : '',
    g.unmapped ? chip(`${g.unmapped} unmapped`, 'red') : '',
  ].filter(Boolean).join(' ');
}

/** One group as a card. With `foldable`, the title folds the traveler table away; the counts stay in view. */
function groupCard(g, sub = '', foldable = false) {
  const k = foldKey(g);
  const shut = foldable && collapsed.has(k);
  const tableId = panelId('grp', k);
  const title = foldTitle(foldable ? collapsed : null, k, g.label, tableId);
  return `<section class="card${shut ? ' is-collapsed' : ''}" style="margin-block-end:var(--s4)">
    <div class="row wrap" style="justify-content:space-between;gap:var(--s3);align-items:flex-start">
      <div><h2 class="section-title" style="margin:0">${title}</h2>
        ${sub ? `<p class="fs-sm muted" style="margin:2px 0 0">${sub}</p>` : ''}</div>
      <div class="row gap-2 wrap">${g.policy ? policyChips(g) : ''}${groupCounts(g)}</div>
    </div>
    <div id="${tableId}"${shut ? ' hidden' : ''}>${rowsTable(g.rows)}</div>
  </section>`;
}

/** An airline group's policy, as chips: what its travelers' bags are actually held to. */
function policyChips(g) {
  const p = g.policy;
  return [
    chip(`${p.bags_allowed}${p.extra_bags_max ? `+${p.extra_bags_max}` : ''} bag(s) · ${p.max_bag_weight_kg} kg`, 'blue'),
    chip(`BTIC ${p.btic_codes.length ? p.btic_codes.join(', ') : 'none'}`, p.btic_codes.length ? 'grey' : 'red'),
    chip(`Feed ${g.feedStatus}`, g.feedStatus === 'Connected' ? 'green' : 'grey'),
  ].join(' ') + ' ';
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
  const filters = { flightId: flightId || null, airlineCode: airlineCode || null };
  const sum = read((s, u) => cd.collectionSummary(s, u, filters));
  if (!sum) return;
  const groups = view === 'flight' ? read((s, u) => cd.byFlight(s, u, filters), [])
    : view === 'airline' ? read((s, u) => cd.byAirline(s, u, filters), [])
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
    <div class="align-grid import-bar" role="group" aria-label="Import data">
      <button type="button" class="btn btn-secondary" id="sync">${sampleRecordsOn() ? 'Sync Nusuk' : 'Import Nusuk file'}</button>
      <button type="button" class="btn btn-secondary" id="sync-mission">${sampleRecordsOn() ? 'Sync Hajj Mission' : 'Import Hajj Mission file'}</button>
      <button type="button" class="btn btn-secondary" id="import">Import airline file</button>
    </div>
    ${sum.matchedToVerify || fallbackWaiting || sum.bagsToTag || sum.collectionsToOpen ? `<div class="bulk-bar">
      <span class="bulk-label">Bulk actions</span>
      ${sum.matchedToVerify ? `<button type="button" class="btn btn-secondary" id="verify-all">Verify all ${sum.matchedToVerify} matched</button>` : ''}
      ${sum.bagsToTag ? `<button type="button" class="btn btn-secondary" id="tag-booked">Tag ${sum.bagsToTag} bag(s) added since verifying</button>` : ''}
      ${sum.collectionsToOpen ? `<button type="button" class="btn btn-secondary" id="open-collections">Arrange ${sum.collectionsToOpen} missing collection(s)</button>` : ''}
      ${fallbackWaiting ? `<button type="button" class="btn btn-secondary" id="verify-fd">Verify ${fallbackWaiting} from flight data</button>` : ''}
    </div>` : ''}
    <div class="align-grid">
      <select id="air" aria-label="Airline"><option value="">All airlines</option>${airlineOptions()}</select>
      <select id="flt" aria-label="Flight"><option value="">All flights</option>${flightOptions(flightId)}</select>
      <select id="view" aria-label="Group by">${VIEWS.map((v) => `<option value="${v.id}" ${v.id === view ? 'selected' : ''}>${v.label}</option>`).join('')}</select>
      ${groups ? foldAllHtml(collapsed, groups.map(foldKey)) : ''}
    </div>
    ${unmapped.length ? `<div class="card" style="margin-block-end:var(--s5)"><h2 class="section-title">Unmapped address <span class="chip chip-red">${unmapped.length}</span></h2>
      <p class="fs-sm muted">Every traveler needs a residence linked to a collection area before their bags can be collected.</p>
      <ul class="stack gap-2">${unmapped.map((u) => `<li class="row" style="justify-content:space-between;gap:var(--s3);flex-wrap:wrap"><span><strong>${esc(u.traveler.name)}</strong> · ${esc(u.flight)} · ${u.residence ? `${esc(u.residence.building)}, ${esc(u.residence.district)}` : 'no residence'}</span>
        <span class="row gap-2"><select data-area="${esc(u.traveler.id)}">${S().collectionAreas.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select><button type="button" class="btn btn-secondary" data-map="${esc(u.traveler.id)}">Link area</button></span></li>`).join('')}</ul></div>` : ''}
    ${groups
    ? (groups.length ? groups.map((g) => groupCard(g, groupSub(g), true)).join('') : '<p class="muted">No travelers.</p>')
    : groupCard({ label: 'All travelers', rows: read((s, u) => cd.collectionRows(s, u, filters), []) || [], ...sum })}`;

  el.querySelector('#flt').addEventListener('change', (e) => { flightId = e.target.value; draw(); });
  el.querySelector('#air').addEventListener('change', (e) => {
    airlineCode = e.target.value;
    // A flight belongs to one airline: keep the flight filter only while it still belongs to this one.
    const f = S().flights.find((x) => x.id === flightId);
    if (airlineCode && f && f.airline_code !== airlineCode) flightId = '';
    draw();
  });
  el.querySelector('#view').addEventListener('change', (e) => { view = e.target.value; draw(); });
  wireFolds(el, collapsed, (groups || []).map(foldKey), draw);
  el.querySelector('#sync').addEventListener('click', () => {
    if (!sampleRecordsOn()) { openUpload('nusuk'); return; }
    run((s, c) => be.syncNusuk(s, c), (r) => `Nusuk: ${r.checked} checked, ${r.created} new, ${r.updated} updated.`, draw);
  });
  el.querySelector('#sync-mission').addEventListener('click', () => {
    if (!sampleRecordsOn()) { openUpload('mission'); return; }
    run((s, c) => be.syncHajjMission(s, c),
      (r) => `Hajj Mission: ${r.checked} checked, ${r.created} new, ${r.updated} updated${r.unmatched ? `, ${r.unmatched} not on any traveler` : ''}.`, draw);
  });
  el.querySelector('#verify-all')?.addEventListener('click', async () => {
    const n = sum.matchedToVerify;
    if (!(await confirmDialog({
      title: `Verify all ${n} matched traveler(s)?`,
      body: 'Each one gets a residence collection with the number of bags their airline allows, and those bags are given their airline tags. This cannot be undone from here.',
      confirmLabel: `Verify all ${n}`,
    }))) return;
    run((s, c) => cd.verifyAllMatched(s, filters, c), (r) => `${r.verified} traveler(s) verified.${r.withoutBags ? ` ${r.withoutBags} of them have no bags yet — the row says why.` : ''}`, draw);
  });
  el.querySelector('#tag-booked')?.addEventListener('click', async () => {
    const n = sum.bagsToTag;
    if (!(await confirmDialog({
      title: `Tag ${n} bag(s) added since verifying?`,
      body: 'These bags were added after their traveler was verified, so they are still "Declared". They advance to "Data Verified" and are tagged, ready for check-in.',
      confirmLabel: `Tag ${n} bag(s)`,
    }))) return;
    run((s, c) => cd.tagLateBookedBags(s, filters, c), (r) => `${r.bags} bag(s) tagged across ${r.travelers} traveler(s).`, draw);
  });
  el.querySelector('#open-collections')?.addEventListener('click', async () => {
    const n = sum.collectionsToOpen;
    if (!(await confirmDialog({
      title: `Arrange ${n} missing collection(s)?`,
      body: 'These travelers are verified but have no collection. Each gets one, with the number of bags their airline allows, tagged and ready for check-in.',
      confirmLabel: `Arrange ${n}`,
    }))) return;
    run((s, c) => cd.openMissingCollections(s, filters, c), (r) => `${r.travelers} collection(s) arranged, ${r.bags} bag(s).`, draw);
  });
  el.querySelector('#import').addEventListener('click', openImport);
  el.querySelector('#verify-fd')?.addEventListener('click', () => openFlightDataBulk(fallbackWaiting));
  el.querySelectorAll('[data-verify]').forEach((b) => b.addEventListener('click', () => run((s, c) => be.matchAndVerify(s, b.dataset.verify, c), (r) => (r.collectionBlocked ? `Verified — no bags yet. ${r.collectionBlocked}` : `Verified — collection arranged, ${r.bagsVerified} bag(s).`), draw)));
  el.querySelectorAll('[data-fix]').forEach((b) => b.addEventListener('click', () => openFix(b.dataset.fix)));
  el.querySelectorAll('[data-flightdata]').forEach((b) => b.addEventListener('click', () => openFlightData(b.dataset.flightdata)));
  el.querySelectorAll('[data-reject]').forEach((b) => b.addEventListener('click', () => openReject(b.dataset.reject)));
  el.querySelectorAll('[data-detail]').forEach((b) => b.addEventListener('click', () => openDetail(b.dataset.detail)));
  el.querySelectorAll('[data-map]').forEach((b) => b.addEventListener('click', () => {
    const area = el.querySelector(`[data-area="${b.dataset.map}"]`).value;
    run((s, c) => be.mapResidence(s, b.dataset.map, area, c), 'Address linked to the collection area.', draw);
  }));
  window.lucide?.createIcons?.();
  mountOverflows(el);
}

/** Every airline the policy table holds, plus any code the travelers carry that it does not. */
function airlineOptions() {
  const codes = [...new Set([
    ...S().airlines.map((a) => a.code),
    ...(read((s, u) => cd.byAirline(s, u), []) || []).map((g) => g.code).filter(Boolean),
  ])].sort();
  return codes.map((code) => {
    const a = S().airlines.find((x) => x.code === code);
    return `<option value="${esc(code)}" ${code === airlineCode ? 'selected' : ''}>${esc(code)}${a ? ` — ${esc(a.name)}` : ' — no policy'}</option>`;
  }).join('');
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
  // A verified traveler keeps this action while bags added after the verdict wait at "Declared":
  // same call, but it is the bags it is asking for now, so the button says so.
  if (r.canVerify) avail.push({ label: r.bagsToTag ? `Verify & tag ${r.bagsToTag} new bag(s)` : r.canOpenCollection ? 'Arrange collection' : 'Match & verify', data: { verify: t.id }, iconName: 'badge-check' });
  if (r.stage === 'mismatch' || r.stage === 'recheck') avail.push({ label: 'Fix the mismatch', data: { fix: t.id }, iconName: 'pencil' });
  if (r.canVerifyFromFlightData) avail.push({ label: 'Verify from flight data', data: { flightdata: t.id }, iconName: 'database' });
  const rest = avail.slice(1);
  // Always openable: the airline's own record for this traveler is the thing the desk checks against.
  rest.push({ label: 'Traveler details', data: { detail: t.id }, iconName: 'user-search' });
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
  if (g.code !== undefined && !g.known) {
    return g.code
      ? `This airline has no policy row, so no tag of its can validate — add <span class="mono">${esc(g.code)}</span> under System Admin → Airline policy.`
      : 'Neither the flight nor the airline record names an airline for these travelers.';
  }
  if (g.flights) return g.flights.map((f) => `${esc(f.label)}: ${f.verified}/${f.travelers} verified`).join(' · ');
  return '';
}

/** What Match & verify did: bags are tagged and ready for check-in, with no separate tag step. */
function verifiedMessage(r) {
  if (r.tagMode === 'none') return 'Verified — these bags already have their tags.';
  if (r.tagMode === 'waiting') return `Verified — ${r.waiting} bag(s) are waiting for an airline tag (Ops told). See Tags.`;
  const base = `Verified — ${r.tagged} bag(s) tagged with airline tags and ready for check-in. See them on Tags.`;
  return r.waiting ? `${base} ${r.waiting} bag(s) are still waiting for an airline tag.` : base;
}

/** What an upload did about flights: the ones it created, and any it could not. */
const flightNote = (r) => `${r.flights_created?.length ? ` Flight ${r.flights_created.join(', ')} created — the cut-off is a guess until Ops sets the real one.` : ''}${r.unscheduled?.length ? ` Not in the flight schedule yet: ${r.unscheduled.join(', ')}. Those pilgrims wait until Ops uploads it (Ops has been told).` : ''}${r.moved?.length ? ` ${r.moved.length} pilgrim(s) moved to their new flight date: verify them again.` : ''}${r.stuck?.length ? ` ${r.stuck.length} pilgrim(s) stay on their first flight, their collection had started: ${r.stuck.join(', ')}. Ops has been told.` : ''}${r.unknown_airlines?.length ? ` No flight made for airline ${r.unknown_airlines.join(', ')}: add it in Admin → Airline policy.` : ''}`;

/** The three files a traveler is checked against. */
const UPLOADS = {
  nusuk: {
    title: 'Import Nusuk file', columns: ['nusuk_id', 'name', 'passport', 'flight', 'flight_date', 'building', 'flat_no', 'street', 'district', 'phone', 'landmark'],
    note: 'The first four are required. flight_date (YYYY-MM-DD) is the day the flight leaves; it is needed when the same flight number flies on more than one date. The district links the address to a collection area.',
    send: (s, csv, c) => be.importNusukFile(s, csv, c),
    done: (r) => `Nusuk: ${r.rows} rows (${r.created} new).${flightNote(r)}`,
  },
  airline: {
    title: 'Import airline file', columns: ['booking_ref', 'passport', 'name', 'flight', 'flight_date', 'boarding_pass_no'],
    note: 'flight_date (YYYY-MM-DD) is the day the flight leaves; it is needed when the same flight number flies on more than one date.',
    send: (s, csv, c) => be.importAirlineFile(s, csv, c),
    done: (r) => `Airline data: ${r.rows} rows (${r.created} new).${flightNote(r)}`,
  },
  mission: {
    title: 'Import Hajj Mission file', columns: ['passport', 'name', 'group_no'],
    note: 'Passport and name are required.',
    send: (s, csv, c) => be.importHajjMissionFile(s, csv, c),
    done: (r) => `Hajj Mission: ${r.rows} rows, ${r.created} new${r.unmatched ? `, ${r.unmatched} not on any traveler` : ''}.`,
  },
};

function openImport() { openUpload('airline'); }

function openUpload(kind) {
  const u = UPLOADS[kind];
  const feed = kind === 'airline' && sampleRecordsOn();
  const blank = `data:text/csv;charset=utf-8,${encodeURIComponent(`${u.columns.join(',')}\r\n`)}`;
  const d = openDrawer({ title: u.title, bodyHtml: `
    <p class="fs-sm muted">CSV columns: <span class="mono">${u.columns.join(', ')}</span>. ${u.note}${feed ? ' Leave empty to use the simulated airline feed.' : ''}</p>
    <p class="fs-sm"><a href="${blank}" download="${kind}.csv">Download a blank file</a>, fill it in (Excel can save it as CSV) and choose it below.</p>
    <div class="field"><label for="f">File</label><input id="f" type="file" accept=".csv,text/csv" /></div>
    <div class="field"><label for="t">…or paste CSV</label><textarea id="t" class="mono-area"></textarea></div>`,
    footerHtml: `${feed ? '<button type="button" class="btn btn-secondary" id="feed">Use simulated airline feed</button>' : ''}<button type="button" class="btn btn-primary" id="go">Import</button>` });
  d.el.querySelector('#f').addEventListener('change', async (e) => { const f = e.target.files[0]; if (f) d.el.querySelector('#t').value = await f.text(); });
  const go = (csv) => run((s, c) => u.send(s, csv, c), u.done, () => { closeDrawer(); draw(); });
  d.el.querySelector('#feed')?.addEventListener('click', () => go(''));
  d.el.querySelector('#go').addEventListener('click', () => { const v = d.el.querySelector('#t').value; if (!v.trim()) { toast('Choose a file or paste CSV.', 'error'); return; } go(v); });
}

const dash = '<span class="muted">—</span>';
const val = (v, mono = false) => (v == null || v === '' ? dash : mono ? `<span class="mono">${esc(v)}</span>` : esc(v));
const kv = (rows) => `<dl class="kv">${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
const section = (title, body) => `<section class="detail-sec"><h3>${esc(title)}</h3>${body}</section>`;

/** Full details of one traveler — passport and everything else Backend holds. */
function openDetails(id) {
  let d;
  try { d = be.travelerDetail(S(), user(), id); } catch (err) { toast(err.message, 'error'); return; }
  const { identity: i, flight: f, residence: r, booking: b, boardingPass: bp, verification: v } = d;
  const cell = (x) => (!x.held ? '<span class="muted">n/a</span>' : x.value == null ? '<span class="miss">not received</span>' : `<span class="mono">${esc(x.value)}</span>`);
  const comparison = `<table class="data-table cmp"><thead><tr><th>Field</th>${d.comparison[0].values.map((x) => `<th>${esc(x.source)}</th>`).join('')}</tr></thead><tbody>
    ${d.comparison.map((row) => `<tr class="${row.differs ? (row.resolved ? 'fixed' : 'diff') : ''}"><td><strong>${esc(row.label)}</strong>${row.differs ? ` ${chip(row.resolved ? 'fixed' : 'differs', row.resolved ? 'blue' : 'amber')}` : ''}</td>${row.values.map((x) => `<td>${cell(x)}</td>`).join('')}</tr>`).join('')}
    </tbody></table>`;
  const detail = d.match.status === 'mismatch' ? ` · ${d.match.fields.join(', ')}` : d.match.status === 'missing' ? ` · not in ${d.match.missing_from}` : '';
  const body = [
    section('Identity', kv([['Name', `<strong>${esc(i.name)}</strong>`], ['Passport number', val(i.passport, true)], ['Nusuk ID', val(i.nusuk_id, true)], ['Booking reference', val(i.booking_ref, true)],
      ['Hajj Mission group', val(d.mission_group, true)], ['Record came from', val(i.source)], ['Last Nusuk sync', i.nusuk_synced_at ? esc(fmtDateTime(i.nusuk_synced_at)) : dash]])),
    section('Flight', f ? kv([['Flight', `<strong>${esc(flightLabel(f))}</strong> ${chip(f.status, f.status === 'Cancelled' ? 'red' : 'grey')}`], ['Route', val(f.route)], ['Airline', val(f.airline)], ['Cut-off', f.cut_off_at ? esc(fmtDateTime(f.cut_off_at)) : dash]]) : '<p class="muted fs-sm">No flight on file.</p>'),
    section('Data check', `<p>${chip(d.match.status + detail, COLOR[d.match.status])} ${v.verified ? chip('Verified', 'green') : chip('Pending', 'amber')}${v.rejected ? ` ${chip('Rejected', 'red')}` : ''}</p>${comparison}
      ${v.fixed ? `<p class="fs-sm muted">Fixed (${esc(v.fixed.fields.join(', '))}) by ${esc(v.fixed.by)}${v.fixed.at ? ` on ${esc(fmtDateTime(v.fixed.at))}` : ''} — “${esc(v.fixed.reason)}”</p>` : ''}`),
    section('Boarding pass', kv([['Number on file', val(bp.number, true)], ['Number in the airline file', val(bp.airline_number, true)], ['Status', bp.verified ? chip('Verified', 'green') : bp.flag ? chip('Flagged', 'red') : chip('Not verified', 'grey')], ...(bp.flag ? [['Note', esc(bp.flag)]] : [])])),
    section('Residence', r ? kv([['Building', val(r.building)], ['Flat no.', val(r.flat_no)], ['Street', val(r.street)], ['District', val(r.district)], ['Landmark', val(r.landmark)],
      ['Phone', r.phone ? `<a href="tel:${esc(r.phone)}">${esc(r.phone)}</a>` : dash], ['Collection area', r.mapped ? val(r.area) : chip('Unmapped', 'red')],
      ['Location', r.mapsUrl ? `<a href="${esc(r.mapsUrl)}" target="_blank" rel="noopener"><span class="mono">${esc(r.lat)}, ${esc(r.lng)}</span></a>` : dash]])
      + (r.changes.length ? `<p class="fs-sm muted">Changed by the traveler: ${r.changes.map((c) => `${esc(c.field.replace(/_/g, ' '))} “${esc(c.from ?? '')}” → “${esc(c.to ?? '')}” (${esc(fmtDateTime(c.at))})`).join('; ')}</p>` : '') : '<p class="muted fs-sm">No residence on file.</p>'),
    section('Collection booking', b ? kv([['Status', chip(b.status, 'blue')], ['Bags declared', esc(b.bags_declared)],
      ['Extra bags', b.extra_bags ? `${esc(b.extra_bags)} — approval ${esc(String(b.extra_approval || '').toLowerCase())}` : '0'], ['Collector', val(b.collector)]]) : '<p class="muted fs-sm">Has not booked a collection yet.</p>'),
    section('Bags', d.bags.length ? `<table class="data-table"><thead><tr><th>Bag</th><th>Status</th><th>Airline tag</th><th>Weight</th></tr></thead><tbody>
      ${d.bags.map((x) => `<tr><td>Bag ${x.bag_no}${x.extra ? ` ${chip('Extra', 'amber')}` : ''}</td><td>${chip(x.status, 'blue')}</td><td>${val(x.airline_tag_no, true)}</td><td>${x.weight_kg != null ? `${esc(x.weight_kg)} kg` : dash}</td></tr>`).join('')}</tbody></table>` : '<p class="muted fs-sm">No bags yet — they appear when the traveler books a collection.</p>'),
  ].join('');
  openDrawer({ title: `${i.name} — details`, large: true, bodyHtml: `<div class="detail">${body}</div>` });
}

/** @param {string} id @param {() => void} [after] the screen that opened it redraws itself (Check-in uses this drawer too) */
export function openFix(id, after = draw) {
  const t = S().travelers.find((x) => x.id === id);
  const m = be.matchStatus(t);
  const d = openDrawer({ title: `Fix mismatch — ${t.name}`, bodyHtml: `
    ${m.fields.map((f) => `<fieldset class="card" style="margin-block-end:var(--s3)"><legend class="fw-semibold">${esc(f)}</legend>
      ${(f === 'flight' ? ['nusuk', 'airline'] : ['nusuk', 'airline', 'mission']).map((src) => `<label class="checkbox-row"><input type="radio" name="c-${f}" value="${src}" /> <span><strong>${SOURCE_LABEL[src]}:</strong> ${esc(f === 'flight' ? sourceFlightLabel(t[src]) : t[src][f])}</span></label>`).join('')}</fieldset>`).join('')}
    <div class="field"><label for="why">Reason <span class="req">*</span></label><textarea id="why" rows="3"></textarea></div>`,
    footerHtml: '<button type="button" class="btn btn-primary" id="save">Apply fix</button>' });
  d.el.querySelector('#save').addEventListener('click', () => {
    const choices = Object.fromEntries(m.fields.map((f) => [f, d.el.querySelector(`input[name="c-${f}"]:checked`)?.value]));
    run((s, c) => be.fixMismatch(s, id, choices, d.el.querySelector('#why').value, c), 'Mismatch fixed — you can now match & verify.', () => { closeDrawer(); after(); });
  });
}

function openFlightData(id) {
  const t = S().travelers.find((x) => x.id === id);
  const d = openDrawer({ title: `Verify from flight data — ${t.name}`, bodyHtml: `
    <p class="fs-sm">Nusuk has no record for this traveler and is not answering, so only the airline's flight data is available:</p>
    <ul class="fs-sm stack gap-1">
      <li>Name: <strong>${esc(t.airline?.name || '—')}</strong></li>
      <li>Passport: <strong>${esc(t.airline?.passport || '—')}</strong></li>
      <li>Flight: <strong>${esc(sourceFlightLabel(t.airline) || '—')}</strong></li>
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
    (s, c) => cd.verifyAllFromFlightData(s, { flightId: flightId || null, airlineCode: airlineCode || null }, d.el.querySelector('#why').value, c),
    (r) => `${r.verified} traveler(s) verified from flight data${r.bags ? ` — ${r.bags} bag(s) now "Data Verified"` : ''}.`, () => { closeDrawer(); draw(); }));
}

/**
 * One traveler, both sides. Read-only: every action on this traveler already has its own screen
 * and its own confirmation — this answers "what does the airline company actually say about them".
 */
export function openDetail(id) {
  const d = read((s, u) => cd.travelerDetail(s, u, id), null);
  if (!d) return;
  const t = d.traveler;
  const dash = '—';
  const cell = (v) => (v == null || v === '' ? `<span class="muted">${dash}</span>` : esc(String(v)));
  const verdict = (f) => {
    if (f.airlineOnly) return `<span class="fs-xs muted">airline only</span>`;
    if (f.disputed) return chip('differs', 'amber');
    if (f.resolved) return chip('fixed', 'blue');
    if (f.agree === true) return chip('agree', 'green');
    return `<span class="fs-xs muted">one source only</span>`;
  };
  const fieldRows = d.fields.map((f) => `<tr>
    <td>${esc(f.label)}</td><td>${cell(f.nusuk)}</td><td>${cell(f.airline)}</td><td>${cell(f.mission)}</td><td>${verdict(f)}</td></tr>`).join('');

  const bagRows = d.bags.map((b) => `<tr>
    <td class="mono">${b.airlineTagNo ? esc(b.airlineTagNo) : chip('No airline tag', 'amber')}</td>
    <td>${b.weightKg != null ? `${esc(b.weightKg)} kg` : `<span class="muted">${dash}</span>`}
      ${b.meetsAirlineCriteria === false ? ` ${chip('over limit', 'red')}` : ''}</td>
    <td>${esc(b.status)}${b.extra ? ` ${chip('extra', 'blue')}` : ''}</td></tr>`).join('');

  const drawer = openDrawer({
    title: `${t.name} — traveler details`,
    large: true,
    bodyHtml: `
      <div class="row gap-2 wrap" style="margin-block-end:var(--s3)">
        ${stageChip(d)} ${sourceChip(d)}
        ${d.verifiedSource === 'airline_only' ? chip('Flight data only', 'amber') : ''}
        ${t.data_rejected ? chip('Rejected', 'red') : ''}
        ${d.mapped ? '' : chip('Unmapped address', 'red')}
      </div>

      <h3 class="section-title">Airline company</h3>
      ${d.airline ? `<p class="fs-sm"><strong class="mono">${esc(d.airline.code)}</strong> ${esc(d.airline.name)}
        · ${d.policy.bags_allowed}${d.policy.extra_bags_max ? `+${d.policy.extra_bags_max}` : ''} bag(s) at ${d.policy.max_bag_weight_kg} kg
        · BTIC ${d.policy.btic_codes.length ? `<span class="mono">${esc(d.policy.btic_codes.join(', '))}</span>` : chip('none', 'red')}
        · ${chip(`Feed ${d.policy.data_feed_status}`, d.policy.data_feed_status === 'Connected' ? 'green' : 'grey')}</p>
        ${d.allowance.overLimit ? `<p class="fs-sm">${chip(`${d.allowance.declared} bag(s) — ${d.allowance.overLimit} over what ${esc(d.airline.code)} allows`, 'red')}</p>` : ''}`
      : `<p class="fs-sm">${d.airlineCode
        ? `${chip(`${d.airlineCode} has no policy row`, 'red')} <span class="muted">No tag of this airline's can validate until it is added under System Admin → Airline policy.</span>`
        : `${chip('No airline', 'grey')} <span class="muted">Neither the flight nor the airline record names one.</span>`}</p>`}
      <p class="fs-sm muted">Flight <strong>${esc(d.flightCode || dash)}</strong>${d.flight ? ` · ${esc(d.flight.route || '')} · ${esc(d.flight.status)} · cut-off ${esc(fmtDateTime(d.flight.cut_off_at))}` : ' — Check In does not have this flight.'}</p>

      <h3 class="section-title">Nusuk vs the airline's flight data vs the Hajj Mission roster</h3>
      <div class="table-wrap"><table><thead><tr><th>Field</th><th>Nusuk</th><th>Airline record</th><th>Hajj Mission</th><th></th></tr></thead>
        <tbody>${fieldRows}</tbody></table></div>
      ${d.traveler.mission?.group_no ? `<p class="fs-xs muted">Hajj Mission group <strong>${esc(d.traveler.mission.group_no)}</strong>.</p>` : ''}
      <p class="fs-xs muted">${d.match.status === 'mismatch'
        ? `Unresolved: ${esc(d.match.fields.join(', '))} — fix it from the row's ⋯ menu.`
        : d.match.status === 'missing' ? `Not in ${esc(d.match.missing_from)} data.` : 'All three sources agree on every compared field.'}</p>

      <h3 class="section-title">Residence &amp; collection</h3>
      <ul class="fs-sm stack gap-1" style="margin-block-end:var(--s3)">
        <li>Address: <strong>${cell(d.address)}</strong></li>
        <li>Collection area: <strong>${d.areaName ? esc(d.areaName) : 'not linked'}</strong></li>
        <li>Phone: <strong>${cell(d.residence?.contact_phone)}</strong></li>
        <li>Boarding pass: <strong>${cell(d.boarding.no)}</strong>
          ${d.boarding.verified ? chip('verified', 'green') : d.boarding.flag ? chip(esc(d.boarding.flag), 'amber') : chip('not verified', 'grey')}</li>
      </ul>

      <h3 class="section-title">Bags &amp; tags <span class="chip chip-grey">${d.bagCount}</span></h3>
      ${d.bagCount ? `<div class="table-wrap"><table><thead><tr><th>Airline tag</th><th>Weight</th><th>Status</th></tr></thead>
        <tbody>${bagRows}</tbody></table></div>`
      : '<p class="fs-sm muted">No bags declared yet.</p>'}

      ${d.prohibitedItems.length ? `<h3 class="section-title">Prohibited items <span class="chip chip-grey">${d.prohibitedItems.length}</span></h3>
        <ul class="fs-sm stack gap-2" id="prohibited-items">${d.prohibitedItems.map((i) => `<li><strong>${esc(i.type)} × ${esc(i.quantity)}</strong>${i.description ? ` · ${esc(i.description)}` : ''}
          <div>${esc(whereIsIt(i))}${i.witness ? ` · witness ${esc(i.witness)}` : ''}</div>${photosHtml(i)}<div class="fs-xs muted">Bag <span class="mono">${esc(i.airline_tag_no || dash)}</span> · found ${esc(fmtDateTime(i.found_at))} · <span class="mono">${esc(i.id)}</span></div></li>`).join('')}</ul>` : ''}`,
  });
  wirePhotos(drawer.el);
}

function openReject(id) {
  const t = S().travelers.find((x) => x.id === id);
  const d = openDrawer({ title: `Reject — ${t.name}`, bodyHtml: '<div class="field"><label for="n">Note to Operations <span class="req">*</span></label><textarea id="n" rows="4"></textarea></div>',
    footerHtml: '<button type="button" class="btn btn-danger" id="rej">Reject &amp; notify Ops</button>' });
  d.el.querySelector('#rej').addEventListener('click', () => run((s, c) => be.rejectTraveler(s, id, d.el.querySelector('#n').value, c), 'Rejected — Ops notified.', () => { closeDrawer(); draw(); }));
}
