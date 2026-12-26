/**
 * Prohibited items — read only: which bags were scanned for a check, and every item recorded with how its case ended. The Warehouse Manager finds, removes and clears items without waiting for Ops
 * (owner's request); Ops sees every record here, is told at once about every item and refused bag,
 * and can download what is shown as CSV. There is no button that changes anything on this page.
 */
import { S, user, chip } from '../data.js';
import * as sc from '../../../shared/services/securityCheckService.js';
import { toCsv } from '../../../shared/services/reportService.js';
import { esc, fmtDateTime, downloadBlob } from '../ui.js';
import { photosHtml, wirePhotos } from '../../../shared/ui/itemPhotos.js';
import { flightLabel } from '../../../shared/flight.js';

let el = null;
let filters = { query: '', flightId: '', type: '', inStore: false };

export function render(params, app) { el = app; filters = { query: '', flightId: '', type: '', inStore: false }; draw(); return { destroy, poll: () => (el?.querySelector('#records') ? list() : draw()), refresh: draw }; }
export function destroy() { el = null; }

const personName = (id) => S().users.find((u) => u.id === id)?.name || id || '—';

function stateChip(i) {
  if (sc.isInStore(i)) return chip('In store', 'blue');
  if (i.returned_at) return chip('Given back', 'green');
  return chip(i.status, i.status === 'Found' ? 'amber' : i.status === 'Removed' ? 'green' : 'grey');
}

function rowHtml({ item: i, bag, traveler, flight }) {
  const newTag = bag?.airline_tag_no && bag.airline_tag_no !== i.airline_tag_no ? ` (now <span class="mono">${esc(bag.airline_tag_no)}</span>)` : '';
  return `<li class="item-row" data-record="${esc(i.id)}" style="padding-block:var(--s3);border-block-start:1px solid var(--border)">
    <strong>${esc(i.type)} × ${esc(i.quantity)}</strong> ${stateChip(i)} ${i.dangerous ? chip('Dangerous', 'red') : ''}
    <div class="fs-sm">Tag <span class="mono">${esc(i.airline_tag_no || i.bag_id)}</span>${newTag} · ${esc(traveler?.name || '—')} · ${esc(flightLabel(flight) || '—')} · bag ${esc(bag?.status || '—')}</div>
    <div class="fs-sm">${caseHtml(i, bag)}</div>
    <div class="fs-sm">${i.description ? `${esc(i.description)} · ` : ''}${esc(sc.whereIsIt(i))}</div>${photosHtml(i)}
    <div class="fs-xs muted"><span class="mono">${esc(i.id)}</span> · ${i.bag_scan ? `bag ${esc(sc.scanMethodText(i.bag_scan.method))} ${esc(fmtDateTime(i.bag_scan.at))} by ${esc(personName(i.bag_scan.by))}` : 'bag not scanned'} · found ${esc(fmtDateTime(i.found_at))} by ${esc(personName(i.found_by))}${i.removed_at ? ` · removed ${esc(fmtDateTime(i.removed_at))} by ${esc(personName(i.removed_by))}${i.witness ? `, witness ${esc(i.witness)}` : ''}` : ''}${i.returned_at ? ` · given back ${esc(fmtDateTime(i.returned_at))}` : ''}</div></li>`;
}

/** How the case ended, or that it is still open. */
function caseHtml(i, bag) {
  const c = sc.checkOf(i, bag);
  if (!c) return '';
  if (c.status === 'Open') return `Bag set aside since ${esc(fmtDateTime(c.opened_at))}, not cleared yet`;
  if (c.status === 'Refused') return `Bag refused ${esc(fmtDateTime(c.closed_at))} by ${esc(personName(c.closed_by))}: ${esc(c.note || '')}${c.handed_to ? ` · taken by ${esc(c.handed_to)}` : c.place ? ` · kept at ${esc(c.place)}` : ''}`;
  return `Bag cleared ${esc(fmtDateTime(c.closed_at))} by ${esc(personName(c.closed_by))}`;
}

/** Scans listed at once: the newest. The rest are found by search. */
const SHOW_SCANS = 20;

