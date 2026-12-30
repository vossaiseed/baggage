/**
 * Prints the paper a tester scans, one PDF per test set, into docs/test-data/printouts/:
 *
 *     node docs/test-data/print-documents.mjs            every set, and the truck codes
 *     node docs/test-data/print-documents.mjs trucks     only one of them
 *     node docs/test-data/print-documents.mjs --check    also read every code back, with the scanner library the apps use
 *
 * Per traveler: an ID card (QR), the boarding pass (Code 128) and the bag tags (ITF), with the numbers in that set's CSV
 * files. No dates are printed, so running generate.py again does not make the paper wrong.
 * Everything is made up and every piece says TEST ONLY: no real card, airline or authority design is copied.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { parseCsv } from '../../shared/tags/csv.js';
import { BASE_TRUCKS } from '../../shared/seed/baseAccounts.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'printouts');
const VENDOR = join(HERE, '../../shared/vendor');
const args = process.argv.slice(2);
const check = args.includes('--check');
const only = args.filter((a) => !a.startsWith('--'));
const sets = readdirSync(HERE, { withFileTypes: true }).filter((d) => d.isDirectory() && !['edge', 'printouts'].includes(d.name)).map((d) => d.name);

const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Everyone in a set with their numbers, from its good files (the ones made to be refused are left out). */
function people(set) {
  const files = ['', 'three-files'].flatMap((sub) => {
    const dir = join(HERE, set, sub);
    return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.csv') && !/refused|wrong|cases/.test(f)).sort().map((f) => join(dir, f)) : [];
  });
  const read = files.map((f) => ({ own: /-(sv|ga)-/.exec(f)?.[1]?.toUpperCase(), ...parseCsv(readFileSync(f, 'utf8')) }));
  const all = [];
  const find = (c) => all.find((p) => c.passport && p.passport === c.passport) || all.find((p) => c.name && p.name.toLowerCase() === c.name.toLowerCase());
  for (const { header, rows } of read.filter((r) => r.header.includes('nusuk_id'))) {
    for (const { cells: c } of rows) if (header.includes('building') && c.nusuk_id && !find(c)) all.push({ ...c, tags: [] });
  }
  for (const { header, rows, own } of read.filter((r) => r.header.includes('booking_ref') && r.header.includes('name'))) {
    if (header.includes('nusuk_id')) continue;
    for (const { cells: c } of rows) {
      if (own && !c.flight.startsWith(own)) continue; // another airline's line: refused
      let p = find(c);
      if (!p) all.push(p = { ...c, tags: [] });
      p.booking_ref ||= c.booking_ref;
      p.boarding_pass_no ||= c.boarding_pass_no;
    }
  }
  for (const { rows, own } of read.filter((r) => r.header.includes('tag_no'))) {
    for (const { cells: c } of rows) {
      const p = all.find((x) => x.booking_ref === c.booking_ref);
      if (!p || !/^\d{10}$/.test(c.tag_no) || (own && !c.flight.startsWith(own))) continue;
      if (!p.tags.some((t) => t.no === c.tag_no)) p.tags.push({ no: c.tag_no, flight: c.flight });
    }
  }
  return all;
}

const TEST = '<span class="test">TEST ONLY · not a real document</span>';
const code = (kind, value) => `<div class="code" data-kind="${kind}" data-value="${esc(value)}"></div>`;
const strip = (p) => `<section class="strip">
  <div class="piece"><h2>ID card${p.nusuk_id ? '' : ' — none'}</h2><div class="side">${p.nusuk_id ? code('qr', p.nusuk_id) : ''}<div><b>${esc(p.name)}</b>
    <span>Nusuk ID</span><i>${esc(p.nusuk_id || 'not in Nusuk')}</i><span>Passport</span><i>${esc(p.passport)}</i><span>${esc([p.building, p.flat_no && `flat ${p.flat_no}`].filter(Boolean).join(', '))}</span></div></div>${TEST}</div>
  <div class="piece"><h2>Boarding pass${p.boarding_pass_no ? '' : ' — none'}</h2><b>${esc(p.name)}</b><span>${esc(p.flight)} · booking ${esc(p.booking_ref || '—')}</span>
    ${p.boarding_pass_no ? code('pass', p.boarding_pass_no) : '<span>The airline gave no boarding pass.</span>'}${TEST}</div>
  <div class="tags">${p.tags.map((t) => `<div class="piece tag"><h2>Bag tag · ${esc(t.flight)}</h2>${code('tag', t.no)}<span>${esc(p.name)}</span>${TEST}</div>`).join('') || '<span>No bag tag in the airline’s file.</span>'}</div>
</section>`;

