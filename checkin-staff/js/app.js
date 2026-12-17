/**
 * App bootstrap: shell chrome, auth guard, router wiring, polling, global listeners.
 */
import { isAuthed, getSession, isDemoMode, setDemoMode } from './store.js';
import * as api from './api.js';
import { route, setGuard, setNotFound, startRouter, navigate, getCurrent } from './router.js';
import { icon, toast, esc } from './ui.js';
import { fmtShift } from '../../shared/ui/shift.js';
import { themeToggleHtml, avatarHtml, themeRowHtml, wireThemeRow, mountThemeToggle, bareThemeToggleHtml } from '../../shared/ui/appbar.js';
import { mountNav } from '../../shared/ui/nav.js';
import { S as v7State, me as v7Me } from './v7.js';
import { exceptionSummary } from '../../shared/services/exceptionService.js';

import * as loginView from './views/login.js';
import * as dashboardView from './views/dashboard.js';
import * as flightView from './views/flight.js';
import * as assignmentView from './views/assignment.js';
import * as exceptionsView from './views/exceptions.js';
import * as handoverView from './views/handover.js';

window.CHECKIN_DEBUG = window.CHECKIN_DEBUG || false;

// Departure v7: there is no check-in counter. Staff collect and tag bags at the
// traveler's residence (assignments arrive in Phase 3). Counter / appointment /
// cart screens are hidden from the menu and unreachable by route (see LEGACY_PATHS).
const NAV_ITEMS = [
  { hash: '#/', match: '/', label: 'Assignments', iconName: 'map-pin' },
  { hash: '#/exceptions', match: '/exceptions', label: 'Exceptions', iconName: 'alert-triangle' },
  { hash: '#/handover', match: '/handover', label: 'Handover', iconName: 'clipboard-check' },
];

/** Pre-v7 screens: code kept (data stays read-only, labelled Legacy) but never routable. */
const LEGACY_PATHS = ['/appointments', '/checkin', '/loading', '/history'];

let shellMounted = false;
let iconObserver = null;
let iconRenderScheduled = false;

function currentPath() {
  return (location.hash.replace(/^#/, '') || '/').split('?')[0];
}

/**
 * Renders any pending `data-lucide` placeholders. Disconnects the mutation
 * observer first so lucide's own DOM replacement never re-triggers itself.
 */
function renderIcons() {
  if (!window.lucide?.createIcons) return;
  iconObserver?.disconnect();
  window.lucide.createIcons();
  iconObserver?.observe(document.body, { childList: true, subtree: true });
}

function scheduleIconRender() {
  if (iconRenderScheduled) return;
  iconRenderScheduled = true;
  requestAnimationFrame(() => {
    iconRenderScheduled = false;
    renderIcons();
  });
}

function mountBare() {
  shellMounted = false;
  document.body.innerHTML = `
    <a href="#main" class="skip-link">Skip to main content</a>
    <div id="bare-root"><main id="app" tabindex="-1"></main></div>
    ${bareThemeToggleHtml()}
    <div id="toast-root" aria-live="polite" aria-atomic="true"></div>
  `;
  mountThemeToggle();
  renderIcons();
}

function navHtml() {
  const path = currentPath();
  return NAV_ITEMS.map((item) => {
    const isCurrent = item.match === '/' ? (path === '/' || path.startsWith('/f/') || path.startsWith('/a/')) : path.startsWith(item.match);
    return `<a class="nav-item" href="${item.hash}" title="${esc(item.label)}" data-nav-hash="${item.hash}" ${isCurrent ? 'aria-current="page"' : ''}>
      ${icon(item.iconName, 20)}<span class="nav-label-text">${esc(item.label)}</span>
    </a>`;
  }).join('');
}

/**
 * Clicking a nav link to the route you're already on fires no `hashchange`
 * event (the hash doesn't change), so a screen stuck mid-flow — e.g. the
 * Check-in counter showing a dead-end result for the last pilgrim — would
 * never reset. Route every sidebar click through `navigate()`, which forces
 * a fresh re-render even when the target hash matches the current one.
 */
function wireNavLinks(root) {
  root?.querySelectorAll('[data-nav-hash]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    navigate(a.dataset.navHash);
  }));
}



