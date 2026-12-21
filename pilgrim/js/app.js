/**
 * App bootstrap: shell chrome (top bar + bottom tab bar), auth guard,
 * router wiring, polling, global listeners.
 */
import { isAuthed, isDemoMode, setDemoMode, getSession } from './store.js';
import * as api from './api.js';
import { route, setGuard, setNotFound, startRouter, navigate, getCurrent } from './router.js';
import { icon, toast, esc } from './ui.js';
import { themeToggleHtml, avatarHtml, themeRowHtml, wireThemeRow, mountThemeToggle, bareThemeToggleHtml } from '../../shared/ui/appbar.js';

import * as loginView from './v7/login.js';
import * as v7Api from './v7/api.js';
import * as v7Home from './v7/home.js';
import * as v7Track from './v7/track.js';
import * as v7Receipt from './v7/receipt.js';
import * as v7Support from './v7/support.js';
import * as v7Profile from './v7/profile.js';
import * as v7Notifications from './v7/notifications.js';
import * as homeView from './views/home.js';
import * as bookView from './views/book.js';
import * as bookingView from './views/booking.js';
import * as trackView from './views/track.js';
import * as bagView from './views/bag.js';
import * as receiptView from './views/receipt.js';
import * as supportView from './views/support.js';
import * as arrivalView from './views/arrival.js';
import * as reportMissingView from './views/report-missing.js';
import * as resolutionView from './views/resolution.js';
import * as rateView from './views/rate.js';
import * as completeView from './views/complete.js';
import * as notificationsView from './views/notifications.js';
import * as profileView from './views/profile.js';

window.CHECKIN_DEBUG = window.CHECKIN_DEBUG || false;

const TAB_ITEMS = [
  { hash: '#/', prefixes: ['/'], label: 'Home', iconName: 'home' },
  { hash: '#/track', prefixes: ['/track', '/bag', '/receipt', '/arrival'], label: 'Track', iconName: 'package-search' },
  { hash: '#/receipt/latest', prefixes: ['/receipt'], label: 'Receipt', iconName: 'clipboard-check', v7Only: true },
  { hash: '#/support', prefixes: ['/support', '/ticket'], label: 'Support', iconName: 'life-buoy' },
  { hash: '#/profile', prefixes: ['/profile', '/notifications'], label: 'Profile', iconName: 'user' },
];

let shellMounted = false;
let iconObserver = null;
let iconRenderScheduled = false;

