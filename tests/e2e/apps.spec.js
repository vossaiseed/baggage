/**
 * Browser checks for the static suite — the things only a real browser can answer:
 * every app boots its ES modules without a console error, the route guards hold, the demo seeds
 * itself, and two different role apps really do share one store.
 *
 * Run with `npm run test:browser` (uses the Chrome already installed; no download).
 */
import { test, expect } from '@playwright/test';
import { fakeSupabase as fakeDb } from '../helpers/fakeSupabase.js';

const DEPARTURE_APPS = [
  ['pilgrim', 'Traveler'],
  ['backend-team', 'Backend'],
  ['checkin-staff', 'Check-in'],
  ['transport', 'Transport'],
  ['warehouse-staff', 'Warehouse'],
  ['airport-coordinator', 'Airport'],
  ['window-monitor', 'Window Monitor'],
  ['operations-manager', 'Operations'],
  ['system-admin', 'System Admin'],
  ['airline-portal', 'Airline portal'],
];
const ARRIVAL_APPS = ['accommodation-receiving-staff', 'delivery-staff', 'driver', 'airline-ground-handler'];

/**
 * Collect console errors and page exceptions for the life of a page. Chrome asks every page for
 * /favicon.ico whether or not it declares one; the arrival apps do not, and that 404 is the
 * browser's noise, not the app's.
 */
function watchErrors(page) {
  const errors = [];
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (/favicon/.test(m.location()?.url || '')) return;
    errors.push(`${m.text()} (${m.location()?.url || 'no url'})`);
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

/** The apps start empty; most checks here need the sample pilgrims, flights and bags, so switch them on. */
const SCHEDULE = (codes) => `flight,flight_date,departure_time,baggage_cutoff_time,airport\n${codes.map((c) => `${c},${new Date(Date.now() + 27 * 3600e3).toISOString().slice(0, 10)},12:00,06:00,JED`).join('\n')}`;
const withSampleData = (context) => context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; });
test.beforeEach(async ({ context }) => { await withSampleData(context); });

/** Sign a staff account in through its own login form. */
async function signIn(page, app, employeeId, { otp = null } = {}) {
  await page.goto(`/${app}/index.html#/login`);
  await page.fill('#employeeId', employeeId);
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  if (otp) {
    await page.fill('#otp', otp);
    await page.click('button[type="submit"]');
  }
  await expect(page.locator('.sidebar, .wb-topbar').first()).toBeVisible();
}

/**
 * Click an action that lives behind a ⋯ overflow menu (shared/ui/overflow.js).
 * Rare and destructive actions moved there in the action-ladder pass, so a test that used to
 * click them directly now has to open the menu first — exactly as a person does.
 * @param {import('@playwright/test').Page} page
 * @param {string} selector the item's own `data-*` selector, unchanged by the move
 */
async function clickInOverflow(page, selector) {
  const menu = page.locator('[data-overflow]').filter({ has: page.locator(selector) }).first();
  await menu.locator('.overflow-btn').click();
  await page.locator(selector).first().click();
}

test.describe('every app boots', () => {
  test('the landing page lists every departure app and links them', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/index.html');
    for (const [, label] of DEPARTURE_APPS) {
      await expect(page.getByText(label, { exact: false }).first()).toBeVisible();
    }
    await expect(page.locator('.role-card[aria-disabled="true"]')).toHaveCount(0); // nothing is "coming in phase N" any more
    expect(errors).toEqual([]);
  });

  for (const [app] of DEPARTURE_APPS) {
    test(`${app} loads its modules and guards its routes`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(`/${app}/index.html#/`);
      await page.waitForLoadState('networkidle');
      // unauthenticated, every staff console redirects to its own login
      if (app !== 'pilgrim') await expect(page).toHaveURL(/#\/login$/);
      await expect(page.locator('#app')).toBeVisible();
      expect(errors, `${app} console errors`).toEqual([]);
    });
  }

  for (const app of ARRIVAL_APPS) {
    test(`${app} (arrival, untouched) still loads`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto(`/${app}/index.html`);
      await page.waitForLoadState('networkidle');
      await expect(page.locator('#app')).toBeVisible();
      expect(errors, `${app} console errors`).toEqual([]);
    });
  }
});

test.describe('the account menu', () => {
  // Shells built on mountAppbar: the chip opens the menu appbar.js builds, Sign out inside it.
  const APPBAR = [
    ['backend-team', 'BE-001', { otp: null }],
    ['transport', 'TM-001', { otp: null }],
    ['warehouse-staff', 'WM-001', { otp: null }],
    ['operations-manager', 'OPS-001', { otp: null }],
    ['system-admin', 'ADM-001', { otp: '123456' }],
  ];
  // The documented exception: these keep their own dropdown because it also carries demo-mode
  // tooling, so they take themeRowHtml()/wireThemeRow() instead of the menu appbar.js builds.
  const OWN_DROPDOWN = [
    ['checkin-staff', 'CHK-001', { otp: null }],
    ['airport-coordinator', 'APC-001', { otp: null }],
  ];

  for (const [app, id, opts] of APPBAR) {
    test(`${app} (${id}): the chip names who is signed in and Sign out lives in its menu`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.setViewportSize({ width: 1280, height: 800 });
      await signIn(page, app, id, opts);

      // the identity cluster is held to the inline end of the bar, and nothing hangs directly off .topbar
      await expect(page.locator('.topbar .topbar-actions #user-chip')).toBeVisible();
      await expect(page.locator('.topbar > #logout')).toHaveCount(0);
      await expect(page.locator('.sidebar #logout')).toHaveCount(0); // not at the foot of the sidebar

      await expect(page.locator('.user-menu')).toHaveCount(0);
      await page.click('#user-chip');
      const menu = page.locator('.user-menu');
      await expect(menu).toContainText(id);
      await expect(menu.locator('[data-act="logout"]')).toContainText('Sign out');
      await expect(page.locator('#user-chip')).toHaveAttribute('aria-expanded', 'true');

      await page.keyboard.press('Escape');               // closes without signing out
      await expect(page.locator('.user-menu')).toHaveCount(0);

      await page.click('#user-chip');
      await page.click('.user-menu [data-act="logout"]');
      await expect(page.locator('.sidebar')).toHaveCount(0);
      expect(errors, `${app} console errors`).toEqual([]);
    });
  }

  for (const [app, id, opts] of OWN_DROPDOWN) {
    test(`${app} (${id}): keeps its own dropdown, and Sign out is still in it`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.setViewportSize({ width: 1280, height: 800 });
      await signIn(page, app, id, opts);

      await expect(page.locator('.topbar .topbar-actions #profile-btn')).toBeVisible();
      await expect(page.locator('.topbar > #logout')).toHaveCount(0);
      await expect(page.locator('.sidebar #logout')).toHaveCount(0);

      await page.click('#profile-btn');
      const dd = page.locator('.bell-dropdown');
      await expect(dd.locator('[data-theme-mode="system"]')).toBeVisible(); // the theme row, not the quick toggle alone
      await expect(dd.locator('[data-act="logout"]')).toContainText('Sign out');

      await dd.locator('[data-act="logout"]').click();
      await expect(page.locator('.sidebar')).toHaveCount(0);
      expect(errors, `${app} console errors`).toEqual([]);
    });
  }
});

test.describe('light / dark mode', () => {
  const THEMED = [
    ['backend-team', 'BE-001', { otp: null }],
    ['checkin-staff', 'CHK-001', { otp: null }],
    ['transport', 'TM-001', { otp: null }],
    ['warehouse-staff', 'WM-001', { otp: null }],
    ['airport-coordinator', 'APC-001', { otp: null }],
    ['window-monitor', 'MON-001', { otp: null }],
    ['operations-manager', 'OPS-001', { otp: null }],
    ['system-admin', 'ADM-001', { otp: '123456' }],
  ];
  const theme = (page) => page.evaluate(() => document.documentElement.dataset.theme);
  const mode = (page) => page.evaluate(() => localStorage.getItem('rabel_theme'));
  const bodyLum = (page) => page.evaluate(() => {
    const m = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g).map(Number);
    return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255;
  });

  for (const [app, id, opts] of THEMED) {
    test(`${app} (${id}): the top-bar toggle switches Light ⇄ Dark and remembers it`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.emulateMedia({ colorScheme: 'light' }); // "system" is the default mode, so pin the OS
      await signIn(page, app, id, opts);
      expect(await theme(page)).toBe('light');
      const light = await bodyLum(page);
      await expect(page.locator('.topbar #theme-toggle')).toBeVisible();

      await page.click('#theme-toggle');
      expect(await theme(page)).toBe('dark');
      expect(await mode(page)).toBe('dark'); // the toggle always lands on an explicit mode
      expect(await bodyLum(page)).toBeLessThan(0.2);
      expect(light).toBeGreaterThan(0.6);

      await page.reload();                                // remembered, and applied before the app draws
      await page.waitForSelector('#theme-toggle');
      expect(await theme(page)).toBe('dark');

      await page.click('#theme-toggle');                  // and back
      expect(await theme(page)).toBe('light');
      expect(await mode(page)).toBe('light');
      expect(errors, `${app} console errors`).toEqual([]);
    });
  }

  test('the three-way control in the account menu hands the theme back to the OS', async ({ page }) => {
    const errors = watchErrors(page);
    await page.emulateMedia({ colorScheme: 'dark' });
    await signIn(page, 'backend-team', 'BE-001');
    expect(await theme(page)).toBe('dark');               // no stored mode → follow the OS

    await page.click('#user-chip');
    await page.click('.user-menu [data-theme-mode="light"]');
    expect(await theme(page)).toBe('light');              // an explicit mode wins over the OS
    expect(await mode(page)).toBe('light');

    await page.click('.user-menu [data-theme-mode="system"]');
    expect(await theme(page)).toBe('dark');               // and handing it back follows the OS again
    await expect(page.locator('.user-menu [data-theme-mode="system"]')).toHaveAttribute('aria-pressed', 'true');
    expect(errors).toEqual([]);
  });

  test('the Traveler app has the toggle too', async ({ page }) => {
    const errors = watchErrors(page);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/pilgrim/index.html?seed=departure#/login');
    await page.waitForLoadState('networkidle');
    const passport = await page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7')).travelers.find((t) => t.nusuk_id === '2000000001').passport);
    await page.fill('#idOrRef', '2000000001');
    await page.fill('#passport', passport);
    await page.click('#login-submit');
    await page.fill('#otp', '123456');
    await page.click('#otp-form button[type="submit"]');
    await expect(page.locator('.tabbar')).toBeVisible();
    await page.click('#theme-toggle');
    expect(await theme(page)).toBe('dark');
    expect(await bodyLum(page)).toBeLessThan(0.2);
    expect(errors).toEqual([]);
  });

  test('one choice covers every console, even before signing in, and printing is always on white', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await signIn(page, 'backend-team', 'BE-001');
    await page.click('#theme-toggle');
    await page.goto('/warehouse-staff/index.html#/login'); // a different console, not signed in
    await page.waitForSelector('#employeeId');
    expect(await theme(page)).toBe('dark');                 // the login screen has a theme before there is a session

    await page.emulateMedia({ media: 'print' });
    expect(await bodyLum(page)).toBeGreaterThan(0.6);       // dark is a screen-only look
    await page.emulateMedia({ media: 'screen' });
    expect(await bodyLum(page)).toBeLessThan(0.2);
  });
});

