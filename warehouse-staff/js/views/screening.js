/**
 * Screening — received bags, grouped by flight, most urgent first. Screening is not a scan point
 * (the bags were scanned on the way in and are scanned again onto the airport truck), so it is a
 * selection: tick what has been through the scanner and screen it.
 * Cancelled-flight bags never appear here — they belong in Holding.
 * A bag with a problem is found in the list by typing its tag number, and "Problem found" on its row moves it to the Set aside list, where its own page (securityCheck.js) takes over.
 * "Record prohibited item" scans the bag's tag instead (scanBag.js).
 */
import { S, user, run, chip, esc } from '../data.js';
import { screeningQueue, screenBags, startScreening } from '../../../shared/services/warehouseService.js';
import { setAside, setAsideQueue } from '../../../shared/services/securityCheckService.js';
import { leftHtml } from './securityCheck.js';
import { recordItemButtonHtml, wireRecordItem } from './recordItem.js';
import { mountOverflows } from '../../../shared/ui/overflow.js';
import { navigate } from '../router.js';
import { airportPlan } from '../../../shared/services/truckTimingService.js';
import { truckTiming } from '../../../shared/time/truckTiming.js';
import { fmtTime, fmtCountdown, fmtWeight, toast } from '../ui.js';
import { flightLabel } from '../../../shared/flight.js';

let el = null;
/** what is typed in the tag box, kept across redraws */
let find = '';
/** Polling never re-draws while bags are ticked — it would wipe the selection. */
export function render(params, app) { el = app; draw(); return { destroy, poll: () => { if (!selected().length) draw(); }, refresh: draw }; }
export function destroy() { el = null; find = ''; }

function group(g) {
  return `<section class="card stack gap-3" data-group="${esc(g.flight?.id || '')}">
    <div class="row gap-2 wrap" style="align-items:center">
      <h2 class="section-title" style="margin:0">${esc(flightLabel(g.flight) || 'Unknown flight')}</h2>
      ${g.priority <= 3 ? chip(`P${g.priority}`, 'blue') : ''}
      <span class="fs-sm muted">cut-off ${g.flight?.cut_off_at ? esc(fmtCountdown(g.flight.cut_off_at)) : '—'}</span>
      <span class="grow"></span>
      <button type="button" class="btn btn-ghost" data-all="${esc(g.flight?.id || '')}">Select all ${g.bags.length}</button>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th style="width:40px"></th><th>Airline tag</th><th class="col-weight">Weight</th><th>Traveler</th><th></th></tr></thead>
      <tbody>${g.bags.map((b) => `<tr data-tag="${esc(b.airline_tag_no || b.id)}">
        <td><input type="checkbox" data-bag="${esc(b.id)}" aria-label="Screen ${esc(b.airline_tag_no || b.id)}" /></td>
        <td class="mono fs-sm">${esc(b.airline_tag_no || '—')}</td>
        <td class="col-weight">${esc(fmtWeight(b.weight_kg))}</td>
        <td class="fs-sm">${esc(S().travelers.find((t) => t.id === b.traveler_id)?.name || '—')}</td>
        <td style="text-align:end"><button type="button" class="btn btn-secondary" data-problem="${esc(b.id)}" aria-label="Problem found in ${esc(b.airline_tag_no || b.id)}"><i data-lucide="shield-alert"></i><span class="btn-text">Problem found</span></button></td>
      </tr>`).join('')}</tbody></table></div>
  </section>`;
}

/** Bags with a problem: what is in them, how far the work is, and how long is left for their flight. */
function asideHtml(rows) {
  if (!rows.length) return '';
  return `<section class="card stack gap-3" id="set-aside">
    <h2 class="section-title" style="margin:0">Set aside (${rows.length})</h2>
    <p class="fs-sm muted">These bags cannot go on the airport truck until every item is removed and the bag is cleared.</p>
    <div>${rows.map((r) => `<div class="check-row" data-aside="${esc(r.bag.id)}">
      <div class="check-main"><strong class="mono">${esc(r.bag.airline_tag_no || r.bag.id)}</strong> <span class="fs-sm">${esc(r.traveler?.name || '—')}</span>
        <div class="fs-sm">${r.live.length ? `${esc(r.live.map((i) => `${i.type} × ${i.quantity}`).join(', '))} · <strong>${r.removed} of ${r.live.length} removed</strong>` : '<span class="muted">Nothing recorded yet</span>'}</div>
        <div class="fs-xs muted">${esc(flightLabel(r.flight) || '—')} · ${leftHtml(r)}</div></div>
      <a class="btn btn-secondary" href="#/screening/${esc(r.bag.id)}">Open</a></div>`).join('')}</div>
  </section>`;
}

/** The airport truck should be here before screening starts: is it, when is it due, or has nobody sent one? */
function truckHtml() {
  const plan = user()?.warehouse_id ? airportPlan(S(), user().warehouse_id, Date.now()) : null;
  const truck = plan?.truck || S().trips.find((t) => t.type === 'Airport' && t.warehouse_id === user()?.warehouse_id && t.status === 'Dispatched');
  const card = (html) => `<div class="card" style="margin-block-end:var(--s4)"><p class="fs-sm">${html}</p></div>`;
  if (truck?.status === 'Dispatched') {
    const due = new Date(truck.dispatched_at).getTime() + truckTiming().baseToWarehouseMinutes * 60e3;
    return card(due > Date.now() ? `Airport truck <strong>${esc(truck.truck_id)}</strong> is due about <strong>${esc(fmtTime(due))}</strong>.`
      : `Airport truck <strong>${esc(truck.truck_id)}</strong> is at the screening area. Screen the bags, then <a href="#/loading">load them onto it</a>.`);
  }
  if (!plan || truck) return '';
  return card(plan.basis === 'waiting' ? 'No airport truck has been sent yet. You can start screening; Transport sees that one is needed now.'
    : `Next load: screening about <strong>${esc(fmtTime(plan.screeningAt))}</strong>. Transport should send the airport truck ${esc(fmtTime(plan.from))}–${esc(fmtTime(plan.to))}.`);
}

