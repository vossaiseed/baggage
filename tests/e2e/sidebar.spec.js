/**
 * The navigation chrome's responsive contract, as assertions (docs/ui-dashboard-plan.md B–C).
 *
 * Measurements, not snapshots, so they fail on the behaviour rather than on a re-style:
 *
 *   phone (≤767)   the sidebar is gone, a bottom tab bar replaces it, every menu item is reachable
 *                  (tabs + "More"), nothing scrolls sideways, nothing hides behind the bar, and no
 *                  two controls in the top bar overlap
 *   tablet         the 72px icon rail; every item keeps an accessible name and a title; the button
 *                  opens the full menu as an overlay and Esc closes it
 *   desktop        the button collapses 240px → 72px, the choice survives a reload (`rabel_nav`)
 */
import { test, expect } from '@playwright/test';

/** The departure apps with a sidebar. `pilgrim` has a tab bar, `window-monitor` has no nav. */
const SIDEBAR_APPS = [
  ['backend-team', 'BE-001'],
  ['checkin-staff', 'CHK-001'],
  ['transport', 'TM-001'],
  ['warehouse-staff', 'WM-001'],
  ['airport-coordinator', 'APC-001'],
  ['operations-manager', 'OPS-001'],
  ['system-admin', 'ADM-001', '123456'],
];

const PHONE = { width: 390, height: 844 };
const RAIL = { width: 900, height: 800 };
const DESKTOP = { width: 1440, height: 900 };

async function signIn(page, app, employeeId, otp) {
  await page.goto(`/${app}/index.html?seed=departure#/login`);
  await page.waitForLoadState('networkidle');
  await page.fill('#employeeId', employeeId);
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  if (otp) { await page.fill('#otp', otp); await page.click('button[type="submit"]'); }
  await expect(page.locator('.sidebar')).toBeVisible();
}

