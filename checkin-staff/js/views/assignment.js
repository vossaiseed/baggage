/**
 * One residence collection, start to finish (mobile-first, one-hand use):
 * Start route → Arrived (GPS) → 1 ID (scan the Nusuk ID card) → 2 boarding pass (scan it, give it) → 3 bags (count, then
 * a tag and a weight per bag) → Complete check-in → hand bags to Transport → Next assignment.
 * The service enforces the order: the bags open once the boarding pass is given, or the airline gave none.
 * The boarding pass and the tags are the airline's, pre-printed: Check In never prints either.
 */
import { S, run, me, save } from '../v7.js';
import { truckText } from './flight.js';
import { truckConfirmHtml, wireTruckConfirm } from './truckArrival.js';
import * as ck from '../../../shared/services/checkinService.js';
import { airlinePolicyFor } from '../../../shared/services/travelerService.js';
import { visitHolder, visitWord, whoseVisit } from '../../../shared/visitOwner.js';
import { addressGroup, canStep, nextAtAddress } from '../../../shared/services/addressVisitService.js';
import { openAddressSheet, gps } from './addressSheet.js';
import { createScanner, getDeviceId } from '../../../shared/ui/scanner.js';
import { inferSymbology } from '../../../shared/scan/readFilter.js';
import { overflowHtml, mountOverflows } from '../../../shared/ui/overflow.js';
import { esc, icon, fmtTime, fmtDate, toast, confirmDialog } from '../ui.js';
import { navigate } from '../router.js';
import { flightLabel } from '../../../shared/flight.js';

let el = null;
let id = null;
let scanner = null;
let weightDraft = {};
let absent = null; // result of markAbsent, shown until the staff leaves
let idPeek = false; // demo only: show the Nusuk ID the card carries
let bpPeek = false; // demo only: show the number on the boarding pass

export function render(params, app) {
  el = app; id = params.id; weightDraft = {}; absent = null; idPeek = false; bpPeek = false; forced = null; peeked.clear();
  draw();
  return { destroy, refresh: () => draw() };
}
export function destroy() { scanner?.destroy(); scanner = null; el = null; }

const asg = () => S().collectionAssignments.find((a) => a.id === id);

/** Others at this address who can take the same step (same flight, or another flight of this airline). */
const othersFor = (a, step) => addressGroup(S(), me(), a.id).visits.filter((v) => v.assignment.id !== a.id && canStep(v, step));
/** "Next traveler" once this one is finished, or '' when nobody else is waiting here. `alt` = not the screen's main action. */
function nextButton(a) {
  const next = nextAtAddress(S(), me(), a.id);
  return next ? `<a class="btn btn-primary big-btn" href="#/a/${esc(next.assignment.id)}">Next traveler here: ${esc(next.traveler.name)}, flat ${esc(next.residence?.flat_no || '—')}</a>` : '';
}
const alsoHere = (a, step) => {
  const n = othersFor(a, step).length;
  return n ? `<p class="fs-sm">${icon('users', 14)} ${n} more traveler${n === 1 ? '' : 's'} at this address. You can confirm them together.</p>` : '';
};

/**
 * Which step at the door is the one to act on now, derived from the state the screen already reads.
 * Only that card is marked current, and there is at most one primary button on screen.
 * @param {object} a assignment
 * @param {{ok: boolean, boardingPass: string}} cm countMatch
 * @returns {'boarding'|'count'|'bags'|'finish'}
 */
function currentStep(a, cm) {
  if (cm.boardingPass === 'to_hand') return 'boarding';
  if (!a.count_check) return 'count';
  return cm.ok ? 'finish' : 'bags';
}

/** The primary/secondary class for a step's own button. @param {boolean} isCurrent */
const stepBtn = (isCurrent) => (isCurrent ? 'btn btn-primary big-btn' : 'btn btn-secondary');

