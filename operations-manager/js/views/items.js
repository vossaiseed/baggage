/**
 * Prohibited items — read only. The Warehouse Manager finds, removes and clears items without waiting for Ops
 * (owner's request); Ops sees every record here, is told at once about a dangerous item or a refused bag,
 * and can download what is shown as CSV. There is no button that changes anything on this page.
 */
import { S, user, chip } from '../data.js';
import * as sc from '../../../shared/services/securityCheckService.js';
import { toCsv } from '../../../shared/services/reportService.js';
import { esc, fmtDateTime, downloadBlob } from '../ui.js';
import { photosHtml, wirePhotos } from '../../../shared/ui/itemPhotos.js';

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
    <div class="fs-sm">Tag <span class="mono">${esc(i.airline_tag_no || i.bag_id)}</span>${newTag} · ${esc(traveler?.name || '—')} · ${esc(flight?.code || '—')} · bag ${esc(bag?.status || '—')}</div>
    <div class="fs-sm">${i.description ? `${esc(i.description)} · ` : ''}${esc(sc.whereIsIt(i))}</div>${photosHtml(i)}
    <div class="fs-xs muted"><span class="mono">${esc(i.id)}</span> · found ${esc(fmtDateTime(i.found_at))} by ${esc(personName(i.found_by))}${i.removed_at ? ` · removed ${esc(fmtDateTime(i.removed_at))} by ${esc(personName(i.removed_by))}${i.witness ? `, witness ${esc(i.witness)}` : ''}` : ''}${i.returned_at ? ` · given back ${esc(fmtDateTime(i.returned_at))}` : ''}</div></li>`;
}

function draw() {
  if (!el) return;
  let all;
  try { all = sc.itemRecords(S(), user()); } catch (err) {
    el.innerHTML = `<div class="state-block error-state"><p>${esc(err.message)}</p></div>`;
    return;
  }
  const dangerous = all.filter((r) => r.item.dangerous && r.item.status !== 'Recorded by mistake').length;
  const stillIn = all.filter((r) => r.item.status === 'Found').length;
  const flights = [...new Map(all.filter((r) => r.flight).map((r) => [r.flight.id, r.flight.code]))];
  const types = [...new Set(all.map((r) => r.item.type))].sort();
  const option = (value, label, now) => `<option value="${esc(value)}" ${value === now ? 'selected' : ''}>${esc(label)}</option>`;
  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Prohibited items</h1>
      <p class="page-subtitle">${all.length} record(s) · ${dangerous} dangerous · ${stillIn} still in a bag. The warehouse handles them; nothing here waits for you.</p></div>
      ${all.length ? '<button type="button" class="btn btn-secondary" id="csv">Download CSV</button>' : ''}</div>
    ${all.length ? `<div class="form-row" style="margin-block-end:var(--s4)">
      <input id="q" type="text" autocomplete="off" aria-label="Search" placeholder="Tag number, traveler or record" value="${esc(filters.query)}" />
      <select id="flight" aria-label="Flight"><option value="">All flights</option>${flights.map(([id, code]) => option(id, code, filters.flightId)).join('')}</select>
      <select id="type" aria-label="Type of item"><option value="">All types</option>${types.map((t) => option(t, t, filters.type)).join('')}</select>
      <label class="checkbox-row"><input type="checkbox" id="in-store" ${filters.inStore ? 'checked' : ''} /> <span>Kept in store only</span></label></div>
      <section class="card"><ul id="records" style="list-style:none;margin:0;padding:0"></ul></section>`
    : '<div class="state-block"><p>No prohibited item has been recorded. The Warehouse Manager records them at screening.</p></div>'}`;
  if (!all.length) return;
  const on = (id, key, prop, event = 'change') => el.querySelector(id).addEventListener(event, (e) => { filters[key] = e.target[prop]; list(); });
  on('#q', 'query', 'value', 'input');
  on('#flight', 'flightId', 'value');
  on('#type', 'type', 'value');
  on('#in-store', 'inStore', 'checked');
  el.querySelector('#csv').addEventListener('click', () => {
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
  /** @type {HTMLButtonElement} */ (el.querySelector('#csv')).disabled = !rows.length;
  wirePhotos(host);
}