test.describe('Supabase sync between devices', () => {
  /** The two database functions, answered in memory and shared by every "device". */
  async function connect(db, context) {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    await context.addInitScript(() => { window.CHECKIN_CONFIG = { supabase: { url: 'https://fake-supabase.test', publishableKey: 'sb_publishable_test' } }; });
    await withSampleData(context);
    await context.route('https://fake-supabase.test/**', async (route) => {
      const req = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const r = db.handle(new URL(req.url()).pathname.split('/rpc/')[1], req.postDataJSON());
      return route.fulfill({ status: r.status, headers: cors, contentType: 'application/json', body: JSON.stringify(r.body) });
    });
  }

  test('what one device does shows up on another without a reload', async ({ browser }) => {
    const db = fakeDb();
    const [one, two] = [await browser.newContext(), await browser.newContext()];
    await connect(db, one);
    await connect(db, two);
    const [a, b] = [await one.newPage(), await two.newPage()];
    const errors = [...[a, b].map(watchErrors)];

    await signIn(a, 'backend-team', 'BE-001');
    await expect.poll(() => db.table('travelers').length).toBeGreaterThan(0); // the first device filled the database
    await signIn(b, 'backend-team', 'BE-001');
    await a.goto('/backend-team/index.html#/data');
    await b.goto('/backend-team/index.html#/data');
    const pending = (page) => page.getByRole('button', { name: 'Match & verify' }).count();
    await expect.poll(() => pending(b)).toBeGreaterThan(0);
    const before = await pending(b);

    await a.getByRole('button', { name: /^Verify all \d+ matched/ }).click();
    await a.getByRole('button', { name: /^Verify all \d+$/ }).click(); // it asks first
    await expect.poll(() => db.table('travelers').filter((t) => t.data_verified).length).toBeGreaterThan(0);
    await expect.poll(() => pending(b), { timeout: 15000 }).toBeLessThan(before); // B redrew itself
    expect(errors.flat()).toEqual([]);
    await one.close();
    await two.close();
  });

  test('two devices that open a collection without seeing each other both keep it', async ({ browser }) => {
    const db = fakeDb();
    const [one, two] = [await browser.newContext(), await browser.newContext()];
    await connect(db, one);
    await connect(db, two);
    // registered after `connect`, so it is asked first; `setOffline` would not stop an intercepted request
    let signal = true;
    await two.route('https://fake-supabase.test/**', (route) => (signal ? route.fallback() : route.abort('internetdisconnected')));
    const [a, b] = [await one.newPage(), await two.newPage()];
    const errors = [...[a, b].map(watchErrors)];
    // Travelers do not book: a Backend desk verifying a traveler is what creates the visit and the bags.
    const verify = async (page, id) => {
      await page.locator(`[data-verify="${id}"]`).click();
      await expect(page.locator(`[data-verify="${id}"]`)).toHaveCount(0);
    };
    const openDesk = async (page) => {
      await signIn(page, 'backend-team', 'BE-001');
      await page.goto('/backend-team/index.html#/data');
      await expect(page.locator('[data-verify]').first()).toBeVisible();
    };
    // two seeded travelers with no collection yet; the second one's address needs its area linked first
    await openDesk(a);
    await a.locator('[data-map="TRV-2000000014"]').click();
    await expect.poll(() => db.table('travelers').length).toBeGreaterThan(0);
    await openDesk(b);
    await expect(b.locator('[data-map="TRV-2000000014"]')).toHaveCount(0, { timeout: 15000 });
    const before = db.table('bags').length;

    signal = false; // the second desk loses signal before the first one verifies
    await verify(b, 'TRV-2000000014');
    await verify(a, 'TRV-2000000004');
    await expect.poll(() => db.table('bags').length).toBeGreaterThan(before);
    const firstOnly = db.table('bags').length;
    await expect(b.locator('#sync-note')).toContainText('Not syncing');
    signal = true;
    await expect.poll(() => db.table('bags').length, { timeout: 15000 }).toBeGreaterThan(firstOnly);

    const bags = db.table('bags');
    const booked = db.table('collection_assignments').map((x) => x.traveler_id);
    for (const id of ['TRV-2000000004', 'TRV-2000000014']) {
      expect(booked).toContain(id);
      expect(bags.filter((x) => x.traveler_id === id).length).toBeGreaterThan(0);
    }
    expect(new Set(bags.map((x) => x.id)).size).toBe(bags.length);
    expect(errors.flat().filter((e) => !/Failed to load resource|ERR_INTERNET_DISCONNECTED|\[sync\]/.test(e))).toEqual([]);
    await one.close();
    await two.close();
  });

  test('an automated browser never reaches the real database, even with the key set', async ({ page }) => {
    const sent = [];
    page.on('request', (r) => { if (/supabase/.test(r.url()) && r.url().includes('/rest/')) sent.push(r.url()); });
    await signIn(page, 'backend-team', 'BE-001');
    await page.waitForTimeout(1500);
    expect(sent).toEqual([]);
  });
});

test.describe('starting with no sample data', () => {
  const CONSOLES = [
    ['backend-team', 'BE-001', { otp: null }],
    ['checkin-staff', 'CHK-001', { otp: null }],
    ['transport', 'TM-001', { otp: null }],
    ['warehouse-staff', 'WM-001', { otp: null }],
    ['airport-coordinator', 'APC-001', { otp: null }],
    ['window-monitor', 'MON-001', { otp: null }],
    ['operations-manager', 'OPS-001', { otp: null }],
    ['system-admin', 'ADM-001', { otp: '123456' }],
  ];
  for (const [app, id, opts] of CONSOLES) {
    test(`${app} (${id}): every screen opens on an empty database`, async ({ browser }) => {
      const context = await browser.newContext(); // a clean browser with the real default: no sample data
      const page = await context.newPage();
      const errors = watchErrors(page);
      await signIn(page, app, id, opts);
      const screens = await page.$$eval('.nav-item', (links) => links.map((l) => l.getAttribute('href')));
      for (const hash of screens.length ? screens : ['#/']) {
        await page.goto(`/${app}/index.html${hash}`);
        await expect(page.locator('#app')).not.toBeEmpty();
      }
      const counts = await page.evaluate(() => {
        const s = JSON.parse(localStorage.getItem('rabel_v7'));
        return [s.travelers.length, s.flights.length, s.bags.length, s.users.filter((u) => u.status !== 'Disabled').length === 8]; // one active account per login role
      });
      expect(counts).toEqual([0, 0, 0, true]);
      expect(errors, `${app} console errors`).toEqual([]);
      await context.close();
    });
  }
});

