/** The flight manifest from Backend → Manifest and from a flight in Ops: totals on screen, print and CSV (docs/printed-documents-plan.md §6). */
import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';

const PAX = 270;
const shot = process.env.SHOTS;

for (const [name, size] of /** @type {[string, {width:number,height:number}][]} */ ([['desktop', { width: 1366, height: 850 }], ['phone', { width: 390, height: 800 }]])) {
  test(`a full flight's manifest, printed and downloaded by Backend and Ops (${name})`, async ({ page, context }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await context.addInitScript(() => {
      window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG };
      window.print = () => { /** @type {any} */ (window).prints = (/** @type {any} */ (window).prints || 0) + 1; };
    });
    await page.setViewportSize(size);
    await page.goto('/index.html');
    // Every 10th passenger absent, every 7th with three bags, every 11th with none; one bag refused at screening.
    await page.evaluate(async (pax) => {
      const { getStore } = await import('/shared/store.js');
      const { makeBag, makeFlight } = await import('/shared/models.js');
      const st = getStore(); const s = st.get();
      const cut = Date.now() + 24 * 3600e3;
      s.flights.push(makeFlight({ id: 'FLT-BIG', code: 'SV 8441', airline_code: 'SV', flight_date: new Date(cut + 9 * 3600e3).toISOString().slice(0, 10), cut_off_at: new Date(cut).toISOString(), departure_at: new Date(cut + 6 * 3600e3).toISOString(), airport_id: 'JED', route: 'JED → NDJ', status: 'Scheduled' }));
      for (let i = 1; i <= pax; i++) {
        const id = `BIG-${String(i).padStart(3, '0')}`;
        const absent = i % 10 === 0;
        s.travelers.push({ id, name: `Passenger With A Long Name ${String(i).padStart(3, '0')}`, passport: `TST${String(i).padStart(7, '0')}`, booking_ref: id, flight_id: 'FLT-BIG', airline_code: 'SV', gender: i % 2 ? 'M' : 'F', seat: `${1 + Math.floor(i / 6)}${'ABCDEF'[i % 6]}`, seat_flight_id: 'FLT-BIG', data_verified: true });
        s.collectionAssignments.push({ id: `ASG-${id}`, traveler_id: id, flight_id: 'FLT-BIG', status: absent ? 'Traveler Absent' : 'Handed to Transport', collected_at: absent ? null : new Date().toISOString() });
        const n = absent || i % 11 === 0 ? 0 : i % 7 === 0 ? 3 : 2;
        for (let b = 1; b <= n; b++) s.bags.push(makeBag({ id: `${id}-${b}`, traveler_id: id, flight_id: 'FLT-BIG', status: i === 1 && b === 1 ? 'Refused at Screening' : 'Screened', airline_tag_no: `065${String(i).padStart(5, '0')}${b}0`, weight_kg: 21.5 }));
      }
      st.save();
    }, PAX);
    const signIn = async (app, id) => {
      await page.goto(`/${app}/index.html#/login`);
      await page.fill('#employeeId', id);
      await page.fill('#pin', '1234');
      await page.click('button[type="submit"]');
      await expect(page.locator('#app-shell')).toBeVisible();
    };
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    await signIn('backend-team', 'BE-001');
    await page.goto('/backend-team/index.html#/manifest');
    const card = page.locator('.flight-card', { hasText: 'SV 8441' });
    await expect(card).toContainText('243 of 270 passengers checked in · 27 no show');
    await expect(card).toContainText('27 absent passenger(s) can still be visited');
    await expect(card).toContainText('Airline manifest check');
    await fits();
    if (shot) await page.screenshot({ path: `${shot}/manifest-backend-${name}.png`, fullPage: true });
    await card.locator('[data-print]').click();
    await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).prints)).toBe(1);
    await page.emulateMedia({ media: 'print' });
    const paper = page.locator('#manifest-print');
    await expect(paper.locator('h1')).toContainText('SV 8441');
    await expect(paper.locator('.m-draft')).toBeVisible();
    await expect(paper.locator('.m-list tbody tr')).toHaveCount(PAX);
    await expect(paper.locator('.no-show')).toHaveCount(27);
    await expect(paper).toContainText('Refused at screening');
    await expect(page.locator('#app-shell')).toBeHidden();
    if (shot && name === 'desktop') await page.pdf({ path: `${shot}/manifest.pdf`, preferCSSPageSize: true });
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(paper).toHaveCount(0);

    // Collection has closed: the same flight is final. Ops prints it from the flight.
    await page.evaluate(async () => {
      const st = (await import('/shared/store.js')).getStore();
      st.get().flights.find((f) => f.id === 'FLT-BIG').cut_off_at = new Date(Date.now() + 3600e3).toISOString();
      st.save();
    });
    await signIn('operations-manager', 'OPS-001');
    await page.goto('/operations-manager/index.html#/flights/FLT-BIG');
    await expect(page.locator('#manifest-line')).toContainText('Final manifest');
    if (shot) await page.screenshot({ path: `${shot}/manifest-ops-${name}.png` });
    await page.click('#manifest-print-go');
    await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).prints)).toBe(1);
    await expect(page.locator('#manifest-print .m-draft')).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    const [file] = await Promise.all([page.waitForEvent('download'), page.click('#manifest-csv')]);
    expect(file.suggestedFilename()).toMatch(/^manifest-SV8441-\d{4}-\d\d-\d\d\.csv$/);
    const csv = (await readFile(await file.path(), 'utf8')).split('\r\n');
    expect(csv).toHaveLength(PAX + 1);
    expect(csv[1]).toContain('0650000110,0650000120');
    expect(errors).toEqual([]);
  });
}
