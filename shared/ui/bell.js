/**
 * The notification bell in a console's top bar: unread count on the icon, a dropdown of the latest
 * messages, "Mark all read". Reads and clears through whatever the app passes in, so it knows nothing
 * about the store. Uses the `.bell-wrap / .bell-badge / .bell-dropdown / .bell-item` styles every
 * console already ships. Used by Backend, Transport and System Admin (the others kept their own).
 */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let teardown = null;

/** @returns {string} the bell button (put it in the top bar, then call mountBell) */
export function bellHtml() {
  return `<div class="bell-wrap">
    <button type="button" class="btn btn-ghost btn-icon" id="bell-btn" aria-label="Notifications" aria-haspopup="true" aria-expanded="false">
      <i data-lucide="bell" style="width:20px;height:20px;display:inline-block" aria-hidden="true"></i><span class="bell-badge visually-hidden" id="bell-badge-count"></span>
    </button>
  </div>`;
}

/**
 * Wires the bell rendered by bellHtml(). Safe to call again after the shell is rebuilt (sign-out → sign-in):
 * the previous listeners are removed first.
 * @param {{ list: () => { id:string, title:string, body?:string, link?:string|null, unread?:boolean }[], markRead: (id:string) => void, limit?: number }} o
 * @returns {{ refresh: () => void, close: () => void }}
 */
export function mountBell({ list, markRead, limit = 12 }) {
  teardown?.();
  const ac = new AbortController();
  teardown = () => ac.abort();
  const btn = document.getElementById('bell-btn');
  const badge = document.getElementById('bell-badge-count');

  const refresh = () => {
    if (!badge) return;
    const unread = list().filter((n) => n.unread).length;
    badge.textContent = unread > 99 ? '99+' : String(unread);
    badge.classList.toggle('visually-hidden', !unread);
  };
  const close = () => {
    document.querySelectorAll('.bell-dropdown').forEach((x) => x.remove());
    btn?.setAttribute('aria-expanded', 'false');
  };
  const open = () => {
    const items = list().slice(0, limit);
    btn.setAttribute('aria-expanded', 'true');
    const dd = document.createElement('div');
    dd.className = 'bell-dropdown';
    dd.innerHTML = items.length ? `
      <div class="row" style="justify-content:space-between;padding:var(--s3) var(--s4);border-bottom:1px solid var(--border)">
        <strong class="fs-sm">Notifications</strong>
        <button type="button" class="btn btn-ghost" style="height:28px;padding-inline:8px;font-size:12px" data-act="mark-all">Mark all read</button>
      </div>
      ${items.map((n) => `<a class="bell-item ${n.unread ? 'unread' : ''}" href="${esc(n.link || '#/')}" data-notif="${esc(n.id)}">
        <span style="flex:1"><strong class="fs-sm">${esc(n.title)}</strong><div class="fs-xs muted">${esc(n.body)}</div></span></a>`).join('')}`
      : '<div class="bell-item"><span class="muted fs-sm">No notifications.</span></div>';
    btn.parentElement.appendChild(dd);
    dd.querySelector('[data-act="mark-all"]')?.addEventListener('click', (e) => { e.preventDefault(); markRead('all'); close(); refresh(); });
    dd.querySelectorAll('[data-notif]').forEach((a) => a.addEventListener('click', () => { markRead(a.getAttribute('data-notif')); close(); refresh(); }));
  };

  btn?.addEventListener('click', (e) => { e.stopPropagation(); if (document.querySelector('.bell-dropdown')) close(); else open(); }, { signal: ac.signal });
  document.addEventListener('click', (e) => { if (!(/** @type {Element} */ (e.target)).closest('.bell-dropdown, #bell-btn')) close(); }, { signal: ac.signal });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); }, { signal: ac.signal });
  refresh();
  return { refresh, close };
}
