/**
 * "Record prohibited item", opened from Monitor or Screening: first the bag is scanned (scanBag.js), then one form takes
 * the item's type, quantity, description and photo. `securityCheckService.recordItem` checks the item, sets the bag
 * aside and records it in one step; the bag's own page (securityCheck.js) then takes over: removed, witness, clear.
 */
import { S, user, run, esc } from '../data.js';
import * as sc from '../../../shared/services/securityCheckService.js';
import { navigate } from '../router.js';
import { ask, itemFieldsHtml, wireItemPhoto } from './securityCheck.js';
import { openBagScan, scanLineHtml } from './scanBag.js';
import { flightLabel } from '../../../shared/flight.js';

/** The button that opens it, for a page header. */
export const recordItemButtonHtml = () => '<button type="button" class="btn btn-secondary" id="record-item"><i data-lucide="shield-alert"></i>Record prohibited item</button>';

/** @param {ParentNode} root */
export function wireRecordItem(root) {
  root.querySelector('#record-item')?.addEventListener('click', openRecordItem);
}

export function openRecordItem() {
  openBagScan({ onBag: askFirstItem });
}

function askFirstItem(id) {
  const row = sc.bagCheck(S(), user(), id);
  if (!row) return;
  let photo = '';
  ask({
    title: 'Record prohibited item',
    submit: 'Save item',
    body: `<div class="card" id="scanned-bag"><strong class="mono">${esc(row.bag.airline_tag_no || id)}</strong>
        <div class="fs-sm">${esc(row.traveler?.name || '—')} · ${esc(flightLabel(row.flight) || '—')}</div>
        ${row.scan ? `<div class="fs-xs muted">${scanLineHtml(row.scan)}</div>` : ''}</div>
      ${itemFieldsHtml()}`,
    onMount: (form) => wireItemPhoto(form, (p) => { photo = p; }),
    save: (v) => {
      const item = run((s, c) => sc.recordItem(s, id, { ...v, photo: photo || undefined }, c),
        (i) => `${i.type} recorded; bag ${i.airline_tag_no || i.bag_id} is set aside. Ops has been told.`);
      if (item) setTimeout(() => navigate(`#/screening/${id}`), 0);
      return item;
    },
    after: () => {},
  });
}
