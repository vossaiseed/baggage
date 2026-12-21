/**
 * Warehouse Manager app shell (departure v7). The warehouse is the 2-hour stage between the
 * collection truck and the airport truck: Monitor · Upcoming · Receiving · Screening · Loading ·
 * Holding · Prohibited items · Exceptions. Pre-v7 sorting/storage/outbound screens are hidden and unreachable.
 */
import { isAuthed, getSession, setSession } from './session.js';
import { logout, user, S, save, warehouse, myNotifications, markNotificationsRead, esc } from './data.js';
import { warehouseExceptions } from '../../shared/services/warehouseService.js';
import { warnLate } from '../../shared/services/securityCheckService.js';
import { route, setGuard, setNotFound, startRouter, navigate, getCurrent } from './router.js';
import { icon } from './ui.js';
import { themeToggleHtml, userChipHtml, mountAppbar, bareThemeToggleHtml, mountThemeToggle } from '../../shared/ui/appbar.js';
import { mountNav } from '../../shared/ui/nav.js';
import { getPreset } from '../../shared/rbac.js';
import { fmtShift, currentShiftStart } from '../../shared/ui/shift.js';

import { voucherPage } from '../../shared/ui/transportVoucherPage.js';
import * as loginView from './views/login.js';
import * as monitorView from './views/monitor.js';
import * as upcomingView from './views/upcoming.js';
import * as receivingView from './views/receiving.js';
import * as screeningView from './views/screening.js';
import * as securityCheckView from './views/securityCheck.js';
import * as itemsView from './views/items.js';
import * as loadingView from './views/loading.js';
import * as holdingView from './views/holding.js';
import * as exceptionsView from './views/exceptions.js';

window.CHECKIN_DEBUG = window.CHECKIN_DEBUG || false;

const NAV = [
  { hash: '#/', match: '/', label: 'Monitor', iconName: 'layout-dashboard' },
  { hash: '#/upcoming', match: '/upcoming', label: 'Upcoming', iconName: 'truck' },
  { hash: '#/receiving', match: '/receiving', label: 'Receiving', iconName: 'package-check' },
  { hash: '#/screening', match: '/screening', label: 'Screening', iconName: 'scan-search' },
  { hash: '#/loading', match: '/loading', label: 'Loading', iconName: 'forklift' },
  { hash: '#/holding', match: '/holding', label: 'Holding', iconName: 'archive' },
  { hash: '#/items', match: '/items', label: 'Prohibited items', iconName: 'shield-alert' },
  { hash: '#/exceptions', match: '/exceptions', label: 'Exceptions', iconName: 'alert-triangle' },
];

/** Pre-v7 screens: code kept on disk (data read-only, labelled Legacy) but never routable. */
const LEGACY_PATHS = ['/storage', '/inventory', '/incoming', '/gate', '/unloading', '/outbound', '/reports', '/handover'];

let shellMounted = false;
const path = () => (location.hash.replace(/^#/, '') || '/').split('?')[0];
const renderIcons = () => window.lucide?.createIcons?.();

function navHtml() {
  const p = path();
  return NAV.map((n) => {
    const current = n.match === '/' ? p === '/' : p.startsWith(n.match);
    return `<a class="nav-item" href="${n.hash}" title="${esc(n.label)}" data-nav-hash="${n.hash}" ${current ? 'aria-current="page"' : ''}>${icon(n.iconName, 20)}<span class="nav-label-text">${esc(n.label)}</span></a>`;
  }).join('');
}

/** Clicking the route you are already on fires no hashchange — force a re-render so a screen mid-flow resets. */
function wireNavLinks(root) {
  root?.querySelectorAll('[data-nav-hash]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    navigate(a.dataset.navHash);
  }));
}

/**
 * The stored session outlives the working day, so a shift older than MAX_SHIFT_MS is over:
 * restamp it on boot rather than counting from a sign-in days ago.
 * @returns {string|null} the live shift start, or null when nobody is signed in
 */
function liveShiftStart() {
  const s = getSession();
  if (!s) return null;
  const start = currentShiftStart(s.startedAt);
  if (start !== s.startedAt) setSession({ ...s, startedAt: start });
  return start;
}

