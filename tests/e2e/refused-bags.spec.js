/** Refused bags, the 30-minute warning and the Admin's item list, with real clicks (docs/prohibited-items-plan.md, Phase 3). */
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; });
});

const TAGS = ['0659000011', '0659000022'];
const SIZES = /** @type {[string, {width:number,height:number}][]} */ ([['desktop', { width: 1366, height: 850 }], ['phone', { width: 390, height: 800 }]]);
const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/refused-${name}.png`, fullPage: true }) : null);
const noSideways = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

async function signIn(page, app, id, otp) {
  await page.goto(`/${app}/index.html#/login`);
  await page.fill('#employeeId', id);
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  if (otp) { await page.fill('#otp', otp); await page.click('button[type="submit"]'); }
  await expect(page.locator('#app-shell')).toBeVisible();
}

/** Two bags at the warehouse; `leaveIn` = minutes until the last airport truck of their flight. */
async function prepare(page, leaveIn = 300) {
  await page.goto('/index.html');
  await page.evaluate(async ([tags, minutes]) => {
    const { getStore } = await import('/shared/store.js'); const { makeBag } = await import('/shared/models.js');
    const st = getStore(); const s = st.get(); const t = s.travelers.find((x) => x.nusuk_id === '2000000001');
    s.bags = s.bags.filter((b) => !['Received at Warehouse', 'Screened'].includes(b.status) && b.traveler_id !== t.id);
    s.exceptions = [];
    s.flights.find((f) => f.id === t.flight_id).cut_off_at = new Date(Date.now() + (120 + minutes) * 60e3).toISOString();
    tags.forEach((tag, i) => s.bags.push(makeBag({ id: `BAG-90000${i}`, traveler_id: t.id, flight_id: t.flight_id, warehouse_id: 'WH-MAKKAH', status: 'Received at Warehouse', airline_tag_no: tag, weight_kg: 20 })));
    st.save();
  }, /** @type {[string[], number]} */ ([TAGS, leaveIn]));
}

