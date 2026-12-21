/**
 * Transport Manager home: the buildings waiting for a truck, grouped by collection area.
 *
 * A stop is ONE BUILDING, however many travelers live there. Tick the buildings one truck should visit, pick a driver and a truck, and
 * dispatch — a building becomes dispatchable the moment Backend verifies it, so the truck can be on
 * its way before the Check-in Staff have finished at the door. Every stop on one truck must be in
 * the same area, which is why the tick boxes live inside an area's own form.
 */
import { S, user, run, chip } from '../../data.js';
import * as tr from '../../../../shared/services/transportService.js';
import * as tt from '../../../../shared/services/truckTimingService.js';
import { SEND_LABELS } from '../../../../shared/time/truckTiming.js';
import { esc, fmtTime, openDrawer, closeDrawer, toast } from '../../ui.js';
import { nextCardHtml, wireNextCard } from '../../../../shared/ui/dashboard.js';

let el = null;
export function render(params, app) { el = app; draw(); return { destroy, refresh: draw, poll: () => { if (!el?.querySelector('input[name="stop"]:checked')) draw(); } }; } // a redraw would lose the ticks
export function destroy() { el = null; }

const ALERT_LABEL = { red: 'Red — bags behind schedule', amber: 'Amber — a stage is running late' };

function tripLine(t) {
  const driver = S().drivers.find((d) => d.id === t.driver_id);
  const truck = S().trucks.find((x) => x.id === t.truck_id);
  return `<li class="row gap-2 wrap fs-sm" style="justify-content:space-between">
    <span><a class="mono" href="#/trips/${esc(t.id)}">${esc(t.id)}</a> · ${chip(t.status, t.status === 'En Route' ? 'blue' : 'amber')} · ${esc(truck?.id || '')} / ${esc(driver?.name || '')}</span>
    <span class="row gap-2">
      <a class="btn btn-ghost" href="#/trips/${esc(t.id)}">Open</a>
      <button type="button" class="btn btn-ghost" data-reroute="${esc(t.id)}">Reroute</button>
    </span>
  </li>`;
}

const READINESS_TONE = { Verified: 'blue', 'Checking in': 'amber', Ready: 'green', Collected: 'grey', Blocked: 'red' };
const READINESS_HINT = {
  Verified: 'Verified by Backend — check-in has not arrived yet',
  'Checking in': 'Check-in Staff are at the door',
  Ready: 'Bags handed over — load them',
  Collected: 'Already on a truck',
  Blocked: 'Cancelled or rescheduled — do not send a truck',
};

const SEND = { late: { text: 'Late', tone: 'red' }, send_now: { text: 'Send now', tone: 'green' }, get_ready: { text: 'Get ready', tone: 'amber' }, later: { text: 'Later', tone: 'grey' } };
const span = (from, to) => `${fmtTime(from)}–${fmtTime(to)}`;
const urgent = (t) => t && ['late', 'send_now'].includes(t.label);

/** When to send, in one sentence: the ready time, the drive and the window. */
function sendText(t) {
  if (!t || t.basis === 'none') return 'No collector works this area, so there is no ready time yet.';
  const drive = `drive ${t.drive} min`;
  if (t.basis === 'waiting') return `Bags have been waiting since ${fmtTime(t.readyAt)} · ${drive}`;
  const ready = t.basis === 'estimate' ? `Ready about ${fmtTime(t.readyAt)} (estimate, the collector has not set off)` : `Ready ${fmtTime(t.readyAt)}`;
  const when = t.label === 'late' ? `leaving now, the bags wait about ${t.waitMinutes} min` : `send ${span(t.from, t.to)}`;
  return `${ready} · ${drive} · ${when}`;
}
const sendRank = (t) => (t ? SEND_LABELS.indexOf(t.label) : SEND_LABELS.length);
const bySend = (a, b) => sendRank(a) - sendRank(b) || (a?.from ?? Infinity) - (b?.from ?? Infinity);

