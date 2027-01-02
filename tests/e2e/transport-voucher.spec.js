/** The Transport voucher with real clicks, warehouse → Transport (docs/transport-voucher-plan.md §2, Phase 1), then at the airport (§5, Phase 2) and in the records (§6, Phase 3). */
import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';

const TAGS = ['0659000011', '0659000022', '0659000033'];
const SIZES = /** @type {[string, {width:number,height:number}][]} */ ([['desktop', { width: 1366, height: 850 }], ['phone', { width: 390, height: 800 }]]);
const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/voucher-${name}.png`, fullPage: true }) : null);
const noSideways = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

/**
 * The voucher really shows on paper: in print media it is visible and nothing else of the page is. An app's own print
 * rule (Transport's truck QR labels) once hid it, and only the browser's footer printed.
 * @param {import('@playwright/test').Page} page @param {string} [pdf] also save it, when SHOTS is set
 */
async function onPaper(page, pdf) {
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#voucher-print h1').first()).toHaveText('Transport Voucher');
  await expect(page.locator('#voucher-print table').first()).toBeVisible();
  await expect(page.locator('#voucher-print [data-qr] canvas, #voucher-print [data-qr] img').first()).toBeAttached();
  expect(await page.locator('#voucher-print .v-logo').first().evaluate((i) => /** @type {HTMLImageElement} */ (i).naturalWidth)).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.fonts.check('700 12px Paper', 'س'))).toBe(true);
  await expect(page.locator('#app-shell')).toBeHidden();
  if (pdf && process.env.SHOTS) await page.pdf({ path: `${process.env.SHOTS}/${pdf}.pdf`, preferCSSPageSize: true });
  await page.emulateMedia({ media: 'screen' });
}

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG };
    window.print = () => { /** @type {any} */ (window).prints = (/** @type {any} */ (window).prints || 0) + 1; };
  });
});

async function signIn(page, app, id) {
  await page.goto(`/${app}/index.html#/login`);
  await page.fill('#employeeId', id);
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  await expect(page.locator('#app-shell')).toBeVisible();
}

/** An airport truck at the warehouse with three bags on it, scanned and counted. @returns {Promise<string>} the trip id */
async function prepare(page) {
  await page.goto('/index.html');
  return page.evaluate(async (tags) => {
    const [{ getStore }, { makeBag }, wh, tr] = await Promise.all([import('/shared/store.js'), import('/shared/models.js'), import('/shared/services/warehouseService.js'), import('/shared/services/transportService.js')]);
    const st = getStore(); const s = st.get(); const t = s.travelers.find((x) => x.nusuk_id === '2000000001');
    const c = (id) => ({ user: s.users.find((u) => u.id === id), now: Date.now() });
    s.bags = s.bags.filter((b) => !['Received at Warehouse', 'Screened'].includes(b.status) && b.traveler_id !== t.id);
    const other = s.flights.find((f) => f.id !== t.flight_id && f.status !== 'Cancelled');
    tags.forEach((tag, i) => s.bags.push(makeBag({ id: `BAG-90000${i}`, traveler_id: t.id, flight_id: i === 2 ? other.id : t.flight_id, warehouse_id: 'WH-MAKKAH', status: 'Screened', airline_tag_no: tag, weight_kg: 20 })));
    const bagIds = tags.map((_, i) => `BAG-90000${i}`);
    const run = tr.dispatchAirportTrip(s, { warehouseId: 'WH-MAKKAH', driverId: 'DRV-002', truckId: 'TRK-002' }, c('TM-001'));
    wh.scanAirportTruck(s, run.id, { value: 'TRK-002', method: 'HANDHELD', symbology: 'QR' }, c('WM-001'));
    wh.loadBagsOntoTruck(s, run.id, { bagIds, counted: 3 }, c('WM-001'));
    st.save();
    return run.id;
  }, TAGS);
}

