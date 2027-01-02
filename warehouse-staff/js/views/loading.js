/**
 * Loading — screened bags onto the airport truck. A bag is scanned ONCE, at check-in; here the TRUCK is
 * scanned once (its QR label), the screened bags going on it are picked, and the person types how many
 * they COUNTED on the truck. The number must equal the pick; one tap then loads them all.
 * A wrong count loads nothing and opens "find the difference": a checklist of the picked bags, where the
 * ones that really are on the truck are ticked — no bag is scanned here, its airline tag was scanned once at
 * check-in (docs/checkin-only-tag-scan-plan.md). The Transport Manager sends the truck to the screening area on their own (there is
 * no request from here); the warehouse loads it and issues the Transport voucher, which closes the load
 * (docs/transport-voucher-plan.md).
 */
import { S, user, run, runScan, chip, esc } from '../data.js';
import * as wh from '../../../shared/services/warehouseService.js';
import { roomOn, truckCapacity } from '../../../shared/services/transportService.js';
import { cancelVoucher, issueVoucher, voucherNeeds } from '../../../shared/services/transportVoucherService.js';
import { voucherNo, voucherProblem } from '../../../shared/transportVoucher.js';
import { printVoucher } from '../../../shared/ui/transportVoucherPrint.js';
import { vouchersLink } from '../../../shared/ui/transportVoucherPage.js';
import { ask, field } from './securityCheck.js';
import { setAside, setAsideQueue } from '../../../shared/services/securityCheckService.js';
import { isSetAside } from '../../../shared/securityBlock.js';
import { overflowHtml, mountOverflows } from '../../../shared/ui/overflow.js';
import { navigate } from '../router.js';
import { createScanner } from '../../../shared/ui/scanner.js';
import { confirmDialog, fmtCountdown, fmtDateTime, toast } from '../ui.js';
import { flightLabel } from '../../../shared/flight.js';

let el = null;
let scanner = null;
let tripId = null;
/** bag ids ticked for the truck — kept across redraws so a scan or a poll does not lose the pick */
let picked = new Set();
/** bag ids ticked in "Find the difference" — what really is on the truck */
let ticked = new Set();

export function render(params, app) { el = app; draw(); return { destroy, poll: () => { if (!tripId) draw(); }, refresh: draw }; }
export function destroy() { scanner?.destroy(); scanner = null; el = null; tripId = null; picked = new Set(); ticked = new Set(); }

/** Screened bags waiting, one card per flight, each bag tickable (a flight is one tick). */
function waitingHtml(groups, selectable) {
  if (!groups.length) return '<div class="state-block"><p>No screened bags are waiting. Screen bags first — see <a href="#/screening">Screening</a>.</p></div>';
  return `<div class="stack gap-3">${groups.map((g) => {
    const ids = g.bags.map((b) => b.id);
    const all = ids.length && ids.every((id) => picked.has(id));
    return `<div class="card stack gap-2">
    <div class="row gap-2 wrap" style="align-items:center">
      ${selectable ? `<label class="pick-row"><input type="checkbox" data-pick-flight="${esc(ids.join(','))}" ${all ? 'checked' : ''} aria-label="Pick every ${esc(flightLabel(g.flight) || 'unknown')} bag" /><strong>${esc(flightLabel(g.flight) || 'Unknown flight')}</strong></label>`
    : `<strong>${esc(flightLabel(g.flight) || 'Unknown flight')}</strong>`}${g.priority <= 3 ? chip(`P${g.priority}`, 'blue') : ''}
      <span class="fs-sm muted">cut-off ${g.flight?.cut_off_at ? esc(fmtCountdown(g.flight.cut_off_at)) : '—'}</span>
      <span class="grow"></span>${chip(`${g.bags.length} screened`, 'green')}
    </div>
    <div class="fs-xs mono muted stack gap-1">${g.bags.map((b) => `<div class="row gap-2" style="align-items:center;justify-content:space-between">${selectable
    ? `<label class="pick-row"><input type="checkbox" data-pick="${esc(b.id)}" ${picked.has(b.id) ? 'checked' : ''} /> ${esc(b.airline_tag_no)}</label>` : `<span>${esc(b.airline_tag_no)}</span>`}
      ${overflowHtml({ label: `More for ${b.airline_tag_no || b.id}`, items: [{ label: 'Problem found', iconName: 'shield-alert', data: { problem: b.id } }] })}</div>`).join('')}</div>
  </div>`;
  }).join('')}</div>`;
}

