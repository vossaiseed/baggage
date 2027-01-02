/** Transport Manager: were the trucks on time, how long do they really take, and the trip history. */
import { S, user, chip } from '../../data.js';
import * as tr from '../../../../shared/services/transportService.js';
import { MEASURED_TRIPS, truckReport } from '../../../../shared/services/truckTimesService.js';
import { loadMinutes, screenMinutes } from '../../../../shared/time/truckTiming.js';
import { ARRIVED_AT_BUILDING, shownTripStatus } from '../../../../shared/tripStatus.js';
import { esc, fmtDateTime, fmtTime } from '../../ui.js';

let el = null;
let hours = 24;
const PERIODS = [[24, '24 h'], [72, '3 days'], [0, 'All']];
const SHOWN = 100;
export function render(params, app) { el = app; draw(); return { destroy, refresh: draw }; }
export function destroy() { el = null; }

function tripRow(t) {
  const truck = S().trucks.find((x) => x.id === t.truck_id);
  const driver = S().drivers.find((x) => x.id === t.driver_id);
  const route = t.type === 'Airport'
    ? `${S().warehouses.find((w) => w.id === t.warehouse_id)?.name || 'Warehouse'} → ${S().airports.find((a) => a.id === t.airport_id)?.code || 'airport'}`
    : S().collectionAreas.find((a) => a.id === t.area_from)?.name || '—';
  return `<tr><td class="mono">${esc(t.id)}</td><td>${esc(t.type)}</td><td>${esc(route)}</td><td>${esc(truck?.id || '')} / ${esc(driver?.name || '')}</td>
    <td>${t.bag_ids.length}</td><td>${chip(shownTripStatus(t), ['Arrived', ARRIVED_AT_BUILDING].includes(shownTripStatus(t)) ? 'green' : 'blue')}</td><td>${esc(fmtDateTime(t.dispatched_at))}</td></tr>`;
}

const VERDICT = { on_time: ['On time', 'green'], early: ['Too early', 'amber'], late: ['Late', 'red'], not_recorded: ['Not recorded', 'grey'] };

function result(a) {
  if (a.verdict === 'not_recorded') return a.type === 'Airport' ? 'Screening has not started' : 'Check-in did not scan the truck';
  if (a.verdict === 'late') return `Bags waited ${-a.early} min`;
  return `${a.early} min before ${a.type === 'Airport' ? 'screening' : 'loading'}`;
}

function arrivalRow(a) {
  const time = (t) => (t ? esc(fmtTime(t)) : '—');
  return `<tr><td>${esc(a.place)}</td><td class="mono" data-label="Truck">${esc(a.trip.truck_id)}</td><td data-label="Type">${esc(a.type)}</td><td data-label="Sent">${esc(fmtDateTime(a.sentAt))}</td><td data-label="Arrived">${time(a.arrivedAt)}</td><td data-label="Bags ready">${time(a.readyAt)}</td>
    <td data-label="Result">${chip(VERDICT[a.verdict][0], VERDICT[a.verdict][1])} <span class="fs-xs muted">${esc(result(a))}</span></td></tr>`;
}

const tile = (name, t) => `<div class="tile ${!t.judged ? '' : t.percent >= 80 ? 'ok' : 'warn'}"><span class="n">${t.judged ? `${t.percent}%` : '—'}</span><span class="l">${name} on time${t.judged ? ` (${t.onTime} of ${t.judged})` : ''}</span></div>`;

/** One planned time beside what the trips say. Loading and screening are measured as a rate; `base` = the setting's minutes for the example. */
function timeRow(name, t, base = null) {
  const show = (n) => (n === null ? '—' : `${base === null ? n : Math.round(n * base)} min`);
  return `<tr><td>${esc(name)}</td><td data-label="Setting">${show(t.setting)}</td><td data-label="Really took">${show(t.middle)}</td><td data-label="Trips">${t.trips}</td>
    <td data-label="In use">${t.measured ? chip('Measured', 'green') : `${chip('Setting', 'grey')} <span class="fs-xs muted">${MEASURED_TRIPS - t.trips} more needed</span>`}</td></tr>`;
}