function mountShell() {
  if (shellMounted) { updateNavHighlight(); return; }
  shellMounted = true;
  const session = getSession();
  document.body.innerHTML = `
    <a href="#main" class="skip-link">Skip to main content</a>
    <div id="app-shell">
      <nav class="sidebar" aria-label="Primary">
        <div class="brand">
          <span class="brand-name">Check <span class="brand-in">In</span></span>
          <span class="brand-ar">Hajj Baggage Logistics</span>
        </div>
        <div class="stack gap-1" id="nav-list">${navHtml()}</div>
      </nav>
      <header class="topbar">
        <div class="topbar-identity">
          <span class="badge-env">DEMO</span>
          <span class="fs-sm fw-semibold">${esc(session?.areaName || '')}</span>
        </div>
        <div class="topbar-actions">
          <span class="shift-timer" id="shift-timer">${icon('clock', 16)} ${fmtShift(session?.shiftStartedAt)}</span>
          <button type="button" class="btn btn-secondary" id="end-shift-btn">${icon('clipboard-check', 16)}<span class="btn-text">End shift</span></button>
          <div class="bell-wrap">
            <button type="button" class="btn btn-ghost btn-icon" id="bell-btn" aria-label="Notifications" aria-haspopup="true" aria-expanded="false">
              ${icon('bell', 20)}<span class="bell-badge visually-hidden" id="bell-badge-count"></span>
            </button>
          </div>
          ${themeToggleHtml()}
          <div class="bell-wrap">
            <button type="button" class="user-chip" id="profile-btn" aria-haspopup="menu" aria-expanded="false" aria-label="Account menu">
              ${avatarHtml(session?.name || '')}
              <span class="user-chip-text">
                <span class="user-chip-name">${esc(session?.name || 'Staff')}</span>
                <span class="user-chip-role">Check-in Staff</span>
              </span>
              <span class="user-chip-caret">${icon('chevron-down', 16)}</span>
            </button>
          </div>
        </div>
      </header>
      <main id="app" tabindex="-1"></main>
    </div>
    <div id="toast-root" aria-live="polite" aria-atomic="true"></div>
  `;
  mountThemeToggle();
  renderIcons();
  wireShellInteractions();
  wireNavLinks(document.getElementById('nav-list'));
  mountNav({ badges: () => ({ '#/exceptions': exceptionSummary(v7State(), v7Me()).open }) });
  refreshBellBadge();
}

function updateNavHighlight() {
  const list = document.getElementById('nav-list');
  if (list) { list.innerHTML = navHtml(); renderIcons(); wireNavLinks(list); }
}

function updateShiftTimer() {
  const el = document.getElementById('shift-timer');
  if (!el) return;
  const session = getSession();
  el.innerHTML = `${icon('clock', 16)} ${fmtShift(session?.shiftStartedAt)}`;
  renderIcons();
}

async function refreshBellBadge() {
  try {
    const notifications = await api.getNotifications();
    const unread = notifications.filter((n) => n.unread);
    const critical = unread.filter((n) => n.critical);
    const badge = document.getElementById('bell-badge-count');
    if (badge) {
      if (unread.length > 0) {
        badge.textContent = String(unread.length);
        badge.classList.remove('visually-hidden');
        badge.classList.toggle('pulse', critical.length > 0);
      } else badge.classList.add('visually-hidden');
    }
  } catch (e) { /* ignore badge errors */ }
}

function closeAllDropdowns() {
  document.querySelectorAll('.bell-dropdown').forEach((el) => el.remove());
  document.querySelectorAll('#bell-btn,#profile-btn').forEach((el) => el.setAttribute('aria-expanded', 'false'));
}

async function openBellDropdown() {
  closeAllDropdowns();
  const wrap = document.getElementById('bell-btn').parentElement;
  document.getElementById('bell-btn').setAttribute('aria-expanded', 'true');
  const dd = document.createElement('div');
  dd.className = 'bell-dropdown';
  dd.innerHTML = `<div class="skeleton skeleton-row" style="margin:var(--s4)"></div>`;
  wrap.appendChild(dd);
  try {
    const notifications = await api.getNotifications();
    if (!notifications.length) {
      dd.innerHTML = `<div class="bell-item"><span class="muted fs-sm">No notifications.</span></div>`;
      return;
    }
    dd.innerHTML = `
      <div class="row" style="justify-content:space-between;padding:var(--s3) var(--s4);border-bottom:1px solid var(--border)">
        <strong class="fs-sm">Notifications</strong>
        <button type="button" class="btn btn-ghost" style="height:28px;padding-inline:8px;font-size:12px" data-act="mark-all">Mark all read</button>
      </div>
      ${notifications.map((n) => `
        <a class="bell-item ${n.unread ? 'unread' : ''}" href="${esc(n.link)}" data-notif-id="${esc(n.id)}">
          ${n.critical ? icon('alert-triangle', 16) : icon('info', 16)}
          <span style="flex:1">
            <strong class="fs-sm">${esc(n.title)}</strong>
            <div class="fs-xs muted">${esc(n.body)}</div>
          </span>
        </a>`).join('')}
    `;
    renderIcons();
    dd.querySelector('[data-act="mark-all"]')?.addEventListener('click', async (e) => {
      e.preventDefault();
      await api.markRead('all');
      closeAllDropdowns();
      refreshBellBadge();
    });
    dd.querySelectorAll('[data-notif-id]').forEach((a) => a.addEventListener('click', async () => {
      await api.markRead(a.dataset.notifId);
      refreshBellBadge();
    }));
  } catch (e) {
    dd.innerHTML = `<div class="bell-item"><span class="muted fs-sm">Couldn't load notifications.</span></div>`;
  }
}

