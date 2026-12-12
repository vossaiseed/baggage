/**
 * One flight's customers in my area: who to collect from, where, how many bags, what is ready. Grouped by 2 h slot,
 * still-to-collect first in route order. Tap a customer to start the collection (`#/a/:id`).
 */
import { S, me } from '../v7.js';
import { flightCustomers } from '../../../shared/services/checkinService.js';
import { esc, icon, fmtTime, fmtDate, fmtCountdown } from '../ui.js';
import { navigate } from '../router.js';

let el = null;
let flightId = null;
export function render(params, app) { el = app; flightId = params.id; draw(); return { destroy, poll: draw, refresh: draw }; }
export function destroy() { el = null; }

const STATUS_TONE = { Assigned: 'blue', Rescheduled: 'blue', 'En Route': 'amber', Arrived: 'amber', Collected: 'green', 'Handed to Transport': 'green', 'Traveler Absent': 'red' };
const BP = { Verified: { tone: 'ok', icon: 'badge-check', text: 'Boarding pass verified' }, Flagged: { tone: 'bad', icon: 'alert-triangle', text: 'Boarding pass flagged' }, 'Not verified': { tone: '', icon: 'ticket', text: 'Boarding pass not verified' } };
const prio = (n) => `<span class="prio p${n > 3 ? 99 : n}">${n > 50 ? '—' : `P${n}`}</span>`;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** One customer as a row of a plain list (stop number, name, address, small facts, round Maps / call buttons). */
function customerRow(it) {
  const a = it.assignment;
  const r = it.residence;
  const phone = r?.contact_phone;
  const collected = ['Collected', 'Handed to Transport'].includes(a.status);
  const bp = BP[it.boardingPass] || BP['Not verified'];
  return `<li><div class="cust tone-${STATUS_TONE[a.status] || 'grey'}${collected ? ' is-done' : ''}" role="button" tabindex="0" data-open="${esc(a.id)}">
    <span class="cust-stop" aria-hidden="true">${collected ? icon('check', 16) : esc(it.routeOrder || '•')}</span>
    <div class="cust-main">
      <div class="cust-name"><strong>${esc(it.traveler?.name || '')}</strong><span class="cust-status">${esc(a.status)}</span></div>
      <div class="cust-addr">${esc(r ? `${r.building}, flat ${r.flat_no}${r.street ? `, ${r.street}` : ''}` : 'no residence')}${r?.landmark ? ` · ${esc(r.landmark)}` : ''}</div>
      <div class="cust-meta">
        <span>${icon('briefcase', 14)} ${plural(it.bags.length, 'bag')}</span>
        <span class="${bp.tone}">${icon(bp.icon, 14)} ${bp.text}</span>
        <span class="${it.releasedTags ? 'ok' : ''}">${icon('tag', 14)} ${plural(it.releasedTags, 'tag')} ready</span>
        ${a.extra_bags ? `<span class="warn">${icon('plus-circle', 14)} ${a.extra_bags} extra — approval ${esc(String(a.extra_approval || '').toLowerCase())}</span>` : ''}
      </div>
    </div>
    ${it.mapsUrl || phone ? `<div class="cust-actions">
      ${it.mapsUrl ? `<a class="btn btn-secondary btn-icon" href="${esc(it.mapsUrl)}" target="_blank" rel="noopener" data-ext aria-label="Open ${esc(it.traveler?.name || 'the address')} in Maps">${icon('map-pin', 18)}</a>` : ''}
      ${phone ? `<a class="btn btn-secondary btn-icon" href="tel:${esc(phone)}" data-ext aria-label="Call ${esc(phone)}">${icon('phone', 18)}</a>` : ''}</div>` : ''}
  </div></li>`;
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
      <div class="asg-top">${prio(data.priority)}<strong class="fs-lg">${esc(f.code)}</strong><span class="asg-meta">${esc(f.route || '')}</span></div>
      ${f.cut_off_at ? `<div class="asg-meta">Cut-off ${esc(fmtTime(f.cut_off_at))} · ${upcoming ? `in ${esc(fmtCountdown(f.cut_off_at))}` : 'passed'}</div>` : ''}
      <div class="flt-stats">
        <div title="${plural(data.customers, 'customer')}"><b>${data.customers}</b><span>Total</span></div>
        <div class="warn" title="${data.toCollect} still to collect"><b>${data.toCollect}</b><span>To do</span></div>
        <div class="ok" title="${data.done} collected"><b>${data.done}</b><span>Done</span></div>
        ${data.absent ? `<div class="bad" title="${data.absent} not at home — needs a new slot"><b>${data.absent}</b><span>Absent</span></div>` : ''}
        <div title="${plural(data.bags, 'bag')}"><b>${data.bags}</b><span>${data.bags === 1 ? 'Bag' : 'Bags'}</span></div>
      </div>
    </div>
    ${data.groups.map((g) => `
      <div class="slot-head"><h2>${g.slot ? `${esc(fmtDate(g.slot.start))}, ${esc(fmtTime(g.slot.start))}–${esc(fmtTime(g.slot.end))}` : 'No slot'}</h2><span class="fs-sm muted">${plural(g.items.length, 'customer')}</span></div>
      <ul class="cust-list">${g.items.map(customerRow).join('')}</ul>`).join('')}
    </div>`;
  el.querySelectorAll('[data-open]').forEach((c) => {
    const open = () => navigate(`#/a/${c.dataset.open}`);
    c.addEventListener('click', (e) => { if (!e.target.closest('[data-ext]')) open(); });
    c.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
  });
}
