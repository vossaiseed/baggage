/**
 * The printed Transport voucher: the owner's own A4 form in Arabic and English (docs/printed-documents-plan.md §3),
 * filled in from the saved copy, with the airline tags on the next page. Built off-screen, shown only to the printer,
 * then removed. Colours and paper size are fixed: it is a paper, not a screen, so it ignores the theme.
 */
import { esc, fmtDate, fmtDateTime, fmtTime, fmtWeight } from './format.js';
import { signaturesHtml } from './sgsSignature.js';
import { paperNotes, voucherNo } from '../transportVoucher.js';
import { flightLabel } from '../flight.js';
import { airportLabel } from '../airports.js';
import { COMPANY } from '../company.js';

const font = (file) => new URL(`../vendor/plex-arabic/${file}.woff2`, import.meta.url).href;
const face = (weight) => `
  @font-face{font-family:"Voucher";font-weight:${weight};src:url("${font(`latin-${weight}`)}") format("woff2")}
  @font-face{font-family:"Voucher";font-weight:${weight};src:url("${font(`arabic-${weight}`)}") format("woff2");unicode-range:U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFC}`;

const CSS = (no) => `${face(400)}${face(700)}
  #voucher-print{display:none}
  @page{size:A4;margin:9mm 12mm 13mm;@bottom-left{content:"Transport voucher ${no}";font:8pt sans-serif}@bottom-right{content:"Sheet " counter(page) " of " counter(pages);font:8pt sans-serif}}
  @media print{
    body>*:not(#voucher-print){display:none!important}
    html,body{background:#fff!important;margin:0!important;padding:0!important}
    #voucher-print,#voucher-print *{visibility:visible;box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    #voucher-print{display:block;color:#0b3b40;background:#fff;font:10.5pt/1.35 "Voucher",sans-serif;direction:ltr}
    #voucher-print h1,#voucher-print h2,#voucher-print p{margin:0;color:inherit;font-family:inherit;letter-spacing:0}
    #voucher-print .v-form{display:flex;flex-direction:column;gap:2.6mm;min-height:270mm;break-after:page}
    #voucher-print .v-copy+.v-copy{break-before:page}
    #voucher-print .v-head{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;padding-bottom:2mm;border-bottom:.6mm solid #9acd32}
    #voucher-print .v-qr{width:20mm;height:20mm}
    #voucher-print .v-qr canvas,#voucher-print .v-qr img{width:20mm!important;height:20mm!important}
    #voucher-print .v-title{text-align:center}
    #voucher-print .v-title .ar{font-size:23pt;line-height:1.2}
    #voucher-print h1{font-size:15pt;font-weight:700}
    #voucher-print .v-logo{width:54mm;justify-self:end}
    #voucher-print .ar{font-weight:700;direction:rtl;unicode-bidi:isolate}
    #voucher-print .v-no,#voucher-print .v-box{border:.35mm solid #0b3b40;border-radius:1.6mm;overflow:hidden;break-inside:avoid}
    #voucher-print .v-no{display:flex;justify-content:space-between;align-items:center;padding:1.8mm 4mm;font-size:12pt}
    #voucher-print .v-no strong{font-size:16pt}
    #voucher-print .v-bar{display:flex;background:#0b3b40;color:#fff}
    #voucher-print .v-bar span{flex:1;text-align:center;padding:1.1mm 2mm}
    #voucher-print .v-bar b{background:#9acd32;color:#0b3b40;padding:1.1mm 4.2mm}
    #voucher-print .v-body{display:grid;grid-template-columns:1fr 1fr;gap:0 6mm;padding:1.5mm 4mm 2.5mm}
    #voucher-print .v-f{display:flex;align-items:flex-end;gap:2mm;min-height:8.6mm;font-size:9.5pt;white-space:nowrap}
    #voucher-print .v-f.wide{grid-column:1/-1}
    #voucher-print .v-f i{flex:1;min-width:0;border-bottom:.25mm solid #6d8789;font-style:normal;font-weight:700;font-size:10.5pt;color:#000;text-align:center;white-space:normal;line-height:1.2;padding-bottom:.4mm}
    #voucher-print .v-row{display:grid;grid-template-columns:2fr 3fr;gap:4mm}
    #voucher-print .v-box.seal{border-color:#9acd32;border-width:.6mm}
    #voucher-print .v-box.seal .v-body,#voucher-print .v-receiver{background:#f3f7e4}
    #voucher-print .v-one{grid-template-columns:1fr}
    #voucher-print table{width:100%;border-collapse:collapse;margin:0}
    #voucher-print th,#voucher-print td{border:.2mm solid #6d8789;padding:1.1mm 2mm;text-align:start;vertical-align:top;color:#000;background:#fff;font-size:9.5pt;font-weight:400}
    #voucher-print th{font-weight:700;color:#0b3b40}
    #voucher-print .n{text-align:end}
    #voucher-print .v-signs{display:grid;grid-template-columns:repeat(3,1fr)}
    #voucher-print .v-signs>div{padding:1.5mm 3mm 2.5mm;border-inline-start:.2mm solid #6d8789}
    #voucher-print .v-signs>div:first-child{border:0}
    #voucher-print .v-who{text-align:center;font-size:9.5pt}
    #voucher-print .v-signs .v-f:last-child{min-height:12mm}
    #voucher-print .v-receiver{border-top:.2mm solid #6d8789;padding:1.5mm 4mm 2.5mm}
    #voucher-print .v-receiver .v-f{min-height:13mm}
    #voucher-print .v-signed>div{display:flex;align-items:center;gap:3mm}
    #voucher-print .v-signed img{height:12mm!important;max-width:45mm!important}
    #voucher-print .v-signed{display:flex;flex-wrap:wrap;gap:1mm 8mm;color:#000;font-size:9pt}
    #voucher-print .v-foot{display:flex;justify-content:space-between;align-items:center;gap:5mm;margin-top:auto;padding-top:2mm;border-top:.8mm solid #0b3b40;font-size:8pt}
    #voucher-print .v-foot .v-kind{border:.35mm solid #0b3b40;border-radius:1.6mm;padding:1.2mm 4mm;text-align:center;white-space:nowrap}
    #voucher-print .v-foot .v-addr{text-align:right}
    #voucher-print .v-note{color:#000;font-weight:700;font-size:9pt;line-height:1.25}
    #voucher-print .v-notes:empty{display:none}
    #voucher-print .v-list{color:#000}
    #voucher-print .v-list h2{font-size:12pt;font-weight:700;margin:4mm 0 2mm;color:#0b3b40}
    #voucher-print .v-list p{margin:2mm 0}
    #voucher-print .v-tags{columns:4;font:10pt monospace;line-height:1.7}
    #voucher-print .v-tags span{display:block;break-inside:avoid}
    #voucher-print .v-cancelled{position:fixed;inset:40% 0 auto;text-align:center;font:800 64pt sans-serif;color:#c00;opacity:.35;transform:rotate(-24deg)}
  }`;

