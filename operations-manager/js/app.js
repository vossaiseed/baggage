/**
 * Operations Manager app shell (departure v7). Ops owns the schedule and the exceptions:
 * Flights · Forecast · Exceptions · Prohibited items (read only) · Areas · Staff · Reports · Closure.
 * Pre-v7 screens (cut-offs, reconciliation, trucks, stakeholders, bags, handover) are hidden and
 * unreachable; their code stays on disk as `legacy-*.js` and their data is read-only.
 */
import { isAuthed, getSession } from './session.js';
import { logout, user, S, save, run, myNotifications, markNotificationsRead } from './data.js';
import { airlineDocsTimeline } from '../../shared/services/airlineDocsService.js';
import { exceptionSummary } from '../../shared/services/exceptionService.js';
import { route, setGuard, setNotFound, startRouter, navigate, getCurrent } from './router.js';
import { icon, esc } from './ui.js';
import { themeToggleHtml, userChipHtml, mountAppbar, bareThemeToggleHtml, mountThemeToggle } from '../../shared/ui/appbar.js';
import { mountNav } from '../../shared/ui/nav.js';
import { getPreset } from '../../shared/rbac.js';

import { voucherPage } from '../../shared/ui/transportVoucherPage.js';
import * as loginView from './views/login.js';
import * as flightsView from './views/flights.js';
import * as forecastView from './views/forecast.js';
import * as exceptionsView from './views/exceptions.js';
import * as areasView from './views/areas.js';
import * as staffView from './views/staff.js';
import * as reportsView from './views/reports.js';
import * as flightSummaryView from './views/flightSummary.js';
import * as closureView from './views/closure.js';
import { messagesPage } from '../../shared/ui/airlineMessages.js';
import * as itemsView from './views/items.js';
import * as departuresView from './views/departures.js';
import * as teamsView from './views/teams.js';
import * as assignView from './views/assign.js';

const NAV = [
  { hash: '#/', match: '/', label: 'Flights', iconName: 'plane' },
  { hash: '#/forecast', match: '/forecast', label: 'Forecast', iconName: 'clock' },
  { hash: '#/exceptions', match: '/exceptions', label: 'Exceptions', iconName: 'alert-triangle' },
  { hash: '#/items', match: '/items', label: 'Prohibited items', iconName: 'shield-alert' },
  { hash: '#/areas', match: '/areas', label: 'Areas', iconName: 'map-pin' },
  { hash: '#/staff', match: '/staff', label: 'Staff', iconName: 'users' },
  { hash: '#/reports', match: '/reports', label: 'Reports', iconName: 'bar-chart-3' },
  { hash: '#/closure', match: '/closure', label: 'Closure', iconName: 'check-circle' },
];

/** Pre-v7 screens: code kept on disk (data read-only, labelled Legacy) but never routable. */
const LEGACY_PATHS = ['/bags', '/cutoffs', '/reconciliation', '/trucks', '/stakeholders', '/handover'];

let shellMounted = false;
const path = () => (location.hash.replace(/^#/, '') || '/').split('?')[0];
const renderIcons = () => window.lucide?.createIcons?.();

function navHtml() {
  const p = path();
  return NAV.map((n) => {
    const current = n.match === '/' ? p === '/' || p.startsWith('/flights') || p.startsWith('/messages') || p === '/departures' || p === '/teams' : p.startsWith(n.match);
    return `<a class="nav-item" href="${n.hash}" title="${esc(n.label)}" data-nav-hash="${n.hash}" ${current ? 'aria-current="page"' : ''}>${icon(n.iconName, 20)}<span class="nav-label-text">${esc(n.label)}</span></a>`;
  }).join('');
}

/** Clicking the route you are already on fires no hashchange — force a re-render so a screen resets. */
function wireNavLinks(root) {
  root?.querySelectorAll('[data-nav-hash]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    navigate(a.getAttribute('data-nav-hash'));
  }));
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
          <span class="fs-sm muted">Departure control</span>
        </div>
        <div class="topbar-actions">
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
    onLogout: () => { logout(); navigate('#/login'); },
  });
  document.getElementById('bell-btn').addEventListener('click', (e) => { e.stopPropagation(); toggleBell(); });
  document.addEventListener('click', (e) => { if (!e.target.closest('.bell-dropdown, #bell-btn')) closeBell(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeBell(); });
  renderIcons();
  wireNavLinks(document.getElementById('nav-list'));
  mountNav({ badges: () => ({ '#/exceptions': exceptionSummary(S(), user()).open }) });
  refreshBell();
}