/** @param {{ next?: boolean }} [opts] next = the person just finished a step: put the cursor where the next one starts */
function draw({ next = false } = {}) {
  if (!el) return;
  scanner?.destroy(); scanner = null;
  const a = asg();
  if (!a) { el.innerHTML = '<div class="state-block"><p>Assignment not found.</p><a class="btn btn-primary" href="#/">Back to assignments</a></div>'; return; }
  const state = S();
  const t = state.travelers.find((x) => x.id === a.traveler_id);
  const res = state.residences.find((r) => r.id === a.residence_id);
  const flight = state.flights.find((f) => f.id === a.flight_id);
  const pol = airlinePolicyFor(state, t);
  const bags = ck.activeBags(state, a);
  const cm = ck.countMatch(state, a.id);
  const inProgress = a.status === 'Arrived';
  const verified = !!a.identity?.verified;
  const step = currentStep(a, cm);

  el.innerHTML = `<div class="page-wrap">
    <a href="#/f/${esc(a.flight_id)}" class="btn btn-ghost" style="margin-block-end:var(--s3)">${icon('arrow-left', 16)} ${esc(flightLabel(flight) || 'Assignments')}</a>
    <div class="step-card">
      <div class="asg-top"><strong class="fs-lg">${esc(t.name)}</strong><span class="chip chip-blue">${esc(visitWord(a.status))}</span>
        ${res?.lat != null ? `<span class="row-actions"><a class="btn overflow-btn" href="https://www.google.com/maps?q=${res.lat},${res.lng}" target="_blank" rel="noopener" aria-label="Open this residence in Maps" title="Open in Maps">${icon('map-pin', 18)}</a></span>` : ''}</div>
      <div class="asg-meta">${esc(flightLabel(flight) || '')} · ${esc(flight?.route || '')}</div>
      <div class="asg-meta" style="margin-block-start:var(--s2)"><strong>${esc(res?.building || '')}</strong>, flat ${esc(res?.flat_no || '')} · ${esc(res?.street || '')}, ${esc(res?.district || '')}${res?.landmark ? ` · ${esc(res.landmark)}` : ''}<br>${icon('phone', 14)} ${esc(res?.contact_phone || '')}</div>
      ${truckText(res?.id) ? `<div class="asg-meta truck-line">${truckText(res?.id)}</div>` : ''}
      ${res && !(inProgress && verified) ? `<div class="truck-confirm-row">${truckConfirmHtml(res.id)}</div>` : ''}
      <div class="chips" style="margin-block-start:var(--s2)"><span class="chip chip-blue">${bags.length} bag(s)</span>
        <span class="chip chip-grey">Max ${pol.max_bag_weight_kg} kg / bag (${esc(pol.airline.code)})</span>
        ${a.extra_bags ? `<span class="chip chip-amber">${a.extra_bags} extra — approval ${esc(String(a.extra_approval || '').toLowerCase())}</span>` : ''}
        <span class="chip chip-${t.boarding_pass_verified ? 'green' : t.boarding_pass_flag ? 'red' : 'grey'}">Boarding pass: ${t.boarding_pass_verified ? 'Verified' : t.boarding_pass_flag ? 'Flagged' : 'Not verified'}</span></div>
    </div>
    ${routeSection(a, t)}
    ${inProgress && verified ? boardingSection(a, t, cm) : ''}
    ${inProgress && verified ? bagsSection(a, bags, step) : ''}
    ${inProgress && verified && !['boarding', 'count'].includes(step) ? '<div class="step-card" id="match-card"></div>' : ''}
    ${a.status === 'Collected' ? receiptSection(a) : ''}
    ${a.status === 'Handed to Transport' ? doneSection(a) : ''}
  </div>`;
  wire(a);
  wireTruckConfirm(el, draw); // not offered while the tag scanner is on the page: one scanner at a time
  if (inProgress && verified) {
    if (step === 'boarding') mountBoardingScanner(a);
    else if (step === 'count') { if (next) el.querySelector('#presented').focus(); } else { drawBags(true); drawMatch(); }
  }
  if (inProgress && !verified && t.data_verified) mountIdentityScanner(a, t);
  mountOverflows(el);
}

