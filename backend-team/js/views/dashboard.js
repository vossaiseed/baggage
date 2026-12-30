import { S, user } from '../data.js';
import { dashboardTiles } from '../../../shared/services/backendService.js';
import { esc, fmtRelative } from '../ui.js';
import { navigate } from '../router.js';
import { nextCardHtml, tilesHtml } from '../../../shared/ui/dashboard.js';
import { unreadMessages } from '../../../shared/services/airlineMessageService.js';
import { flightLabel } from '../../../shared/flight.js';

let el = null;
export function render(params, app) { el = app; draw(); return { destroy, refresh: draw, poll: draw }; }
export function destroy() { el = null; }

function draw() {
  if (!el) return;
  const t = dashboardTiles(S());
  const tone = (n, bad = 'warn') => (n === 0 ? 'ok' : bad);
  const tile = (i) => `<button type="button" class="tile ${i.tone}" data-go="${i.href}" style="text-align:start;cursor:pointer"><span class="n">${i.n}</span><span class="l">${i.label}</span></button>`;
  const mine = S().notifications.filter((n) => n.roles?.includes('backend') || n.user_id === user()?.id).slice(-5).reverse();
  const msgs = unreadMessages(S(), user());
  const noList = S().flights.filter((f) => f.no_airline_tag && !['Cancelled', 'Completed'].includes(f.status));
  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Dashboard</h1><p class="page-subtitle">Departure data, tags and manifest at a glance</p></div></div>
    ${nextCardHtml([
    { count: t.data_rows_pending, headline: (n) => `${n} traveler${n === 1 ? '' : 's'} waiting to be matched and verified`, detail: 'Verifying also tags the bags and tells Transport the building is ready.', href: '#/data', label: 'Open Data collection' },
    { count: msgs.count, headline: (n) => `${n} new message${n === 1 ? '' : 's'} from the airlines`, detail: msgs.first ? `${msgs.first.airline_code} about ${msgs.first.label}.` : '', href: msgs.first ? `#/airline-docs/messages/${encodeURIComponent(msgs.first.flightId)}` : '#/airline-docs/messages', label: 'Read and answer' },
    { count: t.unmapped_addresses, headline: (n) => `${n} address${n === 1 ? '' : 'es'} not on the map yet`, detail: 'Check-in staff cannot route to a traveler without a collection area.', href: '#/data', label: 'Fix addresses' },
    { count: noList.length, headline: (n) => `${n} flight${n === 1 ? ' is' : 's are'} waiting for the airline's tag list`, detail: 'Bags on these flights wait at Data Verified until tags are issued.', href: '#/tags', label: 'Open Tags' },
    { count: t.boarding_passes_unverified, headline: (n) => `${n} boarding pass${n === 1 ? '' : 'es'} not verified`, href: '#/boarding', label: 'Verify boarding passes' },
    { count: t.manifest_gaps, headline: (n) => `${n} manifest gap${n === 1 ? '' : 's'} to close`, href: '#/manifest', label: 'Open Manifest' },
  ], { idle: 'Data, tags and manifest are all up to date.' })}
    ${tilesHtml([
    { n: t.data_rows_pending, label: 'Data rows pending', href: '#/data', tone: tone(t.data_rows_pending) },
    { n: t.unmapped_addresses, label: 'Unmapped addresses', href: '#/data', tone: tone(t.unmapped_addresses, 'bad') },
    { n: t.boarding_passes_unverified, label: 'Boarding passes unverified', href: '#/boarding', tone: tone(t.boarding_passes_unverified) },
    { n: t.manifest_gaps, label: 'Manifest gaps', href: '#/manifest', tone: tone(t.manifest_gaps, 'bad') },
  ], tile)}
    ${noList.length ? `<div class="card" style="margin-block-end:var(--s5)"><strong>No airline tag list:</strong> ${noList.map((f) => `<span class="badge-noairline">${esc(flightLabel(f))}</span>`).join(' ')} <span class="muted fs-sm">— their bags wait until the airline supplies tags.</span></div>` : ''}
    <div class="card"><h2 class="section-title">Notifications</h2>
      ${mine.length ? `<ul class="stack gap-2">${mine.map((n) => `<li><strong class="fs-sm">${esc(n.title)}</strong> <span class="muted fs-xs">${esc(fmtRelative(n.at))}</span><div class="fs-sm">${esc(n.body)}</div></li>`).join('')}</ul>` : '<p class="muted fs-sm">Nothing new.</p>'}</div>`;
  el.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => navigate(b.dataset.go)));
}
