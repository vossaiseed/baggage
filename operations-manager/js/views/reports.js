/**
 * Reports — one roll-up over a chosen time range, plus CSV exports of the bag, exception and
 * scan ledgers. Every number comes from shared/services/reportService.js.
 */
import { S, read, chip, store, user } from '../data.js';
import * as rep from '../../../shared/services/reportService.js';
import { itemLedger, ITEM_COLUMNS } from '../../../shared/services/securityCheckService.js';
import { voucherLedger, VOUCHER_COLUMNS } from '../../../shared/services/transportVoucherRecords.js';
import { vouchersLink } from '../../../shared/ui/transportVoucherPage.js';
import { resetDemoData } from '../../../shared/services/adminService.js';
import { esc, fmtDateTime, downloadBlob, emptyState, toast, confirmDialog } from '../ui.js';
import { kpiTile } from '../components/kpi-tile.js';
import { outlookChipHtml } from '../../../shared/ui/windowBar.js';
import { flightLabel } from '../../../shared/flight.js';

let el = null;
let hours = 24;

export function render(params, app) { el = app; draw(); return { destroy, refresh: draw, poll: draw }; }
export function destroy() { el = null; }

const stat = (k, v) => `<div><span class="k">${esc(k)}</span><span class="v">${esc(v ?? '—')}</span></div>`;
const onTime = (t) => (t.judged ? `${t.onTime} of ${t.judged} (${t.percent}%)` : '—');
const mins = (n) => (n == null ? '—' : `${n} min`);

function section(title, body) {
  return `<section class="card"><h2 class="section-title">${esc(title)}</h2>${body}</section>`;
}

function flightTable(r) {
  return `<div class="table-wrap"><table><thead><tr>
      <th>Flight</th><th>Cut-off</th><th class="num">Bags</th><th class="num">To move</th><th class="num">Accounted</th>
      <th class="num">Residence→WH</th><th class="num">WH dwell</th><th class="num">WH→Airport</th><th>State</th></tr></thead>
    <tbody>${r.flights.map((f) => `<tr>
      <td>${esc(flightLabel(f.flight))}</td>
      <td>${esc(fmtDateTime(f.flight.cut_off_at))}</td>
      <td class="num">${f.counts.total}</td>
      <td class="num">${f.counts.toMove}</td>
      <td class="num">${f.counts.accounted}</td>
      <td class="num">${esc(mins(f.avgResidenceToWarehouseMin))}</td>
      <td class="num">${esc(mins(f.avgWarehouseDwellMin))}</td>
      <td class="num">${esc(mins(f.avgWarehouseToAirportMin))}</td>
      <td>${['Cancelled', 'Completed'].includes(f.flight.status)
    ? chip(f.flight.status, f.flight.status === 'Cancelled' ? 'red' : 'green')
    : `<span title="${esc(f.outlook.reason)}">${outlookChipHtml(f.outlook)}</span>`}</td>
    </tr>`).join('') || '<tr><td colspan="9" class="muted">No flights.</td></tr>'}</tbody></table></div>`;
}