/* ───────── route / arrival / identity ───────── */
function routeSection(a, t) {
  if (a.status === 'Assigned' || a.status === 'Rescheduled') {
    if (whoseVisit(S(), a, me()) === 'other') return `<div class="step-card" data-not-yours><h2>${icon('user-check', 18)} Assigned to ${esc(visitHolder(S(), a).name)}</h2>
      <p class="fs-sm muted">Ask Operations if you should go instead.</p></div>`;
    return `<div class="step-card is-current"><span class="step-hint">${icon('navigation', 14)} Do this now</span><h2>${icon('navigation', 18)} Route</h2>
      <p class="fs-sm muted">Travelers get an ETA when you start. Stops are ordered by flight priority, then distance.</p>
      ${alsoHere(a, 'start')}
      <div class="action-bar"><button type="button" class="btn btn-primary big-btn" data-act="start">Start route</button></div></div>`;
  }
  if (a.status === 'En Route') {
    return `<div class="step-card is-current"><span class="step-hint">${icon('navigation', 14)} Do this now</span><h2>${icon('navigation', 18)} On the way</h2>
      <p class="fs-sm">ETA ${esc(fmtTime(a.eta))}${a.route_order ? ` · stop ${a.route_order}` : ''}</p>
      ${alsoHere(a, 'arrive')}
      <div class="action-bar"><button type="button" class="btn btn-primary big-btn" data-act="arrived">Arrived — capture location</button>
        <span class="action-alt"><button type="button" class="btn is-danger" data-act="absent">${icon('user-x', 16)} Traveler not at residence</button></span></div></div>`;
  }
  if (a.status === 'Arrived') {
    if (a.identity?.verified) {
      return `<div class="step-card done"><h2>${icon('badge-check', 18)} 1 · ID confirmed <span class="chip chip-green">Verified by Backend ✓</span></h2>
        <p class="fs-sm muted">Arrived ${esc(fmtTime(a.arrived_at))}${a.gps ? ` · GPS ${a.gps.simulated ? '(simulated) ' : ''}${esc(String(a.gps.lat ?? '—'))}, ${esc(String(a.gps.lng ?? '—'))}` : ''}</p>
        <div class="action-bar"><span class="action-alt"><button type="button" class="btn is-danger" data-act="absent">${icon('user-x', 16)} Traveler left / not at residence</button></span></div></div>`;
    }
    if (!t.data_verified) {
      return `<div class="step-card"><h2>${icon('user-check', 18)} Confirm identity</h2>
        <div class="stopper" role="alert"><strong>Call supervisor — stop.</strong><p class="fs-sm">This traveler has not been verified by Backend. Do not continue check-in.${a.supervisor_called ? ' Operations has been notified.' : ''}</p></div>
        <div class="action-bar"><button type="button" class="btn btn-danger big-btn" data-act="identity-stop">${a.supervisor_called ? 'Notify Operations again' : 'Call supervisor'}</button>
          <span class="action-alt"><button type="button" class="btn is-danger" data-act="absent">${icon('user-x', 16)} Traveler not at residence</button></span></div></div>`;
    }
    const byNusuk = !!t.nusuk_id;
    return `<div class="step-card is-current"><span class="step-hint">${icon('user-check', 14)} Do this now</span><h2>${icon('user-check', 18)} 1 · Confirm identity <span class="chip chip-green">Verified by Backend ✓</span></h2>
      <label class="checkbox-row"><input type="checkbox" id="photo-ok" /> Photo / ID matches the traveler</label>
      <div class="field" style="margin-block-start:var(--s2)"><label for="photo">Photo (optional, not stored)</label><input id="photo" type="file" accept="image/*" capture="environment" /></div>
      ${byNusuk ? `<p class="fs-sm" style="margin-block-start:var(--s3)">${icon('contact', 14)} Scan the traveler’s <strong>Nusuk ID card</strong>. If it will not scan, tap <strong>Manual entry</strong> and type the 10-digit Nusuk ID printed on the card.</p>
        <div id="id-scan"></div>
        <button type="button" class="btn btn-ghost demo-peek" data-id-peek aria-pressed="${idPeek}">${icon('flask-conical', 14)} ${idPeek ? 'Hide' : 'Show'} code <span class="chip chip-grey">demo</span></button>${idPeek ? ` <span class="mono demo-code">${esc(t.nusuk_id)}</span>` : ''}
        <div class="action-bar"><span class="action-alt"><button type="button" class="btn is-danger" data-act="absent">${icon('user-x', 16)} Traveler not at residence</button></span></div>`
      : `<p class="fs-sm muted" style="margin-block-start:var(--s3)">This traveler has no Nusuk ID (verified from the airline’s flight data), so check the passport instead.</p>
        <div class="field"><label for="last4">Passport — last 4 characters</label><input id="last4" maxlength="4" autocomplete="off" style="text-transform:uppercase" /></div>
        <div class="action-bar"><button type="button" class="btn btn-primary big-btn" data-act="identity">Confirm identity</button>
          <span class="action-alt"><button type="button" class="btn is-danger" data-act="absent">${icon('user-x', 16)} Traveler not at residence</button></span></div>`}</div>`;
  }
  if (a.status === 'Traveler Absent') {
    return `<div class="step-card"><h2>${icon('user-x', 18)} Not at home</h2>
      <p class="fs-sm muted">Go again when the traveler is back.</p>
      <div class="action-bar"><button type="button" class="btn btn-primary big-btn" data-act="revisit">Visit again</button></div></div>`;
  }
  return '';
}

