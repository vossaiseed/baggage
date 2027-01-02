/**
 * Make the PDF copies of the two role guides from their Markdown (`npm run guides:pdf`), with the Chrome already
 * installed. It reads only the Markdown those guides use: headings, tables, lists, quotes, code, bold, italic, links.
 */
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const GUIDES = [['docs/testing-guide-by-role', 'Check In — Testing guide by role'], ['docs/workflow-guide-by-role', 'Check In — Workflow guide by role']];
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

/** Code first, so nothing inside it is read as bold or a link. */
function inline(text) {
  const code = [];
  return esc(text.replace(/`([^`]+)`/g, (_, c) => `\uE000${code.push(c) - 1}\uE000`))
    .replace(/\\\|/g, '|')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?![*\w])/g, '$1<em>$2</em>')
    .replace(/\uE000(\d+)\uE000/g, (_, i) => `<code>${esc(code[Number(i)].replace(/\\\|/g, '|'))}</code>`);
}
/** Cells of a table row; a | inside `code` or written \| does not split. */
const cells = (line) => (line.trim().replace(/^\||\|$/g, '').match(/(?:`[^`]*`|\\\||[^|])+|(?<=\|)(?=\|)/g) || []).map((c) => inline(c.trim()));
const ITEM = /^(\s*)([-*]|\d+\.)\s+(.*)$/;
const TABLE = /^\s*\|/;
const BLOCK = (l) => !l.trim() || /^#{1,6} /.test(l) || TABLE.test(l) || ITEM.test(l) || /^\s*```/.test(l) || /^>/.test(l) || /^---+\s*$/.test(l);

export function toHtml(md) {
  const lines = md.split('\n');
  const out = [];
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    const h = l.match(/^(#{1,6}) (.*)$/);
    if (h) { out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); i++; continue; }
    if (/^---+\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
    if (/^\s*```/.test(l)) {
      const body = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) body.push(lines[i]);
      i++; out.push(`<pre>${esc(body.join('\n'))}</pre>`); continue;
    }
    if (/^>/.test(l)) {
      const body = [];
      for (; i < lines.length && /^>/.test(lines[i]); i++) body.push(lines[i].replace(/^> ?/, ''));
      out.push(`<blockquote>${toHtml(body.join('\n'))}</blockquote>`); continue;
    }
    if (TABLE.test(l)) {
      const rows = [];
      for (; i < lines.length && TABLE.test(lines[i]); i++) rows.push(lines[i]);
      const body = rows.filter((r) => !/^[\s|:-]+$/.test(r)).map(cells);
      out.push(`<table><thead><tr>${body[0].map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${body.slice(1).map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`); continue;
    }
    const first = l.match(ITEM);
    if (first) {
      const indent = first[1].length;
      const tag = /\d/.test(first[2]) ? 'ol' : 'ul';
      const items = [];
      // An item owns every following line that is indented deeper than its marker, tables and lists included.
      while (i < lines.length) {
        const m = lines[i].match(ITEM);
        if (!m || m[1].length !== indent || (/\d/.test(m[2]) ? 'ol' : 'ul') !== tag) break;
        const body = [m[3]];
        for (i++; i < lines.length; i++) {
          const deep = lines[i].match(/^ */)[0].length > indent;
          if (lines[i].trim() ? !deep && BLOCK(lines[i]) : !(lines[i + 1] && /^ */.exec(lines[i + 1])[0].length > indent)) break;
          body.push(lines[i].replace(new RegExp(`^ {0,${indent + 2}}`), ''));
        }
        items.push(`<li>${toHtml(body.join('\n'))}</li>`);
        while (i < lines.length && !lines[i].trim() && ITEM.test(lines[i + 1] || '')) i++;
      }
      out.push(`<${tag}${tag === 'ol' ? ` start="${parseInt(first[2], 10)}"` : ''}>${items.join('')}</${tag}>`); continue;
    }
    const body = [l];
    for (i++; i < lines.length && !BLOCK(lines[i]); i++) body.push(lines[i]);
    out.push(`<p>${inline(body.map((x) => x.trim()).join(' '))}</p>`);
  }
  return out.join('\n');
}

const CSS = `@page{size:A4 landscape;margin:12mm}
  body{font:9pt/1.4 "Noto Sans",sans-serif;color:#1a1a1a;margin:0}
  h1{font-size:18pt;margin:0 0 3mm}h2{font-size:13pt;margin:7mm 0 2mm;border-bottom:.3mm solid #b9cdec;padding-bottom:1mm}h3{font-size:10.5pt;margin:5mm 0 1.5mm}h4{font-size:9.5pt;margin:4mm 0 1mm}
  h1,h2,h3,h4{break-after:avoid}p{margin:1.5mm 0}ul,ol{margin:1mm 0;padding-inline-start:6mm}li>p:first-child{margin-top:0}li>p:last-child{margin-bottom:0}
  table{width:100%;border-collapse:collapse;margin:2mm 0}thead{display:table-header-group}tr{break-inside:avoid}
  th,td{border:.2mm solid #b9cdec;padding:1mm 1.6mm;text-align:start;vertical-align:top;font-size:8pt}th{background:#e8f0fc}
  code,pre{font-family:"Noto Sans Mono",monospace;font-size:.92em;background:#eaf1fd;color:#1b4fa8;border-radius:.6mm;padding:0 .6mm;overflow-wrap:anywhere}
  pre{padding:2mm;white-space:pre-wrap}blockquote{margin:2mm 0;padding:0 4mm;border-inline-start:1mm solid #b9cdec}hr{border:0;border-top:.2mm solid #b9cdec;margin:4mm 0}`;

const root = new URL('../', import.meta.url);
const browser = await chromium.launch({ channel: 'chrome' });
try {
  await Promise.all(GUIDES.map(async ([file, title]) => {
    const md = await readFile(new URL(`${file}.md`, root), 'utf8');
    const page = await browser.newPage();
    await page.setContent(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>${toHtml(md)}</body></html>`);
    await page.pdf({ path: process.argv[2] ? `${process.argv[2]}/${file.split('/').pop()}.pdf` : decodeURIComponent(new URL(`${file}.pdf`, root).pathname), preferCSSPageSize: true });
    console.log(`${file}.pdf`);
  }));
} finally { await browser.close(); }