const ar = (text) => `<span class="ar" lang="ar">${text}</span>`;
/** One line of the form: English, the value on the line, Arabic. An unknown value leaves the line empty to write on. */
const field = (en, arabic, value, cls = '') => `<div class="v-f ${cls}"><span>${en}</span><i>${esc(value || '')}</i>${ar(arabic)}</div>`;
const bar = (no, en, arabic) => `<div class="v-bar"><span>${en} &nbsp; ${ar(arabic)}</span>${no ? `<b>${no}</b>` : ''}</div>`;
const time = (at) => (at ? fmtDateTime(at) : '');

/** Section 02. One flight fills the form's own lines; a truck with several gets one table row each. */
function flightsHtml(flights, origin) {
  if (flights.length === 1) {
    const [f] = flights;
    return `<div class="v-body">
      ${field('Flight date', 'تاريخ الرحلة', f.flight_date && fmtDate(f.flight_date))}${field('Flight No.', 'رقم الرحلة', f.code)}
      ${field('Departure time', 'وقت المغادرة', time(f.departure_at), 'wide')}
      ${field('Destination', 'الوجهة', airportLabel(f.destination))}${field('Origin', 'جهة القدوم', airportLabel(origin))}</div>`;
  }
  const head = [['Flight No.', 'رقم الرحلة'], ['Flight date', 'تاريخ الرحلة'], ['Departure', 'المغادرة'], ['Origin', 'جهة القدوم'], ['Destination', 'الوجهة'], ['Pcs', 'القطع']];
  return `<table><thead><tr>${head.map(([en, a]) => `<th>${en}<br>${ar(a)}</th>`).join('')}</tr></thead><tbody>${flights.map((f) => `<tr>
    <td><strong>${esc(f.code || '')}</strong></td><td>${f.flight_date ? esc(fmtDate(f.flight_date)) : ''}</td><td>${f.departure_at ? esc(fmtTime(f.departure_at)) : ''}</td>
    <td>${esc(airportLabel(origin))}</td><td>${esc(airportLabel(f.destination))}</td><td class="n">${f.bags.length}</td></tr>`).join('')}</tbody></table>`;
}