function absentSection(a) {
  if (!absent) return '';
  return `<div class="step-card"><h2>${icon('clock', 18)} Traveler absent</h2>
    ${absent.revisitOffered ? `<p class="fs-sm">The traveler was asked to tell us when they are back. You can also visit again yourself.</p>
      <div class="action-bar"><button type="button" class="btn btn-secondary" data-act="revisit">Visit again</button></div>`
      : '<p class="fs-sm"><strong>The flight window is closing.</strong> Residence collection has closed, so Operations has been notified.</p>'}
    <div class="action-bar">${nextButton(a) || '<a class="btn btn-primary big-btn" href="#/">Next assignment</a>'}</div></div>`;
}

/** The Nusuk ID card scanner on the identity card. Manual entry is where the number is typed when the card will not scan. */
function mountIdentityScanner(a, t) {
  const host = el?.querySelector('#id-scan');
  if (!host || !t.nusuk_id) return;
  scanner = createScanner(host, {
    hint: 'Scan the Nusuk ID card',
    autofocus: false,
    onScan: (scan) => {
      const photoOk = el?.querySelector('#photo-ok')?.checked;
      if (!photoOk) return { ok: false, message: 'Tick “Photo / ID matches the traveler” first, then scan again.' };
      try {
        ck.confirmIdentity(S(), a.id, { nusukId: scan.value, method: scan.method, symbology: scan.symbology, device_id: scan.device_id, photoOk }, { user: me(), now: Date.now() });
        save();
      } catch (err) {
        if (err?.persist) save(); // the wrong ID was recorded (scan, attempt count)
        return { ok: false, message: err.message };
      }
      setTimeout(() => { toast('Identity confirmed.', 'success'); draw({ next: true }); }, 400);
      return { ok: true, message: 'Nusuk ID matches.' };
    },
  });
}

/* ───────── 2 · boarding pass (pre-printed by the airline) ───────── */
function boardingSection(a, t, cm) {
  const no = ck.boardingPassOf(t);
  if (cm.boardingPass !== 'to_hand') {
    return `<div class="step-card done" id="bp-card"><h2>${icon('ticket', 18)} 2 · Boarding pass</h2>
      ${cm.boardingPass === 'handed'
    ? `<p class="crit-ok">✓ ${esc(a.boarding_pass.no)} given to ${esc(t.name)} at ${esc(fmtTime(a.boarding_pass.at))}</p>`
    : '<p class="fs-sm muted">The airline gave no boarding pass for this traveler. Tell Backend; check-in can go on.</p>'}</div>`;
  }
  return `<div class="step-card is-current" id="bp-card"><span class="step-hint">${icon('ticket', 14)} Do this now</span>
    <h2>${icon('ticket', 18)} 2 · Give the boarding pass</h2>
    <p class="fs-sm">Take ${esc(t.name)}’s boarding pass from the airline’s pre-printed pack, scan it, then give it to the traveler. If it will not scan, tap <strong>Manual entry</strong> and type the number printed on it.</p>
    <div id="bp-scan"></div>
    <button type="button" class="btn btn-ghost demo-peek" data-bp-peek aria-pressed="${bpPeek}">${icon('flask-conical', 14)} ${bpPeek ? 'Hide' : 'Show'} code <span class="chip chip-grey">demo</span></button>${bpPeek ? ` <span class="mono demo-code">${esc(no)}</span>` : ''}</div>`;
}

/** On the card itself: the tag scanner only appears once the pass is given, so the page still has one scanner. */
function mountBoardingScanner(a) {
  scanner = createScanner(el.querySelector('#bp-scan'), {
    hint: 'Scan the boarding pass',
    onScan: (scan) => {
      let r;
      try { r = ck.handBoardingPass(S(), a.id, scan, { user: me(), now: Date.now() }); save(); } catch (err) { return { ok: false, message: err.message }; }
      if (r.ok) setTimeout(() => draw({ next: true }), 400); // no toast: the card says it, and on a phone a toast covers the next step
      return { ok: r.ok, message: r.message };
    },
  });
}

