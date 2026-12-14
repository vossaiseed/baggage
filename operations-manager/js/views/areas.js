/**
 * Areas & slots — the residence pickup points and their 2-hour collection slots.
 * Slot times always come from a flight's 8-hour collection window; Ops only sets capacity.
 *
 * Each area also carries its data-collection standing (collectionDataService, the same read model
 * the Backend desk uses): how many of its travelers are verified, flight-wise, and how many were
 * verified from the airline's flight data alone because Nusuk had no record for them. The
 * per-area "Data collection" panel breaks the same travelers down flight-wise, airline-wise and
 * Nusuk-wise, so "which airline is holding this area up" is answerable without leaving Ops.
 */
import { S, run, read, chip, levelColor } from '../data.js';
import * as ar from '../../../shared/services/areaService.js';
import * as cd from '../../../shared/services/collectionDataService.js';
import { esc, fmtDateTime, fmtTime, openDrawer, closeDrawer, emptyState } from '../ui.js';
import { overflowHtml, mountOverflows } from '../../../shared/ui/overflow.js';

let el = null;
let openAreaId = null;

export function render(params, app) { el = app; openAreaId = params?.id || openAreaId; draw(); return { destroy, refresh: draw, poll: draw }; }
export function destroy() { el = null; }

function areaCard(r) {
  const a = r.area;
  return `<article class="board-row ${r.alertLevel ? `alert-${r.alertLevel}` : ''}">
    <div class="board-top">
      <div>
        <strong class="fs-lg">${esc(a.name)}</strong>
        <div class="fs-sm muted">${esc(a.district || '')} → ${esc(r.warehouse?.name || 'no warehouse')}${a.lat != null ? ` · ${a.lat}, ${a.lng}` : ''}</div>
      </div>
      <div class="row gap-2 wrap">
        ${r.priorityRank < 99 ? chip(`P${r.priorityRank}`, 'blue') : chip('No live flights', 'grey')}
        ${chip(r.alertLevel ? (r.alertLevel === 'red' ? 'Red' : 'Amber') : 'On schedule', levelColor(r.alertLevel))}
      </div>
    </div>
    <div class="fs-sm muted">
      ${r.checkinStaff} check-in · ${r.transportStaff} transport · ${r.residences} residence(s) ·
      ${r.assignmentsOpen} collection(s) to do · ${r.pendingPickups} bag(s) waiting for pickup · ${r.activeTrips} active trip(s)
    </div>
    <div class="fs-sm">Slots: ${r.slots.booked}/${r.slots.capacity} booked across ${r.slots.total} slot(s)</div>
    ${dataLine(r.data)}
    <div class="action-bar">
      <button type="button" class="btn btn-secondary" data-slots="${esc(a.id)}">Slots</button>
      <span class="action-alt">${overflowHtml({
    label: `More actions for ${a.name}`,
    items: [
      { label: 'Data collection', data: { data: a.id }, iconName: 'database' },
      { label: 'Collections', data: { detail: a.id }, iconName: 'list-checks' },
      { label: 'Edit area', data: { edit: a.id }, iconName: 'pencil' },
    ],
  })}</span>
    </div>
  </article>`;
}

/** The area's data-collection standing, flight-wise, as one line of chips. */
function dataLine(d) {
  if (!d) return '';
  if (!d.travelers) return '<div class="fs-sm muted">Data collection: no travelers in this area yet.</div>';
  const st = d.stages;
  const chips = [
    chip(`${d.verified}/${d.travelers} verified`, d.verified === d.travelers ? 'green' : 'amber'),
    st.to_verify ? chip(`${st.to_verify} to verify`, 'blue') : '',
    st.mismatch ? chip(`${st.mismatch} mismatch`, 'amber') : '',
    st.flight_data_only ? chip(`${st.flight_data_only} awaiting flight-data verify`, 'amber') : '',
    st.awaiting_nusuk ? chip(`${st.awaiting_nusuk} awaiting Nusuk`, 'grey') : '',
    st.awaiting_airline ? chip(`${st.awaiting_airline} awaiting flight data`, 'grey') : '',
    st.recheck ? chip(`${st.recheck} to re-check`, 'amber') : '',
    d.airlineOnlyVerified ? chip(`${d.airlineOnlyVerified} flight data only`, 'amber') : '',
  ].filter(Boolean).join(' ');
  return `<div class="fs-sm">Data collection: <span class="row gap-2 wrap" style="display:inline-flex">${chips}</span>
    <div class="fs-xs muted">${d.flights.map((f) => `${esc(f.label)} ${f.verified}/${f.travelers}`).join(' · ')}</div></div>`;
}

