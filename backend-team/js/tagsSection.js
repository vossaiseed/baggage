/**
 * Tags and Boarding pass are one menu section, "Tags & boarding pass": one heading and two tabs.
 * Each tab keeps its own page and address (#/tags, #/boarding), so links, filters and the redraw stay as they were;
 * only one is drawn at a time because both pages use the same filter and search boxes.
 */
import { esc } from './ui.js';
import { S } from './data.js';
import { dashboardTiles } from '../../shared/services/backendService.js';
import { waitingForTag } from '../../shared/services/tagService.js';

export const SECTION_TITLE = 'Tags & boarding pass';

/** @param {'tags'|'boarding'} active @param {string} subtitle */
export function sectionHeaderHtml(active, subtitle) {
  const s = S();
  const waiting = waitingForTag(s).length;
  const unverified = dashboardTiles(s).boarding_passes_unverified;
  const tab = (key, href, label, n) => `<a class="tab" href="${href}" ${key === active ? 'aria-current="page"' : ''}>${esc(label)}${n ? ` <span class="chip chip-amber" title="${key === 'tags' ? 'traveler(s) waiting for an airline tag' : 'boarding pass(es) not verified'}">${n}</span>` : ''}</a>`;
  return `<div class="page-header"><div><h1 class="page-title">${esc(SECTION_TITLE)}</h1><p class="page-subtitle">${subtitle}</p></div></div>
    <nav class="tabs" aria-label="${esc(SECTION_TITLE)}">
      ${tab('tags', '#/tags', 'Tags', waiting)}${tab('boarding', '#/boarding', 'Boarding pass', unverified)}
    </nav>`;
}