/* ───────── 3 · bags: count, then a tag and a weight per bag ───────── */
function bagsSection(a, bags, step) {
  if (step === 'boarding') {
    return `<div class="step-card" id="bags-card"><h2>${icon('luggage', 18)} 3 · Bags: tag and weigh each one</h2>
      <p class="fs-sm muted">Opens when the boarding pass is given.</p></div>`;
  }
  const c = a.count_check;
  const outcomeText = c ? ({
    ok: 'Count matches.', fewer: `${c.withdrawn} bag(s) not presented — left out.`,
    extra_requested: `${c.extraRequested} extra bag(s) accepted — tag request sent to Backend.${c.leftWithTraveler ? ` ${c.leftWithTraveler} stay with the traveler (over the limit).` : ''}`,
    over_limit: `Over the airline limit — ${c.leftWithTraveler} bag(s) stay with the traveler.`,
  }[c.outcome]) : '';
  const isCount = step === 'count';
  return `<div class="step-card ${step === 'finish' ? 'done' : 'is-current'}" id="bags-card">
    <span class="step-hint" ${step === 'finish' ? 'hidden' : ''}>${icon(isCount ? 'luggage' : 'scan-line', 14)} Do this now</span>
    <h2>${icon('luggage', 18)} 3 · Bags: tag and weigh each one</h2>
    <p class="fs-sm muted">${a.count_assumed && !c ? `The airline allows ${bags.length}; the traveler may have fewer.` : `Expected ${bags.length}.`} Count the bags the traveler presents.</p>
    <div class="count-row"><div class="field"><label for="presented">How many bags?</label><input id="presented" type="number" min="0" max="10" inputmode="numeric" class="weigh-input" value="${c ? c.presented : a.count_assumed ? '' : bags.length}" /></div>
      <button type="button" class="${stepBtn(isCount)}" data-act="count">${c ? 'Re-check count' : 'Check count'}</button></div>
    ${c ? `<p class="fs-sm">${esc(outcomeText)}</p>
      <div id="scanner-host"></div>
      <div id="bag-rows"></div>
      ${unusedHtml(a) || '<p class="fs-sm muted">Unused tags from the pack: none</p>'}` : ''}</div>`;
}

/** The pack held more tags than the traveler has bags: which ones to give back. '' when there are none. */
function unusedHtml(a) {
  const left = ck.unusedTags(S(), a);
  if (!left.length) return '';
  return `<div class="unused-tags" role="note"><strong>Give ${left.length === 1 ? 'this tag' : `these ${left.length} tags`} back to Backend:</strong> <span class="mono">${left.map((x) => esc(x.lpn)).join(', ')}</span>
    <div class="fs-sm">Do not use ${left.length === 1 ? 'it' : 'them'} on another bag.</div></div>`;
}

let forced = null; // the bag whose Scan button was tapped: the next scan is for it
const peeked = new Set(); // demo only: bag ids whose printed codes the staff asked to see on screen

/** The bag the next scan is for: the one tapped, else the first without a scanned tag. */
function scanTarget() {
  const bags = ck.activeBags(S(), asg());
  const b = bags.find((x) => x.id === forced && x.status === 'Tag Assigned') || bags.find((x) => x.status === 'Tag Assigned' && !x.airline_scanned);
  return b ? { bag: b, n: bags.indexOf(b) + 1 } : null;
}
const maxKg = () => airlinePolicyFor(S(), S().travelers.find((x) => x.id === asg().traveler_id)).max_bag_weight_kg;
const critHtml = (w, max) => (w > 0 ? (w <= max ? `<span class="crit-ok" data-crit>✓ Meets the airline’s limit (max ${max} kg)</span>` : `<span class="crit-bad" data-crit>✗ Over the airline’s limit (max ${max} kg) — Repack required</span>`) : '<span class="muted" data-crit>Weigh it and press Enter</span>');
const weightBox = (bagId) => el?.querySelector(`[data-w="${CSS.escape(bagId)}"]`);

/** One tag scan, from the scanner or from a handheld read that landed in a weight box. Then: that bag's weight. */
function takeTag(scan) {
  const target = scanTarget();
  if (!target) return { ok: false, message: 'Nothing left to scan.' };
  let r;
  try { r = ck.scanTag(S(), id, target.bag.id, scan, { user: me(), now: Date.now() }); save(); } catch (err) { return { ok: false, message: err.message }; }
  if (r.ok) forced = null;
  drawBags(false); drawMatch();
  if (r.ok && !(r.bag.weight_kg > 0)) weightBox(r.bag.id)?.focus();
  return { ok: r.ok, message: r.message };
}

/** Save one bag's weight. Returns false when it was refused. */
function takeWeight(bagId, value) {
  if (!run((s, c) => ck.recordWeights(s, id, { [bagId]: value }, c))) return false; // over the limit: the row says so in red
  delete weightDraft[bagId];
  return true;
}

