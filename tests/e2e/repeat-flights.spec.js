/** The same flight number on several dates (docs/repeat-flights-plan.md), through the real screens. */
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

const file = (name) => readFileSync(`tests/e2e/fixtures/repeat-flight/${name}`, 'utf8');

async function signIn(page, app, id) {
  await page.goto(`/${app}/index.html#/login`);
  await page.fill('#employeeId', id);
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  await expect(page.locator('#app-shell')).toBeVisible();
}
const flights = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7')).flights.map((f) => `${f.code} ${f.flight_date}`).sort());

test('imports and Ops keep each date of SV 1821 apart', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-05-10T08:00:00Z'));
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/index.html');
  await page.evaluate(async (csv) => {
    const { getStore } = await import('/shared/store.js'); const { importAirlinePolicyFile } = await import('/shared/services/adminService.js');
    const st = getStore(); importAirlinePolicyFile(st.get(), csv, { user: st.get().users.find((u) => u.id === 'ADM-001'), now: Date.now() }); st.save();
  }, file('01-airline-policy.csv'));

  // Ops uploads the airline's schedule: it is what makes the two departures
  await signIn(page, 'operations-manager', 'OPS-001');
  await page.click('#schedule-import');
  await page.fill('#sched-csv', file('01b-flight-schedule.csv'));
  await page.click('#sched-go');
  await expect(page.locator('#sched-go')).toHaveCount(0);
  expect(await flights(page)).toEqual(['SV 1821 2027-05-20', 'SV 1821 2027-05-27']);

  await signIn(page, 'backend-team', 'BE-001');
  await page.goto('/backend-team/index.html#/data');
  const upload = async (button, csv) => { await page.click(button); await page.fill('#t', csv); await page.click('#go'); };
  await upload('#sync', file('02-nusuk.csv'));
  await expect(page.locator('#t')).toHaveCount(0);
  await upload('#import', file('03-airline.csv'));
  await expect(page.locator('#t')).toHaveCount(0);
  expect(await flights(page)).toEqual(['SV 1821 2027-05-20', 'SV 1821 2027-05-27']);
  await expect(page.locator('#flt option')).toContainText(['All flights', 'SV 1821 · 20 May', 'SV 1821 · 27 May']);

  await upload('#sync', file('05-nusuk-no-date-refused.csv'));
  await expect(page.getByText('SV 1821 flies on 20 May, 27 May')).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7')).travelers.length)).toBe(4);

  await page.goto('/operations-manager/index.html#/'); // still signed in from the schedule upload
  await expect(page.locator('.flight-row h3')).toContainText(['SV 1821 · 20 May', 'SV 1821 · 27 May']);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/repeat-flights.png`, fullPage: true });
  const last = page.locator('.flight-row').last();
  await last.locator('.overflow-btn').click();
  await page.locator('[data-repeat]:visible').click();
  await expect(page.locator('#f-code')).toHaveValue('SV 1821');
  await expect(page.locator('#f-date')).toHaveValue('2027-06-03');
  await expect(page.locator('#f-cut')).toHaveValue('2027-06-03T12:00');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/repeat-form.png` });
  await page.click('#f-go');
  await expect.poll(() => flights(page)).toEqual(['SV 1821 2027-05-20', 'SV 1821 2027-05-27', 'SV 1821 2027-06-03']);
  expect(errors).toEqual([]);
});