function draw() {
  if (!el) return;
  const r = read((s, u) => rep.opsReport(s, u, { now: Date.now(), sinceHours: hours }), null);
  if (!r) { el.innerHTML = emptyState({ message: 'Reports are not available for this account.' }); return; }
  el.innerHTML = `
    <div class="page-header">
      <div><h1 class="page-title">Reports</h1>
        <p class="page-subtitle">${esc(fmtDateTime(r.range.since))} → ${esc(fmtDateTime(r.range.until))}</p></div>
      <div class="segmented" role="tablist" aria-label="Time range">
        ${[[6, '6 h'], [24, '24 h'], [72, '3 days'], [24 * 30, 'Season']].map(([h, label]) => `
          <button type="button" class="tab" role="tab" aria-selected="${hours === h}" data-hours="${h}">${label}</button>`).join('')}
      </div>
    </div>

    <div class="grid grid-cols-4 mb">
      ${kpiTile({ label: 'Bags in the system', value: r.totals.bags })}
      ${kpiTile({ label: 'Still to move', value: r.totals.bagsToMove })}
      ${kpiTile({ label: 'Live flights', value: r.totals.flightsLive })}
      ${kpiTile({ label: 'Open exceptions', value: r.exceptions.open })}
    </div>

    ${section('Flights and window compliance', flightTable(r))}

    <div class="report-grid mt">
      ${section('Residence check-in', `<div class="stat-list">
        ${stat('Collected', r.checkin.collected)}
        ${stat('Traveler absent', r.checkin.absent)}
        ${stat('Called off (flight cancelled)', r.checkin.cancelled)}
        ${Object.entries(r.checkin.byStatus).map(([k, v]) => stat(k, v)).join('')}
      </div>`)}
      ${section('Transport', `<div class="stat-list">
        ${stat('Collection trips dispatched', r.transport.tripsDispatched)}
        ${stat('Collection trips arrived', r.transport.tripsArrived)}
        ${stat('Airport runs', r.transport.airportTrips)}
        ${stat('Bags moved', r.transport.bagsMoved + r.transport.airportBagsMoved)}
        ${stat('Average pickup → warehouse', mins(r.transport.avgMinutes))}
        ${stat('Collection trucks on time', onTime(r.trucksOnTime.collection))}
        ${stat('Airport trucks on time', onTime(r.trucksOnTime.airport))}
        ${stat('Bags waited for trucks', mins(r.trucksOnTime.collection.bagsWaited + r.trucksOnTime.airport.bagsWaited))}
        ${stat('Reroutes', r.transport.reroutes)}
      </div>`)}
      ${section('Transport vouchers', `<div class="stat-list">
        ${stat('Issued in range', r.transportVouchers.issued)}
        ${stat('Cancelled in range', r.transportVouchers.cancelled)}
        ${stat('Received in full', r.transportVouchers.received)}
        ${stat('Received with a difference', r.transportVouchers.difference)}
        ${stat('Bags missing', r.transportVouchers.missingBags)}
        ${stat('On the road or at the airport now', r.transportVouchers.onRoad)}
        ${stat('Signed by SGS in range', r.transportVouchers.sgsSigned)}
        ${stat('Waiting for SGS now', r.transportVouchers.sgsToSign)}
      </div><div class="mt">${vouchersLink('#/reports/vouchers')}</div>`)}
      ${section('Warehouse', `<div class="stat-list">
        ${stat('Received in range', r.warehouse.received)}
        ${stat('Screened in range', r.warehouse.screened)}
        ${stat('Loaded to airport trucks', r.warehouse.loaded)}
        ${stat('In holding now', r.warehouse.held)}
        ${stat('Average dwell', mins(r.warehouse.avgDwellMin))}
        ${stat('Over the 2 h timer now', r.warehouse.overTimerNow)}
      </div>`)}
      ${section('Prohibited items', `<div class="stat-list">
        ${stat('Bags set aside in range', r.security.bagsChecked)}
        ${stat('Average time set aside', mins(r.security.avgSetAsideMin))}
        ${stat('Bags refused in range', r.security.refused)}
        ${stat('Kept in store now', r.security.inStore)}
        ${Object.entries(r.security.byType).map(([k, v]) => stat(k, v)).join('')}
      </div>`)}
      ${section('Airport', `<div class="stat-list">
        ${stat('Received at the airport', r.airport.receivedAtAirport)}
        ${stat('Handed to the Airport Authority', r.airport.handedOver)}
        ${stat('Loaded on aircraft', r.airport.loadedOnAircraft)}
      </div>`)}
      ${section('Exceptions', `<div class="stat-list">
        ${stat('Open', r.exceptions.open)}
        ${stat('Resolved in range', r.exceptions.resolvedInRange)}
        ${stat('Average time to resolve', mins(r.exceptions.avgResolutionMin))}
        ${Object.entries(r.exceptions.byType).map(([k, v]) => stat(k, v)).join('') || stat('By type', 'none')}
      </div>`)}
      ${section('Scans', `<div class="stat-list">
        ${stat('Total in range', r.scans.total)}
        ${stat('Refused', r.scans.failed)}
        ${Object.entries(r.scans.byMethod).map(([k, v]) => stat(k, v)).join('')}
      </div>`)}
      ${section('Bags by status', `<div class="stat-list">
        ${Object.entries(r.bags.byStatus).filter(([, v]) => v > 0).map(([k, v]) => stat(k, v)).join('') || stat('No bags', 0)}
      </div>`)}
    </div>

    <div class="toolbar mt">
      <button type="button" class="btn btn-secondary" data-csv="bags">Export bags CSV</button>
      <button type="button" class="btn btn-secondary" data-csv="exceptions">Export exceptions CSV</button>
      <button type="button" class="btn btn-secondary" data-csv="scans">Export scans CSV</button>
      <button type="button" class="btn btn-secondary" data-csv="prohibited-items">Export prohibited items CSV</button>
      <button type="button" class="btn btn-secondary" data-csv="transport-vouchers">Export transport vouchers CSV</button>
    </div>

    <section class="card mt danger-zone">
      <h2 class="section-title">Demo data</h2>
      <p class="fs-sm">Rebuilds the departure store from the seed — the whole demo starts again from the same place.
      The arrival apps and the old per-app stores are not touched.</p>
      <p class="fs-sm muted">Currently holding ${S().flights.length} flight(s), ${S().travelers.length} traveler(s), ${S().bags.length} bag(s).</p>
      <button type="button" class="btn btn-danger" id="reset">Reset demo data</button>
    </section>`;

  el.querySelectorAll('[data-hours]').forEach((b) => b.addEventListener('click', () => { hours = Number(b.getAttribute('data-hours')); draw(); }));
  el.querySelectorAll('[data-csv]').forEach((b) => b.addEventListener('click', () => exportCsv(b.getAttribute('data-csv'))));
  el.querySelector('#reset').addEventListener('click', openReset);
}