function drawBags(mountScanner) {
  const host = el?.querySelector('#bag-rows');
  if (!host) return;
  const a = asg();
  const bags = ck.activeBags(S(), a);
  const target = scanTarget();
  const max = maxKg();
  if (mountScanner) scanner = createScanner(el.querySelector('#scanner-host'), { hint: hintFor(target), onScan: takeTag });
  else scanner?.setHint(hintFor(target));
  host.innerHTML = bags.map((b, i) => {
    const ready = b.status === 'Tag Assigned';
    const isCur = target?.bag.id === b.id;
    const w = weightDraft[b.id] ?? (b.weight_kg ?? '');
    // Demo only: on a real round the codes are printed on the tag in the staff member's hand,
    // so a pending scan shows "to scan". "Show code" reveals it for a demo with no paper.
    const shown = peeked.has(b.id);
    const canPeek = ready && !b.airline_scanned;
    const tagHtml = b.airline_scanned ? `<span class="crit-ok">✓ ${esc(b.airline_tag_no)}</span>`
      : !ready ? '<span class="chip chip-amber">Waiting for a tag from Backend</span>'
        : shown ? `<span class="mono demo-code">${esc(b.airline_tag_no)}</span>` : `<span class="muted">${isCur ? 'scan now' : 'to scan'}</span>`;
    return `<div class="bag-row ${isCur ? 'current' : ''} ${Number(w) > max ? 'bad' : ''}" data-row="${esc(b.id)}">
      <div class="bag-name"><strong>Bag ${i + 1}</strong>${b.extra ? ' <span class="chip chip-amber">Extra</span>' : ''}</div>
      <div class="bag-tag fs-sm"><span>Tag: ${tagHtml}</span>
        ${canPeek && !isCur ? `<button type="button" class="btn btn-secondary" data-scan="${esc(b.id)}" aria-label="Scan the tag of bag ${i + 1} next">Scan</button>` : ''}
        ${canPeek ? `<button type="button" class="btn btn-ghost demo-peek" data-peek="${esc(b.id)}" aria-pressed="${shown}">${icon('flask-conical', 14)} ${shown ? 'Hide' : 'Show'} code <span class="chip chip-grey">demo</span></button>` : ''}</div>
      <div class="bag-weight"><label class="weigh-line"><input class="weigh-input" type="number" step="0.1" min="0" inputmode="decimal" enterkeyhint="done" data-w="${esc(b.id)}" value="${esc(String(w))}" aria-label="Weight of bag ${i + 1} in kg" /><span>kg</span></label>
        <div class="fs-sm">${critHtml(Number(w), max)}</div></div>
      <span class="bag-more row-actions">${overflowHtml({
    label: `More actions for bag ${i + 1}`,
    items: ready
      ? [
        b.airline_scanned && { label: 'Re-scan airline tag', data: { rescan: b.id }, iconName: 'rotate-ccw' },
        { label: 'Report damaged tag', data: { damaged: b.id }, iconName: 'alert-triangle', danger: true },
      ]
      : [{ label: 'Leave with traveler', data: { leave: b.id }, iconName: 'user-x', danger: true }],
  })}</span></div>`;
  }).join('') || '<p class="muted">No bags.</p>';
  mountOverflows(host);
  host.querySelectorAll('[data-w]').forEach((inp) => wireWeight(inp, max));
  host.querySelectorAll('[data-peek]').forEach((btn) => btn.addEventListener('click', () => {
    const bagId = btn.dataset.peek;
    if (peeked.has(bagId)) peeked.delete(bagId); else peeked.add(bagId);
    drawBags(false);
  }));
  host.querySelectorAll('[data-damaged]').forEach((btn) => btn.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'Report damaged tag?', body: 'Backend will void this airline tag and release a replacement. Re-scan the new tag when it arrives.', confirmLabel: 'Request replacement' });
    if (ok) { run((s, c) => ck.requestDamagedTag(s, btn.dataset.damaged, 'Damaged at the residence', c), 'Replacement requested from Backend.'); draw(); }
  }));
  host.querySelectorAll('[data-leave]').forEach((btn) => btn.addEventListener('click', () => {
    run((s, c) => ck.withdrawBag(s, btn.dataset.leave, 'Tag not issued by Backend yet', c), 'Bag left with the traveler.');
    draw();
  }));
  host.querySelectorAll('[data-scan],[data-rescan]').forEach((btn) => btn.addEventListener('click', () => { forced = btn.dataset.scan || btn.dataset.rescan; drawBags(false); scanner?.focus(); }));
}

