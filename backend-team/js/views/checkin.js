/**
 * Check-in desk: every flight with residence collections, in the order to work them (the Check-in Staff home shows the
 * same order and numbers). Open a flight to see its travelers and clear what is blocking them.
 */
import { S, read, chip } from '../data.js';
import * as desk from '../../../shared/services/checkinDeskService.js';
import { esc, icon } from '../ui.js';
import { nextCardHtml } from '../../../shared/ui/dashboard.js';
import { bandChip, provisionalChip, closesText, priorityBadge } from '../../../shared/ui/collectionBand.js';
import { flightLabel } from '../../../shared/flight.js';

let el = null;
const filters = { flightId: '', areaId: '', airlineCode: '' };

export function render(params, app) { el = app; draw(); return { destroy, refresh: draw, poll: draw }; }
export function destroy() { el = null; }

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "about 3 h", "about 30 min": the pace is an estimate, so it is not shown to the minute. */
export function about(minutes) {
  if (minutes < 60) return `about ${Math.max(5, Math.round(minutes / 5) * 5)} min`;
  const h = Math.round(minutes / 30) / 2;
  return `about ${h} h`;
}

/** The working behind "At risk": how much time the visits left need, and with whom. */
export function paceText(f) {
  if (!f.visitsLeft || f.band === 'overdue' || f.band === 'done') return '';
  if (!f.collectors) return 'no collector works these areas';
  const person = f.heldBy && S().users.find((u) => u.id === f.heldBy.id);
  if (person) return `${person.name} has more visits than time: needs ${about(f.heldBy.minutes)}. Ops can share them out`;
  const own = `needs ${about(f.minutesNeeded)} with ${plural(f.collectors, 'collector')}`;
  return f.band === 'at_risk' && f.waitsForOthers ? `${own}, busy on more urgent flights first` : own;
}

const NEED_WORDS = {
  extra_tag: ['extra-bag tag', 'extra-bag tags'], damaged_tag: ['damaged tag', 'damaged tags'], no_tag: ['traveler without a tag', 'travelers without a tag'],
  verify: ['to verify', 'to verify'], fix: ['mismatch', 'mismatches'], data: ['missing data', 'missing data'], arrange: ['visit to arrange', 'visits to arrange'],
  area: ['address without an area', 'addresses without an area'], blocked: ['visit that cannot open', 'visits that cannot open'],
  boarding: ['boarding pass', 'boarding passes'], boarding_fix: ['boarding pass to fix', 'boarding passes to fix'],
};
export const needsText = (needs) => Object.entries(NEED_WORDS).filter(([k]) => needs[k]).map(([k, [one, many]]) => plural(needs[k], one, many)).join(' · ');

/** What the flight's travelers are doing, zeros left out. */
export function progressText(c) {
  return [
    [c.toVisit, 'to visit'], [c.onTheWay, 'on the way'], [c.atTheDoor, 'at the door'], [c.absent, 'absent'],
    [c.toHandOver, 'to hand over'], [c.noVisit, 'without a visit'], [c.done, 'done'],
  ].filter(([n]) => n).map(([n, w]) => `${n} ${w}`).join(' · ');
}

function flightCard(f) {
  const c = f.counts;
  const needs = needsText(c.needs);
  const pace = paceText(f);
  const pct = c.travelers ? Math.round((c.done / c.travelers) * 100) : 0;
  return `<article class="desk-flight band-${f.band}" data-flight="${esc(f.flight.id)}">
    <div class="desk-main">
      <div class="desk-top">${priorityBadge(f.priority)}<h2>${esc(flightLabel(f.flight))}</h2><span class="muted fs-sm">${esc(f.flight.route || '')}</span>
        ${bandChip(f.band)}${f.band === 'done' ? '' : provisionalChip(f.flight)}${c.collectorWaiting ? chip(`${plural(c.collectorWaiting, 'collector')} waiting for you`, 'red') : ''}</div>
      ${f.band === 'done' ? '' : `<p class="desk-line">${esc([closesText(f.closesAt), pace].filter(Boolean).join(' · '))}</p>`}
      <p class="desk-line"><strong>${plural(c.travelers, 'traveler')}</strong> <span class="muted">${esc(progressText(c))}</span></p>
      ${needs ? `<p class="desk-line desk-needs"><strong>Needs you:</strong> ${esc(needs)}</p>` : ''}
      ${c.canVerify ? `<p class="desk-line">${plural(c.canVerify, 'traveler is', 'travelers are')} ready to verify. Their visits open when you do.</p>` : ''}
      ${c.stuck ? `<p class="desk-line">${chip(`${plural(c.stuck, 'visit')} with no step for ${desk.STUCK_AFTER_MIN} min`, 'amber')}</p>` : ''}
      <div class="desk-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Handed to Transport"><span style="width:${pct}%"></span></div>
    </div>
    <a class="btn btn-secondary" href="#/checkin/f/${esc(f.flight.id)}" aria-label="Open ${esc(flightLabel(f.flight))}">Open ${icon('chevron-right', 16)}</a>
  </article>`;
}