function timing(o) {
  const waited = { bags: o.collection.bagsWaited + o.airport.bagsWaited, trucks: o.collection.truckWaited + o.airport.truckWaited };
  const missing = o.collection.notRecorded;
  return `
    <h2 class="section-title">Trucks on time</h2>
    <p class="fs-sm muted">On time = there before the bags are ready to load, or before screening starts, by 15 minutes at most.</p>
    <div class="kpi-grid mt">
      ${tile('Collection trucks', o.collection)}
      ${tile('Airport trucks', o.airport)}
      <div class="tile ${waited.bags ? 'warn' : ''}"><span class="n">${waited.bags}</span><span class="l">Minutes bags waited for a truck</span></div>
      <div class="tile"><span class="n">${waited.trucks}</span><span class="l">Minutes trucks waited</span></div>
    </div>
    ${missing ? `<p class="fs-sm">${missing} arrival(s) could not be judged. The Check-in Staff must scan the truck's QR label when it reaches the building.</p>` : ''}
    <div class="table-wrap"><table class="data-table" id="arrivals"><thead><tr><th>Place</th><th>Truck</th><th>Type</th><th>Sent</th><th>Arrived</th><th>Bags ready</th><th>Result</th></tr></thead>
      <tbody>${o.arrivals.slice(0, SHOWN).map(arrivalRow).join('') || '<tr><td colspan="7" class="muted">No truck has loaded in this period.</td></tr>'}</tbody></table></div>
    ${o.arrivals.length > SHOWN ? `<p class="fs-xs muted">The newest ${SHOWN} of ${o.arrivals.length}.</p>` : ''}
    <h2 class="section-title mt">Real times, last 24 hours</h2>
    <p class="fs-sm muted">Dispatch plans with the setting until there are ${MEASURED_TRIPS} trips, then with the middle of what they really took.</p>
    <div class="table-wrap mt"><table class="data-table" id="real-times"><thead><tr><th>What</th><th>Setting</th><th>Really took</th><th>Trips</th><th>In use</th></tr></thead>
      <tbody>${o.areas.map((a) => timeRow(`Drive: warehouse ↔ ${a.area.name}`, a.drive) + (a.hop.trips ? timeRow(`Drive between buildings: ${a.area.name}`, a.hop) : '')).join('')}
        ${timeRow('Drive: warehouse → airport', o.shared.airport)}${timeRow('Receiving at the warehouse', o.shared.receive)}${timeRow('Loading 20 bags', o.shared.load, loadMinutes(20))}${timeRow('Screening 20 bags', o.shared.screen, screenMinutes(20))}</tbody></table></div>`;
}

function draw() {
  if (!el) return;
  const since = hours ? Date.now() - hours * 3600e3 : null;
  const r = tr.reportSummary(S(), since ? { since } : {});
  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Reports</h1><p class="page-subtitle">Trucks on time, real drive times and trip history</p></div>
      <div class="segmented" role="tablist" aria-label="Time range">${PERIODS.map(([h, label]) => `<button type="button" class="tab" role="tab" aria-selected="${hours === h}" data-hours="${h}">${label}</button>`).join('')}</div></div>
    ${timing(truckReport(S(), user(), { since, now: Date.now() }))}
    <h2 class="section-title mt">Trips</h2>
    <div class="kpi-grid mt">
      <div class="tile"><span class="n">${r.tripsDispatched}</span><span class="l">Collection trips sent</span></div>
      <div class="tile ok"><span class="n">${r.tripsArrived}</span><span class="l">Collection trips arrived</span></div>
      <div class="tile"><span class="n">${r.bagsMoved}</span><span class="l">Bags to the warehouse</span></div>
      <div class="tile"><span class="n">${r.avgMinutes ?? '—'}</span><span class="l">Avg. drive to the warehouse (min)</span></div>
      <div class="tile ${r.reroutes ? 'warn' : 'ok'}"><span class="n">${r.reroutes}</span><span class="l">Trucks or drivers changed</span></div>
      <div class="tile"><span class="n">${r.airportTrips}</span><span class="l">Airport runs</span></div>
      <div class="tile ok"><span class="n">${r.airportBagsMoved}</span><span class="l">Bags to the airport</span></div>
    </div>
    <div class="table-wrap"><table class="data-table"><thead><tr><th>Trip</th><th>Type</th><th>Route</th><th>Truck / Driver</th><th>Bags</th><th>Status</th><th>Dispatched</th></tr></thead>
      <tbody>${r.trips.map(tripRow).join('') || '<tr><td colspan="7" class="muted">No trips yet.</td></tr>'}</tbody></table></div>`;
  el.querySelectorAll('[data-hours]').forEach((b) => b.addEventListener('click', () => { hours = Number(b.dataset.hours); draw(); }));
}