function wireWeight(inp, max) {
  const bagId = inp.dataset.w;
  // Tapping a box selects what is in it, so typing replaces the old weight instead of adding to it.
  inp.addEventListener('click', () => inp.select());
  inp.addEventListener('input', () => { weightDraft[bagId] = inp.value; paintWeight(inp, max); });
  /** @returns {boolean} true when a handheld read of the next tag landed here instead of a weight */
  const wasTag = () => {
    if (!/^\d{10}$/.test(inp.value)) return false;
    const value = inp.value;
    delete weightDraft[bagId];
    const r = takeTag({ value, method: 'HANDHELD', symbology: inferSymbology(value), device_id: getDeviceId() });
    toast(r.message, r.ok ? 'success' : 'error');
    return true;
  };
  inp.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (inp.value === '') return;
    inp.dataset.done = '1'; // the redraw below takes this box away: its own change event must not save again
    if (wasTag()) return;
    if (!takeWeight(bagId, inp.value)) { delete inp.dataset.done; inp.select(); return; }
    drawBags(false); drawMatch();
    const bags = ck.activeBags(S(), asg());
    if (bags.find((b) => b.id === bagId)?.meets_airline_criteria === false) { const box = weightBox(bagId); box?.focus(); box?.select(); return; }
    const open = scanTarget() ? null : bags.find((b) => !(b.weight_kg > 0));
    if (open) weightBox(open.id)?.focus(); else scanner?.focus();
  });
  // Left without Enter (a phone keyboard may have none): save it, without redrawing what the finger is about to tap.
  inp.addEventListener('change', () => {
    if (inp.dataset.done || inp.value === '' || wasTag()) return;
    if (takeWeight(bagId, inp.value)) { paintWeight(inp, max); drawMatch(); }
  });
}
function paintWeight(inp, max) {
  const row = inp.closest('.bag-row');
  row.classList.toggle('bad', Number(inp.value) > max);
  row.querySelector('[data-crit]').outerHTML = critHtml(Number(inp.value), max);
}

/**
 * The scanner's hint. No target means two different things — every tag is scanned, or a bag still waits for its tag
 * from Backend — and "All tags scanned ✓" over a waiting row would be untrue.
 * @param {{n: number}|null} target
 * @returns {string}
 */
function hintFor(target) {
  if (target) return `Bag ${target.n} — Scan airline tag (10 digits)`;
  const bags = ck.activeBags(S(), asg());
  if (bags.some((b) => b.status !== 'Tag Assigned')) return 'Nothing to scan yet — Backend has not released these tags.';
  return 'All tags scanned ✓';
}

/* ───────── finish ───────── */
/** Updated in place, never rebuilt: a tap on the button may be what makes the last weight save. */
function drawMatch() {
  const host = el?.querySelector('#match-card');
  if (!host) return;
  const m = ck.countMatch(S(), id);
  if (!host.firstElementChild) {
    host.innerHTML = `<h2>${icon('equal', 18)} Finish</h2><div class="count-grid"></div><div data-why></div>
      <div class="action-bar"><button type="button" data-act="complete">Complete check-in</button></div>`;
    host.querySelector('[data-act="complete"]').addEventListener('click', () => {
      if (run((s, c) => ck.completeCheckin(s, id, c), 'Checked in — digital receipt sent.')) draw();
    });
  }
  host.className = `step-card ${m.ok ? 'done is-current' : ''}`;
  const card = el.querySelector('#bags-card');
  card.className = `step-card ${m.ok ? 'done' : 'is-current'}`;
  card.querySelector('.step-hint').hidden = m.ok;
  host.querySelector('.count-grid').innerHTML = `<div><b>${m.declared}</b>bags</div><div><b>${m.tagged}</b>tagged</div><div><b>${m.weighed}</b>weighed</div>`;
  host.querySelector('[data-why]').innerHTML = m.ok ? '<p class="crit-ok" style="margin-block-start:var(--s2)">All counts match ✓</p>'
    : `<ul class="fs-sm muted" style="margin-block-start:var(--s2)">${m.blockers.map((x) => `<li>• ${esc(x)}</li>`).join('')}</ul>`;
  const btn = host.querySelector('[data-act="complete"]');
  btn.className = stepBtn(m.ok);
  btn.disabled = !m.ok;
}

