/**
 * Transport Manager: run one trip.
 *   Collection: one card per BUILDING on the run — count it, load it, or leave it behind — then
 *               depart with what is on board and arrive at the warehouse. A mismatch blocks only
 *               its own building; stops still pending at departure are reported to Ops.
 *   Airport:    the warehouse loads and closes the truck → seal it and drive → arrive at the
 *               airport gate, where the Coordinator checks the seal and offloads.
 */
import { S, user, run, runScan, chip } from '../../data.js';
import { createScanner } from '../../../../shared/ui/scanner.js';
import * as tr from '../../../../shared/services/transportService.js';
import { esc, fmtDateTime, toast, openDrawer, closeDrawer } from '../../ui.js';
import { navigate } from '../../router.js';

let el = null;
let tripId = null;
let scanner = null;
export function render(params, app) { el = app; tripId = params.id; draw(); return { destroy, refresh: draw, poll: () => { if (!el?.querySelector('#truck-scan-host')) draw(); } }; }
export function destroy() { scanner?.destroy(); scanner = null; el = null; tripId = null; }

function draw() {
  if (!el) return;
  const trip = S().trips.find((t) => t.id === tripId);
  if (!trip) { el.innerHTML = '<div class="state-block"><p>Trip not found.</p><a class="btn btn-primary" href="#/collection-trips">Back to trips</a></div>'; return; }
  const airport = trip.type === 'Airport';
  const truck = S().trucks.find((t) => t.id === trip.truck_id);
  const driver = S().drivers.find((d) => d.id === trip.driver_id);
  const buildings = (trip.stops || [])
    .map((x) => S().residences.find((r) => r.id === x.residence_id)?.building).filter(Boolean);
  const area = S().collectionAreas.find((a) => a.id === trip.area_from)?.name || '';
  const where = airport
    ? `${S().warehouses.find((w) => w.id === trip.warehouse_id)?.name || 'Warehouse'} → ${S().airports.find((a) => a.id === trip.airport_id)?.code || 'airport'}`
    : (buildings.join(' · ') || `${area} pickup`);
  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">${esc(where)}</h1>
      <p class="page-subtitle">${esc(trip.id)} · ${esc(airport ? '' : area)}${airport ? '' : ' · '}${esc(truck?.id || '')} / ${esc(driver?.name || '')} · ${chip(trip.status, trip.status === 'Arrived' ? 'green' : 'blue')}</p></div></div>
    ${airport ? airportBody(trip) : collectionBody(trip)}
    <p class="fs-xs muted mt">Dispatched ${esc(fmtDateTime(trip.dispatched_at))}${trip.seal_no ? ` · sealed ${esc(trip.seal_no)}` : ''}</p>
    <a class="btn btn-ghost mt" href="#/${airport ? 'airport-trips' : 'collection-trips'}">&larr; Back to ${airport ? 'airport' : 'collection'} trips</a>`;
  if (airport) wireAirport(trip); else wireCollection(trip);
}

/* ───────── Collection ───────── */

const STOP_TONE = { Pending: 'blue', Collected: 'green', Mismatch: 'red', Skipped: 'grey' };

/** How many bags are waiting at one building right now, from check-in's hand-off log. */
function waitingAt(residenceId) {
  const stop = tr.pickupStops(S(), user(), { now: Date.now() }).find((r) => r.residence.id === residenceId);
  return { waiting: stop?.bags.checkedIn ?? 0, total: stop?.bags.total ?? 0, readiness: stop?.readiness ?? null };
}

/** One building on the run: count it, load it, or leave it behind. */
function stopCard(trip, stop) {
  const residence = S().residences.find((r) => r.id === stop.residence_id);
  const { waiting, total, readiness } = waitingAt(stop.residence_id);
  const open = ['Dispatched', 'Loaded'].includes(trip.status) && ['Pending', 'Mismatch'].includes(stop.status);

  return `<div class="card stack gap-3">
    <div class="row gap-2 wrap" style="justify-content:space-between;align-items:baseline">
      <h2 class="section-title" style="margin:0">${esc(residence?.building || stop.residence_id)}</h2>
      ${chip(stop.status, STOP_TONE[stop.status] || 'grey')}
    </div>
    <p class="fs-xs muted">${esc([residence?.street, residence?.district].filter(Boolean).join(', '))}${readiness ? ` · check-in is “${esc(readiness)}”` : ''}</p>
    ${stop.status === 'Collected' ? `<p class="fs-sm muted">${stop.loaded_count} bag(s) on board.</p>` : ''}
    ${stop.status === 'Skipped' ? `<p class="fs-sm muted">Left behind${stop.note ? `: ${esc(stop.note)}` : ''}. Ops has been told.</p>` : ''}
    ${open ? `
      <p class="fs-sm muted">The check-in log shows <strong>${waiting}</strong> of ${total} bag(s) handed over here. Count the bags actually presented and type the number — a mismatch raises an exception and blocks this building only.</p>
      <form class="row gap-2 wrap" data-load="${esc(stop.residence_id)}" style="align-items:center">
        <input type="number" name="presented" min="0" inputmode="numeric" required placeholder="Bags counted" aria-label="Bags presented at ${esc(residence?.building || '')}" />
        <button type="submit" class="btn btn-secondary">Confirm count &amp; load</button>
        <button type="button" class="btn btn-ghost" data-skip="${esc(stop.residence_id)}">Leave behind</button>
      </form>` : ''}
  </div>`;
}

function collectionBody(trip) {
  const stops = trip.stops || [];
  const collected = stops.filter((x) => x.status === 'Collected').length;
  const left = stops.filter((x) => x.status === 'Pending' || x.status === 'Mismatch').length;

  if (['Dispatched', 'Loaded'].includes(trip.status)) {
    return `<div class="stack gap-3">
      <div class="card stack gap-2">
        <div class="row gap-2 wrap" style="align-items:center"><h2 class="section-title" style="margin:0">Confirm the truck</h2>
          ${trip.truck_scan_at ? chip(`${trip.truck_id} confirmed`, 'green') : chip('Optional', 'grey')}</div>
        ${trip.truck_scan_at ? '' : `<p class="fs-sm muted">Scan the QR label on ${esc(trip.truck_id)} once at the first building. Bags are not scanned here — the count below is what matches.</p><div id="truck-scan-host"></div>`}
      </div>
      ${stops.map((stop) => stopCard(trip, stop)).join('')}
      <div class="card stack gap-3">
        <h2 class="section-title">${collected ? `${trip.bag_ids.length} bag(s) on board from ${collected} building(s)` : 'Nothing loaded yet'}</h2>
        <p class="fs-sm muted">${collected
    ? `Depart when you are done here.${left ? ` ${left} building(s) not collected will be left behind and reported to Ops.` : ''}`
    : 'Load at least one building before departing.'}</p>
        <button type="button" class="btn btn-primary btn-lg" id="depart" ${collected ? '' : 'disabled'}>Depart for warehouse</button>
      </div>
    </div>`;
  }
  if (trip.status === 'En Route') {
    return `<div class="card stack gap-3">
      <h2 class="section-title">En route — ${trip.bag_ids.length} bag(s)</h2>
      <p class="fs-sm muted">From ${collected} building(s). Mark arrival once you reach the warehouse gate.</p>
      <button type="button" class="btn btn-primary btn-lg" id="arrive">Arrived at warehouse</button>
    </div>`;
  }
  return `<div class="card stack gap-2"><h2 class="section-title">Trip complete</h2><p class="fs-sm muted">${trip.bag_ids.length} bag(s) from ${collected} building(s) handed off at the warehouse gate.</p></div>`;
}

function wireCollection(trip) {
  const host = el.querySelector('#truck-scan-host');
  scanner?.destroy(); scanner = null;
  if (host) {
    scanner = createScanner(host, {
      hint: 'Scan the truck QR code',
      onScan: (scan) => {
        const r = runScan((s, c) => tr.scanCollectionTruck(s, trip.id, scan, c));
        if (r.ok) setTimeout(draw, 400);
        return { ok: r.ok, message: r.message };
      },
    });
  }
  el.querySelectorAll('[data-load]').forEach((form) => form.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = String(new FormData(form).get('presented') ?? '').trim();
    if (raw === '') { toast('Count the bags at this building and type the number first.', 'error'); return; }
    const presented = Number(raw);
    const r = run((s, c) => tr.loadStop(s, trip.id, form.dataset.load, { presented }, c));
    if (!r) return; // threw — run() already toasted the error
    toast(r.ok ? `${r.bagsLoaded} bag(s) loaded.` : r.message, r.ok ? 'success' : 'error');
    draw();
  }));
  el.querySelectorAll('[data-skip]').forEach((b) => b.addEventListener('click', () => {
    const residence = S().residences.find((r) => r.id === b.dataset.skip);
    const d = openDrawer({
      title: `Leave ${residence?.building || 'this building'} behind`,
      bodyHtml: `<p class="fs-sm muted">The bags stay with the travelers and Ops is told, so the building still owes the flight its bags.</p>
        <div class="field"><label for="sk-why">Reason <span class="req">*</span></label><input id="sk-why" placeholder="e.g. Nobody at the door" /></div>`,
      footerHtml: '<button type="button" class="btn btn-primary" id="sk-go">Leave behind</button>',
    });
    d.el.querySelector('#sk-go').addEventListener('click', () => run(
      (s, c) => tr.skipStop(s, trip.id, b.dataset.skip, d.el.querySelector('#sk-why').value, c),
      'Building left behind — Ops notified.',
      () => { closeDrawer(); draw(); },
    ));
  }));
  el.querySelector('#depart')?.addEventListener('click', () => run((s, c) => tr.departTrip(s, trip.id, c), 'Departed for the warehouse.', draw));
  el.querySelector('#arrive')?.addEventListener('click', () => run((s, c) => tr.arriveAtWarehouse(s, trip.id, c), 'Arrived — trip complete.', () => { draw(); setTimeout(() => navigate('#/collection-trips'), 1200); }));
}

/* ───────── Airport run ───────── */

function airportBody(trip) {
  if (trip.status === 'Dispatched') {
    return `<div class="card stack gap-2">
      <h2 class="section-title">Waiting for the warehouse</h2>
      <p class="fs-sm muted">${esc(trip.truck_id)} is at the warehouse screening area. The Warehouse Manager screens the bags, scans the truck once and matches the count (${trip.bag_ids.length} on board so far). Seal the truck once they close the load.</p>
    </div>`;
  }
  if (trip.status === 'Loaded') {
    return `<div class="card stack gap-3">
      <h2 class="section-title">Seal and drive — ${trip.bag_ids.length} bag(s)</h2>
      <p class="fs-sm muted">Fit a numbered seal to the door and record it here. The Airport Coordinator checks this exact number at the gate; every bag moves to <strong>In Transit to Airport</strong>.</p>
      <form id="seal-form" class="row gap-2 wrap">
        <input type="text" id="seal-no" placeholder="Seal number, e.g. SEAL-4471" autocomplete="off" required />
        <button type="submit" class="btn btn-primary btn-lg">Seal &amp; depart</button>
      </form>
    </div>`;
  }
  if (trip.status === 'En Route') {
    return `<div class="card stack gap-3">
      <h2 class="section-title">En route to the airport — ${trip.bag_ids.length} bag(s)</h2>
      <p class="fs-sm muted">Seal <strong>${esc(trip.seal_no || '—')}</strong>. Mark arrival at the airport gate; the Coordinator checks the seal before the doors open.</p>
      <button type="button" class="btn btn-primary btn-lg" id="arrive-airport">Arrived at the airport</button>
    </div>`;
  }
  const offloaded = !!trip.offload?.completed_at;
  return `<div class="card stack gap-2">
    <h2 class="section-title">${offloaded ? 'Run complete' : 'At the airport gate'}</h2>
    <p class="fs-sm muted">${offloaded
      ? `${trip.bag_ids.length} bag(s) were received at the airport. The truck and driver are free again.`
      : `${trip.bag_ids.length} bag(s) are waiting for the Airport Coordinator to check seal ${esc(trip.seal_no || '—')} and offload. The truck stays on this run until it is empty.`}</p>
  </div>`;
}

function wireAirport(trip) {
  el.querySelector('#seal-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const sealNo = el.querySelector('#seal-no').value;
    run((s, c) => tr.departForAirport(s, trip.id, { sealNo }, c), (t) => `Sealed ${t.seal_no} — ${t.bag_ids.length} bag(s) in transit.`, draw);
  });
  el.querySelector('#arrive-airport')?.addEventListener('click', () => run((s, c) => tr.arriveAtAirport(s, trip.id, c), 'Arrived — the Coordinator has been told.', draw));
}
