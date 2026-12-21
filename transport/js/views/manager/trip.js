/**
 * Transport Manager: run one trip.
 *   Collection: one card per BUILDING on the run — count it, load it, or leave it behind — then
 *               depart with what is on board and arrive at the warehouse. A mismatch blocks only
 *               its own building; stops still pending at departure are reported to Ops.
 *   Airport:    the warehouse loads, seals and issues the Transport voucher → drive → arrive at the
 *               airport gate, where the Coordinator checks the seal and offloads.
 */
import { S, user, run, runScan, chip } from '../../data.js';
import { tripTimes } from '../../../../shared/services/truckTimingService.js';
import { createScanner } from '../../../../shared/ui/scanner.js';
import * as tr from '../../../../shared/services/transportService.js';
import { roadChanges, voucherNo, voucherProblem, voucherStatus } from '../../../../shared/transportVoucher.js';
import { printVoucher } from '../../../../shared/ui/transportVoucherPrint.js';
import { esc, fmtTime, fmtDateTime, toast, openDrawer, closeDrawer } from '../../ui.js';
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

/** "Siti Rahmah, flat 412 (2)" for each traveler: whose bags are in the pile. */
const people = (list) => list.map((x) => `${esc(x.traveler?.name || '—')}${x.residence?.flat_no ? `, flat ${esc(x.residence.flat_no)}` : ''} (${x.bags})`).join(' · ');

/** Due, or here; then how that fits with when the bags are ready. */
function timeLine(stop, t) {
  const wait = t.waitMinutes;
  const fit = !t.readyAt ? '' : wait > 0 ? ` · <span class="text-danger">the bags wait about ${wait} min</span>` : wait < 0 ? ` · loading starts about ${esc(fmtTime(t.readyAt))}` : '';
  return `<div class="row gap-2 wrap" style="align-items:center"><span class="fs-sm">${t.arrived ? `Truck here since <strong>${esc(fmtTime(t.eta))}</strong>` : `Truck due about <strong>${esc(fmtTime(t.eta))}</strong>`}${fit}</span>
    ${t.arrived ? '' : `<button type="button" class="btn btn-secondary" data-arrived="${esc(stop.residence_id)}">Truck arrived</button>`}</div>`;
}

/** One building on the run: one count for everyone living there, load it, or leave it behind. */
function stopCard(trip, stop, time) {
  const now = tr.tripStop(S(), stop);
  const { residence, readiness, toLoad, withCheckin } = now;
  const waiting = now.fits.length;
  const onBoard = stop.loaded_count || 0;
  const atDoor = ['Dispatched', 'Loaded'].includes(trip.status);
  // Loaded once, and check-in has handed more over since: the same building is counted again, new bags only.
  const more = stop.status === 'Collected' && waiting > 0;
  const open = atDoor && (['Pending', 'Mismatch'].includes(stop.status) || more);
  const rest = withCheckin.reduce((n, x) => n + x.bags, 0);

  return `<div class="card stack gap-3" data-stop="${esc(stop.residence_id)}">
    <div class="row gap-2 wrap" style="justify-content:space-between;align-items:baseline">
      <h2 class="section-title" style="margin:0">${esc(residence?.building || stop.residence_id)}</h2>
      ${chip(stop.status, STOP_TONE[stop.status] || 'grey')}
    </div>
    <p class="fs-xs muted">${esc([residence?.street, residence?.district].filter(Boolean).join(', '))}${open ? ` · check-in is “${esc(readiness)}”` : ''}</p>
    ${atDoor && time && stop.status !== 'Collected' ? timeLine(stop, time) : ''}
    ${onBoard ? `<p class="fs-sm muted">${onBoard} bag(s) on board.${stop.left_count ? ` ${stop.left_count} were not ready and stayed; Ops has been told.` : ''}</p>` : ''}
    ${stop.status === 'Skipped' ? `<p class="fs-sm muted">${onBoard ? 'The rest was left' : 'Left'} behind${stop.note ? `: ${esc(stop.note)}` : ''}. Ops has been told.</p>` : ''}
    ${open && waiting ? `<p class="fs-sm">${more || onBoard ? 'Handed over since' : 'Handed over'}: <strong data-logged="${waiting}">${waiting} bag(s)</strong> from ${toLoad.length} traveler(s).<br /><span class="fs-xs muted">${people(toLoad)}</span></p>` : ''}
    ${atDoor && now.tooMany ? `<p class="fs-sm text-danger">${esc(trip.truck_id)} has no room for ${now.tooMany} more bag(s) handed over here. ${now.needTruck ? '<a href="#/">Send another truck from Dispatch</a>.' : 'Another truck is already coming for them.'}</p>` : ''}
    ${atDoor && rest && stop.status !== 'Skipped' ? `<p class="fs-xs muted">Still with check-in: ${rest} bag(s) — ${people(withCheckin)}</p>` : ''}
    ${open ? `
      <p class="fs-sm muted">${waiting
    ? `Count ${onBoard ? 'the new bags only' : now.tooMany ? 'only the bags of the travelers named above' : 'all the bags presented at this building, together'}, and type the number. A wrong count loads nothing here and blocks this building only.`
    : 'Nothing has been handed over here yet. Wait for check-in, or do another building first.'}</p>
      <form class="row gap-2 wrap" data-load="${esc(stop.residence_id)}" style="align-items:center">
        <input type="number" name="presented" min="0" inputmode="numeric" required placeholder="Bags counted" aria-label="Bags presented at ${esc(residence?.building || '')}" />
        <button type="submit" class="btn btn-secondary">Confirm count &amp; load</button>
        ${more ? '' : `<button type="button" class="btn btn-ghost" data-skip="${esc(stop.residence_id)}">Leave behind</button>`}
      </form>` : ''}
  </div>`;
}