/* ───────── receipt / hand-off / done ───────── */
function receiptSection(a) {
  return `<div class="step-card done"><h2>${icon('receipt', 18)} Digital receipt ${esc(a.receipt.no)}</h2>
    <p class="fs-sm muted">Sent to the traveler (SMS + app).</p>
    <ul class="fs-sm">${a.receipt.bags.map((b, i) => `<li>Bag ${i + 1}: ${esc(b.airline_tag_no || 'no airline tag')} · ${esc(String(b.weight_kg))} kg</li>`).join('')}
      ${a.receipt.boarding_pass_no ? `<li>Boarding pass ${esc(a.receipt.boarding_pass_no)} given to the traveler</li>` : ''}</ul>
    ${unusedHtml(a)}
    ${nextButton(a)
    ? `<div class="action-bar">${nextButton(a)}<span class="action-alt"><button type="button" class="btn" data-act="handoff">${icon('truck', 16)} Hand bags to Transport</button></span></div>
      <p class="fs-xs muted">Finish everyone here first and you can hand over all the bags at once.</p>`
    : `<div class="action-bar"><button type="button" class="btn btn-primary big-btn" data-act="handoff">${icon('truck', 18)} Hand bags to Transport</button></div>`}</div>`;
}
function doneSection(a) {
  return `<div class="step-card done"><h2>${icon('check-circle', 18)} Handed to Transport</h2>
    <p class="fs-sm">${a.handed_bag_ids?.length ?? 0} bag(s) are waiting at the residence pickup point. Transport counts them against your check-in log.</p>
    <div class="action-bar">${nextButton(a) || '<button type="button" class="btn btn-primary big-btn" data-act="next">Next assignment</button>'}</div></div>`;
}

/* ───────── wiring ───────── */
function wire(a) {
  const on = (sel, fn) => el.querySelectorAll(sel).forEach((n) => n.addEventListener('click', fn));
  /** With others at the address the tap opens the tick list; alone it acts at once, as before. */
  const together = (step) => { if (!othersFor(a, step).length) return false; openAddressSheet({ assignmentId: a.id, step, after: draw }); return true; };
  on('[data-act="start"]', () => { if (together('start')) return; run((s, c) => ck.startRoute(s, a.id, {}, c), 'On the way — the traveler has your ETA.'); draw(); });
  on('[data-act="arrived"]', async () => { if (together('arrive')) return; const g = await gps(a); run((s, c) => ck.markArrived(s, a.id, { gps: g }, c), 'Arrived — location captured.'); draw(); });
  on('[data-id-peek]', () => { idPeek = !idPeek; draw(); });
  on('[data-bp-peek]', () => { bpPeek = !bpPeek; draw(); });
  on('[data-act="identity"]', () => {
    const last4 = el.querySelector('#last4').value;
    const photoOk = el.querySelector('#photo-ok').checked;
    const r = run((s, c) => ck.confirmIdentity(s, a.id, { last4, photoOk }, c), 'Identity confirmed.');
    draw({ next: !!r }); // redraw also shows the supervisor stop banner when Backend has not verified the traveler
  });
  on('[data-act="identity-stop"]', () => { run((s, c) => ck.confirmIdentity(s, a.id, { photoOk: true }, c)); draw(); });
  on('[data-act="count"]', () => { if (run((s, c) => ck.checkBagCount(s, a.id, { presented: el.querySelector('#presented').value }, c))) { forced = null; draw(); } });
  el.querySelector('#presented')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); el.querySelector('[data-act="count"]').click(); } });
  on('[data-act="absent"]', async () => {
    const ok = await confirmDialog({ title: 'Traveler not at residence?', body: 'This is recorded as an exception and the traveler is asked to request another visit.', confirmLabel: 'Mark absent', danger: true });
    if (!ok) return;
    const r = run((s, c) => ck.markAbsent(s, a.id, c));
    if (r) { absent = r; el.innerHTML = `<div class="page-wrap"><a href="#/" class="btn btn-ghost">${icon('arrow-left', 16)} Assignments</a>${absentSection(a)}</div>`; wireAbsent(a); }
  });
  on('[data-act="handoff"]', () => { if (together('handover')) return; const r = run((s, c) => ck.handToTransport(s, a.id, c), (x) => `${x.bags} bag(s) handed to Transport.`); if (r) draw(); });
  on('[data-act="next"]', () => navigate('#/'));
  on('[data-act="revisit"]', () => { if (run((s, c) => ck.revisitAssignment(s, a.id, c), 'Back on your list.')) draw(); });
}
function wireAbsent(a) {
  el.querySelectorAll('[data-act="revisit"]').forEach((b) => b.addEventListener('click', () => {
    if (run((s, c) => ck.revisitAssignment(s, a.id, c), 'Back on your list.')) { absent = null; draw(); }
  }));
}