const CSS = `@page{size:A4;margin:10mm}*{box-sizing:border-box}body{font:11px/1.35 "Noto Sans",Arial,sans-serif;color:#111;margin:0}
h1{font-size:17px;margin:0 0 2px}p{margin:0 0 8px}h2{font-size:10px;text-transform:uppercase;letter-spacing:.05em;margin:0 0 4px;color:#444}
.strip{break-inside:avoid;display:grid;grid-template-columns:1fr 1fr;gap:3mm;padding:0 0 5mm;margin:0 0 5mm;border-bottom:1px solid #999}
.piece{border:1px dashed #777;border-radius:2mm;padding:3mm;background:#fff}.piece b,.piece span,.piece i{display:block}.piece b{font-size:14px}.piece i{font:600 13px "Noto Sans Mono",monospace}
.side{display:flex;gap:4mm}.tags{grid-column:1/-1;display:grid;grid-template-columns:repeat(3,1fr);gap:3mm}.code{background:#fff}.code[data-kind=qr]{padding:3mm}.code svg{display:block;max-width:100%}.code img{width:27mm;height:27mm}
.piece .test{margin-top:2mm;font-size:8px;color:#b00020}.trucks{display:grid;grid-template-columns:1fr 1fr;gap:6mm}.trucks .piece{text-align:center;break-inside:avoid}.trucks .code img{width:60mm;height:60mm;margin:auto}.trucks b{font-size:26px}`;

const browser = await chromium.launch({ channel: 'chrome' });
let bad = 0;
async function print(name, title, note, body) {
  const page = await browser.newPage({ deviceScaleFactor: 4 }); // about print sharpness, for --check
  await page.setContent(`<!doctype html><html lang="en"><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style><h1>${esc(title)}</h1><p>${esc(note)}</p>${body}`);
  for (const lib of ['qrcode.min.js', 'JsBarcode.all.min.js', 'html5-qrcode.min.js']) await page.addScriptTag({ path: join(VENDOR, lib) });
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    for (const n of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.code'))) {
      const { kind, value } = n.dataset;
      if (kind === 'qr') { new w.QRCode(n, { text: value, width: 252, height: 252, correctLevel: w.QRCode.CorrectLevel.M }); continue; }
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      n.appendChild(svg);
      w.JsBarcode(svg, value, { format: kind === 'tag' ? 'ITF' : 'CODE128', width: kind === 'tag' ? 2 : 1.6, height: 60, margin: 8, marginLeft: 26, marginRight: 26, fontSize: 16 });
    }
  });
  await page.waitForFunction(() => [...document.querySelectorAll('.code img')].every((i) => /** @type {HTMLImageElement} */ (i).complete && /** @type {HTMLImageElement} */ (i).src));
  mkdirSync(OUT, { recursive: true });
  await page.pdf({ path: join(OUT, `${name}.pdf`), format: 'A4', preferCSSPageSize: true, printBackground: true });
  const codes = await page.locator('.code').count();
  if (check) bad += await readBack(page, name);
  await page.close();
  console.log(`${name}.pdf: ${codes} code(s)${check ? ', read back' : ''}`);
}

/** Take a picture of each code and read it with html5-qrcode, as the apps' camera does. @returns how many were not read right */
async function readBack(page, name) {
  await page.evaluate(() => { const d = document.createElement('div'); d.id = 'reader'; document.body.appendChild(d); });
  let wrong = 0;
  for (const el of await page.locator('.code').all()) {
    const want = await el.getAttribute('data-value');
    const png = (await el.screenshot()).toString('base64');
    const got = await page.evaluate(async (b64) => {
      const w = /** @type {any} */ (window);
      const F = w.Html5QrcodeSupportedFormats;
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const reader = new w.Html5Qrcode('reader', { verbose: false, formatsToSupport: [F.ITF, F.CODE_128, F.QR_CODE] });
      for (const size of [1, 0.75, 0.5]) { // a camera also sees it from more than one distance
        const c = Object.assign(document.createElement('canvas'), { width: image.width * size, height: image.height * size });
        c.getContext('2d').drawImage(image, 0, 0, c.width, c.height);
        const file = new File([await new Promise((done) => { c.toBlob(done); })], 'code.png', { type: 'image/png' });
        try { return await reader.scanFile(file, false); } catch { /* next size */ }
      }
      return 'not read';
    }, png);
    if (got !== want) { wrong += 1; console.error(`${name}: ${want} → ${got}`); }
  }
  return wrong;
}

for (const set of sets.filter((s) => !only.length || only.includes(s))) {
  const who = people(set);
  await print(set, `Test documents — ${set}`, `${who.length} travelers. Print at 100 %, one piece per dashed box. Scan these at the door: ID card, then boarding pass, then each bag's tag.`, who.map(strip).join(''));
}
if (!only.length || only.includes('trucks')) {
  const card = (id, note) => `<div class="piece">${code('qr', id)}<b>${esc(id)}</b><span>${esc(note)}</span>${TEST}</div>`;
  await print('trucks', 'Test documents — truck codes', 'The three trucks every empty start has, and one that does not exist (to see it refused).',
    `<div class="trucks">${BASE_TRUCKS.map((t) => card(t.id, t.plate_no)).join('')}${card('TRK-999', 'No such truck: must be refused')}</div>`);
}
await browser.close();
if (bad) { console.error(`${bad} code(s) could not be read back`); process.exitCode = 1; }
