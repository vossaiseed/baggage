/**
 * Which bag was the prohibited item found in? The bag's airline tag is scanned first, and only then does the item form
 * open (owner's request; the one bag-tag scan outside Check-in, see docs/prohibited-items-plan.md §12). A tag that
 * cannot be read is found by its last digits or the traveler's name, and is logged as typed (MANUAL).
 * `securityCheckService.scanBagForCheck` decides and records every scan; Ops sees them on its Prohibited items page.
 */
import { S, user, runScan, chip, esc } from '../data.js';
import * as sc from '../../../shared/services/securityCheckService.js';
import { createScanner, getDeviceId } from '../../../shared/ui/scanner.js';
import { openModal, fmtTime, toast } from '../ui.js';
import { flightLabel } from '../../../shared/flight.js';

/** How many matching bags are listed before asking for more digits. */
const SHOW = 6;
const personName = (id) => S().users.find((u) => u.id === id)?.name || id || '—';

/** "Bag scanned with the handheld, 14:12, Faisal" */
export const scanLineHtml = (scan) => `Bag ${esc(sc.scanMethodText(scan.method))}, ${esc(fmtTime(scan.at))}, ${esc(personName(scan.user_id))}`;

/**
 * @param {{ bagId?: string, onBag: (bagId: string) => void }} opts  `bagId`: the bag already open, the only one accepted
 */
export function openBagScan({ bagId = '', onBag }) {
  let bags;
  try {
    const row = bagId ? sc.bagCheck(S(), user(), bagId) : null;
    bags = bagId ? [row].filter(Boolean) : sc.checkableBags(S(), user());
  } catch (err) { toast(err.message, 'error'); return; }
  if (!bags.length) { toast('No bag in this warehouse can be checked now: bags are checked after they are received and before they are loaded.', 'info'); return; }
  let scanner = null;
  let done = false;
  const stop = () => { scanner?.destroy(); scanner = null; };
  const submit = (scan, wait) => {
    if (done) return { ok: true, message: 'Bag found.' };
    const r = runScan((s, c) => sc.scanBagForCheck(s, scan, c, { bagId }));
    if (r.ok) {
      done = true;
      setTimeout(() => { if (!scanner) return; stop(); close(); onBag(r.bag.id); }, wait);
    }
    return { ok: r.ok, message: r.message };
  };
  const close = openModal({
    title: 'Scan the bag',
    bodyHtml: `<div class="stack gap-3"><p class="fs-sm muted">${bagId ? `Scan the tag of bag <strong class="mono">${esc(bags[0].bag.airline_tag_no || bagId)}</strong> before you record an item in it.` : 'Scan the tag of the bag the item was found in. The item form opens next.'}</p>
      <div id="bag-scan"></div>
      <details id="by-hand"><summary class="fs-sm">The tag cannot be scanned</summary>
        <div class="stack gap-3" style="margin-block-start:var(--s3)">
          ${bagId ? '' : `<div class="field"><label for="find-bag">Tag number, its last 4 digits, or the traveler's name</label>
            <input id="find-bag" type="text" autocomplete="off" placeholder="e.g. 0022" /></div>`}
          <p class="form-hint" id="bag-hint" aria-live="polite"></p>
          <div id="bag-pick"></div></div></details>
      <div class="modal-actions"><button type="button" class="btn btn-secondary" data-act="close">Cancel</button></div></div>`,
    onMount: (overlay) => {
      scanner = createScanner(overlay.querySelector('#bag-scan'), { hint: 'Scan the airline tag on the bag', manualEntry: false, onScan: (scan) => submit(scan, 500) });
      /** @type {HTMLElement} */ (overlay.querySelector('[data-rs-input]')).focus();
      const box = /** @type {HTMLInputElement|null} */ (overlay.querySelector('#find-bag'));
      const hint = /** @type {HTMLElement} */ (overlay.querySelector('#bag-hint'));
      const list = /** @type {HTMLElement} */ (overlay.querySelector('#bag-pick'));
      const show = () => {
        const q = (box?.value || '').trim().toLowerCase();
        const digits = q.replace(/\s+/g, '');
        const hits = bagId ? bags : q ? bags.filter((r) => String(r.bag.airline_tag_no || r.bag.id).toLowerCase().includes(digits) || String(r.traveler?.name || '').toLowerCase().includes(q)) : [];
        list.innerHTML = hits.slice(0, SHOW).map((r) => `<div class="check-row" data-pick="${esc(r.bag.id)}">
            <div class="check-main"><strong class="mono">${esc(r.bag.airline_tag_no || r.bag.id)}</strong> ${r.setAside ? chip('Set aside', 'amber') : ''}
              <div class="fs-sm">${esc(r.traveler?.name || '—')} · ${esc(flightLabel(r.flight) || '—')}</div></div>
            <button type="button" class="btn btn-secondary" data-use="${esc(r.bag.id)}" aria-label="Use bag ${esc(r.bag.airline_tag_no || r.bag.id)}">Use this bag</button></div>`).join('');
        hint.textContent = !hits.length ? (q ? 'No bag here has this number or name. Bags are checked after they are received and before they are loaded.' : 'Type the number printed on the tag.')
          : hits.length > SHOW ? `${hits.length} bags match. Type more digits.`
            : 'Compare the full number and the name with the bag. It is logged as typed, not scanned.';
      };
      box?.addEventListener('input', show);
      list.addEventListener('click', (e) => {
        const id = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest('[data-use]'))?.dataset.use;
        const row = bags.find((r) => r.bag.id === id);
        if (!row) return;
        const r = submit({ value: row.bag.airline_tag_no || row.bag.id, method: 'MANUAL', device_id: getDeviceId() }, 0);
        if (!r.ok) toast(r.message, 'error');
      });
      show();
    },
    onDismiss: stop,
  });
}
