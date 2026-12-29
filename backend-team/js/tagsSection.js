/**
 * Tags and Boarding pass are one menu section, "Tags & boarding pass": one heading and three tabs — Tags, Boarding pass,
 * and From the airline (the pre-printed boarding passes and tags the airline hands over, #/airline-docs).
 * Each tab keeps its own page and address (#/tags, #/boarding), so links, filters and the redraw stay as they were;
 * only one is drawn at a time because both pages use the same filter and search boxes.
 */
import { esc } from './ui.js';
import { S, user } from './data.js';
import { dashboardTiles } from '../../shared/services/backendService.js';
import { waitingForTag } from '../../shared/services/tagService.js';
import { docsSummary } from '../../shared/services/airlineDocsService.js';

export const SECTION_TITLE = 'Tags & boarding pass';

/** @param {'tags'|'boarding'|'airline'} active @param {string} subtitle */
export function sectionHeaderHtml(active, subtitle) {
  const s = S();
  const waiting = waitingForTag(s).length;
  const unverified = dashboardTiles(s).boarding_passes_unverified;
  let docs = 0;
  try { docs = docsSummary(s, user(), Date.now()).needsAction; } catch { /* no permission: no badge */ }
  const TITLES = { tags: 'traveler(s) waiting for an airline tag', boarding: 'boarding pass(es) not verified', airline: 'flight(s) overdue or short from the airline' };
  const tab = (key, href, label, n) => `<a class="tab" href="${href}" ${key === active ? 'aria-current="page"' : ''}>${esc(label)}${n ? ` <span class="chip chip-amber" title="${TITLES[key]}">${n}</span>` : ''}</a>`;
  return `<div class="page-header"><div><h1 class="page-title">${esc(SECTION_TITLE)}</h1><p class="page-subtitle">${subtitle}</p></div></div>
    <nav class="tabs" aria-label="${esc(SECTION_TITLE)}">
      ${tab('tags', '#/tags', 'Tags', waiting)}${tab('boarding', '#/boarding', 'Boarding pass', unverified)}${tab('airline', '#/airline-docs', 'From the airline', docs)}
    </nav>`;
}