function currentPath() {
  return (location.hash.replace(/^#/, '') || '/').split('?')[0];
}

function isTabActive(item, path) {
  // Departure travelers have a Receipt tab of their own; for everyone else the receipt sits under Track.
  if (item.hash === '#/track' && path.startsWith('/receipt') && v7Api.isV7()) return false;
  return item.prefixes.some((p) => (p === '/' ? path === '/' : path.startsWith(p)));
}

/**
 * Renders any pending `data-lucide` placeholders. Disconnects the mutation
 * observer first so lucide's own DOM replacement never re-triggers itself —
 * without this, observing document.body for every mutation while a library
 * that mutates the DOM in response is a feedback loop that can pin the main
 * thread solid under heavy re-rendering.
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

function tabBarHtml() {
  const path = currentPath();
  return TAB_ITEMS.filter((item) => !item.v7Only || v7Api.isV7()).map((item) => `
    <a class="tab-link" href="${item.hash}" ${isTabActive(item, path) ? 'aria-current="page"' : ''}>
      ${icon(item.iconName, 22)}<span>${esc(item.label)}</span>
    </a>`).join('');
}

/** @returns {string} the signed-in traveler's name, from whichever mode this session is in */
function travelerName() {
  try { return (v7Api.isV7() ? v7Api.me()?.name : getSession()?.name) || ''; } catch { return ''; }
}

function mountShell() {
  if (shellMounted) { updateTabHighlight(); return; }
  shellMounted = true;
  document.body.innerHTML = `
    <a href="#main" class="skip-link">Skip to main content</a>
    <div id="app-shell">
      <header class="topbar">
        <div class="brand">
          <span class="brand-name">Check <span class="brand-in">In</span></span>
          <span class="brand-ar">Hajj Baggage Logistics</span>
        </div>
        <div class="topbar-actions">
          <div class="bell-wrap">
            <button type="button" class="btn btn-ghost btn-icon" id="bell-btn" aria-label="Notifications" aria-haspopup="true" aria-expanded="false">
              ${icon('bell', 20)}<span class="bell-badge visually-hidden" id="bell-badge-count"></span>
            </button>
          </div>
          ${themeToggleHtml()}
          <div class="bell-wrap">
            <button type="button" class="user-chip" id="profile-btn" aria-haspopup="menu" aria-expanded="false" aria-label="Account menu">
              ${avatarHtml(travelerName())}
              <span class="user-chip-caret">${icon('chevron-down', 16)}</span>
            </button>
          </div>
        </div>
      </header>
      <main id="app" tabindex="-1"></main>
      <nav class="tabbar" id="tabbar" aria-label="Primary">${tabBarHtml()}</nav>
    </div>
    <div id="toast-root" aria-live="polite" aria-atomic="true"></div>
  `;
  mountThemeToggle();
  renderIcons();
  wireShellInteractions();
  refreshBellBadge();
}

function updateTabHighlight() {
  const bar = document.getElementById('tabbar');
  if (bar) { bar.innerHTML = tabBarHtml(); renderIcons(); }
}

/** Departure v7 travelers read the shared store; arrival demo travelers use the legacy api. */
const notifApi = {
  list: async () => (v7Api.isV7() ? v7Api.notifications() : api.getNotifications()),
  markRead: async (id) => (v7Api.isV7() ? v7Api.markRead(id) : api.markRead(id)),
};

async function refreshBellBadge() {
  try {
    const notifications = await notifApi.list();
    const count = notifications.filter((n) => n.unread).length;
    const badge = document.getElementById('bell-badge-count');
    if (badge) {
      if (count > 0) { badge.textContent = String(count); badge.classList.remove('visually-hidden'); }
      else badge.classList.add('visually-hidden');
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
    const notifications = await notifApi.list();
    if (!notifications.length) {
      dd.innerHTML = `<div class="bell-item"><span class="muted fs-sm">No notifications.</span></div>`;
      return;
    }
    dd.innerHTML = `
      <div class="row" style="justify-content:space-between;padding:var(--s3) var(--s4);border-bottom:1px solid var(--border)">
        <strong class="fs-sm">Notifications</strong>
        <button type="button" class="btn btn-ghost" style="height:28px;padding-inline:8px;font-size:12px" data-act="mark-all">Mark all read</button>
      </div>
      ${notifications.slice(0, 6).map((n) => `
        <a class="bell-item ${n.unread ? 'unread' : ''}" href="${esc(n.link)}" data-notif-id="${esc(n.id)}">
          <span style="flex:1">
            <strong class="fs-sm">${esc(n.title)}</strong>
            <div class="fs-xs muted">${esc(n.body)}</div>
          </span>
        </a>`).join('')}
      <a class="bell-item" href="#/notifications" style="justify-content:center"><strong class="fs-sm">See all</strong></a>
    `;
    dd.querySelector('[data-act="mark-all"]')?.addEventListener('click', async (e) => {
      e.preventDefault();
      await notifApi.markRead('all');
      closeAllDropdowns();
      refreshBellBadge();
    });
    dd.querySelectorAll('[data-notif-id]').forEach((a) => a.addEventListener('click', async () => {
      await notifApi.markRead(a.dataset.notifId);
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
  const dd = document.createElement('div');
  dd.className = 'bell-dropdown';
  const demoOn = isDemoMode();
  if (v7Api.isV7()) {
    dd.innerHTML = `${themeRowHtml()}
      <div class="user-menu-sep"></div>
      <button type="button" class="bell-item" style="color:var(--danger)" data-act="logout">${icon('log-out', 16)} Log out</button>`;
    wrap.appendChild(dd);
    renderIcons();
    wireThemeRow(dd);
    dd.addEventListener('click', (e) => { if (e.target.closest('[data-act="logout"]')) { closeAllDropdowns(); v7Api.logout(); window.location.href = '../index.html'; } });
    return;
  }
  dd.innerHTML = `
    ${themeRowHtml()}
    <div class="user-menu-sep"></div>
    <button type="button" class="bell-item" data-act="toggle-demo">${icon('flask-conical', 16)} <span style="flex:1">Demo mode</span> ${demoOn ? '<span class="chip chip-green">On</span>' : ''}</button>
    ${demoOn ? `
      <button type="button" class="bell-item" data-act="demo-checkin">${icon('qr-code', 16)} Simulate check-in</button>
      <button type="button" class="bell-item" data-act="demo-advance-one">${icon('arrow-right', 16)} Advance bag →</button>
      <button type="button" class="bell-item" data-act="demo-advance-all">${icon('fast-forward', 16)} Advance all →</button>
      <button type="button" class="bell-item" data-act="demo-raise">${icon('alert-triangle', 16)} Raise exception</button>
      <button type="button" class="bell-item" data-act="demo-resolve">${icon('check-circle', 16)} Resolve exception</button>
      <button type="button" class="bell-item" data-act="demo-reply">${icon('message-circle', 16)} Reply as support</button>
    ` : ''}
    <button type="button" class="bell-item" data-act="demo-reset">${icon('rotate-ccw', 16)} Reset demo data</button>
    <button type="button" class="bell-item" style="color:var(--danger)" data-act="logout">${icon('log-out', 16)} Log out</button>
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
    const current = getCurrent();
    try {
      if (act === 'demo-checkin') { await api.demoSimulateCheckIn(); toast('Checked in — tags and a receipt were created.', 'success'); }
      if (act === 'demo-advance-one') { await api.demoAdvanceBag(current?.activeBagId?.() || null); toast('Bag advanced to its next status.', 'info'); }
      if (act === 'demo-advance-all') { await api.demoAdvanceAll(); toast('Bags advanced.', 'info'); }
      if (act === 'demo-raise') { await api.demoRaiseException(current?.activeBagId?.() || null); toast('An exception was raised on one of your bags.', 'info'); }
      if (act === 'demo-resolve') { await api.demoResolveException(null); toast('An open exception was resolved.', 'success'); }
      if (act === 'demo-reply') { await api.demoReplyAsSupport(current?.activeTicketId?.() || null); toast('Support replied on your ticket.', 'info'); }
    } catch (err) { toast(err.message, 'error'); }
    if (act === 'demo-reset') {
      api.demoReset();
      toast('Demo data reset to the original seed.', 'success');
      closeAllDropdowns();
      navigate('#/');
      return;
    }
    closeAllDropdowns();
    if (current && current.refresh) current.refresh();
  });
}

function wireShellInteractions() {
  document.getElementById('bell-btn')?.addEventListener('click', (e) => { e.stopPropagation(); openBellDropdown(); });
  document.getElementById('profile-btn')?.addEventListener('click', (e) => { e.stopPropagation(); openProfileDropdown(); });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.bell-dropdown') && !e.target.closest('#bell-btn') && !e.target.closest('#profile-btn')) closeAllDropdowns();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAllDropdowns(); });
}

function wrapView(view) {
  return (params, app) => {
    mountShell();
    updateTabHighlight();
    const result = view.render(params, document.getElementById('app'));
    return result || { destroy: view.destroy };
  };
}

/** v7 travelers get the Departure v7 screen; arrival demo travelers keep the legacy one. */
function dual(v7View, legacyView) {
  return (params, app) => wrapView(v7Api.isV7() ? v7View : legacyView)(params, app);
}

function registerRoutes() {
  route('/login', (params, app) => {
    mountBare();
    return loginView.render(params, document.getElementById('app')) || { destroy: loginView.destroy };
  });
  route('/', dual(v7Home, homeView));
  // Departure travelers do not book: Backend's verify opens their collection. Old links land on tracking.
  route('/book', dual(v7Track, bookView));
  route('/booking/:id', dual(v7Track, bookingView));
  route('/track', dual(v7Track, trackView));
  route('/bag/:id', wrapView(bagView));
  route('/receipt/:id', dual(v7Receipt, receiptView));
  route('/support', dual(v7Support, supportView));
  route('/support/new', wrapView(supportView));
  route('/ticket/:id', wrapView(supportView));
  route('/arrival', wrapView(arrivalView));
  route('/arrival/report-missing', wrapView(reportMissingView));
  route('/arrival/resolution', wrapView(resolutionView));
  route('/arrival/rate', wrapView(rateView));
  route('/arrival/complete', wrapView(completeView));
  route('/notifications', dual(v7Notifications, notificationsView));
  route('/profile', dual(v7Profile, profileView));

  setNotFound((app) => {
    mountShell();
    app.innerHTML = `
      <div class="state-block">
        <h1 class="fs-xl">404 — Page not found</h1>
        <p>The page you're looking for doesn't exist.</p>
        <a class="btn btn-primary" href="#/">Back to home</a>
      </div>`;
  });

  setGuard((path) => {
    // Arrival-demo travelers have no city check-in booking any more (departure is the v7 residence collection).
    if (!v7Api.isV7() && (path === '/book' || path.startsWith('/booking/'))) return '#/';
    // v7 (departure) travelers have no arrival/legacy-bag screens.
    if (v7Api.isV7() && (path.startsWith('/arrival') || path.startsWith('/bag/') || path.startsWith('/ticket/') || path === '/support/new')) return '#/';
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
    if (shellMounted) refreshBellBadge();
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
