/**
 * Photos on a prohibited-item record (securityCheckService.addItemPhoto): shrink a camera photo to a small JPEG before it
 * is saved, and show a record's photos as small pictures that open larger in place on a click (no dialog, so it also
 * works inside Backend's Traveler details drawer). Presentation only.
 */
import { esc } from './format.js';

/** Longest side of a saved photo, in pixels. */
const SIDE = 960;

/**
 * Read a photo the person took or chose and shrink it until it fits `maxChars` as a JPEG data URL.
 * @param {File} file @param {number} maxChars
 * @returns {Promise<string>}
 */
export async function readPhoto(file, maxChars) {
  if (!file || !/^image\//.test(file.type)) throw new Error('That file is not a photo.');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('That photo could not be opened.'));
      i.src = url;
    });
    let side = SIDE;
    let quality = 0.72;
    for (let round = 0; round < 8; round++) {
      const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/jpeg', quality);
      if (data.length <= maxChars) return data;
      if (quality > 0.5) quality -= 0.1; else side = Math.round(side * 0.75);
    }
    throw new Error('The photo is too large. Take it again, closer.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * A record's photos as small pictures, each a button that opens it larger in place.
 * @param {{ id: string, type?: string, photos?: { data: string, at: string }[] }} item
 */
export function photosHtml(item) {
  const photos = item.photos || [];
  if (!photos.length) return '';
  return `<div class="row gap-2 wrap item-photos" style="margin-block:4px">${photos.map((p, n) => `<button type="button" class="item-photo" data-photo
      aria-expanded="false" aria-label="Photo ${n + 1} of ${esc(item.id)}: show larger"
      style="all:unset;cursor:zoom-in;border-radius:6px;outline-offset:2px;line-height:0">
      <img src="${esc(p.data)}" alt="Photo ${n + 1} of ${esc(item.type || item.id)}" style="width:64px;height:64px;object-fit:cover;border-radius:6px;border:1px solid var(--border)" /></button>`).join('')}</div>`;
}

/** Make every photo button under `root` open larger, and smaller again, on a click. @param {ParentNode} root */
export function wirePhotos(root) {
  root.querySelectorAll('[data-photo]').forEach((b) => b.addEventListener('click', () => {
    const big = b.getAttribute('aria-expanded') !== 'true';
    b.setAttribute('aria-expanded', String(big));
    b.setAttribute('aria-label', (b.getAttribute('aria-label') || '').replace(/show (larger|smaller)$/, `show ${big ? 'smaller' : 'larger'}`));
    /** @type {HTMLElement} */ (b).style.cursor = big ? 'zoom-out' : 'zoom-in';
    const img = /** @type {HTMLImageElement} */ (b.querySelector('img'));
    Object.assign(img.style, big ? { width: 'min(100%, 480px)', height: 'auto', objectFit: 'contain' } : { width: '64px', height: '64px', objectFit: 'cover' });
  }));
}
