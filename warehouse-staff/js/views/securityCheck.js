/**
 * One bag set aside at screening (`#/screening/:id`): scan its tag (once per check), record each prohibited item against the bag's airline tag, say
 * where each one went, screen the bag again and clear it. Only then can it go on the airport truck
 * (docs/prohibited-items-plan.md). One main button follows the work: Add item → Removed → Clear bag.
 * ⋯ → "Refuse bag" is for a bag that may not travel at all; the same page then hands it to the traveler or the authorities.
 */
import { S, user, run, chip, esc } from '../data.js';
import * as sc from '../../../shared/services/securityCheckService.js';
import { itemTypes } from '../../../shared/services/itemTypeService.js';
import { ITEM_OUTCOMES, LEFT_BEHIND_STATUSES } from '../../../shared/constants.js';
import { overflowHtml, mountOverflows } from '../../../shared/ui/overflow.js';
import { openModal, fmtDateTime, fmtTime, fmtWeight, toast } from '../ui.js';
import { readPhoto, photosHtml, wirePhotos } from '../../../shared/ui/itemPhotos.js';
import { navigate } from '../router.js';
import { flightLabel } from '../../../shared/flight.js';
import { openBagScan, scanLineHtml } from './scanBag.js';

const [STORE, TRAVELER, DESTROYED, AUTHORITIES] = ITEM_OUTCOMES;
const TONE = { Found: 'amber', Removed: 'green', 'Recorded by mistake': 'grey' };

let el = null;
let bagId = null;

export function render(params, app) { el = app; bagId = params.id; draw(); return { destroy, poll: draw, refresh: draw }; }
export function destroy() { el = null; bagId = null; }

const personName = (id) => S().users.find((u) => u.id === id)?.name || id || '—';

/** How long a set-aside bag still has: amber at 30 minutes, red once the last truck should have left. */
export function leftHtml(row) {
  const { minutes, level } = sc.timeLeft(row, Date.now());
  if (minutes === null) return 'no cut-off';
  const at = `last truck leaves ${esc(fmtTime(row.leaveBy))}`;
  if (level === 'late') return `${at} ${chip('Too late for the last truck', 'red')}`;
  return level === 'soon' ? `${at} ${chip(`${minutes} min left`, 'amber')}` : at;
}

/** Where the item went, with its proof and who removed it. */
const whereHtml = (i) => `<span class="${i.status === 'Found' ? 'muted' : ''}">${esc(sc.whereIsIt(i))}</span>${i.status === 'Removed' ? ` <span class="muted">(${esc(personName(i.removed_by))}${i.witness ? `, witness ${esc(i.witness)}` : ''}, ${esc(fmtTime(i.removed_at))})</span>` : ''}`;

/** Can this record take another photo? Evidence may be added after removal too, never to a mistake. */
const canPhoto = (i) => i.status !== 'Recorded by mistake' && (i.photos?.length || 0) < sc.MAX_PHOTOS;

/**
 * Open the camera (or the file picker on a computer) and add the photo to the record. The picker lives on the page body,
 * not in the list, so the page's own refresh cannot remove it while the camera is open.
 * @param {string} itemId @param {() => void} [after]
 */
export function takePhoto(itemId, after = draw) {
  const input = document.createElement('input');
  Object.assign(input, { type: 'file', accept: 'image/*', hidden: true });
  input.setAttribute('capture', 'environment');
  document.body.appendChild(input);
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;
    try {
      const photo = await readPhoto(file, sc.MAX_PHOTO_CHARS);
      run((s, c) => sc.addItemPhoto(s, itemId, photo, c), 'Photo added to the record.', after);
    } catch (err) { toast(err.message, 'error'); }
  });
  input.addEventListener('cancel', () => input.remove());
  input.click();
}

