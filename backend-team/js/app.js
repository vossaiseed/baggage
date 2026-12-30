/** Backend Team app shell: sidebar + routes. All data goes through ../../shared services. */
import { isAuthed, getSession } from './session.js';
import { logout, user, S, save, run } from './data.js';
import { route, setGuard, setNotFound, startRouter, getCurrent } from './router.js';
import { icon, esc } from './ui.js';
import { themeToggleHtml, userChipHtml, mountAppbar, bareThemeToggleHtml, mountThemeToggle } from '../../shared/ui/appbar.js';
import { mountNav } from '../../shared/ui/nav.js';
import { bellHtml, mountBell } from '../../shared/ui/bell.js';
import { dashboardTiles } from '../../shared/services/backendService.js';
import { deskSummary } from '../../shared/services/checkinDeskService.js';
import { getPreset } from '../../shared/rbac.js';
import * as loginView from './views/login.js';
import * as dashboardView from './views/dashboard.js';
import * as collectionView from './views/collection.js';
import * as checkinView from './views/checkin.js';
import * as checkinFlightView from './views/checkinFlight.js';
import * as tagsView from './views/tags.js';
import * as boardingView from './views/boarding.js';
import * as manifestView from './views/manifest.js';
import * as airlineDocsView from './views/airlineDocs.js';
import { messagesPage } from '../../shared/ui/airlineMessages.js';
import { sectionHeaderHtml } from './tagsSection.js';
import { airlineDocsTimeline } from '../../shared/services/airlineDocsService.js';

const NAV = [
  { hash: '#/', match: '/', label: 'Dashboard', iconName: 'layout-dashboard' },
  { hash: '#/data', match: '/data', label: 'Data collection', iconName: 'database' },
  { hash: '#/checkin', match: '/checkin', label: 'Check-in', iconName: 'clipboard-check' },
  { hash: '#/tags', match: ['/tags', '/boarding', '/airline-docs'], label: 'Tags & boarding pass', iconName: 'tag' }, // one section, three tabs (tagsSection.js)
  { hash: '#/manifest', match: '/manifest', label: 'Manifest', iconName: 'plane' },
];
let shell = false;
const path = () => (location.hash.replace(/^#/, '') || '/').split('?')[0];
const renderIcons = () => window.lucide?.createIcons?.();

function navHtml() {
  const p = path();
  return NAV.map((n) => `<a class="nav-item" href="${n.hash}" title="${esc(n.label)}" ${[n.match].flat().some((m) => (m === '/' ? p === '/' : p.startsWith(m))) ? 'aria-current="page"' : ''}>${icon(n.iconName, 20)}<span class="nav-label-text">${esc(n.label)}</span></a>`).join('');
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
    employeeId: user()?.employee_id,
    onLogout: () => { logout(); location.hash = '#/login'; },
  });
  renderIcons();
  mountNav({ badges: () => ({ '#/data': dashboardTiles(S()).data_rows_pending, '#/checkin': user() ? deskSummary(S(), user()).needsDesk : 0 }) });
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
route('/', wrap(dashboardView));
route('/data', wrap(collectionView));
route('/checkin', wrap(checkinView));
route('/checkin/f/:id', wrap(checkinFlightView));
route('/tags', wrap(tagsView));
route('/boarding', wrap(boardingView));
route('/airline-docs', wrap(airlineDocsView));
const messagesView = messagesPage({ base: '#/airline-docs/messages', airline: false, getState: S, getUser: user, save, run,
  headerHtml: () => `${sectionHeaderHtml('airline', 'Messages with the airlines, one conversation per flight. Operations sees and answers the same ones.')}<p class="fs-sm"><a href="#/airline-docs">← Documents by flight</a></p>` });
route('/airline-docs/messages', wrap(messagesView));
route('/airline-docs/messages/:id', wrap(messagesView));
route('/manifest', wrap(manifestView));
setNotFound((app) => { mountShell(); app.innerHTML = '<div class="state-block"><h1 class="fs-xl">404</h1><a class="btn btn-primary" href="#/">Back to dashboard</a></div>'; });
setGuard((p) => {
  if (p !== '/login' && (!isAuthed() || !user())) return '#/login';
  if (p === '/login' && isAuthed() && user()) return '#/';
  if (p === '/verification') return '#/tags'; // the Tag verification page moved into Tags (Problem scans)
  return true;
});
startRouter();
/** The airline documents follow-up (reminder, deadline, escalation), once per flight and cut-off; Backend, Ops and the airline portal may each send it. */
const warnDocs = () => { try { if (user() && airlineDocsTimeline(S(), { user: user(), now: Date.now() })) save(); } catch (err) { if (window.CHECKIN_DEBUG) console.warn(err); } };
warnDocs(); setInterval(warnDocs, 15000);
setInterval(() => { if (document.visibilityState === 'visible' && !document.querySelector('.overlay, .drawer-overlay') && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) getCurrent()?.poll?.(); }, 15000);
