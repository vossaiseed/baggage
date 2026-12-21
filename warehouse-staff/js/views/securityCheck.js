/**
 * One bag set aside at screening (`#/screening/:id`): record each prohibited item against the bag's airline tag, say
 * where each one went, screen the bag again and clear it. Only then can it go on the airport truck
 * (docs/prohibited-items-plan.md). One main button follows the work: Add item → Removed → Clear bag.
 */
import { S, user, run, chip, esc } from '../data.js';
import * as sc from '../../../shared/services/securityCheckService.js';
import { PROHIBITED_ITEM_TYPES, ITEM_OUTCOMES } from '../../../shared/constants.js';
import { overflowHtml, mountOverflows } from '../../../shared/ui/overflow.js';
import { openModal, fmtDateTime, fmtTime, fmtWeight } from '../ui.js';
import { navigate } from '../router.js';

const [STORE, TRAVELER, DESTROYED, AUTHORITIES] = ITEM_OUTCOMES;
const TONE = { Found: 'amber', Removed: 'green', 'Recorded by mistake': 'grey' };

let el = null;
let bagId = null;

export function render(params, app) { el = app; bagId = params.id; draw(); return { destroy, poll: draw, refresh: draw }; }
export function destroy() { el = null; bagId = null; }

const personName = (id) => S().users.find((u) => u.id === id)?.name || id || '—';

/** Where the item went, with its proof, in one line. */
function whereHtml(i) {
  if (i.status === 'Recorded by mistake') return esc(i.mistake_reason);
  if (i.status === 'Found') return '<span class="muted">Still in the bag</span>';
  const proof = i.place || i.given_to || i.note || [i.officer, i.reference].filter(Boolean).join(', ref. ');
  return `${esc(i.outcome)}: ${esc(proof)} <span class="muted">(${esc(personName(i.removed_by))}, ${esc(fmtTime(i.removed_at))})</span>`;
}

function itemsHtml(row) {
  if (!row.items.length) return '<p class="fs-sm muted">No item recorded yet.</p>';
  const next = row.items.find((i) => i.status === 'Found')?.id;
  return `<div>${row.items.map((i) => `<div class="check-row" data-item="${esc(i.id)}">
    <div class="check-main"><strong>${esc(i.type)} × ${esc(i.quantity)}</strong> ${chip(i.status, TONE[i.status])} ${i.dangerous ? chip('Dangerous', 'red') : ''}
      ${i.description ? `<div class="fs-sm">${esc(i.description)}</div>` : ''}<div class="fs-sm">${whereHtml(i)}</div>
      <div class="fs-xs muted"><span class="mono">${esc(i.id)}</span> · tag <span class="mono">${esc(i.airline_tag_no || '—')}</span> · found by ${esc(personName(i.found_by))}, ${esc(fmtTime(i.found_at))}</div></div>
    <span class="row gap-2" style="align-items:center">
      ${i.status === 'Found' ? `<button type="button" class="btn ${i.id === next ? 'btn-primary' : 'btn-secondary'}" data-remove="${esc(i.id)}">Removed</button>` : ''}
      ${i.status !== 'Recorded by mistake' ? overflowHtml({ label: `More for ${i.id}`, items: [{ label: 'Recorded by mistake', data: { mistake: i.id } }] }) : ''}</span></div>`).join('')}</div>`;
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
  el.innerHTML = `${back}
    <div class="page-header"><div><h1 class="page-title">Bag <span class="mono">${esc(tag)}</span></h1>
      <p class="page-subtitle">${esc(row.traveler?.name || '—')} · ${esc(row.flight?.code || 'Unknown flight')} · ${esc(fmtWeight(bag.weight_kg))}${row.leaveBy ? ` · last truck leaves ${esc(fmtTime(row.leaveBy))}` : ''}</p></div>
      ${chip(row.setAside ? 'Set aside' : bag.status, row.setAside ? 'amber' : 'green')}</div>
    ${row.waitingOps ? `<div class="card" role="alert" style="margin-block-end:var(--s4);border-color:var(--danger)"><p class="fs-sm"><strong>Stop. Do not remove a dangerous item yourself.</strong>
      Ops has been told. Wait for the authorities; the bag can be cleared only after Ops resolves it.</p></div>` : ''}
    <section class="card stack gap-3">
      <div class="row gap-2 wrap" style="align-items:center"><h2 class="section-title" style="margin:0">Items found</h2>
        ${row.live.length ? `<span class="fs-sm muted" id="progress">${row.removed} of ${row.live.length} removed</span>` : ''}</div>
      ${itemsHtml(row)}
      ${cancelled ? '<p class="fs-sm">This flight is cancelled. Move the bag to <a href="#/holding">Holding</a>; it stays blocked until it is cleared.</p>' : ''}
      ${row.setAside && !cancelled ? `<div class="action-bar">
        ${none ? '<button type="button" class="btn btn-primary" id="add-item">Add item</button>'
    : `<button type="button" class="btn ${toRemove ? 'btn-secondary' : 'btn-primary'}" id="clear-bag" ${row.blocked ? 'disabled' : ''}>Clear bag</button>`}
        <span class="action-alt">${none ? `<button type="button" class="btn btn-secondary" id="clear-bag" ${row.blocked ? 'disabled' : ''}>Nothing found</button>` : '<button type="button" class="btn btn-secondary" id="add-item">Add item</button>'}</span></div>
        <p class="form-hint">${esc(row.blocked || (none ? 'Record each item you find, or say that nothing was found.' : 'Close the bag, screen it again, then clear it.'))}</p>` : ''}
      ${!row.setAside && check ? `<p class="fs-sm" id="cleared">Cleared by ${esc(personName(check.closed_by))}, ${esc(fmtDateTime(check.closed_at))}. ${check.result === 'nothing_found' ? 'Nothing found.' : 'All items removed.'}${check.note ? ` ${esc(check.note)}` : ''}</p>
        <div class="action-bar"><a class="btn btn-primary" href="#/screening">Back to Screening</a></div>` : ''}
    </section>`;
  window.lucide?.createIcons?.();
  mountOverflows(el);
  el.querySelector('#add-item')?.addEventListener('click', askItem);
  el.querySelector('#clear-bag')?.addEventListener('click', () => askClear(row));
  el.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', () => askRemoved(row.items.find((i) => i.id === /** @type {HTMLElement} */ (b).dataset.remove))));
  el.querySelectorAll('[data-mistake]').forEach((b) => b.addEventListener('click', () => askMistake(/** @type {HTMLElement} */ (b).dataset.mistake)));
}

