/**
 * Prohibited items — every record of this warehouse (docs/prohibited-items-plan.md, Phase 2). Search by airline tag,
 * traveler or record number; see what is in the store and for how long; give it back; download what is shown as CSV.
 * Refused bags still here are listed first; their own page hands them over. Records are never deleted and nothing leaves the store by itself.
 */
import { S, user, run, chip, esc } from '../data.js';
import * as sc from '../../../shared/services/securityCheckService.js';
import { toCsv } from '../../../shared/services/reportService.js';
import { fmtDateTime, downloadBlob } from '../ui.js';
import { ask, field, takePhoto } from './securityCheck.js';
import { photosHtml, wirePhotos } from '../../../shared/ui/itemPhotos.js';
import { flightLabel } from '../../../shared/flight.js';

let el = null;
let filters = { query: '', flightId: '', type: '', inStore: false };

export function render(params, app) { el = app; filters = { query: '', flightId: '', type: '', inStore: false }; draw(); return { destroy, poll: draw, refresh: draw }; }
export function destroy() { el = null; }

const personName = (id) => S().users.find((u) => u.id === id)?.name || id || '—';

/** "3 days", "5 h", "less than 1 h" */
export function storedFor(since, now = Date.now()) {
  const hours = Math.floor((now - new Date(since).getTime()) / 3600e3);
  if (hours < 1) return 'less than 1 h';
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
}

function rowHtml({ item: i, bag, traveler, flight }) {
  const stored = sc.isInStore(i);
  const state = stored ? chip(`In store ${storedFor(i.removed_at)}`, 'blue') : i.returned_at ? chip('Given back', 'green') : chip(i.status, i.status === 'Found' ? 'amber' : i.status === 'Removed' ? 'green' : 'grey');
  const newTag = bag?.airline_tag_no && bag.airline_tag_no !== i.airline_tag_no ? ` (now <span class="mono">${esc(bag.airline_tag_no)}</span>)` : '';
  return `<div class="check-row" data-record="${esc(i.id)}"><div class="check-main">
      <strong>${esc(i.type)} × ${esc(i.quantity)}</strong> ${state} ${i.dangerous ? chip('Dangerous', 'red') : ''}
      <div class="fs-sm">Tag <a class="mono" href="#/screening/${esc(i.bag_id)}">${esc(i.airline_tag_no || i.bag_id)}</a>${newTag} · ${esc(traveler?.name || '—')} · ${esc(flightLabel(flight) || '—')}</div>
      <div class="fs-sm">${i.description ? `${esc(i.description)} · ` : ''}${esc(sc.whereIsIt(i))}</div>${photosHtml(i)}
      <div class="fs-xs muted"><span class="mono">${esc(i.id)}</span> · found ${esc(fmtDateTime(i.found_at))} by ${esc(personName(i.found_by))}${i.removed_at ? ` · removed ${esc(fmtDateTime(i.removed_at))} by ${esc(personName(i.removed_by))}${i.witness ? `, witness ${esc(i.witness)}` : ''}` : ''}${i.returned_at ? ` · given back ${esc(fmtDateTime(i.returned_at))} by ${esc(personName(i.returned_by))}` : ''}</div></div>
    <span class="row gap-2" style="align-items:center">
      ${i.status !== 'Recorded by mistake' && (i.photos?.length || 0) < sc.MAX_PHOTOS ? `<button type="button" class="btn btn-secondary" data-add-photo="${esc(i.id)}" aria-label="Add a photo to ${esc(i.id)}"><i data-lucide="camera"></i>Add photo</button>` : ''}
      ${stored ? `<button type="button" class="btn btn-secondary" data-give="${esc(i.id)}">Give back</button>` : ''}</span></div>`;
}

