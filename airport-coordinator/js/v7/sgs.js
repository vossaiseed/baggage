/**
 * Departure — SGS signature: the SGS officer signs the truck's Transport voucher on this screen, once per truck
 * (docs/sgs-signature-plan.md). SGS issues no voucher of its own. A bag they refuse is left out and stays with Check In
 * until it is cleared with a note and signed for. Nothing is scanned: a bag's tag is scanned once, at check-in.
 */
import { S, user, run, chip, esc, blockedHtml } from './data.js';
import * as ap from '../../../shared/services/airportService.js';
import { MAX_PHOTO_CHARS } from '../../../shared/services/securityCheckService.js';
import { sgsState, voucherNo } from '../../../shared/transportVoucher.js';
import { signaturesHtml } from '../../../shared/ui/sgsSignature.js';
import { readPhoto } from '../../../shared/ui/itemPhotos.js';
import { createSignaturePad } from '../components/signature-pad.js';
import { flightsText, printButtonHtml, voucherLines, wirePrint } from './transportVoucher.js';
import { fmtDateTime, openModal } from '../ui.js';
import { flightLabel } from '../../../shared/flight.js';

let el = null;
let tripId = null;
let pad = null;
let photo = '';
/** Kept while a bag is refused or cleared, which redraws the page. */
let officer = '';

export function render(params, app) {
  el = app;
  tripId = params.id || null;
  draw();
  return { destroy, poll: () => { if (!tripId) draw(); }, refresh: draw };
}
export function destroy() { pad?.destroy(); pad = null; photo = ''; officer = ''; el = null; tripId = null; }

const tagHtml = (bag) => `<span class="mono fs-sm">${esc(bag.airline_tag_no || '—')}</span>`;

/* ───────── the trucks ───────── */

