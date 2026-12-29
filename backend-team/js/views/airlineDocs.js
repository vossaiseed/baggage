/**
 * From the airline: the pre-printed boarding passes and bag tags, flight by flight. Check In prints neither — the
 * airline does, and they must reach Backend 48 h before the cut-off. Backend types what arrived (never pre-filled);
 * Ops and System Admin are told at once (shared/services/airlineDocsService.js).
 */
import { S, run, chip, user } from '../data.js';
import { docsBoard, leadHours, receiveAirlineDocs } from '../../../shared/services/airlineDocsService.js';
import { esc, fmtDateTime, openModal } from '../ui.js';
import { sectionHeaderHtml } from '../tagsSection.js';

let el = null;
export function render(params, app) { el = app; draw(); return { destroy, refresh: draw, poll: draw }; }
export function destroy() { el = null; }

/** "in 5 h 20 min" / "3 h ago". @param {number} min */
const inOrAgo = (min) => {
  const a = Math.abs(min); const h = Math.floor(a / 60); const m = a % 60;
  const t = h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`;
  return min >= 0 ? `in ${t}` : `${t} ago`;
};

/** The one status chip of a row. */
export function docsChip(r) {
  if (r.status === 'received') return chip('Received on time', 'green');
  if (r.status === 'received_late') return chip('Received late', 'amber');
  if (r.status === 'short') return chip('Some still missing', 'amber');
  if (r.status === 'overdue') return chip('Overdue', 'red');
  return chip(r.minutesLeft == null ? 'No cut-off yet' : `Due ${inOrAgo(r.minutesLeft)}`, 'grey');
}

function draw() {
  if (!el) return;
  let rows = [];
  try { rows = docsBoard(S(), user(), Date.now()); } catch (err) { el.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
  el.innerHTML = `
    ${sectionHeaderHtml('airline', `The airline prints the boarding passes and bag tags. They must reach Backend ${leadHours()} h before the cut-off; Ops and System Admin are told when they arrive, or warned when they have not.`)}
    ${rows.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Flight</th><th>Cut-off</th><th>Due from the airline</th><th class="num">Boarding passes</th><th class="num">Bag tags</th><th>Status</th><th>Actions</th></tr></thead><tbody>
      ${rows.map((r) => `<tr data-flight="${esc(r.flight.id)}"><td><strong>${esc(r.label)}</strong>${r.flight.cut_off_provisional ? `<div class="fs-xs muted">Cut-off not confirmed yet</div>` : ''}</td>
        <td>${r.flight.cut_off_at ? esc(fmtDateTime(r.flight.cut_off_at)) : '—'}</td>
        <td>${r.dueAt ? esc(fmtDateTime(r.dueAt)) : '—'}</td>
        <td class="num">${r.received ? `${r.received.boarding_passes} of ` : ''}${r.expected.boardingPasses}</td>
        <td class="num">${r.received ? `${r.received.tags} of ` : ''}${r.expected.tags}</td>
        <td>${docsChip(r)}${r.received ? `<div class="fs-xs muted">${esc(fmtDateTime(r.received.received_at))}</div>` : ''}</td>
        <td><button type="button" class="btn ${r.received ? 'btn-secondary' : 'btn-primary'}" data-receive="${esc(r.flight.id)}">${r.received ? 'Update counts' : 'Record received'}</button></td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted">No flights with travelers yet. Import the Nusuk and airline files on Data collection.</p>'}`;
  el.querySelectorAll('[data-receive]').forEach((b) => b.addEventListener('click', () => openReceive(b.dataset.receive)));
}

/** Type what came from the airline. The boxes start empty: the count is typed, never pre-filled. */
function openReceive(flightId) {
  const r = docsBoard(S(), user(), Date.now()).find((x) => x.flight.id === flightId);
  if (!r) return;
  const close = openModal({
    title: `From the airline: ${r.label}`,
    bodyHtml: `<p class="fs-sm muted">Count the pre-printed documents the airline handed over. This flight needs ${r.expected.boardingPasses} boarding pass(es) and ${r.expected.tags} bag tag(s).</p>
      <form id="docs-form" class="form-grid">
        <div class="field"><label for="bp-n">Boarding passes received</label><input id="bp-n" type="number" min="0" inputmode="numeric" required /></div>
        <div class="field"><label for="tag-n">Bag tags received</label><input id="tag-n" type="number" min="0" inputmode="numeric" required /></div>
        <div class="field" style="grid-column:1/-1"><label for="docs-note">Note (optional)</label><input id="docs-note" autocomplete="off" /></div>
        <div class="action-bar" style="grid-column:1/-1"><button type="submit" class="btn btn-primary">Save and tell Ops</button></div>
      </form>`,
    onMount: (overlay) => {
      overlay.querySelector('#docs-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const input = { boardingPasses: overlay.querySelector('#bp-n').value, tags: overlay.querySelector('#tag-n').value, note: overlay.querySelector('#docs-note').value };
        const res = run((s, c) => receiveAirlineDocs(s, flightId, input, c), (x) => (x.status === 'short' ? 'Saved. Some documents are still missing — Ops and System Admin have been told.' : 'Saved. Ops and System Admin have been told.'));
        if (res) { close(); draw(); }
      });
    },
  });
}