/** Bags that may not travel and that nobody has taken yet. */
function refusedHtml(rows) {
  if (!rows.length) return '';
  return `<section class="card stack gap-3" id="refused-bags" style="margin-block-end:var(--s4)">
    <h2 class="section-title" style="margin:0">Refused bags here (${rows.length})</h2>
    <div>${rows.map((r) => `<div class="check-row"><div class="check-main"><strong class="mono">${esc(r.bag.airline_tag_no || r.bag.id)}</strong> <span class="fs-sm">${esc(r.traveler?.name || '—')}</span>
      <div class="fs-sm">${esc(r.check.note)}</div>
      <div class="fs-xs muted">${esc(flightLabel(r.flight) || '—')} · kept at ${esc(r.check.place)} · here ${esc(storedFor(r.check.closed_at))}</div></div>
      <a class="btn btn-secondary" href="#/screening/${esc(r.bag.id)}">Open</a></div>`).join('')}</div></section>`;
}

function draw() {
  if (!el) return;
  let all; let refused;
  try { all = sc.itemRecords(S(), user()); refused = sc.refusedBags(S(), user()); } catch (err) {
    el.innerHTML = `<div class="state-block error-state"><p>${esc(err.message)}</p></div>`;
    return;
  }
  const stored = all.filter((r) => sc.isInStore(r.item)).length;
  const flights = [...new Map(all.filter((r) => r.flight).map((r) => [r.flight.id, flightLabel(r.flight)]))];
  const types = [...new Set(all.map((r) => r.item.type))].sort();
  const option = (value, label, now) => `<option value="${esc(value)}" ${value === now ? 'selected' : ''}>${esc(label)}</option>`;
  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Prohibited items</h1>
      <p class="page-subtitle">${all.length} record(s) · ${stored} kept in store</p></div>
      ${all.length ? '<button type="button" class="btn btn-secondary" id="csv">Download CSV</button>' : ''}</div>
    ${refusedHtml(refused)}
    ${all.length ? `<div class="form-row" style="margin-block-end:var(--s4)">
      <input id="q" type="text" autocomplete="off" aria-label="Search" placeholder="Tag number, traveler or record" value="${esc(filters.query)}" />
      <select id="flight" aria-label="Flight"><option value="">All flights</option>${flights.map(([id, code]) => option(id, code, filters.flightId)).join('')}</select>
      <select id="type" aria-label="Type of item"><option value="">All types</option>${types.map((t) => option(t, t, filters.type)).join('')}</select>
      <label class="pick-row"><input type="checkbox" id="in-store" ${filters.inStore ? 'checked' : ''} /> Kept in store only</label></div>
      <section class="card" id="records"></section>`
    : '<div class="state-block"><p>No prohibited item has been recorded. Items are recorded under <a href="#/screening">Screening</a> → Problem found.</p></div>'}`;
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
  const rows = sc.itemRecords(S(), user(), filters);
  const host = el.querySelector('#records');
  host.innerHTML = rows.length ? rows.map(rowHtml).join('') : '<p class="fs-sm muted">No record matches.</p>';
  /** @type {HTMLButtonElement} */ (el.querySelector('#csv')).disabled = !rows.length;
  host.querySelectorAll('[data-add-photo]').forEach((b) => b.addEventListener('click', () => takePhoto(/** @type {HTMLElement} */ (b).dataset.addPhoto, list)));
  wirePhotos(host);
  window.lucide?.createIcons?.();
  host.querySelectorAll('[data-give]').forEach((b) => b.addEventListener('click', () => askGiveBack(rows.find((r) => r.item.id === /** @type {HTMLElement} */ (b).dataset.give))));
}

function askGiveBack({ item, traveler }) {
  ask({
    title: `Give back ${item.type} × ${item.quantity}`,
    submit: 'Give back',
    body: `<p class="fs-sm">From <strong>${esc(item.place)}</strong>. The owner is <strong>${esc(traveler?.name || '—')}</strong>, who gets a message when it is given back.</p>
      ${field('givenTo', 'Name of the person who takes it')}
      <label class="checkbox-row"><input type="checkbox" name="idChecked" /> <span>I have checked their ID</span></label>`,
    save: (v) => run((s, c) => sc.giveBack(s, item.id, v, c), (i) => `Given back to ${i.returned_to}.`),
    after: draw,
  });
}