function onBoardHtml(onBoard, open) {
  if (!onBoard.length) return '<p class="fs-sm muted">Nothing on board yet.</p>';
  return `<div class="table-wrap"><table>
    <thead><tr><th>#</th><th>Airline tag</th><th>Flight</th>${open ? '<th></th>' : ''}</tr></thead>
    <tbody>${onBoard.map((b, i) => `<tr><td class="num">${i + 1}</td><td class="mono fs-sm">${esc(b.airline_tag_no || '—')}</td>
      <td>${esc(flightLabel(S().flights.find((f) => f.id === b.flight_id)) || '—')}</td>${open ? `<td style="text-align:end">${overflowHtml({ label: `More for ${b.airline_tag_no || b.id}`, items: [{ label: 'Take off the truck', iconName: 'undo-2', data: { off: b.id } }] })}</td>` : ''}</tr>`).join('')}</tbody></table></div>`;
}

/** A closed truck: its Transport voucher, or why it still needs one (another driver, or closed before vouchers existed). */
function closedHtml(trip) {
  const v = trip.transport_voucher;
  const problem = voucherProblem(trip);
  if (problem) {
    return `<div class="stack gap-2 alert-amber" style="padding:var(--s3);border-radius:var(--r)"><p class="fs-sm"><strong>This truck cannot leave yet.</strong> ${esc(problem)}</p>
      <div class="action-bar"><button type="button" class="btn btn-primary" id="issue-voucher">Issue transport voucher (${trip.bag_ids.length})</button></div></div>`;
  }
  return `<div class="stack gap-2" id="voucher"><h3 class="fs-md fw-semibold" style="margin:0">Transport voucher <span class="mono">${esc(voucherNo(trip))}</span></h3>
    <p class="fs-sm">${v.bag_count} bag(s) · ${esc(v.weight_kg)} kg · seal <strong class="mono">${esc(v.seal_no)}</strong> · ${esc(v.driver.name || '—')}. Issued by ${esc(v.issued_by_name)}, ${esc(fmtDateTime(v.issued_at))}.</p>
    <p class="fs-sm muted">Print two copies and let the driver sign both. One goes with the driver to the airport, one stays here.</p>
    <div class="action-bar"><button type="button" class="btn btn-primary" id="print-voucher">Print voucher</button>
      ${overflowHtml({ label: 'More for this voucher', items: [{ label: 'Cancel voucher', iconName: 'ban', danger: true, data: { void: '1' } }] })}</div></div>`;
}

/** Vouchers of this truck that were cancelled: kept, with the reason, and printable. */
const cancelledHtml = (trip) => (trip.cancelled_vouchers || []).map((v, i) => `<p class="fs-xs muted" data-cancelled>
  <span class="mono">${esc(voucherNo(trip, v))}</span> cancelled ${esc(fmtDateTime(v.cancelled_at))}: ${esc(v.cancel_reason)} <button type="button" class="btn btn-ghost" data-print-old="${i}">Print</button></p>`).join('');