test.describe('nothing made up', () => {
  const ALL_APPS = [...DEPARTURE_APPS.map(([app]) => app), ...ARRIVAL_APPS];

  test('no sign-in page offers demo accounts or demo travelers', async ({ browser }) => {
    test.setTimeout(90000);
    const context = await browser.newContext(); // the real default: no sample data
    const page = await context.newPage();
    for (const app of ALL_APPS) {
      await page.goto(`/${app}/index.html#/login`);
      await expect(page.locator('#app form').first()).toBeVisible();
      await expect(page.locator('.demo-chip'), app).toHaveCount(0);
      await expect(page.locator('#app'), app).not.toContainText(/demo (accounts?|travelers)/i);
    }
    await context.close();
  });

  // the apps with their own stores: [app, sign-in, store key, lists that must be empty]
  const OLD_STORES = [
    ['accommodation-receiving-staff', 'ACC-001', 'rabel_ui_accommodation-receiving-staff', ['pilgrims', 'bags', 'trips']],
    ['airline-ground-handler', 'AL-GA-01', 'rabel_ui_airline-ground-handler', ['pilgrims', 'bags', 'flights']],
    ['airport-coordinator', 'APC-001', 'rabel_ui_airport-coordinator', ['depPilgrims', 'depBags', 'depTrips', 'arrFlights']],
    ['delivery-staff', 'DLV-001', 'rabel_ui_delivery-staff', ['pilgrims', 'bags', 'runs']],
    ['driver', 'DRV-001', 'rabel_ui_driver', ['bags', 'trips']],
  ];
  for (const [app, id, key, lists] of OLD_STORES) {
    test(`${app}: the staff account still works and every screen opens empty`, async ({ browser }) => {
      const context = await browser.newContext();
      const page = await context.newPage();
      const errors = watchErrors(page);
      // a browser that still holds the old sample set must lose it
      await page.goto(`/${app}/index.html#/login`);
      await page.evaluate(([k, ls]) => localStorage.setItem(k, JSON.stringify({ __v: 1, session: null, staff: [], ...Object.fromEntries(ls.map((l) => [l, [{ id: 'OLD' }]])) })), [key, lists]);
      await page.reload();
      await page.fill('#employeeId', id);
      await page.fill('#pin', '1234');
      await page.click('button[type="submit"]');
      await page.waitForSelector('.nav-item', { timeout: 10000 });
      const screens = await page.$$eval('.nav-item', (links) => [...new Set(links.map((l) => l.getAttribute('href')))].filter((h) => h?.startsWith('#')));
      for (const hash of screens) {
        await page.goto(`/${app}/index.html${hash}`);
        await page.waitForTimeout(500);
      }
      const sizes = await page.evaluate(([k, ls]) => { const s = JSON.parse(localStorage.getItem(k)); return ls.map((l) => (s[l] || []).length); }, [key, lists]);
      expect(sizes).toEqual(lists.map(() => 0));
      expect(errors, `${app} console errors`).toEqual([]);
      await context.close();
    });
  }

  test('your own Nusuk, airline and Hajj Mission files take a pilgrim from upload to sign-in', async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = watchErrors(page);
    await signIn(page, 'backend-team', 'BE-001');
    // the airline, as Admin would add it, and the flight, from the schedule Ops uploads — no upload makes a flight
    const flightId = await page.evaluate(async (csv) => {
      const { getStore } = await import('/shared/store.js');
      const adm = await import('/shared/services/adminService.js');
      const fl = await import('/shared/services/flightService.js');
      const store = getStore();
      const s = store.get();
      adm.createAirline(s, { code: 'SV', name: 'Saudia', btic_codes: '065' }, { user: s.users.find((u) => u.id === 'ADM-001'), now: Date.now() });
      fl.importFlightSchedule(s, csv, { user: s.users.find((u) => u.id === 'OPS-001'), now: Date.now() });
      store.save();
      return s.flights[0].id;
    }, SCHEDULE(['SV 1821']));
    await page.goto('/backend-team/index.html#/data');
    const upload = async (button, csv) => {
      await page.getByRole('button', { name: button }).first().click();
      await expect(page.locator('#feed')).toHaveCount(0); // no made-up airline feed
      await page.fill('#t', csv);
      await page.click('#go');
      await expect(page.locator('#go')).toHaveCount(0);
    };
    await upload('Import Nusuk file', 'nusuk_id,name,passport,flight,building,district\n3000000001,My Pilgrim,ZZ1234567,SV 1821,My Hotel,Aziziyah');
    await upload('Import airline file', 'booking_ref,passport,name,flight\nSVTEST,ZZ1234567,My Pilgrim,SV 1821');
    await upload('Import Hajj Mission file', 'passport,name,group_no\nZZ1234567,My Pilgrim,G1');
    await page.getByRole('button', { name: 'Match & verify' }).first().click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7')).travelers.map((t) => [t.name, t.data_verified, t.flight_id, t.collection_area_id])))
      .toEqual([['My Pilgrim', true, flightId, 'AREA-AZIZIYAH']]);
    // verifying arranged the visit: the bags the airline allows wait for the airline's own tags — Check In makes none
    const statuses = () => page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7')).bags.map((b) => b.status));
    expect(await statuses()).toEqual(['Data Verified', 'Data Verified']);
    // the airline's documents file brings the boarding pass and the tags
    await page.goto('/backend-team/index.html#/airline-docs');
    await page.click('#docs-import');
    await page.fill('#t', `booking_ref,passport,flight,flight_date,boarding_pass_no,tag_no\nSVTEST,ZZ1234567,SV 1821,,BP7001,0650000001\nSVTEST,ZZ1234567,SV 1821,,BP7001,0650000002`);
    await page.click('#go');
    await expect(page.locator('#go')).toHaveCount(0);
    await expect.poll(statuses).toEqual(['Tag Assigned', 'Tag Assigned']);

    await page.goto('/pilgrim/index.html#/login');
    await page.fill('#idOrRef', '3000000001');
    await page.fill('#passport', 'ZZ1234567');
    await page.click('#login-submit');
    await page.fill('#otp', '123456');
    await page.click('#otp-form button[type="submit"]');
    await expect(page.locator('.tabbar')).toBeVisible();
    await expect(page.locator('.tabbar .tab-link')).toHaveText(['Home', 'Track', 'Receipt', 'Support', 'Profile']);
    await expect(page.locator('#app')).toContainText('Bag tracking');
    await expect(page.locator('#app')).toContainText('Baggage handover receipt');
    await page.goto('/pilgrim/index.html#/book'); // an old link lands on tracking, not on a booking form
    await expect(page.getByRole('heading', { name: 'Track my bags' })).toBeVisible();
    await expect(page.getByRole('button', { name: /book|confirm/i })).toHaveCount(0);
    await page.click('.tabbar a[href="#/receipt/latest"]');
    await expect(page.locator('.tabbar [aria-current="page"]')).toHaveText('Receipt');
    await expect(page.locator('#app')).toContainText('Your receipt appears here once');
    await page.click('.tabbar a[href="#/profile"]');
    await page.fill('#flat_no', '77');
    await page.fill('#contact_phone', '+966511111111');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.locator('#app')).toContainText('2 changes logged');
    expect(errors).toEqual([]);
    await context.close();
  });

  test('Data collection folds each flight away and back, one at a time or all at once', async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = watchErrors(page);
    await signIn(page, 'backend-team', 'BE-001');
    await page.evaluate(async (csv) => {
      const { getStore } = await import('/shared/store.js');
      const adm = await import('/shared/services/adminService.js');
      const be = await import('/shared/services/backendService.js');
      const store = getStore();
      const s = store.get();
      const as = (id) => ({ user: s.users.find((u) => u.id === id), now: Date.now() });
      adm.createAirline(s, { code: 'SV', name: 'Saudia', btic_codes: '065' }, as('ADM-001'));
      adm.createAirline(s, { code: 'GA', name: 'Garuda Indonesia', btic_codes: '126' }, as('ADM-001'));
      (await import('/shared/services/flightService.js')).importFlightSchedule(s, csv, as('OPS-001'));
      be.importNusukFile(s, 'nusuk_id,name,passport,flight,building,district\n3000000011,One Pilgrim,ZZ0000011,SV 1821,Hotel A,Aziziyah\n3000000012,Two Pilgrim,ZZ0000012,GA 981,Hotel B,Shisha', as('BE-001'));
      store.save();
    }, SCHEDULE(['SV 1821', 'GA 981']));
    await page.goto('/backend-team/index.html#/data');
    const sv = page.getByRole('button', { name: /^SV 1821/ });
    const ga = page.getByRole('button', { name: /^GA 981/ });
    await expect(sv).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByText('One Pilgrim')).toBeVisible();
    await sv.click();
    await expect(page.getByRole('button', { name: /^SV 1821/ })).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByText('One Pilgrim')).toBeHidden();
    await expect(page.getByText('Two Pilgrim')).toBeVisible(); // only that flight folds
    await expect(page.locator('section.card', { has: sv })).toContainText('1 traveler(s)'); // its counts stay in view
    await page.getByRole('button', { name: 'Collapse all' }).click();
    await expect(ga).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByText('Two Pilgrim')).toBeHidden();
    await page.getByRole('button', { name: 'Expand all' }).click();
    await expect(page.getByText('One Pilgrim')).toBeVisible();
    await expect(page.getByText('Two Pilgrim')).toBeVisible();
    await page.selectOption('#view', 'all'); // one list: nothing to fold
    await expect(page.locator('[data-fold]')).toHaveCount(0);
    await expect(page.locator('#fold-all')).toHaveCount(0);
    expect(errors).toEqual([]);
    await context.close();
  });

  test('a traveler verified before their address had an area gets bags as soon as Backend links it', async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = watchErrors(page);
    await signIn(page, 'backend-team', 'BE-001');
    await page.evaluate(async (csv) => {
      const { getStore } = await import('/shared/store.js');
      const adm = await import('/shared/services/adminService.js');
      const be = await import('/shared/services/backendService.js');
      const store = getStore();
      const s = store.get();
      const ctx = (id) => ({ user: s.users.find((u) => u.id === id), now: Date.now() });
      adm.importAirlinePolicyFile(s, 'code,name,btic_codes\nSV,Saudia,065', ctx('ADM-001'));
      (await import('/shared/services/flightService.js')).importFlightSchedule(s, csv, ctx('OPS-001'));
      be.importNusukFile(s, 'nusuk_id,name,passport,flight,building,flat_no,district\n3000000002,Far Away,ZZ7654321,SV 1821,My Hotel,9,Nowhere', ctx('BE-001'));
      be.importAirlineFile(s, 'booking_ref,passport,name,flight\nSVLATE,ZZ7654321,Far Away,SV 1821', ctx('BE-001'));
      be.importHajjMissionFile(s, 'passport,name,group_no\nZZ7654321,Far Away,G2', ctx('BE-001'));
      store.save();
    }, SCHEDULE(['SV 1821']));
    await page.goto('/backend-team/index.html#/data');
    await page.locator('[data-verify]').click();
    await expect(page.locator('#app')).toContainText('No bags yet — The address is not linked to a collection area.');
    await page.locator('[data-map]').click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7')).bags.map((b) => b.status)))
      .toEqual(['Data Verified', 'Data Verified']); // they wait for the airline's tags
    await expect(page.locator('#app')).not.toContainText('No bags yet');
    expect(errors).toEqual([]);
    await context.close();
  });
});