function drawQueue() {
  const rows = ap.signQueue(S(), user(), { now: Date.now() });
  const signed = ap.signedTrips(S(), user()).slice(0, 6);
  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">SGS signature</h1>
      <p class="page-subtitle">${rows.length} truck(s) with bags SGS has not signed for</p></div></div>
    ${rows.length ? `<div class="grid grid-cols-2 gap-3">${rows.map((r) => `
      <div class="card stack gap-2 ${r.alertLevel ? `alert-${r.alertLevel}` : ''}" data-sign-trip="${esc(r.trip.id)}">
        <div class="row gap-2 wrap" style="align-items:center"><strong class="fs-md mono">${esc(voucherNo(r.trip) || r.trip.id)}</strong>
          ${r.priority <= 3 ? chip(`P${r.priority}`, 'blue') : ''} ${chip(r.sgs.label, r.sgs.tone)}</div>
        <div class="fs-sm">${esc(r.trip.truck_id)} · <strong>${r.sgs.toSign.length}</strong> bag(s) to sign for${r.sgs.refused.length ? ` · ${r.sgs.refused.length} refused` : ''}</div>
        ${r.flights.map((f) => `<div class="fs-sm">${esc(flightLabel(f.flight) || '—')}: ${f.bags.length} bag(s) · cut-off ${esc(fmtDateTime(f.flight?.cut_off_at))}</div>`).join('')}
        <div class="action-bar"><a class="btn btn-secondary" href="#/dep/sgs/${esc(r.trip.id)}">Open the voucher</a></div>
      </div>`).join('')}</div>`
    : '<div class="state-block"><p>Nothing is waiting for SGS. A truck appears here once its bags have been counted — see <a href="#/dep/offload">Offload</a>.</p></div>'}
    ${signed.length ? `<h2 class="section-title" style="margin-block-start:var(--s6)">Signed by SGS</h2>
      <div class="table-wrap"><table id="signed"><thead><tr><th>Transport voucher</th><th>Flights</th><th>Bags</th><th>SGS officer</th><th>When</th></tr></thead>
      <tbody>${signed.map((t) => `<tr><td class="mono"><a href="#/dep/sgs/${esc(t.id)}">${esc(voucherNo(t) || t.id)}</a></td><td>${esc(flightsText(t, []))}</td>
        <td>${t.sgs_signatures.reduce((n, x) => n + x.bag_ids.length, 0)}</td><td>${esc(t.sgs_signatures.at(-1).officer)}</td><td>${esc(fmtDateTime(t.sgs_signatures.at(-1).at))}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
}

/* ───────── one voucher ───────── */

function bagsHtml(sgs) {
  const flight = (b) => flightLabel(S().flights.find((f) => f.id === b.flight_id)) || '—';
  return `<div class="card">
    ${sgs.refused.map(({ bag, reason }) => `<div class="record-row"><div class="record-main">${tagHtml(bag)} <span class="fs-sm">${esc(flight(bag))}</span> ${chip(`Refused: ${reason}`, 'red')}
      <form class="form-row" data-accept="${esc(bag.id)}" style="margin-block-start:var(--s2)"><input type="text" name="note" autocomplete="off" required placeholder="What did you check?" aria-label="What you checked on ${esc(bag.airline_tag_no || bag.id)}" />
        <button type="submit" class="btn btn-secondary">SGS takes it now</button></form></div></div>`).join('')}
    ${sgs.toSign.map((bag) => `<div class="record-row"><div class="record-main">${tagHtml(bag)} <span class="fs-sm">${esc(flight(bag))}</span></div>
      <button type="button" class="btn btn-secondary" data-refuse="${esc(bag.id)}">SGS refuses it</button></div>`).join('')}</div>`;
}

const formHtml = (sgs) => `<form class="card stack gap-3" id="sign-form" style="margin-block-start:var(--s4)">
    <h2 class="section-title">2 · The SGS officer signs</h2>
    <p class="fs-sm">For <strong>${sgs.toSign.length}</strong> bag(s).${sgs.refused.length ? ` The ${sgs.refused.length} refused bag(s) stay with Check In, and Ops is told.` : ''}</p>
    <div class="field"><label for="officer">SGS officer's name <span class="req">*</span></label><input id="officer" name="officer" type="text" autocomplete="off" value="${esc(officer)}" /></div>
    <div class="field"><span class="fs-sm">Signature <span class="req">*</span></span><div id="pad"></div></div>
    <div class="field"><label for="paper">Photo of the signed paper (optional)</label><input id="paper" type="file" accept="image/*" capture="environment" /><div class="hint" id="paper-state"></div></div>
    <input type="checkbox" id="unsaved" hidden />
    <button type="submit" class="btn btn-primary btn-lg" id="sign" disabled>Sign for ${sgs.toSign.length} bag(s)</button>
    <p class="form-hint" id="sign-hint" aria-live="polite"></p></form>`;

function drawVoucher() {
  pad?.destroy(); pad = null; photo = '';
  const t = S().trips.find((x) => x.id === tripId && x.airport_id === user().airport_id);
  const back = '<a class="btn btn-ghost mt" href="#/dep/sgs">&larr; Back to SGS signature</a>';
  if (!t) { el.innerHTML = `<div class="state-block"><p>Voucher not found.</p>${back}</div>`; return; }
  const sgs = sgsState(S(), t);
  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title mono">${esc(voucherNo(t) || t.id)}</h1>
      <p class="page-subtitle">${esc(t.truck_id)} · ${esc(flightsText(t, []))}</p></div></div>
    <div class="card stack gap-2" style="margin-block-end:var(--s4)">${voucherLines(t)}<div>${printButtonHtml(t)}</div></div>
    ${!sgs ? `<div class="card"><p class="fs-sm">${t.offload?.completed_at ? 'No bag of this truck is waiting for SGS.' : 'Count the bags off the truck first. Then SGS can sign.'}</p></div>`
    : `${sgs.toSign.length + sgs.refused.length ? `<h2 class="section-title">1 · Check the bags with SGS</h2>${bagsHtml(sgs)}` : ''}
      ${sgs.toSign.length ? formHtml(sgs) : sgs.refused.length ? '<p class="fs-sm mt">SGS refused every bag that is left. Ops has been told.</p>' : ''}
      ${sgs.signed ? `<section class="card stack gap-3" id="signatures" style="margin-block-start:var(--s4)"><h2 class="section-title">Signed by SGS</h2>${signaturesHtml(t)}</section>` : ''}`}
    ${back}`;
  wirePrint(el, t);
  wireBags();
  if (el.querySelector('#sign-form')) wireForm();
}

function wireBags() {
  el.querySelectorAll('[data-refuse]').forEach((b) => b.addEventListener('click', () => {
    const id = /** @type {HTMLElement} */ (b).dataset.refuse;
    const close = openModal({
      title: 'Why does SGS refuse this bag?',
      bodyHtml: `<form id="refuse-form" class="stack gap-3"><p>${tagHtml(S().bags.find((x) => x.id === id))}</p>
        <div class="field"><label for="reason">Reason <span class="req">*</span></label><input id="reason" type="text" autocomplete="off" required /></div>
        <button type="submit" class="btn btn-primary">Leave it out</button></form>`,
    });
    const form = document.querySelector('#refuse-form');
    const reason = /** @type {HTMLInputElement} */ (form.querySelector('#reason'));
    reason.focus();
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (run((s, c) => ap.refuseForSgs(s, tripId, id, { reason: reason.value }, c))) { close(); draw(); }
    });
  }));
  el.querySelectorAll('[data-accept]').forEach((f) => f.addEventListener('submit', (e) => {
    e.preventDefault();
    const note = String(new FormData(/** @type {HTMLFormElement} */ (f)).get('note') || '');
    run((s, c) => ap.acceptRefused(s, tripId, /** @type {HTMLElement} */ (f).dataset.accept, { note }, c), null, draw);
  }));
}

/** The drawing as a small PNG, whatever the screen's size and density. */
function smallSignature() {
  const from = /** @type {HTMLCanvasElement} */ (el.querySelector('#pad canvas'));
  const to = document.createElement('canvas');
  to.width = Math.min(480, from.width);
  to.height = Math.round(from.height * (to.width / from.width));
  to.getContext('2d').drawImage(from, 0, 0, to.width, to.height);
  return to.toDataURL('image/png');
}

function wireForm() {
  const form = /** @type {HTMLFormElement} */ (el.querySelector('#sign-form'));
  const name = /** @type {HTMLInputElement} */ (form.querySelector('#officer'));
  const paper = /** @type {HTMLInputElement} */ (form.querySelector('#paper'));
  const go = /** @type {HTMLButtonElement} */ (form.querySelector('#sign'));
  let busy = false;
  const sync = () => {
    officer = name.value;
    const missing = !name.value.trim() ? 'Type the officer\'s name.' : !pad || pad.isEmpty() ? 'The officer signs in the box with a finger.' : '';
    go.disabled = !!missing || busy;
    form.querySelector('#sign-hint').textContent = missing;
    // the sync redraws a page only when no field was changed: a drawing or a photo must count as one
    /** @type {HTMLInputElement} */ (form.querySelector('#unsaved')).checked = !!photo || (!!pad && !pad.isEmpty());
  };
  pad = createSignaturePad(form.querySelector('#pad'), { onChange: sync });
  name.addEventListener('input', sync);
  paper.addEventListener('change', async () => {
    const hint = form.querySelector('#paper-state');
    photo = '';
    if (paper.files?.[0]) {
      busy = true; sync();
      hint.textContent = 'Preparing the photo…';
      try { photo = await readPhoto(paper.files[0], MAX_PHOTO_CHARS); hint.textContent = 'Photo ready.'; } catch (err) { paper.value = ''; hint.textContent = err.message; }
      busy = false;
    } else hint.textContent = '';
    if (form.isConnected) sync();
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (go.disabled) return;
    const r = run((s, c) => ap.signTransportVoucher(s, tripId, { officer: name.value, signature: smallSignature(), photo }, c), (x) => `SGS signed for ${x.signed} bag(s).`);
    if (r) { officer = ''; draw(); }
  });
  sync();
}

function draw() {
  if (!el) return;
  const blocked = blockedHtml('No airport is assigned to this account, so there is nothing for SGS to sign.');
  if (blocked) { el.innerHTML = blocked; return; }
  try { if (tripId) drawVoucher(); else drawQueue(); } catch (err) {
    el.innerHTML = `<div class="state-block error-state"><p>${esc(err.message)}</p><a class="btn btn-primary" href="#/dep/sgs">Back to SGS signature</a></div>`;
  }
}
