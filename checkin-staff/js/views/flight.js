/**
 * One flight's customers in my area: who to collect from, where, how many bags, what is ready. Still-to-collect
 * first, by residence (district, building, flat) or in route order — the "Order" switch, kept per device. People at one address are ONE stop, with one button for all of them. Tap a customer to start the collection (`#/a/:id`).
 */
import { S, me } from '../v7.js';
import { flightCustomers } from '../../../shared/services/checkinService.js';
import { addressStops } from '../../../shared/services/addressVisitService.js';
import { truckFor } from '../../../shared/services/truckTimingService.js';
import { openAddressSheet } from './addressSheet.js';
import { truckConfirmHtml, wireTruckConfirm } from './truckArrival.js';
import { esc, icon, fmtTime, fmtCountdown } from '../ui.js';
import { navigate } from '../router.js';
import { bandChip, provisionalChip, closesText, priorityBadge } from '../../../shared/ui/collectionBand.js';
import { visitWord } from '../../../shared/visitOwner.js';
import { flightLabel } from '../../../shared/flight.js';

let el = null;
let flightId = null;

/** The collector's choice of order, a display preference of this device (its own key, so "Reset demo data" keeps it). */
const ORDER_KEY = 'rabel_checkin_order';
const ORDERS = { residence: { label: 'Residence', hint: 'By district, building, then flat.' }, route: { label: 'Route', hint: 'Nearest stop next.' } };
function getOrder() { try { const v = localStorage.getItem(ORDER_KEY); return v && v in ORDERS ? v : 'residence'; } catch { return 'residence'; } }
function setOrder(v) { try { localStorage.setItem(ORDER_KEY, v); } catch { /* private mode: keep it for this view only */ } }
const orderHtml = (order) => `<div class="order-bar"><span class="fs-sm muted" id="order-label">Order</span>
  <div class="segmented" role="radiogroup" aria-labelledby="order-label">${Object.entries(ORDERS).map(([k, o]) => `<button type="button" role="radio" data-order="${k}" aria-checked="${k === order}" aria-selected="${k === order}">${o.label}</button>`).join('')}</div>
  <span class="fs-xs muted">${ORDERS[order].hint}</span></div>`;
export function render(params, app) { el = app; flightId = params.id; draw(); return { destroy, poll: draw, refresh: draw }; }
export function destroy() { el = null; }

const STATUS_TONE = { Assigned: 'blue', Rescheduled: 'blue', 'En Route': 'amber', Arrived: 'amber', Collected: 'green', 'Handed to Transport': 'green', 'Traveler Absent': 'red' };
const BP = { Verified: { tone: 'ok', icon: 'badge-check', text: 'Boarding pass verified' }, Flagged: { tone: 'bad', icon: 'alert-triangle', text: 'Boarding pass flagged' }, 'Not verified': { tone: '', icon: 'ticket', text: 'Boarding pass not verified' } };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * One customer as a row of a plain list (stop number, name, address, small facts, round Maps / call buttons).
 * Inside a shared address the stop number and Maps are on the stop's heading, so the row shows the flat instead.
 */
function customerRow(it, stop) {
  const shared = stop.items.length > 1;
  const a = it.assignment;
  const r = it.residence;
  const phone = r?.contact_phone;
  const collected = ['Collected', 'Handed to Transport'].includes(a.status);
  const truck = shared ? '' : truckText(r?.id);
  const bp = BP[it.boardingPass] || BP['Not verified'];
  return `<li><div class="cust tone-${STATUS_TONE[a.status] || 'grey'}${collected ? ' is-done' : ''}" role="button" tabindex="0" data-open="${esc(a.id)}">
    <span class="cust-stop" aria-hidden="true">${collected ? icon('check', 16) : shared ? '•' : stop.number}</span>
    <div class="cust-main">
      <div class="cust-name"><strong>${esc(it.traveler?.name || '')}</strong><span class="cust-status">${esc(it.whose === 'other' && it.holder ? `${it.holder.name} · ${visitWord(a.status)}` : visitWord(a.status))}</span></div>
      <div class="cust-addr">${esc(shared ? `Flat ${r.flat_no || '—'}` : r ? `${r.building}, flat ${r.flat_no}${r.street ? `, ${r.street}` : ''}${r.district ? `, ${r.district}` : ''}` : 'no residence')}${r?.landmark ? ` · ${esc(r.landmark)}` : ''}</div>
      <div class="cust-meta">
        <span>${icon('briefcase', 14)} ${plural(it.bags.length, 'bag')}</span>
        <span class="${bp.tone}">${icon(bp.icon, 14)} ${bp.text}</span>
        <span class="${it.releasedTags ? 'ok' : ''}">${icon('tag', 14)} ${plural(it.releasedTags, 'tag')} ready</span>
        ${truck ? `<span>${truck}</span>` : ''}
        ${a.extra_bags ? `<span class="warn">${icon('plus-circle', 14)} ${a.extra_bags} extra — approval ${esc(String(a.extra_approval || '').toLowerCase())}</span>` : ''}
      </div>
      ${shared ? '' : truckConfirmHtml(r?.id)}
    </div>
    ${(it.mapsUrl && !shared) || phone ? `<div class="cust-actions">
      ${it.mapsUrl && !shared ? `<a class="btn btn-secondary btn-icon" href="${esc(it.mapsUrl)}" target="_blank" rel="noopener" data-ext aria-label="Open ${esc(it.traveler?.name || 'the address')} in Maps">${icon('map-pin', 18)}</a>` : ''}
      ${phone ? `<a class="btn btn-secondary btn-icon" href="tel:${esc(phone)}" data-ext aria-label="Call ${esc(phone)}">${icon('phone', 18)}</a>` : ''}</div>` : ''}
  </div></li>`;
}