function draw() {
  if (!el) return;
  const rows = read((s, u) => ar.listAreas(s, u, { now: Date.now() }), []) || [];
  const data = read((s, u) => cd.byArea(s, u), []) || [];
  const nusuk = read((s) => cd.nusukStatus(s), null);
  const byId = new Map(data.map((g) => [g.key, g]));
  const withData = rows.map((r) => ({ ...r, data: byId.get(r.area.id) || null }));
  const unmapped = byId.get('__unmapped__');
  el.innerHTML = `
    <div class="page-header">
      <div><h1 class="page-title">Areas &amp; slots</h1><p class="page-subtitle">Residence pickup points · 2-hour slots inside each flight's 8-hour collection window</p></div>
      <div class="row gap-2">
        <button type="button" class="btn btn-secondary" id="gen">Generate slots</button>
        <button type="button" class="btn btn-primary" id="new">New area</button>
      </div>
    </div>
    ${nusuk && !nusuk.ok ? `<div class="card" style="margin-block-end:var(--s3);border-inline-start:4px solid var(--danger)">
      <strong>Nusuk is not answering</strong> <span class="fs-sm muted">— ${esc(nusuk.note)}</span>
      <div class="fs-sm">Backend is collecting from the airline's flight data alone; those travelers carry a “flight data only” badge until Nusuk confirms them.</div></div>` : ''}
    ${unmapped ? `<div class="card" style="margin-block-end:var(--s3)"><strong>${unmapped.travelers} traveler(s) with no collection area</strong>
      <span class="fs-sm muted">— Backend must link their residence before collection can be booked.</span>
      <div class="fs-xs muted">${unmapped.flights.map((f) => `${esc(f.label)}: ${f.travelers}`).join(' · ')}</div></div>` : ''}
    <div class="stack gap-3">${withData.map(areaCard).join('') || emptyState({ message: 'No collection areas yet.' })}</div>`;

  el.querySelector('#new').addEventListener('click', openCreate);
  el.querySelector('#gen').addEventListener('click', openGenerate);
  el.querySelectorAll('[data-slots]').forEach((b) => b.addEventListener('click', () => openSlots(b.getAttribute('data-slots'))));
  el.querySelectorAll('[data-data]').forEach((b) => b.addEventListener('click', () => openData(b.getAttribute('data-data'))));
  el.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => openEdit(b.getAttribute('data-edit'))));
  el.querySelectorAll('[data-detail]').forEach((b) => b.addEventListener('click', () => openDetail(b.getAttribute('data-detail'))));
  mountOverflows(el);
  if (openAreaId) { const id = openAreaId; openAreaId = null; openSlots(id); }
}

function openCreate() {
  const d = openDrawer({
    title: 'New collection area',
    bodyHtml: `
      <div class="field"><label for="a-name">Name <span class="req">*</span></label><input id="a-name" placeholder="Al Kakiyah" /></div>
      <div class="field"><label for="a-district">District</label><input id="a-district" /></div>
      <div class="field"><label for="a-wh">Warehouse <span class="req">*</span></label>
        <select id="a-wh">${S().warehouses.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('')}</select></div>
      <div class="row gap-2">
        <div class="field grow"><label for="a-lat">Latitude</label><input id="a-lat" inputmode="decimal" placeholder="21.42" /></div>
        <div class="field grow"><label for="a-lng">Longitude</label><input id="a-lng" inputmode="decimal" placeholder="39.87" /></div>
      </div>
      <p class="fs-xs muted">The area gets the 2-hour slots of every flight that is still collecting. Its id is fixed at creation, because bags, users and scans point at it.</p>`,
    footerHtml: '<button type="button" class="btn btn-primary" id="a-go">Create area</button>',
  });
  const val = (sel) => /** @type {HTMLInputElement} */ (d.el.querySelector(sel)).value;
  d.el.querySelector('#a-go').addEventListener('click', () => run((s, c) => ar.createArea(s, {
    name: val('#a-name'), district: val('#a-district'), warehouse_id: val('#a-wh'),
    lat: val('#a-lat') ? Number(val('#a-lat')) : undefined, lng: val('#a-lng') ? Number(val('#a-lng')) : undefined,
  }, c), (res) => `${res.area.name} created (${res.area.id}) with ${res.slotsCreated} slot(s).`, () => { closeDrawer(); draw(); }));
}

function openEdit(id) {
  const a = S().collectionAreas.find((x) => x.id === id);
  const d = openDrawer({
    title: `Edit ${a.name}`,
    bodyHtml: `
      <div class="field"><label for="e-name">Name</label><input id="e-name" value="${esc(a.name)}" /></div>
      <div class="field"><label for="e-district">District</label><input id="e-district" value="${esc(a.district || '')}" /></div>
      <div class="field"><label for="e-wh">Warehouse</label>
        <select id="e-wh">${S().warehouses.map((w) => `<option value="${esc(w.id)}" ${w.id === a.warehouse_id ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select></div>
      <div class="row gap-2">
        <div class="field grow"><label for="e-lat">Latitude</label><input id="e-lat" inputmode="decimal" value="${esc(a.lat ?? '')}" /></div>
        <div class="field grow"><label for="e-lng">Longitude</label><input id="e-lng" inputmode="decimal" value="${esc(a.lng ?? '')}" /></div>
      </div>
      <p class="fs-xs muted">The id <span class="mono">${esc(a.id)}</span> never changes.</p>`,
    footerHtml: '<button type="button" class="btn btn-primary" id="e-go">Save</button>',
  });
  const val = (sel) => /** @type {HTMLInputElement} */ (d.el.querySelector(sel)).value;
  d.el.querySelector('#e-go').addEventListener('click', () => run((s, c) => ar.updateArea(s, id, {
    name: val('#e-name'), district: val('#e-district'), warehouse_id: val('#e-wh'),
    lat: val('#e-lat') === '' ? null : Number(val('#e-lat')), lng: val('#e-lng') === '' ? null : Number(val('#e-lng')),
  }, c), 'Area saved.', () => { closeDrawer(); draw(); }));
}

