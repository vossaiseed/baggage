/**
 * The notification bell for the top bar — ONE definition for the apps that did not have one
 * (Backend, Transport, System Admin). It reads `notificationsFor(state, user)`, so what a role sees
 * here is exactly what the services `notify()` it about ("Airport truck can go to…", "Ready to
 * dispatch…", a Count Mismatch). Presentation only: it changes no service or RBAC rule.
 *
 * Markup contract: `bellHtml()` goes inside `.topbar-actions`, before the theme toggle; call
 * `mountBell({ getState, getUser, save })` once the shell is on the page (and again whenever the
 * shell is rebuilt — it is safe to call more than once).
 */
import { notificationsFor, markNotificationsRead } from '../services/notify.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BELL_SVG = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>';

let opts = null;     // the latest mountBell options (the shell is rebuilt on navigation)
let wired = false;   // document-level listeners and the timer are added once

export function bellHtml() {
  return `<div class="bell-wrap"><button type="button" class="btn btn-ghost btn-icon" id="bell-btn" aria-label="Notifications" aria-haspopup="true" aria-expanded="false">${BELL_SVG}<span class="bell-badge visually-hidden" id="bell-badge-count"></span></button></div>`;
}

const mine = () => (opts ? notificationsFor(opts.getState(), opts.getUser()) : []);

function closeBell() {
  document.querySelectorAll('.bell-dropdown').forEach((el) => el.remove());
  document.getElementById('bell-btn')?.setAttribute('aria-expanded', 'false');
}

export function refreshBell() {
  const badge = document.getElementById('bell-badge-count');
  if (!badge) return;
  const unread = mine().filter((n) => n.unread).length;
  badge.textContent = unread > 99 ? '99+' : String(unread);
  badge.classList.toggle('visually-hidden', !unread);
  document.getElementById('bell-btn')?.setAttribute('aria-label', unread ? `Notifications, ${unread} unread` : 'Notifications');
}

function readAndSave(id) {
  if (markNotificationsRead(opts.getState(), opts.getUser(), id)) (opts.onRead || opts.save)(id);
  refreshBell();
}

function toggleBell() {
  if (document.querySelector('.bell-dropdown')) { closeBell(); return; }
  const btn = document.getElementById('bell-btn');
  if (!btn) return;
  btn.setAttribute('aria-expanded', 'true');
  const list = mine().slice(0, 12);
  const dd = document.createElement('div');
  dd.className = 'bell-dropdown';
  dd.innerHTML = list.length ? `
    <div class="row" style="justify-content:space-between;align-items:center;padding:var(--s3) var(--s4);border-bottom:1px solid var(--border)">
      <strong class="fs-sm">Notifications</strong>
      <button type="button" class="btn btn-ghost" style="height:28px;padding-inline:8px;font-size:12px" data-act="mark-all">Mark all read</button>
    </div>
    ${list.map((n) => `<a class="bell-item ${n.unread ? 'unread' : ''}" href="${esc(n.link || '#/')}" data-notif="${esc(n.id)}">
      <span style="flex:1"><strong class="fs-sm">${esc(n.title)}</strong><div class="fs-xs muted">${esc(n.body)}</div></span></a>`).join('')}`
    : '<div class="bell-item"><span class="muted fs-sm">No notifications.</span></div>';
  btn.parentElement.appendChild(dd);
  dd.querySelector('[data-act="mark-all"]')?.addEventListener('click', (e) => { e.preventDefault(); readAndSave('all'); closeBell(); });
  dd.querySelectorAll('[data-notif]').forEach((a) => a.addEventListener('click', () => { readAndSave(a.getAttribute('data-notif')); closeBell(); }));
}

/** @param {{ getState: () => any, getUser: () => any, save: () => void, onRead?: (id: string) => void }} options `onRead` instead of `save`: an app whose data is on a server */
export function mountBell(options) {
  opts = options;
  const btn = document.getElementById('bell-btn');
  if (btn && !btn.dataset.bellWired) {
    btn.dataset.bellWired = '1';
    btn.addEventListener('click', (e) => { e.stopPropagation(); toggleBell(); });
  }
  if (!wired) {
    wired = true;
    document.addEventListener('click', (e) => { if (!(/** @type {Element} */ (e.target)).closest?.('.bell-dropdown, #bell-btn')) closeBell(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeBell(); });
    // other roles notify this one while the screen is open: keep the badge honest
    setInterval(() => { if (document.visibilityState === 'visible') refreshBell(); }, 5000);
  }
  refreshBell();
}