/**
 * What this stop needs next, most pressing first: carry on at the door, arrive, set off, hand over.
 * @returns {{ label: string, step?: string, id?: string, href?: string }[]}
 */
function stopActions(s) {
  if (s.items.every((i) => i.whose === 'other')) return []; // a colleague's: open a traveler to help out at the door
  const out = [];
  const visit = (...st) => s.items.find((i) => st.includes(i.assignment.status))?.assignment.id;
  if (s.atDoor) {
    // Whoever is half-way through comes before the next in line.
    const current = s.items.find((i) => i.assignment.status === 'Arrived' && i.assignment.identity?.verified) || nextInLine(s);
    out.push({ label: `Next traveler: ${current.traveler.name}`, href: `#/a/${current.assignment.id}` });
  }
  if (s.onTheWay || (s.atDoor && s.toStart)) out.push({ label: `${s.atDoor ? 'Also arrived' : 'Arrived'}: confirm ${s.onTheWay + s.toStart}`, step: 'arrive', id: visit('En Route', 'Assigned', 'Rescheduled') });
  else if (s.toStart) out.push({ label: `Start route for ${s.toStart}`, step: 'start', id: visit('Assigned', 'Rescheduled') });
  if (s.toHandOver) {
    const bags = s.items.filter((i) => i.assignment.status === 'Collected').reduce((n, i) => n + i.bags.length, 0);
    out.push({ label: `Hand ${plural(bags, 'bag')} to Transport`, step: 'handover', id: visit('Collected') });
  }
  return out;
}
/** First at the door by flat number, the order `nextAtAddress` walks. */
function nextInLine(s) {
  const waiting = s.items.filter((i) => i.assignment.status === 'Arrived');
  return waiting.sort((a, b) => String(a.residence?.flat_no).localeCompare(String(b.residence?.flat_no), undefined, { numeric: true }))[0];
}

/** "Truck arrives about 11:25", once one has been sent. */
export function truckText(residenceId) {
  const t = residenceId ? truckFor(S(), residenceId, Date.now()) : null;
  if (!t) return '';
  return `${icon('truck', 14)} ${t.arrived ? `Truck ${esc(t.truckId)} is here since ${esc(fmtTime(t.eta))}` : `Truck ${esc(t.truckId)} arrives about ${esc(fmtTime(t.eta))}`}`;
}

/** An address shared by several customers: its heading and one button, then the people. */
function sharedStop(s, primary) {
  const progress = [[s.toStart, 'to visit'], [s.onTheWay, 'on the way'], [s.atDoor, 'waiting for you'], [s.toHandOver, 'to hand over'], [s.absent, 'absent'], [s.done, 'done']]
    .filter(([n]) => n).map(([n, w]) => `${n} ${w}`).join(' · ');
  const [main, ...rest] = stopActions(s);
  const truck = truckText(s.residence.id);
  const button = (x, cls) => (x.href ? `<a class="btn ${cls}" href="${esc(x.href)}">${esc(x.label)}</a>`
    : `<button type="button" class="btn ${cls}" data-step="${x.step}" data-visit="${esc(x.id)}">${esc(x.label)}</button>`);
  return `<section class="stop ${s.finished ? 'is-done' : ''}" aria-label="${esc(s.residence.building)}">
    <div class="stop-head"><span class="cust-stop" aria-hidden="true">${s.finished ? icon('check', 16) : s.number}</span>
      <div class="cust-main"><strong>${esc(s.residence.building)}${s.residence.district ? `, ${esc(s.residence.district)}` : ''}</strong>
        <span class="asg-meta">${plural(s.items.length, 'traveler')} at this address · ${plural(s.bags, 'bag')}</span><span class="fs-xs muted">${esc(progress)}</span>${truck ? `<span class="fs-xs truck-line">${truck}</span>` : ''}${truckConfirmHtml(s.residence.id)}</div>
      ${s.mapsUrl ? `<a class="btn btn-secondary btn-icon" href="${esc(s.mapsUrl)}" target="_blank" rel="noopener" aria-label="Open ${esc(s.residence.building)} in Maps">${icon('map-pin', 18)}</a>` : ''}</div>
    ${main ? `<div class="stop-actions">${button(main, primary ? 'btn-primary' : 'btn-secondary')}${rest.map((x) => button(x, 'btn-secondary')).join('')}</div>` : ''}
    <ul class="stop-people">${s.items.map((i) => customerRow(i, s)).join('')}</ul></section>`;
}