/** Every visible control in the top bar, as boxes. */
async function topbarBoxes(page) {
  return page.evaluate(() => [...document.querySelectorAll('.topbar button, .topbar a, .topbar [role="tab"]')]
    .map((e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return { name: (e.getAttribute('aria-label') || e.textContent || e.className).trim().slice(0, 24), x: r.left, y: r.top, w: r.width, h: r.height, shown: r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' }; })
    .filter((b) => b.shown));
}

for (const [app, employeeId, otp] of SIDEBAR_APPS) {
  test(`${app}: phone — tab bar instead of a sidebar`, async ({ page }) => {
    await signIn(page, app, employeeId, otp);
    await page.setViewportSize(PHONE);
    await page.waitForTimeout(250);

    const m = await page.evaluate(() => {
      const tabbar = document.querySelector('.tabbar');
      const tabs = [...document.querySelectorAll('.tabbar .tab-item')];
      const menu = [...document.querySelectorAll('#nav-list .nav-item')];
      const sheetLinks = [...document.querySelectorAll('.more-sheet .more-item')];
      const tb = tabbar?.getBoundingClientRect();
      return {
        sidebarShown: !!document.querySelector('.sidebar') && getComputedStyle(document.querySelector('.sidebar')).display !== 'none',
        tabbarShown: !!tb && tb.height > 0,
        tabbarBottom: tb ? Math.round(tb.bottom) : 0,
        innerHeight: window.innerHeight,
        docWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        tabHeights: tabs.map((t) => Math.round(t.getBoundingClientRect().height)),
        tabCount: tabs.filter((t) => !t.classList.contains('tab-more')).length,
        hasMore: tabs.some((t) => t.classList.contains('tab-more')),
        menuCount: menu.length,
        sheetCount: sheetLinks.length,
        mainPadBottom: parseFloat(getComputedStyle(document.querySelector('main#app')).paddingBottom),
        tabbarH: tb ? tb.height : 0,
      };
    });
    expect(m.sidebarShown, 'no sidebar on a phone').toBe(false);
    expect(m.tabbarShown, 'the tab bar is visible').toBe(true);
    expect(m.tabbarBottom, 'the tab bar sits at the bottom edge').toBe(m.innerHeight);
    expect(m.docWidth, 'the page must not scroll sideways on a phone').toBe(m.innerWidth);
    expect(Math.min(...m.tabHeights), 'every tab is at least 44px tall').toBeGreaterThanOrEqual(44);
    expect(m.tabCount + m.sheetCount, 'every menu item is reachable from the tab bar or "More"').toBe(m.menuCount);
    expect(m.hasMore).toBe(m.menuCount > 5);
    expect(m.mainPadBottom, 'the last row of content must clear the tab bar').toBeGreaterThanOrEqual(m.tabbarH);

    // the top bar: nothing on top of anything else, nothing past the screen edge
    const boxes = await topbarBoxes(page);
    for (const b of boxes) {
      expect(b.x, `${b.name} starts inside the screen`).toBeGreaterThanOrEqual(-1);
      expect(b.x + b.w, `${b.name} ends inside the screen`).toBeLessThanOrEqual(PHONE.width + 1);
    }
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]; const b = boxes[j];
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      expect(ox > 2 && oy > 2, `top-bar controls "${a.name}" and "${b.name}" overlap`).toBe(false);
    }

    // the item you are on is marked on the bar (or on "More" when it lives there)
    const current = await page.evaluate(() => !!document.querySelector('.tabbar [aria-current="page"]'));
    expect(current, 'the current page is marked on the tab bar').toBe(true);
  });

  test(`${app}: phone — "More" opens, navigates and closes`, async ({ page }) => {
    await signIn(page, app, employeeId, otp);
    await page.setViewportSize(PHONE);
    await page.waitForTimeout(250);
    const more = page.locator('.tabbar .tab-more');
    test.skip(!(await more.count()), 'five or fewer items: no "More"');
    await more.click();
    await expect(page.locator('.more-sheet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.more-sheet')).toBeHidden();
    await more.click();
    const first = page.locator('.more-sheet .more-item').first();
    const href = await first.getAttribute('href');
    await first.click();
    await expect(page.locator('.more-sheet')).toBeHidden();
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => location.hash)).toBe(href);
  });

  test(`${app}: tablet rail names every item and the button opens the menu over the page`, async ({ page }) => {
    await signIn(page, app, employeeId, otp);
    await page.setViewportSize(RAIL);
    await page.waitForTimeout(250);
    const rail = await page.evaluate(() => {
      const items = [...document.querySelectorAll('#nav-list .nav-item')];
      const name = (i) => (i.getAttribute('aria-label') || i.textContent || '').trim();
      return {
        width: Math.round(document.querySelector('.sidebar').getBoundingClientRect().width),
        unnamed: items.filter((i) => name(i).length === 0).length,
        untitled: items.filter((i) => !(i.getAttribute('title') || '').trim()).length,
        mismatched: items.filter((i) => i.getAttribute('title') !== name(i)).length,
        mainLeft: Math.round(document.querySelector('main#app').getBoundingClientRect().left),
      };
    });
    expect(rail.width).toBe(72);
    expect(rail.unnamed, 'every item in the icon rail needs an accessible name').toBe(0);
    expect(rail.untitled, 'every item in the icon rail needs a tooltip').toBe(0);
    expect(rail.mismatched, 'the tooltip must say the same thing as the label').toBe(0);

    await page.click('#nav-toggle');
    const open = await page.evaluate(() => ({
      w: Math.round(document.querySelector('.sidebar').getBoundingClientRect().width),
      mainLeft: Math.round(document.querySelector('main#app').getBoundingClientRect().left),
      expanded: document.getElementById('nav-toggle').getAttribute('aria-expanded'),
      labelShown: (() => { const l = document.querySelector('.sidebar .nav-label-text'); return l.getBoundingClientRect().width > 8; })(),
    }));
    expect(open.w, 'the overlay shows the full 240px menu').toBe(240);
    expect(open.mainLeft, 'the page does not reflow under the overlay').toBe(rail.mainLeft);
    expect(open.expanded).toBe('true');
    expect(open.labelShown, 'labels are visible in the overlay').toBe(true);
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => Math.round(document.querySelector('.sidebar').getBoundingClientRect().width))).toBe(72);
  });

  test(`${app}: desktop — the button collapses the sidebar and the choice is remembered`, async ({ page }) => {
    await signIn(page, app, employeeId, otp);
    await page.setViewportSize(DESKTOP);
    await page.waitForTimeout(250);
    const width = () => page.evaluate(() => Math.round(document.querySelector('.sidebar').getBoundingClientRect().width));
    expect(await width()).toBe(240);
    await page.click('#nav-toggle');
    await page.waitForTimeout(350);
    expect(await width(), 'collapsed to the rail').toBe(72);
    expect(await page.evaluate(() => localStorage.getItem('rabel_nav'))).toBe('collapsed');
    // the saved choice is its own key — it is not part of the shared database
    expect(await page.evaluate(() => (localStorage.getItem('rabel_v7') || '').includes('rabel_nav'))).toBe(false);
    await page.reload();
    await expect(page.locator('.sidebar')).toBeVisible();
    await page.waitForTimeout(350);
    expect(await width(), 'still collapsed after a reload').toBe(72);
    await page.keyboard.press('[');
    await page.waitForTimeout(350);
    expect(await width(), '"[" expands it again').toBe(240);
  });
}

