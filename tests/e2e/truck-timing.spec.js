/** Trucks on time, through the screens: Send now → Check-in confirms the truck → the airport truck before screening → Start screening. */
import { test, expect } from '@playwright/test';

const SHOTS = process.env.DESK_SHOTS;
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) : null);

async function signIn(page, app, id) {
  await page.goto(`/${app}/index.html#/login`);
  await page.fill('#employeeId', id);
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  await expect(page.locator('#nav-list')).toBeAttached();
}

test('the collection truck and the airport truck are sent on time', async ({ page, context }) => {
  await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  // Ops sets the drive time of the area.
  await signIn(page, 'operations-manager', 'OPS-001');
  await page.goto('/operations-manager/index.html#/areas');
  const area = page.locator('.board-row', { hasText: 'Aziziyah' }).first();
  await expect(area).toContainText('truck 25 min from the warehouse');
  await area.locator('.overflow-btn').click();
  await page.getByRole('menuitem', { name: 'Edit area' }).click();
  await page.fill('#e-drive', '30');
  await shot(page, 'area');
  await page.click('#e-go');
  await expect(area).toContainText('truck 30 min from the warehouse');

  // A collector sets off for one traveler: ready in 20 + 30 minutes, so with a 30 min drive the truck leaves now.
  const visit = await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js'); const ck = await import('/shared/services/checkinService.js');
    const be = await import('/shared/services/backendService.js');
    const st = getStore(); const s = st.get(); const t = s.travelers.find((x) => x.nusuk_id === '2000000001');
    const desk = { user: s.users.find((u) => u.id === 'BE-001'), now: Date.now() }; be.syncNusuk(s, desk); be.matchAndVerify(s, t.id, desk);
    const a = s.collectionAssignments.find((x) => x.traveler_id === t.id);
    ck.startRoute(s, a.id, {}, { user: s.users.find((u) => u.id === 'CHK-001'), now: Date.now() - 6 * 60e3 });
    st.save(); return a.id;
  });
  await signIn(page, 'transport', 'TM-001');
  await expect(page.locator('.next-card')).toContainText('Send a truck now to 1 building');
  const row = page.locator('.stop-row', { hasText: 'Al-Safwa Hotel' });
  await expect(row).toContainText('Send now');
  await expect(row).toContainText('drive 30 min · send');
  await expect(page.locator('.board-row').first()).toContainText('Al-Safwa Hotel'); // the first to leave is on top
  await shot(page, 'dispatch');
  await row.locator('input').check();
  await page.getByRole('button', { name: 'Send truck to 1 building' }).click();
  await page.locator('a:has-text("Open")').first().click();
  await expect(page.locator('[data-stop]')).toContainText('Truck due about');
  await shot(page, 'trip');

  // The collector sees it coming.
  await signIn(page, 'checkin-staff', 'CHK-001');
  await page.goto(`/checkin-staff/index.html#/a/${visit}`);
  await expect(page.locator('.truck-line')).toContainText('Truck TRK-003 arrives about');
  await shot(page, 'collector');
  // ...and confirms it at the building by scanning the truck (here typed, as the demo has no printed label)
  await page.locator('[data-truck-confirm]').click();
  await page.getByRole('dialog').locator('[data-rs-manual]').click();
  await page.locator('#truck-scan input').fill('TRK-003');
  await page.keyboard.press('Enter');
  await expect(page.locator('#toast-root')).toContainText('TRK-003 confirmed at');

  await page.goto('/transport/index.html#/collection-trips'); // still signed in from before
  await page.locator('[data-open]').first().click();
  await expect(page.locator('[data-stop]')).toContainText('Truck here since');
  await expect(page.locator('[data-stop]')).toContainText('Confirmed by Check-in');

  // Checked in, loaded and on the road: the airport truck may go before anything is received.
  await page.evaluate(async (id) => {
    const { getStore } = await import('/shared/store.js'); const ck = await import('/shared/services/checkinService.js'); const tr = await import('/shared/services/transportService.js');
    const st = getStore(); const s = st.get(); const c = (u) => ({ user: s.users.find((x) => x.id === u), now: Date.now() });
    const a = s.collectionAssignments.find((x) => x.id === id); const bags = ck.activeBags(s, a); const chk = c('CHK-001');
    s.bags.filter((b) => b.legacy && ['Received at Warehouse', 'Screened'].includes(b.status)).forEach((b) => { b.warehouse_id = null; });
    ck.markArrived(s, id, {}, chk); ck.confirmIdentity(s, id, { nusukId: s.travelers.find((t) => t.id === a.traveler_id).nusuk_id, last4: s.travelers.find((t) => t.id === a.traveler_id).passport.slice(-4), photoOk: true }, chk); if (ck.boardingPassOf(s.travelers.find((t) => t.id === a.traveler_id))) ck.handBoardingPass(s, id, { value: ck.boardingPassOf(s.travelers.find((t) => t.id === a.traveler_id)), method: 'MANUAL' }, chk);
    ck.checkBagCount(s, id, { presented: bags.length }, chk); ck.recordWeights(s, id, Object.fromEntries(bags.map((b) => [b.id, 12])), chk);
    for (const b of bags) ck.scanTag(s, id, b.id, { value: b.airline_tag_no, method: 'HANDHELD' }, chk);
    ck.completeCheckin(s, id, chk); ck.handToTransport(s, id, chk);
    const trip = s.trips.find((t) => t.type === 'Collection');
    tr.loadStop(s, trip.id, a.residence_id, { presented: bags.length }, c('TM-001')); tr.departTrip(s, trip.id, { ...c('TM-001'), now: Date.now() - 28 * 60e3 });
    st.save();
  }, visit);
  await page.goto('/transport/index.html#/');
  const run = page.locator('.board-row', { hasText: 'send the airport truck' });
  await expect(run).toContainText('Screening starts about');
  await expect(run).toContainText('Send now');
  await shot(page, 'airport');
  await run.getByRole('button', { name: 'Dispatch airport truck' }).click();
  await expect(page.locator('.board-row', { hasText: 'Screening starts about' })).toContainText('Truck sent');

  await signIn(page, 'warehouse-staff', 'WM-001');
  await page.goto('/warehouse-staff/index.html#/upcoming');
  await expect(page.locator('#app')).toContainText('Due about');
  await shot(page, 'upcoming');
  await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js'); const tr = await import('/shared/services/transportService.js'); const wh = await import('/shared/services/warehouseService.js');
    const st = getStore(); const s = st.get(); const c = (u) => ({ user: s.users.find((x) => x.id === u), now: Date.now() }); const trip = s.trips.find((t) => t.type === 'Collection');
    tr.arriveAtWarehouse(s, trip.id, c('TM-001')); wh.startReceiving(s, trip.id, { value: trip.truck_id, method: 'CAMERA' }, c('WM-001')); wh.completeReceiving(s, trip.id, c('WM-001'));
    st.save();
  });
  await page.goto('/warehouse-staff/index.html#/screening');
  await expect(page.locator('#app')).toContainText('is at the screening area');
  await shot(page, 'screening');
  await page.getByRole('button', { name: 'Start screening 2 bag(s)' }).click();
  await expect(page.locator('.page-subtitle')).toContainText('started');
  await expect(page.locator('#start-screening')).toHaveCount(0);
  expect(errors).toEqual([]);
});
