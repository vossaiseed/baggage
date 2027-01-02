/** 50 bags per truck: loading stops, Ops and Transport are asked for another truck (docs/truck-limit-plan.md). */
import { test, expect } from '@playwright/test';

const SHOTS = process.env.DESK_SHOTS;
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) : null);
const signIn = async (page, app, id) => {
  await page.goto(`/${app}/index.html#/login`);
  await page.fill('#employeeId', id);
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  await expect(page.locator('.topbar')).toBeVisible();
};

test('a hotel with 56 bags: 50 are loaded, and both managers are told', async ({ page, context }) => {
  await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await signIn(page, 'transport', 'TM-001');
  await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js'); const be = await import('/shared/services/backendService.js');
    const st = getStore(); const s = st.get(); const c = { user: s.users.find((x) => x.id === 'BE-001'), now: Date.now() };
    const g = Array.from({ length: 28 }, (_, i) => 300000 + i);
    const csv = (h, f) => [h, ...g.map(f)].join('\n');
    be.importNusukFile(s, csv('nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark', (n) => [2990000000 + n, `Guest ${n}`, `Q${n}`, 'SV 1821', 'Grand Hotel', n, '', 'Aziziyah', '', ''].join()), c);
    be.importAirlineFile(s, csv('booking_ref,passport,name,flight,boarding_pass_no', (n) => [`ZZ${n}`, `Q${n}`, `Guest ${n}`, 'SV 1821', `BP${n}`].join()), c);
    be.importHajjMissionFile(s, csv('passport,name,group_no', (n) => [`Q${n}`, `Guest ${n}`, 'G1'].join()), c);
    for (const t of s.travelers.filter((x) => /^Guest/.test(x.name))) {
      be.matchAndVerify(s, t.id, c);
      const a = s.collectionAssignments.find((x) => x.traveler_id === t.id); const bags = s.bags.filter((b) => b.traveler_id === t.id);
      bags.forEach((b) => { b.status = 'Checked-in'; }); // check-in's work, put straight into the records
      Object.assign(a, { status: 'Handed to Transport', handed_bag_ids: bags.map((b) => b.id), handed_at: new Date().toISOString() });
    }
    st.save();
  });
  await page.reload();

  const hotel = page.locator('.stop-item', { hasText: 'Grand Hotel' });
  await expect(hotel.locator('[data-choice]')).toContainText('56 bags do not fit on one truck');
  await expect(hotel.locator('[data-choice]')).toContainText('(50 bags)');
  await hotel.getByRole('button', { name: /^Send TRK-/ }).click();
  await expect(hotel).toContainText('cannot take 6 of the bags. Send another truck.');
  await expect(page.locator('.next-card')).toContainText('Send another truck to 1 building');
  await shot(page, 'limit-dispatch');

  await page.locator('a:has-text("Open")').first().click();
  await page.locator('input[name="presented"]').fill('50');
  await page.getByRole('button', { name: 'Confirm count' }).click();
  await expect(page.locator('[data-room]')).toContainText('is full. Ops has been told');
  await shot(page, 'limit-trip');
  await page.locator('#bell-btn, .bell-btn, [aria-label^="Notifications"]').first().click();
  await expect(page.locator('body')).toContainText(/is full \(50 bags\): send another truck to/);
  await expect(page.locator('body')).toContainText('Send another truck to Grand Hotel');
  await shot(page, 'limit-bell');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/transport/index.html#/trucks');
  await expect(page.locator('#truck-limit')).toContainText('at most 50 bags');

  await signIn(page, 'operations-manager', 'OPS-001');
  await page.locator('#bell-btn, .bell-btn, [aria-label^="Notifications"]').first().click();
  await expect(page.locator('body')).toContainText(/is full \(50 bags\): send another truck to/);
  await expect(page.locator('body')).toContainText('Grand Hotel (6)');
  await shot(page, 'limit-ops');
  expect(errors).toEqual([]);
});

test('the airport truck: ticking a flight of 56 ticks 50, and Ops is told at 50', async ({ page, context }) => {
  await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await signIn(page, 'warehouse-staff', 'WM-001');
  await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js'); const { makeBag } = await import('/shared/models.js');
    const tr = await import('/shared/services/transportService.js'); const wh = await import('/shared/services/warehouseService.js');
    const st = getStore(); const s = st.get(); const c = (u) => ({ user: s.users.find((x) => x.id === u), now: Date.now() });
    const f = s.flights.find((x) => x.code === 'PK 760'); const t = s.travelers.find((x) => x.flight_id === f.id);
    for (let i = 0; i < 56; i += 1) s.bags.push({ ...makeBag({ id: `BAG-L${i}`, traveler_id: t.id, flight_id: f.id, warehouse_id: 'WH-MAKKAH', airline_tag_no: String(2140900000 + i), weight_kg: 12 }), status: 'Screened' });
    const trip = tr.dispatchAirportTrip(s, { warehouseId: 'WH-MAKKAH', driverId: 'DRV-001', truckId: 'TRK-001' }, c('TM-001'));
    wh.scanAirportTruck(s, trip.id, { value: 'TRK-001', method: 'HANDHELD' }, c('WM-001'));
    st.save();
  });
  await page.goto('/warehouse-staff/index.html#/loading');
  await page.reload();
  await expect(page.locator('#truck-room')).toContainText('can take 50 more bag(s)');
  const flight = page.locator('[data-pick-flight][aria-label*="PK 760"]');
  await flight.click();
  await expect(page.locator('[data-pick]:checked')).toHaveCount(50);
  await expect(page.locator('#load-hint')).toContainText('6 bag(s) of this flight do not fit');
  await page.locator('[data-pick]:not(:checked)').first().check();
  await expect(page.locator('#load-hint')).toContainText('Untick 1');
  await expect(page.locator('#load-go')).toBeDisabled();
  await shot(page, 'limit-airport-over');
  await page.locator('[data-pick]:checked').last().uncheck();
  await page.fill('#counted', '50');
  await page.click('#load-go');
  await expect(page.locator('#truck-room')).toContainText('is full');
  await shot(page, 'limit-airport-full');
  await signIn(page, 'operations-manager', 'OPS-001');
  await page.locator('#bell-btn, .bell-btn, [aria-label^="Notifications"]').first().click();
  await expect(page.locator('body')).toContainText('Airport truck TRK-001 is full (50 bags): another one is needed');
  expect(errors).toEqual([]);
});
