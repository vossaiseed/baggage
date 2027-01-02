// The collection truck's arrival at a building is confirmed by the Check-in Staff there, by scanning the truck's QR
// label — not by the Transport Manager (owner's request). Transport sees who confirmed it and has no button of its own.
import { test, expect } from '@playwright/test';

const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/truck-arrival-${name}.png` }) : null);

async function signIn(page, app, employeeId) {
  await page.goto(`/${app}/index.html#/login`);
  await page.fill('#employeeId', employeeId);
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  await expect(page.locator('#app-shell')).toBeVisible();
}

for (const [name, size] of /** @type {[string, {width:number,height:number}][]} */ ([['desktop', { width: 1366, height: 900 }], ['phone', { width: 390, height: 850 }]])) {
  test(`Check-in confirms the collection truck by scanning it; Transport only sees it (${name})`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.setViewportSize(size);
    await page.addInitScript(() => { window.CHECKIN_CONFIG = { ...(window.CHECKIN_CONFIG || {}), demoData: true }; });
    await page.goto('/checkin-staff/index.html?seed=departure#/login');
    await page.waitForLoadState('networkidle');
    await signIn(page, 'checkin-staff', 'CHK-001');

    // Transport sends a truck to a building that Backend has verified
    const sent = await page.evaluate(async () => {
      const { getStore } = await import('/shared/store.js');
      const tr = await import('/shared/services/transportService.js');
      const be = await import('/shared/services/backendService.js');
      const store = getStore();
      const s = store.get();
      const user = (id) => s.users.find((u) => u.id === id);
      const now = Date.now();
      let stops = tr.dispatchableStops(s, user('TM-001'), { now });
      for (const a of s.collectionAssignments.filter((x) => x.status === 'Assigned')) {
        if (stops.length) break;
        try { be.matchAndVerify(s, a.traveler_id, { user: user('BE-001'), now }); } catch { /* not on all three lists */ }
        stops = tr.dispatchableStops(s, user('TM-001'), { now });
      }
      const stop = stops[0];
      const trip = tr.dispatchCollectionTrip(s, { residenceIds: [stop.residence.id], driverId: 'DRV-001', truckId: 'TRK-001' }, { user: user('TM-001'), now });
      store.save();
      const visit = s.collectionAssignments.find((a) => stop.residenceIds.includes(a.residence_id) && a.status !== 'Cancelled');
      return { tripId: trip.id, flightId: visit.flight_id, assignmentId: visit.id };
    });

    await page.goto(`/checkin-staff/index.html#/f/${sent.flightId}`);
    const button = page.locator('[data-truck-confirm]').first();
    await expect(button).toContainText('Truck arrived: scan TRK-001');
    await button.scrollIntoViewIfNeeded();
    await shot(page, `${name}-button`);
    const b = await button.boundingBox();
    expect(b.x + b.width).toBeLessThanOrEqual(size.width);
    await button.click();
    await expect(page).toHaveURL(new RegExp(`#/f/${sent.flightId}$`)); // the row did not open
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Scan the QR label on the truck');
    await dialog.locator('[data-rs-manual]').click();
    await dialog.locator('#truck-scan input').fill('TRK-003');
    await page.keyboard.press('Enter');
    await expect(dialog).toContainText('That is not the truck sent to');
    await shot(page, `${name}-scan`);
    await dialog.locator('#truck-scan input').fill('TRK-001');
    await page.keyboard.press('Enter');
    await expect(page.locator('#toast-root')).toContainText('TRK-001 confirmed at');
    await expect(page.locator('.overlay')).toHaveCount(0);
    await expect(page.locator('[data-truck-confirm]')).toHaveCount(0);
    await expect(page.locator('#app')).toContainText('TRK-001 confirmed here at');
    const scans = await page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7')).scanEvents.filter((e) => e.step === 'COLLECTION_TRUCK_QR').map((e) => [e.result, e.method, e.user_id]));
    expect(scans).toEqual([['UNKNOWN', 'MANUAL', 'CHK-001'], ['OK', 'MANUAL', 'CHK-001']]);

    // the Transport Manager sees who confirmed it, and has no truck scan or "Truck arrived" button of its own
    await signIn(page, 'transport', 'TM-001');
    await page.goto(`/transport/index.html#/trips/${sent.tripId}`);
    await expect(page.locator('#app')).toContainText('Confirmed by Check-in');
    await expect(page.locator('[data-arrived]')).toHaveCount(0);
    await expect(page.locator('.page-subtitle')).toContainText('Arrived at building');
    await expect(page.locator('[data-stop] .chip').first()).toHaveText('Arrived');
    await page.locator('[data-stop]').first().scrollIntoViewIfNeeded();
    await shot(page, `${name}-transport`);
    await expect(page.locator('#truck-scan-host, [data-rs-manual]')).toHaveCount(0);
    await expect(page.locator('form[data-load]').first()).toBeVisible(); // counting and loading are still Transport's
    await page.goto('/transport/index.html#/collection-trips');
    await expect(page.locator(`[data-open="${sent.tripId}"] .chip`)).toHaveText('Arrived at building');
    await page.goto('/transport/index.html#/');
    await expect(page.locator('li', { hasText: sent.tripId })).toContainText('Arrived at building');
    expect(errors).toEqual([]);
  });
}