function openProfileDropdown() {
  closeAllDropdowns();
  const wrap = document.getElementById('profile-btn').parentElement;
  document.getElementById('profile-btn').setAttribute('aria-expanded', 'true');
  const demoOn = isDemoMode();
  const dd = document.createElement('div');
  dd.className = 'bell-dropdown';
  dd.innerHTML = `
    ${themeRowHtml()}
    <div class="user-menu-sep"></div>
    <button type="button" class="bell-item" data-act="toggle-demo">
      ${icon('flask-conical', 16)} <span style="flex:1">Demo mode</span> ${demoOn ? '<span class="chip chip-green">On</span>' : ''}
    </button>
    ${demoOn ? `
      <button type="button" class="bell-item" data-act="demo-overweight">${icon('scale', 16)} Force next scale reading overweight</button>
      <button type="button" class="bell-item" data-act="demo-reset">${icon('rotate-ccw', 16)} Reset demo data</button>
    ` : ''}
    <div class="user-menu-sep"></div>
    <button type="button" class="bell-item" style="color:var(--danger)" data-act="logout">${icon('log-out', 16)} Sign out</button>
  `;
  wrap.appendChild(dd);
  renderIcons();
  wireThemeRow(dd);
  dd.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'logout') { closeAllDropdowns(); api.logout(); window.location.href = '../index.html'; return; }
    if (act === 'toggle-demo') {
      setDemoMode(!demoOn);
      toast(`Demo mode ${!demoOn ? 'on' : 'off'}.`, 'info');
      closeAllDropdowns();
      const current = getCurrent();
      if (current && current.refresh) current.refresh();
      return;
    }
    if (act === 'demo-overweight') { await api.demoForceOverweight(); toast('Next scale reading will be forced overweight.', 'info'); }
    if (act === 'demo-reset') {
      api.demoReset();
      toast('Demo data reset to the original seed.', 'success');
      closeAllDropdowns();
      navigate('#/');
      return;
    }
    closeAllDropdowns();
    const current = getCurrent();
    if (current && current.refresh) current.refresh();
  });
}

function wireShellInteractions() {
  document.getElementById('bell-btn')?.addEventListener('click', (e) => { e.stopPropagation(); openBellDropdown(); });
  document.getElementById('profile-btn')?.addEventListener('click', (e) => { e.stopPropagation(); openProfileDropdown(); });
  document.getElementById('end-shift-btn')?.addEventListener('click', () => navigate('#/handover'));
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.bell-dropdown') && !e.target.closest('#bell-btn') && !e.target.closest('#profile-btn')) closeAllDropdowns();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeAllDropdowns();
    if (e.altKey && (e.key === 's' || e.key === 'S')) {
      const field = document.querySelector('#scan-field-input');
      if (field) { e.preventDefault(); field.focus(); }
    }
  });
}

function wrapView(view) {
  return (params, app) => {
    mountShell();
    updateNavHighlight();
    const result = view.render(params, document.getElementById('app'));
    return result || { destroy: view.destroy };
  };
}

function registerRoutes() {
  route('/login', (params, app) => {
    mountBare();
    return loginView.render(params, document.getElementById('app')) || { destroy: loginView.destroy };
  });
  route('/', wrapView(dashboardView));
  route('/f/:id', wrapView(flightView));
  route('/a/:id', wrapView(assignmentView));
  route('/exceptions', wrapView(exceptionsView));
  route('/exceptions/:id', wrapView(exceptionsView));
  route('/handover', wrapView(handoverView));

  setNotFound((app) => {
    mountShell();
    app.innerHTML = `
      <div class="state-block">
        <h1 class="fs-xl">404 — Page not found</h1>
        <p>The page you're looking for doesn't exist.</p>
        <a class="btn btn-primary" href="#/">Back to dashboard</a>
      </div>`;
  });

  setGuard((path) => {
    if (LEGACY_PATHS.some((p) => path === p || path.startsWith(`${p}/`))) return '#/';
    if (path !== '/login' && !isAuthed()) return '#/login';
    if (path === '/login' && isAuthed()) return '#/';
    return true;
  });
}

/** True while the user is mid-interaction (typing, or a modal/drawer open) — skip polling so a background refresh can't steal focus or close an open dialog. */
function isUserBusy() {
  const el = document.activeElement;
  if (el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return true;
  return !!document.querySelector('.overlay, .drawer-overlay');
}

function startPolling() {
  setInterval(() => {
    if (document.visibilityState !== 'visible' || isUserBusy()) return;
    const current = getCurrent();
    if (current && current.poll) current.poll();
    if (shellMounted) { refreshBellBadge(); updateShiftTimer(); }
  }, 15000);
  window.addEventListener('focus', () => {
    const current = getCurrent();
    if (current && current.poll) current.poll();
  });
}

function init() {
  registerRoutes();
  startRouter();
  startPolling();
  iconObserver = new MutationObserver(() => scheduleIconRender());
  iconObserver.observe(document.body, { childList: true, subtree: true });
}

init();