/** One building: who lives there, what it owes the flight, and how ready it is. */
function stopRow(stop) {
  const people = stop.travelers.map((x) => `${esc(x.traveler?.name || '—')}${x.residence?.flat_no ? `, flat ${esc(x.residence.flat_no)}` : ''}`);
  // A hotel can hold a whole group: name the first few, count the rest.
  const who = people.slice(0, 3).join(' · ') + (people.length > 3 ? ` · and ${people.length - 3} more` : '');
  return `<label class="stop-row">
    <input type="checkbox" name="stop" value="${esc(stop.residence.id)}" />
    <span class="stop-main">
      <span class="stop-top">
        <strong>${esc(stop.residence.building)}</strong>
        ${stop.send ? chip(SEND[stop.send.label].text, SEND[stop.send.label].tone) : ''}
        ${chip(stop.readiness, READINESS_TONE[stop.readiness] || 'grey')}
        ${people.length > 1 ? `<span class="fs-xs">${people.length} travelers</span>` : ''}
        ${stop.flights.length ? `<span class="fs-xs muted mono">${esc(stop.flights.map((f) => f.code).join(' · '))}</span>` : ''}
      </span>
      <span class="fs-xs muted">${esc(stop.residence.street || stop.residence.district || '')}${who ? ` — ${who}` : ''}</span>
      <span class="fs-xs stop-send">${esc(sendText(stop.send))}</span>
      ${stop.send?.afterClose ? `<span class="fs-xs text-danger">Collection closes at ${esc(fmtTime(stop.send.closesAt))}, before everyone here is checked in. Plan to take what is ready.</span>` : ''}
      <span class="fs-xs muted">${stop.bags.handedOver} of ${stop.bags.outstanding} bag(s) handed over${stop.bags.loaded ? ` · ${stop.bags.loaded} already collected` : ''} · ${esc(READINESS_HINT[stop.readiness] || '')}</span>
    </span>
  </label>`;
}