// The owner asked for these two screens by name. A merge once swapped them for other versions without anyone
// noticing, so they are pinned here: change them only when the owner asks.
test.describe('the Tags page and the flight-first Check-in home', () => {
  test('Backend → Tags: every tagged bag with a flight filter; no import list, no label sheet, no Print (the airline prints the tags)', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/backend-team/index.html?seed=departure#/login');
    await page.waitForLoadState('networkidle');
    await signIn(page, 'backend-team', 'BE-001');
    await page.goto('/backend-team/index.html#/data');
    await page.getByRole('button', { name: /^Verify all \d+ matched/ }).click();
    await page.getByRole('button', { name: /^Verify all \d+$/ }).click();
    await page.goto('/backend-team/index.html#/tags');

    const rows = page.locator('tbody tr:has(td[data-label="Airline tag"])');
    await expect(rows.first()).toBeVisible();
    await expect(page.locator('#app').getByRole('button', { name: /Print/ })).toHaveCount(0); // removed at the owner's request
    await expect(page.getByRole('button', { name: /Import tag list|Release to check-in|Generate sheet/ })).toHaveCount(0);
    await expect(page.locator('#app')).not.toContainText('Internal label sheet');

    const all = await rows.count();
    await page.selectOption('#flt', { label: await page.locator('#flt option', { hasText: 'SV 1821' }).innerText() });
    await expect.poll(() => rows.count()).toBeLessThan(all);
    for (const text of await rows.allInnerTexts()) expect(text).toContain('SV 1821');

    // flight-wise: one card per flight; a search finds a bag by its tag
    await page.selectOption('#flt', '');
    const cards = page.locator('section.card:has(td[data-label="Airline tag"])');
    expect(await cards.count()).toBeGreaterThan(1);
    const tag = (await rows.nth(2).locator('td').nth(3).innerText()).trim();
    await page.locator('#q').pressSequentially(tag.slice(0, 6) + ' ' + tag.slice(6)); // a space typed in the middle is ignored
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(tag);
    await expect(page.locator('#q')).toBeFocused(); // typing is not interrupted by the redraw
    await page.locator('#q').fill('');
    await page.locator('#q').dispatchEvent('input');
    await page.getByRole('button', { name: 'Collapse all' }).click();
    await expect(rows.first()).toBeHidden();
    await expect(cards.first()).toBeVisible(); // a folded flight keeps its card and counts
    expect(errors).toEqual([]);
  });

  test('Backend → Tags, Boarding pass and From the airline are one menu section with three tabs', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/backend-team/index.html?seed=departure#/login');
    await page.waitForLoadState('networkidle');
    await signIn(page, 'backend-team', 'BE-001');
    await page.goto('/backend-team/index.html#/tags');
    const item = page.locator('#nav-list a', { hasText: 'Tags & boarding pass' });
    await expect(item).toHaveCount(1);
    await expect(page.locator('#nav-list a', { hasText: /^\s*Boarding pass\s*$/ })).toHaveCount(0); // no second menu item
    await expect(item).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('h1')).toHaveText('Tags & boarding pass');
    const tabs = page.getByRole('navigation', { name: 'Tags & boarding pass' }).locator('a');
    await expect(tabs).toHaveCount(3);
    await expect(tabs.first()).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#print-all')).toHaveCount(0); // no Print: the airline prints the tags

    await tabs.nth(1).click();
    await expect(page).toHaveURL(/#\/boarding$/);
    await expect(page.locator('h1')).toHaveText('Tags & boarding pass');
    await expect(tabs.nth(1)).toHaveAttribute('aria-current', 'page');
    await expect(item).toHaveAttribute('aria-current', 'page'); // the menu still marks the section
    await expect(page.locator('tbody tr:has([data-verify])').first()).toBeVisible();
    await expect(page.locator('#flt')).toHaveCount(1); // one tab drawn at a time: no clashing boxes

    await tabs.nth(2).click(); // the airline's pre-printed boarding passes and tags
    await expect(page).toHaveURL(/#\/airline-docs$/);
    await expect(tabs.nth(2)).toHaveAttribute('aria-current', 'page');
    await expect(item).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#docs-import')).toBeVisible(); // the airline's file is imported, never typed in
    await expect(page.locator('[data-receive]')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('Backend → Boarding pass: flight-wise cards with counts, a search, folding, and Verify for what is shown', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/backend-team/index.html?seed=departure#/login');
    await page.waitForLoadState('networkidle');
    await signIn(page, 'backend-team', 'BE-001');
    await page.goto('/backend-team/index.html#/boarding');
    const rows = page.locator('tbody tr:has([data-verify])');
    await expect(rows.first()).toBeVisible();
    const cards = page.locator('section.card:has([data-fold])');
    expect(await cards.count()).toBeGreaterThan(1);
    for (const c of await cards.all()) await expect(c).toContainText('traveler(s)');

    const name = (await rows.first().locator('td strong').innerText()).trim();
    await page.locator('#q').pressSequentially(name.toLowerCase());
    await expect(rows).toHaveCount(1);
    await expect(page.locator('#q')).toBeFocused();
    await page.locator('#q').fill('no such traveler');
    await page.locator('#q').dispatchEvent('input');
    await expect(page.locator('#app')).toContainText('No traveler matches');
    await page.locator('#q').fill('');
    await page.locator('#q').dispatchEvent('input');

    const first = cards.first().locator('[data-fold]');
    await first.click();
    await expect(cards.first().locator('tbody')).toBeHidden();
    await expect(cards.nth(1).locator('tbody')).toBeVisible();
    await expect(cards.first()).toContainText('traveler(s)');

    const sv = await page.locator('#flt option', { hasText: 'SV 1821' }).getAttribute('value');
    await page.selectOption('#flt', sv);
    const bulk = page.locator('#verify-all');
    if (await bulk.count()) {
      const ids = await page.locator('[data-verify]:not([disabled])').count();
      await expect(bulk).toContainText('(shown)');
      await bulk.click();
      await expect.poll(() => page.evaluate((id) => JSON.parse(localStorage.getItem('rabel_v7')).travelers
        .filter((t) => t.flight_id !== id && (t.boarding_pass_verified || t.boarding_pass_flag) && !t.legacy).length, sv)).toBe(0); // other flights untouched
      expect(ids).toBeGreaterThan(0);
    }
    expect(errors).toEqual([]);
  });

  test('Check-in home: flights first, then that flight’s customers, then the stop — and back to the flight', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/checkin-staff/index.html?seed=departure#/login');
    await page.waitForLoadState('networkidle');
    await signIn(page, 'checkin-staff', 'CHK-001');
    await page.goto('/checkin-staff/index.html#/');
    await expect(page.locator('.flt-card').first()).toBeVisible();
    await expect(page.locator('.flt-card').first()).toContainText('P1'); // most urgent flight first
    await expect(page.locator('.page-subtitle')).toContainText('All areas'); // the one Check-in account works every area
    await expect(page.locator('.asg-card [data-step]')).toHaveCount(0); // not a list of stops
    await page.locator('.flt-card').first().click();
    await expect(page).toHaveURL(/#\/f\//);
    // after the flight priority, the customers are in residence order by default; Route is the other choice, kept on this device
    const order = page.getByRole('radiogroup', { name: 'Order' });
    await expect(order.getByRole('radio', { name: 'Residence' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.order-bar')).toContainText('By district, building, then flat.');
    await order.getByRole('radio', { name: 'Route' }).click();
    await expect(order.getByRole('radio', { name: 'Route' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.order-bar')).toContainText('Nearest stop next.');
    await page.reload();
    await expect(page.getByRole('radio', { name: 'Route' })).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('radio', { name: 'Residence' }).click();
    await page.locator('.cust').first().click();
    await expect(page).toHaveURL(/#\/a\//);
    await page.locator('#app a[href^="#/f/"]').first().click();
    await expect(page.locator('.cust').first()).toBeVisible();
    expect(errors).toEqual([]);
  });
});

// The scan field takes focus back for the handheld scanner. It used to take it back from the weight
// boxes too, so a typed weight landed in the scan field and only the spinner arrows worked. Real
// clicks and keys on purpose: `fill()` sets a value without focus and would never see it.
test('Check-in: weights can be typed beside the scanner, and the scanner still gets focus back', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/checkin-staff/index.html?seed=departure#/login');
  await page.waitForLoadState('networkidle');
  await signIn(page, 'checkin-staff', 'CHK-001');
  const stop = await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js');
    const backend = await import('/shared/services/backendService.js');
    const store = getStore();
    const state = store.get();
    const user = state.users.find((u) => u.id === 'BE-001');
    for (const a of state.collectionAssignments.filter((x) => x.collection_area_id === 'AREA-AZIZIYAH' && x.status === 'Assigned')) {
      try {
        backend.matchAndVerify(state, a.traveler_id, { user, now: Date.now() });
        store.save();
        const t = state.travelers.find((x) => x.id === a.traveler_id);
        return { id: a.id, nusukId: t.nusuk_id, bp: (await import('/shared/services/checkinService.js')).boardingPassOf(t) };
      } catch { /* this demo traveler does not match on all three lists: try the next */ }
    }
    return null;
  });
  expect(stop).not.toBeNull();
  await page.reload();
  await page.goto(`/checkin-staff/index.html#/a/${stop.id}`);
  await page.locator('[data-act="start"]').click();
  await page.locator('[data-act="arrived"]').click();
  await page.check('#photo-ok');
  await page.locator('#id-scan [data-rs-manual]').click(); // the Nusuk card will not scan: type its number
  await page.locator('#id-scan .rs-input').fill(stop.nusukId);
  await page.locator('#id-scan .rs-input').press('Enter');
  await page.locator('#bp-scan [data-rs-manual]').click(); // the boarding pass opens the bags
  await page.locator('#bp-scan .rs-input').fill(stop.bp);
  await page.locator('#bp-scan .rs-input').press('Enter');
  await page.fill('#presented', '2');
  await page.click('[data-act="count"]');

  const weight = page.locator('[data-w]').first();
  await weight.click();
  await page.waitForTimeout(400); // longer than the scanner's refocus delay
  await expect(weight).toBeFocused();
  await page.keyboard.type('19.5');
  await expect(weight).toHaveValue('19.5');
  await weight.click(); // tapping it again selects the figure, so typing replaces it
  await page.keyboard.type('21');
  await expect(weight).toHaveValue('21');

  await page.locator('#bags-card h2').click(); // done with the box
  await expect(page.locator('.rs-input')).toBeFocused(); // the handheld scanner types here again
  expect(errors).toEqual([]);
});

// Every screen in the suite shows times in Riyadh. The two fields that let someone edit a time used
// to be filled from `toISOString()` (UTC) and read back in the device's zone — so on a machine that is
// not on UTC, saving an untouched cut-off moved it. The device zone here is deliberately not Riyadh.
test('two tabs of one browser do not save over each other', async ({ page, context }) => {
  const other = await context.newPage();
  await page.goto('/transport/index.html#/login');
  await other.goto('/backend-team/index.html#/login');
  const rename = (tab, i, name) => tab.evaluate(async ([at, to]) => {
    const store = (await import('/shared/store.js')).getStore();
    store.get().travelers[at].name = to;
    store.save();
  }, [i, name]);
  const names = (tab) => tab.evaluate(async () => (await import('/shared/store.js')).getStore().get().travelers.slice(0, 2).map((t) => t.name));

  await names(page); // both tabs now hold the data in memory, as they do once someone has signed in
  await names(other);
  await rename(page, 0, 'from the first tab');
  await expect.poll(async () => (await names(other))[0]).toBe('from the first tab');
  await rename(other, 1, 'from the second tab');
  await page.reload();
  expect(await names(page)).toEqual(['from the first tab', 'from the second tab']);
});

test('the flight cut-off field reads and writes Riyadh time, whatever the device is set to', async ({ browser }) => {
  const context = await browser.newContext({ timezoneId: 'America/New_York' });
  await withSampleData(context);
  const page = await context.newPage();
  const errors = watchErrors(page);
  await signIn(page, 'operations-manager', 'OPS-001');
  await page.goto('/operations-manager/index.html#/');

  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7')).flights[0].cut_off_at);
  const riyadh = await page.evaluate((iso) => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(new Date(iso)).replace(', ', 'T'), before);

  await clickInOverflow(page, '[data-edit]');
  await expect(page.locator('#e-cut')).toHaveValue(riyadh); // the field shows what the cards show
  await page.click('#e-go');
  // Saved untouched, the instant may only lose the seconds the field cannot show — never shift by a
  // zone. (The old prefill moved a seeded cut-off by hours here.)
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7')).flights[0].cut_off_at.slice(0, 16)))
    .toBe(before.slice(0, 16));

  // and a time typed into it is read as Riyadh, not as New York
  await clickInOverflow(page, '[data-edit]');
  const day = new Date(Date.now() + 3 * 86400e3).toISOString().slice(0, 10); // always ahead: a past cut-off is not saved
  await page.fill('#e-cut', `${day}T18:00`);
  await page.click('#e-go');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7')).flights[0].cut_off_at)).toBe(`${day}T15:00:00.000Z`);
  expect(errors).toEqual([]);
  await context.close();
});

test('Backend shows each flight\'s cut-off in Riyadh time, whatever the device is set to', async ({ browser }) => {
  const context = await browser.newContext({ timezoneId: 'America/New_York' });
  await withSampleData(context);
  const page = await context.newPage();
  const errors = watchErrors(page);
  await signIn(page, 'backend-team', 'BE-001');
  for (const tab of ['data', 'tags', 'boarding']) {
    await page.goto(`/backend-team/index.html#/${tab}`);
    const lines = page.locator('p, div, span').filter({ hasText: /^Cut-off \d/ });
    await expect(lines.first()).toBeVisible();
    const riyadh = await page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7')).flights.filter((f) => f.cut_off_at)
      .map((f) => `Cut-off ${new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(f.cut_off_at))}`));
    for (const line of await lines.allInnerTexts()) expect(riyadh, tab).toContain(line.split(' · ')[0].trim());
  }
  expect(errors).toEqual([]);
  await context.close();
});

test('"Verify all" verifies only the airline the screen is filtered to', async ({ browser }) => {
  const context = await browser.newContext();
  await withSampleData(context);
  const page = await context.newPage();
  const errors = watchErrors(page);
  await signIn(page, 'backend-team', 'BE-001');
  await page.goto('/backend-team/index.html#/data');
  const verified = () => page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('rabel_v7'));
    return s.travelers.filter((t) => t.data_verified)
      .map((t) => `${s.flights.find((f) => f.id === t.flight_id)?.airline_code || t.airline_code}:${t.id}`);
  });
  const before = await verified();

  await page.selectOption('#air', 'SV');
  const button = page.getByRole('button', { name: /^Verify all \d+ matched$/ });
  const n = Number((await button.innerText()).match(/\d+/)[0]);
  await button.click();
  await page.getByRole('button', { name: `Verify all ${n}`, exact: true }).click();

  await expect.poll(async () => (await verified()).length).toBe(before.length + n);
  expect((await verified()).filter((v) => !before.includes(v) && !v.startsWith('SV:'))).toEqual([]);
  expect(errors).toEqual([]);
  await context.close();
});

test('Backend fixes a name mismatch from the row', async ({ browser }) => {
  const context = await browser.newContext();
  await withSampleData(context);
  const page = await context.newPage();
  const errors = watchErrors(page);
  await signIn(page, 'backend-team', 'BE-001');
  await page.goto('/backend-team/index.html#/data');
  const fix = page.getByRole('button', { name: 'Fix the mismatch' });
  const before = await fix.count();
  expect(before).toBeGreaterThan(0);
  await fix.first().click();
  await expect(page.getByText('Hajj Mission:').first()).toBeVisible(); // the three sources, to choose between
  for (const choice of await page.locator('input[type="radio"][value="nusuk"]').all()) await choice.check();
  await page.fill('#why', 'Checked against the passport');
  await page.getByRole('button', { name: 'Apply fix' }).click();
  await expect.poll(() => fix.count()).toBe(before - 1);
  expect(errors).toEqual([]);
  await context.close();
});

test('System Admin imports the airline policy from a CSV file', async ({ browser }) => {
  const context = await browser.newContext(); // the real default: no sample data
  const page = await context.newPage();
  const errors = watchErrors(page);
  await signIn(page, 'system-admin', 'ADM-001', { otp: '123456' });
  await page.goto('/system-admin/index.html#/airlines');
  await page.getByRole('button', { name: 'Import policy file' }).click();
  await page.fill('#p-csv', 'code,name,btic_codes,bags_allowed\nSV,Saudia,065,2\nGA,Garuda Indonesia,126,2');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await expect(page.locator('tbody')).toContainText('065');
  expect(errors).toEqual([]);
  await context.close();
});

test.describe('the shared store', () => {
  test('?seed=departure rebuilds the demo and strips the parameter', async ({ page }) => {
    await page.goto('/operations-manager/index.html?seed=departure#/login');
    await page.waitForLoadState('networkidle');
    const state = await page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7')));
    expect(state.flights.length).toBeGreaterThan(0);
    expect(page.url()).not.toContain('seed=departure');

    // plant a change, reseed, and watch it go
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('rabel_v7'));
      s.flights.find((f) => f.id === 'FLT-PK-760').status = 'Cancelled';
      localStorage.setItem('rabel_v7', JSON.stringify(s));
    });
    await page.goto('/operations-manager/index.html?seed=departure#/login');
    await page.waitForLoadState('networkidle');
    const after = await page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7')).flights.find((f) => f.id === 'FLT-PK-760').status);
    expect(after).toBe('Scheduled');
  });

  test('Ops cancels a flight and the Warehouse Manager sees its bags waiting to be racked', async ({ page }) => {
    await page.goto('/operations-manager/index.html?seed=departure#/login');
    await page.waitForLoadState('networkidle');

    // the seeded cancelled flight already has 8 bags at the warehouse
    await signIn(page, 'warehouse-staff', 'WM-001');
    await page.goto('/warehouse-staff/index.html#/holding');
    await expect(page.getByText('To move into holding')).toBeVisible();
    const before = await page.locator('tbody tr').count();
    expect(before).toBe(8);

    // Ops cancels another flight whose bags are still with travelers — nothing new to rack
    await signIn(page, 'operations-manager', 'OPS-001');
    await expect(page.getByRole('heading', { name: 'Flights' })).toBeVisible();
    await clickInOverflow(page, '[data-cancel]');
    await page.fill('#c-why', 'Browser check: airline cancelled the departure.');
    await page.locator('#c-go').click();
    const code = await page.locator('#confirm-title').innerText();
    await page.fill('#confirm-input', code.replace(/^Cancel | · .*$/g, ''));
    await page.locator('[data-act="confirm"]').click();
    await expect(page.locator('.overlay')).toHaveCount(0);
    const cancelled = await page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7'))
      .flights.filter((f) => f.status === 'Cancelled').map((f) => f.code));
    expect(cancelled.length).toBeGreaterThan(1); // the seeded one, plus the one just cancelled

    // and the fan-out reached every role
    const roles = await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('rabel_v7'));
      return s.notifications.filter((n) => /cancelled/i.test(n.title)).flatMap((n) => n.roles || []);
    });
    expect(roles).toContain('warehouse_manager');
    expect(roles).toContain('window_monitor');
  });

  test('Nusuk goes down: Backend verifies on the airline and the Hajj Mission, and Ops sees it on the area', async ({ page }) => {
    await page.goto('/backend-team/index.html?seed=departure#/login');
    await page.waitForLoadState('networkidle');

    // Backend groups the desk flight-wise, source-wise and area-wise off one read model.
    await signIn(page, 'backend-team', 'BE-001');
    await page.goto('/backend-team/index.html#/data');
    await expect(page.getByText('Nusuk connected')).toBeVisible();
    const headings = await page.locator('.section-title').allInnerTexts();
    expect(headings.filter((h) => /^[A-Z]{2} \d+ · /.test(h)).map((h) => h.split(' · ')[0])).toEqual(['SV 1821', 'SV 1944', 'GA 981', 'PK 760', 'GA 7005']); // earliest cut-off first
    await page.selectOption('#view', 'source');
    await expect(page.getByRole('heading', { name: 'No Hajj Mission record' })).toBeVisible();
    await page.selectOption('#view', 'area');
    await expect(page.getByRole('heading', { name: 'Aziziyah' })).toBeVisible();

    // The System Admin takes Nusuk down.
    await signIn(page, 'system-admin', 'ADM-001', { otp: '123456' });
    await page.goto('/system-admin/index.html#/integrations');
    await clickInOverflow(page, '[data-outage="nusuk"]');
    await expect(page.locator('[data-outage="nusuk"]')).toHaveText('End simulated outage');

    // Backend imports a traveler Nusuk has never returned. They wait for the Hajj Mission, not for Nusuk.
    // (the Backend session is still open — each app keeps its own, in the one shared store)
    await page.goto('/backend-team/index.html#/data');
    await expect(page.getByText('Nusuk is not answering')).toBeVisible();
    await expect(page.locator('.import-bar button')).toHaveText(['Import airline file', 'Sync Hajj Mission', 'Sync Nusuk (optional)']);
    await page.locator('#import').click();
    await page.fill('#t', 'booking_ref,passport,name,flight,boarding_pass_no\nGAN6V9,ZZ9999999,Bilal Haq,GA 7005,BP-GA7005-009');
    await page.locator('#go').click();
    const row = page.locator('tbody tr', { hasText: 'Bilal Haq' });
    await expect(row).toContainText('Awaiting Hajj Mission');
    await expect(row.getByRole('button', { name: 'Match & verify' })).toHaveCount(0);
    await page.evaluate(async () => {
      const { getStore } = await import('/shared/store.js');
      const be = await import('/shared/services/backendService.js');
      const store = getStore();
      const s = store.get();
      be.importHajjMissionFile(s, 'passport,name,building,flat_no,district\nZZ9999999,Bilal Haq,Mission House,12,Aziziyah', { user: s.users.find((u) => u.id === 'BE-001'), now: Date.now() });
      store.save();
    });
    await page.reload();
    await expect(row).toContainText('To verify');
    await row.getByRole('button', { name: 'Match & verify' }).click();
    await expect(row).toContainText('Verified');
    const visit = await page.evaluate(() => {
      const d = JSON.parse(localStorage.getItem('rabel_v7'));
      const t = d.travelers.find((x) => x.booking_ref === 'GAN6V9');
      return [t.nusuk, t.data_verified, d.collectionAssignments.filter((a) => a.traveler_id === t.id).map((a) => a.collection_area_id)];
    });
    expect(visit).toEqual([null, true, ['AREA-AZIZIYAH']]);

    // The collection areas screen says the same thing.
    await signIn(page, 'operations-manager', 'OPS-001');
    await page.goto('/operations-manager/index.html#/areas');
    await expect(page.getByText('Nusuk is not answering')).toBeVisible();
    await clickInOverflow(page, '[data-data="AREA-AZIZIYAH"]');
    await expect(page.getByRole('heading', { name: 'Flight-wise' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Source-wise' })).toBeVisible();
  });

  test('travelers airline-wise: Backend groups them, drills into one, and Admin counts the same', async ({ page }) => {
    await page.goto('/backend-team/index.html?seed=departure#/login');
    await page.waitForLoadState('networkidle');
    await signIn(page, 'backend-team', 'BE-001');
    await page.goto('/backend-team/index.html#/data');

    // One group per airline company, by code, each carrying the policy its bags are held to.
    await page.selectOption('#view', 'airline');
    const headings = await page.locator('.section-title').allInnerTexts();
    expect(headings.filter((h) => h.includes(' · '))).toEqual(['GA · Garuda Indonesia', 'PK · Pakistan International', 'SV · Saudia']);
    await expect(page.getByText('2+2 bag(s) · 23 kg')).toBeVisible();   // Saudia's policy
    await expect(page.getByText('BTIC 065')).toBeVisible();
    await expect(page.getByText('Feed Not connected')).toBeVisible();   // PIA's

    // The airline filter narrows every grouping, and drops the column it has pinned.
    await page.selectOption('#air', 'SV');
    await expect(page.locator('.card .section-title', { hasText: ' · ' })).toHaveText(['SV · Saudia']);
    await page.selectOption('#view', 'flight');
    await expect(page.locator('.card .section-title', { hasText: /^[A-Z]{2} \d+ · / })).toHaveText([/^SV 1821 · \d+ \w{3}$/, /^SV 1944 · \d+ \w{3}$/]);
    await expect(page.locator('thead th', { hasText: 'Airline' })).toHaveCount(0);

    // Any row opens the airline company's own record for that traveler, beside the other sources.
    await clickInOverflow(page, '[data-detail]');
    await expect(page.getByRole('heading', { name: 'Airline company' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Airline vs Hajj Mission vs Nusuk' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Bags & tags' })).toBeVisible();
    await expect(page.locator('.drawer').getByText('Saudia')).toBeVisible();
    await expect(page.locator('.drawer td', { hasText: 'Booking ref' })).toBeVisible();
    await page.locator('[data-act="close-drawer"]').click();

    // Ops reads the same airlines on a collection area, and the System Admin the same counts.
    await signIn(page, 'operations-manager', 'OPS-001');
    await page.goto('/operations-manager/index.html#/areas');
    await clickInOverflow(page, '[data-data="AREA-AZIZIYAH"]');
    await expect(page.getByRole('heading', { name: 'Airline-wise' })).toBeVisible();
    await expect(page.locator('.drawer').getByText('SV · Saudia')).toBeVisible();

    await signIn(page, 'system-admin', 'ADM-001', { otp: '123456' });
    await page.goto('/system-admin/index.html#/airlines');
    await expect(page.locator('thead th', { hasText: 'Verified' })).toBeVisible();
    const expected = await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('rabel_v7'));
      const sv = new Set(s.flights.filter((f) => f.airline_code === 'SV').map((f) => f.id));
      return s.travelers.filter((t) => !t.legacy && sv.has(t.flight_id)).length;
    });
    const sv = page.locator('tbody tr', { has: page.locator('td', { hasText: /^SV$/ }) });
    const cells = await sv.locator('td').allInnerTexts();
    expect(cells[7]).toBe(String(expected));                        // travelers behind SV, the same number Backend grouped
    expect(cells[8]).toMatch(new RegExp(`^\\d+/${expected}$`));      // verified / travelers
  });

  test('the brand lockup stays readable in both themes', async ({ page }) => {
    // The lockup is a fixed-colour mark (#111C44), which is invisible on a dark surface — so
    // brand.css carries a dark override. This is the check that it never goes missing again.
    await page.goto('/operations-manager/index.html?seed=departure#/login');
    await page.waitForLoadState('networkidle');
    await signIn(page, 'operations-manager', 'OPS-001');
    const colourOf = async (mode) => {
      await page.evaluate((m) => document.documentElement.setAttribute('data-theme', m), mode);
      return page.evaluate(() => getComputedStyle(document.querySelector('.brand-name')).color);
    };
    const light = await colourOf('light');
    const dark = await colourOf('dark');
    expect(light).toBe('rgb(17, 28, 68)');   // the brand navy
    expect(dark).not.toBe(light);            // lifted off the navy, or it cannot be read
    const [r, g, b] = dark.match(/\d+/g).map(Number);
    expect(0.299 * r + 0.587 * g + 0.114 * b).toBeGreaterThan(160); // light text on a dark surface
  });

  test('the Window Monitor board shows the same flights as the Ops console', async ({ page }) => {
    await page.goto('/operations-manager/index.html?seed=departure#/login');
    await page.waitForLoadState('networkidle');
    await signIn(page, 'window-monitor', 'MON-001');
    await expect(page.getByRole('heading', { name: '12-hour window' })).toBeVisible();
    const boardCodes = await page.locator('.wb-code').allInnerTexts();
    expect(boardCodes.length).toBeGreaterThan(0);

    await signIn(page, 'operations-manager', 'OPS-001');
    const opsCodes = await page.locator('.flight-row h3').allInnerTexts();
    for (const code of boardCodes) {
      expect(opsCodes.some((o) => o.startsWith(code))).toBe(true);
    }
  });
});

