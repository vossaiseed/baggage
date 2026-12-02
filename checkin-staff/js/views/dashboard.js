/**
 * Departure v7 home for Check-in Staff: today's residence collections for MY collection area, grouped by
 * 2-hour slot and sorted by flight priority (P1 first). There is no counter: this list IS the loop.
 */
import { S, me } from '../v7.js';
import { listAssignments } from '../../../shared/services/checkinService.js';
import { esc, icon, fmtTime, fmtDate } from '../ui.js';
import { navigate } from '../router.js';

let el = null;
export function render(params, app) { el = app; draw(); return { destroy, poll: draw, refresh: draw }; }
export function destroy() { el = null; }

const STATUS_COLOR = { Assigned: 'blue', Rescheduled: 'blue', 'En Route': 'amber', Arrived: 'amber', Collected: 'green', 'Handed to Transport': 'green', 'Traveler Absent': 'red' };
const BP_COLOR = { Verified: 'green', Flagged: 'red', 'Not verified': 'grey' };

/**
 * The next thing to do at this stop, named as a verb. The card's primary button says it and
 * opens the stop; the action itself still happens on the assignment screen, where the service
 * call and its confirmation live.
 * @param {object} a assignment
 * @returns {{label: string, iconName: string}}
 */
function nextStep(a) {
  if (a.status === 'Assigned' || a.status === 'Rescheduled') return { label: 'Start route', iconName: 'navigation' };
  if (a.status === 'En Route') return { label: 'Mark arrived', iconName: 'map-pin' };
  if (a.status === 'Arrived') {
    return a.identity?.verified
      ? { label: 'Continue check-in', iconName: 'luggage' }
      : { label: 'Confirm identity', iconName: 'user-check' };
  }
  if (a.status === 'Collected') return { label: 'Hand to Transport', iconName: 'truck' };
  if (a.status === 'Traveler Absent') return { label: 'Reschedule', iconName: 'clock' };
  return { label: 'Open stop', iconName: 'chevron-right' };
}

function card(it) {
  const a = it.assignment;
  const r = it.residence;
  const step = nextStep(a);
  return `<div class="asg-card" data-open="${esc(a.id)}">
    <div class="asg-top"><span class="prio p${it.priority > 3 ? 99 : it.priority}">${it.priority > 50 ? '—' : `P${it.priority}`}</span>
      <strong>${esc(it.traveler?.name || '')}</strong><span class="chip chip-${STATUS_COLOR[a.status] || 'grey'}">${esc(a.status)}</span>
      ${it.routeOrder ? `<span class="chip chip-grey">Stop ${it.routeOrder}</span>` : ''}
      ${it.mapsUrl ? `<span class="row-actions"><a class="btn overflow-btn" href="${esc(it.mapsUrl)}" target="_blank" rel="noopener" data-maps aria-label="Open this residence in Maps" title="Open in Maps">${icon('map-pin', 18)}</a></span>` : ''}</div>
    <div class="asg-meta">${esc(it.flight?.code || '')} · ${esc(r ? `${r.building}, flat ${r.flat_no}` : 'no residence')}${r?.landmark ? ` · ${esc(r.landmark)}` : ''}</div>
    <div class="chips">
      <span class="chip chip-blue">${it.bags.length} bag${it.bags.length === 1 ? '' : 's'}</span>
      ${a.extra_bags ? `<span class="chip chip-amber">${a.extra_bags} extra — approval ${esc(String(a.extra_approval || '').toLowerCase())}</span>` : ''}
      <span class="chip chip-${BP_COLOR[it.boardingPass]}">Boarding pass: ${esc(it.boardingPass)}</span>
      <span class="chip chip-${it.releasedTags ? 'green' : 'grey'}">${it.releasedTags} tag${it.releasedTags === 1 ? '' : 's'} ready</span>
    </div>
    <div class="action-bar">
      <button type="button" class="btn btn-primary" data-step="${esc(a.id)}">${icon(step.iconName, 18)} ${esc(step.label)}</button>
    </div>
  </div>`;
}

function draw() {
  if (!el) return;
  let groups; let user;
  try { user = me(); groups = listAssignments(S(), user, { now: Date.now() }); } catch (err) { el.innerHTML = `<div class="state-block error-state"><p>${esc(err.message)}</p></div>`; return; }
  const area = S().collectionAreas.find((a) => a.id === user.area_id);
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const done = S().collectionAssignments.filter((a) => a.collection_area_id === user.area_id && ['Collected', 'Handed to Transport'].includes(a.status)).length;
  el.innerHTML = `
    <div class="page-wrap">
    <div class="page-header"><div><h1 class="page-title">Assignments</h1>
      <p class="page-subtitle">${esc(area?.name || 'No area assigned')} · ${total} to collect · ${done} done</p></div></div>
    ${total ? groups.map((g) => `
      <div class="slot-head"><h2>${g.slot ? `${esc(fmtDate(g.slot.start))}, ${esc(fmtTime(g.slot.start))}–${esc(fmtTime(g.slot.end))}` : 'No slot'}</h2><span class="fs-sm muted">${g.items.length} stop${g.items.length === 1 ? '' : 's'}</span></div>
      <div class="asg-list">${g.items.map(card).join('')}</div>`).join('')
      : `<div class="state-block"><p>No open collections in your area. Travelers book a slot at their residence and appear here, ordered by flight priority.</p></div>`}
    </div>`;
  // The primary button is the documented path into a stop; the card stays clickable as a
  // convenience, minus the Maps link, which is a side errand and opens in a new tab.
  el.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    navigate(`#/a/${/** @type {HTMLElement} */ (b).dataset.step}`);
  }));
  el.querySelectorAll('[data-open]').forEach((c) => {
    c.addEventListener('click', (e) => {
      const t = /** @type {Element} */ (e.target);
      if (!t.closest('[data-maps]')) navigate(`#/a/${/** @type {HTMLElement} */ (c).dataset.open}`);
    });
  });
}