function updateNav() {
  const list = document.getElementById('nav-list');
  if (list) { list.innerHTML = navHtml(); renderIcons(); wireNavLinks(list); }
}

function refreshBell() {
  const unread = myNotifications().filter((n) => n.unread).length;
  const badge = document.getElementById('bell-badge-count');
  if (!badge) return;
  if (unread) { badge.textContent = String(unread); badge.classList.remove('visually-hidden'); } else badge.classList.add('visually-hidden');
}

const closeBell = () => {
  document.querySelectorAll('.bell-dropdown').forEach((x) => x.remove());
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
route('/', wrap(flightsView));
route('/flights/:id', wrap(flightsView));
route('/departures', wrap(departuresView));
route('/teams', wrap(teamsView));
route('/assign', wrap(assignView));
route('/assign/:id', wrap(assignView));
const messagesView = messagesPage({ base: '#/messages', airline: false, getState: S, getUser: user, save, run,
  headerHtml: () => '<div class="page-header"><div><h1 class="page-title">Messages with airlines</h1><p class="page-subtitle">One conversation per flight. The Backend Team sees and answers the same ones.</p></div><a class="btn btn-secondary" href="#/">Back to flights</a></div>' });
route('/messages', wrap(messagesView));
route('/messages/:id', wrap(messagesView));
route('/forecast', wrap(forecastView));
route('/exceptions', wrap(exceptionsView));
route('/items', wrap(itemsView));
route('/areas', wrap(areasView));
route('/areas/:id', wrap(areasView));
route('/staff', wrap(staffView));
route('/reports', wrap(reportsView));
route('/reports/flights', wrap(flightSummaryView));
route('/reports/flights/:id', wrap(flightSummaryView));
route('/reports/vouchers', wrap(voucherPage({ getState: S, getUser: user, back: { href: '#/reports', label: 'Back to reports' } })));
route('/closure', wrap(closureView));
route('/closure/:flightId', wrap(closureView));

setNotFound((app) => {
  mountShell();
  app.innerHTML = '<div class="state-block"><h1 class="fs-xl">404 — Page not found</h1><p>The page you’re looking for doesn’t exist.</p><a class="btn btn-primary" href="#/">Back to flights</a></div>';
});

setGuard((p) => {
  if (LEGACY_PATHS.some((x) => p === x || p.startsWith(`${x}/`))) return '#/';
  if (p !== '/login' && (!isAuthed() || !user())) return '#/login';
  if (p === '/login' && isAuthed() && user()) return '#/';
  return true;
});

startRouter();
/** The airline documents follow-up (reminder, deadline, escalation), once per flight and cut-off; Backend and the airline portal may send it too. */
const warnDocs = () => { try { if (user() && airlineDocsTimeline(S(), { user: user(), now: Date.now() })) save(); } catch (err) { if (window.CHECKIN_DEBUG) console.warn(err); } };
warnDocs(); setInterval(warnDocs, 15000);

/** Poll, but never while the user is typing or a dialog is open. */
setInterval(() => {
  if (document.visibilityState !== 'visible') return;
  if (document.querySelector('.overlay, .drawer-overlay, .bell-dropdown')) return;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  getCurrent()?.poll?.();
  if (shellMounted) { refreshBell(); updateNav(); }
}, 15000);
