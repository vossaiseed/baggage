/** Backend Team app shell: sidebar + routes. All data goes through ../../shared services. */
import { isAuthed, getSession } from './session.js';
import { logout, user, S, save } from './data.js';
import { route, setGuard, setNotFound, startRouter, getCurrent } from './router.js';
import { icon, esc } from './ui.js';
import { accountFooterHtml } from '../../shared/ui/account.js';
import { bellHtml, mountBell } from '../../shared/ui/bell.js';
import { themeToggleHtml, mountThemeToggle } from '../../shared/ui/theme.js';
import { notificationsFor, markNotificationsRead } from '../../shared/services/notify.js';
import * as loginView from './views/login.js';
import * as dashboardView from './views/dashboard.js';
import * as collectionView from './views/collection.js';
import * as tagsView from './views/tags.js';
import * as boardingView from './views/boarding.js';
import * as manifestView from './views/manifest.js';

const NAV = [
  { hash: '#/', match: '/', label: 'Dashboard', iconName: 'layout-dashboard' },
  { hash: '#/data', match: '/data', label: 'Data collection', iconName: 'database' },
  { hash: '#/tags', match: '/tags', label: 'Tags', iconName: 'tag' },
  { hash: '#/boarding', match: '/boarding', label: 'Boarding pass', iconName: 'ticket' },
  { hash: '#/manifest', match: '/manifest', label: 'Manifest', iconName: 'plane' },
];
let shell = false;
let bell = null;
const path = () => (location.hash.replace(/^#/, '') || '/').split('?')[0];
const renderIcons = () => window.lucide?.createIcons?.();

function navHtml() {
  const p = path();
  return NAV.map((n) => `<a class="nav-item" href="${n.hash}" ${(n.match === '/' ? p === '/' : p.startsWith(n.match)) ? 'aria-current="page"' : ''}>${icon(n.iconName, 20)}<span class="nav-label-text">${esc(n.label)}</span></a>`).join('');
}
function mountShell() {
  if (shell) { document.getElementById('nav-list').innerHTML = navHtml(); renderIcons(); return; }
  shell = true;
  const s = getSession();
  document.body.innerHTML = `
    <a href="#main" class="skip-link">Skip to main content</a>
    <div id="app-shell">
      <nav class="sidebar" aria-label="Primary"><div class="brand"><span class="brand-name">Check <span class="brand-in">In</span></span><span class="brand-ar">Hajj Baggage Logistics</span></div><div class="stack gap-1" id="nav-list">${navHtml()}</div>${accountFooterHtml({ name: s?.name, role: user()?.role, id: user()?.employee_id })}</nav>
      <header class="topbar"><div class="row gap-3"><span class="badge-env">DEMO</span></div><div class="row gap-2">${themeToggleHtml()}${bellHtml()}</div></header>
      <main id="app" tabindex="-1"></main>
    </div><div id="toast-root" aria-live="polite" aria-atomic="true"></div>`;
  document.getElementById('logout').addEventListener('click', () => { logout(); location.hash = '#/login'; });
  mountThemeToggle();
  bell = mountBell({
    list: () => notificationsFor(S(), user()),
    markRead: (id) => { markNotificationsRead(S(), user(), id); save(); },
  });
  renderIcons();
}
function mountBare() {
  shell = false;
  document.body.innerHTML = '<div id="bare-root"><main id="app" tabindex="-1"></main></div><div id="toast-root" aria-live="polite" aria-atomic="true"></div>';
}
const wrap = (view) => (params) => { mountShell(); const r = view.render(params, document.getElementById('app')); renderIcons(); return r || { destroy: view.destroy }; };

route('/login', () => { mountBare(); return loginView.render({}, document.getElementById('app')); });
route('/', wrap(dashboardView));
route('/data', wrap(collectionView));
route('/tags', wrap(tagsView));
route('/boarding', wrap(boardingView));
route('/manifest', wrap(manifestView));
setNotFound((app) => { mountShell(); app.innerHTML = '<div class="state-block"><h1 class="fs-xl">404</h1><a class="btn btn-primary" href="#/">Back to dashboard</a></div>'; });
setGuard((p) => {
  if (p !== '/login' && (!isAuthed() || !user())) return '#/login';
  if (p === '/login' && isAuthed() && user()) return '#/';
  if (p === '/verification') return '#/tags'; // the Tag verification page moved into Tags (Problem scans)
  return true;
});
startRouter();
setInterval(() => { bell?.refresh(); if (document.visibilityState === 'visible' && !document.querySelector('.overlay, .drawer-overlay') && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) getCurrent()?.poll?.(); }, 15000);