function openSlots(areaId) {
  const area = S().collectionAreas.find((x) => x.id === areaId);
  const rows = read((s, u) => ar.listSlots(s, u, { areaId, now: Date.now() }), []) || [];
  const d = openDrawer({
    title: `${area.name} — collection slots`,
    large: true,
    bodyHtml: rows.length ? `
      <p class="fs-sm muted">Future slots only. Capacity can never go below what is already booked.</p>
      <div class="table-wrap"><table><thead><tr><th>Slot</th><th>Booked</th><th>Capacity</th><th>Bags</th><th></th></tr></thead>
        <tbody>${rows.map((r) => `<tr>
          <td>${esc(fmtDateTime(r.slot.start))} – ${esc(fmtTime(r.slot.end))}</td>
          <td>${r.booked}${r.full ? ` ${chip('full', 'amber')}` : ''}</td>
          <td><input type="number" min="${r.booked}" max="200" step="1" value="${r.slot.capacity_travelers}" data-cap="${esc(r.slot.id)}" style="width:90px" /></td>
          <td>${r.bags}</td>
          <td><button type="button" class="btn btn-ghost" data-save="${esc(r.slot.id)}">Save</button></td></tr>`).join('')}</tbody></table></div>`
      : emptyState({ message: 'No future slots. Use “Generate slots” to create them for a flight.' }),
  });
  d.el.querySelectorAll('[data-save]').forEach((b) => b.addEventListener('click', () => {
    const id = b.getAttribute('data-save');
    const input = /** @type {HTMLInputElement} */ (d.el.querySelector(`[data-cap="${id}"]`));
    run((s, c) => ar.setSlotCapacity(s, id, Number(input.value), c), 'Capacity updated.', () => { closeDrawer(); draw(); });
  }));
}

function openGenerate() {
  const flights = S().flights.filter((f) => f.cut_off_at && !['Cancelled', 'Completed'].includes(f.status))
    .sort((a, b) => String(a.cut_off_at).localeCompare(String(b.cut_off_at)));
  const d = openDrawer({
    title: 'Generate collection slots',
    bodyHtml: `
      <div class="field"><label for="g-flight">Flight <span class="req">*</span></label>
        <select id="g-flight">${flights.map((f) => `<option value="${esc(f.id)}">${esc(f.code)} — cut-off ${esc(fmtDateTime(f.cut_off_at))}</option>`).join('')}</select></div>
      <div class="field"><label for="g-area">Area</label>
        <select id="g-area"><option value="">Every area</option>${S().collectionAreas.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></div>
      <div class="field"><label for="g-cap">Travelers per slot</label><input id="g-cap" type="number" min="1" max="200" value="6" /></div>
      <p class="fs-xs muted">Four 2-hour slots per area, inside the flight's 8-hour collection window. Existing slots keep their bookings and are never shrunk.</p>`,
    footerHtml: '<button type="button" class="btn btn-primary" id="g-go">Generate</button>',
  });
  d.el.querySelector('#g-go').addEventListener('click', () => run((s, c) => ar.generateSlots(s, {
    flightId: /** @type {HTMLSelectElement} */ (d.el.querySelector('#g-flight')).value,
    areaId: /** @type {HTMLSelectElement} */ (d.el.querySelector('#g-area')).value || undefined,
    capacity: Number(/** @type {HTMLInputElement} */ (d.el.querySelector('#g-cap')).value),
  }, c), (res) => `${res.created} new slot(s) across ${res.areas} area(s) for ${res.flight.code}.`, () => { closeDrawer(); draw(); }));
}

