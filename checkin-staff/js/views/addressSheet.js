/**
 * "Who is at this address?" — the tick list before one tap moves several visits: start route, arrive, hand over.
 * Always shown before saving, because none of these can be undone. The same flight is ticked; another flight of the
 * same airline is offered unticked (its cut-off is different).
 */
import { S, run, me } from '../v7.js';
import * as av from '../../../shared/services/addressVisitService.js';
import { esc, fmtTime, openModal } from '../ui.js';
import { flightLabel } from '../../../shared/flight.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Where the phone is, or the address's own position when it cannot say. */
export function gps(assignment) {
  return new Promise((resolve) => {
    const res = S().residences.find((r) => r.id === assignment.residence_id);
    const fallback = () => resolve({ lat: res?.lat ?? null, lng: res?.lng ?? null, accuracy: null, simulated: true });
    if (!navigator.geolocation) { fallback(); return; }
    navigator.geolocation.getCurrentPosition((p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, simulated: false }), fallback, { timeout: 4000, maximumAge: 60000 });
  });
}

const STEP = {
  start: {
    title: (b) => `Start the route to ${b}?`, note: 'Everyone ticked is told you are on the way.',
    button: (n) => `Start route for ${n}`,
    call: (s, ids, c) => av.startRouteAtAddress(s, ids, {}, c), ok: (r) => `On the way to ${plural(r.done.length, 'traveler')}.`,
  },
  arrive: {
    title: (b) => `Arrived at ${b}?`, note: 'Your location is captured once and saved for everyone ticked. You still check each passport and bag.',
    button: (n) => `Confirm arrival for ${n}`,
    call: (s, ids, c, g) => av.arriveAtAddress(s, ids, { gps: g }, c), ok: (r) => `Arrived: ${plural(r.done.length, 'traveler')} confirmed.`,
  },
  handover: {
    title: (b) => `Hand over the bags at ${b}?`, note: 'Only travelers whose check-in is complete are listed. The others can be handed over later.',
    button: (n, bags) => `Hand ${plural(bags, 'bag')} to Transport`,
    call: (s, ids, c) => av.handOverAtAddress(s, ids, c), ok: (r) => `${plural(r.bags, 'bag')} of ${plural(r.done.length, 'traveler')} handed to Transport.`,
  },
};

/** @param {{ assignmentId: string, step: 'start'|'arrive'|'handover', after: () => void }} opts */
export function openAddressSheet({ assignmentId, step, after }) {
  const cfg = STEP[step];
  const { residence, visits } = av.addressGroup(S(), me(), assignmentId);
  const can = visits.filter((v) => av.canStep(v, step));
  const notMine = visits.filter((v) => av.ADDRESS_STEPS[step].includes(v.assignment.status) && !can.includes(v)); // Ops gave them to a colleague
  const unfinished = step === 'handover' ? visits.filter((v) => v.sameFlight && ['Assigned', 'Rescheduled', 'En Route', 'Arrived'].includes(v.assignment.status)) : [];
  // Someone else is already on the way to this one: offered, but not taken over by accident.
  const others = (v) => v.assignment.status === 'En Route' && v.by && v.by.id !== me().id;
  const line = (v) => {
    const notes = [step === 'start' ? '' : plural(v.bags.length, 'bag'), v.traveler.data_verified ? '' : 'not verified by Backend yet', others(v) ? `${v.by.name} is on the way` : ''].filter(Boolean).join(' · ');
    return `<label class="sheet-row"><input type="checkbox" value="${esc(v.assignment.id)}" data-bags="${v.bags.length}" ${v.sameFlight && !others(v) ? 'checked' : ''} />
      <span><strong>${esc(v.traveler.name)}</strong> <span class="muted">flat ${esc(v.residence?.flat_no || '—')}</span>${notes ? `<br><span class="fs-xs muted">${esc(notes)}</span>` : ''}</span></label>`;
  };
  const flights = [...new Set(can.map((v) => v.flight))];
  const body = flights.map((f) => {
    const here = can.filter((v) => v.flight === f);
    return `<fieldset class="sheet-flight"><legend>${esc(flightLabel(f) || '')}${here[0].sameFlight ? '' : `<span class="muted fs-xs"> also here · cut-off ${esc(fmtTime(f.cut_off_at))}</span>`}</legend>${here.map(line).join('')}</fieldset>`;
  }).join('');
  openModal({
    title: cfg.title(residence?.building || 'this address'),
    bodyHtml: `<p class="fs-sm muted">${esc(cfg.note)}</p>
      ${unfinished.length ? `<p class="fs-sm">Not finished yet: ${esc(unfinished.map((v) => v.traveler.name).join(', '))}</p>` : ''}
      ${notMine.length ? `<p class="fs-sm muted" data-not-mine>${plural(notMine.length, 'traveler')} here ${notMine.length === 1 ? 'is' : 'are'} assigned to ${esc([...new Set(notMine.map((v) => v.holder.name))].join(', '))}.</p>` : ''}
      <div class="sheet-list">${body}</div>
      <div class="action-bar"><button type="button" class="btn btn-primary big-btn" data-act="go"></button>
        <span class="action-alt"><button type="button" class="btn" data-act="toggle"></button></span></div>`,
    onMount: (root) => {
      const boxes = () => /** @type {HTMLInputElement[]} */ ([...root.querySelectorAll('.sheet-list input')]);
      const go = /** @type {HTMLButtonElement} */ (root.querySelector('[data-act="go"]'));
      const toggle = root.querySelector('[data-act="toggle"]');
      const label = () => {
        const on = boxes().filter((b) => b.checked);
        go.disabled = !on.length;
        go.textContent = on.length ? cfg.button(on.length, on.reduce((n, b) => n + Number(b.dataset.bags), 0)) : 'Tick a traveler first';
        toggle.textContent = on.length ? 'Untick all' : 'Tick this flight';
      };
      root.addEventListener('change', label);
      toggle.addEventListener('click', () => {
        const any = boxes().some((b) => b.checked);
        boxes().forEach((b) => { b.checked = !any && can.some((v) => v.assignment.id === b.value && v.sameFlight); });
        label();
      });
      go.addEventListener('click', async () => {
        const ids = boxes().filter((b) => b.checked).map((b) => b.value);
        go.disabled = true;
        let here = null;
        if (step === 'arrive') { go.textContent = 'Getting your location…'; here = await gps(can[0].assignment); }
        if (!root.isConnected) return; // closed while the phone was looking for its position
        run((s, c) => cfg.call(s, ids, c, here), (r) => `${cfg.ok(r)}${r.skipped.length ? ` Skipped: ${r.skipped.map((x) => `${x.name} (${x.status}${x.by ? `, ${x.by}` : ''})`).join(', ')}.` : ''}`);
        /** @type {HTMLElement} */ (root.querySelector('[data-act="close"]')).click();
        after();
      });
      label();
    },
  });
}