/** "Find the difference": tick the picked bags that really are on the truck (no scanning). */
function differenceHtml(trip, mismatch) {
  const head = `<h3 class="fs-md fw-semibold" style="margin:0">Find the difference</h3>`;
  if (mismatch.counted >= mismatch.picked) {
    return `<div class="stack gap-2 alert-amber" style="padding:var(--s3);border-radius:var(--r)">${head}
      <p class="fs-sm">${mismatch.picked} bag(s) were picked but ${mismatch.counted} counted. There are more bags on ${esc(trip.truck_id)} than you picked — count again and pick the extra ones.</p>
      <div class="action-bar"><button type="button" class="btn btn-primary" id="back-to-count">Count again</button></div></div>`;
  }
  const rows = S().bags.filter((b) => (mismatch.bag_ids ? mismatch.bag_ids.includes(b.id) : true) && b.status === 'Screened' && !isSetAside(S(), b));
  const flight = (b) => flightLabel(S().flights.find((f) => f.id === b.flight_id)) || '—';
  const who = (b) => S().travelers.find((t) => t.id === b.traveler_id)?.name || '—';
  return `<div class="stack gap-2 alert-amber" style="padding:var(--s3);border-radius:var(--r)">${head}
    <p class="fs-sm">${mismatch.picked} bag(s) were picked but you counted ${mismatch.counted} on ${esc(trip.truck_id)}. Tick the ${mismatch.counted} that really are on the truck; the rest stay screened for another truck.</p>
    <div class="stack gap-1" id="diff-rows">${rows.map((b) => `<label class="pick-row"><input type="checkbox" data-tick="${esc(b.id)}" ${ticked.has(b.id) ? 'checked' : ''} />
      <span class="mono fs-sm">${esc(b.airline_tag_no || '—')}</span> <span class="fs-xs muted">${esc(flight(b))} · ${esc(who(b))}${b.weight_kg ? ` · ${esc(b.weight_kg)} kg` : ''}</span></label>`).join('')}</div>
    <div class="action-bar">
      <button type="button" class="btn btn-primary" id="load-ticked" disabled>Load the ticked bags</button>
      <span class="action-alt"><button type="button" class="btn btn-secondary" id="back-to-count">Count again instead</button></span>
    </div>
    <p class="form-hint" id="tick-hint" aria-live="polite"></p></div>`;
}

function truckHtml(trip) {
  const onBoard = S().bags.filter((b) => trip.bag_ids.includes(b.id));
  const open = trip.status === 'Dispatched';
  const confirmed = !!trip.loading?.truck_scan_at;
  const mismatch = trip.loading?.mismatch;
  return `<div class="card stack gap-3">
    <div class="row gap-2 wrap" style="align-items:center">
      <h2 class="section-title" style="margin:0">${esc(trip.truck_id)} — airport run</h2>
      ${chip(trip.status === 'Loaded' ? 'Load closed' : 'Loading', trip.status === 'Loaded' ? 'green' : 'amber')}
      <span class="fs-sm muted">${esc(S().drivers.find((d) => d.id === trip.driver_id)?.name || '')} · dispatched ${esc(fmtDateTime(trip.dispatched_at))}</span>
    </div>
    ${open ? '' : closedHtml(trip)}
    ${open && trip.loading?.recount ? '<p class="fs-sm alert-amber" style="padding:var(--s3);border-radius:var(--r)"><strong>This truck was opened or changed.</strong> Count every bag on it again and fit a new seal before the next voucher.</p>' : ''}
    ${open && !confirmed ? `<div class="stack gap-2"><h3 class="fs-md fw-semibold" style="margin:0">1 · Scan the truck</h3>
      <p class="fs-sm muted">Scan the QR label on ${esc(trip.truck_id)} once. Bags are not scanned here — you pick them and count them.</p>
      <div id="scanner-host"></div></div>` : ''}
    ${open && confirmed && !mismatch ? `<div class="stack gap-2"><h3 class="fs-md fw-semibold" style="margin:0">2 · Pick the bags, count them, load</h3>
      <p class="fs-sm muted">Tick the screened bags going on ${esc(trip.truck_id)} below. Then count them on the truck and type the number — it has to match.</p>
      <p class="fs-sm ${roomOn(S(), trip) ? 'muted' : 'text-danger'}" id="truck-room">${roomOn(S(), trip) ? `${esc(trip.truck_id)} can take ${roomOn(S(), trip)} more bag(s), ${truckCapacity(S(), trip.truck_id)} in all.` : `${esc(trip.truck_id)} is full. Issue the voucher; the other bags need the next truck.`}</p>
      <form class="form-row" id="load-form">
        <input type="number" inputmode="numeric" min="0" name="counted" id="counted" placeholder="Bags counted on the truck" aria-label="Bags counted on the truck" autocomplete="off" />
        <button type="submit" class="btn btn-primary" id="load-go" disabled>Load the picked bags</button>
      </form><p class="form-hint" id="load-hint" aria-live="polite">Pick at least one screened bag.</p></div>` : ''}
    ${open && confirmed && mismatch ? differenceHtml(trip, mismatch) : ''}
    <div id="onboard-host"><div class="fs-sm fw-semibold">On board: ${trip.bag_ids.length}</div>${onBoardHtml(onBoard, open)}</div>
    ${open ? `<p class="fs-xs muted">The voucher closes the load. Transport and the Airport Coordinator are told what is on board.</p>
    <div class="action-bar">
      <button type="button" class="btn ${confirmed && trip.bag_ids.length ? 'btn-primary' : 'btn-secondary'}" id="issue-voucher" ${trip.bag_ids.length && confirmed && !mismatch ? '' : 'disabled'}>Issue transport voucher (${trip.bag_ids.length})</button>
    </div>` : ''}
    ${cancelledHtml(trip)}
  </div>`;
}