/** A form in a dialog. The dialog stays open, with what was typed, when the service refuses. */
function ask({ title, body, submit, save, onMount }) {
  const close = openModal({
    title,
    bodyHtml: `<form class="stack gap-3" novalidate>${body}<div class="modal-actions"><button type="button" class="btn btn-secondary" data-act="close">Cancel</button>
      <button type="submit" class="btn btn-primary">${esc(submit)}</button></div></form>`,
    onMount: (overlay) => {
      const form = /** @type {HTMLFormElement} */ (overlay.querySelector('form'));
      onMount?.(form);
      form.addEventListener('submit', (e) => { e.preventDefault(); if (save(Object.fromEntries(new FormData(form)))) { close(); draw(); } });
      /** @type {HTMLElement|null} */ (form.querySelector('select, input'))?.focus();
    },
  });
}

const field = (id, label, attrs = '', required = true) => `<div class="field"><label for="${id}">${esc(label)}${required ? ' <span class="req">*</span>' : ''}</label><input id="${id}" name="${id}" type="text" autocomplete="off" ${attrs} /></div>`;

function askItem() {
  const option = (t) => `<option value="${esc(t.name)}">${esc(t.name)}</option>`;
  ask({
    title: 'Add item',
    submit: 'Save item',
    body: `<div class="field"><label for="type">Type of item <span class="req">*</span></label><select id="type" name="type"><option value="">Choose…</option>
        ${PROHIBITED_ITEM_TYPES.filter((t) => !t.dangerous).map(option).join('')}
        <optgroup label="Dangerous: Ops is told at once">${PROHIBITED_ITEM_TYPES.filter((t) => t.dangerous).map(option).join('')}</optgroup></select></div>
      ${field('description', 'Description', 'placeholder="e.g. Black, 20,000 mAh"', false)}
      <div class="field"><label for="quantity">Quantity <span class="req">*</span></label><input id="quantity" name="quantity" type="number" min="1" inputmode="numeric" /></div>`,
    save: (v) => run((s, c) => sc.addItem(s, bagId, v, c), (i) => (i.dangerous ? `${i.type} recorded. Ops has been told.` : `${i.type} recorded.`)),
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
      ${choices.length > 1 ? '<option value="">Choose…</option>' : ''}${choices.map((o) => `<option>${esc(o)}</option>`).join('')}</select></div><div class="stack gap-3" id="proof"></div>`,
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
