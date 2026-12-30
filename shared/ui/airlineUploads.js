/**
 * The uploads list of the airline portal, one for the airline's own Uploads page, Backend → From the airline and
 * Ops → Flights → Airline uploads: what was sent, when, what came of it, and the refused lines with why.
 */
import { esc, fmtDateTime, openModal } from './format.js';
import { SUBMISSION_KINDS } from '../services/airlinePortalService.js';

const STATUS_CHIP = { Pending: ['Waiting for Check In', 'amber'], Accepted: ['Accepted', 'green'], Refused: ['Refused', 'red'], Replaced: ['Replaced', 'grey'], Imported: ['Imported', 'green'], 'Not accepted': ['Not accepted', 'red'] };

function resultText(x) {
  const r = x.result;
  if (['Not accepted', 'Refused', 'Replaced'].includes(x.status)) return x.review_note || '';
  if (!r) return '';
  if (x.kind === 'schedule') return `${(r.created || []).length} new, ${(r.updated || []).length} changed`;
  if (x.kind === 'passengers') return `${r.created} new, ${r.updated} updated`;
  return `${r.accepted} accepted, ${r.already} already on file`;
}

/** @param {any[]} list submissions, newest first @param {{ id?: string, airline?: boolean, compact?: boolean }} [opts] `airline` adds the airline's code (Check In's side); `compact` = three columns, for a drawer */
export function uploadsTableHtml(list, { id = 'history', airline = false, compact = false } = {}) {
  const chip = (x) => { const [text, tone] = STATUS_CHIP[x.status] || [x.status, 'grey']; return `<span class="chip chip-${tone}">${esc(text)}</span>`; };
  const refused = (x) => (x.refused?.length ? `<button type="button" class="btn btn-sm" data-refused="${esc(x.id)}">${x.refused.length} line(s)${compact ? ' refused' : ''}</button>` : '');
  const by = (x) => esc(x.submitted_by_name || x.submitted_by);
  if (compact) {
    return `<div class="table-wrap"><table class="data-table" id="${id}"><thead><tr><th>Sent</th><th>What</th><th>Result</th></tr></thead><tbody>
      ${list.map((x) => `<tr data-sub="${esc(x.id)}"><td>${airline ? `<strong>${esc(x.airline_code)}</strong> ` : ''}${esc(fmtDateTime(x.submitted_at))}<div class="fs-xs muted">${by(x)}</div></td><td>${esc(SUBMISSION_KINDS[x.kind])}<div class="fs-xs muted">${esc(x.file_name)}, ${x.rows} line(s)</div></td>
        <td>${chip(x)}<div class="fs-xs">${esc(resultText(x))}</div>${refused(x)}</td></tr>`).join('')}
    </tbody></table></div>`;
  }
  return `<div class="table-wrap"><table class="data-table" id="${id}"><thead><tr><th>Sent</th>${airline ? '<th>Airline</th>' : ''}<th>What</th><th>File</th><th class="num">Lines</th><th>Status</th><th>Result</th><th class="num">Refused</th></tr></thead><tbody>
    ${list.map((x) => `<tr data-sub="${esc(x.id)}"><td>${esc(fmtDateTime(x.submitted_at))}<div class="fs-xs muted">${by(x)}</div></td>${airline ? `<td><strong>${esc(x.airline_code)}</strong></td>` : ''}<td>${esc(SUBMISSION_KINDS[x.kind])}</td><td>${esc(x.file_name)}</td><td class="num">${x.rows}</td>
      <td>${chip(x)}</td><td class="fs-sm">${esc(resultText(x))}</td>
      <td class="num">${refused(x) || '0'}</td></tr>`).join('')}
  </tbody></table></div>`;
}

/** Wires the "N line(s)" buttons. @param {ParentNode} root @param {any[]} list */
export function wireUploadsTable(root, list, note) {
  root.querySelectorAll('[data-refused]').forEach((b) => b.addEventListener('click', () => showRefused(list.find((x) => x.id === /** @type {HTMLElement} */ (b).dataset.refused).refused, note)));
}

/** The refused lines, with why. */
export function showRefused(refused, note = 'These lines were not imported. Correct them and send them again: lines already on file are not counted twice.') {
  openModal({
    title: `${refused.length} line(s) refused`,
    bodyHtml: `<p class="fs-sm muted">${esc(note)}</p>
      <div class="table-wrap"><table class="data-table" id="refused"><thead><tr><th class="num">Line</th><th>Why</th></tr></thead><tbody>
      ${refused.map((x) => `<tr><td class="num">${esc(x.line)}</td><td>${esc(x.reason)}</td></tr>`).join('')}</tbody></table></div>`,
  });
}
