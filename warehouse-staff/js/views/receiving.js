/**
 * Receiving — one scan per hand-off: the truck's QR, once. That opens the list of every bag on the
 * truck (no per-bag scan); "Receive the bags" takes the whole load into the warehouse. A bag that is
 * no longer on board raises a Count Mismatch exception and blocks the receipt.
 */
import { S, user, run, runScan, chip, esc } from '../data.js';
import * as wh from '../../../shared/services/warehouseService.js';
import { stopLoaded } from '../../../shared/services/transportService.js';
import { createScanner } from '../../../shared/ui/scanner.js';
import { fmtDateTime, toast } from '../ui.js';
import { navigate } from '../router.js';
import { flightLabel } from '../../../shared/flight.js';

let el = null;
let tripId = null;
let scanner = null;

export function render(params, app) {
  el = app;
  tripId = params.id || null;
  draw();
  return { destroy, poll: () => { if (!tripId) draw(); }, refresh: draw };
}
export function destroy() { scanner?.destroy(); scanner = null; el = null; tripId = null; }

const trip = () => S().trips.find((t) => t.id === tripId);

/* ───────── queue ───────── */

function drawQueue() {
  const rows = wh.receivingQueue(S(), user(), { now: Date.now() });
  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Receiving</h1>
      <p class="page-subtitle">${rows.length} truck(s) at the gate</p></div></div>
    ${rows.length ? `<div class="grid grid-cols-2 gap-3">${rows.map((r) => `
      <div class="card stack gap-2">
        <div class="row gap-2" style="align-items:center"><strong class="fs-md">${esc(r.trip.truck_id)}</strong>${chip('At the gate', 'amber')}${r.priority <= 3 ? chip(`P${r.priority}`, 'blue') : ''}</div>
        <div class="fs-sm">${esc(r.area?.name || '')} · <strong>${r.bags}</strong> bag(s) · ${esc(r.driver?.name || '')}</div>
        <div class="fs-xs muted">Arrived ${esc(fmtDateTime(r.trip.arrived_at))}</div>
        <button type="button" class="btn btn-secondary" data-open="${esc(r.trip.id)}">Start receiving</button>
      </div>`).join('')}</div>`
      : '<div class="state-block"><p>No trucks waiting. Trucks appear here once Transport marks them arrived at the gate — see <a href="#/upcoming">Upcoming</a>.</p></div>'}`;
  el.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => navigate(`#/receiving/${/** @type {HTMLElement} */ (b).dataset.open}`)));
}

/* ───────── one truck ───────── */

/** Every bag on the truck — shown once the truck QR has been scanned. */
function loadHtml() {
  const p = wh.truckLoad(S(), tripId, user());
  const flights = [...new Set(p.bags.map((b) => flightLabel(S().flights.find((f) => f.id === b.flight_id))).filter(Boolean))];
  return `
    <div class="row gap-3 wrap mb" style="align-items:center">
      <strong class="fs-lg">${p.bags.length}</strong>
      <span class="fs-sm muted">bag(s) on this truck${flights.length ? ` · ${esc(flights.join(', '))}` : ''}</span>
      ${!p.bags.length ? chip('Nothing was loaded', 'red') : p.blocked.length ? chip(`${p.blocked.length} can't be received`, 'red') : chip('All on board', 'green')}
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Airline tag</th><th>Traveler</th><th>Flight</th><th>Weight</th><th>Status</th></tr></thead>
      <tbody>${p.bags.map((b) => {
    const onBoard = b.status === 'Loaded to Collection Truck';
    return `<tr><td class="mono fs-sm">${esc(b.airline_tag_no || '—')}</td>
      <td>${esc(S().travelers.find((t) => t.id === b.traveler_id)?.name || '—')}</td>
      <td>${esc(flightLabel(S().flights.find((f) => f.id === b.flight_id)) || '—')}</td>
      <td>${b.weight_kg != null ? `${esc(b.weight_kg)} kg` : '—'}</td>
      <td>${onBoard ? chip('On the truck', 'blue') : chip(b.status, 'red')}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}

function drawTruck() {
  scanner?.destroy(); scanner = null;
  const t = trip();
  if (!t) { el.innerHTML = '<div class="state-block"><p>Truck not found.</p><a class="btn btn-primary" href="#/receiving">Back to receiving</a></div>'; return; }
  const area = S().collectionAreas.find((a) => a.id === t.area_from);
  // Which doors this truck actually collected from — a run now visits buildings, not a district.
  const from = (t.stops || []).filter(stopLoaded)
    .map((x) => S().residences.find((r) => r.id === x.residence_id)?.building).filter(Boolean);
  const truckScanned = !!t.receiving?.truck_scan_at;
  const done = !!t.receiving?.completed_at;

  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">${esc(t.truck_id)}</h1>
      <p class="page-subtitle">${esc(from.length ? from.join(' · ') : area?.name || '')} → warehouse · ${t.bag_ids.length} bag(s) on board · ${chip(done ? 'Received' : truckScanned ? 'Unloading' : 'At the gate', done ? 'green' : 'amber')}</p>
      ${from.length ? `<p class="fs-xs muted">${esc(area?.name || '')} · ${from.length} building(s)</p>` : ''}</div></div>
    ${done ? `<div class="card stack gap-2"><h2 class="section-title">Received</h2>
        <p class="fs-sm">${t.bag_ids.length} bag(s) are in the warehouse. The 2-hour warehouse clock started at ${esc(fmtDateTime(t.receiving.completed_at))}.</p>
        <div class="action-bar"><a class="btn btn-primary" href="#/screening">Go to screening</a>
          <span class="action-alt"><a class="btn" href="#/receiving">Next truck</a></span></div></div>`
    : truckScanned ? `<div class="card stack gap-2">
        <h2 class="section-title">On this truck</h2>
        <p class="fs-sm muted">${esc(t.truck_id)} is confirmed. Check the bags below, then receive them into the warehouse.</p>
        ${loadHtml()}
        <p class="fs-xs muted">Receiving advances every bag to “Received at Warehouse”.</p>
        <div class="action-bar"><button type="button" class="btn btn-primary btn-lg" id="complete">Receive the bags</button></div></div>`
    : `<div class="card stack gap-3">
        <h2 class="section-title">Scan the truck QR code</h2>
        <p class="fs-sm muted">Confirm this is ${esc(t.truck_id)} before anything comes off — bags are never counted against the wrong truck. Once confirmed, every bag on the truck is listed here.</p>
        <div id="scanner-host"></div>
      </div>`}
    <a class="btn btn-ghost mt" href="#/receiving">&larr; Back to receiving</a>`;

  if (done) return;
  if (!truckScanned) {
    scanner = createScanner(el.querySelector('#scanner-host'), {
      hint: 'Scan truck QR',
      onScan: (scan) => {
        const r = runScan((s, c) => wh.startReceiving(s, tripId, scan, c));
        if (r.ok) setTimeout(drawTruck, 600);
        return { ok: r.ok, message: r.message };
      },
    });
  }

  el.querySelector('#complete')?.addEventListener('click', () => {
    const r = run((s, c) => wh.completeReceiving(s, tripId, c));
    if (!r) return;
    toast(r.ok ? `${r.received} bag(s) received.` : r.message, r.ok ? 'success' : 'error');
    drawTruck();
  });
}

function draw() {
  if (!el) return;
  try { if (tripId) drawTruck(); else drawQueue(); } catch (err) {
    el.innerHTML = `<div class="state-block error-state"><p>${esc(err.message)}</p><a class="btn btn-primary" href="#/receiving">Back to receiving</a></div>`;
  }
}
