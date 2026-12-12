/** Data collection: Sync Nusuk, Sync Hajj Mission, Import airline file, match & verify, fix / reject, unmapped addresses. */
import { S, run, chip, flightOptions, user } from '../data.js';
import * as be from '../../../shared/services/backendService.js';
import { esc, openDrawer, closeDrawer, toast, fmtDateTime } from '../ui.js';

let el = null;
let flightId = '';
export function render(params, app) { el = app; draw(); return { destroy, refresh: draw }; }
export function destroy() { el = null; }

const COLOR = { matched: 'green', mismatch: 'amber', missing: 'red' };
/** The three sources a traveler is verified against, in the order they are shown. */
const SOURCES = [['nusuk', 'Nusuk'], ['airline', 'Airline'], ['mission', 'Hajj Mission']];
const SOURCE_LABEL = Object.fromEntries(SOURCES);
const sourcesLine = (t) => SOURCES.map(([k, label]) => `${label} ${t[k] ? '✓' : '—'}`).join(' · ');

function draw() {
  if (!el) return;
  const rows = be.dataRows(S(), { flightId: flightId || null });
  const unmapped = be.unmappedAddresses(S());
  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Data collection</h1><p class="page-subtitle">Nusuk + airline + Hajj Mission data → matched, mismatch or missing</p></div></div>
    <div class="toolbar">
      <button type="button" class="btn btn-primary" id="sync">Sync Nusuk</button>
      <button type="button" class="btn btn-secondary" id="sync-mission">Sync Hajj Mission</button>
      <button type="button" class="btn btn-secondary" id="import">Import airline file</button>
      <button type="button" class="btn btn-secondary" id="verify-all">Verify all matched</button>
      <select id="flt" aria-label="Flight"><option value="">All flights</option>${flightOptions(flightId)}</select>
    </div>
    ${unmapped.length ? `<div class="card" style="margin-block-end:var(--s5)"><h2 class="section-title">Unmapped address <span class="chip chip-red">${unmapped.length}</span></h2>
      <p class="fs-sm muted">Every traveler needs a residence linked to a collection area before collection can be booked.</p>
      <ul class="stack gap-2">${unmapped.map((u) => `<li class="row" style="justify-content:space-between;gap:var(--s3);flex-wrap:wrap"><span><strong>${esc(u.traveler.name)}</strong> · ${esc(u.flight)} · ${u.residence ? `${esc(u.residence.building)}, ${esc(u.residence.district)}` : 'no residence'}</span>
        <span class="row gap-2"><select data-area="${esc(u.traveler.id)}">${S().collectionAreas.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select><button type="button" class="btn btn-secondary" data-map="${esc(u.traveler.id)}">Link area</button></span></li>`).join('')}</ul></div>` : ''}
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>Traveler</th><th>Flight</th><th>Address (residence)</th><th>Data</th><th>Verified</th><th>Actions</th></tr></thead>
      <tbody>${rows.map((r) => {
        const t = r.traveler;
        const detail = r.match.status === 'mismatch' ? ` · ${r.match.fields.join(', ')}` : r.match.status === 'missing' ? ` · not in ${r.match.missing_from}` : '';
        return `<tr><td><strong>${esc(t.name)}</strong><div class="fs-xs muted">${esc(t.nusuk_id || t.booking_ref || '')} · ${esc(t.source)}</div></td>
          <td>${esc(r.flight)}</td>
          <td>${r.address ? esc(r.address) : '—'} ${r.mapped ? '' : chip('Unmapped', 'red')}</td>
          <td>${chip(r.match.status + detail, COLOR[r.match.status])}${t.data_rejected ? ' ' + chip('Rejected', 'red') : ''}<div class="fs-xs muted">${sourcesLine(t)}</div></td>
          <td>${t.data_verified ? chip('Verified', 'green') : chip('Pending', 'amber')}</td>
          <td><div class="row gap-2 wrap">
            <button type="button" class="btn btn-secondary" data-details="${esc(t.id)}" aria-label="Details of ${esc(t.name)}">Details</button>
            ${r.match.status === 'matched' && !t.data_verified && !t.data_rejected ? `<button type="button" class="btn btn-primary" data-verify="${esc(t.id)}">Match &amp; verify</button>` : ''}
            ${r.match.status === 'mismatch' ? `<button type="button" class="btn btn-secondary" data-fix="${esc(t.id)}">Fix</button>` : ''}
            ${r.match.status !== 'matched' && !t.data_rejected ? `<button type="button" class="btn btn-ghost" data-reject="${esc(t.id)}">Reject</button>` : ''}
          </div></td></tr>`;
      }).join('') || '<tr><td colspan="6" class="muted">No travelers.</td></tr>'}</tbody></table></div>`;

  el.querySelector('#flt').addEventListener('change', (e) => { flightId = e.target.value; draw(); });
  el.querySelector('#sync').addEventListener('click', () => run((s, c) => be.syncNusuk(s, c), (r) => `Nusuk: ${r.checked} checked, ${r.created} new, ${r.updated} updated.`, draw));
  el.querySelector('#sync-mission').addEventListener('click', () => run((s, c) => be.syncHajjMission(s, c),
    (r) => `Hajj Mission: ${r.checked} checked, ${r.created} new, ${r.updated} updated${r.unmatched ? `, ${r.unmatched} not on any traveler` : ''}.`, draw));
  el.querySelector('#verify-all').addEventListener('click', () => run((s, c) => be.verifyAllMatched(s, flightId || null, c), (r) => `${r.verified} traveler(s) verified and tagged.`, draw));
  el.querySelector('#import').addEventListener('click', openImport);
  el.querySelectorAll('[data-verify]').forEach((b) => b.addEventListener('click', () => run((s, c) => be.matchAndVerify(s, b.dataset.verify, c), verifiedMessage, draw)));
  el.querySelectorAll('[data-details]').forEach((b) => b.addEventListener('click', () => openDetails(b.dataset.details)));
  el.querySelectorAll('[data-fix]').forEach((b) => b.addEventListener('click', () => openFix(b.dataset.fix)));
  el.querySelectorAll('[data-reject]').forEach((b) => b.addEventListener('click', () => openReject(b.dataset.reject)));
  el.querySelectorAll('[data-map]').forEach((b) => b.addEventListener('click', () => {
    const area = el.querySelector(`[data-area="${b.dataset.map}"]`).value;
    run((s, c) => be.mapResidence(s, b.dataset.map, area, c), 'Address linked to the collection area.', draw);
  }));
}

/** What Match & verify did: bags are tagged and ready for check-in, with no separate tag step. */
function verifiedMessage(r) {
  if (r.tagMode === 'none') return 'Verified — these bags already have their tags.';
  if (r.tagMode === 'internal') return `Verified — ${r.tagged} bag(s) tagged with the QR label only (the airline has no tags for this flight; Ops told).`;
  const base = `Verified — ${r.tagged} bag(s) tagged (QR label + airline tag) and ready for check-in. See them on Tags.`;
  return r.waiting ? `${base} ${r.waiting} bag(s) are still waiting for an airline tag.` : base;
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
    section('Flight', f ? kv([['Flight', `<strong>${esc(f.code)}</strong> ${chip(f.status, f.status === 'Cancelled' ? 'red' : 'grey')}`], ['Route', val(f.route)], ['Airline', val(f.airline)], ['Cut-off', f.cut_off_at ? esc(fmtDateTime(f.cut_off_at)) : dash]]) : '<p class="muted fs-sm">No flight on file.</p>'),
    section('Data check', `<p>${chip(d.match.status + detail, COLOR[d.match.status])} ${v.verified ? chip('Verified', 'green') : chip('Pending', 'amber')}${v.rejected ? ` ${chip('Rejected', 'red')}` : ''}</p>${comparison}
      ${v.fixed ? `<p class="fs-sm muted">Fixed (${esc(v.fixed.fields.join(', '))}) by ${esc(v.fixed.by)}${v.fixed.at ? ` on ${esc(fmtDateTime(v.fixed.at))}` : ''} — “${esc(v.fixed.reason)}”</p>` : ''}`),
    section('Boarding pass', kv([['Number on file', val(bp.number, true)], ['Number in the airline file', val(bp.airline_number, true)], ['Status', bp.verified ? chip('Verified', 'green') : bp.flag ? chip('Flagged', 'red') : chip('Not verified', 'grey')], ...(bp.flag ? [['Note', esc(bp.flag)]] : [])])),
    section('Residence', r ? kv([['Building', val(r.building)], ['Flat no.', val(r.flat_no)], ['Street', val(r.street)], ['District', val(r.district)], ['Landmark', val(r.landmark)],
      ['Phone', r.phone ? `<a href="tel:${esc(r.phone)}">${esc(r.phone)}</a>` : dash], ['Collection area', r.mapped ? val(r.area) : chip('Unmapped', 'red')],
      ['Location', r.mapsUrl ? `<a href="${esc(r.mapsUrl)}" target="_blank" rel="noopener"><span class="mono">${esc(r.lat)}, ${esc(r.lng)}</span></a>` : dash]])
      + (r.changes.length ? `<p class="fs-sm muted">Changed by the traveler: ${r.changes.map((c) => `${esc(c.field.replace(/_/g, ' '))} “${esc(c.from ?? '')}” → “${esc(c.to ?? '')}” (${esc(fmtDateTime(c.at))})`).join('; ')}</p>` : '') : '<p class="muted fs-sm">No residence on file.</p>'),
    section('Collection booking', b ? kv([['Status', chip(b.status, 'blue')], ['Slot', b.slot ? `${esc(fmtDateTime(b.slot.start))} – ${esc(fmtDateTime(b.slot.end))}` : dash], ['Bags declared', esc(b.bags_declared)],
      ['Extra bags', b.extra_bags ? `${esc(b.extra_bags)} — approval ${esc(String(b.extra_approval || '').toLowerCase())}` : '0'], ['Collector', val(b.collector)]]) : '<p class="muted fs-sm">Has not booked a collection yet.</p>'),
    section('Bags', d.bags.length ? `<table class="data-table"><thead><tr><th>Bag</th><th>Status</th><th>QR label</th><th>Airline tag</th><th>Weight</th></tr></thead><tbody>
      ${d.bags.map((x) => `<tr><td>Bag ${x.bag_no}${x.extra ? ` ${chip('Extra', 'amber')}` : ''}</td><td>${chip(x.status, 'blue')}</td><td>${val(x.tag_no, true)}</td><td>${val(x.airline_tag_no, true)}</td><td>${x.weight_kg != null ? `${esc(x.weight_kg)} kg` : dash}</td></tr>`).join('')}</tbody></table>` : '<p class="muted fs-sm">No bags yet — they appear when the traveler books a collection.</p>'),
  ].join('');
  openDrawer({ title: `${i.name} — details`, large: true, bodyHtml: `<div class="detail">${body}</div>` });
}

function openFix(id) {
  const t = S().travelers.find((x) => x.id === id);
  const m = be.matchStatus(t);
  const d = openDrawer({ title: `Fix mismatch — ${t.name}`, bodyHtml: `
    ${m.fields.map((f) => `<fieldset class="card" style="margin-block-end:var(--s3)"><legend class="fw-semibold">${esc(f)}</legend>
      ${(f === 'flight' ? ['nusuk', 'airline'] : ['nusuk', 'airline', 'mission']).map((src) => `<label class="checkbox-row"><input type="radio" name="c-${f}" value="${src}" /> <span><strong>${SOURCE_LABEL[src]}:</strong> ${esc(f === 'flight' ? t[src].flight_code : t[src][f])}</span></label>`).join('')}</fieldset>`).join('')}
    <div class="field"><label for="why">Reason <span class="req">*</span></label><textarea id="why" rows="3"></textarea></div>`,
    footerHtml: '<button type="button" class="btn btn-primary" id="save">Apply fix</button>' });
  d.el.querySelector('#save').addEventListener('click', () => {
    const choices = Object.fromEntries(m.fields.map((f) => [f, d.el.querySelector(`input[name="c-${f}"]:checked`)?.value]));
    run((s, c) => be.fixMismatch(s, id, choices, d.el.querySelector('#why').value, c), 'Mismatch fixed — you can now match & verify.', () => { closeDrawer(); draw(); });
  });
}

function openReject(id) {
  const t = S().travelers.find((x) => x.id === id);
  const d = openDrawer({ title: `Reject — ${t.name}`, bodyHtml: '<div class="field"><label for="n">Note to Operations <span class="req">*</span></label><textarea id="n" rows="4"></textarea></div>',
    footerHtml: '<button type="button" class="btn btn-danger" id="rej">Reject &amp; notify Ops</button>' });
  d.el.querySelector('#rej').addEventListener('click', () => run((s, c) => be.rejectTraveler(s, id, d.el.querySelector('#n').value, c), 'Rejected — Ops notified.', () => { closeDrawer(); draw(); }));
}
