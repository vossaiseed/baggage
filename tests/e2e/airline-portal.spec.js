/**
 * The airline portal, Phase 1, in a real browser (docs/airline-portal-plan.md): System Admin makes the SV account,
 * the airline signs in, sees only its own flights, uploads a documents file and sees the refused lines with why,
 * then sends a flight schedule that waits for Ops; Ops accepts it on Flights → Schedules from airlines.
 */
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ context }) => { await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; }); });

async function signIn(page, app, id, otp) {
  await page.goto(`/${app}/index.html#/login`);
  await page.fill('#employeeId', id);
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  if (otp) { await page.fill('#otp', otp); await page.click('button[type="submit"]'); }
  await expect(page.locator('.sidebar').first()).toBeVisible();
}

const day = (n) => new Date(Date.now() + n * 24 * 3600e3 + 3 * 3600e3).toISOString().slice(0, 10);

test('Admin makes the airline account; the airline uploads its documents and a schedule; Ops accepts the schedule', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  // System Admin: New account → Airline → SV
  await signIn(page, 'system-admin', 'ADM-001', '123456');
  await page.click('#new');
  await page.selectOption('#n-role', 'airline');
  await expect(page.locator('#n-airline-field')).toBeVisible();
  await page.selectOption('#n-airline', 'SV');
  await page.fill('#n-name', 'Saudia baggage desk');
  await page.click('#n-go');
  await expect(page.locator('#n-go')).toHaveCount(0);
  await expect(page.locator('table')).toContainText('AIR-001');
  await expect(page.locator('table')).toContainText('Airline SV');

  // the airline signs in: only SV flights, counts only
  await signIn(page, 'airline-portal', 'AIR-001');
  await expect(page.locator('#my-flights')).toContainText('SV 1821');
  await expect(page.locator('#my-flights')).not.toContainText('GA 981');
  const line = await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js');
    const s = getStore().get();
    const t = s.travelers.find((x) => !x.legacy && x.booking_ref && s.flights.some((f) => f.id === x.flight_id && f.status === 'Scheduled' && f.airline_code === 'SV'));
    const f = s.flights.find((x) => x.id === t.flight_id);
    return [t.booking_ref, t.passport, f.code, f.flight_date, '', '0659999911'].join(',');
  });
  await page.click('#my-flights tbody tr a');
  await expect(page.locator('#missing')).toBeVisible();
  await expect(page.locator('#missing')).not.toContainText(/Aziziyah|Nusuk/);

  // documents: one good line, one GA line, one bad tag
  await page.goto('/airline-portal/index.html#/uploads');
  await page.click('[data-upload="documents"]');
  await page.fill('#t', `booking_ref,passport,flight,flight_date,boarding_pass_no,tag_no\n${line}\nGA1,X1,GA 981,,,1269999912\n${line.replace('0659999911', '06599')}`);
  await page.click('#go');
  await expect(page.locator('#go')).toHaveCount(0);
  await expect(page.locator('#refused tbody tr')).toHaveCount(2);
  await expect(page.locator('#refused')).toContainText('not a SV flight');
  await page.keyboard.press('Escape');
  await expect(page.locator('#history tbody tr')).toHaveCount(1);
  await expect(page.locator('#history')).toContainText('Imported');

  // schedule: waits for Ops
  await page.click('[data-upload="schedule"]');
  await page.fill('#t', `flight,flight_date,departure_time,baggage_cutoff_time,airport\nSV 1999,${day(3)},14:00,08:00,JED`);
  await page.click('#go');
  await expect(page.locator('#go')).toHaveCount(0);
  await expect(page.locator('#history')).toContainText('Waiting for Check In');
  const made = () => page.evaluate(async () => { const { getStore } = await import('/shared/store.js'); return getStore().get().flights.some((f) => f.code === 'SV 1999'); });
  expect(await made()).toBe(false);

  // Backend sees the upload and why its lines were refused
  await signIn(page, 'backend-team', 'BE-001');
  await page.goto('/backend-team/index.html#/airline-docs');
  await expect(page.locator('#airline-uploads tbody tr')).toHaveCount(2);
  await page.click('#airline-uploads [data-refused]');
  await expect(page.locator('#refused tbody tr')).toHaveCount(2);
  await expect(page.locator('#refused')).toContainText('not a SV flight');
  await page.screenshot({ path: test.info().outputPath('backend-uploads.png') });
  await page.keyboard.press('Escape');

  // Ops sees the same list, and accepts the schedule
  await signIn(page, 'operations-manager', 'OPS-001');
  await page.click('#airline-uploads-open');
  await expect(page.locator('#airline-uploads tbody tr')).toHaveCount(2);
  await page.screenshot({ path: test.info().outputPath('ops-uploads.png') });
  await page.click('#airline-uploads [data-refused]');
  await expect(page.locator('#refused tbody tr')).toHaveCount(2);
  await page.goto('/operations-manager/index.html#/forecast');
  await page.goto('/operations-manager/index.html#/');
  await page.reload();
  await expect(page.locator('#airline-uploads')).toHaveCount(0);
  await expect(page.locator('#airline-schedules')).toContainText('SV');
  await page.click('[data-sched-review]');
  await expect(page.locator('#sched-lines')).toContainText('SV 1999');
  await page.click('#sched-accept');
  await expect(page.locator('#airline-schedules')).toHaveCount(0);
  expect(await made()).toBe(true);

  // the airline sees it accepted
  await page.goto('/airline-portal/index.html#/uploads');
  await expect(page.locator('#history')).toContainText('Accepted');
  expect(errors).toEqual([]);
});

test('the follow-up reaches the airline: signing in to the portal sends its own overdue message to its bell', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/airline-portal/index.html#/login');
  // an SV account, made as System Admin would (the sample SV 1821 is hours from its cut-off with no documents)
  await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js');
    const { createStaff } = await import('/shared/services/staffService.js');
    const s = getStore().get();
    createStaff(s, { role: 'airline', name: 'Saudia desk', airline_code: 'SV' }, { user: s.users.find((u) => u.id === 'ADM-001'), now: Date.now() });
    getStore().save();
  });
  await signIn(page, 'airline-portal', 'AIR-001');
  await expect(page.locator('#bell-badge-count')).not.toHaveText('');
  await page.click('#bell-btn');
  await expect(page.locator('.bell-item').first()).toContainText(/your documents are \d+ h overdue: SV 1821/i);
  await expect(page.locator('.bell-item', { hasText: 'GA 981' })).toHaveCount(0);
  expect(errors).toEqual([]);
});
