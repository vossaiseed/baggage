/**
 * The printed Transport voucher, one A4 paper for the Warehouse and Transport apps. Built off-screen from the saved
 * copy, shown only to the printer, then removed. The browser writes the voucher number and "Page 2 of 3" on each page.
 */
import { esc, fmtDateTime, fmtWeight } from './format.js';
import { signaturesHtml } from './sgsSignature.js';
import { voucherNo } from '../transportVoucher.js';
import { flightLabel } from '../flight.js';

const CSS = (no) => `
  #voucher-print{display:none}
  @page{size:A4;margin:14mm 12mm;@bottom-left{content:"Transport voucher ${no}";font:9pt sans-serif}@bottom-right{content:"Page " counter(page) " of " counter(pages);font:9pt sans-serif}}
  @media print{
    body>*:not(#voucher-print){display:none!important}
    #voucher-print,#voucher-print *{visibility:visible}
    #voucher-print{display:block;position:relative;color:#000;background:#fff;font:10.5pt/1.45 "Plus Jakarta Sans",sans-serif}
    #voucher-print h1{font-size:20pt;margin:0;color:#000}
    #voucher-print h2{font-size:12pt;margin:6mm 0 2mm;color:#000}
    #voucher-print .v-head{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #000;padding-bottom:3mm}
    #voucher-print .v-no{font:700 18pt monospace}
    #voucher-print table{width:100%;border-collapse:collapse;margin:3mm 0 0}
    #voucher-print th,#voucher-print td{border:1px solid #777;padding:1.6mm 2.4mm;text-align:start;vertical-align:top;color:#000;background:#fff;font-size:10pt}
    #voucher-print th{font-weight:700;width:auto}
    #voucher-print .n{text-align:end}
    #voucher-print .v-tags{columns:4;font:10pt monospace;line-height:1.7}
    #voucher-print .v-tags span{display:block;break-inside:avoid}
    #voucher-print .v-sign{display:grid;grid-template-columns:repeat(3,1fr);gap:6mm;margin-top:8mm;break-inside:avoid}
    #voucher-print .v-sign div{border-top:1px solid #000;margin-top:14mm;padding-top:1.5mm;font-size:9pt}
    #voucher-print .v-cancelled{position:fixed;inset:40% 0 auto;text-align:center;font:800 64pt sans-serif;color:#c00;opacity:.35;transform:rotate(-24deg)}
  }`;

/** @param {any} trip @param {any} [voucher] @param {{at:string,text:string,seal:string|null}[]} [changes] from `roadChanges` @returns {string} */
export function voucherHtml(trip, voucher = trip.transport_voucher, changes = []) {
  const v = voucher;
  const no = voucherNo(trip, v);
  const row = (a, b, c, d) => `<tr><th>${a}</th><td>${b}</td><th>${c}</th><td>${d}</td></tr>`;
  const refused = (trip.sgs_refused || []).filter((r) => !r.cleared_at);
  const signed = !v.cancelled_at && trip.sgs_signatures?.length ? `<h2>Signed by SGS</h2>${signaturesHtml(trip, { photo: false })}${refused.length ? `<p>Refused by SGS: ${refused.map((r) => `${esc(r.tag)} (${esc(r.reason)})`).join(', ')}</p>` : ''}` : '';
  const or = (x) => esc(x || '—');
  return `${v.cancelled_at ? '<div class="v-cancelled">CANCELLED</div>' : ''}
    <div class="v-head"><div><strong>Check In · Hajj Baggage Logistics</strong><h1>Transport voucher</h1></div><div class="v-no">${esc(no)}</div></div>
    ${v.cancelled_at ? `<p><strong>Cancelled ${esc(fmtDateTime(v.cancelled_at))}: ${esc(v.cancel_reason)}</strong></p>` : ''}
    ${changes.map((c) => `<p><strong>${esc(fmtDateTime(c.at))}: ${esc(c.text)}${c.seal ? ` New seal ${esc(c.seal)}.` : ''}</strong></p>`).join('')}
    <table>
      ${row('From', or(v.warehouse.name), 'To', or([v.airport.name, v.airport.code && `(${v.airport.code})`].filter(Boolean).join(' ')))}
      ${row('Truck', or(v.truck.id), 'Plate number', or(v.truck.plate_no))}
      ${row('Driver', or(v.driver.name), 'Licence number', or(v.driver.license_no))}
      ${row('Driver\'s phone', or(v.driver.phone), 'Seal number', `<strong>${or(v.seal_no)}</strong>`)}
      ${row('Issued by', or(v.issued_by_name), 'Issued', `${esc(fmtDateTime(v.issued_at))} (Riyadh)`)}
    </table>
    <table><thead><tr><th>Flight</th><th>Baggage cut-off</th><th class="n">Bags</th><th class="n">Weight</th></tr></thead>
      <tbody>${v.flights.map((f) => `<tr><td>${or(flightLabel(f))}</td><td>${f.cut_off_at ? esc(fmtDateTime(f.cut_off_at)) : '—'}</td><td class="n">${f.bags.length}</td><td class="n">${esc(fmtWeight(f.weight_kg))}</td></tr>`).join('')}
      <tr><th>Total</th><td></td><th class="n">${v.bag_count}</th><th class="n">${esc(fmtWeight(v.weight_kg))}</th></tr></tbody></table>
    <p>Weights are from check-in.${v.not_weighed ? ` ${v.not_weighed} bag(s) not weighed.` : ''}</p>
    <div class="v-sign"><div>Warehouse: name, signature</div><div>Driver: name, signature</div>${signed ? '' : '<div>SGS officer: name, signature, time</div>'}</div>
    ${signed}
    ${v.flights.map((f) => `<h2>${or(flightLabel(f))}: ${f.bags.length} airline tag(s)</h2><div class="v-tags">${f.bags.map((b) => `<span>${or(b.tag)}</span>`).join('')}</div>`).join('')}`;
}

/** @param {any} trip @param {any} [voucher] a cancelled one prints with CANCELLED across it @param {any[]} [changes] from `roadChanges` */
export function printVoucher(trip, voucher = trip.transport_voucher, changes = []) {
  document.getElementById('voucher-print')?.remove();
  const root = document.createElement('div');
  root.id = 'voucher-print';
  root.innerHTML = `<style>${CSS(esc(voucherNo(trip, voucher)))}</style>${voucherHtml(trip, voucher, changes)}`;
  document.body.appendChild(root);
  const cleanup = () => { root.remove(); window.removeEventListener('afterprint', cleanup); };
  window.addEventListener('afterprint', cleanup);
  setTimeout(() => window.print(), 100);
}
