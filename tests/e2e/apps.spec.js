/**
 * Browser checks for the static suite — the things only a real browser can answer:
 * every app boots its ES modules without a console error, the route guards hold, the demo seeds
 * itself, and two different role apps really do share one store.
 *
 * Run with `npm run test:browser` (uses the Chrome already installed; no download).
 */
import { test, expect } from '@playwright/test';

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
  test('the landing page lists all nine departure roles and links them', async ({ page }) => {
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
    await page.fill('#confirm-input', code.replace(/^Cancel |\?$/g, ''));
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

  test('Nusuk goes down: Backend collects from the flight data alone and Ops sees it on the area', async ({ page }) => {
    await page.goto('/backend-team/index.html?seed=departure#/login');
    await page.waitForLoadState('networkidle');

    // Backend groups the desk flight-wise, Nusuk-wise and area-wise off one read model.
    await signIn(page, 'backend-team', 'BE-001');
    await page.goto('/backend-team/index.html#/data');
    await expect(page.getByText('Nusuk connected')).toBeVisible();
    const headings = await page.locator('.section-title').allInnerTexts();
    expect(headings.filter((h) => /^[A-Z]{2} \d+$/.test(h))).toEqual(['SV 1821', 'SV 1944', 'GA 981', 'PK 760', 'GA 7005']); // earliest cut-off first
    await page.selectOption('#view', 'nusuk');
    await expect(page.getByText('Nusuk only')).toBeVisible();
    await page.selectOption('#view', 'area');
    await expect(page.getByRole('heading', { name: 'Aziziyah' })).toBeVisible();

    // The System Admin takes Nusuk down.
    await signIn(page, 'system-admin', 'ADM-001', { otp: '123456' });
    await page.goto('/system-admin/index.html#/integrations');
    await clickInOverflow(page, '[data-outage="nusuk"]');
    await expect(page.locator('[data-outage="nusuk"]')).toHaveText('End simulated outage');

    // Backend imports a traveler Nusuk has never returned, and verifies them from the flight data.
    // (the Backend session is still open — each app keeps its own, in the one shared store)
    await page.goto('/backend-team/index.html#/data');
    await expect(page.getByText('Nusuk is not answering')).toBeVisible();
    await page.locator('#import').click();
    await page.fill('#t', 'booking_ref,passport,name,flight,boarding_pass_no\nGAN6V9,ZZ9999999,Bilal Haq,GA 7005,BP-GA7005-009');
    await page.locator('#go').click();
    await page.selectOption('#view', 'nusuk');
    await expect(page.getByText('Flight data only').first()).toBeVisible();
    await page.locator('[data-flightdata]').click();
    await page.fill('#why', 'Browser check: Nusuk outage — verified against the airline manifest.');
    await page.locator('.drawer #go').click();
    const traveler = await page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7')).travelers.find((t) => t.booking_ref === 'GAN6V9'));
    expect(traveler).toMatchObject({ data_verified: true, verified_source: 'airline_only' });

    // Ops is told, and the collection areas screen says the same thing.
    await signIn(page, 'operations-manager', 'OPS-001');
    await page.goto('/operations-manager/index.html#/areas');
    await expect(page.getByText('Nusuk is not answering')).toBeVisible();
    await clickInOverflow(page, '[data-data="AREA-AZIZIYAH"]');
    await expect(page.getByRole('heading', { name: 'Flight-wise' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Nusuk-wise' })).toBeVisible();
    const opsNotified = await page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7'))
      .notifications.some((n) => (n.roles || []).includes('ops_manager') && /flight data only/i.test(n.title)));
    expect(opsNotified).toBe(true);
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
    await expect(page.locator('.card .section-title', { hasText: /^[A-Z]{2} \d+$/ })).toHaveText(['SV 1821', 'SV 1944']);
    await expect(page.locator('thead th', { hasText: 'Airline' })).toHaveCount(0);

    // Any row opens the airline company's own record for that traveler, beside Nusuk's.
    await clickInOverflow(page, '[data-detail]');
    await expect(page.getByRole('heading', { name: 'Airline company' })).toBeVisible();
    await expect(page.getByRole('heading', { name: "Nusuk vs the airline's flight data" })).toBeVisible();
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
    expect(cells[8]).toBe(String(expected));                        // travelers behind SV, the same number Backend grouped
    expect(cells[9]).toMatch(new RegExp(`^\\d+/${expected}$`));      // verified / travelers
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
    const opsCodes = await page.locator('.flight-row h2').allInnerTexts();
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
      ck.confirmIdentity(s, a.id, { last4: t.passport.slice(-4), photoOk: true }, CHK);
      const bags = ck.activeBags(s, a);
      ck.recordWeights(s, a.id, Object.fromEntries(bags.map((b) => [b.id, 20])), CHK);
      for (const b of bags) {
        if (b.airline_tag_no) ck.scanTag(s, a.id, b.id, 'AIRLINE', { value: b.airline_tag_no, method: 'MANUAL', symbology: 'ITF' }, CHK);
        ck.scanTag(s, a.id, b.id, 'INTERNAL', { value: b.tag_no, method: 'MANUAL', symbology: 'CODE128' }, CHK);
      }
      ck.completeCheckin(s, a.id, CHK);
      ck.handToTransport(s, a.id, CHK);
      store.save();
    });

    await signIn(page, 'transport', 'TM-001');
    await expect(page.getByRole('heading', { name: 'Dispatch' })).toBeVisible();
    await page.locator('[data-dispatch] button[type="submit"]').first().click();
    await expect(page.locator('[data-reroute]').first()).toBeVisible();

    // …and the same session runs it, straight off the Dispatch row
    await page.locator('a:has-text("Open")').first().click();
    await expect(page.getByText('Pickup count')).toBeVisible();
    await page.locator('#count-form button[type="submit"]').click();
    await page.locator('#depart').click();
    await page.locator('#arrive').click();
    await expect(page.getByText('Trip complete')).toBeVisible();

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
      ck.confirmIdentity(s, a.id, { last4: t.passport.slice(-4), photoOk: true }, CHK);
      ck.recordWeights(s, a.id, Object.fromEntries(ck.activeBags(s, a).map((b) => [b.id, 20])), CHK);
      store.save();
      return a.id;
    });

    await page.goto(`/checkin-staff/index.html#/a/${asgId}`);
    const row = page.locator('#bag-rows .bag-row').first();
    await expect(row.getByText('to scan').first()).toBeVisible();

    await row.locator('[data-peek]').click();
    await expect(row.locator('.demo-code')).toHaveCount(2); // the airline tag and the Check In label
    const lpn = (await row.locator('.demo-code').first().innerText()).trim();
    expect(lpn).toMatch(/^\d{10}$/);

    // only that bag's codes are revealed
    await expect(page.locator('#bag-rows .bag-row').nth(1).locator('.demo-code')).toHaveCount(0);

    // and the revealed tag is what the scanner wants
    await page.locator('[data-rs-manual]').click();
    await page.locator('#scanner-host input').fill(lpn);
    await page.keyboard.press('Enter');
    await expect(row.locator('.crit-ok')).toContainText(lpn);
    expect(errors).toEqual([]);
  });
});
