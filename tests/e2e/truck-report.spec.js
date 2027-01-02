/** Transport → Reports: on time, early, late, and the real drive time taking over on Dispatch and in Ops → Areas. */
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

test('ten finished trips give the report and the measured drive time', async ({ page, context }) => {
  await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await signIn(page, 'transport', 'TM-001');
  await expect(page.locator('.stop-row', { hasText: 'Al-Safwa Hotel' })).toContainText('drive 25 min');
  await page.goto('/transport/index.html#/reports');
  await expect(page.locator('#arrivals')).toContainText('No truck has loaded in this period');
  await expect(page.locator('#real-times')).toContainText('10 more needed');

  // Ten trips: 40 min out, 40 min back. The truck was 10 min early, except once late, once much too early and once not tapped.
  await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js'); const { makeTrip } = await import('/shared/models.js');
    const st = getStore(); const s = st.get(); const r = s.residences.find((x) => x.building === 'Al-Safwa Hotel');
    const at = (m) => new Date(Date.now() + m * 60e3).toISOString();
    for (let i = 0; i < 10; i++) {
      const sent = -900 + i * 60; const here = sent + 40; const ready = here + ({ 2: -18, 4: 35 }[i] ?? 10); const left = Math.max(here, ready) + 6; const bag = `RPT-B${i}`;
      s.residences.push({ ...r, id: `RPT-R${i}`, building: `Report House ${i}` });
      s.collectionAssignments.push({ id: `RPT-A${i}`, traveler_id: `RPT-T${i}`, residence_id: `RPT-R${i}`, collection_area_id: r.collection_area_id, status: 'Handed to Transport', handed_at: at(ready), handed_bag_ids: [bag] });
      s.trips.push(makeTrip({
        id: `TRIP-9000${i}`, type: 'Collection', status: 'Arrived', area_from: r.collection_area_id, warehouse_id: 'WH-MAKKAH', truck_id: 'TRK-001', driver_id: 'DRV-001', bag_ids: [bag],
        stops: [{ residence_id: `RPT-R${i}`, residence_ids: [`RPT-R${i}`], status: 'Collected', arrived_at: at(here), arrived_marked: i !== 6, loaded_at: at(left), presented: 1, loaded_count: 1, note: null }],
        dispatched_at: at(sent), departed_at: at(left), arrived_at: at(left + 40),
      }));
    }
    st.save();
  });
  await page.reload();
  const app = page.locator('#app');
  await expect(app).toContainText('Collection trucks on time (7 of 9)');
  await expect(app).toContainText('1 arrival(s) could not be judged');
  await expect(page.locator('#arrivals tr', { hasText: 'Report House 2' })).toContainText('Bags waited 18 min');
  await expect(page.locator('#arrivals tr', { hasText: 'Report House 4' })).toContainText('Too early');
  await expect(page.locator('#real-times tr', { hasText: 'Aziziyah' })).toContainText('Measured');
  await expect(page.locator('#real-times tr', { hasText: 'Aziziyah' })).toContainText('40 min');
  await shot(page, 'report');
  await page.getByRole('tab', { name: 'All' }).click();
  await expect(page.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, 'report-phone');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.goto('/transport/index.html#/');
  await expect(page.locator('.stop-row', { hasText: 'Al-Safwa Hotel' })).toContainText('drive 40 min (measured)');

  await signIn(page, 'operations-manager', 'OPS-001');
  await page.goto('/operations-manager/index.html#/areas');
  const area = page.locator('.board-row', { hasText: 'Aziziyah' }).first();
  await expect(area).toContainText('truck 40 min (measured) from the warehouse');
  await area.locator('.overflow-btn').click();
  await page.getByRole('menuitem', { name: 'Edit area' }).click();
  await shot(page, 'area-edit');
  await page.fill('#e-drive', '60'); // heavy traffic: the new number counts at once
  await page.click('#e-go');
  await expect(area).toContainText('truck 60 min from the warehouse');
  await page.goto('/operations-manager/index.html#/reports');
  await page.getByRole('tab', { name: 'All', exact: true }).click();
  await expect(page.locator('#app')).toContainText('7 of 9 (78%)');
  expect(errors).toEqual([]);
});
