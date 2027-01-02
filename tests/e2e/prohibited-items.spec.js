/** Prohibited items at screening, with real clicks (docs/prohibited-items-plan.md §2): set aside → record → remove → clear → loading. */
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; });
});

const TAGS = ['0659000011', '0659000022', '0659000033'];
const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/prohibited-${name}.png`, fullPage: true }) : null);
/** A real (1 × 1) PNG, as a phone camera would hand over a photo. */
const PNG = { name: 'item.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') };
const readState = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7')));

/** The handheld: types the tag into the scan box and presses Enter. */
async function scanBag(page, tag) {
  await expect(page.locator('[data-rs-input]')).toBeFocused();
  await page.keyboard.type(tag);
  await page.keyboard.press('Enter');
}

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
    await page.locator('[data-tag]:visible [data-problem]').click();
    await expect(page.locator('h1')).toContainText(TAGS[1]);

    // two items; the form refuses an empty quantity and keeps what was typed
    let scanned = false; // the first item asks for the bag's tag, the next ones do not
    const add = async (type, description, quantity, photo = false) => {
      await page.locator('#add-item').click();
      if (!scanned) { await scanBag(page, TAGS[0]); await expect(page.locator('[data-rs-result]')).toContainText('not the bag that is open'); await scanBag(page, TAGS[1]); scanned = true; }
      await page.selectOption('#type', type);
      await page.fill('#description', description);
      if (photo) {
        await page.locator('#photoFile').setInputFiles(PNG);
        await expect(page.locator('#photo-state')).toContainText('Photo ready');
      }
      await page.getByRole('button', { name: 'Save item' }).click();
      await expect(page.locator('#toast-root')).toContainText('Type how many were found.');
      await expect(page.locator('#description')).toHaveValue(description);
      await page.fill('#quantity', quantity);
      await page.getByRole('button', { name: 'Save item' }).click();
      await expect(page.locator('.overlay')).toHaveCount(0);
    };
    await add('Power bank or loose battery', 'Black, 20,000 mAh', '1', true);
    await expect(page.locator('[data-item] [data-photo]')).toHaveCount(1); // the photo is on the record
    await page.locator('[data-photo]').click();
    await expect(page.locator('[data-photo]')).toHaveAttribute('aria-expanded', 'true');
    await page.locator('[data-photo]').click();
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
    await inside(page.locator('[data-tag] [data-problem]').first());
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
    await page.getByRole('button', { name: 'Item removed' }).click();
    await expect(page.locator('#toast-root')).toContainText('Record the name of the witness');
    await page.fill('#witness', 'Faisal'); // the person recording it cannot be the witness
    await page.getByRole('button', { name: 'Item removed' }).click();
    await expect(page.locator('#toast-root')).toContainText('must be someone else');
    await page.fill('#witness', 'Omar Saleh');
    await shot(page, `${name}-remove`);
    await page.getByRole('button', { name: 'Item removed' }).click();
    await expect(page.locator('[data-item]').first()).toContainText('witness Omar Saleh');
    await expect(page.locator('#progress')).toHaveText('1 of 2 removed');
    await expect(page.locator('#clear-bag')).toBeDisabled();
    await page.locator('[data-remove]').click();
    await page.selectOption('#outcome', 'Destroyed');
    await page.fill('#note', 'Gas released outside');
    await page.fill('#witness', 'Omar Saleh');
    await page.getByRole('button', { name: 'Item removed' }).click();
    // a photo can still be added after the item is out: the camera (or file picker) opens from the record
    const picker = page.waitForEvent('filechooser');
    await page.locator('[data-add-photo]').nth(1).click();
    await (await picker).setFiles(PNG);
    await expect(page.locator('[data-item]').nth(1).locator('[data-photo]')).toHaveCount(1);
    await page.locator('#clear-bag').click();
    await page.check('[name="tagAttached"]');
    await page.check('[name="rescreened"]');
    await page.locator('.overlay').getByRole('button', { name: 'Clear bag' }).click();
    await expect(page).toHaveURL(/#\/screening$/);
    await page.goto('/warehouse-staff/index.html#/loading');
    await expect(page.locator('#waiting-count')).toContainText('3 screened');
    await expect(page.locator('#aside-note')).toHaveCount(0);

    const s = await readState(page);
    expect(s.prohibitedItems.map((i) => [i.airline_tag_no, i.quantity, i.outcome, i.witness, i.photos.length])).toEqual([[TAGS[1], 1, 'Kept in store', 'Omar Saleh', 1], [TAGS[1], 2, 'Destroyed', 'Omar Saleh', 1]]);
    expect(s.prohibitedItems[0].photos[0].data).toMatch(/^data:image\/jpeg;base64,/); // shrunk to a JPEG before it was saved
    await page.goto('/warehouse-staff/index.html#/items');
    await expect(page.locator('[data-record] [data-photo]')).toHaveCount(2);
    await expect(page.locator('#records')).toContainText('witness Omar Saleh');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });
}

for (const [name, size] of /** @type {[string, {width:number,height:number}][]} */ ([['desktop', { width: 1366, height: 850 }], ['phone', { width: 390, height: 800 }]])) {
  test(`Record prohibited item from the Monitor: scan the bag, then item and photo; Ops sees both (${name})`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.setViewportSize(size);
    await open(page);
    await page.goto('/warehouse-staff/index.html#/');
    await page.locator('#record-item').click();
    await expect(page.locator('#type')).toHaveCount(0); // the bag first, then the item
    await scanBag(page, '0659999999');
    await expect(page.locator('[data-rs-result]')).toContainText('No bag has tag 0659999999');
    await shot(page, `${name}-scan`);
    if (name === 'desktop') await scanBag(page, TAGS[2]); // the scan box has the focus again after a refused scan
    else { // the tag cannot be read: find it by its last digits
      await page.locator('#by-hand summary').click();
      await page.locator('#find-bag').click();
      await page.locator('#find-bag').pressSequentially('00');
      await expect(page.locator('[data-pick]')).toHaveCount(3);
      await page.locator('#find-bag').pressSequentially('33');
      await expect(page.locator('[data-pick]')).toHaveCount(1);
      await shot(page, `${name}-by-hand`);
      await page.locator('[data-use]').click();
    }
    await expect(page.locator('#scanned-bag')).toContainText(TAGS[2]);
    await expect(page.locator('#scanned-bag')).toContainText(name === 'desktop' ? 'scanned with the handheld' : 'number typed, not scanned');
    await page.selectOption('#type', 'Power bank or loose battery');
    await page.fill('#quantity', '1');
    await page.locator('#photoFile').setInputFiles(PNG);
    await expect(page.locator('#photo-state')).toContainText('Photo ready');
    await shot(page, `${name}-record`);
    await page.getByRole('button', { name: 'Save item' }).click();
    await expect(page).toHaveURL(/#\/screening\/BAG-900002$/);
    await expect(page.locator('h1')).toContainText(TAGS[2]);
    await expect(page.locator('[data-item]')).toHaveCount(1);
    await expect(page.locator('[data-item] [data-photo]')).toHaveCount(1);
    const s = await readState(page);
    expect(s.prohibitedItems.map((i) => [i.airline_tag_no, i.type, i.photos.length])).toEqual([[TAGS[2], 'Power bank or loose battery', 1]]);
    expect(s.prohibitedItems[0].bag_scan).toMatchObject({ by: 'WM-001', method: name === 'desktop' ? 'HANDHELD' : 'MANUAL' });

    // the same button on Screening; the row's own "Problem found" is on the screen, not behind a menu
    await page.goto('/warehouse-staff/index.html#/screening');
    await expect(page.locator('#record-item')).toBeVisible();
    await expect(page.locator('#set-aside')).toContainText(TAGS[2]);
    await expect(page.locator('[data-tag] [data-problem]')).toHaveCount(2);
    const b = await page.locator('[data-tag] [data-problem]').first().boundingBox();
    expect(b.x + b.width).toBeLessThanOrEqual(size.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    await signIn(page, 'operations-manager', 'OPS-001');
    await page.goto('/operations-manager/index.html#/items');
    await expect(page.locator('[data-scan]')).toHaveCount(2);
    await expect(page.locator('[data-scan]').first()).toContainText(TAGS[2]);
    await expect(page.locator('[data-scan]').first()).toContainText('Recorded: Power bank or loose battery × 1');
    await expect(page.locator('[data-scan]').last()).toContainText('Not accepted: No bag has tag 0659999999');
    await expect(page.locator('[data-record]')).toContainText('not cleared yet');
    await page.locator('#q').pressSequentially('0033');
    await expect(page.locator('[data-scan]')).toHaveCount(1);
    await shot(page, `${name}-ops-scans`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });
}

test('a dangerous item: the warehouse hands it to the authorities and clears the bag without Ops; Ops only sees it', async ({ page }) => {
  await open(page);
  await page.locator('[data-tag]').first().locator('[data-problem]').click();
  await page.locator('#add-item').click();
  await scanBag(page, TAGS[0]);
  await page.selectOption('#type', 'Weapon');
  await page.fill('#description', 'Knife, 20 cm');
  await page.fill('#quantity', '1');
  await page.getByRole('button', { name: 'Save item' }).click();
  await expect(page.getByRole('alert')).toContainText('nothing waits for Ops');
  await page.locator('[data-remove]').click();
  await expect(page.locator('#outcome option')).toHaveText(['Handed to the authorities']);
  await page.fill('#officer', 'Lt. Saleh');
  await page.fill('#reference', 'P-77');
  await page.fill('#witness', 'Omar Saleh');
  await page.getByRole('button', { name: 'Item removed' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('#clear-bag')).toBeEnabled();
  await shot(page, 'danger');
  await page.locator('#clear-bag').click();
  await page.check('[name="tagAttached"]');
  await page.check('[name="rescreened"]');
  await page.locator('.overlay').getByRole('button', { name: 'Clear bag' }).click();
  await expect(page).toHaveURL(/#\/screening$/);
  const s = await readState(page);
  expect(s.bags.find((b) => b.airline_tag_no === TAGS[0]).status).toBe('Screened');
  expect(s.exceptions.filter((e) => e.type === 'Prohibited Item')).toEqual([]);

  await signIn(page, 'operations-manager', 'OPS-001');
  await page.locator('.nav-item[href="#/items"]').first().click();
  await expect(page.locator('h1')).toHaveText('Prohibited items');
  await expect(page.locator('[data-record]')).toHaveCount(1);
  await expect(page.locator('[data-record]')).toContainText('Weapon × 1');
  await expect(page.locator('[data-record]')).toContainText('Dangerous');
  await expect(page.locator('[data-record]')).toContainText('Lt. Saleh');
  await expect(page.locator('#app button:not(#csv)')).toHaveCount(0); // read only: nothing to approve or resolve
  await shot(page, 'ops-items');
});

/** Signs in to a staff console. */
async function signIn(page, app, id) {
  await page.goto(`/${app}/index.html#/login`);
  await page.fill('#employeeId', id);
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  await expect(page.locator('#app-shell')).toBeVisible();
}