function collectionBody(trip) {
  const stops = trip.stops || [];
  const collected = stops.filter(tr.stopLoaded).length;
  const left = stops.filter((x) => x.status === 'Pending' || x.status === 'Mismatch').length;

  const times = tripTimes(S(), trip, Date.now());
  if (['Dispatched', 'Loaded'].includes(trip.status)) {
    const partly = stops.filter((x) => x.status === 'Collected').reduce((n, x) => n + tr.tripStop(S(), x).leftBehind, 0);
    return `<div class="stack gap-3">
      <div class="card stack gap-2">
        <div class="row gap-2 wrap" style="align-items:center"><h2 class="section-title" style="margin:0">Confirm the truck</h2>
          ${trip.truck_scan_at ? chip(`${trip.truck_id} confirmed`, 'green') : chip('Optional', 'grey')}</div>
        ${trip.truck_scan_at ? '' : `<p class="fs-sm muted">Scan the QR label on ${esc(trip.truck_id)} once at the first building. Bags are not scanned here — the count below is what matches.</p><div id="truck-scan-host"></div>`}
      </div>
      ${stops.map((stop) => stopCard(trip, stop, times.stops.find((x) => x.stop === stop))).join('')}
      <div class="card stack gap-3">
        <h2 class="section-title">${collected ? `${trip.bag_ids.length} bag(s) on board from ${collected} building(s)` : 'Nothing loaded yet'}</h2>
        <p class="fs-sm muted">${collected
    ? `Depart when you are done here.${left ? ` ${left} building(s) not collected will be left behind and reported to Ops.` : ''}${partly ? ` ${partly} bag(s) at buildings already loaded are not on board; they go back on Dispatch and Ops is told.` : ''}`
    : 'Load at least one building before departing.'}</p>
        <button type="button" class="btn btn-primary btn-lg" id="depart" ${collected ? '' : 'disabled'}>Depart for warehouse</button>
      </div>
    </div>`;
  }
  if (trip.status === 'En Route') {
    return `<div class="card stack gap-3">
      <h2 class="section-title">En route — ${trip.bag_ids.length} bag(s)</h2>
      <p class="fs-sm muted">From ${collected} building(s). Due at the warehouse about ${esc(fmtTime(times.warehouseAt))}. Mark arrival once you reach the gate.</p>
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
  el.querySelectorAll('[data-arrived]').forEach((b) => b.addEventListener('click', () => run((s, c) => tr.markTruckArrived(s, trip.id, b.dataset.arrived, c), (r) => `Truck arrived at ${r.building}.`, draw)));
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

/** The voucher after the truck left: number, state and the notes the driver's paper must carry. */
function voucherLines(trip) {
  const status = voucherStatus(trip);
  if (!status) return '';
  const changes = roadChanges(S(), trip);
  return `<p class="fs-sm" id="voucher-state">Transport voucher <strong class="mono">${esc(voucherNo(trip))}</strong> ${chip(status.label, status.tone)}</p>
    ${changes.map((c) => `<p class="fs-sm" data-road-change><strong>${esc(fmtTime(c.at))}:</strong> ${esc(c.text)}${c.seal ? ` New seal ${esc(c.seal)}.` : ''}</p>`).join('')}
    ${changes.length && !status.total ? '<p class="fs-sm"><strong>Tell the driver to write the change on the paper by hand.</strong></p>' : ''}`;
}

function airportBody(trip) {
  if (trip.status === 'Dispatched') {
    return `<div class="card stack gap-2">
      <h2 class="section-title">Waiting for the warehouse</h2>
      <p class="fs-sm muted">${esc(trip.truck_id)} is at the warehouse screening area. The Warehouse Manager screens the bags, scans the truck once and matches the count (${trip.bag_ids.length} on board so far). You can depart once they have sealed it and issued the transport voucher.</p>
    </div>`;
  }
  if (trip.status === 'Loaded') {
    const problem = voucherProblem(trip);
    const v = trip.transport_voucher;
    if (problem) {
      return `<div class="card stack gap-2"><h2 class="section-title">Waiting for the transport voucher</h2>
        <p class="fs-sm">${esc(problem)}</p></div>`;
    }
    return `<div class="card stack gap-3" id="voucher">
      <h2 class="section-title">Ready to leave — ${trip.bag_ids.length} bag(s)</h2>
      <p class="fs-sm">Transport voucher <strong class="mono">${esc(voucherNo(trip))}</strong> · seal <strong class="mono">${esc(v.seal_no)}</strong> · ${esc(v.driver.name || '—')} · ${esc(v.flights.map((f) => `${f.code || '—'} (${f.bags.length})`).join(', '))}</p>
      <p class="fs-sm muted">Check that the driver has the signed paper. Every bag then moves to <strong>In Transit to Airport</strong>.</p>
      <div class="action-bar"><button type="button" class="btn btn-primary" id="depart-airport">Depart</button>
        <span class="action-alt"><button type="button" class="btn btn-secondary" id="print-voucher">Print voucher</button></span></div>
    </div>`;
  }
  if (trip.status === 'En Route') {
    return `<div class="card stack gap-3">
      <h2 class="section-title">En route to the airport — ${trip.bag_ids.length} bag(s)</h2>
      <p class="fs-sm muted">Seal <strong>${esc(trip.seal_no || '—')}</strong>. Mark arrival at the airport gate; the Coordinator checks the seal before the doors open.</p>
      ${voucherLines(trip)}
      <button type="button" class="btn btn-primary btn-lg" id="arrive-airport">Arrived at the airport</button>
      ${trip.transport_voucher ? '<button type="button" class="btn btn-secondary" id="print-voucher">Print voucher</button>' : ''}
    </div>`;
  }
  const offloaded = !!trip.offload?.completed_at;
  return `<div class="card stack gap-2">
    <h2 class="section-title">${offloaded ? 'Run complete' : 'At the airport gate'}</h2>
    <p class="fs-sm muted">${offloaded
      ? `${trip.bag_ids.length - (trip.offload.missing_bag_ids?.length || 0)} of ${trip.bag_ids.length} bag(s) were received at the airport.${trip.offload.missing_bag_ids?.length ? ' The others were reported missing to Ops.' : ''} The truck and driver are free again.`
      : `${trip.bag_ids.length} bag(s) are waiting for the Airport Coordinator to check seal ${esc(trip.seal_no || '—')} and offload. The truck stays on this run until it is empty.`}</p>
    ${voucherLines(trip)}
    ${trip.transport_voucher ? '<div><button type="button" class="btn btn-secondary" id="print-voucher">Print voucher</button></div>' : ''}
  </div>`;
}

function wireAirport(trip) {
  el.querySelector('#depart-airport')?.addEventListener('click', () => run((s, c) => tr.departForAirport(s, trip.id, c), (t) => `${voucherNo(t)} is on the road — ${t.bag_ids.length} bag(s) in transit.`, draw));
  el.querySelectorAll('#print-voucher').forEach((b) => b.addEventListener('click', () => printVoucher(trip, trip.transport_voucher, roadChanges(S(), trip))));
  el.querySelector('#arrive-airport')?.addEventListener('click', () => run((s, c) => tr.arriveAtAirport(s, trip.id, c), 'Arrived — the Coordinator has been told.', draw));
}
