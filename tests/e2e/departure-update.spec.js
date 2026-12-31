/** Ops → Flights → Departure update: read a day, fill in the notes, fix what is missing, print and download (docs/printed-documents-plan.md §5). */
import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';

for (const [name, size] of /** @type {[string, {width:number,height:number}][]} */ ([['desktop', { width: 1366, height: 850 }], ['phone', { width: 390, height: 800 }]])) {
  test(`a day's flights, noted, printed and downloaded (${name})`, async ({ page, context }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await context.addInitScript(() => {
      window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG };
      window.print = () => { /** @type {any} */ (window).prints = (/** @type {any} */ (window).prints || 0) + 1; };
    });
    await page.setViewportSize(size);
    await page.goto('/index.html');
    // One day with a flight that has no destination yet, one that is cancelled, and many hotels.
    await page.evaluate(async () => {
      const { getStore } = await import('/shared/store.js');
      const st = getStore(); const s = st.get();
      const live = s.flights.filter((f) => !f.legacy);
      live.forEach((f, i) => { f.flight_date = '2030-06-19'; f.departure_at = new Date(Date.parse('2030-06-19T06:00:00Z') + i * 3600e3).toISOString(); });
      live[0].route = null;
      st.save();
    });
    await page.goto('/operations-manager/index.html#/login');
    await page.fill('#employeeId', 'OPS-001');
    await page.fill('#pin', '1234');
    await page.click('button[type="submit"]');
    await page.click('#departure-update');
    await expect(page.locator('h1')).toHaveText('Departure update');
    await expect(page.locator('#dep-day')).toHaveValue('2030-06-19');
    await expect(page.locator('[data-departure]')).toHaveCount(5);
    await expect(page.locator('[data-departure]', { hasText: 'Cancelled' })).toHaveCount(1);
    await expect(page.locator('#dep-missing')).toContainText('destination');
    await expect(page.locator('#dep-missing')).toContainText('SV 1821');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/departures-${name}.png`, fullPage: true });

    const row = page.locator('[data-departure="FLT-SV-1821"]');
    await row.locator('[data-edit]').click();
    await page.locator('#e-route').pressSequentially('JED → CGK');
    await page.click('#e-go');
    await expect(row).toContainText('Jakarta · CGK');
    await row.locator('[data-notes]').click();
    await page.locator('#n-duty').pressSequentially('Duty Tester');
    await page.locator('#n-remarks').pressSequentially('Check-in stopped');
    await page.click('#n-go');
    await expect(row).toContainText('Duty Tester');

    await page.click('#dep-print');
    await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).prints)).toBe(1);
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('#departure-print table')).toBeVisible();
    await expect(page.locator('#departure-print')).toContainText('Duty Tester');
    await expect(page.locator('#app-shell')).toBeHidden();
    if (process.env.SHOTS && name === 'desktop') await page.pdf({ path: `${process.env.SHOTS}/departures.pdf`, preferCSSPageSize: true });
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(page.locator('#departure-print')).toHaveCount(0);

    const [file] = await Promise.all([page.waitForEvent('download'), page.click('#dep-csv')]);
    expect(file.suggestedFilename()).toBe('departure-update-2030-06-19.csv');
    const csv = (await readFile(await file.path(), 'utf8')).split('\r\n');
    expect(csv).toHaveLength(6);
    expect(csv.join()).toContain('Check-in stopped');
    expect(errors).toEqual([]);
  });
}