/** The one thing to do now: a collector at a door, then the most urgent flight with something for the desk. */
function nextCandidates(flights) {
  const waiting = flights.find((f) => f.counts.collectorWaiting);
  const busy = flights.find((f) => f.counts.needsDesk);
  const unverified = flights.find((f) => f.counts.canVerify);
  const to = (f) => ({ href: `#/checkin/f/${f.flight.id}`, label: `Open ${flightLabel(f.flight)}` });
  return [
    ...(waiting ? [{ count: waiting.counts.collectorWaiting, headline: (n) => `${flightLabel(waiting.flight)}: ${plural(n, 'collector is', 'collectors are')} at the door waiting for you`, detail: needsText(waiting.counts.needs), ...to(waiting) }] : []),
    ...(busy ? [{ count: busy.counts.needsDesk, headline: (n) => `${flightLabel(busy.flight)}: ${plural(n, 'traveler needs', 'travelers need')} you`, detail: [needsText(busy.counts.needs), busy.counts.absent ? `${busy.counts.absent} absent` : ''].filter(Boolean).join(' · '), ...to(busy) }] : []),
    ...(unverified ? [{ count: unverified.counts.canVerify, headline: (n) => `${flightLabel(unverified.flight)}: ${plural(n, 'traveler')} ready to verify`, detail: 'No collector can visit them until you do.', ...to(unverified) }] : []),
  ];
}

const select = (id, label, all, options, value) => `<select id="${id}" aria-label="${label}"><option value="">${all}</option>${options.map(([v, text]) => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select>`;

function draw() {
  if (!el) return;
  const sum = read((s, u) => desk.deskSummary(s, u), null);
  if (!sum) { el.innerHTML = '<div class="state-block"><p>The check-in list could not be read.</p></div>'; return; }
  const filtered = Object.values(filters).some(Boolean);
  const flights = filtered ? read((s, u) => desk.deskFlights(s, u, { flightId: filters.flightId || null, areaId: filters.areaId || null, airlineCode: filters.airlineCode || null }), []) : sum.flights;
  el.innerHTML = `
    <div class="page-header"><div><h1 class="page-title">Check-in</h1><p class="page-subtitle">Every residence visit, most urgent flight first. Check-in Staff see the same order.</p></div></div>
    ${nextCardHtml(nextCandidates(sum.flights), { idle: sum.flights.length ? 'No visit is waiting for the desk.' : 'Flights appear here once their travelers are imported.' })}
    ${sum.flights.length ? `<div class="toolbar desk-filters">
      ${select('f-flight', 'Flight', 'All flights', sum.flights.map((f) => [f.flight.id, flightLabel(f.flight)]), filters.flightId)}
      ${select('f-area', 'Collection area', 'All areas', S().collectionAreas.map((a) => [a.id, a.name]), filters.areaId)}
      ${select('f-airline', 'Airline', 'All airlines', S().airlines.map((a) => [a.code, `${a.code} — ${a.name}`]), filters.airlineCode)}
      ${filtered ? '<button type="button" class="btn btn-ghost" id="f-clear">Clear filters</button>' : ''}</div>` : ''}
    ${flights.length ? `<div class="desk-list">${flights.map(flightCard).join('')}</div>
      <p class="fs-xs muted">Time needed counts ${Math.round(sum.pace.minutes)} min per visit${sum.pace.measured ? ', measured from the last 24 hours' : ', an estimate until 10 visits are finished in a day'}.</p>`
    : `<div class="state-block"><p>${filtered ? 'No flight matches these filters.' : 'No flights with travelers yet. Import the Nusuk and airline files on <a href="#/data">Data collection</a>.'}</p></div>`}`;
  const bind = (id, key) => el.querySelector(id)?.addEventListener('change', (e) => { filters[key] = e.target.value; draw(); });
  bind('#f-flight', 'flightId'); bind('#f-area', 'areaId'); bind('#f-airline', 'airlineCode');
  el.querySelector('#f-clear')?.addEventListener('click', () => { Object.assign(filters, { flightId: '', areaId: '', airlineCode: '' }); draw(); });
  window.lucide?.createIcons?.();
}