const signBox = (en, arabic, name) => `<div><div class="v-who">${en} &nbsp; ${ar(arabic)}</div>${field('Name', 'الاسم', name)}${field('Signature', 'التوقيع', '')}</div>`;

/** Which paper this is. The original stays with the company, the other goes with whoever takes the bags. */
export const COPIES = Object.freeze({
  original: ['Original (White): Rabel International file', 'الأصل (أبيض): ملف ربل الدولية'],
  receiver: ['Copy: receiver', 'نسخة: المستلم'],
});

/**
 * @param {any} trip @param {any} [voucher]
 * @param {Partial<ReturnType<typeof paperNotes>>} [notes] from `paperNotes`
 * @param {keyof typeof COPIES} [copy]
 * @returns {string} one copy: the form, then the airline tags
 */
export function voucherHtml(trip, voucher = trip.transport_voucher, notes = {}, copy = 'original') {
  const v = voucher;
  const no = voucherNo(trip, v);
  const { changes = [], departures = [], coordinator = '' } = notes;
  const live = !v.cancelled_at;
  const signed = live && trip.sgs_signatures?.length;
  const refused = live ? (trip.sgs_refused || []).filter((r) => !r.cleared_at) : [];
  const or = (x) => esc(x || '—');
  const [kind, kindAr] = COPIES[copy];
  return `<section class="v-copy">
  <div class="v-form">
    ${live ? '' : '<div class="v-cancelled">CANCELLED</div>'}
    <div class="v-head"><div class="v-qr" data-qr></div><div class="v-title"><div class="ar" lang="ar">سند نقل</div><h1>Transport Voucher</h1></div>
      <img class="v-logo" src="${esc(COMPANY.logo)}" alt="${esc(COMPANY.name)}" /></div>
    <div class="v-no"><span>Voucher No.</span><strong>${esc(no)}</strong>${ar('رقم السند')}</div>
    <div class="v-notes">${live ? '' : `<p class="v-note">Cancelled ${esc(fmtDateTime(v.cancelled_at))}: ${esc(v.cancel_reason)}</p>`}${changes.map((c) => `<p class="v-note">${esc(fmtDateTime(c.at))}: ${esc(c.text)}${c.seal ? ` New seal ${esc(c.seal)}.` : ''}</p>`).join('')}${departures.map((d) => `<p class="v-note">Departure of ${esc(d.flight)} is now ${esc(fmtDateTime(d.at))}.</p>`).join('')}</div>
    <div class="v-box">${bar('01', 'Truck &amp; driver', 'بيانات الشاحنة والسائق')}<div class="v-body">
      ${field('Driver name', 'اسم السائق', v.driver.name, 'wide')}${field('Driver mobile', 'جوال السائق', v.driver.phone, 'wide')}
      ${field('Truck size', 'حجم الشاحنة', v.truck.capacity_bags ? `${v.truck.capacity_bags} bags` : '')}${field('Truck No.', 'رقم الشاحنة', [v.truck.plate_no, v.truck.plate_no !== v.truck.id && `(${v.truck.id})`].filter(Boolean).join(' '))}</div></div>
    <div class="v-box">${bar('02', 'Flight details', 'بيانات الرحلة')}${flightsHtml(v.flights, v.airport.code)}</div>
    <div class="v-box">${bar('03', 'Loading &amp; offloading', 'التحميل والتنزيل')}<div class="v-body">
      ${field('Loading from', 'موقع التحميل', v.warehouse.name, 'wide')}${field('Offloading at', 'موقع التنزيل', [v.airport.name, v.airport.code && `(${v.airport.code})`].filter(Boolean).join(' '), 'wide')}
      ${field('Offloading time', 'وقت التنزيل', live ? time(trip.offload?.completed_at) : '')}${field('Loading time', 'وقت التحميل', time(v.issued_at))}</div></div>
    <div class="v-row">
      <div class="v-box">${bar('', 'Pieces', 'القطع')}<div class="v-body v-one">${field('Total pcs', 'إجمالي القطع', String(v.bag_count))}</div></div>
      <div class="v-box seal">${bar('04', 'Security seal', 'القفل الأمني')}<div class="v-body v-one">${field('Security seal No.', 'رقم القفل الأمني', v.seal_no)}</div></div></div>
    <div class="v-box">${bar('05', 'Approval &amp; receipt', 'الاعتماد والاستلام')}
      <div class="v-signs">${signBox('Airport Duty Mng.', 'مدير مناوبة المطار', coordinator)}${signBox('Transport Manager', 'مدير النقل', v.transport_manager)}${signBox('Loading supervisor', 'مشرف التحميل', v.issued_by_name)}</div>
      <div class="v-receiver"><div class="v-who">Receiver Name &amp; Signature &nbsp; ${ar('اسم المستلم وتوقيعه')}</div>
        ${signed ? `<div class="v-signed">${signaturesHtml(trip, { photo: false })}</div>` : `<div class="v-body" style="padding:0">${field('Signature', 'التوقيع', '')}${field('Name', 'الاسم', '')}</div>`}</div></div>
    <div class="v-foot"><div class="v-kind">${ar(kindAr)}<br>${esc(kind)}</div>
      <div class="v-addr">${ar(COMPANY.addressAr)}<br>${esc(COMPANY.address)}<br><strong>${esc(COMPANY.phone)}</strong> | ${esc(COMPANY.email)} | ${esc(COMPANY.web)}</div></div>
  </div>
  <div class="v-list">
    <h2>Transport voucher ${esc(no)}: airline tags</h2>
    <p>Issued ${esc(fmtDateTime(v.issued_at))} (Riyadh) by ${or(v.issued_by_name)}. Driver's licence ${or(v.driver.license_no)}.</p>
    <table><thead><tr><th>Flight</th><th>Baggage cut-off</th><th class="n">Bags</th><th class="n">Weight</th></tr></thead>
      <tbody>${v.flights.map((f) => `<tr><td>${or(flightLabel(f))}</td><td>${f.cut_off_at ? esc(fmtDateTime(f.cut_off_at)) : '—'}</td><td class="n">${f.bags.length}</td><td class="n">${esc(fmtWeight(f.weight_kg))}</td></tr>`).join('')}
      <tr><th>Total</th><td></td><th class="n">${v.bag_count}</th><th class="n">${esc(fmtWeight(v.weight_kg))}</th></tr></tbody></table>
    <p>Weights are from check-in.${v.not_weighed ? ` ${v.not_weighed} bag(s) not weighed.` : ''}</p>
    ${refused.length ? `<p><strong>Refused by SGS: ${refused.map((r) => `${esc(r.tag)} (${esc(r.reason)})`).join(', ')}</strong></p>` : ''}
    ${v.flights.map((f) => `<h2>${or(flightLabel(f))}: ${f.bags.length} airline tag(s)</h2><div class="v-tags">${f.bags.map((b) => `<span>${or(b.tag)}</span>`).join('')}</div>`).join('')}
  </div></section>`;
}