function itemsHtml(row, gone) {
  if (!row.items.length) return '<p class="fs-sm muted">No item recorded yet.</p>';
  const next = row.items.find((i) => i.status === 'Found')?.id;
  return `<div>${row.items.map((i) => `<div class="check-row" data-item="${esc(i.id)}">
    <div class="check-main"><strong>${esc(i.type)} × ${esc(i.quantity)}</strong> ${chip(i.status, TONE[i.status])} ${i.dangerous ? chip('Dangerous', 'red') : ''}
      ${i.description ? `<div class="fs-sm">${esc(i.description)}</div>` : ''}<div class="fs-sm">${whereHtml(i)}</div>${photosHtml(i)}
      <div class="fs-xs muted"><span class="mono">${esc(i.id)}</span> · tag <span class="mono">${esc(i.airline_tag_no || '—')}</span> · found by ${esc(personName(i.found_by))}, ${esc(fmtTime(i.found_at))}</div></div>
    <span class="row gap-2" style="align-items:center">
      ${canPhoto(i) ? `<button type="button" class="btn btn-secondary" data-add-photo="${esc(i.id)}" aria-label="Add a photo to ${esc(i.id)}"><i data-lucide="camera"></i>Add photo</button>` : ''}
      ${i.status === 'Found' && !gone ? `<button type="button" class="btn ${i.id === next ? 'btn-primary' : 'btn-secondary'}" data-remove="${esc(i.id)}">Removed</button>` : ''}
      ${i.status !== 'Recorded by mistake' && !gone ? overflowHtml({ label: `More for ${i.id}`, items: [{ label: 'Recorded by mistake', data: { mistake: i.id } }] }) : ''}</span></div>`).join('')}</div>`;
}

/** A refused bag: who refused it, why, where it is, and who takes it. */
function refusedHtml(row) {
  const c = row.check;
  const store = row.live.filter(sc.isInStore).length;
  return `<section class="card stack gap-3" id="refused" style="margin-block-end:var(--s4)">
    <h2 class="section-title" style="margin:0">Refused: this bag may not travel</h2>
    <p class="fs-sm">${esc(c?.note || '')}</p>
    <p class="fs-sm muted">Refused by ${esc(personName(c?.closed_by))}, ${esc(fmtDateTime(c?.closed_at))}. Kept at <strong>${esc(c?.place || '—')}</strong>.</p>
    ${row.refused ? `<div class="action-bar"><button type="button" class="btn btn-primary" id="return-bag" ${row.noReturn ? 'disabled' : ''}>Return to traveler</button>
        <span class="action-alt"><button type="button" class="btn btn-secondary" id="to-authorities">Handed to the authorities</button></span></div>
      ${row.noReturn || store ? `<p class="form-hint">${esc(row.noReturn || `${store} item record(s) from this bag are kept in store. Give them back under Prohibited items.`)}</p>` : ''}`
    : `<p class="fs-sm" id="handed">Taken by ${esc(c?.handed_to || '—')}, ${esc(fmtDateTime(c?.handed_at))}.</p>`}</section>`;
}

