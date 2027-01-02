/**
 * Check-in desk, one flight: its travelers grouped by what they need, each with the one action that unblocks them.
 * Every button calls the service its own page uses (Tags, Boarding pass, Data collection); nothing is decided here.
 */
import { S, run, read, chip } from '../data.js';
import * as desk from '../../../shared/services/checkinDeskService.js';
import * as be from '../../../shared/services/backendService.js';
import * as tags from '../../../shared/services/tagService.js';
import { revisitAssignment } from '../../../shared/services/checkinService.js';
import { esc, icon, fmtDateTime, fmtTime, openDrawer, confirmDialog } from '../ui.js';
import { overflowHtml, mountOverflows } from '../../../shared/ui/overflow.js';
import { bandChip, provisionalChip, closesText, priorityBadge } from '../../../shared/ui/collectionBand.js';
import { openFix, openDetail } from './collection.js';
import { openBoardingFix } from './boarding.js';
import { paceText, progressText } from './checkin.js';
import { flightLabel } from '../../../shared/flight.js';

let el = null;
let flightId = null;
let doneOpen = false;

export function render(params, app) {
  el = app;
  if (flightId !== params.id) doneOpen = false;
  flightId = params.id;
  draw();
  return { destroy, refresh: draw, poll };
}
export function destroy() { el = null; }
/** The page refreshes itself, but not under an open menu or a half-made choice. */
function poll() {
  if (el?.querySelector('.overflow-btn[aria-expanded="true"]') || [...(el?.querySelectorAll('[data-area]') || [])].some((s) => s.value)) return;
  draw();
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ago = (min) => (min < 60 ? `${min} min` : min < 60 * 48 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${Math.floor(min / 1440)} days`);

const TONE = { Assigned: 'blue', Rescheduled: 'blue', 'En Route': 'blue', Arrived: 'blue', Collected: 'blue', 'Handed to Transport': 'green', 'Traveler Absent': 'amber' };

/** kind of need → the button that clears it (`null`: nothing here can, the text says why) */
const FIX = {
  extra_tag: 'Issue tag(s)', no_tag: 'Issue tag(s)', damaged_tag: 'Void & replace', verify: 'Match & verify', fix: 'Fix the mismatch',
  arrange: 'Arrange collection', boarding: 'Verify boarding pass', boarding_fix: 'Fix boarding pass', data: null, area: null, blocked: null,
};

/** The row's actions, most pressing first: the first is its button, the rest go behind the ⋯. */
function actionsOf(i) {
  const id = i.traveler.id;
  const out = [];
  if (i.canRevisit && !i.needs.some((n) => n.waiting)) out.push({ label: 'Visit again', data: { act: 'revisit', id } });
  for (const n of i.needs) if (FIX[n.kind]) out.push({ label: FIX[n.kind], data: { act: n.kind, id, ...(n.tagId ? { tag: n.tagId } : {}) } });
  if (!i.assignment && !i.traveler.data_verified) {
    if (i.row.canVerify && i.row.match.status === 'matched') out.push({ label: 'Match & verify', data: { act: 'verify', id } });
    else if (i.row.stage === 'mismatch') out.push({ label: 'Fix the mismatch', data: { act: 'fix', id } });
  }
  if ((i.missed || i.needs.some((n) => n.kind === 'blocked')) && !i.toldAt) out.push({ label: 'Tell Ops', data: { act: 'tell', id } });
  return out;
}

function noteHtml(i) {
  const notes = i.needs.map((n) => `<li class="${n.waiting ? 'is-waiting' : ''}">${n.waiting ? `<strong>Collector waiting:</strong> ` : ''}${esc(n.label)}${n.kind === 'data' ? ' (import it on <a href="#/data">Data collection</a>)' : ''}</li>`);
  if (!i.assignment && !i.traveler.data_verified) {
    const m = i.row.match;
    notes.push(`<li>${esc(m.status === 'mismatch' ? `Mismatch: ${m.fields.join(', ')}` : m.status === 'missing' ? `Not in ${m.missing_from} data` : 'The sources agree')}</li>`);
  }
  if (i.identityFailed) notes.push('<li class="is-bad">Passport did not match 3 times. Check the traveler’s details; Ops has the exception.</li>');
  if (i.missed) notes.push('<li class="is-bad">Collection has closed, so nobody can go back.</li>');
  if (i.toldAt) notes.push(`<li>Ops was told at ${esc(fmtTime(i.toldAt))}</li>`);
  if (i.stuck) notes.push(`<li class="is-warn">No step for ${esc(ago(i.quietMinutes))}. Call the collector or the traveler.</li>`);
  if (i.waitingForTruck) notes.push('<li>Waiting for the truck</li>');
  for (const e of i.exceptions.filter((x) => ['Over Airline Limit', 'Count Mismatch'].includes(x.type))) notes.push(`<li>${esc(e.type)}: ${esc(e.notes || '')}</li>`);
  return notes.length ? `<ul class="desk-notes">${notes.join('')}</ul>` : '';
}

function rowHtml(i) {
  const t = i.traveler;
  const r = i.residence;
  const [main, ...rest] = actionsOf(i);
  const attrs = (d) => Object.entries(d).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('');
  const area = i.needs.some((n) => n.kind === 'area');
  return `<li class="desk-row" data-traveler="${esc(t.id)}">
    <div class="desk-row-main">
      <div class="desk-top"><button type="button" class="desk-name" data-act="panel" data-id="${esc(t.id)}">${esc(t.name)}</button>${chip(i.stateLabel, i.identityFailed ? 'red' : i.stuck ? 'amber' : TONE[i.status] || 'grey')}
        ${i.minutes && i.group !== 'done' ? `<span class="muted fs-xs">for ${esc(ago(i.minutes))}</span>` : ''}</div>
      <p class="desk-line muted">${esc(r ? `${r.building}, flat ${r.flat_no}` : 'No address')} · ${esc(i.areaName || 'no area')}${i.assigned ? ` · Assigned to ${esc(i.assigned.name)}` : i.collector ? ` · ${esc(i.collector.name)}` : ''}</p>
      <p class="desk-line muted">${i.bags.length ? `${i.tagged} of ${plural(i.bags.length, 'bag')} tagged` : 'No bags yet'} · Boarding pass: ${esc(i.boardingPass.toLowerCase())}</p>
      ${noteHtml(i)}
    </div>
    <div class="desk-actions">
      ${area ? `<select data-area="${esc(t.id)}" aria-label="Collection area for ${esc(t.name)}"><option value="">Choose the area…</option>${S().collectionAreas.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select>
        <button type="button" class="btn btn-secondary" data-act="area" data-id="${esc(t.id)}">Link area</button>` : ''}
      ${main ? `<button type="button" class="btn btn-secondary"${attrs(main.data)}>${esc(main.label)}</button>` : ''}
      ${overflowHtml({ label: `More for ${t.name}`, items: [
    ...rest,
    { label: 'Visit timeline', data: { act: 'panel', id: t.id }, iconName: 'clock' },
    { label: 'Traveler details', data: { act: 'details', id: t.id }, iconName: 'user-search' },
  ] })}
      ${r?.contact_phone ? `<a class="btn btn-secondary btn-icon" href="tel:${esc(r.contact_phone)}" aria-label="Call ${esc(t.name)}">${icon('phone', 16)}</a>` : ''}
    </div></li>`;
}

function groupHtml(g) {
  const truck = g.id === 'done' ? g.items.filter((i) => i.waitingForTruck).length : 0;
  const head = `${esc(g.label)} <span class="chip chip-${g.id === 'needs' ? 'red' : 'grey'}">${g.items.length}</span>`;
  const list = `<ul class="desk-rows">${g.items.map(rowHtml).join('')}</ul>`;
  if (g.id === 'done') return `<details class="desk-group" data-group="done" ${doneOpen ? 'open' : ''}><summary><span class="section-title">${head}</span>${truck ? `<span class="muted fs-sm">${truck} waiting for the truck</span>` : ''}</summary>${list}</details>`;
  return `<section class="desk-group" data-group="${g.id}"><h2 class="section-title">${head}</h2><p class="fs-sm muted">${esc(g.hint)}${g.id === 'not_ready' ? ' The files are on <a href="#/data">Data collection</a>.' : ''}</p>${list}</section>`;
}

function draw() {
  if (!el) return;
  const back = `<a href="#/checkin" class="btn btn-ghost" style="margin-block-end:var(--s3)">${icon('arrow-left', 16)} All flights</a>`;
  const f = read((s, u) => desk.deskFlight(s, u, flightId), null);
  if (!f) {
    el.innerHTML = `${back}<div class="state-block"><p>This flight has no visits to manage. It may be closed or cancelled.</p></div>`;
    window.lucide?.createIcons?.();
    return;
  }
  const line = f.band === 'done' ? 'Every bag is with Transport.' : [closesText(f.closesAt), paceText(f)].filter(Boolean).join(' · ');
  el.innerHTML = `${back}
    <div class="page-header"><div>
      <div class="desk-top">${priorityBadge(f.priority)}<h1 class="page-title">${esc(flightLabel(f.flight))}</h1><span class="muted">${esc(f.flight.route || '')}</span>${bandChip(f.band)}${f.band === 'done' ? '' : provisionalChip(f.flight)}</div>
      <p class="page-subtitle">${esc(line)}</p>
      <p class="fs-sm">${plural(f.counts.travelers, 'traveler')}: ${esc(progressText(f.counts))}</p>
      ${f.flight.cut_off_provisional && f.band !== 'done' ? '<p class="fs-sm muted">The cut-off is a guess from the import. Ask Ops for the real time: the order depends on it.</p>' : ''}
    </div></div>
    ${f.groups.map(groupHtml).join('')}`;
  wire();
}

const ACTIONS = {
  panel: openPanel,
  details: openDetail,
  fix: (id) => openFix(id, draw),
  boarding_fix: (id) => openBoardingFix(id, draw),
  boarding: (id) => run((s, c) => be.verifyBoardingPass(s, id, c), (t) => (t.boarding_pass_verified ? 'Boarding pass verified.' : 'It does not match the airline’s number. Fix it here.'), draw),
  verify, arrange: verify,
  extra_tag: (id) => run((s, c) => tags.issueExtraBagTags(s, id, c), (r) => tagged(r.issued, r.waiting), draw),
  no_tag: (id) => run((s, c) => tags.tagVerifiedTraveler(s, id, c), (r) => tagged(r.tagged, r.waiting), draw),
  damaged_tag: async (id, b) => {
    const tag = S().bagTags.find((x) => x.id === b.dataset.tag);
    if (!(await confirmDialog({ title: `Void tag ${tag?.lpn}?`, body: 'The old tag stops working at once and the bag gets a new one. Check-in Staff then attach and scan the new tag.', confirmLabel: 'Void & replace' }))) return;
    run((s, c) => tags.voidAndReplace(s, b.dataset.tag, 'Damaged at the residence', c), (r) => `Voided ${r.voided.lpn}; replacement ${r.replacement.lpn} released.`, draw);
    draw(); // a refusal can still have voided the tag
  },
  revisit: (id) => run((s, c) => revisitAssignment(s, desk.deskTraveler(s, c.user, id).assignment.id, c), 'Back on the collector’s list. The traveler has been told.', draw),
  tell: (id) => run((s, c) => desk.tellOps(s, id, c), 'Ops has been told.', draw),
  area: (id) => {
    const area = el.querySelector(`[data-area="${id}"]`).value;
    run((s, c) => be.mapResidence(s, id, area, c), 'Address linked to the collection area.', draw);
  },
};

const tagged = (n, waiting) => (n ? `${plural(n, 'bag')} tagged${waiting ? `, ${waiting} still waiting for an airline tag` : ''}.` : 'The airline gave no tag. Check its tag code under Admin → Airline policy.');
function verify(id) {
  run((s, c) => be.matchAndVerify(s, id, c), (r) => (r.collectionBlocked ? `Verified, but no visit yet. ${r.collectionBlocked}` : `Verified. The visit is on the collector’s list with ${plural(r.bagsVerified, 'bag')}.`), draw);
}

function wire() {
  el.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => ACTIONS[b.dataset.act]?.(b.dataset.id, b)));
  el.querySelector('details[data-group="done"]')?.addEventListener('toggle', (e) => { doneOpen = e.target.open; });
  mountOverflows(el);
  window.lucide?.createIcons?.();
}

/** One traveler's visit from start to end. Read-only: every action is on the row. */
function openPanel(id) {
  const d = read((s, u) => desk.deskTraveler(s, u, id), null);
  if (!d) return;
  const steps = d.timeline.map((s) => `<li class="${s.at ? 'is-done' : ''}"><span class="desk-step">${esc(s.label)}</span>
    <span class="muted fs-xs">${s.at ? `${esc(fmtDateTime(s.at))}${s.by ? ` · ${esc(s.by)}` : ''}` : 'Not yet'}</span></li>`).join('');
  openDrawer({
    title: `${d.traveler.name} — visit`,
    bodyHtml: `
      <div class="desk-top" style="margin-block-end:var(--s3)">${chip(d.stateLabel, d.identityFailed ? 'red' : 'blue')}<span class="fs-sm muted">${esc(d.row.address || 'No address')}</span></div>
      <h3 class="section-title">Timeline</h3><ol class="desk-timeline">${steps}</ol>
      <h3 class="section-title">Bags</h3>
      ${d.bags.length ? `<ul class="stack gap-1 fs-sm">${d.bags.map((b) => `<li><span class="mono">${esc(b.airline_tag_no || 'no tag')}</span> · ${b.weight_kg != null ? `${esc(b.weight_kg)} kg` : 'not weighed'} · ${esc(b.status)}${b.extra ? ' · extra bag' : ''}</li>`).join('')}</ul>` : '<p class="fs-sm muted">No bags yet.</p>'}
      ${d.exceptions.length ? `<h3 class="section-title">Open exceptions</h3><ul class="stack gap-1 fs-sm">${d.exceptions.map((e) => `<li>${chip(e.severity, ['High', 'Critical'].includes(e.severity) ? 'red' : 'amber')} <strong>${esc(e.type)}</strong> ${esc(e.notes || '')}</li>`).join('')}</ul><p class="fs-xs muted">Ops resolves exceptions.</p>` : ''}
      ${d.receipt ? `<h3 class="section-title">Receipt</h3><p class="fs-sm"><span class="mono">${esc(d.receipt.no)}</span> · ${esc(fmtDateTime(d.receipt.at))} · ${plural(d.receipt.bags.length, 'bag')}</p>` : ''}`,
  });
}
