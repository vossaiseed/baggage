/**
 * Reports (docs/reports-page-plan.md): 1 right now · 2 what was done in a period · 3 the flights of that period.
 * The period buttons stand on part 2 and never change part 1. Every number comes from `opsOverview`; this page counts nothing.
 */
import { read, chip } from '../data.js';
import * as rep from '../../../shared/services/reportService.js';
import { aboutMinutes } from '../../../shared/services/forecastService.js';
import { itemLedger, ITEM_COLUMNS } from '../../../shared/services/securityCheckService.js';
import { voucherLedger, VOUCHER_COLUMNS } from '../../../shared/services/transportVoucherRecords.js';
import { vouchersLink } from '../../../shared/ui/transportVoucherPage.js';
import { esc, fmtDate, fmtDateTime, fmtTime, downloadBlob, emptyState } from '../ui.js';
import { countWords as words, printReport } from '../../../shared/ui/reportsPrint.js';
import { mountOverflows, overflowHtml } from '../../../shared/ui/overflow.js';
import { outlookChipHtml } from '../../../shared/ui/windowBar.js';
import { flightLabel } from '../../../shared/flight.js';

/** Flights listed at once; the Flight summary has all of them. */
const SHOWN = 50;

let el = null;
let period = 'today';
let drawn = '';

export function render(params, app) { el = app; drawn = ''; draw(); return { destroy, refresh: draw, poll: draw }; }
export function destroy() { el = null; }

const minutes = (n) => (n == null ? '—' : aboutMinutes(n));

const tile = (n, label, href, tone) => `<a class="fg-tile rp-tile ${n ? tone : ''}" href="${href}"><span class="n">${n}</span><span class="l">${esc(words(n, label))}</span></a>`;

function nowHtml(d) {
  const most = Math.max(...d.where.map((l) => l.count), 1);
  return `<section class="card" id="rp-now">
    <div class="rp-head"><h2 class="section-title">Right now</h2><span class="fs-sm muted">The period below does not change these</span></div>
    <div class="fg-tiles">
      ${tile(d.flightsToWatch, 'flight(s) behind or at risk', '#/forecast', 'is-warn')}
      ${tile(d.bagsToDeliver, 'bag(s) still to deliver', '#/reports/flights', '')}
      ${tile(d.bagsMissing, 'bag(s) missing', '#/reports/vouchers', 'is-stop')}
      ${tile(d.openProblems, 'open problem(s)', '#/exceptions', 'is-warn')}
    </div>
    ${d.where.length ? `<h3 class="rp-sub">Where the bags still to deliver are</h3>
      <div id="rp-where">${d.where.map((l) => `<div class="rp-line"><span>${esc(l.label)}</span><span class="n">${l.count}</span><span class="fs-bar" aria-hidden="true"><span style="width:${Math.round((l.count / most) * 100)}%"></span></span></div>`).join('')}</div>`
    : '<p class="muted">No bag is waiting to be delivered.</p>'}
    ${linksHtml(d.also, 'Also:')}
  </section>`;
}

const linksHtml = (items, title = '') => (items.length ? `<p class="rp-links">${title ? `<strong>${title}</strong> ` : ''}${items.map((x) => `<a href="${x.href}"><b>${x.n}</b> ${esc(words(x.n, x.label))}</a>`).join('')}</p>` : '');

const periodText = (p) => (p.key === 'all' ? 'Everything on record' : p.key === 'yesterday' ? fmtDate(p.since) : p.key === 'today' ? `${fmtDate(p.since)}, until now` : `${fmtDate(p.since)} until now`);

function doneHtml(d, p) {
  const t = d.trucks;
  return `<section class="card mt" id="rp-done">
    <div class="rp-head"><div><h2 class="section-title">What was done</h2><span class="fs-sm muted" id="rp-period">${esc(periodText(p))}</span></div>
      <div class="segmented" role="tablist" aria-label="Period">${rep.REPORT_PERIODS.map(([key, label]) => `<button type="button" class="tab" role="tab" aria-selected="${key === p.key}" data-period="${key}">${label}</button>`).join('')}</div></div>
    <h3 class="rp-sub">Bags that reached each step</h3>
    <ol class="rp-steps">${d.steps.map((s) => `<li><span class="n">${s.n}</span><span class="l">${esc(s.label)}</span></li>`).join('')}</ol>
    <h3 class="rp-sub">How long it took, on average</h3>
    <div class="rp-times">
      ${d.times.map((x) => `<div><span class="l">${esc(x.label)}</span><strong>${esc(minutes(x.minutes))}</strong><span class="fs-xs muted">${esc(x.minutes == null ? 'none in this period' : x.how)}</span></div>`).join('')}
      <div><span class="l">Trucks on time</span><strong>${t.judged ? `${t.onTime} of ${t.judged} (${t.percent}%)` : '—'}</strong><span class="fs-xs muted">${!t.judged ? 'none in this period' : t.waited ? `bags waited ${esc(minutes(t.waited))} in total` : 'no bag waited for a truck'}</span></div>
    </div>
    <h3 class="rp-sub">Problems</h3>
    ${linksHtml(d.problems) || '<p class="muted">No problems in this period.</p>'}
  </section>`;
}

