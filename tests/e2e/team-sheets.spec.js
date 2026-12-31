/** Ops → Departure update → Team schedule: a day's teams and the information sheets, printed (docs/printed-documents-plan.md §13). */
import { test, expect } from '@playwright/test';

const shot = process.env.SHOTS;
for (const [name, size] of /** @type {[string, {width:number,height:number}][]} */ ([['desktop', { width: 1366, height: 850 }], ['phone', { width: 390, height: 800 }]])) {
  test(`the team schedule and information sheets print (${name})`, async ({ page, context }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await context.addInitScript(() => {
      window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG };
      window.print = () => { /** @type {any} */ (window).prints = (/** @type {any} */ (window).prints || 0) + 1; };
    });
    await page.setViewportSize(size);
    await page.goto('/index.html');
    // Two flights leave on the 20th; the night one (02:00) is collected on the 19th, from eight hotels.
    await page.evaluate(async () => {
      const { makeFlight, makeTrip } = await import('/shared/models.js');
      const st = (await import('/shared/store.js')).getStore(); const s = st.get();
      for (const [id, code, cut, dep, n] of /** @type {any[]} */ ([['FLT-N', 'SV 8441', '2030-06-19T19:00:00Z', '2030-06-19T23:00:00Z', 8], ['FLT-D', 'GA 8442', '2030-06-20T15:00:00Z', '2030-06-20T19:00:00Z', 2]])) {
        s.flights.push(makeFlight({ id, code, airline_code: code.slice(0, 2), flight_date: '2030-06-20', cut_off_at: cut, departure_at: dep, airport_id: 'JED', route: 'JED → NDJ' }));
        for (let i = 0; i < n * 3; i++) {
          s.residences.push({ id: `R-${id}-${i}`, building: `Al Noor Residence and Hotel ${i % n + 1}`, district: 'Aziziyah', collection_area_id: 'AREA-AZIZIYAH' });
          s.travelers.push({ id: `T-${id}-${i}`, name: `Passenger ${i}`, passport: `X${id}${i}`, flight_id: id, airline_code: code.slice(0, 2), residence_id: `R-${id}-${i}` });
        }
      }
      s.trips.push(makeTrip({ id: 'TRIP-900', type: 'Collection', status: 'Dispatched', driver_id: 'DRV-001', truck_id: 'TRK-001', stops: [{ residence_id: 'R-FLT-N-0', residence_ids: ['R-FLT-N-0'], status: 'Pending', arrived_at: null, presented: null, loaded_count: 0, note: null }] }));
      Object.assign(s.flights.find((f) => f.id === 'FLT-N'), { duty_manager: 'Duty Tester', remarks: 'Use the back gate' });
      st.save();
    });
    await page.goto('/operations-manager/index.html#/login');
    await page.fill('#employeeId', 'OPS-001');
    await page.fill('#pin', '1234');
    await page.click('button[type="submit"]');
    await page.click('#departure-update');
    await page.click('#team-schedule');
    await expect(page.locator('h1')).toHaveText('Team schedule');
    await page.selectOption('#team-day', '2030-06-20');
    await expect(page.locator('[data-team]')).toHaveCount(2);
    await page.selectOption('#team-day', '2030-06-19');
    await expect(page.locator('[data-team]')).toHaveCount(8);
    await expect(page.locator('[data-team="1"]')).toContainText('SV 8441 · 20 Jun');
    await expect(page.locator('[data-team="1"]')).toContainText('19 Jun 10:00 – 18:00');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    if (shot) await page.screenshot({ path: `${shot}/teams-${name}.png`, fullPage: true });

    const printed = async (button, paper, file, check) => {
      const before = await page.evaluate(() => /** @type {any} */ (window).prints || 0);
      await button.click();
      await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).prints)).toBe(before + 1);
      await page.emulateMedia({ media: 'print' });
      await check(page.locator(paper));
      await expect(page.locator('#app-shell')).toBeHidden();
      if (shot && name === 'desktop') await page.pdf({ path: `${shot}/${file}.pdf`, preferCSSPageSize: true });
      await page.emulateMedia({ media: 'screen' });
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      await expect(page.locator(paper)).toHaveCount(0);
    };
    await printed(page.locator('#team-print-go'), '#team-print', 'teams', (p) => expect(p.locator('.t-team')).toHaveCount(8));
    const sheet = async (p) => { await expect(p.locator('.f-sheet')).toHaveCount(1); await expect(p).toContainText('Hamza Qureshi'); await expect(p).toContainText('Use the back gate'); };
    await printed(page.locator('#sheets-print'), '#sheet-print', 'sheet', sheet);

    // One flight's sheet, from its ⋯ on the Flights page.
    await page.goto('/operations-manager/index.html#/');
    const card = page.locator('[data-flight="FLT-N"]');
    await card.locator('.overflow-toggle, [aria-haspopup]').first().click();
    await printed(page.locator('[data-sheet="FLT-N"]'), '#sheet-print', 'sheet-one', sheet);
    expect(errors).toEqual([]);
  });
}
