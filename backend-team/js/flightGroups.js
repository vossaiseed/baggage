/**
 * Flight-wise lists for the Backend pages (Data collection, Tags, Boarding pass): rows grouped by flight,
 * earliest cut-off first; each group card folds its table away and keeps its counts; one search box.
 * Presentation only — the rows come from the services as before.
 */
import { esc, fmtDateTime } from './ui.js';
import { flightLabel } from '../../shared/flight.js';

/**
 * Group rows by flight, earliest cut-off first (the order Data collection uses); rows with no flight last.
 * @template T
 * @param {T[]} rows @param {(row: T) => any} flightOf
 * @returns {{ key: string, flight: any, label: string, cutOffAt: string|null, flightStatus: string|null, rows: T[] }[]}
 */
export function groupByFlight(rows, flightOf) {
  const groups = new Map();
  for (const r of rows) {
    const f = flightOf(r) || null;
    const key = f?.id || '__none__';
    if (!groups.has(key)) groups.set(key, { key, flight: f, label: f ? flightLabel(f) : 'No flight', cutOffAt: f?.cut_off_at || null, flightStatus: f?.status || null, rows: [] });
    groups.get(key).rows.push(r);
  }
  return [...groups.values()].sort((a, b) => String(a.cutOffAt || '9999').localeCompare(String(b.cutOffAt || '9999')) || a.label.localeCompare(b.label));
}

/** "Cut-off … · New" under a flight's title, in Riyadh time whatever the device's own zone is. */
export const cutOffLine = (g) => (g.cutOffAt ? `Cut-off ${esc(fmtDateTime(g.cutOffAt))}${g.flightStatus ? ` · ${esc(g.flightStatus)}` : ''}` : '');

/** Search text: case, spaces and dashes ignored, so "c1000 001" finds C1000001. */
const norm = (v) => String(v ?? '').toLowerCase().replace(/[\s-]+/g, '');
/** Does any of these values contain the typed text? An empty search matches everything. */
export const matches = (query, ...values) => !norm(query) || values.some((v) => norm(v).includes(norm(query)));

/** The search box. Its value is kept by the page and drawn back in on every redraw. */
export const searchHtml = (value, placeholder) =>
  `<input type="search" id="q" value="${esc(value)}" placeholder="${esc(placeholder)}" aria-label="Search" autocomplete="off" />`;

/**
 * Wire the search box: redraw as the person types, then give the box its focus and caret back.
 * @param {HTMLElement} el @param {(v: string) => void} set @param {() => void} redraw
 */
export function wireSearch(el, set, redraw) {
  el.querySelector('#q')?.addEventListener('input', (e) => {
    const box = /** @type {HTMLInputElement} */ (e.target);
    const caret = box.selectionStart;
    set(box.value);
    redraw();
    const again = /** @type {HTMLInputElement|null} */ (el.querySelector('#q'));
    if (again) { again.focus(); again.setSelectionRange(caret, caret); }
  });
}

/**
 * One group's title. With a fold set it is a button that hides the group's panel (`panelId`).
 * @param {Set<string>|null} folds @param {string} key @param {string} label @param {string} panelId
 */
export function foldTitle(folds, key, label, panelId) {
  if (!folds) return esc(label);
  const shut = folds.has(key);
  return `<button type="button" class="group-toggle" data-fold="${esc(key)}" aria-expanded="${shut ? 'false' : 'true'}" aria-controls="${esc(panelId)}"
    title="${shut ? 'Show' : 'Hide'} the list"><i data-lucide="${shut ? 'chevron-right' : 'chevron-down'}"></i>${esc(label)}</button>`;
}

/** A safe element id for a group's panel. */
export const panelId = (prefix, key) => `${prefix}-${String(key).replace(/[^A-Za-z0-9_-]/g, '_')}`;

/** "Collapse all" / "Expand all", only when there is more than one group. @param {Set<string>} folds @param {string[]} keys */
export function foldAllHtml(folds, keys) {
  if (keys.length < 2) return '';
  return keys.every((k) => folds.has(k))
    ? '<button type="button" class="btn btn-secondary" id="fold-all" data-open="1"><i data-lucide="chevrons-up-down"></i>Expand all</button>'
    : '<button type="button" class="btn btn-secondary" id="fold-all"><i data-lucide="chevrons-down-up"></i>Collapse all</button>';
}

/**
 * Wire every fold button and "Collapse all", keeping keyboard focus where it was.
 * @param {HTMLElement} el @param {Set<string>} folds @param {string[]} keys @param {() => void} redraw
 */
export function wireFolds(el, folds, keys, redraw) {
  el.querySelectorAll('[data-fold]').forEach((b) => b.addEventListener('click', () => {
    const k = /** @type {HTMLElement} */ (b).dataset.fold || '';
    if (folds.has(k)) folds.delete(k); else folds.add(k);
    redraw();
    /** @type {HTMLElement|null} */ (el.querySelector(`[data-fold="${CSS.escape(k)}"]`))?.focus();
  }));
  el.querySelector('#fold-all')?.addEventListener('click', (e) => {
    const open = /** @type {HTMLElement} */ (e.currentTarget).dataset.open;
    for (const k of keys) { if (open) folds.delete(k); else folds.add(k); }
    redraw();
    /** @type {HTMLElement|null} */ (el.querySelector('#fold-all'))?.focus();
  });
}