function draw() {
  if (!el) return;
  let row = null;
  try { row = sc.bagCheck(S(), user(), bagId); } catch (err) {
    el.innerHTML = `<div class="state-block error-state"><p>${esc(err.message)}</p></div>`;
    return;
  }
  const back = '<a class="fs-sm" href="#/screening">← Screening</a>';
  if (!row) { el.innerHTML = `${back}<div class="state-block"><p>This bag is not in your warehouse.</p></div>`; return; }
  const { bag, check } = row;
  const tag = bag.airline_tag_no || bag.id;
  const cancelled = row.flight?.status === 'Cancelled';
  const none = !row.live.length;
  const toRemove = row.live.length - row.removed;
  const gone = LEFT_BEHIND_STATUSES.includes(bag.status);
  el.innerHTML = `${back}
    <div class="page-header"><div><h1 class="page-title">Bag <span class="mono">${esc(tag)}</span></h1>
      <p class="page-subtitle">${esc(row.traveler?.name || '—')} · ${esc(flightLabel(row.flight) || 'Unknown flight')} · ${esc(fmtWeight(bag.weight_kg))}${row.leaveBy && !gone ? ` · ${row.setAside ? leftHtml(row) : `last truck leaves ${esc(fmtTime(row.leaveBy))}`}` : ''}</p></div>
      ${gone ? chip(bag.status, row.refused ? 'red' : 'grey') : chip(row.setAside ? 'Set aside' : bag.status, row.setAside ? 'amber' : 'green')}</div>
    ${gone ? refusedHtml(row) : ''}
    ${row.live.some((i) => i.dangerous && i.status === 'Found') && !gone ? `<div class="card" role="alert" style="margin-block-end:var(--s4);border-color:var(--danger)"><p class="fs-sm"><strong>Dangerous item. Do not handle it yourself.</strong>
      Call the authorities, then mark it <strong>Removed → Handed to the authorities</strong> with their name and reference. Ops gets an alert, but nothing waits for Ops: once the item is removed, clear the bag yourself.</p></div>` : ''}
    <section class="card stack gap-3">
      <div class="row gap-2 wrap" style="align-items:center"><h2 class="section-title" style="margin:0">Items found</h2>
        ${row.live.length && !gone ? `<span class="fs-sm muted" id="progress">${row.removed} of ${row.live.length} removed</span>` : ''}</div>
      ${row.setAside && !gone ? `<p class="fs-sm muted" id="bag-scan-line">${row.scan ? scanLineHtml(row.scan) : 'Bag not scanned yet. Add item asks for its tag first.'}</p>` : ''}
      ${itemsHtml(row, gone)}
      ${cancelled ? '<p class="fs-sm">This flight is cancelled. Move the bag to <a href="#/holding">Holding</a>; it stays blocked until it is cleared.</p>' : ''}
      ${row.setAside && !cancelled && !gone ? `<div class="action-bar">
        ${none ? '<button type="button" class="btn btn-primary" id="add-item">Add item</button>'
    : `<button type="button" class="btn ${toRemove ? 'btn-secondary' : 'btn-primary'}" id="clear-bag" ${row.blocked ? 'disabled' : ''}>Clear bag</button>`}
        <span class="action-alt">${none ? `<button type="button" class="btn btn-secondary" id="clear-bag" ${row.blocked ? 'disabled' : ''}>Nothing found</button>` : '<button type="button" class="btn btn-secondary" id="add-item">Add item</button>'}</span>
        ${overflowHtml({ label: 'More for this bag', items: [{ label: 'Refuse bag', iconName: 'ban', danger: true, data: { refuse: bag.id } }] })}</div>
        <p class="form-hint">${esc(row.blocked || (none ? 'Record each item you find, or say that nothing was found.' : 'Close the bag, screen it again, then clear it.'))}</p>` : ''}
      ${!row.setAside && check ? `<p class="fs-sm" id="cleared">Cleared by ${esc(personName(check.closed_by))}, ${esc(fmtDateTime(check.closed_at))}. ${check.result === 'nothing_found' ? 'Nothing found.' : 'All items removed.'}${check.note ? ` ${esc(check.note)}` : ''}</p>
        <div class="action-bar"><a class="btn btn-primary" href="#/screening">Back to Screening</a></div>` : ''}
    </section>`;
  window.lucide?.createIcons?.();
  mountOverflows(el);
  el.querySelector('#add-item')?.addEventListener('click', () => (row.scan ? askItem() : openBagScan({ bagId: bag.id, onBag: () => { draw(); askItem(); } })));
  el.querySelector('[data-refuse]')?.addEventListener('click', () => askRefuse(row));
  el.querySelector('#return-bag')?.addEventListener('click', () => askReturn(row));
  el.querySelector('#to-authorities')?.addEventListener('click', askAuthorities);
  el.querySelector('#clear-bag')?.addEventListener('click', () => askClear(row));
  el.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', () => askRemoved(row.items.find((i) => i.id === /** @type {HTMLElement} */ (b).dataset.remove))));
  el.querySelectorAll('[data-add-photo]').forEach((b) => b.addEventListener('click', () => takePhoto(/** @type {HTMLElement} */ (b).dataset.addPhoto)));
  wirePhotos(el);
  el.querySelectorAll('[data-mistake]').forEach((b) => b.addEventListener('click', () => askMistake(/** @type {HTMLElement} */ (b).dataset.mistake)));
}

/** A form in a dialog; the records page (items.js) uses it too. The dialog stays open, with what was typed, when the service refuses. */
export function ask({ title, body, submit, save, onMount, after = draw }) {
  const close = openModal({
    title,
    bodyHtml: `<form class="stack gap-3" novalidate>${body}<div class="modal-actions"><button type="button" class="btn btn-secondary" data-act="close">Cancel</button>
      <button type="submit" class="btn btn-primary">${esc(submit)}</button></div></form>`,
    onMount: (overlay) => {
      const form = /** @type {HTMLFormElement} */ (overlay.querySelector('form'));
      onMount?.(form);
      form.addEventListener('submit', (e) => { e.preventDefault(); if (save(Object.fromEntries(new FormData(form)))) { close(); after(); } });
      /** @type {HTMLElement|null} */ (form.querySelector('select, input'))?.focus();
    },
  });
}