for (const [name, size] of SIZES) {
  test(`a bag that may not travel is refused, then returned to its traveler (${name})`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.setViewportSize(size);
    await prepare(page);
    await signIn(page, 'warehouse-staff', 'WM-001');
    await page.goto('/warehouse-staff/index.html#/screening');
    await page.locator(`[data-tag="${TAGS[0]}"] [data-problem]`).click();
    await page.locator('#add-item').click();
    await expect(page.locator('[data-rs-input]')).toBeFocused();
    await page.keyboard.type(TAGS[0]);
    await page.keyboard.press('Enter');
    await page.selectOption('#type', 'Power bank or loose battery');
    await page.fill('#quantity', '1');
    await page.getByRole('button', { name: 'Save item' }).click();
    await expect(page.locator('[data-item]')).toHaveCount(1);
    await shot(page, `${name}-aside`);

    await page.getByRole('button', { name: 'More for this bag' }).click();
    await page.getByRole('menuitem', { name: 'Refuse bag' }).click();
    await page.fill('#reason', 'Battery is part of the suitcase');
    await page.locator('.overlay').getByRole('button', { name: 'Refuse bag' }).click();
    await expect(page.locator('#toast-root')).toContainText('Record where the bag is kept.');
    await page.fill('#place', 'Rack R-04');
    await page.locator('.overlay').getByRole('button', { name: 'Refuse bag' }).click();
    await expect(page.locator('#refused')).toContainText('Battery is part of the suitcase');
    await expect(page.locator('#add-item, #clear-bag, [data-remove]')).toHaveCount(0);
    await noSideways(page);
    await shot(page, `${name}-page`);

    await page.goto('/warehouse-staff/index.html#/items');
    await expect(page.locator('#refused-bags')).toContainText(TAGS[0]);
    await noSideways(page);
    await shot(page, `${name}-list`);
    await page.locator('#refused-bags a').click();
    await page.locator('#return-bag').click();
    await page.fill('#signature', 'Ahmed');
    await page.getByRole('button', { name: 'Hand the bag over' }).click();
    await expect(page.locator('#toast-root')).toContainText('ID check');
    await page.check('[name="idChecked"]');
    await page.getByRole('button', { name: 'Hand the bag over' }).click();
    await expect(page.locator('#handed')).toContainText('Taken by Ahmed');
    await page.goto('/warehouse-staff/index.html#/items');
    await expect(page.locator('#records')).toContainText('Given to the traveler: Ahmed');
    await expect(page.locator('#refused-bags')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test(`the Admin adds, marks and hides an item type, and the warehouse sees it (${name})`, async ({ page }) => {
    await page.setViewportSize(size);
    await prepare(page);
    await signIn(page, 'system-admin', 'ADM-001', '123456');
    await page.goto('/system-admin/index.html#/items');
    await page.locator('#new').click();
    await page.locator('#t-name').pressSequentially('Hoverboard');
    await page.locator('#t-go').click();
    const row = page.locator('[data-type="Hoverboard"]');
    await expect(row).toContainText('added by an Admin');
    await row.locator('.overflow-btn').click();
    await page.getByRole('menuitem', { name: 'Mark as dangerous' }).click();
    await expect(row).toContainText('Dangerous');
    await page.locator('[data-type="Sharp object"] .overflow-btn').click();
    await page.getByRole('menuitem', { name: 'Hide from the list' }).click();
    await expect(page.locator('[data-type="Sharp object"]')).toContainText('Hidden');
    await expect(page.locator('[data-type="Weapon"] .overflow-btn')).toHaveCount(0);
    await noSideways(page);
    await shot(page, `${name}-admin`);

    await signIn(page, 'warehouse-staff', 'WM-001');
    await page.goto('/warehouse-staff/index.html#/screening');
    await page.locator('[data-tag] [data-problem]').first().click();
    await page.locator('#add-item').click();
    await page.locator('#by-hand summary').click(); // the tag cannot be read
    await page.locator('[data-use]').click();
    await expect(page.locator('#type optgroup option', { hasText: 'Hoverboard' })).toHaveCount(1);
    await expect(page.locator('#type option', { hasText: 'Sharp object' })).toHaveCount(0);
  });
}

test('30 minutes before the last truck: the list shows it, Ops is told once and sees it first', async ({ page }) => {
  await page.clock.install(); // the app looks every 15 s: the clock is moved on instead of waiting
  await prepare(page, 20);
  await signIn(page, 'warehouse-staff', 'WM-001');
  await page.goto('/warehouse-staff/index.html#/screening');
  await page.locator(`[data-tag="${TAGS[1]}"] [data-problem]`).click();
  await page.goto('/warehouse-staff/index.html#/screening');
  await expect(page.locator('#set-aside')).toContainText(/(19|20) min left/);
  await shot(page, 'warning');
  const told = () => page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7')).notifications.filter((n) => n.title.startsWith('Bag may miss')).length);
  expect(await told()).toBe(0);
  await page.clock.runFor(16000);
  expect(await told()).toBe(1);
  await page.clock.runFor(32000);
  expect(await told()).toBe(1);

  await signIn(page, 'operations-manager', 'OPS-001');
  await expect(page.locator('.next-card')).toContainText(`Bag ${TAGS[1]} may miss`);
  await shot(page, 'ops');
  await page.locator('.next-card a').click();
  await expect(page.locator('.drawer-overlay, .drawer').first()).toBeVisible();
});

test('the traveler sees the refused bag, and the other bag’s progress goes on', async ({ page }) => {
  await prepare(page);
  await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js'); const sc = await import('/shared/services/securityCheckService.js');
    const st = getStore(); const s = st.get(); const c = { user: s.users.find((u) => u.id === 'WM-001'), now: Date.now() };
    sc.setAside(s, 'BAG-900000', c);
    sc.refuseBag(s, 'BAG-900000', { reason: 'Battery is part of the suitcase', place: 'Rack R-04' }, c);
    s.bags.find((b) => b.id === 'BAG-900001').status = 'Received at Airport';
    st.save();
  });
  const passport = await page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7')).travelers.find((t) => t.nusuk_id === '2000000001').passport);
  await page.goto('/pilgrim/index.html#/login');
  await page.fill('#idOrRef', '2000000001');
  await page.fill('#passport', passport);
  await page.click('#login-submit');
  await page.fill('#otp', '123456');
  await page.click('button[type="submit"]');
  await expect(page.locator('#otp')).toHaveCount(0);
  await page.goto('/pilgrim/index.html#/track');
  await expect(page.locator('[data-refused]')).toHaveCount(1);
  await expect(page.locator('.v7-timeline li.done')).toHaveCount(2);
  await shot(page, 'traveler');
});