test.describe('transport: one console does the whole leg', () => {
  /**
   * The point of retiring Transport Staff: the account that dispatches a trip is the account that
   * runs it. Drives it through the UI — dispatch, count, load, depart, arrive — in one session.
   */
  test('TM-001 dispatches a collection trip and then runs it, without signing out', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/transport/index.html?seed=departure#/login');
    await page.waitForLoadState('networkidle');

    // get one Aziziyah traveler as far as "handed to Transport" through the services
    await page.evaluate(async () => {
      const { getStore } = await import('/shared/store.js');
      const be = await import('/shared/services/backendService.js');
      const tags = await import('/shared/services/tagService.js');
      const ck = await import('/shared/services/checkinService.js');
      const { SAMPLE_TAG_FILES } = await import('/shared/seed/departure.js');
      const store = getStore(); const s = store.get();
      const ctx = (id) => ({ user: s.users.find((x) => x.id === id), now: Date.now() });
      const BE = ctx('BE-001'); const CHK = ctx('CHK-001');
      be.syncNusuk(s, BE);
      for (const r of be.dataRows(s)) if (r.flight === 'SV 1821' && r.match.status === 'matched' && !r.traveler.data_verified) be.matchAndVerify(s, r.traveler.id, BE);
      tags.importTagBatch(s, { csv: SAMPLE_TAG_FILES.find((f) => f.id === 'sv').csv }, BE);
      tags.assignTags(s, 'SV 1821', BE);
      tags.releaseTags(s, 'SV 1821', BE);
      const t = s.travelers.find((x) => x.nusuk_id === '2000000001');
      const a = s.collectionAssignments.find((x) => x.traveler_id === t.id);
      ck.startRoute(s, a.id, {}, CHK);
      ck.markArrived(s, a.id, { gps: { lat: 21.4, lng: 39.8 } }, CHK);
      ck.confirmIdentity(s, a.id, { nusukId: t.nusuk_id, last4: t.passport.slice(-4), photoOk: true }, CHK); if (ck.boardingPassOf(t)) ck.handBoardingPass(s, a.id, { value: ck.boardingPassOf(t), method: 'MANUAL' }, CHK);
      const bags = ck.activeBags(s, a);
      ck.recordWeights(s, a.id, Object.fromEntries(bags.map((b) => [b.id, 20])), CHK);
      for (const b of bags) {
        if (b.airline_tag_no) ck.scanTag(s, a.id, b.id, { value: b.airline_tag_no, method: 'MANUAL', symbology: 'ITF' }, CHK);
      }
      ck.completeCheckin(s, a.id, CHK);
      ck.handToTransport(s, a.id, CHK);
      store.save();
    });

    await signIn(page, 'transport', 'TM-001');
    await expect(page.getByRole('heading', { name: 'Dispatch' })).toBeVisible();
    // A stop is one BUILDING: tick the one whose bags this test checked in, then send the truck.
    const form = page.locator('.board-row').filter({ hasText: 'Aziziyah' }).first().locator('[data-dispatch]');
    await form.locator('.stop-row').filter({ hasText: 'Al-Safwa Hotel' }).locator('input[name="stop"]').check();
    await form.locator('button[type="submit"]').click();
    await expect(page.locator('[data-reroute]').first()).toBeVisible();

    // …and the same session runs it, straight off the Dispatch row
    await page.locator('a:has-text("Open")').first().click();
    await expect(page.locator('[data-load]').first()).toBeVisible();
    // the count box starts empty: the person counts and types it (the log number is only shown in the sentence above)
    await expect(page.locator('[data-load] input[name="presented"]').first()).toHaveValue('');
    const logged = await page.locator('[data-logged]').first().getAttribute('data-logged');
    await page.locator('[data-load] input[name="presented"]').first().fill(logged);
    await page.locator('[data-load] button[type="submit"]').first().click();
    await page.locator('#depart').click();
    await page.locator('#arrive').click();
    await expect(page.locator('h2.section-title', { hasText: 'Trip complete' })).toBeVisible();

    const out = await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('rabel_v7'));
      const trip = s.trips.find((t) => t.type === 'Collection');
      const bag = (id) => s.bags.find((b) => b.id === id);
      return {
        status: trip.status,
        bags: trip.bag_ids.map((id) => bag(id).status),
        setBy: [...new Set(trip.bag_ids.map((id) => bag(id).status_history.at(-1).by))],
        driver: s.drivers.find((d) => d.id === trip.driver_id).status,
      };
    });
    expect(out.status).toBe('Arrived');
    expect(out.bags).toEqual(['Loaded to Collection Truck', 'Loaded to Collection Truck']);
    expect(out.setBy).toEqual(['TM-001']); // the Manager set the status, not a staff account
    expect(out.driver).toBe('Available');
    expect(errors).toEqual([]);
  });
});

