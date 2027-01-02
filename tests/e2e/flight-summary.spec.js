/** Ops → Flight summary (docs/flight-summary-report-plan.md): from Reports and from a flight card, by mouse and keyboard. */
import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';

const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/flight-summary-${name}.png`, fullPage: true }) : null);

/** SV 901: one bag collected and on its way to the airport, one missing, one with no truck. SV 902 has nothing yet. */
async function open(page) {
  await page.goto('/index.html');
  await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js'); const { makeFlight, makeBag, makeTrip } = await import('/shared/models.js');
    const st = getStore(); const s = st.get(); const at = (h) => new Date(Date.now() + h * 3600e3).toISOString();
    const flight = (id, code, h) => makeFlight({ id, code, airline_code: 'SV', flight_date: '2030-06-19', route: 'JED → CGK', cut_off_at: at(h), status: 'Scheduled' });
    s.flights = [flight('F1', 'SV 901', 6), flight('F2', 'SV 902', 9)];
    s.exceptions = []; s.collectionAssignments = [];
    const t = s.travelers[0]; t.name = 'Zaid <b>Test</b>'; t.flight_id = 'F1';
    const bag = (n, status) => makeBag({ id: `BAG-${n}`, flight_id: 'F1', traveler_id: t.id, status, airline_tag_no: `065900000${n}`, weight_kg: 20 });
    s.bags = [bag(1, 'Received at Airport'), bag(2, 'In Transit to Airport'), bag(3, 'Screened')];
    const trip = (id, type, ids, n, extra) => Object.assign(makeTrip({ id, type, status: 'Arrived', bag_ids: ids, truck_id: `TRK-00${n}`, driver_id: `DRV-00${n}`, area_from: 'AREA-AZIZIYAH', warehouse_id: 'WH-MAKKAH', airport_id: 'JED', dispatched_at: at(-5 + n) }), extra);
    s.trips = [trip('TRIP-1', 'Collection', ['BAG-1', 'BAG-2', 'BAG-3'], 1, { received_at: at(-3) }), trip('TRIP-2', 'Airport', ['BAG-1', 'BAG-2'], 2, { offload: { completed_at: at(-1), missing_bag_ids: ['BAG-2'] } })];
    s.rerouteLogs = [{ trip_id: 'TRIP-1', from_truck_id: 'TRK-003', to_truck_id: 'TRK-001', from_driver_id: 'DRV-001', to_driver_id: 'DRV-001', reason: 'breakdown', at: at(-4) }];
    st.save();
  });
  await page.goto('/operations-manager/index.html#/login');
  await page.fill('#employeeId', 'OPS-001');
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  await expect(page.locator('#app-shell')).toBeVisible();
}
/** Press Print, read the paper as the printer gets it, then close it. */
async function paper(page, file, check) {
  await page.evaluate(() => { /** @type {any} */ (window).prints = 0; });
  await page.click('#fs-print');
  await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).prints)).toBe(1);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#app-shell')).toBeHidden();
  await check(page.locator('#summary-print'));
  if (process.env.SHOTS) await page.pdf({ path: `${process.env.SHOTS}/${file}.pdf`, preferCSSPageSize: true });
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect(page.locator('#summary-print')).toHaveCount(0);
}
async function csv(page) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#fs-csv')]);
  return { name: file.suggestedFilename(), lines: (await readFile(await file.path(), 'utf8')).split('\r\n') };
}
const noSideScroll = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

for (const [name, size, scheme] of /** @type {[string, {width:number,height:number}, 'light'|'dark'][]} */ ([['desktop', { width: 1366, height: 850 }, 'light'], ['phone', { width: 390, height: 800 }, 'dark']])) {
  test(`all flights, then one in full (${name}, ${scheme})`, async ({ page, context }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; window.print = () => { /** @type {any} */ (window).prints = (/** @type {any} */ (window).prints || 0) + 1; }; });
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(size);
    await open(page);

    await page.goto('/operations-manager/index.html#/reports');
    await page.click('#flight-summary');
    const row = page.locator('[data-summary-row="F1"]');
    await expect(page.locator('[data-summary-row]')).toHaveCount(2);
    await expect(row).toContainText('TRK-001');
    await expect(row).toContainText('Received 1 of 2');
    await expect(row).toContainText('1 missing');
    await expect(row).toContainText('1 bag(s) at the warehouse are not on an airport truck yet');
    await expect(page.locator('[data-summary-row="F2"]')).toContainText('No truck yet');
    await noSideScroll(page);
    await shot(page, `list-${name}`);

    await page.locator('#fs-query').pressSequentially('trk 002');
    await expect(page.locator('[data-summary-row]')).toHaveCount(1);
    await expect(page.locator('#fs-query')).toBeFocused();
    await page.locator('#fs-query').fill('');
    await page.selectOption('#fs-day', '2030-06-19');
    await expect(page.locator('#fs-total')).toHaveText('2 flight(s) · 3 bag(s)');
    await paper(page, `summary-list-${name}`, async (p) => { await expect(p.locator('tbody tr')).toHaveCount(2); await expect(p).toContainText('Received 1 of 2'); });
    const all = await csv(page);
    expect(all.name).toBe('flight-summary-2030-06-19.csv');
    expect(all.lines).toHaveLength(3);
    expect(all.lines[1]).toContain('TRK-002');

    await row.locator('a').first().click();
    await expect(page.locator('h1')).toContainText('SV 901');
    await expect(page.locator('#fs-movement [data-line]')).toHaveCount(8);
    await expect(page.locator('[data-line="to_airport"]')).toContainText('1 missing');
    await expect(page.locator('[data-run="TRIP-1"]')).toContainText('TRK-001 replaced TRK-003');
    await expect(page.locator('[data-run="TRIP-2"] .mono')).toHaveText('—');
    await expect(page.locator('#fs-bags')).toBeHidden();
    await page.locator('summary', { hasText: 'who carried each one' }).click();
    await page.locator('#fs-bag-query').pressSequentially('0659000002');
    await expect(page.locator('[data-bag]')).toHaveCount(1);
    await expect(page.locator('[data-bag="BAG-2"]')).toContainText('Reported missing');
    await expect(page.locator('[data-bag="BAG-2"]')).toContainText('Zaid <b>Test</b>');
    await noSideScroll(page);
    await shot(page, `one-${name}`);

    // the search narrows the screen only: the paper and the file hold the whole flight
    await paper(page, `summary-one-${name}`, async (p) => { await expect(p).toContainText('TRK-001 replaced TRK-003'); await expect(p.locator('.s-bags')).toHaveCount(0); });
    await page.check('#fs-print-bags');
    await paper(page, `summary-bags-${name}`, async (p) => { await expect(p.locator('.s-bags tbody tr')).toHaveCount(3); });
    const one = await csv(page);
    expect(one.name).toBe('flight-summary-SV901-2030-06-19.csv');
    expect(one.lines).toHaveLength(4);

    // a change on another device redraws the numbers, and keeps the bag list open (waits for the 15 s refresh: once is enough)
    if (name === 'desktop') {
    await page.locator('#fs-bag-query').blur();
    await page.evaluate(async () => { const { getStore } = await import('/shared/store.js'); const st = getStore(); st.get().bags.find((b) => b.id === 'BAG-2').status = 'Received at Airport'; st.save(); });
    await expect(page.locator('[data-line="airport"]')).toContainText('2', { timeout: 20000 });
    await expect(page.locator('#fs-bags')).toBeVisible();
    }

    // from a flight card
    await page.goto('/operations-manager/index.html#/');
    await page.locator('[data-flight="F1"] .overflow-btn, [data-flight="F1"] [aria-haspopup]').first().click();
    await page.locator('[data-summary="F1"]').click();
    await expect(page.locator('h1')).toContainText('SV 901');
    await page.goto('/operations-manager/index.html#/reports/flights/NOPE');
    await expect(page.locator('#app')).toContainText('not in the list any more');
    expect(errors).toEqual([]);
  });
}
