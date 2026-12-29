/** Transport Manager: five travelers in one hotel are one stop and one typed count, also when they are not all ready. */
import { test, expect } from '@playwright/test';

const SHOTS = process.env.DESK_SHOTS;
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) : null);

/** Check-in finishes these guests and hands them over, in the same browser's data. */
const handOver = (page, names) => page.evaluate(async (who) => {
  const { getStore } = await import('/shared/store.js'); const ck = await import('/shared/services/checkinService.js');
  const st = getStore(); const s = st.get(); const c = { user: s.users.find((u) => u.id === 'CHK-001'), now: Date.now() };
  for (const name of who) {
    const t = s.travelers.find((x) => x.name === name); const a = s.collectionAssignments.find((x) => x.traveler_id === t.id); const bags = ck.activeBags(s, a);
    ck.startRoute(s, a.id, {}, c); ck.markArrived(s, a.id, {}, c);
    ck.confirmIdentity(s, a.id, { nusukId: t.nusuk_id, last4: t.passport.slice(-4), photoOk: true }, c); if (ck.boardingPassOf(t)) ck.handBoardingPass(s, a.id, { value: ck.boardingPassOf(t), method: 'MANUAL' }, c); ck.checkBagCount(s, a.id, { presented: bags.length }, c);
    ck.recordWeights(s, a.id, Object.fromEntries(bags.map((x) => [x.id, 12])), c);
    for (const x of bags) ck.scanTag(s, a.id, x.id, { value: x.airline_tag_no, method: 'HANDHELD' }, c);
    ck.completeCheckin(s, a.id, c); ck.handToTransport(s, a.id, c);
  }
  st.save();
}, names);

test('one stop and one count for everyone in the building', async ({ page, context }) => {
  await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/transport/index.html#/login');
  await page.fill('#employeeId', 'TM-001');
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  await expect(page.locator('.stop-row').first()).toBeVisible();
  await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js'); const be = await import('/shared/services/backendService.js');
    const st = getStore(); const s = st.get(); const c = { user: s.users.find((u) => u.id === 'BE-001'), now: Date.now() };
    const g = ['Makkah Towers', 'MAKKAH  TOWERS', 'Makkah-Towers', 'Makkah Towers', 'makkah towers'].map((b, i) => [`Guest ${'ABCDE'[i]}`, b]);
    const csv = (h, f) => [h, ...g.map(f)].join('\n');
    be.importNusukFile(s, csv('nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark', (r, i) => [2990000000 + i, r[0], `Q100000${i}`, 'SV 1821', r[1], 101 + i, '', 'Aziziyah', '+966500000099', ''].join()), c);
    be.importAirlineFile(s, csv('booking_ref,passport,name,flight,boarding_pass_no', (r, i) => [`ZZ${i}`, `Q100000${i}`, r[0], 'SV 1821', `BP${i}`].join()), c);
    be.importHajjMissionFile(s, csv('passport,name,group_no', (r, i) => [`Q100000${i}`, r[0], 'G1'].join()), c);
    for (const t of s.travelers.filter((x) => /^Guest/.test(x.name))) be.matchAndVerify(s, t.id, c);
    st.save();
  });
  await handOver(page, ['Guest A', 'Guest B', 'Guest C']);
  await page.reload();

  const row = page.locator('.stop-row', { hasText: /makkah.towers/i });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('5 travelers');
  await expect(row).toContainText('6 of 10 bag(s) handed over');
  await shot(page, 'dispatch');
  await row.locator('input').check();
  await page.getByRole('button', { name: 'Send truck to 1 building' }).click();
  await expect(page.locator('.stop-row', { hasText: /makkah.towers/i })).toHaveCount(0);
  await page.locator('a:has-text("Open")').first().click();

  const card = page.locator('[data-stop]');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('Handed over: 6 bag(s) from 3 traveler(s)');
  await expect(card).toContainText('Still with check-in: 4 bag(s)');
  const count = card.locator('input[name="presented"]');
  await expect(count).toHaveValue('');
  await shot(page, 'trip');
  await count.fill('5');
  await card.getByRole('button', { name: 'Confirm count' }).click();
  await expect(card).toContainText('Mismatch');
  await expect(page.locator('#depart')).toBeDisabled(); // nothing was loaded
  await card.locator('input[name="presented"]').fill('6');
  await card.getByRole('button', { name: 'Confirm count' }).click();
  await expect(card).toContainText('6 bag(s) on board');
  await expect(card.locator('form')).toHaveCount(0);
  await expect(page.locator('#app')).toContainText('4 bag(s) at buildings already loaded are not on board');
  await shot(page, 'trip-loaded');

  // One more traveler is ready before the truck leaves: only the new bags are counted.
  await handOver(page, ['Guest D']);
  await page.reload();
  await expect(card).toContainText('Handed over since: 2 bag(s) from 1 traveler(s)');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, 'trip-more');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await card.locator('input[name="presented"]').fill('2');
  await card.getByRole('button', { name: 'Confirm count' }).click();
  await expect(card).toContainText('8 bag(s) on board');
  await page.locator('#depart').click();
  await expect(card).toHaveCount(0);

  // Guest E stayed: the building is offered again, for those two bags only.
  await page.goto('/transport/index.html#/');
  await expect(row).toContainText('0 of 2 bag(s) handed over · 8 already collected');
  expect(errors).toEqual([]);
});