test.describe('transport: a truck is sent to a building', () => {
  /**
   * The headline of Phase A: Backend verifying a traveler is what makes their BUILDING
   * dispatchable — the truck rolls before the Check-in Staff have finished at the door.
   */
  test('a verified building is dispatchable before check-in, and loading waits for the hand-off', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/transport/index.html?seed=departure#/login');
    await page.waitForLoadState('networkidle');
    await signIn(page, 'transport', 'TM-001');

    // The seed verifies its pre-booked travelers, so buildings are already waiting.
    const first = page.locator('[data-dispatch] .stop-row').first();
    await expect(first).toContainText('Verified');
    await expect(first).toContainText('0 of 2 bag(s) handed over');

    const building = (await first.locator('.stop-top strong').first().innerText()).trim();
    await first.locator('input[name="stop"]').check();
    await page.locator('[data-dispatch] button[type="submit"]').first().click();

    // The trip names the building, and arriving early is "nothing handed over yet" — not a mismatch.
    await page.locator('a:has-text("Open")').first().click();
    await expect(page.locator('h1.page-title')).toHaveText(building);
    await expect(page.locator('[data-load] input[name="presented"]').first()).toHaveValue('');
    await page.locator('[data-load] input[name="presented"]').first().fill('0');
    await page.locator('[data-load] button[type="submit"]').first().click();
    await expect(page.locator('.toast-error')).toContainText('Nothing has been handed over');
    await expect(page.locator('#depart')).toBeDisabled();

    const state = await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('rabel_v7'));
      const trip = s.trips.find((t) => t.type === 'Collection');
      return {
        stops: trip.stops.length,
        residences: trip.residence_ids.length,
        status: trip.stops[0].status,
        mismatches: s.exceptions.filter((e) => e.type === 'Count Mismatch').length,
        counters: s.collectionAreas.map((a) => a.pending_pickups),
      };
    });
    expect(state.stops).toBe(1);
    expect(state.residences).toBe(1);
    expect(state.status).toBe('Pending');          // still waiting, not failed
    expect(state.mismatches).toBe(0);              // an early truck is not a missing bag
    expect(state.counters).toEqual([undefined, undefined, undefined]); // the stored counter is gone
    expect(errors).toEqual([]);
  });

  test('two trucks work two buildings in one district at the same time', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/transport/index.html?seed=departure#/login');
    await page.waitForLoadState('networkidle');
    await signIn(page, 'transport', 'TM-001');

    // Aziziyah is the district the seed books two buildings in.
    const area = page.locator('.board-row').filter({ hasText: 'Aziziyah' }).first().locator('[data-dispatch]');
    const stops = area.locator('.stop-row');
    expect(await stops.count()).toBeGreaterThan(1);

    await stops.nth(0).locator('input[name="stop"]').check();
    await area.locator('button[type="submit"]').click();
    // The dispatched building drops off the board; the other is still offered, to a second truck.
    const again = page.locator('.board-row').filter({ hasText: 'Aziziyah' }).first().locator('[data-dispatch]');
    await again.locator('.stop-row').first().locator('input[name="stop"]').check();
    await again.locator('select[name="truckId"]').selectOption('TRK-002');
    await again.locator('button[type="submit"]').click();

    const trips = await page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7'))
      .trips.filter((t) => t.type === 'Collection')
      .map((t) => ({ area: t.area_from, truck: t.truck_id, stops: t.residence_ids })));
    expect(trips).toHaveLength(2);
    expect(trips[0].area).toBe(trips[1].area);                   // same district…
    expect(trips[0].truck).not.toBe(trips[1].truck);             // …two trucks
    expect(trips[0].stops[0]).not.toBe(trips[1].stops[0]);       // …different buildings
    expect(errors).toEqual([]);
  });
});

