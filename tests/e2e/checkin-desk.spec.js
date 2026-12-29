/** Backend → Check-in, in a real browser: an extra bag at the door is cleared from the desk while the collector waits. */
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ context }) => { await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; }); });

async function signIn(page, app, id) {
  await page.goto(`/${app}/index.html#/login`);
  await page.fill('#employeeId', id);
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  await expect(page.locator('.sidebar').first()).toBeVisible();
}
const row = (page, name) => page.locator('.desk-row', { hasText: name });
const SHOTS = process.env.DESK_SHOTS;
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) : null);

test('an extra bag at the door: the desk issues the tag and the collector carries on', async ({ context }) => {
  const errors = [];
  const desk = await context.newPage();
  desk.on('pageerror', (e) => errors.push(String(e)));
  await signIn(desk, 'backend-team', 'BE-001');
  await desk.click('.sidebar a[href="#/checkin"]');
  await expect(desk.locator('.desk-flight').first()).toContainText('SV 1821');
  await shot(desk, 'flights');
  await desk.click('.next-card .btn-primary');

  // Siti is verified from the desk, without leaving the flight.
  const siti = row(desk, 'Siti');
  await siti.getByRole('button', { name: 'Match & verify' }).click();
  await expect(siti.getByRole('button', { name: 'Match & verify' })).toHaveCount(0);

  const door = await context.newPage();
  door.on('pageerror', (e) => errors.push(String(e)));
  await signIn(door, 'checkin-staff', 'CHK-001');
  await expect(door.locator('.flt-card').first()).toContainText('SV 1821');
  await shot(door, 'checkin-home');
  await door.click('.flt-card >> nth=0');
  await door.locator('.cust', { hasText: 'Siti' }).click();
  await door.click('[data-act="start"]');
  await door.click('[data-act="arrived"]');
  const { nusukId, bp } = await door.evaluate(async () => {
    const { getStore } = await import('/shared/store.js'); const { boardingPassOf } = await import('/shared/services/checkinService.js');
    const t = getStore().get().travelers.find((x) => /Siti/.test(x.name));
    return { nusukId: t.nusuk_id, bp: boardingPassOf(t) };
  });
  await door.check('#photo-ok');
  await door.click('#id-scan [data-rs-manual]');
  await door.locator('#id-scan .rs-input').fill(nusukId);
  await door.locator('#id-scan .rs-input').press('Enter');
  await door.click('#bp-scan [data-rs-manual]');
  await door.locator('#bp-scan .rs-input').fill(bp);
  await door.locator('#bp-scan .rs-input').press('Enter');
  await door.fill('#presented', '3');
  await door.click('[data-act="count"]');

  await expect(siti).toContainText('Collector waiting');
  await expect(desk.locator('[data-group="needs"] .desk-row').first()).toContainText('Siti');
  await shot(desk, 'flight');
  await siti.getByRole('button', { name: 'Issue tag(s)' }).click();
  await expect(siti).not.toContainText('Collector waiting');
  await expect(siti).toContainText('3 of 3 bags tagged');

  await siti.locator('.desk-name').click();
  await expect(desk.locator('.desk-timeline')).toContainText('Identity confirmed');
  await shot(desk, 'panel');
  await desk.keyboard.press('Escape');

  // A phone-sized screen has the section too, and nothing hangs off the side.
  await desk.setViewportSize({ width: 390, height: 844 });
  await shot(desk, 'flight-phone');
  expect(await desk.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await desk.goto('/backend-team/index.html#/checkin');
  await expect(desk.locator('.desk-flight').first()).toBeVisible();
  await shot(desk, 'flights-phone');
  expect(await desk.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('the desk list filters without renumbering, and an address is linked from the flight', async ({ page }) => {
  await signIn(page, 'backend-team', 'BE-001');
  await page.goto('/backend-team/index.html#/checkin');
  const pk = page.locator('.desk-flight', { hasText: 'PK 760' });
  const number = await pk.locator('.prio').textContent();
  await page.selectOption('#f-airline', 'PK');
  await expect(page.locator('.desk-flight')).toHaveCount(1);
  await expect(pk.locator('.prio')).toHaveText(number);
  await page.click('#f-clear');

  await page.goto('/backend-team/index.html#/checkin/f/FLT-GA-7005');
  const button = page.getByRole('button', { name: 'Match & verify' }).first();
  await button.click();
  const area = page.locator('.desk-actions select[data-area]').first();
  await area.selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Link area' }).first().click();
  await expect(page.locator('.desk-row', { hasText: 'To visit' }).first()).toBeVisible();
});

test('a provisional cut-off is marked until Ops confirms or changes it; editing the route alone keeps it', async ({ page }) => {
  await signIn(page, 'operations-manager', 'OPS-001');
  await page.evaluate(async () => { const { getStore } = await import('/shared/store.js'); getStore().get().flights.find((f) => f.id === 'FLT-PK-760').cut_off_provisional = true; getStore().save(); });
  await page.reload();
  const card = page.locator('.flight-row', { hasText: 'PK 760' });
  await expect(card).toContainText('Provisional cut-off');
  const edit = async () => { const b = page.locator('[data-edit="FLT-PK-760"]'); if (!(await b.isVisible())) await b.locator('xpath=ancestor::*[@data-overflow]').locator('.overflow-btn').click(); await b.click(); };
  await edit();
  await page.fill('#e-route', 'JED → ISB');
  await shot(page, 'ops');
  await page.click('#e-go');
  await expect(card).toContainText('JED → ISB');
  await expect(card).toContainText('Provisional cut-off');
  await edit();
  await page.check('#e-real');
  await page.click('#e-go');
  await expect(card).not.toContainText('Provisional cut-off');
});