/** Bags that would be left behind, then the seal and the driver. The count is asked for only when the truck was opened again. */
async function askVoucher(trip) {
  // the truck can arrive before screening, so closing early is easy: say what would be left behind
  const toScreen = wh.screeningQueue(S(), user(), { now: Date.now() }).reduce((n, g) => n + g.bags.length, 0);
  const screened = wh.loadingQueue(S(), user(), { now: Date.now() }).waiting;
  const aside = setAsideQueue(S(), user()).filter((r) => r.bag.status !== 'Loaded to Airport Truck').length;
  if (toScreen + screened + aside && !(await confirmDialog({
    title: `Close the load and leave ${toScreen + screened + aside} bag(s) behind?`,
    body: `${toScreen} still to screen, ${screened} screened but not on the truck${aside ? `, ${aside} set aside at screening` : ''}. They will need another airport truck.`,
    confirmLabel: 'Leave them behind',
  }))) return;
  const need = voucherNeeds(trip);
  const driver = S().drivers.find((d) => d.id === trip.driver_id);
  ask({
    title: 'Issue transport voucher',
    submit: 'Issue voucher',
    body: `<p class="fs-sm"><strong>${esc(trip.truck_id)}</strong> · ${trip.bag_ids.length} bag(s) on the list. Close and seal the doors first. The truck cannot be loaded after this.</p>
      ${need.count ? '<div class="field"><label for="v-count">Bags counted on the truck now <span class="req">*</span></label><input id="v-count" name="counted" type="number" min="0" inputmode="numeric" autocomplete="off" /></div>' : ''}
      ${field('sealNo', need.newSeal ? 'New seal number on the door' : 'Seal number on the door', `placeholder="e.g. SEAL-4471" value="${esc(need.seal)}"`)}
      <label class="checkbox-row"><input type="checkbox" name="idChecked" /> <span>I have checked the ID of the driver, <strong>${esc(driver?.name || trip.driver_id)}</strong></span></label>`,
    save: (v) => run((s, c) => issueVoucher(s, trip.id, v, c), (t) => `Transport voucher ${voucherNo(t)} issued. Print it for the driver.`),
    after: draw,
  });
}