test.describe('legacy screens stay hidden', () => {
  const GUARDED = [
    ['operations-manager', 'OPS-001', ['/cutoffs', '/reconciliation', '/trucks', '/stakeholders', '/bags']],
    ['warehouse-staff', 'WM-001', ['/storage', '/inventory', '/incoming', '/gate']],
    ['system-admin', 'ADM-001', ['/config', '/masterdata', '/health', '/users']],
    // Transport Staff was retired, so the Manager's old Staff screen is gone too.
    ['transport', 'TM-001', ['/staff']],
  ];

  for (const [app, id, paths] of GUARDED) {
    test(`${app}: the pre-v7 routes redirect home`, async ({ page }) => {
      await page.goto('/operations-manager/index.html?seed=departure#/login');
      await page.waitForLoadState('networkidle');
      await signIn(page, app, id, { otp: app === 'system-admin' ? '123456' : null });
      for (const path of paths) {
        await page.goto(`/${app}/index.html#${path}`);
        await expect(page).toHaveURL(/#\/$/);
      }
    });
  }

  test('transport: the retired Transport Staff home lands on Collection trips', async ({ page }) => {
    await page.goto('/transport/index.html?seed=departure#/login');
    await page.waitForLoadState('networkidle');
    await signIn(page, 'transport', 'TM-001');
    await page.goto('/transport/index.html#/trips');
    await expect(page).toHaveURL(/#\/collection-trips$/);
    await expect(page.getByRole('heading', { name: 'Collection trips' })).toBeVisible();
    await page.goto('/transport/index.html#/airport-trips');
    await expect(page.getByRole('heading', { name: 'Airport trips' })).toBeVisible();
  });

  test('transport: a TS- account cannot sign in any more', async ({ page }) => {
    await page.goto('/transport/index.html?seed=departure#/login');
    await page.waitForLoadState('networkidle');
    await page.fill('#employeeId', 'TS-001');
    await page.fill('#pin', '1234');
    await page.click('button[type="submit"]');
    await expect(page.locator('#login-alert')).toContainText('Moved to Transport Manager');
  });
});

test.describe('check-in: attach & scan tags', () => {
  /**
   * The codes are printed on the tag in the staff member's hand, so a pending scan reads
   * "to scan". A demo has no paper, so each bag row can reveal its own codes on request —
   * and the revealed airline tag is the value the scanner then accepts.
   */
  test('"Show codes (demo)" reveals the pending tag numbers and they scan', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/checkin-staff/index.html?seed=departure#/login');
    await page.waitForLoadState('networkidle');
    await signIn(page, 'checkin-staff', 'CHK-001');

    // Backend verifies + releases the airline tags, then the staff drive the visit as far as the weights.
    const asgId = await page.evaluate(async () => {
      const { getStore } = await import('/shared/store.js');
      const be = await import('/shared/services/backendService.js');
      const tags = await import('/shared/services/tagService.js');
      const ck = await import('/shared/services/checkinService.js');
      const { SAMPLE_TAG_FILES } = await import('/shared/seed/departure.js');
      const store = getStore(); const s = store.get(); const now = Date.now();
      const u = (id) => s.users.find((x) => x.employee_id === id);
      const BE = { user: u('BE-001'), now }; const CHK = { user: u('CHK-001'), now };
      const t = s.travelers.find((x) => x.nusuk_id === '2000000001');
      const a = s.collectionAssignments.find((x) => x.traveler_id === t.id);
      be.matchAndVerify(s, t.id, BE);
      tags.importTagBatch(s, { csv: SAMPLE_TAG_FILES.find((f) => f.id === 'sv').csv }, BE);
      tags.assignTags(s, 'SV 1821', BE);
      tags.releaseTags(s, 'SV 1821', BE);
      ck.startRoute(s, a.id, {}, CHK);
      ck.markArrived(s, a.id, { gps: { lat: 21.4, lng: 39.8 } }, CHK);
      ck.confirmIdentity(s, a.id, { nusukId: t.nusuk_id, last4: t.passport.slice(-4), photoOk: true }, CHK); if (ck.boardingPassOf(t)) ck.handBoardingPass(s, a.id, { value: ck.boardingPassOf(t), method: 'MANUAL' }, CHK);
      ck.checkBagCount(s, a.id, { presented: 2 }, CHK);
      ck.recordWeights(s, a.id, Object.fromEntries(ck.activeBags(s, a).map((b) => [b.id, 20])), CHK);
      store.save();
      return a.id;
    });

    await page.goto(`/checkin-staff/index.html#/a/${asgId}`);
    const row = page.locator('#bag-rows .bag-row').first();
    await expect(row.getByText('scan now')).toBeVisible();

    await row.locator('[data-peek]').click();
    await expect(row.locator('.demo-code')).toHaveCount(1); // the airline tag, the only tag there is
    const lpn = (await row.locator('.demo-code').innerText()).trim();
    expect(lpn).toMatch(/^\d{10}$/);

    // only that bag's codes are revealed
    await expect(page.locator('#bag-rows .bag-row').nth(1).locator('.demo-code')).toHaveCount(0);

    // and the revealed tag is what the scanner wants
    await page.locator('[data-rs-manual]').click();
    await page.locator('#scanner-host input').fill(lpn);
    await page.keyboard.press('Enter');
    await expect(row.locator('.bag-tag .crit-ok')).toContainText(lpn);
    expect(errors).toEqual([]);
  });
});

// The demo has ONE active account per login role. Check-in's covers every collection area; the accounts that used to sit
// beside it are Disabled (kept: bags, scans and the audit trail name them), and a second one is refused.
/** Make the browser hold what it held before migration 006: schema version 5, three check-in accounts, two warehouse managers. */
async function holdTheOldAccounts(page, app) {
  await page.goto(`/${app}/index.html#/login`);
  await page.waitForLoadState('networkidle');
  await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js');
    const store = getStore();
    const s = store.get();
    s.__v = 5;
    // (the sample-data switch some tests turn on can already have put a disabled copy there: make it Active again instead of adding a twin)
    const mk = (id, role, extra) => {
      const u = s.users.find((x) => x.id === id) || s.users[s.users.push({ id, employee_id: id, name: id, role, pin: '1234' }) - 1];
      return Object.assign(u, { status: 'Active', disabled_reason: null, area_id: null, warehouse_id: null, airport_id: null, ...extra });
    };
    const one = s.users.find((u) => u.id === 'CHK-001'); one.all_areas = false; one.area_id = 'AREA-AZIZIYAH';
    mk('CHK-002', 'checkin', { area_id: 'AREA-AL-AWALI' }); mk('CHK-003', 'checkin', { area_id: 'AREA-SHISHA' }); mk('WM-002', 'warehouse_manager', { warehouse_id: 'WH-MAKKAH' });
    store.save();
  });
  await page.reload();
  await page.waitForLoadState('networkidle');
}

