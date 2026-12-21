import * as v7 from './api.js';
import { esc, toast, fmtTime, fmtDateTime } from '../ui.js';
import { navigate } from '../router.js';
import { bannersHtml, noCollectionText } from './format.js';
import { statusChip } from '../components/status-chip.js';

let appEl = null;
let lastStages = null; // progress signature of the last draw: the entrance animation replays only when it changes
export function render(params, app) { appEl = app; lastStages = null; draw(); return { destroy, refresh: draw, poll: draw, activeBagId: () => null }; }
export function destroy() { appEl = null; }

function draw() {
  if (!appEl) return;
  const tr = v7.tracking();
  const a = tr.assignment;
  const absent = a?.status === 'Traveler Absent';
  // A held / rebooked / returned bag is not "on its way": show the stages at rest, nothing pulsing.
  const stages = tr.stages.map((s) => ({ ...s, current: s.current && !tr.side }));
  const sig = stages.map((s) => (s.done ? 'd' : s.current ? 'c' : 'p')).join('');
  const entering = sig !== lastStages;
  lastStages = sig;
  appEl.innerHTML = `
    <h1 class="page-title" style="margin-block-end:var(--s4)">Track my bags</h1>
    ${bannersHtml(tr.banners)}
    ${tr.collector ? `<div class="banner-alert blue" role="status"><span class="icon">➜</span><div><strong>${esc(tr.collector.name)} is on the way</strong>${tr.collector.eta ? `<br>ETA ${esc(fmtTime(tr.collector.eta))}` : ''}</div></div>` : ''}
    ${a ? `<div class="card stack gap-1" style="margin-block-end:var(--s4)"><div class="row gap-2 wrap">${statusChip(a.status)}</div></div>` : tr.bags.length ? '' : `<p class="muted">${esc(noCollectionText(tr))}</p>`}
    ${absent && tr.canRevisit ? revisitCard() : ''}
    ${tr.bags.length ? `
    <div class="card stack gap-3" style="margin-block-end:var(--s4)">
      <h2 class="section-title" style="margin:0">Progress</h2>
      ${tr.side ? `<p class="fs-sm">${statusChip(tr.side)}</p>` : ''}
      <ol class="v7-timeline${entering ? ' is-entering' : ''}">${stages.map((s) => `<li class="${s.done ? 'done' : ''} ${s.current ? 'current' : ''}"${s.current ? ' aria-current="step"' : ''}><span class="dot"></span><span>${esc(s.label)}</span></li>`).join('')}</ol>
    </div>
    <div class="card stack gap-2">
      <h2 class="section-title" style="margin:0">Your bags</h2>
      ${tr.bags.map((b, i) => `<div class="row" style="justify-content:space-between;gap:var(--s2)"><span>Bag ${i + 1}${b.extra ? ' <span class="chip chip-amber">Extra</span>' : ''}${b.airline_tag_no ? ` <span class="fs-xs muted">${esc(b.airline_tag_no)}</span>` : ''}</span>${statusChip(tr.shown[b.id])}</div>
        ${tr.shown[b.id] === 'Refused at Screening' ? '<p class="fs-xs muted" data-refused>This bag cannot travel. We are keeping it in our warehouse. Contact support to get it back.</p>' : ''}
        ${tr.taken[b.id].map((i) => `<p class="fs-xs muted" data-taken>Removed at screening: ${esc(i.type)} × ${esc(i.quantity)}. ${esc(takenText(i))}</p>`).join('')}`).join('')}
      ${tr.receipt ? '<button type="button" class="btn btn-secondary" id="receipt-btn">View handover receipt</button>' : ''}
    </div>` : ''}
    <button type="button" class="btn btn-ghost btn-block" id="support-btn" style="margin-block-start:var(--s4)">Contact support</button>`;
  appEl.querySelector('#receipt-btn')?.addEventListener('click', () => navigate(`#/receipt/${tr.assignment?.id || 'r'}`));
  appEl.querySelector('#support-btn').addEventListener('click', () => navigate('#/support'));
  appEl.querySelector('#revisit-btn')?.addEventListener('click', () => {
    try { v7.revisit(a.id); toast('We will visit you again.', 'success'); draw(); } catch (err) { toast(err.message, 'error'); }
  });
  void fmtDateTime;
}

/** Where a removed item is, in the traveler's words (no staff names, no shelf numbers). */
function takenText(i) {
  if (i.returned_at) return `Given back to ${i.returned_to}.`;
  return { 'Kept in store': 'Kept in our store. Contact support to get it back.', 'Given to the traveler': `Given to ${i.given_to}.`, Destroyed: 'Destroyed.' }[i.outcome] || 'Handed to the authorities.';
}

function revisitCard() {
  return `<div class="card stack gap-2" style="margin-block-end:var(--s4)"><p class="fs-sm">Are you at your residence now?</p>
    <button type="button" class="btn btn-primary" id="revisit-btn">Visit me again</button></div>`;
}