for (const [name, size] of /** @type {[string, {width:number,height:number}][]} */ ([['desktop', { width: 1366, height: 850 }], ['phone', { width: 390, height: 800 }]])) {
  test(`records: search by tag, give back, CSV, and what Ops, Backend and the traveler see (${name})`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.setViewportSize(size);
    await open(page);
    await page.evaluate(async () => {
      const { getStore } = await import('/shared/store.js'); const sc = await import('/shared/services/securityCheckService.js');
      const st = getStore(); const s = st.get(); let now = Date.now() - 3 * 24 * 3600e3 - 60e3;
      const c = () => ({ user: s.users.find((u) => u.id === 'WM-001'), now: (now += 1000) });
      const put = (id, type, removal) => { const i = sc.addItem(s, id, { type, description: 'Black, big', quantity: 1 }, c()); sc.removeItem(s, i.id, removal, c()); };
      for (const id of ['BAG-900000', 'BAG-900001']) sc.setAside(s, id, c());
      put('BAG-900000', 'Power bank or loose battery', { witness: 'Omar Saleh', outcome: 'Kept in store', place: 'A-14' });
      put('BAG-900001', 'Lighter or matches', { witness: 'Omar Saleh', outcome: 'Destroyed', note: 'Gas released' });
      for (const id of ['BAG-900000', 'BAG-900001']) sc.clearBag(s, id, { tagAttached: true, rescreened: true }, c());
      st.save();
    });
    await page.goto('/warehouse-staff/index.html#/items');
    await page.reload();
    await expect(page.locator('[data-record]')).toHaveCount(2);
    await page.locator('#q').pressSequentially('0011');
    await expect(page.locator('[data-record]')).toHaveCount(1);
    await expect(page.locator('[data-record]')).toContainText('In store 3 days');
    await expect(page.locator('#q')).toBeFocused();
    const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#csv').click()]);
    expect(file.suggestedFilename()).toMatch(/^check-in-prohibited-items-.*\.csv$/);
    const csv = (await (await import('node:fs/promises')).readFile(await file.path(), 'utf8')).split('\r\n');
    expect(csv).toHaveLength(2); // the header and the one record shown
    expect(csv[1]).toContain(TAGS[0]);
    await page.fill('#q', '');
    await expect(page.locator('[data-record]')).toHaveCount(2);
    await shot(page, `${name}-records`);
    const box = await page.locator('[data-give]').boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(size.width);

    await page.locator('[data-give]').click();
    await page.fill('#givenTo', 'Ahmed Rahmah');
    await page.getByRole('button', { name: 'Give back', exact: true }).last().click();
    await expect(page.locator('#toast-root')).toContainText('Check the ID');
    await page.check('[name="idChecked"]');
    await page.locator('.overlay').getByRole('button', { name: 'Give back', exact: true }).click();
    await expect(page.locator('#records')).toContainText('Given back to Ahmed Rahmah');
    await expect(page.locator('[data-give]')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    if (name === 'desktop') {
      await signIn(page, 'operations-manager', 'OPS-001');
      await page.goto('/operations-manager/index.html#/reports');
      await page.getByRole('button', { name: 'Download a CSV file' }).click();
      const [ops] = await Promise.all([page.waitForEvent('download'), page.locator('[data-csv="prohibited-items"]').click()]);
      expect(ops.suggestedFilename()).toContain('prohibited-items');
      await page.getByRole('tab', { name: 'Last 7 days' }).click(); // they were set aside three days ago
      await expect(page.locator('#rp-done')).toContainText(/2 bags set aside at screening/);

      await signIn(page, 'backend-team', 'BE-001');
      await page.goto('/backend-team/index.html#/data');
      const id = (await readState(page)).travelers.find((x) => x.nusuk_id === '2000000001').id;
      await page.locator(`[data-detail="${id}"]`).first().evaluate((b) => /** @type {HTMLElement} */ (b).click());
      await expect(page.locator('#prohibited-items li')).toHaveCount(2);
      await shot(page, 'backend');
    }

    const trav = (await readState(page)).travelers.find((x) => x.nusuk_id === '2000000001');
    await page.goto('/pilgrim/index.html#/login');
    await page.fill('#idOrRef', '2000000001');
    await page.fill('#passport', trav.passport);
    await page.click('#login-submit');
    await page.fill('#otp', '123456');
    await page.click('button[type="submit"]');
    await expect(page.locator('#otp')).toHaveCount(0);
    await page.goto('/pilgrim/index.html#/track');
    await expect(page.locator('[data-taken]')).toHaveText([/Power bank.*Given back to Ahmed Rahmah/, /Lighter.*Destroyed/]);
    await shot(page, `${name}-traveler`);
    expect(errors).toEqual([]);
  });
}
