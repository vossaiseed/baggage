/**
 * The collection truck has reached the building: the Check-in Staff there scan its QR label (the truck's id or plate)
 * and that scan confirms its arrival — the collector at the door is responsible for it, not the Transport Manager.
 * `transportService.confirmTruckArrival` checks it is the truck sent here, records the scan and tells Transport.
 * Bags are not scanned here: Transport still counts and loads them.
 */
import { S, me, save } from '../v7.js';
import { confirmTruckArrival, trucksToConfirm } from '../../../shared/services/transportService.js';
import { createScanner } from '../../../shared/ui/scanner.js';
import { esc, icon, fmtTime, toast, openModal } from '../ui.js';

/** The button (truck sent, not confirmed yet) or a small "confirmed" line, for a residence. '' when no truck is sent. */
export function truckConfirmHtml(residenceId) {
  let trucks;
  try { trucks = trucksToConfirm(S(), me(), residenceId); } catch { return ''; }
  const open = trucks.filter((t) => !t.confirmed);
  const done = trucks.filter((t) => t.confirmed);
  return `${open.length ? `<button type="button" class="btn btn-secondary truck-confirm" data-ext data-truck-confirm="${esc(residenceId)}">${icon('truck', 16)} Truck arrived: scan ${esc(open.map((t) => t.truckId).join(' or '))}</button>` : ''}
    ${done.map((t) => `<span class="fs-xs truck-line ok">${icon('check-circle', 14)} ${esc(t.truckId)} confirmed here at ${esc(fmtTime(t.at))}</span>`).join('')}`;
}

/** @param {ParentNode} root @param {() => void} after redraw once a truck is confirmed */
export function wireTruckConfirm(root, after) {
  root.querySelectorAll('[data-truck-confirm]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation(); // the button sits inside a customer row that opens on a click
    openTruckScan(/** @type {HTMLElement} */ (b).dataset.truckConfirm, after);
  }));
}

function openTruckScan(residenceId, after) {
  const residence = S().residences.find((r) => r.id === residenceId);
  const trucks = trucksToConfirm(S(), me(), residenceId).filter((t) => !t.confirmed).map((t) => t.truckId);
  let scanner = null;
  const close = openModal({
    title: `Truck at ${residence?.building || 'this building'}`,
    bodyHtml: `<p class="fs-sm muted">Scan the QR label on the truck when it is here: ${esc(trucks.join(' or ') || 'the truck sent here')}. The plate number can be typed if the label cannot be read.</p>
      <div id="truck-scan"></div>`,
    onMount: (overlay) => {
      scanner = createScanner(overlay.querySelector('#truck-scan'), {
        hint: 'Scan the truck QR code',
        onScan: (scan) => {
          let r;
          try { r = confirmTruckArrival(S(), residenceId, scan, { user: me(), now: Date.now() }); save(); } catch (err) { if (err?.persist) save(); return { ok: false, message: err.message }; }
          if (r.ok) {
            setTimeout(() => { scanner?.destroy(); scanner = null; close(); toast(`${r.message} Transport has been told.`, 'success'); after(); }, 500);
          }
          return { ok: r.ok, message: r.message };
        },
      });
    },
    onDismiss: () => { scanner?.destroy(); scanner = null; },
  });
}
