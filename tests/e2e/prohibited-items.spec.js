/** Prohibited items at screening, with real clicks (docs/prohibited-items-plan.md §2): set aside → record → remove → clear → loading. */
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; });
});

const TAGS = ['0659000011', '0659000022', '0659000033'];
const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/prohibited-${name}.png`, fullPage: true }) : null);
const readState = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7')));

async function open(page) {
  await page.goto('/index.html');
  await page.evaluate(async (tags) => {
    const { getStore } = await import('/shared/store.js'); const { makeBag } = await import('/shared/models.js');
    const st = getStore(); const s = st.get(); const t = s.travelers.find((x) => x.nusuk_id === '2000000001');
    s.bags = s.bags.filter((b) => !['Received at Warehouse', 'Screened'].includes(b.status));
    tags.forEach((tag, i) => s.bags.push(makeBag({ id: `BAG-90000${i}`, traveler_id: t.id, flight_id: t.flight_id, warehouse_id: 'WH-MAKKAH', status: 'Received at Warehouse', airline_tag_no: tag, weight_kg: 20 })));
    st.save();
  }, TAGS);
  await page.goto('/warehouse-staff/index.html#/login');
  await page.fill('#employeeId', 'WM-001');
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  await expect(page.locator('#app-shell')).toBeVisible();
  await page.goto('/warehouse-staff/index.html#/screening');
}

for (const [name, size] of /** @type {[string, {width:number,height:number}][]} */ ([['desktop', { width: 1366, height: 850 }], ['phone', { width: 390, height: 800 }]])) {
  test(`a bag with an item is set aside, emptied, cleared and only then loadable (${name})`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.setViewportSize(size);
    await open(page);

    // find the bag by the last digits of its tag
    await page.locator('#find-tag').pressSequentially('0022');
    await expect(page.locator('[data-tag]:visible')).toHaveCount(1);
    await expect(page.locator('#find-hint')).toContainText('1 bag(s) match');
    await expect(page.locator('[data-all]')).toBeHidden();
    await shot(page, `${name}-find`);
    await page.locator('[data-tag]:visible .overflow-btn').click();
    await page.getByRole('menuitem', { name: 'Problem found' }).click();
    await expect(page.locator('h1')).toContainText(TAGS[1]);

    // two items; the form refuses an empty quantity and keeps what was typed
    const add = async (type, description, quantity) => {
      await page.locator('#add-item').click();
      await page.selectOption('#type', type);
      await page.fill('#description', description);
      await page.getByRole('button', { name: 'Save item' }).click();
      await expect(page.locator('#toast-root')).toContainText('Type how many were found.');
      await expect(page.locator('#description')).toHaveValue(description);
      await page.fill('#quantity', quantity);
      await page.getByRole('button', { name: 'Save item' }).click();
      await expect(page.locator('.overlay')).toHaveCount(0);
    };
    await add('Power bank or loose battery', 'Black, 20,000 mAh', '1');
    await add('Lighter or matches', 'Gas lighter', '2');
    await expect(page.locator('#progress')).toHaveText('0 of 2 removed');
    await expect(page.locator('#clear-bag')).toBeDisabled();
    await expect(page.locator('#app .btn-primary:visible')).toHaveCount(1);
    // the buttons are on the screen, not off its right edge
    const inside = async (l) => { const b = await l.boundingBox(); expect(b.x + b.width).toBeLessThanOrEqual(size.width); };
    await inside(page.locator('[data-remove]').first());
    await shot(page, `${name}-items`);

    // the other bags carry on; the set-aside bag cannot be ticked
    await page.goto('/warehouse-staff/index.html#/screening');
    await expect(page.locator('#set-aside')).toContainText('0 of 2 removed');
    await expect(page.locator('[data-tag]')).toHaveCount(2);
    await inside(page.locator('#set-aside a.btn'));
    await inside(page.locator('[data-tag] .overflow-btn').first());
    await shot(page, `${name}-aside`);
    await page.locator('[data-all]').click();
    await page.locator('#screen-btn').click();
    await expect(page.locator('[data-tag]')).toHaveCount(0);
    await page.goto('/warehouse-staff/index.html#/loading');
    await expect(page.locator('#waiting-count')).toContainText('2 screened');
    await expect(page.locator('#aside-note')).toContainText(TAGS[1]);
    await shot(page, `${name}-loading`);

    // remove both, then clear
    await page.locator('#aside-note a').click();
    await page.locator('[data-remove]').first().click();
    await page.selectOption('#outcome', 'Kept in store');
    await page.fill('#place', 'A-14');
    await shot(page, `${name}-remove`);
    await page.getByRole('button', { name: 'Item removed' }).click();
    await expect(page.locator('#progress')).toHaveText('1 of 2 removed');
    await expect(page.locator('#clear-bag')).toBeDisabled();
    await page.locator('[data-remove]').click();
    await page.selectOption('#outcome', 'Destroyed');
    await page.fill('#note', 'Gas released outside');
    await page.getByRole('button', { name: 'Item removed' }).click();
    await page.locator('#clear-bag').click();
    await page.check('[name="tagAttached"]');
    await page.check('[name="rescreened"]');
    await page.locator('.overlay').getByRole('button', { name: 'Clear bag' }).click();
    await expect(page).toHaveURL(/#\/screening$/);
    await page.goto('/warehouse-staff/index.html#/loading');
    await expect(page.locator('#waiting-count')).toContainText('3 screened');
    await expect(page.locator('#aside-note')).toHaveCount(0);

    const s = await readState(page);
    expect(s.prohibitedItems.map((i) => [i.airline_tag_no, i.quantity, i.outcome])).toEqual([[TAGS[1], 1, 'Kept in store'], [TAGS[1], 2, 'Destroyed']]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });
}

test('a dangerous item: stop, Ops sees it, and only the authorities are offered', async ({ page }) => {
  await open(page);
  await page.locator('[data-tag]').first().locator('.overflow-btn').click();
  await page.getByRole('menuitem', { name: 'Problem found' }).click();
  await page.locator('#add-item').click();
  await page.selectOption('#type', 'Weapon');
  await page.fill('#description', 'Knife, 20 cm');
  await page.fill('#quantity', '1');
  await page.getByRole('button', { name: 'Save item' }).click();
  await expect(page.getByRole('alert')).toContainText('Do not remove a dangerous item yourself');
  await page.locator('[data-remove]').click();
  await expect(page.locator('#outcome option')).toHaveText(['Handed to the authorities']);
  await page.fill('#officer', 'Lt. Saleh');
  await page.fill('#reference', 'P-77');
  await page.getByRole('button', { name: 'Item removed' }).click();
  await expect(page.locator('#clear-bag')).toBeDisabled();
  await expect(page.locator('#app')).toContainText('Waiting for Ops');
  await shot(page, 'danger');

  await page.goto('/operations-manager/index.html#/login');
  await page.fill('#employeeId', 'OPS-001');
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  await expect(page.locator('.sidebar').first()).toBeVisible();
  await page.goto('/operations-manager/index.html#/exceptions');
  await expect(page.locator('#app')).toContainText('Prohibited Item');
});
