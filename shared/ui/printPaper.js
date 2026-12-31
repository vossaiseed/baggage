/**
 * Print one paper: built off-screen from its own HTML, shown only to the printer, then removed. The company's font and
 * the pictures are waited for, because a print window opened too early shows them empty.
 */
const font = (file) => new URL(`../vendor/plex-arabic/${file}.woff2`, import.meta.url).href;
const face = (weight) => `
  @font-face{font-family:"Paper";font-weight:${weight};src:url("${font(`latin-${weight}`)}") format("woff2")}
  @font-face{font-family:"Paper";font-weight:${weight};src:url("${font(`arabic-${weight}`)}") format("woff2");unicode-range:U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFC}`;

/** What every paper needs: only it is printed, in its own colours, whatever the app's own print rules or theme say. */
const baseCss = (id) => `${face(400)}${face(700)}
  #${id}{display:none}
  @media print{
    body>*:not(#${id}){display:none!important}
    html,body{background:#fff!important;margin:0!important;padding:0!important}
    #${id},#${id} *{visibility:visible;box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    #${id}{display:block;color:#0b3b40;background:#fff;font:10.5pt/1.35 "Paper",sans-serif;direction:ltr}
    #${id} h1,#${id} h2,#${id} p{margin:0;color:inherit;font-family:inherit;letter-spacing:0}
  }`;

/** A slow picture or font is not waited for longer than this. */
const READY_MS = 1500;

/**
 * @param {string} id of the element that holds the paper
 * @param {string} css its own rules, `@page` included
 * @param {string} html
 * @param {(root: HTMLElement) => void} [prepare] draws what HTML cannot, such as a QR code
 */
export function printPaper(id, css, html, prepare) {
  document.getElementById(id)?.remove();
  const root = document.createElement('div');
  root.id = id;
  root.innerHTML = `<style>${baseCss(id)}${css}</style>${html}`;
  document.body.appendChild(root);
  prepare?.(root);
  const cleanup = () => { root.remove(); window.removeEventListener('afterprint', cleanup); };
  window.addEventListener('afterprint', cleanup);
  const ready = Promise.allSettled([
    ...['400', '700'].flatMap((w) => [document.fonts.load(`${w} 12px Paper`, 'A'), document.fonts.load(`${w} 12px Paper`, 'س')]),
    ...Array.from(root.querySelectorAll('img[src]')).map((img) => /** @type {HTMLImageElement} */ (img).decode()),
  ]);
  Promise.race([ready, new Promise((done) => { setTimeout(done, READY_MS); })]).then(() => { if (root.isConnected) window.print(); });
}