function wireVoucher(trip) {
  el.querySelector('#issue-voucher')?.addEventListener('click', () => askVoucher(trip));
  el.querySelector('#print-voucher')?.addEventListener('click', () => printVoucher(S(), trip));
  el.querySelectorAll('[data-print-old]').forEach((b) => b.addEventListener('click', () => printVoucher(S(), trip, trip.cancelled_vouchers[Number(/** @type {HTMLElement} */ (b).dataset.printOld)])));
  el.querySelector('[data-void]')?.addEventListener('click', () => ask({
    title: `Cancel ${voucherNo(trip)}`,
    submit: 'Cancel this voucher',
    body: `<p class="fs-sm">The load opens again and ${esc(trip.truck_id)} cannot leave. Take the paper back from the driver. The cancelled voucher stays in the list.</p>${field('reason', 'Why is it cancelled?')}`,
    save: (v) => run((s, c) => cancelVoucher(s, trip.id, v.reason, c), 'Voucher cancelled. The load is open again.'),
    after: draw,
  }));
  el.querySelectorAll('[data-off]').forEach((b) => b.addEventListener('click', () => run((s, c) => wh.takeOffBag(s, trip.id, /** @type {HTMLElement} */ (b).dataset.off, c),
    (bag) => `${bag.airline_tag_no || bag.id} taken off. It waits for a truck again.`, draw)));
}