function row(r) {
  const alertClass = r.alertLevel ? `alert-${r.alertLevel}` : '';
  const stops = r.stops;
  const waiting = stops.reduce((n, x) => n + x.bags.handedOver, 0);
  const drivers = S().drivers.filter((d) => d.status === 'Available');
  const trucks = tr.freeTrucks(S());
  return `<div class="board-row ${alertClass}">
    <div class="board-top">
      <strong>${esc(r.area.name)}</strong>
      <span class="row gap-2 wrap">
        ${r.priorityRank < 99 ? chip(`P${r.priorityRank}`, 'blue') : ''}
        ${r.alertLevel ? chip(ALERT_LABEL[r.alertLevel], r.alertLevel) : ''}
        <span class="fs-sm muted">${stops.length} building(s) · ${waiting} bag(s) handed over</span>
      </span>
    </div>
    ${r.openTrips.length ? `<ul class="stack gap-2">${r.openTrips.map(tripLine).join('')}</ul>` : ''}
    ${stops.length ? `
      <form class="stack gap-3" data-dispatch="${esc(r.area.id)}">
        <div class="stop-list">${stops.map(stopRow).join('')}</div>
        <div class="form-row">
          <select name="driverId" aria-label="Driver">${drivers.map((d) => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('') || '<option value="">No driver available</option>'}</select>
          <select name="truckId" aria-label="Truck">${trucks.map((t) => `<option value="${esc(t.id)}">${esc(t.id)} (${t.capacity_bags} bags)</option>`).join('') || '<option value="">No truck available</option>'}</select>
          <button type="submit" class="btn btn-primary" data-send disabled data-fleet="${drivers.length && trucks.length ? 'ok' : 'none'}">Send truck</button>
        </div>
        <p class="form-hint" data-send-hint aria-live="polite">Tick a building first.</p>
      </form>` : ''}
    ${!stops.length && !r.openTrips.length
    ? '<p class="fs-sm muted">Nothing to dispatch yet. A building appears here once Backend verifies a traveler living in it.</p>'
    : ''}
  </div>`;
}

/**
 * Airport runs: once bags are received at the warehouse the Manager sends a driver and truck to the
 * screening area — no request needed, and screening need not be done. The warehouse screens, loads
 * it and closes the load; the Manager then seals it and drives it to the airport (Airport trips screen).
 */
function airportRow(wh) {
  const cancelled = new Set(S().flights.filter((f) => f.status === 'Cancelled').map((f) => f.id));
  const here = S().bags.filter((b) => b.warehouse_id === wh.id && !cancelled.has(b.flight_id));
  const toScreen = here.filter((b) => b.status === 'Received at Warehouse').length;
  const screened = here.filter((b) => b.status === 'Screened').length;
  const waiting = toScreen + screened;
  const open = S().trips.filter((t) => t.type === 'Airport' && t.warehouse_id === wh.id && ['Dispatched', 'Loaded', 'En Route'].includes(t.status));
  const plan = tt.airportPlan(S(), wh.id, Date.now());
  if (!waiting && !open.length && !plan) return '';
  const atWarehouse = open.some((t) => t.status !== 'En Route'); // one that has left does not block the next
  const send = plan && !plan.truck ? plan : null;
  return `<div class="board-row">
    <div class="board-top"><strong>${esc(wh.name)}</strong>
      <span class="row gap-2 wrap"><span class="fs-sm muted">${waiting} bag(s) waiting for the airport — ${toScreen} to screen, ${screened} screened</span></span></div>
    ${open.length ? `<ul class="stack gap-2">${open.map(tripLine).join('')}</ul>` : ''}
    ${plan ? `<p class="fs-sm">${plan.started ? `Screening started ${fmtTime(plan.screeningAt)}` : plan.basis === 'waiting' ? `Bags ready for screening since ${fmtTime(plan.screeningAt)}` : `Screening starts about ${fmtTime(plan.screeningAt)}`}
      · ${plan.bags} bag(s)${send && send.basis !== 'waiting' ? ` · send the airport truck ${span(send.from, send.to)}` : ''} ${send ? chip(SEND[send.label].text, SEND[send.label].tone) : chip('Truck sent', 'green')}</p>
      <p class="fs-xs muted">It can leave for the airport about ${fmtTime(plan.leavesAt)}${plan.leaveBy ? `, latest ${fmtTime(plan.leaveBy)}` : ''}.</p>
      ${plan.tooLate ? '<p class="fs-xs text-danger">That is later than cut-off − 2 h. Screen the most urgent flight first.</p>' : ''}
      ${plan.overCapacity ? `<p class="fs-xs text-danger">${plan.bags} bags are more than one truck holds (${plan.overCapacity}). A second truck is needed after this one.</p>` : ''}` : ''}
    ${(waiting > 0 || plan) && !atWarehouse ? `
      <form class="form-row" data-airport="${esc(wh.id)}">
        <select name="driverId" aria-label="Driver">${S().drivers.filter((d) => d.status === 'Available').map((d) => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('') || '<option value="">No driver available</option>'}</select>
        <select name="truckId" aria-label="Truck">${tr.freeTrucks(S()).map((t) => `<option value="${esc(t.id)}">${esc(t.id)} (${t.capacity_bags} bags)</option>`).join('') || '<option value="">No truck available</option>'}</select>
        <button type="submit" class="btn ${urgent(send) || !send ? 'btn-primary' : 'btn-secondary'}">Dispatch airport truck</button>
      </form>` : ''}
  </div>`;
}

function draw() {
  if (!el) return;
  let board; let stops;
  try {
    board = tr.windowBoard(S(), user(), { now: Date.now() });
    const plan = tt.sendPlan(S(), Date.now());
    stops = tr.dispatchableStops(S(), user(), { now: Date.now() }).map((x) => ({ ...x, send: plan.get(tt.buildingKey(x.residence)) || null }))
      .sort((a, b) => bySend(a.send, b.send) || a.priorityRank - b.priorityRank);
  } catch (err) { el.innerHTML = `<div class="state-block error-state"><p>${esc(err.message)}</p></div>`; return; }
  // Each area row carries its own buildings; a truck may only be sent to buildings in one area.
  const byArea = new Map(board.map((r) => [r.area.id, { ...r, stops: [] }]));
  for (const stop of stops) byArea.get(stop.area?.id)?.stops.push(stop);
  const rows = [...byArea.values()]
    .filter((r) => r.stops.length || r.openTrips.length)
    // windowBoard ranks an area by the bags already HANDED OVER, which is 99 for every area until
    // check-in starts. Rank it by its most urgent building instead, or the board would be in an
    // arbitrary order exactly when the Manager needs to see the earliest cut-off first.
    .map((r) => ({ ...r, priorityRank: Math.min(r.priorityRank, ...r.stops.map((x) => x.priorityRank)) }))
    .sort((a, b) => bySend(a.stops[0]?.send, b.stops[0]?.send) || a.priorityRank - b.priorityRank || String(a.area.name).localeCompare(String(b.area.name)));

  // Collection *and* airport runs (reportSummary only covers collection trips).
  const sendNow = stops.filter((x) => urgent(x.send)).length;
  const airportNow = S().warehouses.filter((w) => { const p = tt.airportPlan(S(), w.id, Date.now()); return p && !p.truck && urgent(p); }).length;
  const activeTrips = S().trips.filter((t) => ['Dispatched', 'Loaded', 'En Route'].includes(t.status)).length;
  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Dispatch</h1><p class="page-subtitle">Buildings waiting for a truck — sorted by when the truck has to leave, so it arrives 10–15 minutes before loading</p></div></div>
    ${nextCardHtml([
    { count: sendNow, headline: (n) => `Send a truck now to ${n} building${n === 1 ? '' : 's'}`, detail: 'Leaving now, the truck is there when the bags are ready. Tick the buildings, pick a driver and truck.', scroll: '.board-row', label: 'Choose buildings' },
    { count: airportNow, headline: () => 'Send the airport truck now', detail: 'It has to be at the warehouse before screening starts.', scroll: '[data-airport]', label: 'Choose the truck' },
    { count: stops.length, headline: (n) => `${n} building${n === 1 ? ' is' : 's are'} waiting for a truck`, detail: 'Tick the stops one truck should visit, pick a driver and truck, then send it.', scroll: '.board-row', label: 'Choose buildings' },
    { count: activeTrips, headline: (n) => `${n} truck${n === 1 ? ' is' : 's are'} on the road`, href: '#/collection-trips', label: 'Open Collection trips' },
  ], { idle: 'No building is waiting and no truck is out.' })}
    <div class="kpi-grid">
      <div class="tile"><span class="n">${stops.length}</span><span class="l">Buildings waiting</span></div>
      <div class="tile ${activeTrips ? 'warn' : 'ok'}"><span class="n">${activeTrips}</span><span class="l">Active trips</span></div>
      <div class="tile"><span class="n">${S().drivers.filter((d) => d.status === 'Available').length}</span><span class="l">Drivers available</span></div>
      <div class="tile"><span class="n">${tr.freeTrucks(S()).length}</span><span class="l">Trucks available</span></div>
    </div>
    ${rows.length ? `<div class="stack gap-3">${rows.map(row).join('')}</div>`
    : '<div class="placeholder-card"><p>No building is waiting for a truck. One appears here as soon as Backend verifies a traveler living in it.</p></div>'}
    ${S().warehouses.map(airportRow).join('').trim() ? `<h2 class="section-title" style="margin-block-start:var(--s6)">Airport runs</h2>
      <div class="stack gap-3">${S().warehouses.map(airportRow).join('')}</div>` : ''}`;

  // The button says what it will do, and why it can't yet: nothing ticked → disabled with the reason.
  wireNextCard(el);
  el.querySelectorAll('[data-dispatch]').forEach((form) => {
    const btn = form.querySelector('[data-send]'); const hint = form.querySelector('[data-send-hint]');
    const sync = () => {
      const n = form.querySelectorAll('input[name="stop"]:checked').length;
      const fleet = btn.dataset.fleet === 'ok';
      btn.disabled = !n || !fleet;
      btn.textContent = n ? `Send truck to ${n} building${n === 1 ? '' : 's'}` : 'Send truck';
      hint.textContent = !fleet ? 'No driver or truck is available right now.' : (n ? '' : 'Tick a building first.');
    };
    form.addEventListener('change', sync);
    sync();
  });
  el.querySelectorAll('[data-dispatch]').forEach((form) => form.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const driverId = fd.get('driverId'); const truckId = fd.get('truckId');
    const residenceIds = fd.getAll('stop').map(String);
    if (!driverId || !truckId) return;
    if (!residenceIds.length) { toast('Tick at least one building for this truck.', 'error'); return; }
    run(
      (s, c) => tr.dispatchCollectionTrip(s, { residenceIds, driverId, truckId }, c),
      (t) => `Truck on its way to ${t.stops.length} building(s).`,
      draw,
    );
  }));
  el.querySelectorAll('[data-airport]').forEach((form) => form.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const driverId = fd.get('driverId'); const truckId = fd.get('truckId');
    if (!driverId || !truckId) return;
    run((s, c) => tr.dispatchAirportTrip(s, { warehouseId: form.dataset.airport, driverId, truckId }, c), 'Airport truck dispatched to the warehouse.', draw);
  }));
  el.querySelectorAll('[data-reroute]').forEach((b) => b.addEventListener('click', () => openReroute(b.dataset.reroute)));
}

function openReroute(tripId) {
  const trip = S().trips.find((t) => t.id === tripId);
  const driver = S().drivers.find((d) => d.id === trip.driver_id);
  const truck = S().trucks.find((t) => t.id === trip.truck_id);
  const d = openDrawer({ title: `Reroute ${tripId}`, bodyHtml: `
    <p class="fs-sm muted">Currently ${esc(truck?.id || '')} / ${esc(driver?.name || '')}. Swap the driver and/or truck (the replaced one goes "Off duty").</p>
    <div class="field"><label for="rr-driver">New driver</label><select id="rr-driver"><option value="">— keep current —</option>${S().drivers.filter((x) => x.status === 'Available').map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></div>
    <div class="field"><label for="rr-truck">New truck</label><select id="rr-truck"><option value="">— keep current —</option>${tr.freeTrucks(S()).map((x) => `<option value="${esc(x.id)}">${esc(x.id)} (${x.capacity_bags} bags)</option>`).join('')}</select></div>
    <div class="field"><label for="rr-why">Reason <span class="req">*</span></label><input id="rr-why" placeholder="e.g. Truck breakdown" /></div>`,
    footerHtml: '<button type="button" class="btn btn-primary" id="rr-go">Reroute</button>' });
  d.el.querySelector('#rr-go').addEventListener('click', () => {
    const newDriverId = d.el.querySelector('#rr-driver').value || undefined;
    const newTruckId = d.el.querySelector('#rr-truck').value || undefined;
    const reason = d.el.querySelector('#rr-why').value;
    run((s, c) => tr.rerouteTrip(s, tripId, { reason, newDriverId, newTruckId }, c), 'Trip rerouted.', () => { closeDrawer(); draw(); });
  });
}
