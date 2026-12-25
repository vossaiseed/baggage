/**
 * The 12-hour window as a bar (8 h residence collection · 2 h warehouse · 2 h drive) with a "now" marker, and the
 * outlook chip (On time · At risk · Behind · Will miss cut-off). One drawing for Ops → Forecast and the Window
 * Monitor (docs/forecast-plan.md §5). Styled inline with the shared tokens, so no stylesheet has to be linked.
 */
import { WINDOW } from '../constants.js';
import { esc } from './format.js';

const ms = (d) => new Date(d).getTime();

/** The outlook's word as a chip. */
export function outlookChipHtml(outlook) {
  const color = { red: 'red', amber: 'amber', risk: 'amber', green: 'green' }[outlook?.level] || 'grey';
  return `<span class="chip chip-${color}" data-outlook="${esc(outlook?.level || '')}">${esc(outlook?.word || '')}</span>`;
}

/**
 * @param {{ start: string, collection: {start:string,end:string}, warehouse: {start:string,end:string}, drive: {start:string,end:string}, cutOff: string } | null} w
 * @param {number} now
 * @param {{ fmtTime?: (iso: string) => string }} [opts]
 */
export function windowBarHtml(w, now, { fmtTime = (iso) => new Date(iso).toISOString().slice(11, 16) } = {}) {
  if (!w) return '';
  const total = ms(w.cutOff) - ms(w.start);
  const pct = Math.max(0, Math.min(100, ((now - ms(w.start)) / total) * 100));
  // Segments are sized by hours alone (no padding on the flex item), so the marker's % lands where the time is.
  const parts = [
    { key: 'collection', label: 'Collection', hours: WINDOW.collectionHours, s: w.collection },
    { key: 'warehouse', label: 'Warehouse', hours: WINDOW.warehouseHours, s: w.warehouse },
    { key: 'drive', label: 'Drive', hours: WINDOW.driveHours, s: w.drive },
  ];
  const seg = (p) => {
    const nowIn = now >= ms(p.s.start) && now < ms(p.s.end);
    const past = now >= ms(p.s.end);
    const bg = nowIn ? 'var(--accent)' : past ? 'var(--border-strong)' : 'var(--surface-2)';
    const fg = nowIn ? 'var(--on-accent, #fff)' : 'var(--text-2)';
    return `<span data-seg="${p.key}" ${nowIn ? 'data-now="1"' : ''} title="${esc(p.label)} ${esc(fmtTime(p.s.start))}–${esc(fmtTime(p.s.end))}"
      style="flex:${p.hours} 1 0;min-width:0;box-shadow:inset -1px 0 0 var(--surface);background:${bg};color:${fg};overflow:hidden"><span style="display:block;padding:2px 6px;font-size:var(--fs-xs);font-weight:var(--fw-medium);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(p.label)} ${esc(fmtTime(p.s.start))}</span></span>`;
  };
  const marker = now > ms(w.start) && now < ms(w.cutOff)
    ? `<span aria-hidden="true" style="position:absolute;inset-block:-3px;inset-inline-start:calc(${pct.toFixed(2)}% - 1px);width:2px;background:var(--text);border-radius:1px"></span>` : '';
  return `<div class="window-bar" role="img" aria-label="12-hour window: collection from ${esc(fmtTime(w.collection.start))}, warehouse from ${esc(fmtTime(w.warehouse.start))}, drive from ${esc(fmtTime(w.drive.start))}, cut-off ${esc(fmtTime(w.cutOff))}"
    style="display:flex;align-items:center;gap:6px"><span style="position:relative;display:flex;flex:1;min-width:0">${parts.map(seg).join('')}${marker}</span>
    <span style="font-size:var(--fs-xs);color:var(--text-2);white-space:nowrap">cut-off ${esc(fmtTime(w.cutOff))}</span></div>`;
}