// ── Phase D/E: where buttons sit, and what the home says ────────────────────────────────────────
// These need records to look at, so they switch the sample data on (it is off by default).
const withSamples = (page) => page.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true }; });
test('Backend home: one "Do this next", a badge on Data collection, zeros folded into a line', async ({ page }) => {
  await withSamples(page);
  await signIn(page, 'backend-team', 'BE-001');
  const card = page.locator('.next-card');
  await expect(card).toContainText('Do this next');
  await expect(card.locator('.btn-primary')).toHaveCount(1);
  await expect(page.locator('#nav-list a[href="#/data"] .nav-badge')).toHaveText(/\d+/);
  await expect(page.locator('.quiet-line')).toContainText('Manifest gaps');
  // a tile at zero is not drawn as a tile
  expect(await page.locator('.kpi-live .tile').filter({ hasText: 'Manifest gaps' }).count()).toBe(0);
});

test('Ops flight card: the ⋯ sits next to its button, on desktop and on a phone', async ({ page }) => {
  await withSamples(page);
  await signIn(page, 'operations-manager', 'OPS-001');
  const gap = () => page.evaluate(() => {
    const card = document.querySelector('.flight-row');
    const b = card.querySelector('.action-bar > .btn').getBoundingClientRect();
    const o = card.querySelector('.overflow-btn').getBoundingClientRect();
    return { dx: Math.round(o.left - b.right), dy: Math.abs(Math.round((o.top + o.height / 2) - (b.top + b.height / 2))) };
  });
  await page.setViewportSize(DESKTOP);
  await page.waitForTimeout(250);
  let g = await gap();
  expect(g.dx, 'desktop: the ⋯ is within a hand-width of the button').toBeLessThan(40);
  expect(g.dy, 'desktop: same row, same centre line').toBeLessThan(4);
  await page.setViewportSize(PHONE);
  await page.waitForTimeout(250);
  g = await gap();
  expect(g.dy, 'phone: still the same row').toBeLessThan(4);
  // the page header's buttons take the full width on a phone
  const w = await page.evaluate(() => Math.round(document.querySelector('.page-header > .page-actions').getBoundingClientRect().width));
  expect(w).toBeGreaterThan(PHONE.width - 48);
});

test('Dispatch: the button is disabled with a reason until a building is ticked', async ({ page }) => {
  await withSamples(page);
  await signIn(page, 'transport', 'TM-001');
  const form = page.locator('[data-dispatch]').first();
  const send = form.locator('[data-send]');
  await expect(send).toBeDisabled();
  await expect(form.locator('[data-send-hint]')).toContainText('Tick a building first');
  await form.locator('input[name="stop"]').first().check();
  await expect(send).toBeEnabled();
  await expect(send).toHaveText(/Send truck to 1 building/);
  await expect(send).toHaveClass(/btn-primary/);
});

// The notification bell: every app with a menu has one, in the top bar, and it shows what the services
// notified this role about (it was missing from Backend, Transport and Admin).
for (const [app, employeeId, otp] of SIDEBAR_APPS) {
  test(`${app}: the notification bell is in the top bar and does not overlap anything`, async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await signIn(page, app, employeeId, otp);
    await expect(page.locator('.topbar #bell-btn')).toBeVisible();
    const boxes = await topbarBoxes(page);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]; const b = boxes[j];
      const overlap = a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;
      expect(overlap, `${a.name} overlaps ${b.name}`).toBe(false);
    }
  });
}

test('Transport bell: a notification for the role shows a count, lists it and "Mark all read" clears it', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await signIn(page, 'transport', 'TM-001');
  await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js');
    const { notify } = await import('/shared/services/notify.js');
    const st = getStore();
    notify(st.get(), { role: 'transport_manager', title: 'Airport truck can go to Makkah', body: '2 bag(s) are in.', link: '#/' });
    st.save();
  });
  const badge = page.locator('#bell-badge-count');
  await expect(badge).not.toHaveClass(/visually-hidden/, { timeout: 8000 });
  await expect(badge).toHaveText('1');
  await page.click('#bell-btn');
  await expect(page.locator('.bell-dropdown')).toContainText('Airport truck can go to Makkah');
  await page.click('.bell-dropdown [data-act="mark-all"]');
  await expect(badge).toHaveClass(/visually-hidden/);
});
