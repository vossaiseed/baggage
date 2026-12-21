/**
 * Prohibited items — the list the Warehouse Manager picks from at screening (shared/services/itemTypeService.js).
 * A type can be added, marked dangerous and hidden, never renamed or deleted: old records keep their own words.
 */
import { run, read, chip } from '../data.js';
import * as types from '../../../shared/services/itemTypeService.js';
import { overflowHtml, mountOverflows } from '../../../shared/ui/overflow.js';
import { esc, openDrawer, closeDrawer } from '../ui.js';

let el = null;

export function render(params, app) { el = app; draw(); return { destroy, refresh: draw }; }
export function destroy() { el = null; }

function row(t) {
  const menu = t.locked ? '' : overflowHtml({
    label: `More for ${t.name}`,
    items: [
      { label: t.dangerous ? 'Mark as not dangerous' : 'Mark as dangerous', iconName: 'shield-alert', data: { danger: t.name } },
      { label: t.hidden ? 'Show in the list' : 'Hide from the list', iconName: t.hidden ? 'eye' : 'eye-off', data: { hide: t.name } },
    ],
  });
  return `<div class="type-row" data-type="${esc(t.name)}">
    <div class="type-main"><strong>${esc(t.name)}</strong> ${t.dangerous ? chip('Dangerous', 'red') : ''} ${t.hidden ? chip('Hidden', 'grey') : ''}
      <div class="fs-xs muted">${t.records} record(s)${t.locked ? ' · always in the list' : t.added ? ' · added by an Admin' : ''}</div></div>${menu}</div>`;
}

function draw() {
  if (!el) return;
  const rows = read((s, u) => types.listItemTypes(s, u), []) || [];
  el.innerHTML = `
    <div class="page-header">
      <div><h1 class="page-title">Prohibited items</h1>
        <p class="page-subtitle">The types the Warehouse Manager can choose at screening</p></div>
      <button type="button" class="btn btn-primary" id="new">Add type</button>
    </div>
    <section class="card">${rows.map(row).join('')}</section>
    <p class="fs-sm muted mt">Dangerous: Ops is told at once and only the authorities may take the item. A change applies to what is recorded from now on;
      saved records stay as they are. Check this list against each airline's and the airport's rules.</p>`;
  window.lucide?.createIcons?.();
  mountOverflows(el);
  const find = (name) => rows.find((t) => t.name === name);
  el.querySelector('#new').addEventListener('click', openCreate);
  el.querySelectorAll('[data-danger]').forEach((b) => b.addEventListener('click', () => {
    const t = find(b.getAttribute('data-danger'));
    if (t.dangerous) { confirmSafe(t); return; }
    run((s, c) => types.updateItemType(s, t.name, { dangerous: true }, c), `${t.name} is now dangerous.`, draw);
  }));
  el.querySelectorAll('[data-hide]').forEach((b) => b.addEventListener('click', () => {
    const t = find(b.getAttribute('data-hide'));
    run((s, c) => types.updateItemType(s, t.name, { hidden: !t.hidden }, c), t.hidden ? `${t.name} is in the list again.` : `${t.name} is hidden.`, draw);
  }));
}

/** Taking the danger mark off lets the item go to the store or back to its owner, so it is asked twice. */
function confirmSafe(t) {
  const d = openDrawer({
    title: `${t.name}: not dangerous?`,
    bodyHtml: '<p class="fs-sm">Ops will no longer be told when this item is found, and it can be stored, destroyed or given back to the traveler.</p>',
    footerHtml: '<button type="button" class="btn btn-primary" id="t-go">Mark as not dangerous</button>',
  });
  d.el.querySelector('#t-go').addEventListener('click', () => run((s, c) => types.updateItemType(s, t.name, { dangerous: false }, c), `${t.name} is no longer dangerous.`, () => { closeDrawer(); draw(); }));
}

function openCreate() {
  const d = openDrawer({
    title: 'Add a type of item',
    bodyHtml: `<div class="field"><label for="t-name">Name <span class="req">*</span></label><input id="t-name" type="text" autocomplete="off" maxlength="60" placeholder="e.g. Hoverboard" />
        <div class="fs-xs muted">The name cannot be changed later.</div></div>
      <label class="checkbox-row"><input type="checkbox" id="t-danger" /> <span>Dangerous: tell Ops at once, only the authorities may take it</span></label>`,
    footerHtml: '<button type="button" class="btn btn-primary" id="t-go">Add type</button>',
  });
  const box = (id) => /** @type {HTMLInputElement} */ (d.el.querySelector(id));
  box('#t-name').focus();
  d.el.querySelector('#t-go').addEventListener('click', () => run(
    (s, c) => types.addItemType(s, { name: box('#t-name').value, dangerous: box('#t-danger').checked }, c), (t) => `${t.name} added.`, () => { closeDrawer(); draw(); }));
}
