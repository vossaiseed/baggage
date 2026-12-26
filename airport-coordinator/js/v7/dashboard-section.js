/**
 * The departure half of the Coordinator's dashboard, read from the shared v7 store. The arrival
 * half is untouched and still comes from this app's own api.js.
 */
import { S, user, chip, esc, blockedHtml } from './data.js';
import * as ap from '../../../shared/services/airportService.js';
import { flightsText } from './transportVoucher.js';
import { voucherNo } from '../../../shared/transportVoucher.js';
import { fmtDateTime } from '../ui.js';
import { nextCardHtml, tilesHtml } from '../../../shared/ui/dashboard.js';
import { flightLabel } from '../../../shared/flight.js';

/** @returns {string} HTML for the departure section (never throws — a dead board is still a board) */
export function departureSectionHtml() {
  const blocked = blockedHtml('No airport is assigned to this account, so no departures are routed here.');
  if (blocked) return blocked;
  let sum; let groups; let incoming;
  try {
    const now = Date.now();
    sum = ap.airportSummary(S(), user(), { now });
    groups = ap.handoverQueue(S(), user(), { now });
    incoming = ap.incomingTrips(S(), user(), { now });
  } catch (err) {
    return `<div class="state-block error-state"><p>${esc(err.message)}</p></div>`;
  }
  return `
    ${nextCardHtml([
    { count: sum.atGate, headline: (n) => `${n} truck${n === 1 ? ' is' : 's are'} at the gate waiting for a seal check`, href: '#/dep/seal', label: 'Check the seal' },
    { count: sum.toOffload, headline: (n) => `${n} truck${n === 1 ? ' is' : 's are'} ready to offload`, detail: 'Scan the truck once and count the bags off.', href: '#/dep/offload', label: 'Start offload' },
    { count: groups.length, headline: (n) => `${n} flight${n === 1 ? '' : 's'} waiting for handover to the Authority`, detail: 'Reconcile the airline tag list against the manifest.', href: '#/dep/handover', label: 'Open SGS handover' },
    { count: sum.awaitingVoucher, headline: (n) => `${n} bag${n === 1 ? '' : 's'} with the Authority, waiting for the SGS voucher`, href: '#/dep/voucher', label: 'Open SGS voucher' },
    { count: sum.openExceptions, headline: (n) => `${n} open exception${n === 1 ? '' : 's'}`, href: '#/exceptions', label: 'Open Exceptions' },
  ], { idle: sum.enRoute ? `${sum.enRoute} truck(s) are on the way — nothing to do until one arrives.` : 'No trucks are inbound and nothing is waiting.' })}
    ${tilesHtml([
    { n: sum.enRoute, label: 'En route', href: '#/dep/incoming' },
    { n: sum.atGate, label: 'Awaiting seal check', href: '#/dep/seal' },
    { n: sum.toOffload, label: 'Ready to offload', href: '#/dep/offload' },
    { n: sum.atAirport, label: 'At the airport', href: '#/dep/handover' },
    { n: sum.awaitingVoucher, label: 'With the Authority', href: '#/dep/voucher' },
    { n: sum.openExceptions, label: 'Open exceptions', href: '#/exceptions' },
  ], (i) => `<a class="kpi-tile" href="${i.href}" style="display:block;color:inherit;text-decoration:none"><div class="kpi-label">${esc(i.label)}</div><div class="kpi-value">${esc(i.n)}</div></a>`)}
    <div class="card" style="margin-block-end:var(--s6)">
      <div class="section-title">Flights waiting for handover</div>
      ${groups.length ? `<div class="stack gap-2">${groups.map((g) => `
        <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:var(--s2);padding:var(--s2) 0;border-bottom:1px solid var(--border)">
          <div><strong class="mono">${esc(flightLabel(g.flight) || '—')}</strong>
            <span class="fs-xs muted">&middot; ${g.bags.length} bag${g.bags.length === 1 ? '' : 's'} &middot; cut-off ${esc(fmtDateTime(g.flight?.cut_off_at))}</span></div>
          <div class="row gap-2 wrap">${g.alerts.length ? chip(g.alerts[0].level === 'red' ? 'Behind schedule' : 'Running late', g.alerts[0].level) : chip('On time', 'green')}
            ${g.handover ? chip('Manifest open', 'blue') : ''}</div>
        </div>`).join('')}</div>`
    : '<p class="fs-sm muted">Nothing is waiting to be handed over.</p>'}
    </div>
    <div class="card" style="margin-block-end:var(--s6)">
      <div class="section-title">Trucks on the way</div>
      ${incoming.length ? `<div class="stack gap-2">${incoming.map((r) => `
        <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:var(--s2);padding:var(--s2) 0;border-bottom:1px solid var(--border)">
          <div><strong class="mono">${esc(r.trip.truck_id)}</strong>
            <span class="fs-xs muted">&middot; ${r.bags.length || r.trip.expected_count || 0} bag${(r.bags.length || r.trip.expected_count) === 1 ? '' : 's'} &middot; ${esc(flightsText(r.trip, r.flights))}${r.trip.transport_voucher ? ` &middot; ${esc(voucherNo(r.trip))}` : ''}</span></div>
          ${chip(r.trip.status, r.trip.status === 'Arrived' ? 'amber' : 'blue')}
        </div>`).join('')}</div>`
    : '<p class="fs-sm muted">No airport trucks are inbound.</p>'}
    </div>`;
}