async function openReset() {
  const ok = await confirmDialog({
    title: 'Reset the demo data?',
    body: 'The departure store is rebuilt from the seed. Anything done in the demo since the last reset is gone.',
    confirmLabel: 'Reset demo data',
    danger: true,
    requireText: 'RESET',
  });
  if (!ok) return;
  try {
    const next = resetDemoData(store(), { user: user(), now: Date.now() });
    toast(`Demo data rebuilt — ${next.flights.length} flights, ${next.travelers.length} travelers, ${next.bags.length} bags.`, 'success');
    draw();
  } catch (err) {
    toast(err.message || String(err), 'error');
  }
}

const COLUMNS = {
  bags: ['bag_id', 'tag_no', 'airline_tag_no', 'status', 'traveler', 'nusuk_id', 'flight', 'flight_status', 'area', 'weight_kg', 'extra',
    'checked_in_at', 'received_at_warehouse_at', 'screened_at', 'received_at_airport_at', 'loaded_on_aircraft_at', 'updated_at'],
  exceptions: ['id', 'type', 'severity', 'status', 'raised_at', 'raised_by', 'owner', 'bag_id', 'flight_id', 'area_id', 'value', 'notes', 'resolution', 'resolved_at', 'closed_at'],
  scans: ['id', 'at', 'step', 'method', 'symbology', 'result', 'raw_value', 'user_id', 'bag_id', 'flight_id', 'device_id'],
  'prohibited-items': [...ITEM_COLUMNS],
  'transport-vouchers': [...VOUCHER_COLUMNS],
};

function exportCsv(kind) {
  const since = Date.now() - hours * 3600e3;
  const rows = read((s, u) => (kind === 'bags' ? rep.bagLedger(s, u, {})
    : kind === 'prohibited-items' ? itemLedger(s, u) : kind === 'transport-vouchers' ? voucherLedger(s, u) : kind === 'exceptions' ? rep.exceptionLedger(s, u)
      : rep.scanLedger(s, u, { since })), []);
  if (!rows) return;
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  downloadBlob(`check-in-${kind}-${stamp}.csv`, rep.toCsv(COLUMNS[kind], rows), 'text/csv');
}