export const field = (id, label, attrs = '', required = true) => `<div class="field"><label for="${id}">${esc(label)}${required ? ' <span class="req">*</span>' : ''}</label><input id="${id}" name="${id}" type="text" autocomplete="off" ${attrs} /></div>`;

/** The item fields of "Add item" and "Record prohibited item": type, description, quantity, photo. */
export function itemFieldsHtml() {
  const option = (t) => `<option value="${esc(t.name)}">${esc(t.name)}</option>`;
  const types = itemTypes(S()).filter((t) => !t.hidden);
  return `<div class="field"><label for="type">Type of item <span class="req">*</span></label><select id="type" name="type"><option value="">Choose…</option>
        ${types.filter((t) => !t.dangerous).map(option).join('')}
        <optgroup label="Dangerous: only for the authorities">${types.filter((t) => t.dangerous).map(option).join('')}</optgroup></select></div>
      ${field('description', 'Description', 'placeholder="e.g. Black, 20,000 mAh"', false)}
      <div class="field"><label for="quantity">Quantity <span class="req">*</span></label><input id="quantity" name="quantity" type="number" min="1" inputmode="numeric" /></div>
      <div class="field"><label for="photoFile">Photo of the item (recommended)</label><input id="photoFile" type="file" accept="image/*" capture="environment" />
        <p class="form-hint" id="photo-state" aria-live="polite">Do not touch a dangerous item: photograph it where it lies.</p></div>`;
}

/**
 * Shrink the chosen photo as soon as it is picked; the submit waits while it is prepared.
 * @param {HTMLFormElement} form @param {(photo: string) => void} set
 */
export function wireItemPhoto(form, set) {
  const box = /** @type {HTMLInputElement} */ (form.querySelector('#photoFile'));
  const hint = /** @type {HTMLElement} */ (form.querySelector('#photo-state'));
  const submit = /** @type {HTMLButtonElement} */ (form.querySelector('button[type="submit"]'));
  box.addEventListener('change', async () => {
    set('');
    const file = box.files?.[0];
    if (!file) return;
    submit.disabled = true;
    hint.textContent = 'Preparing the photo…';
    try { set(await readPhoto(file, sc.MAX_PHOTO_CHARS)); hint.textContent = 'Photo ready. It is saved with the item.'; } catch (err) { box.value = ''; hint.textContent = err.message; }
    submit.disabled = false;
  });
}

function askItem() {
  let photo = '';
  ask({
    title: 'Add item',
    submit: 'Save item',
    body: itemFieldsHtml(),
    onMount: (form) => wireItemPhoto(form, (p) => { photo = p; }),
    save: (v) => run((s, c) => sc.addItem(s, bagId, { ...v, photo: photo || undefined }, c), (i) => `${i.type} recorded. Ops has been told.`),
  });
}

function askRemoved(item) {
  const choices = item.dangerous ? [AUTHORITIES] : ITEM_OUTCOMES;
  const proof = {
    [STORE]: field('place', 'Box or shelf number', 'placeholder="e.g. A-14"'),
    [TRAVELER]: `${field('givenTo', 'Name of the person who took it')}<label class="checkbox-row"><input type="checkbox" name="idChecked" /> <span>I have checked their ID</span></label>`,
    [DESTROYED]: field('note', 'Short note'),
    [AUTHORITIES]: field('officer', "Officer's name") + field('reference', 'Reference number'),
  };
  ask({
    title: `${item.type} × ${item.quantity}: where did it go?`,
    submit: 'Item removed',
    body: `<div class="field"><label for="outcome">Where it went <span class="req">*</span></label><select id="outcome" name="outcome">
      ${choices.length > 1 ? '<option value="">Choose…</option>' : ''}${choices.map((o) => `<option>${esc(o)}</option>`).join('')}</select></div><div class="stack gap-3" id="proof"></div>
      ${field('witness', 'Witness: a second member of staff who saw it', 'placeholder="Their name"')}`,
    onMount: (form) => {
      const select = /** @type {HTMLSelectElement} */ (form.querySelector('#outcome'));
      const show = () => { form.querySelector('#proof').innerHTML = proof[select.value] || ''; };
      select.addEventListener('change', show);
      show();
    },
    save: (v) => run((s, c) => sc.removeItem(s, item.id, v, c), 'Item removed and recorded.'),
  });
}

