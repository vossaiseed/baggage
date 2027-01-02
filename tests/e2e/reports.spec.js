/** Ops → Reports (docs/reports-page-plan.md Phase 2): now · one period · its flights, on a desktop and a phone. */
import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';

const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/reports-${name}.png`, fullPage: true }) : null);

/** SV 901: bags delivered 1 minute and two days ago, one at the warehouse, one missing. One absent traveler two days ago. */
async function open(page) {
  await page.goto('/index.html');
  await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js'); const { makeFlight, makeBag, makeTrip } = await import('/shared/models.js');
    const st = getStore(); const s = st.get(); const at = (min) => new Date(Date.now() + min * 60e3).toISOString();
    const flight = (id, code, min, status = 'Scheduled') => makeFlight({ id, code, airline_code: 'SV', flight_date: '2030-06-19', cut_off_at: at(min), status });
    s.flights = [flight('F1', 'SV 901', 360), flight('F2', 'SV 902', -4000, 'Cancelled')];
    const a = s.collectionAssignments[0];
    s.collectionAssignments = [{ ...a, flight_id: 'F1', absent_at: at(-2880) }];
    s.exceptions = [{ id: 'EXC-1', type: 'Count Mismatch', severity: 'High', status: 'Open', time: at(-1), flight_id: 'F1' }];
    const bag = (n, status, min) => ({ ...makeBag({ id: `BAG-${n}`, flight_id: 'F1', traveler_id: s.travelers[0].id, status }), status_history: [{ to: status, at: at(min) }] });
    s.bags = [bag(1, 'Loaded on Aircraft', -1), bag(2, 'Loaded on Aircraft', -2880), bag(3, 'Received at Warehouse', -2880), bag(4, 'In Transit to Airport', -2880)];
    s.trips = [Object.assign(makeTrip({ id: 'TRIP-2', type: 'Airport', status: 'Arrived', bag_ids: ['BAG-1', 'BAG-4'], truck_id: 'TRK-001', driver_id: 'DRV-001', dispatched_at: at(-3000) }), { departed_at: at(-2970), arrived_at: at(-2900), offload: { completed_at: at(-2890), missing_bag_ids: ['BAG-4'] } })];
    st.save();
  });
  await page.goto('/operations-manager/index.html#/login');
  await page.fill('#employeeId', 'OPS-001');
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  await expect(page.locator('#app-shell')).toBeVisible();
  await page.goto('/operations-manager/index.html#/reports');
}

for (const [name, size, scheme] of /** @type {[string, {width:number,height:number}, 'light'|'dark'][]} */ ([['desktop', { width: 1366, height: 850 }, 'light'], ['phone', { width: 390, height: 844 }, 'dark']])) {
  test(`the period changes what was done, never "right now" (${name}, ${scheme})`, async ({ page, context }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; window.print = () => { /** @type {any} */ (window).prints = (/** @type {any} */ (window).prints || 0) + 1; }; });
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(size);
    await open(page);

    const now = page.locator('#rp-now');
    const done = page.locator('#rp-done');
    const onAircraft = page.locator('.rp-steps li', { hasText: 'On the aircraft' }).locator('.n');
    await expect(now).toContainText('2bags still to deliver');
    await expect(now).toContainText('1bag missing');
    await expect(now).toContainText('1open problem');
    const before = await now.innerText();

    const pick = (label) => page.getByRole('tab', { name: label, exact: true }).click();
    await pick('Last 7 days');
    await expect(onAircraft).toHaveText('2');
    await expect(done).toContainText('1 traveler absent');
    await expect(done).toContainText('1 h 10 min');
    await expect(page.getByRole('tab', { name: 'Last 7 days' })).toBeFocused();
    await expect(page.locator('#rp-flights tbody tr')).toHaveCount(2);
    await shot(page, name);
    await page.getByRole('button', { name: 'Download a CSV file' }).click();
    await expect(page.getByRole('menuitem')).toHaveCount(5);
    const menu = await page.getByRole('menu').boundingBox();
    expect(menu.x + menu.width).toBeLessThanOrEqual(size.width - 8);
    await expect(page.getByRole('menuitem', { name: /^Scans/ })).toContainText('Period: Last 7 days');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/reports-menu-${name}.png` });
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: /^Bags/ }).click()]);
    expect((await readFile(await file.path(), 'utf8')).split('\r\n')).toHaveLength(5); // the heading and 4 bags

    await page.click('#rp-print');
    await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).prints)).toBe(1);
    await page.emulateMedia({ media: 'print' });
    const paper = page.locator('#report-print');
    await expect(page.locator('#app-shell')).toBeHidden();
    await expect(paper).toContainText('Last 7 days');
    await expect(paper).toContainText('1 traveler absent');
    await expect(paper).toContainText('SV 901');
    const pdf = await page.pdf({ preferCSSPageSize: true, ...(process.env.SHOTS ? { path: `${process.env.SHOTS}/report-${name}.pdf` } : {}) });
    expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)).toHaveLength(1); // one A4 page
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await pick('Today');
    await expect(done).not.toContainText('absent');
    expect(await now.innerText()).toBe(before);

    // Parts 1 and 2 fit in two phone screens, and nothing runs off the side.
    const end = await done.evaluate((d) => d.getBoundingClientRect().bottom + window.scrollY);
    expect(end).toBeLessThanOrEqual(name === 'phone' ? 2 * size.height : 1.3 * size.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await expect(page.locator('#reset')).toHaveCount(0); // only in System Admin

    await page.locator('#rp-flights a', { hasText: 'SV 901' }).click();
    await expect(page).toHaveURL(/#\/reports\/flights\/F1$/);
    await page.goBack();
    await now.locator('a', { hasText: 'open problem' }).click();
    await expect(page).toHaveURL(/#\/exceptions$/);
    expect(errors).toEqual([]);
  });
}
