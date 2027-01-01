/**
 * The airport truck has reached the airport: the Coordinator scans its QR label (the truck's id or plate) and that one
 * scan marks the trip Arrived (owner's request; the Transport Manager no longer marks it). Then the seal, then the count.
 */
import { S, esc, runScan } from './data.js';
import { scanTruckAtAirport } from '../../../shared/services/airportService.js';
import { createScanner } from '../../../shared/ui/scanner.js';
import { icon, openModal, toast } from '../ui.js';
import { navigate } from '../router.js';

/** The button, for a truck on the road. */
export const arrivalButtonHtml = (trip) => (trip.status === 'En Route'
  ? `<button type="button" class="btn btn-primary" data-airport-arrival="${esc(trip.id)}">${icon('scan-line', 16)} Truck arrived: scan ${esc(trip.truck_id)}</button>` : '');

/** @param {ParentNode} root */
export function wireArrival(root) {
  root.querySelectorAll('[data-airport-arrival]').forEach((b) => b.addEventListener('click', () => openScan(/** @type {HTMLElement} */ (b).dataset.airportArrival)));
}

function openScan(tripId) {
  const truckId = S().trips.find((t) => t.id === tripId)?.truck_id || 'the truck';
  let scanner = null;
  const stop = () => { scanner?.destroy(); scanner = null; };
  const close = openModal({
    title: `${truckId} at the airport`,
    bodyHtml: `<p class="fs-sm muted">Scan the QR label on ${esc(truckId)} when it is here. The plate number can be typed if the label cannot be read.</p>
      <div id="truck-scan"></div>`,
    onMount: (overlay) => {
      scanner = createScanner(overlay.querySelector('#truck-scan'), {
        hint: 'Scan the truck QR code',
        onScan: (scan) => {
          const r = runScan((s, c) => scanTruckAtAirport(s, tripId, scan, c));
          if (r.ok) setTimeout(() => { stop(); close(); toast(r.message, 'success'); navigate('#/dep/seal'); }, 500);
          return { ok: r.ok, message: r.message };
        },
      });
    },
    onDismiss: stop,
  });
}
