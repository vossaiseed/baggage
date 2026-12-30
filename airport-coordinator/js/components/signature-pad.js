import { icon } from '../ui.js';

/**
 * Mounts a canvas signature pad with pointer-event drawing and a Clear button.
 * @param {HTMLElement} container
 * @param {{onChange?:(isEmpty:boolean)=>void}} [opts]
 * @returns {{ isEmpty:()=>boolean, toDataUrl:()=>string|null, clear:()=>void, destroy:()=>void }}
 */
export function createSignaturePad(container, opts = {}) {
  let isEmpty = true;
  let drawing = false;
  let last = null;
  /** Every line drawn, as fractions of the box, so a resize draws them again at once. */
  let lines = [];

  container.innerHTML = `
    <div class="signature-pad-wrap" id="sig-wrap">
      <canvas class="signature-pad-canvas" id="sig-canvas" aria-label="Signature pad — draw your signature"></canvas>
    </div>
    <button type="button" class="btn btn-ghost" style="margin-block-start:var(--s2)" id="sig-clear">${icon('eraser', 16)} Clear</button>`;

  const wrap = container.querySelector('#sig-wrap');
  const canvas = container.querySelector('#sig-canvas');
  const ctx = canvas.getContext('2d');

  function resize() {
    const ratio = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, rect.width * ratio);
    canvas.height = Math.max(1, rect.height * ratio);
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#0F172A';
    for (const [a, b] of lines) line(a, b, rect);
  }

  function line(a, b, rect) {
    ctx.beginPath();
    ctx.moveTo(a.x * rect.width, a.y * rect.height);
    ctx.lineTo(b.x * rect.width, b.y * rect.height);
    ctx.stroke();
  }

  function pointFromEvent(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
  }

  function onPointerDown(e) {
    drawing = true;
    last = pointFromEvent(e);
    canvas.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e) {
    if (!drawing) return;
    const p = pointFromEvent(e);
    line(last, p, canvas.getBoundingClientRect());
    lines.push([last, p]);
    last = p;
    if (isEmpty) {
      isEmpty = false;
      wrap.classList.add('signed');
      opts.onChange?.(false);
    }
  }

  function onPointerUp(e) {
    drawing = false;
    try { canvas.releasePointerCapture(e.pointerId); } catch (err) { /* already released */ }
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);

  function clear() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    lines = [];
    isEmpty = true;
    wrap.classList.remove('signed');
    opts.onChange?.(true);
  }
  container.querySelector('#sig-clear').addEventListener('click', clear);

  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  return {
    isEmpty: () => isEmpty,
    toDataUrl: () => (isEmpty ? null : canvas.toDataURL('image/png')),
    clear,
    destroy: () => { ro.disconnect(); container.innerHTML = ''; },
  };
}