function draw() {
  if (!el) return;
  let groups; let aside;
  try { groups = screeningQueue(S(), user(), { now: Date.now() }); aside = setAsideQueue(S(), user()); } catch (err) {
    el.innerHTML = `<div class="state-block error-state"><p>${esc(err.message)}</p></div>`;
    return;
  }
  const total = groups.reduce((n, g) => n + g.bags.length, 0);
  const toStart = groups.flatMap((g) => g.bags).filter((b) => !b.screening_started_at).length;
  const started = groups.flatMap((g) => g.bags).map((b) => b.screening_started_at).filter(Boolean).sort()[0];
  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Screening</h1>
      <p class="page-subtitle">${total} bag(s) waiting, most urgent flight first${started ? ` · started ${esc(fmtTime(started))}` : ''}</p></div>
      <div class="page-actions">${toStart ? `<button type="button" class="btn btn-secondary" id="start-screening">Start screening ${toStart} bag(s)</button>` : ''}
        ${total || aside.length ? recordItemButtonHtml() : ''}</div></div>
    ${truckHtml()}
    ${aside.length ? `<div style="margin-block-end:var(--s4)">${asideHtml(aside)}</div>` : ''}
    ${total ? `<div class="field" style="max-width:360px;margin-block-end:var(--s4)"><label for="find-tag">Find a bag</label>
        <input id="find-tag" type="text" inputmode="numeric" autocomplete="off" placeholder="Tag number or its last 4 digits" value="${esc(find)}" />
        <p class="form-hint" id="find-hint" aria-live="polite"></p></div>
      <div class="stack gap-4">${groups.map(group).join('')}</div>
      <div class="save-bar"><span class="fs-sm" id="sel-count">0 selected</span>
        <button type="button" class="btn btn-primary btn-lg" id="screen-btn" disabled>Mark screened</button></div>`
      : '<div class="state-block"><p>Nothing to screen. Bags arrive here once a collection truck is received at the gate.</p></div>'}`;
  wire();
  wireRecordItem(el);
  window.lucide?.createIcons?.();
  mountOverflows(el);
}

function selected() { return [...el.querySelectorAll('[data-bag]:checked')].map((c) => /** @type {HTMLElement} */ (c).dataset.bag); }

function wire() {
  const count = el.querySelector('#sel-count');
  const btn = /** @type {HTMLButtonElement} */ (el.querySelector('#screen-btn'));
  const sync = () => {
    const n = selected().length;
    if (count) count.textContent = `${n} selected`;
    if (btn) btn.disabled = n === 0;
  };
  el.querySelectorAll('[data-bag]').forEach((c) => c.addEventListener('change', sync));
  el.querySelectorAll('[data-all]').forEach((b) => b.addEventListener('click', () => {
    const id = /** @type {HTMLElement} */ (b).dataset.all;
    const rows = el.querySelectorAll(`[data-group="${id}"] [data-bag]`);
    const turnOn = [...rows].some((c) => !(/** @type {HTMLInputElement} */ (c).checked));
    rows.forEach((c) => { /** @type {HTMLInputElement} */ (c).checked = turnOn; });
    sync();
  }));
  const box = /** @type {HTMLInputElement|null} */ (el.querySelector('#find-tag'));
  const filter = () => {
    find = box.value.trim();
    let shown = 0;
    el.querySelectorAll('[data-group]').forEach((card) => {
      const rows = [...card.querySelectorAll('[data-tag]')];
      const hits = rows.filter((r) => { const hit = /** @type {HTMLElement} */ (r).dataset.tag.includes(find); /** @type {HTMLElement} */ (r).hidden = !hit; return hit; });
      /** @type {HTMLElement} */ (card).hidden = !hits.length;
      /** @type {HTMLElement} */ (card.querySelector('[data-all]')).hidden = !!find; // it would tick the bags that are not shown too
      shown += hits.length;
    });
    el.querySelector('#find-hint').textContent = !find ? '' : shown ? `${shown} bag(s) match. Compare the full number and the name with the bag.` : 'No bag waiting for screening has this number.';
  };
  if (box) { box.addEventListener('input', filter); if (find) filter(); }
  el.querySelectorAll('[data-problem]').forEach((b) => b.addEventListener('click', () => {
    const id = /** @type {HTMLElement} */ (b).dataset.problem;
    run((s, c) => setAside(s, id, c), (bag) => `${bag.airline_tag_no || bag.id} set aside.`, () => { find = ''; navigate(`#/screening/${id}`); });
  }));
  el.querySelector('#start-screening')?.addEventListener('click', () => run((s, c) => startScreening(s, c), (r) => `Screening started for ${r.started} bag(s).`, draw));
  btn?.addEventListener('click', () => {
    const ids = selected();
    const r = run((s, c) => screenBags(s, ids, c));
    if (!r) return;
    if (r.skipped.length) toast(`${r.screened} screened, ${r.skipped.length} skipped — ${r.skipped[0].reason}`, 'info');
    else toast(`${r.screened} bag(s) screened.`, 'success');
    draw();
  });
}
