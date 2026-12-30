/** Airline portal shell: sidebar + routes. All data goes through ../../shared services (airlinePortalService). */
import { SECURE, act, isAuthed, logout, refresh, user, S, save } from './data.js';
import { route, setGuard, setNotFound, startRouter, getCurrent } from './router.js';
import { icon, esc } from './ui.js';
import { themeToggleHtml, userChipHtml, mountAppbar, bareThemeToggleHtml, mountThemeToggle } from '../../shared/ui/appbar.js';
import { mountNav } from '../../shared/ui/nav.js';
import { bellHtml, mountBell } from '../../shared/ui/bell.js';
import { mySummary } from '../../shared/services/airlinePortalService.js';
import { airlineDocsTimeline } from '../../shared/services/airlineDocsService.js';
import { messagesPage } from '../../shared/ui/airlineMessages.js';
import { unreadMessages } from '../../shared/services/airlineMessageService.js';
import * as loginView from './views/login.js';
import * as flightsView from './views/flights.js';
import * as flightView from './views/flight.js';
import * as uploadsView from './views/uploads.js';

const NAV = [
  { hash: '#/', match: ['/', '/f/'], label: 'My flights', iconName: 'plane' },
  { hash: '#/uploads', match: '/uploads', label: 'Uploads', iconName: 'upload' },
  { hash: '#/messages', match: '/messages', label: 'Messages', iconName: 'message-square' },
];
let shell = false;
const path = () => (location.hash.replace(/^#/, '') || '/').split('?')[0];
const renderIcons = () => window.lucide?.createIcons?.();
const isOn = (m, p) => (m === '/' ? p === '/' : p.startsWith(m));

function navHtml() {
  const p = path();
  return NAV.map((n) => `<a class="nav-item" href="${n.hash}" title="${esc(n.label)}" ${[n.match].flat().some((m) => isOn(m, p)) ? 'aria-current="page"' : ''}>${icon(n.iconName, 20)}<span class="nav-label-text">${esc(n.label)}</span></a>`).join('');
}
/** The documents follow-up for this airline's own flights: its reminders arrive even when nobody at Check In is signed in. */
function followUp() { if (SECURE) return; try { if (user() && airlineDocsTimeline(S(), { user: user(), now: Date.now() })) save(); } catch (err) { if (window.CHECKIN_DEBUG) console.warn(err); } }

function mountShell() {
  if (shell) { document.getElementById('nav-list').innerHTML = navHtml(); renderIcons(); return; }
  shell = true;
  followUp(); // at once after sign-in, before the bell is drawn
  const u = user();
  const airline = S().airlines.find((a) => a.code === u?.airline_code);
  document.body.innerHTML = `
    <a href="#main" class="skip-link">Skip to main content</a>
    <div id="app-shell">
      <nav class="sidebar" aria-label="Primary"><div class="brand"><span class="brand-name">Check <span class="brand-in">In</span></span><span class="brand-ar">Hajj Baggage Logistics</span></div><div class="stack gap-1" id="nav-list">${navHtml()}</div></nav>
      <header class="topbar">
        <div class="topbar-identity"><span class="badge-env">DEMO</span><span class="fs-sm muted truncate">${esc(airline ? `${airline.name} (${airline.code})` : u?.airline_code || '')}</span></div>
        <div class="topbar-actions">${bellHtml()}${themeToggleHtml()}${userChipHtml({ name: u?.name, roleLabel: `Airline ${u?.airline_code || ''}` })}</div>
      </header>
      <main id="app" tabindex="-1"></main>
    </div><div id="toast-root" aria-live="polite" aria-atomic="true"></div>`;
  mountAppbar({
    name: u?.name,
    roleLabel: `Airline ${u?.airline_code || ''}`,
    employeeId: u?.employee_id,
    onLogout: () => { logout(); location.hash = '#/login'; },
  });
  renderIcons();
  mountNav({ badges: () => { try { const m = mySummary(S(), user(), Date.now()); return { '#/': m.overdue + m.short + m.packToSend, '#/messages': unreadMessages(S(), user()).count }; } catch { return {}; } } });
  mountBell({ getState: S, getUser: user, save, onRead: (id) => act('markNotificationsRead', [id]) });
}
function mountBare() {
  shell = false;
  document.body.innerHTML = `<div id="bare-root"><main id="app" tabindex="-1"></main></div>${bareThemeToggleHtml()}<div id="toast-root" aria-live="polite" aria-atomic="true"></div>`;
  mountThemeToggle();
  renderIcons();
}
const wrap = (view) => (params) => { mountShell(); const r = view.render(params, document.getElementById('app')); renderIcons(); return r || { destroy: view.destroy }; };

route('/login', () => { mountBare(); return loginView.render({}, document.getElementById('app')); });
route('/', wrap(flightsView));
route('/f/:id', wrap(flightView));
route('/uploads', wrap(uploadsView));
const messagesView = messagesPage({ base: '#/messages', airline: true, getState: S, getUser: user, save, run: () => {},
  send: (id, text, done) => act('postMessage', [id, text], null, done), onRead: (id) => act('markThreadRead', [id]),
  headerHtml: () => '<header class="page-header"><div><h1 class="fs-xl">Messages</h1><p class="muted fs-sm">One conversation per flight with Check In\'s Backend Team and Operations. Reminders about your documents are kept here too.</p></div></header>' });
route('/messages', wrap(messagesView));
route('/messages/:id', wrap(messagesView));
setNotFound((app) => { mountShell(); app.innerHTML = '<div class="state-block"><h1 class="fs-xl">404</h1><a class="btn btn-primary" href="#/">Back to my flights</a></div>'; });
setGuard((p) => {
  if (p !== '/login' && !isAuthed()) return '#/login';
  if (p === '/login' && isAuthed()) return '#/';
  return true;
});
/** Nothing of the data is in this browser until the server has sent it. */
async function start() {
  if (SECURE) {
    try { await refresh(true); } catch (err) {
      if (!err.signedOut) {
        mountBare();
        document.getElementById('app').innerHTML = `<div class="state-block"><h1 class="fs-xl">Cannot open the portal</h1><p class="muted">${esc(err.message)}</p><button type="button" class="btn btn-primary" id="again">Try again</button></div>`;
        document.getElementById('again').addEventListener('click', start);
        return;
      }
    }
  }
  startRouter();
}
start();
let asked = 0;
/** The server is asked every 15 s for what changed, and in full every 5 minutes, because reminders depend on the time. */
async function follow() {
  if (document.visibilityState !== 'visible' || !isAuthed()) return;
  asked += 1;
  try { await refresh(asked % 20 === 0); } catch (err) { if (err.signedOut) location.hash = '#/login'; }
}
if (SECURE) setInterval(follow, 15000);
setInterval(followUp, 15000);
setInterval(() => { if (document.visibilityState === 'visible' && !document.querySelector('.overlay, .drawer-overlay') && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) getCurrent()?.poll?.(); }, 15000);