function scanHtml({ scan, bag, traveler, flight, outcome, items }) {
  const ok = scan.result === 'OK';
  return `<li data-scan="${esc(scan.id)}" style="padding-block:var(--s3);border-block-start:1px solid var(--border)">
    <strong class="mono">${esc(scan.raw_value || '—')}</strong> ${ok ? chip(items.length ? 'Item recorded' : 'No item', items.length ? 'amber' : 'grey') : chip('Not accepted', 'red')}
    ${bag ? `<div class="fs-sm">${esc(traveler?.name || '—')} · ${esc(flightLabel(flight) || '—')} · bag ${esc(bag.status)}</div>` : ''}
    <div class="fs-sm">${esc(outcome)}</div>
    <div class="fs-xs muted">Bag ${esc(sc.scanMethodText(scan.method))}, ${esc(fmtDateTime(scan.at))}, ${esc(personName(scan.user_id))}</div></li>`;
}

function draw() {
  if (!el) return;
  let all; let scans;
  try { all = sc.itemRecords(S(), user()); scans = sc.bagScans(S(), user()); } catch (err) {
    el.innerHTML = `<div class="state-block error-state"><p>${esc(err.message)}</p></div>`;
    return;
  }
  const dangerous = all.filter((r) => r.item.dangerous && r.item.status !== 'Recorded by mistake').length;
  const stillIn = all.filter((r) => r.item.status === 'Found').length;
  const flights = [...new Map([...all, ...scans].filter((r) => r.flight).map((r) => [r.flight.id, flightLabel(r.flight)]))];
  const types = [...new Set(all.map((r) => r.item.type))].sort();
  const option = (value, label, now) => `<option value="${esc(value)}" ${value === now ? 'selected' : ''}>${esc(label)}</option>`;
  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Prohibited items</h1>
      <p class="page-subtitle">${scans.length} bag scan(s) · ${all.length} record(s) · ${dangerous} dangerous · ${stillIn} still in a bag. The warehouse handles them; nothing here waits for you.</p></div>
      ${all.length ? '<button type="button" class="btn btn-secondary" id="csv">Download CSV</button>' : ''}</div>
    ${all.length || scans.length ? `<div class="form-row" style="margin-block-end:var(--s4)">
      <input id="q" type="text" autocomplete="off" aria-label="Search" placeholder="Tag number, traveler or record" value="${esc(filters.query)}" />
      <select id="flight" aria-label="Flight"><option value="">All flights</option>${flights.map(([id, code]) => option(id, code, filters.flightId)).join('')}</select>
      <select id="type" aria-label="Type of item"><option value="">All types</option>${types.map((t) => option(t, t, filters.type)).join('')}</select>
      <label class="checkbox-row"><input type="checkbox" id="in-store" ${filters.inStore ? 'checked' : ''} /> <span>Kept in store only</span></label></div>
      <section class="card" style="margin-block-end:var(--s4)"><h2 class="section-title">Items recorded</h2><ul id="records" style="list-style:none;margin:0;padding:0"></ul></section>
      <section class="card"><h2 class="section-title">Bags scanned at screening</h2><ul id="scans" style="list-style:none;margin:0;padding:0"></ul>
        <p class="form-hint" id="scans-more"></p></section>`
    : '<div class="state-block"><p>No bag has been scanned and no prohibited item recorded. The Warehouse Manager does both at screening.</p></div>'}`;
  if (!all.length && !scans.length) return;
  const on = (id, key, prop, event = 'change') => el.querySelector(id).addEventListener(event, (e) => { filters[key] = e.target[prop]; list(); });
  on('#q', 'query', 'value', 'input');
  on('#flight', 'flightId', 'value');
  on('#type', 'type', 'value');
  on('#in-store', 'inStore', 'checked');
  el.querySelector('#csv')?.addEventListener('click', () => {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    downloadBlob(`check-in-prohibited-items-${stamp}.csv`, toCsv([...sc.ITEM_COLUMNS], sc.itemLedger(S(), user(), filters)), 'text/csv');
  });
  list();
}

/** Only the list is redrawn while someone types, so the box keeps its cursor. */
function list() {
  const host = el?.querySelector('#records');
  if (!host) return;
  const rows = sc.itemRecords(S(), user(), filters);
  host.innerHTML = rows.length ? rows.map(rowHtml).join('') : '<li class="fs-sm muted">No record matches.</li>';
  const scans = sc.bagScans(S(), user(), filters);
  el.querySelector('#scans').innerHTML = scans.length ? scans.slice(0, SHOW_SCANS).map(scanHtml).join('') : '<li class="fs-sm muted">No bag scan matches.</li>';
  el.querySelector('#scans-more').textContent = scans.length > SHOW_SCANS ? `The newest ${SHOW_SCANS} of ${scans.length}. Search to find another.` : '';
  const csv = /** @type {HTMLButtonElement|null} */ (el.querySelector('#csv'));
  if (csv) csv.disabled = !rows.length;
  wirePhotos(host);
}