function mountShell() {
  if (shellMounted) { updateNav(); return; }
  shellMounted = true;
  const s = getSession();
  document.body.innerHTML = `
    <a href="#main" class="skip-link">Skip to main content</a>
    <div id="app-shell">
      <nav class="sidebar" aria-label="Primary">
        <div class="brand"><span class="brand-name">Check <span class="brand-in">In</span></span><span class="brand-ar">Hajj Baggage Logistics</span></div>
        <div class="stack gap-1" id="nav-list">${navHtml()}</div>
      </nav>
      <header class="topbar">
        <div class="topbar-identity">
          <span class="badge-env">DEMO</span>
          <span class="workstation-badge">${esc(warehouse()?.name || 'No warehouse assigned')}</span>
        </div>
        <div class="topbar-actions">
          <span class="shift-timer" id="shift-timer">${fmtShift(liveShiftStart())}</span>
          <div class="bell-wrap">
            <button type="button" class="btn btn-ghost btn-icon" id="bell-btn" aria-label="Notifications" aria-haspopup="true" aria-expanded="false">
              ${icon('bell', 20)}<span class="bell-badge visually-hidden" id="bell-badge-count"></span>
            </button>
          </div>
          ${themeToggleHtml()}
          ${userChipHtml({ name: s?.name, roleLabel: getPreset(user()?.role)?.label })}
        </div>
      </header>
      <main id="app" tabindex="-1"></main>
    </div>
    <div id="toast-root" aria-live="polite" aria-atomic="true"></div>`;
  mountAppbar({
    name: s?.name,
    roleLabel: getPreset(user()?.role)?.label,
    employeeId: user()?.employee_id,
    meta: warehouse()?.name,
    onLogout: () => { logout(); navigate('#/login'); },
  });
  document.getElementById('bell-btn').addEventListener('click', (e) => { e.stopPropagation(); toggleBell(); });
  document.addEventListener('click', (e) => { if (!e.target.closest('.bell-dropdown, #bell-btn')) closeBell(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeBell();
    if (e.altKey && (e.key === 's' || e.key === 'S')) {
      const field = document.querySelector('[data-rs-input]');
      if (field) { e.preventDefault(); /** @type {HTMLElement} */ (field).focus(); }
    }
  });
  renderIcons();
  wireNavLinks(document.getElementById('nav-list'));
  mountNav({ badges: () => ({ '#/exceptions': warehouseExceptions(S(), user()).length }) });
  refreshBell();
}

function updateNav() {
  const list = document.getElementById('nav-list');
  if (list) { list.innerHTML = navHtml(); renderIcons(); wireNavLinks(list); }
  const timer = document.getElementById('shift-timer');
  if (timer) timer.textContent = fmtShift(liveShiftStart());
}

function refreshBell() {
  const unread = myNotifications().filter((n) => n.unread).length;
  const badge = document.getElementById('bell-badge-count');
  if (!badge) return;
  if (unread) { badge.textContent = String(unread); badge.classList.remove('visually-hidden'); } else badge.classList.add('visually-hidden');
}

const closeBell = () => {
  document.querySelectorAll('.bell-dropdown').forEach((el) => el.remove());
  document.getElementById('bell-btn')?.setAttribute('aria-expanded', 'false');
};

function toggleBell() {
  if (document.querySelector('.bell-dropdown')) { closeBell(); return; }
  const btn = document.getElementById('bell-btn');
  btn.setAttribute('aria-expanded', 'true');
  const list = myNotifications().slice(0, 12);
  const dd = document.createElement('div');
  dd.className = 'bell-dropdown';
  dd.innerHTML = list.length ? `
    <div class="row" style="justify-content:space-between;padding:var(--s3) var(--s4);border-bottom:1px solid var(--border)">
      <strong class="fs-sm">Notifications</strong>
      <button type="button" class="btn btn-ghost" style="height:28px;padding-inline:8px;font-size:12px" data-act="mark-all">Mark all read</button>
    </div>
    ${list.map((n) => `<a class="bell-item ${n.unread ? 'unread' : ''}" href="${esc(n.link || '#/')}" data-notif="${esc(n.id)}">
      <span style="flex:1"><strong class="fs-sm">${esc(n.title)}</strong><div class="fs-xs muted">${esc(n.body)}</div></span></a>`).join('')}`
    : '<div class="bell-item"><span class="muted fs-sm">No notifications.</span></div>';
  btn.parentElement.appendChild(dd);
  dd.querySelector('[data-act="mark-all"]')?.addEventListener('click', (e) => { e.preventDefault(); markNotificationsRead('all'); closeBell(); refreshBell(); });
  dd.querySelectorAll('[data-notif]').forEach((a) => a.addEventListener('click', () => { markNotificationsRead(a.getAttribute('data-notif')); refreshBell(); }));
}

const wrap = (view) => (params) => {
  mountShell();
  updateNav();
  const r = view.render(params, document.getElementById('app'));
  renderIcons();
  return r || { destroy: view.destroy };
};

route('/login', (params) => {
  shellMounted = false;
  document.body.innerHTML = `<div id="bare-root"><main id="app" tabindex="-1"></main></div>${bareThemeToggleHtml()}<div id="toast-root" aria-live="polite" aria-atomic="true"></div>`;
  const r = loginView.render(params, document.getElementById('app'));
  mountThemeToggle();
  renderIcons();
  return r;
});
route('/', wrap(monitorView));
route('/upcoming', wrap(upcomingView));
route('/receiving', wrap(receivingView));
route('/receiving/:id', wrap(receivingView));
route('/screening', wrap(screeningView));
route('/screening/:id', wrap(securityCheckView));
route('/loading', wrap(loadingView));
route('/loading/vouchers', wrap(voucherPage({ getState: S, getUser: user, back: { href: '#/loading', label: 'Back to loading' } })));
route('/holding', wrap(holdingView));
route('/items', wrap(itemsView));
route('/exceptions', wrap(exceptionsView));

setNotFound((app) => {
  mountShell();
  app.innerHTML = '<div class="state-block"><h1 class="fs-xl">404 — Page not found</h1><p>The page you’re looking for doesn’t exist.</p><a class="btn btn-primary" href="#/">Back to the monitor</a></div>';
});

setGuard((p) => {
  if (LEGACY_PATHS.some((x) => p === x || p.startsWith(`${x}/`))) return '#/';
  if (p !== '/login' && (!isAuthed() || !user())) return '#/login';
  if (p === '/login' && isAuthed() && user()) return '#/';
  return true;
});

startRouter();

/** Poll, but never while the user is typing or a dialog/scanner is mid-interaction. */
/** Ops is told about a set-aside bag that may miss its truck, also while someone here is typing or in another tab. */
function tellOpsWhenLate() {
  if (!isAuthed() || !user()) return;
  try { if (warnLate(S(), { user: user(), now: Date.now() })) save(); } catch (err) { if (window.CHECKIN_DEBUG) console.warn(err); }
}

setInterval(() => {
  tellOpsWhenLate();
  if (document.visibilityState !== 'visible') return;
  if (document.querySelector('.overlay, .drawer-overlay, .bell-dropdown')) return;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  getCurrent()?.poll?.();
  if (shellMounted) { refreshBell(); updateNav(); }
}, 15000);
