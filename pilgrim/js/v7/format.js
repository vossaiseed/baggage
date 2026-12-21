import { esc } from '../ui.js';

export const maskPassport = (p) => (p ? `${'•'.repeat(Math.max(0, p.length - 3))}${p.slice(-3)}` : '—');

export function residenceHtml(res) {
  if (!res) return '<span class="muted">No residence on file</span>';
  return `<strong>${esc(res.building)}</strong>, flat ${esc(res.flat_no)}<br><span class="muted fs-sm">${esc(res.street)} · ${esc(res.district)}${res.landmark ? ` · ${esc(res.landmark)}` : ''}</span>`;
}

export function bannersHtml(banners) {
  const color = { cancelled: 'amber', rebooked: 'blue', absent: 'amber' };
  return banners.map((b) => `<div class="banner-alert ${color[b.kind] || 'blue'}" role="status"><span class="icon">⚠</span><div><strong>${esc(b.text)}</strong></div></div>`).join('');
}

/** What a traveler with no collection yet is told: there is nothing for them to do. */
export function noCollectionText(tr) {
  return tr.flight?.status === 'Cancelled'
    ? 'Your flight was cancelled, so no collection is planned.'
    : 'We are arranging your bag collection. There is nothing to book: we will message you when it is ready.';
}
