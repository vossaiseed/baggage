/** Transport app shell: one console for the Transport Manager (home "/"). */
import { isAuthed, getSession } from './session.js';
import { logout, user, S, save } from './data.js';
import { route, setGuard, setNotFound, startRouter, getCurrent } from './router.js';
import { icon, esc } from './ui.js';
import { themeToggleHtml, userChipHtml, mountAppbar, bareThemeToggleHtml, mountThemeToggle } from '../../shared/ui/appbar.js';
import { mountNav } from '../../shared/ui/nav.js';
import { bellHtml, mountBell } from '../../shared/ui/bell.js';
import { getPreset } from '../../shared/rbac.js';
import { voucherPage } from '../../shared/ui/transportVoucherPage.js';
import * as loginView from './views/login.js';
import * as dispatchView from './views/manager/dispatch.js';
import * as windowBoardView from './views/manager/windowBoard.js';
import * as driversView from './views/manager/drivers.js';
import * as trucksView from './views/manager/trucks.js';
import * as reportsView from './views/manager/reports.js';
import * as collectionTripsView from './views/manager/collectionTrips.js';
import * as airportTripsView from './views/manager/airportTrips.js';
import * as tripView from './views/manager/trip.js';

const NAV = [
  { hash: '#/', match: '/', label: 'Dispatch', iconName: 'send' },
  { hash: '#/collection-trips', match: '/collection-trips', label: 'Collection trips', iconName: 'route' },
  { hash: '#/airport-trips', match: '/airport-trips', label: 'Airport trips', iconName: 'plane' },
  { hash: '#/drivers', match: '/drivers', label: 'Drivers', iconName: 'contact' },
  { hash: '#/trucks', match: '/trucks', label: 'Trucks', iconName: 'truck' },
  { hash: '#/window', match: '/window', label: 'Window board', iconName: 'layout-dashboard' },
  { hash: '#/reports', match: '/reports', label: 'Reports', iconName: 'bar-chart-3' },
];
// `/trips/:id` is the detail screen both lists open; `/trips` itself is not a screen.
const PATHS = ['/', '/collection-trips', '/airport-trips', '/trips', '/drivers', '/trucks', '/window', '/reports'];

let shell = false;
const path = () => (location.hash.replace(/^#/, '') || '/').split('?')[0];
const renderIcons = () => window.lucide?.createIcons?.();

function navHtml() {
  const p = path();
  return NAV.map((n) => `<a class="nav-item" href="${n.hash}" title="${esc(n.label)}" ${(n.match === '/' ? p === '/' : p.startsWith(n.match)) ? 'aria-current="page"' : ''}>${icon(n.iconName, 20)}<span class="nav-label-text">${esc(n.label)}</span></a>`).join('');
}

function mountShell() {
  if (shell) { document.getElementById('nav-list').innerHTML = navHtml(); renderIcons(); return; }
  shell = true;
  const s = getSession();
  document.body.innerHTML = `
    <a href="#main" class="skip-link">Skip to main content</a>
    <div id="app-shell">
      <nav class="sidebar" aria-label="Primary"><div class="brand"><span class="brand-name">Check <span class="brand-in">In</span></span><span class="brand-ar">Hajj Baggage Logistics</span></div><div class="stack gap-1" id="nav-list">${navHtml()}</div></nav>
      <header class="topbar">
        <div class="topbar-identity"><span class="badge-env">DEMO</span></div>
        <div class="topbar-actions">${bellHtml()}${themeToggleHtml()}${userChipHtml({ name: s?.name, roleLabel: getPreset(user()?.role)?.label })}</div>
      </header>
      <main id="app" tabindex="-1"></main>
    </div><div id="toast-root" aria-live="polite" aria-atomic="true"></div>`;
  mountAppbar({
    name: s?.name,
    roleLabel: getPreset(user()?.role)?.label,
    employeeId: user()?.id,
    onLogout: () => { logout(); location.hash = '#/login'; },
  });
  renderIcons();
  mountNav();
  mountBell({ getState: S, getUser: user, save });
}
function mountBare() {
  shell = false;
  document.body.innerHTML = `<div id="bare-root"><main id="app" tabindex="-1"></main></div>${bareThemeToggleHtml()}<div id="toast-root" aria-live="polite" aria-atomic="true"></div>`;
  mountThemeToggle();
  renderIcons();
}
const wrap = (view) => (params) => { mountShell(); const r = view.render(params, document.getElementById('app')); renderIcons(); return r || { destroy: view.destroy }; };

route('/login', () => { mountBare(); return loginView.render({}, document.getElementById('app')); });
route('/', wrap(dispatchView));
route('/collection-trips', wrap(collectionTripsView));
route('/airport-trips', wrap(airportTripsView));
route('/airport-trips/vouchers', wrap(voucherPage({ getState: S, getUser: user, back: { href: '#/airport-trips', label: 'Back to airport trips' }, tripHref: (id) => `#/trips/${id}` })));
route('/trips/:id', wrap(tripView));
route('/drivers', wrap(driversView));
route('/trucks', wrap(trucksView));
route('/window', wrap(windowBoardView));
route('/reports', wrap(reportsView));

setNotFound((app) => { mountShell(); app.innerHTML = '<div class="state-block"><h1 class="fs-xl">404</h1><a class="btn btn-primary" href="#/">Back</a></div>'; });

setGuard((p) => {
  if (p !== '/login' && (!isAuthed() || !user())) return '#/login';
  if (p === '/login' && isAuthed() && user()) return '#/';
  if (p === '/login') return true;
  // Pre-"one console" paths (the retired Transport Staff home "/trips", its "/staff" screen).
  if (!PATHS.some((a) => p === a || (a !== '/' && p.startsWith(`${a}/`)))) return '#/';
  if (p === '/trips') return '#/collection-trips';
  return true;
});

startRouter();
setInterval(() => { if (document.visibilityState === 'visible' && !document.querySelector('.overlay, .drawer-overlay') && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) getCurrent()?.poll?.(); }, 15000);