test.describe('one account per role', () => {
  test('an old saved copy (three check-in accounts, two warehouse managers) is merged on the next load', async ({ page }) => {
    await holdTheOldAccounts(page, 'checkin-staff');
    const users = await page.evaluate(async () => (await import('/shared/store.js')).getStore().get().users.filter((u) => ['CHK-001', 'CHK-002', 'CHK-003', 'WM-002'].includes(u.id)).map((u) => [u.id, u.status, !!u.all_areas]));
    expect(users).toEqual([['CHK-001', 'Active', true], ['CHK-002', 'Disabled', false], ['CHK-003', 'Disabled', false], ['WM-002', 'Disabled', false]]);
    await signIn(page, 'checkin-staff', 'CHK-001');
    await expect(page.locator('.page-subtitle')).toContainText('All areas');
  });

  test('Ops → Staff: only the active accounts show, the disabled ones sit behind a switch, and a second Backend account is refused', async ({ page }) => {
    const errors = watchErrors(page);
    await holdTheOldAccounts(page, 'operations-manager');
    await signIn(page, 'operations-manager', 'OPS-001');
    await page.goto('/operations-manager/index.html#/staff');
    await expect(page.locator('tbody tr').first()).toBeVisible();
    const ids = async () => (await page.locator('tbody tr td.mono').allInnerTexts()).map((t) => t.trim());
    const active = await ids();
    expect(active).toContain('CHK-001');
    expect(active).not.toContain('CHK-002');
    expect(active).not.toContain('WM-002');
    await expect(page.locator('tbody tr', { hasText: 'CHK-001' })).toContainText('All areas');

    await page.getByLabel(/Show disabled/).check();
    await expect.poll(ids).toEqual(expect.arrayContaining(['CHK-001', 'CHK-002', 'CHK-003', 'WM-002']));
    await expect(page.locator('tbody tr', { hasText: 'CHK-003' })).toContainText('Merged into CHK-001 for testing');

    await page.getByRole('button', { name: 'New account' }).click();
    await page.locator('#n-role').selectOption('backend');
    await page.locator('#n-name').fill('Second backend');
    await page.locator('#n-go').click();
    await expect(page.locator('body')).toContainText('already has an active account (BE-001)');
    expect(errors).toEqual([]);
  });
});