for (const [name, size] of SIZES) {
  test(`issue, print, correct, issue again and depart (${name})`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.setViewportSize(size);
    const id = await prepare(page);
    const no = id.replace('TRIP-', 'TRV-');
    const dialog = page.locator('.overlay');

    await signIn(page, 'transport', 'TM-001');
    await page.goto(`/transport/index.html#/trips/${id}`);
    await expect(page.locator('#app-shell')).toContainText('issued the transport voucher');
    await expect(page.locator('#depart-airport')).toHaveCount(0);

    await signIn(page, 'warehouse-staff', 'WM-001');
    await page.goto('/warehouse-staff/index.html#/loading');
    const card = page.locator('.card', { hasText: 'TRK-002' }).first();
    await expect(card).toBeVisible();
    if (!(await page.locator('#issue-voucher').count())) await page.locator(`[href="#/loading/${id}"], [data-trip="${id}"]`).first().click();
    await shot(page, `${name}-1-loading`);
    await page.getByRole('button', { name: 'Issue transport voucher (3)' }).click();
    await expect(dialog.locator('#sealNo')).toHaveValue('');
    await dialog.getByRole('button', { name: 'Issue voucher' }).click();
    await expect(page.locator('#toast-root')).toContainText('Type the seal number');
    await dialog.locator('#sealNo').pressSequentially('SEAL-4471');
    await shot(page, `${name}-2-dialog`);
    await dialog.getByRole('button', { name: 'Issue voucher' }).click();
    await expect(page.locator('#toast-root')).toContainText("Check the driver's ID");
    await dialog.locator('[name="idChecked"]').check();
    await dialog.getByRole('button', { name: 'Issue voucher' }).click();
    await expect(page.locator('#voucher')).toContainText(no);
    await noSideways(page);
    await shot(page, `${name}-3-issued`);

    await page.locator('#print-voucher').click();
    await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).prints)).toBe(1);
    const paper = await page.evaluate(() => document.getElementById('voucher-print')?.textContent);
    for (const x of [no, 'SEAL-4471', ...TAGS]) expect(paper).toContain(x);
    await onPaper(page, name === 'desktop' ? 'voucher-warehouse' : undefined);

    // a mistake: open the load, take a bag off, new seal, new number
    await expect(page.locator('#voucher .overflow-btn svg')).toBeVisible();
    await page.locator('#voucher .overflow-btn').click();
    await page.getByRole('menuitem', { name: 'Cancel voucher' }).click();
    await dialog.locator('#reason').fill('Wrong bag loaded');
    await dialog.getByRole('button', { name: 'Cancel this voucher' }).click();
    await expect(page.locator('[data-cancelled]')).toContainText('Wrong bag loaded');
    await page.getByRole('button', { name: `More for ${TAGS[2]}` }).click();
    await page.getByRole('menuitem', { name: 'Take off the truck' }).click();
    await shot(page, `${name}-4-reopened`);
    await page.getByRole('button', { name: 'Issue transport voucher (2)' }).click();
    await page.getByRole('button', { name: 'Leave them behind' }).click();
    await expect(dialog).toContainText('New seal number');
    await dialog.locator('#sealNo').pressSequentially('SEAL-4472');
    await dialog.locator('[name="idChecked"]').check();
    await dialog.getByRole('button', { name: 'Issue voucher' }).click();
    await expect(page.locator('#voucher')).toContainText(`${no}-2`);

    await page.goto(`/transport/index.html#/trips/${id}`);
    await expect(page.locator('#voucher')).toContainText('SEAL-4472');
    await expect(page.locator('#print-voucher')).toBeVisible();
    await noSideways(page);
    await shot(page, `${name}-5-transport`);
    await page.locator('#depart-airport').click();
    await expect(page.locator('#app')).toContainText('The Airport Coordinator scans TRK-');
    await expect(page.locator('#arrive-airport')).toHaveCount(0);
    await shot(page, `${name}-6-road`);
    expect(errors).toEqual([]);
  });

  test(`changed on the road, checked at the airport, one bag missing (${name})`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.setViewportSize(size);
    const id = await prepare(page);
    const no = id.replace('TRIP-', 'TRV-');
    await page.evaluate(async (tripId) => {
      const [{ getStore }, tv, tr] = await Promise.all([import('/shared/store.js'), import('/shared/services/transportVoucherService.js'), import('/shared/services/transportService.js')]);
      const s = getStore().get(); const c = (u) => ({ user: s.users.find((x) => x.id === u), now: Date.now() });
      tv.issueVoucher(s, tripId, { sealNo: 'SEAL-4471', idChecked: true }, c('WM-001'));
      tr.departForAirport(s, tripId, c('TM-001'));
      getStore().save();
    }, id);

    await signIn(page, 'transport', 'TM-001');
    await page.goto('/transport/index.html#/');
    await page.locator(`[data-reroute="${id}"]`).click();
    await expect(page.locator('#rr-seal')).toBeHidden();
    await page.selectOption('#rr-truck', 'TRK-003');
    await page.locator('#rr-seal').pressSequentially('SEAL-9000');
    await page.fill('#rr-why', 'Truck breakdown');
    await shot(page, `${name}-7-reroute`);
    await page.click('#rr-go');
    await page.goto(`/transport/index.html#/trips/${id}`);
    await expect(page.locator('[data-road-change]')).toContainText('truck TRK-003: Truck breakdown. New seal SEAL-9000');
    await noSideways(page);
    await shot(page, `${name}-8-road`);

    // the Coordinator's scan of the truck marks it arrived
    await signIn(page, 'airport-coordinator', 'APC-001');
    await page.goto('/airport-coordinator/index.html#/dep/incoming');
    await page.getByRole('button', { name: 'Truck arrived: scan TRK-003' }).click();
    const scan = page.getByRole('dialog');
    await scan.locator('[data-rs-manual]').click();
    await scan.locator('#truck-scan input').fill('TRK-002'); // the truck it replaced
    await page.keyboard.press('Enter');
    await expect(scan).toContainText("That is not TRK-003's QR code");
    await shot(page, `${name}-8b-arrival-scan`);
    await scan.locator('#truck-scan input').fill('TRK-003');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#\/dep\/seal$/);
    await expect(page.locator('.overlay')).toHaveCount(0);
    await page.goto(`/transport/index.html#/trips/${id}`); // still signed in from before
    await expect(page.locator('.page-subtitle .chip')).toHaveText('Arrived');
    await expect(page.locator('#voucher-state')).toContainText('At the airport');

    for (const where of ['incoming', 'seal']) { // the seal is not given away before it is typed
      await page.goto(`/airport-coordinator/index.html#/dep/${where}`);
      const line = page.locator(`[data-tv="${no}"]`);
      await expect(line).toContainText('A new seal was fitted.');
      await expect(page.locator('#app-shell')).toContainText(/SV 1821 · \d+ \w{3} \(2\)/);
      await expect(page.locator('#app-shell')).not.toContainText('SEAL-9000');
      await expect(page.locator('#app-shell')).not.toContainText('SEAL-4471');
      await expect(page.locator('[data-print-tv]')).toHaveCount(0);
      await noSideways(page);
      await shot(page, `${name}-9-${where}`);
    }
    await page.locator('[name="sealNo"]').pressSequentially('SEAL-9000');
    await page.getByRole('button', { name: 'Record the seal check' }).click();
    await expect(page.locator('#transport-voucher')).toContainText('New seal SEAL-9000');
    await page.locator('[data-print-tv]').click();
    await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).prints)).toBe(1);
    expect(await page.evaluate(() => document.getElementById('voucher-print')?.textContent)).toContain('Changed on the road to truck TRK-003');
    await onPaper(page, name === 'desktop' ? 'voucher-airport' : undefined);
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await shot(page, `${name}-10-offload`);

    await page.locator('#counted').pressSequentially('2');
    await page.click('#complete');
    await page.locator('[data-tick]').nth(0).check();
    await page.locator('[data-tick]').nth(1).check();
    await page.click('#receive-ticked');
    await page.getByRole('button', { name: 'Report missing and receive' }).click();
    await expect(page.locator('#transport-voucher')).toContainText('Received 2 of 3');
    await shot(page, `${name}-11-received`);
    await page.goto('/airport-coordinator/index.html#/dep/offload');
    await expect(page.locator('#received')).toContainText('Received 2 of 3');
    await noSideways(page);
    await shot(page, `${name}-12-list`);
    expect(errors).toEqual([]);
  });

  test(`every voucher is found by a tag, printed again and downloaded, in all four apps (${name})`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.setViewportSize(size);
    const id = await prepare(page);
    const no = id.replace('TRIP-', 'TRV-');
    await page.evaluate(async (tripId) => {
      const [{ getStore }, tv, tr] = await Promise.all([import('/shared/store.js'), import('/shared/services/transportVoucherService.js'), import('/shared/services/transportService.js')]);
      const s = getStore().get(); const c = (u) => ({ user: s.users.find((x) => x.id === u), now: Date.now() });
      tv.issueVoucher(s, tripId, { sealNo: 'SEAL-4471', idChecked: true }, c('WM-001'));
      tv.cancelVoucher(s, tripId, 'Wrong seal typed', c('WM-001'));
      tv.issueVoucher(s, tripId, { sealNo: 'SEAL-4472', idChecked: true }, c('WM-001'));
      tr.departForAirport(s, tripId, c('TM-001'));
      getStore().save();
    }, id);

    const apps = [['warehouse-staff', 'WM-001', '#/loading'], ['transport', 'TM-001', '#/airport-trips'], ['operations-manager', 'OPS-001', '#/reports'], ['airport-coordinator', 'APC-001', '#/dep/incoming']];
    for (const [app, who, hash] of apps) {
      const airport = who === 'APC-001';
      await signIn(page, app, who);
      await page.goto(`/${app}/index.html${hash}`);
      if (app === 'operations-manager') await shot(page, `${name}-13-report`);
      await page.click('#all-vouchers');
      await expect(page.locator('[data-voucher]')).toHaveCount(2);
      await noSideways(page);
      await shot(page, `${name}-14-${app}`);
      await page.locator('#q').pressSequentially(TAGS[1]);
      await expect(page.locator('#q')).toBeFocused();
      const row = page.locator(`[data-voucher="${no}-2"]`);
      await expect(row.locator('[data-match]')).toContainText('In Transit to Airport');
      await page.selectOption('#state', 'cancelled');
      await expect(page.locator('[data-voucher]')).toHaveCount(1);
      await expect(page.locator('[data-voucher]')).toContainText('Wrong seal typed');
      await page.selectOption('#state', '');
      await expect(page.locator('#records')).toContainText(airport ? 'seal shown after the seal check' : 'SEAL-4472');
      await expect(page.locator('[data-print]')).toHaveCount(airport ? 0 : 2);
      const [file] = await Promise.all([page.waitForEvent('download'), page.click('#csv')]);
      const csv = await readFile(await file.path(), 'utf8');
      expect(csv.split('\r\n')).toHaveLength(3);
      expect(csv.includes('SEAL-')).toBe(!airport);
      if (!airport) {
        await row.locator('[data-print]').click();
        await expect.poll(() => page.evaluate(() => document.getElementById('voucher-print')?.textContent || '')).toContain(`${no}-2`);
        await onPaper(page, name === 'desktop' ? `voucher-records-${app}` : undefined);
        await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      }
      await page.fill('#q', 'nothing');
      await expect(page.locator('#records')).toContainText('No voucher matches');
      await expect(page.locator('#csv')).toBeDisabled();
    }
    expect(errors).toEqual([]);
  });
}
