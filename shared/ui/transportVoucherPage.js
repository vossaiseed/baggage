/**
 * The Transport vouchers page, one for the Warehouse, Transport, Airport and Ops apps (docs/transport-voucher-plan.md §6):
 * search by voucher number, truck, driver, seal or airline tag; print again; download what is shown as CSV.
 */
import { esc, fmtDateTime, fmtWeight, downloadBlob } from './format.js';
import { VOUCHER_COLUMNS, VOUCHER_FILTERS, voucherLedger, voucherRecords } from '../services/transportVoucherRecords.js';
import { toCsv } from '../services/reportService.js';
import { signaturesHtml } from './sgsSignature.js';
import { printVoucher } from './transportVoucherPrint.js';
import { flightLabel } from '../flight.js';

/** Rows drawn at once; the search and the CSV always cover all of them. */
const SHOWN = 50;
const chip = (text, tone) => `<span class="chip chip-${tone}">${esc(text)}</span>`;

const tagHtml = (t) => `<span class="mono">${esc(t.tag || '—')}</span>${t.now && t.now !== t.tag ? ` (now <span class="mono">${esc(t.now)}</span>)` : ''}`;

function rowHtml(r, i, tripHref) {
  const { voucher: v, trip } = r;
  const times = v.cancelled_at ? `cancelled ${esc(fmtDateTime(v.cancelled_at))}: ${esc(v.cancel_reason)}`
    : [trip.departed_at && `left ${esc(fmtDateTime(trip.departed_at))}`, trip.offload?.completed_at && `received ${esc(fmtDateTime(trip.offload.completed_at))}`].filter(Boolean).join(' · ');
  const missing = r.tags.filter((t) => t.missing);
  return `<div class="record-row" data-voucher="${esc(r.no)}"><div class="record-main">
      <strong class="mono">${tripHref ? `<a href="${esc(tripHref(trip.id))}">${esc(r.no)}</a>` : esc(r.no)}</strong> ${chip(r.status.label, r.status.tone)} ${r.sgs ? chip(r.sgs.label, r.sgs.tone) : ''}
      <div class="fs-sm">${esc(v.truck.id)} (${esc(v.truck.plate_no || '—')}) · ${esc(v.driver.name || '—')} · ${r.sealHidden ? 'seal shown after the seal check' : `seal <span class="mono">${esc(r.seal)}</span>`}</div>
      <div class="fs-sm">${esc(v.warehouse.name || v.warehouse.id)} → ${esc(v.airport.code || v.airport.id)} · ${v.bag_count} bag(s), ${esc(fmtWeight(v.weight_kg))} · ${esc(v.flights.map((f) => `${flightLabel(f) || '—'} (${f.bags.length})`).join(', '))}</div>
      ${r.changes.map((c) => `<div class="fs-sm">${esc(c.text)}${c.seal ? ` New seal ${esc(c.seal)}.` : ''}</div>`).join('')}
      ${missing.length ? `<div class="fs-sm" style="color:var(--danger)">Missing: ${missing.map(tagHtml).join(', ')}</div>` : ''}
      ${r.matched.slice(0, 5).map((t) => `<div class="fs-sm" data-match>Tag ${tagHtml(t)} · ${esc(t.flight)} · the bag is now ${esc(t.status || '—')}</div>`).join('')}${r.matched.length > 5 ? `<div class="fs-sm">and ${r.matched.length - 5} more tags</div>` : ''}
      <div class="fs-xs muted">Issued ${esc(fmtDateTime(v.issued_at))} by ${esc(v.issued_by_name)}${times ? ` · ${times}` : ''}</div>
      ${r.sgs?.signed ? `<details class="fs-sm"><summary>SGS signature</summary>${signaturesHtml(trip)}</details>` : ''}
      ${(r.sgs?.refused || []).map((x) => `<div class="fs-sm" style="color:var(--danger)">Refused by SGS: <span class="mono">${esc(x.tag)}</span>, ${esc(x.reason)}</div>`).join('')}
      <details class="fs-sm"><summary>All ${r.tags.length} airline tag(s)</summary>${r.tags.map((t) => `<div>${tagHtml(t)} · ${esc(t.flight)}</div>`).join('')}</details></div>
    ${r.sealHidden ? '' : `<button type="button" class="btn btn-secondary" data-print="${i}">Print</button>`}</div>`;
}