function askMistake(itemId) {
  ask({
    title: 'Recorded by mistake',
    submit: 'Mark as a mistake',
    body: `<p class="fs-sm">The record stays in the list, marked, with your reason.</p>${field('reason', 'Why is it wrong?')}`,
    save: (v) => run((s, c) => sc.markMistake(s, itemId, v.reason, c), 'Marked as a mistake.'),
  });
}

function askRefuse(row) {
  const inside = row.live.length - row.removed;
  const danger = row.live.some((i) => i.dangerous);
  ask({
    title: 'Refuse this bag',
    submit: 'Refuse bag',
    body: `<p class="fs-sm">Bag <strong class="mono">${esc(row.bag.airline_tag_no || row.bag.id)}</strong> will not fly. This cannot be undone. ${danger ? 'Ops and Backend get an alert; the traveler is not told about a dangerous item.' : 'Ops, Backend and the traveler are told.'} Nobody has to approve it.</p>
      ${inside ? `<p class="fs-sm">${inside} item record(s) stay in the bag.</p>` : ''}
      ${field('reason', 'Why may it not travel?')}${field('place', 'Where the bag is kept', 'placeholder="e.g. Rack R-04"')}`,
    save: (v) => run((s, c) => sc.refuseBag(s, bagId, v, c), (b) => `${b.airline_tag_no || b.id} is refused and will not travel.`),
  });
}

function askReturn(row) {
  const inside = row.items.filter((i) => i.status === 'Found');
  ask({
    title: 'Return the bag to the traveler',
    submit: 'Hand the bag over',
    body: `<p class="fs-sm">The owner is <strong>${esc(row.traveler?.name || '—')}</strong>.${inside.length ? ` Still inside, and given back with the bag: ${esc(inside.map((i) => `${i.type} × ${i.quantity}`).join(', '))}.` : ''}</p>
      <label class="checkbox-row"><input type="checkbox" name="idChecked" /> <span>I have checked their ID</span></label>
      ${field('signature', 'Signature (type the name of the person who takes it)')}`,
    save: (v) => run((s, c) => sc.returnRefused(s, bagId, v, c), 'Bag returned to the traveler.'),
  });
}

function askAuthorities() {
  ask({
    title: 'Hand the bag to the authorities',
    submit: 'Bag handed over',
    body: `<p class="fs-sm">Everything still in the bag goes with it.</p>${field('officer', "Officer's name")}${field('reference', 'Reference number')}`,
    save: (v) => run((s, c) => sc.handToAuthorities(s, bagId, v, c), 'Bag handed to the authorities.'),
  });
}

function askClear(row) {
  const none = !row.live.length;
  ask({
    title: none ? 'Nothing found in this bag' : 'Clear bag',
    submit: none ? 'Clear bag, nothing found' : 'Clear bag',
    body: `<label class="checkbox-row"><input type="checkbox" name="tagAttached" /> <span>The bag is closed and tag <strong class="mono">${esc(row.bag.airline_tag_no || row.bag.id)}</strong> is still on it</span></label>
      <label class="checkbox-row"><input type="checkbox" name="rescreened" /> <span>The bag passed screening again</span></label>
      ${field('note', 'Note', '', none)}${field('witness', 'Witness (optional)', '', false)}
      <div class="field"><label for="weightAfter">New weight in kg (optional)</label><input id="weightAfter" name="weightAfter" type="number" min="0" step="0.1" inputmode="decimal" /></div>`,
    save: (v) => {
      const bag = run((s, c) => sc.clearBag(s, bagId, v, c), (b) => `${b.airline_tag_no || b.id} is cleared and can be loaded.`);
      if (bag) setTimeout(() => navigate('#/screening'), 0);
      return bag;
    },
  });
}