/** Stops in order. Single customers next to each other stay one plain list, as before. */
function stopsHtml(stops, primary = true) {
  const first = primary && stops.find((s) => s.items.length > 1 && stopActions(s).length);
  let html = ''; let singles = '';
  const flush = () => { if (singles) html += `<ul class="cust-list">${singles}</ul>`; singles = ''; };
  for (const s of stops) {
    if (s.items.length > 1) { flush(); html += sharedStop(s, s === first); } else singles += customerRow(s.items[0], s);
  }
  flush();
  return html;
}

/**
 * Mine first, then the ones Ops gave to nobody, then my colleagues' (folded). While Ops has assigned nothing on this
 * flight there is one plain list, as before.
 */
let othersOpen = false;
function groupsHtml(items) {
  const of = (whose) => items.filter((i) => i.whose === whose);
  const order = getOrder();
  let from = 0;
  const stops = (list) => { const rows = addressStops(list, { order }).map((s) => ({ ...s, number: s.number + from })); from += rows.length; return rows; };
  const [mine, open, other] = ['mine', 'open', 'other'].map(of);
  if (!mine.length && !other.length) return stopsHtml(stops(open));
  const section = (key, title, note, list, primary) => (list.length ? `<section data-whose="${key}"><h2 class="whose-title">${title} <span class="muted fs-sm">${plural(list.length, 'customer')}</span></h2>${note ? `<p class="fs-sm muted">${note}</p>` : ''}${stopsHtml(stops(list), primary)}</section>` : '');
  const names = [...new Set(other.map((i) => i.holder?.name).filter(Boolean))].join(', ');
  return `${section('mine', 'Assigned to you', '', mine, true)}${section('open', 'Not assigned', 'Anyone in the area can take these.', open, !mine.length)}
    ${other.length ? `<details class="whose-other" data-whose="other" ${othersOpen ? 'open' : ''}><summary>Other staff <span class="muted fs-sm">${plural(other.length, 'customer')} · ${esc(names)}</span></summary>${stopsHtml(stops(other), false)}</details>` : ''}`;
}

function draw() {
  if (!el) return;
  let data;
  try { data = flightCustomers(S(), me(), flightId, { now: Date.now() }); } catch (err) { el.innerHTML = `<div class="state-block error-state"><p>${esc(err.message)}</p></div>`; return; }
  const back = `<a href="#/" class="btn btn-ghost" style="margin-block-end:var(--s3)">${icon('arrow-left', 16)} Assignments</a>`;
  if (!data) { el.innerHTML = `<div class="page-wrap">${back}<div class="state-block"><p>You have no collections for this flight in your area.</p></div></div>`; return; }
  const f = data.flight;
  const upcoming = f.cut_off_at && new Date(f.cut_off_at).getTime() > Date.now();
  el.innerHTML = `
    <div class="page-wrap">
    ${back}
    <div class="step-card flt-head">
      <div class="asg-top">${priorityBadge(data.priority)}<strong class="fs-lg">${esc(flightLabel(f))}</strong><span class="asg-meta">${esc(f.route || '')}</span>${bandChip(data.band)}${data.band === 'done' ? '' : provisionalChip(f)}</div>
      ${f.cut_off_at ? `<div class="asg-meta">Cut-off ${esc(fmtTime(f.cut_off_at))} · ${upcoming ? `in ${esc(fmtCountdown(f.cut_off_at))}` : 'passed'}${data.band === 'done' ? '' : ` · ${esc(closesText(data.closesAt))}`}</div>` : ''}
      <div class="flt-stats">
        <div title="${plural(data.customers, 'customer')}"><b>${data.customers}</b><span>Total</span></div>
        <div class="warn" title="${data.toCollect} still to collect"><b>${data.toCollect}</b><span>To do</span></div>
        <div class="ok" title="${data.done} collected"><b>${data.done}</b><span>Done</span></div>
        ${data.absent ? `<div class="bad" title="${data.absent} not at home — needs another visit"><b>${data.absent}</b><span>Absent</span></div>` : ''}
        <div title="${plural(data.bags, 'bag')}"><b>${data.bags}</b><span>${data.bags === 1 ? 'Bag' : 'Bags'}</span></div>
      </div>
    </div>
    ${orderHtml(getOrder())}
    ${groupsHtml(data.items)}
    </div>`;
  el.querySelectorAll('[data-order]').forEach((b) => b.addEventListener('click', () => { setOrder(b.dataset.order); draw(); el?.querySelector(`[data-order="${b.dataset.order}"]`)?.focus(); }));
  wireTruckConfirm(el, draw);
  el.querySelector('details.whose-other')?.addEventListener('toggle', (e) => { othersOpen = /** @type {HTMLDetailsElement} */ (e.target).open; });
  el.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => openAddressSheet({ assignmentId: b.dataset.visit, step: b.dataset.step, after: draw })));
  el.querySelectorAll('[data-open]').forEach((c) => {
    const open = () => navigate(`#/a/${c.dataset.open}`);
    c.addEventListener('click', (e) => { if (!e.target.closest('[data-ext]')) open(); });
    c.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
  });
}