/** The fonts and pictures must be there before the print window opens; a slow one is not waited for longer than this. */
const READY_MS = 1500;

/**
 * Two copies, the company's and the receiver's; a cancelled one is only for the file, so one, with CANCELLED across it.
 * @param {any} state @param {any} trip @param {any} [voucher]
 */
export function printVoucher(state, trip, voucher = trip.transport_voucher) {
  document.getElementById('voucher-print')?.remove();
  const no = voucherNo(trip, voucher);
  const notes = paperNotes(state, trip, voucher);
  const root = document.createElement('div');
  root.id = 'voucher-print';
  root.innerHTML = `<style>${CSS(esc(no))}</style>${(voucher.cancelled_at ? ['original'] : ['original', 'receiver']).map((copy) => voucherHtml(trip, voucher, notes, /** @type {any} */ (copy))).join('')}`;
  document.body.appendChild(root);
  // The code holds the voucher number and nothing else. No step in the app asks for it to be scanned.
  const QRCode = /** @type {any} */ (window).QRCode;
  if (QRCode) root.querySelectorAll('[data-qr]').forEach((el) => new QRCode(el, { text: no, width: 160, height: 160, colorDark: '#0b3b40' }));
  const cleanup = () => { root.remove(); window.removeEventListener('afterprint', cleanup); };
  window.addEventListener('afterprint', cleanup);
  const ready = Promise.allSettled([
    ...['400', '700'].flatMap((w) => [document.fonts.load(`${w} 12px Voucher`, 'A'), document.fonts.load(`${w} 12px Voucher`, 'س')]),
    ...Array.from(root.querySelectorAll('img[src]')).map((img) => /** @type {HTMLImageElement} */ (img).decode()),
  ]);
  Promise.race([ready, new Promise((done) => { setTimeout(done, READY_MS); })]).then(() => { if (root.isConnected) window.print(); });
}