/** The link other screens show; the page is not a menu item. */
export const vouchersLink = (href) => `<a class="btn btn-secondary" id="all-vouchers" href="${href}">All transport vouchers</a>`;

/**
 * @param {{ getState: () => any, getUser: () => any, back: { href: string, label: string }, tripHref?: (id: string) => string }} opts
 * @returns {{ render: (params: any, app: HTMLElement) => any }} a view for the router
 */
export function voucherPage({ getState, getUser, back, tripHref }) {
  /** @type {any} */ let el = null;
  let filters = { query: '', filter: '', flightId: '' };

  /** Only the list is redrawn while someone types, so the box keeps its cursor. */
  function list() {
    const rows = voucherRecords(getState(), getUser(), filters);
    const host = el.querySelector('#records');
    host.innerHTML = rows.length ? rows.slice(0, SHOWN).map((r, i) => rowHtml(r, i, tripHref)).join('') : '<p class="fs-sm muted">No voucher matches.</p>';
    el.querySelector('#shown').textContent = rows.length > SHOWN ? `The newest ${SHOWN} of ${rows.length}. Search to find an older one.` : `${rows.length} voucher(s)`;
    el.querySelector('#csv').disabled = !rows.length;
    host.querySelectorAll('[data-print]').forEach((b) => b.addEventListener('click', () => { const r = rows[Number(b.dataset.print)]; printVoucher(getState(), r.trip, r.voucher); }));
  }

  function draw() {
    if (!el) return;
    let all;
    try { all = voucherRecords(getState(), getUser()); } catch (err) { el.innerHTML = `<div class="state-block error-state"><p>${esc(err.message)}</p></div>`; return; }
    const flights = [...new Map(all.flatMap((r) => r.voucher.flights.map((f) => [f.flight_id, flightLabel(f) || '—'])))];
    const option = (/** @type {readonly any[]} */ [value, label], now) => `<option value="${esc(value)}" ${value === now ? 'selected' : ''}>${esc(label)}</option>`;
    el.innerHTML = `
      <div class="page-header"><div><h1 class="page-title">Transport vouchers</h1>
        <p class="page-subtitle">Every voucher issued for an airport truck, cancelled ones too</p></div>
        ${all.length ? '<button type="button" class="btn btn-secondary" id="csv">Download CSV</button>' : ''}</div>
      ${all.length ? `<div class="form-row" style="margin-block-end:var(--s4)">
        <input id="q" type="text" autocomplete="off" aria-label="Search" placeholder="Airline tag, voucher, truck, driver, seal or SGS officer" value="${esc(filters.query)}" />
        <select id="state" aria-label="State"><option value="">All states</option>${VOUCHER_FILTERS.map((f) => option(f, filters.filter)).join('')}</select>
        <select id="flight" aria-label="Flight"><option value="">All flights</option>${flights.map((f) => option(f, filters.flightId)).join('')}</select></div>
        <p class="fs-sm muted" id="shown" aria-live="polite"></p><section class="card" id="records"></section>`
    : '<div class="state-block"><p>No transport voucher yet. The Warehouse Manager issues one when an airport truck is loaded.</p></div>'}
      <a class="btn btn-ghost mt" href="${esc(back.href)}">&larr; ${esc(back.label)}</a>`;
    if (!all.length) return;
    const on = (id, key, event) => el.querySelector(id).addEventListener(event, (e) => { filters[key] = e.target.value; list(); });
    on('#q', 'query', 'input');
    on('#state', 'filter', 'change');
    on('#flight', 'flightId', 'change');
    el.querySelector('#csv').addEventListener('click', () => {
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      downloadBlob(`check-in-transport-vouchers-${stamp}.csv`, toCsv([...VOUCHER_COLUMNS], voucherLedger(getState(), getUser(), filters)), 'text/csv');
    });
    list();
  }

  const destroy = () => { el = null; };
  return {
    render(params, app) {
      el = app; filters = { query: '', filter: '', flightId: '' };
      draw();
      return { destroy, refresh: draw, poll: () => { if (!el?.querySelector('details[open], input:focus, select:focus')) draw(); } }; // a redraw would close the tag list or take the cursor
    },
  };
}
