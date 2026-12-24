/**
 * "Record prohibited item" — one form, opened from Monitor or Screening while screening: find the bag by typing its tag
 * (or its last 4 digits; never a scan, a tag is scanned once, by Check-in), then the item's type, quantity, description
 * and photo. `securityCheckService.recordItem` checks the item, sets the bag aside and records it in one step; the bag's
 * own page (securityCheck.js) then takes over: removed, witness, clear.
 */
import { S, user, run, chip, esc } from '../data.js';
import * as sc from '../../../shared/services/securityCheckService.js';
import { toast } from '../ui.js';
import { navigate } from '../router.js';
import { ask, itemFieldsHtml, wireItemPhoto } from './securityCheck.js';

/** How many matching bags are listed before asking for more digits. */
const SHOW = 6;

/** The button that opens it, for a page header. */
export const recordItemButtonHtml = () => '<button type="button" class="btn btn-secondary" id="record-item"><i data-lucide="shield-alert"></i>Record prohibited item</button>';

/** @param {ParentNode} root */
export function wireRecordItem(root) {
  root.querySelector('#record-item')?.addEventListener('click', openRecordItem);
}

export function openRecordItem() {
  let bags;
  try { bags = sc.checkableBags(S(), user()); } catch (err) { toast(err.message, 'error'); return; }
  if (!bags.length) { toast('No bag in this warehouse can be checked now: bags are checked after they are received and before they are loaded.', 'info'); return; }
  let photo = '';
  let picked = '';
  ask({
    title: 'Record prohibited item',
    submit: 'Save item',
    body: `<div class="field"><label for="find-bag">Bag: tag number or its last 4 digits <span class="req">*</span></label>
        <input id="find-bag" type="text" inputmode="numeric" autocomplete="off" placeholder="e.g. 0022" />
        <p class="form-hint" id="bag-hint" aria-live="polite">Type the number on the bag's airline tag.</p></div>
      <div class="stack gap-2" id="bag-pick" role="radiogroup" aria-label="Bag"></div>
      ${itemFieldsHtml()}`,
    onMount: (form) => {
      const box = /** @type {HTMLInputElement} */ (form.querySelector('#find-bag'));
      const list = /** @type {HTMLElement} */ (form.querySelector('#bag-pick'));
      const hint = /** @type {HTMLElement} */ (form.querySelector('#bag-hint'));
      const show = () => {
        const q = box.value.replace(/\s+/g, '').toLowerCase();
        const hits = q ? bags.filter((r) => String(r.bag.airline_tag_no || r.bag.id).toLowerCase().includes(q) || String(r.traveler?.name || '').toLowerCase().includes(q)) : [];
        if (hits.length === 1) picked = hits[0].bag.id;
        if (!hits.some((r) => r.bag.id === picked)) picked = '';
        list.innerHTML = hits.slice(0, SHOW).map((r) => `<label class="checkbox-row" data-pick="${esc(r.bag.id)}">
            <input type="radio" name="bagId" value="${esc(r.bag.id)}" ${r.bag.id === picked ? 'checked' : ''} />
            <span><strong class="mono">${esc(r.bag.airline_tag_no || r.bag.id)}</strong> · ${esc(r.traveler?.name || '—')} · ${esc(r.flight?.code || '—')}
              ${r.setAside ? chip('Set aside', 'amber') : ''}</span></label>`).join('');
        hint.textContent = !q ? "Type the number on the bag's airline tag."
          : !hits.length ? 'No bag here has this number. Bags are checked after they are received and before they are loaded.'
            : hits.length > SHOW ? `${hits.length} bags match. Type more digits.`
              : `${hits.length} bag(s) match. Compare the full number and the name with the bag.`;
      };
      box.addEventListener('input', show);
      list.addEventListener('change', (e) => { picked = /** @type {HTMLInputElement} */ (e.target).value; });
      wireItemPhoto(form, (p) => { photo = p; });
      show();
    },
    save: (v) => {
      if (!picked) { toast('Pick the bag first: type its tag number.', 'error'); return false; }
      const id = picked;
      const item = run((s, c) => sc.recordItem(s, id, { ...v, photo: photo || undefined }, c),
        (i) => `${i.type} recorded; bag ${i.airline_tag_no || i.bag_id} is set aside.${i.dangerous ? ' Ops has been told.' : ''}`);
      if (item) setTimeout(() => navigate(`#/screening/${id}`), 0);
      return item;
    },
    after: () => {},
  });
}