function flightsHtml(rows) {
  return `<section class="card mt" id="rp-flights">
    <div class="rp-head"><div><h2 class="section-title">Flights of this period</h2><span class="fs-sm muted">Cut-off in the period, or bags that moved in it. Their numbers are as they are now</span></div>
      <div class="row gap-2 wrap"><a class="btn btn-secondary" id="flight-summary" href="#/reports/flights">Open flight summary</a>${vouchersLink('#/reports/vouchers')}</div></div>
    ${rows.length ? `<div class="table-wrap"><table class="fs-cards"><thead><tr><th>Flight</th><th>Cut-off</th><th class="num">Bags</th><th class="num">On the aircraft</th><th class="num">Still to deliver</th><th>State</th></tr></thead>
      <tbody>${rows.slice(0, SHOWN).map((r) => `<tr>
        <td><a href="#/reports/flights/${encodeURIComponent(r.flight.id)}"><strong>${esc(flightLabel(r.flight))}</strong></a></td>
        <td data-label="Cut-off">${esc(fmtDateTime(r.flight.cut_off_at))}</td>
        <td class="num" data-label="Bags">${r.bags}</td><td class="num" data-label="On aircraft">${r.onAircraft}</td><td class="num" data-label="To deliver">${r.toDeliver}</td>
        <td data-label="State">${['Cancelled', 'Completed'].includes(r.flight.status)
    ? chip(r.flight.status === 'Completed' ? 'Closed' : 'Cancelled', r.flight.status === 'Cancelled' ? 'red' : 'green')
    : `<span title="${esc(r.outlook.reason)}">${outlookChipHtml(r.outlook)}</span>`}</td></tr>`).join('')}</tbody></table></div>
      ${rows.length > SHOWN ? `<p class="fs-sm muted">The first ${SHOWN} of ${rows.length}. The flight summary has all of them.</p>` : ''}`
    : '<p class="muted">No flights in this period.</p>'}
  </section>`;
}

function draw() {
  if (!el) return;
  const now = Date.now();
  const r = read((s, u) => rep.opsOverview(s, u, { period, now }), null);
  if (!r) { el.innerHTML = emptyState({ message: 'Reports are not available for this account.' }); return; }
  // The page is read again every few seconds: leave it alone (and the keyboard focus in it) when nothing is new.
  const next = JSON.stringify([r.now, r.done, r.flights, r.period.key, r.period.since]);
  if (next === drawn && el.querySelector('#rp-now')) { el.querySelector('#rp-at').textContent = fmtTime(now); return; }
  drawn = next;
  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Reports</h1><p class="page-subtitle">Riyadh time, <span id="rp-at">${esc(fmtTime(now))}</span></p></div>
      <div class="page-actions">${downloadHtml(r.period.label)}<button type="button" class="btn btn-primary" id="rp-print">Print</button></div></div>
    ${nowHtml(r.now)}${doneHtml(r.done, r.period)}${flightsHtml(r.flights)}`;
  el.querySelectorAll('[data-period]').forEach((b) => b.addEventListener('click', () => {
    period = b.getAttribute('data-period');
    draw();
    el.querySelector(`[data-period="${period}"]`)?.focus({ preventScroll: true });
  }));
  // Read again on the tap: the paper holds the numbers of that moment.
  el.querySelector('#rp-print').addEventListener('click', () => { const at = Date.now(); const data = read((s, u) => rep.opsOverview(s, u, { period, now: at }), null); if (data) printReport(data, periodText(data.period), at); });
  mountOverflows(el);
  /** @type {any} */ (window).lucide?.createIcons?.();
  el.querySelectorAll('[data-csv]').forEach((b) => b.addEventListener('click', () => exportCsv(b.getAttribute('data-csv'))));
}

/** The files, and what each one holds. Only the scans follow the period. */
const FILES = [
  ['bags', 'Bags', 'Every bag, with the time of each step'],
  ['exceptions', 'Problems', 'Every exception, open and solved'],
  ['prohibited-items', 'Prohibited items', 'Every item found at screening'],
  ['transport-vouchers', 'Transport vouchers', 'Every voucher, cancelled ones too'],
  ['scans', 'Scans', 'For technical checks'],
];
const downloadHtml = (periodLabel) => overflowHtml({
  label: 'Download a CSV file', text: 'Download',
  items: FILES.map(([kind, label, holds]) => ({ label, detail: `${holds}. ${kind === 'scans' ? `Period: ${periodLabel}` : 'All, until now'}`, data: { csv: kind } })),
});

const COLUMNS = {
  bags: ['bag_id', 'airline_tag_no', 'status', 'traveler', 'nusuk_id', 'flight', 'flight_date', 'flight_status', 'area', 'weight_kg', 'extra',
    'checked_in_at', 'received_at_warehouse_at', 'screened_at', 'received_at_airport_at', 'loaded_on_aircraft_at', 'updated_at'],
  exceptions: ['id', 'type', 'severity', 'status', 'raised_at', 'raised_by', 'owner', 'bag_id', 'flight_id', 'area_id', 'value', 'notes', 'resolution', 'resolved_at', 'closed_at'],
  scans: ['id', 'at', 'step', 'method', 'symbology', 'result', 'raw_value', 'user_id', 'bag_id', 'flight_id', 'device_id'],
  'prohibited-items': [...ITEM_COLUMNS],
  'transport-vouchers': [...VOUCHER_COLUMNS],
};

function exportCsv(kind) {
  const { since, until } = rep.reportPeriod(period, Date.now());
  const rows = read((s, u) => (kind === 'bags' ? rep.bagLedger(s, u, {})
    : kind === 'prohibited-items' ? itemLedger(s, u) : kind === 'transport-vouchers' ? voucherLedger(s, u) : kind === 'exceptions' ? rep.exceptionLedger(s, u)
      : rep.scanLedger(s, u, { since, until })), []);
  if (!rows) return;
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  downloadBlob(`check-in-${kind}-${stamp}.csv`, rep.toCsv(COLUMNS[kind], rows), 'text/csv');
}