function openDetail(areaId) {
  const d = read((s, u) => ar.areaDetail(s, areaId, u, { now: Date.now() }), null);
  if (!d) return;
  openDrawer({
    title: `${d.area.name} — collections`,
    large: true,
    bodyHtml: `
      <div class="table-wrap"><table><thead><tr><th>Traveler</th><th>Flight</th><th>Slot</th><th>Bags</th><th>Status</th></tr></thead>
        <tbody>${d.assignmentRows.map((r) => `<tr>
          <td>${esc(r.traveler?.name || '—')}</td>
          <td>${esc(r.flight?.code || '—')}</td>
          <td>${r.slot ? `${esc(fmtDateTime(r.slot.start))} – ${esc(fmtTime(r.slot.end))}` : '—'}</td>
          <td>${r.assignment.bags_declared ?? '—'}</td>
          <td>${esc(r.assignment.status)}${r.assignment.slot_outside_window ? ` ${chip('slot outside window', 'amber')}` : ''}</td>
        </tr>`).join('') || '<tr><td colspan="5" class="muted">No collections booked in this area.</td></tr>'}</tbody></table></div>`,
  });
}

/** Flight-wise, airline-wise and Nusuk-wise data collection for one area — read-only; Backend does the work. */
function openData(areaId) {
  const area = S().collectionAreas.find((x) => x.id === areaId);
  const flights = read((s, u) => cd.byFlight(s, u, { areaId }), []) || [];
  const airlines = read((s, u) => cd.byAirline(s, u, { areaId }), []) || [];
  const sources = read((s, u) => cd.byNusuk(s, u, { areaId }), []) || [];
  const sum = read((s, u) => cd.collectionSummary(s, u, { areaId }), null);
  const cols = (g) => `<td>${g.travelers}</td><td>${g.verified}</td><td>${g.stages.to_verify}</td><td>${g.stages.mismatch}</td>
    <td>${g.stages.flight_data_only + g.airlineOnlyVerified}</td><td>${g.stages.awaiting_nusuk + g.stages.awaiting_airline}</td>`;
  const head = '<tr><th>Group</th><th>Travelers</th><th>Verified</th><th>To&nbsp;verify</th><th>Mismatch</th><th>Flight data only</th><th>Awaiting data</th></tr>';
  openDrawer({
    title: `${area.name} — data collection`,
    large: true,
    bodyHtml: `
      <p class="fs-sm muted">Nusuk is ${sum?.nusuk.ok ? 'answering.' : `<strong>not answering</strong> — ${esc(sum?.nusuk.note || '')}`}
      ${sum?.airlineOnlyVerified ? `${sum.airlineOnlyVerified} traveler(s) here were verified from the airline's flight data alone.` : ''}</p>
      <h3 class="section-title">Flight-wise</h3>
      <div class="table-wrap"><table><thead>${head}</thead><tbody>${flights.map((g) => `<tr>
        <td style="white-space:nowrap"><strong>${esc(g.label)}</strong>${g.cutOffAt ? `<div class="fs-xs muted">cut-off ${esc(fmtDateTime(g.cutOffAt))}</div>` : ''}</td>${cols(g)}</tr>`).join('')
      || '<tr><td colspan="7" class="muted">No travelers in this area.</td></tr>'}</tbody></table></div>
      <h3 class="section-title">Airline-wise</h3>
      <div class="table-wrap"><table><thead>${head}</thead><tbody>${airlines.map((g) => `<tr>
        <td style="white-space:nowrap"><strong>${esc(g.label)}</strong>
          <div class="fs-xs muted">${g.policy
    ? `${g.policy.bags_allowed}${g.policy.extra_bags_max ? `+${g.policy.extra_bags_max}` : ''} bag(s) · ${g.policy.max_bag_weight_kg} kg · feed ${esc(g.feedStatus)}`
    : 'no airline policy — its tags cannot validate'}</div></td>${cols(g)}</tr>`).join('')
      || '<tr><td colspan="7" class="muted">No travelers in this area.</td></tr>'}</tbody></table></div>
      <h3 class="section-title">Nusuk-wise</h3>
      <div class="table-wrap"><table><thead>${head}</thead><tbody>${sources.map((g) => `<tr>
        <td><strong style="white-space:nowrap">${esc(g.label)}</strong><div class="fs-xs muted">${esc(g.what)}</div></td>${cols(g)}</tr>`).join('')
      || '<tr><td colspan="7" class="muted">No travelers in this area.</td></tr>'}</tbody></table></div>`,
  });
}
