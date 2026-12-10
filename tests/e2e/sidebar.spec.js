/**
 * The sidebar's responsive contract, as assertions.
 *
 * Each check here is a defect that shipped — see docs/sidebar-production-readiness.md §3. They
 * are measurements, not snapshots, so they fail on the behaviour rather than on a re-style:
 *
 *   §3.1  below 768px the nav is a horizontal strip, not a block above the content
 *   §3.2  no app scrolls sideways on a phone
 *   §3.3  every nav item has an accessible name, including in the 72px icon rail
 *   +     the item you are on is inside the strip, not scrolled off its right edge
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

async function signIn(page, app, employeeId, otp) {
  await page.goto(`/${app}/index.html?seed=departure#/login`);
  await page.waitForLoadState('networkidle');
  await page.fill('#employeeId', employeeId);
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  if (otp) { await page.fill('#otp', otp); await page.click('button[type="submit"]'); }
  await expect(page.locator('.sidebar')).toBeVisible();
}

for (const [app, employeeId, otp] of SIDEBAR_APPS) {
  test(`${app}: the sidebar holds its responsive contract`, async ({ page }) => {
    await signIn(page, app, employeeId, otp);

    // ── phone ────────────────────────────────────────────────────────────────
    await page.setViewportSize(PHONE);
    await page.waitForTimeout(250);
    const phone = await page.evaluate(() => {
      const items = [...document.querySelectorAll('.nav-item')];
      return {
        docWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        mainTop: Math.round(document.querySelector('main#app').getBoundingClientRect().top),
        // two items on the same row ⇒ the strip is horizontal, not a stacked block
        sameRow: Math.abs(items[0].getBoundingClientRect().top - items[1].getBoundingClientRect().top) < 5,
      };
    });
    expect(phone.docWidth, 'the page must not scroll sideways on a phone').toBe(phone.innerWidth); // §3.2
    expect(phone.sameRow, 'the nav must be a horizontal strip').toBe(true);                        // §3.1
    expect(phone.mainTop, 'the nav must not push the content off the screen').toBeLessThan(200);   // §3.1

    // the route you are on has to be inside the strip, whichever route that is
    const last = await page.evaluate(() => [...document.querySelectorAll('.nav-item')].at(-1).getAttribute('href'));
    await page.goto(`/${app}/index.html${last}`);
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => {
      const cur = document.querySelector('.sidebar .nav-item[aria-current="page"]');
      if (!cur) return true; // a detail route need not match a nav entry
      const i = cur.getBoundingClientRect(); const s = cur.closest('.sidebar').getBoundingClientRect();
      return i.left >= s.left - 1 && i.right <= s.right + 1;
    }), 'the current nav item must be scrolled into the strip').toBe(true);

    // ── the 72px icon rail ───────────────────────────────────────────────────
    await page.setViewportSize(RAIL);
    await page.waitForTimeout(250);
    const rail = await page.evaluate(() => {
      const items = [...document.querySelectorAll('.nav-item')];
      const name = (i) => (i.getAttribute('aria-label') || i.textContent || '').trim();
      return {
        unnamed: items.filter((i) => name(i).length === 0).length,
        // the label is hidden from sight but must stay in the accessibility tree, and the
        // tooltip is what gives a sighted mouse user the same label
        untitled: items.filter((i) => !(i.getAttribute('title') || '').trim()).length,
        mismatched: items.filter((i) => i.getAttribute('title') !== name(i)).length,
      };
    });
    expect(rail.unnamed, 'every item in the icon rail needs an accessible name').toBe(0);          // §3.3
    expect(rail.untitled, 'every item in the icon rail needs a tooltip').toBe(0);                  // §3.3
    expect(rail.mismatched, 'the tooltip must say the same thing as the label').toBe(0);
  });
}
