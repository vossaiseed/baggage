/**
 * Check-in at the door in a real browser: ID → boarding pass → one card for the bags (tag, then weight, bag by bag).
 * Real keys on purpose: a handheld scanner is a keyboard, so the whole visit must work without touching the mouse.
 */
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ context }) => { await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; }); });

const SHOTS = process.env.DOOR_SHOTS;
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) : null);

async function signIn(page, app, id) {
  await page.goto(`/${app}/index.html#/login`);
  await page.fill('#employeeId', id);
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  await expect(page.locator('#app-shell')).toBeVisible();
}

/** Siti, verified by Backend, with the collector at the door and the ID already confirmed. */
async function openDoor(page) {
  await signIn(page, 'checkin-staff', 'CHK-001');
  const stop = await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js');
    const be = await import('/shared/services/backendService.js');
    const ck = await import('/shared/services/checkinService.js');
    const store = getStore(); const s = store.get(); const now = Date.now();
    const c = (id) => ({ user: s.users.find((u) => u.id === id), now });
    const t = s.travelers.find((x) => x.nusuk_id === '2000000001');
    const a = s.collectionAssignments.find((x) => x.traveler_id === t.id);
    be.matchAndVerify(s, t.id, c('BE-001'));
    ck.startRoute(s, a.id, {}, c('CHK-001'));
    ck.markArrived(s, a.id, { gps: { lat: 21.4, lng: 39.8 } }, c('CHK-001'));
    ck.confirmIdentity(s, a.id, { nusukId: t.nusuk_id, method: 'CAMERA', photoOk: true }, c('CHK-001'));
    store.save();
    return { id: a.id, bp: ck.boardingPassOf(t), tags: ck.activeBags(s, a).map((b) => b.airline_tag_no) };
  });
  await page.goto(`/checkin-staff/index.html#/a/${stop.id}`);
  await expect(page.locator('#bp-scan .rs-input')).toBeFocused();
  return stop;
}
/** A handheld read: quick keys, then Enter, into whatever has the focus. */
async function wedge(page, value) { await page.keyboard.type(value, { delay: 5 }); await page.keyboard.press('Enter'); }

for (const [name, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
  test(`the whole door by keyboard and scanner only (${name})`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.setViewportSize(viewport);
    const stop = await openDoor(page);
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    await expect(page.locator('#bp-scan .rs-input')).toBeFocused();
    await shot(page, `${name}-1-boarding`);
    await wedge(page, stop.bp);

    await expect(page.locator('#presented')).toBeFocused();
    await shot(page, `${name}-2-count`);
    await page.keyboard.press('ControlOrMeta+A');
    await wedge(page, '2');

    await expect(page.locator('#scanner-host .rs-input')).toBeFocused();
    await expect(page.locator('.rs-input')).toHaveCount(1);
    const w = page.locator('#bag-rows [data-w]');
    await wedge(page, stop.tags[0]);
    await expect(w.nth(0)).toBeFocused();
    await shot(page, `${name}-3-weigh`);
    await wedge(page, '19.5');
    await expect(page.locator('#scanner-host .rs-input')).toBeFocused();
    await expect(page.locator('#match-card')).toContainText('Bag 2 has no tag scanned');

    // the next tag is read without weighing the bag before it: it is taken as a tag, never as a weight
    await wedge(page, stop.tags[1]);
    await expect(w.nth(1)).toBeFocused();
    await wedge(page, '30');
    await expect(page.locator('#bag-rows .bag-row').nth(1)).toContainText('Repack required');
    await expect(w.nth(1)).toBeFocused();
    await shot(page, `${name}-4-over`);
    expect(await fits()).toBe(true);
    await wedge(page, '21');
    await expect(page.locator('#match-card')).toContainText('All counts match');
    await expect(page.locator('.btn-primary:visible')).toHaveCount(1);
    await shot(page, `${name}-5-finish`);
    expect(await fits()).toBe(true);
    await page.click('[data-act="complete"]');
    await expect(page.locator('.step-card', { hasText: 'Digital receipt' })).toContainText('19.5 kg');
    expect(errors).toEqual([]);
  });
}

test('a tag read while a weight box has the cursor is a tag, and the last weight is saved by tapping Complete', async ({ page }) => {
  const stop = await openDoor(page);
  await wedge(page, stop.bp);
  await page.fill('#presented', '2');
  await page.click('[data-act="count"]');
  await expect(page.locator('#scanner-host .rs-input')).toBeFocused();
  await wedge(page, stop.tags[0]);
  const w = page.locator('#bag-rows [data-w]');
  await expect(w.nth(0)).toBeFocused();
  await wedge(page, stop.tags[1]); // straight to the next bag
  await expect(page.locator('#bag-rows .bag-row').nth(1).locator('.bag-tag .crit-ok')).toContainText(stop.tags[1]);
  await expect(w.nth(0)).toHaveValue('');
  await w.nth(0).click();
  await page.keyboard.type('18');
  await w.nth(1).click(); // no Enter: leaving the box saves it
  await page.keyboard.type('19');
  await page.locator('#match-card h2').click();
  await expect(page.locator('[data-act="complete"]')).toBeEnabled();
  await page.click('[data-act="complete"]');
  await expect(page.locator('.step-card', { hasText: 'Digital receipt' })).toContainText('18 kg');
});

test('fewer bags than tags: the left-over tag is shown at the door, refused, and marked returned by Backend', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const stop = await openDoor(page);
  await wedge(page, stop.bp);
  await page.fill('#presented', '1');
  await page.click('[data-act="count"]');
  const unused = page.locator('.unused-tags');
  await expect(unused).toContainText('back to Backend');
  const left = (await unused.locator('.mono').innerText()).trim();
  expect(stop.tags).toContain(left);
  await shot(page, 'unused-door');
  await expect(page.locator('#scanner-host .rs-input')).toBeFocused();
  await wedge(page, left);
  await expect(page.locator('#scanner-host .rs-result.fail')).toContainText('left unused');
  await wedge(page, stop.tags.find((x) => x !== left));
  await expect(page.locator('#bag-rows [data-w]')).toBeFocused();
  await wedge(page, '20');
  await page.click('[data-act="complete"]');
  await expect(page.locator('.step-card', { hasText: 'Digital receipt' })).toContainText(left); // still says to give it back

  await signIn(page, 'backend-team', 'BE-001');
  await page.goto('/backend-team/index.html#/tags');
  const list = page.locator('#unused-tags');
  await expect(list).toContainText(left);
  await shot(page, 'unused-backend');
  await list.locator('[data-returned]').click();
  await expect(page.locator('#unused-tags')).toHaveCount(0);
  expect(errors).toEqual([]);
});