function draw() {
  if (!el) return;
  scanner?.destroy(); scanner = null;
  let q; let aside;
  try { q = wh.loadingQueue(S(), user(), { now: Date.now() }); aside = setAsideQueue(S(), user()); } catch (err) {
    el.innerHTML = `<div class="state-block error-state"><p>${esc(err.message)}</p></div>`;
    return;
  }
  const trip = q.trips[0] || null;
  tripId = trip?.status === 'Dispatched' ? trip.id : null;
  // a bag that is no longer waiting (loaded, held) cannot stay ticked
  const waitingIds = new Set(q.groups.flatMap((g) => g.bags.map((b) => b.id)));
  picked = new Set([...picked].filter((id) => waitingIds.has(id)));
  const pickable = !!(trip && trip.status === 'Dispatched' && trip.loading?.truck_scan_at && !trip.loading?.mismatch);

  el.innerHTML = `
    <div class="page-header">
      <div><h1 class="page-title">Loading</h1><p class="page-subtitle" id="waiting-count">${q.waiting} screened bag(s) waiting for the airport</p></div>
      ${vouchersLink('#/loading/vouchers')}
    </div>
    ${trip ? truckHtml(trip) : '<div class="card"><p class="fs-sm">No airport truck here yet. Transport sends one to the screening area — there is nothing to request.</p></div>'}
    ${aside.length ? `<div class="card" id="aside-note" style="margin-block-start:var(--s4)"><p class="fs-sm"><strong>${aside.length} bag(s) set aside at screening, not to be loaded:</strong>
      ${aside.map((r) => `<a class="mono" href="#/screening/${esc(r.bag.id)}">${esc(r.bag.airline_tag_no || r.bag.id)}</a> (${esc(flightLabel(r.flight) || '—')})`).join(' · ')}. They go once they are cleared, or on a later truck.</p></div>` : ''}
    <h2 class="section-title" style="margin-block-start:var(--s6)">Waiting for the airport</h2>
    <div id="waiting-host">${waitingHtml(q.groups, pickable)}</div>`;

  window.lucide?.createIcons?.();
  mountOverflows(el);
  el.querySelectorAll('[data-problem]').forEach((b) => b.addEventListener('click', () => {
    const id = /** @type {HTMLElement} */ (b).dataset.problem;
    run((s, c) => setAside(s, id, c), (bag) => `${bag.airline_tag_no || bag.id} set aside.`, () => navigate(`#/screening/${id}`));
  }));

  if (trip) wireVoucher(trip);
  if (!tripId) return;

  // 1 · the truck's QR (bags are never scanned here)
  const host = el.querySelector('#scanner-host');
  if (host) {
    scanner = createScanner(host, {
      hint: 'Scan the truck QR code',
      onScan: (scan) => {
        const r = runScan((s, c) => wh.scanAirportTruck(s, tripId, scan, c));
        if (r.ok) setTimeout(draw, 400);
        return { ok: r.ok, message: r.message };
      },
    });
  }

  // 2 · pick + count
  const form = /** @type {HTMLFormElement|null} */ (el.querySelector('#load-form'));
  if (form) {
    const counted = /** @type {HTMLInputElement} */ (form.querySelector('#counted'));
    const go = /** @type {HTMLButtonElement} */ (form.querySelector('#load-go'));
    const hint = el.querySelector('#load-hint');
    const room = roomOn(S(), trip);
    const sync = () => {
      const n = picked.size;
      go.disabled = !n || n > room;
      go.textContent = n ? `Load the ${n} picked bag${n === 1 ? '' : 's'}` : 'Load the picked bags';
      if (hint) hint.textContent = n > room ? `There is room for ${room} bag(s) and ${n} are picked. Untick ${n - room}; they go on the next truck.` : !n ? 'Pick at least one screened bag.' : (counted.value === '' ? `Count the bags on the truck and type the number (${n} picked).` : '');
    };
    el.querySelectorAll('[data-pick]').forEach((c) => c.addEventListener('change', () => {
      const box = /** @type {HTMLInputElement} */ (c);
      if (box.checked) picked.add(box.dataset.pick); else picked.delete(box.dataset.pick);
      const flight = box.closest('.card')?.querySelector('[data-pick-flight]');
      if (flight) /** @type {HTMLInputElement} */ (flight).checked = [...box.closest('.card').querySelectorAll('[data-pick]')].every((x) => /** @type {HTMLInputElement} */ (x).checked);
      sync();
    }));
    el.querySelectorAll('[data-pick-flight]').forEach((c) => c.addEventListener('change', () => {
      const box = /** @type {HTMLInputElement} */ (c);
      const ids = String(box.dataset.pickFlight).split(',');
      // A flight bigger than the truck: tick what there is room for. Tapping it again clears them.
      const add = box.checked ? ids.filter((id) => !picked.has(id)).slice(0, Math.max(0, room - picked.size)) : [];
      if (add.length) add.forEach((id) => picked.add(id)); else ids.forEach((id) => picked.delete(id));
      box.closest('.card')?.querySelectorAll('[data-pick]').forEach((x) => { const i = /** @type {HTMLInputElement} */ (x); i.checked = picked.has(i.dataset.pick); });
      box.checked = ids.every((id) => picked.has(id));
      sync();
      const left = ids.length - ids.filter((id) => picked.has(id)).length;
      if (add.length && left && hint) hint.textContent += ` ${left} bag(s) of this flight do not fit and wait for the next truck.`;
    }));
    counted.addEventListener('input', sync);
    sync();
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const r = runScan((s, c) => wh.loadBagsOntoTruck(s, tripId, { bagIds: [...picked], counted: counted.value }, c));
      toast(r.message, r.ok ? 'success' : 'error');
      if (r.ok) picked = new Set();
      draw();
    });
  }
  el.querySelector('#back-to-count')?.addEventListener('click', () => {
    ticked = new Set();
    run((st) => { const t = st.trips.find((x) => x.id === tripId); if (t?.loading) t.loading.mismatch = null; }, null, draw);
  });

  // 3 · find the difference: tick what really is on the truck
  const loadTicked = /** @type {HTMLButtonElement|null} */ (el.querySelector('#load-ticked'));
  if (loadTicked) {
    const need = trip.loading.mismatch.counted;
    const syncTicks = () => {
      const n = ticked.size;
      loadTicked.disabled = n !== need;
      loadTicked.textContent = n ? `Load the ${n} ticked bag${n === 1 ? '' : 's'}` : 'Load the ticked bags';
      const hint = el.querySelector('#tick-hint');
      if (hint) hint.textContent = n === need ? '' : `Tick exactly ${need} (${n} ticked).`;
    };
    el.querySelectorAll('[data-tick]').forEach((c) => c.addEventListener('change', () => {
      const box = /** @type {HTMLInputElement} */ (c);
      if (box.checked) ticked.add(box.dataset.tick); else ticked.delete(box.dataset.tick);
      syncTicks();
    }));
    syncTicks();
    loadTicked.addEventListener('click', () => {
      const r = runScan((s, c) => wh.loadCheckedBags(s, tripId, { bagIds: [...ticked] }, c));
      toast(r.message, r.ok ? 'success' : 'error');
      if (r.ok) { ticked = new Set(); picked = new Set(); }
      draw();
    });
  }
}
