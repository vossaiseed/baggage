/** Dispatch suggests the truck: one tap for one building, two trucks for a big hotel, and an order for several buildings. */
import { test, expect } from '@playwright/test';

const SHOTS = process.env.DESK_SHOTS;
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) : null);

test('the right truck is suggested, and a hotel bigger than the truck is loaded in two parts', async ({ page, context }) => {
  await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/transport/index.html#/login');
  await page.fill('#employeeId', 'TM-001');
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  await expect(page.locator('.stop-row').first()).toBeVisible();

  // Five travelers (10 bags) in one hotel and one (2 bags) in another, all handed over; the trucks hold 8, 6 and 4.
  await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js'); const be = await import('/shared/services/backendService.js'); const ck = await import('/shared/services/checkinService.js');
    const st = getStore(); const s = st.get(); const c = (u) => ({ user: s.users.find((x) => x.id === u), now: Date.now() });
    const g = ['Grand Hotel', 'Grand Hotel', 'Grand Hotel', 'Grand Hotel', 'Grand Hotel', 'Corner House'].map((b, i) => [`Guest ${'ABCDEF'[i]}`, b]);
    const csv = (h, f) => [h, ...g.map(f)].join('\n');
    be.importNusukFile(s, csv('nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark', (r, i) => [2990000000 + i, r[0], `Q100000${i}`, 'SV 1821', r[1], 101 + i, '', 'Aziziyah', '', ''].join()), c('BE-001'));
    be.importAirlineFile(s, csv('booking_ref,passport,name,flight,boarding_pass_no', (r, i) => [`ZZ${i}`, `Q100000${i}`, r[0], 'SV 1821', `BP${i}`].join()), c('BE-001'));
    be.importHajjMissionFile(s, csv('passport,name,group_no', (r, i) => [`Q100000${i}`, r[0], 'G1'].join()), c('BE-001'));
    const chk = c('CHK-001');
    for (const t of s.travelers.filter((x) => /^Guest/.test(x.name))) {
      be.matchAndVerify(s, t.id, c('BE-001'));
      const a = s.collectionAssignments.find((x) => x.traveler_id === t.id); const bags = ck.activeBags(s, a);
      ck.startRoute(s, a.id, {}, chk); ck.markArrived(s, a.id, {}, chk);
      ck.confirmIdentity(s, a.id, { nusukId: t.nusuk_id, last4: t.passport.slice(-4), photoOk: true }, chk); if (ck.boardingPassOf(t)) ck.handBoardingPass(s, a.id, { value: ck.boardingPassOf(t), method: 'MANUAL' }, chk); ck.checkBagCount(s, a.id, { presented: bags.length }, chk);
      ck.recordWeights(s, a.id, Object.fromEntries(bags.map((x) => [x.id, 12])), chk);
      for (const x of bags) ck.scanTag(s, a.id, x.id, { value: x.airline_tag_no, method: 'HANDHELD' }, chk);
      ck.completeCheckin(s, a.id, chk); ck.handToTransport(s, a.id, chk);
    }
    [8, 6, 4].forEach((n, i) => { s.trucks[i].capacity_bags = n; });
    st.save();
  });
  await page.reload();

  const hotel = page.locator('.stop-item', { hasText: 'Grand Hotel' });
  const corner = page.locator('.stop-item', { hasText: 'Corner House' });
  await expect(hotel.locator('[data-choice]')).toContainText('10 bags do not fit on one truck');
  await expect(hotel.locator('[data-choice]')).toContainText('TRK-001 (8 bags)');
  await shot(page, 'choice');

  // Both ticked: too much for one truck, and the button says why.
  const form = page.locator('[data-dispatch]', { has: hotel });
  await hotel.locator('input').check();
  await expect(form.locator('[data-send-hint]')).toContainText('takes 8 of the 10 bags');
  await corner.locator('input').check();
  await expect(form.locator('[data-send-hint]')).toContainText('these buildings have 12');
  await expect(form.locator('[data-send]')).toBeDisabled();
  await shot(page, 'choice-ticked');

  await hotel.getByRole('button', { name: 'Send TRK-001' }).click();
  await expect(hotel).toContainText('TRK-001 is already going there and cannot take 2 of the bags');
  await shot(page, 'choice-second');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, 'choice-phone');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.locator('a:has-text("Open")').first().click();
  const card = page.locator('[data-stop]');
  await expect(card).toContainText('8 bag(s) from 4 traveler(s)');
  await expect(card).toContainText('TRK-001 has no room for 2 more bag(s) handed over here');
  await shot(page, 'choice-trip');
  await card.locator('input[name="presented"]').fill('8');
  await card.getByRole('button', { name: 'Confirm count' }).click();
  await expect(card).toContainText('8 bag(s) on board');
  await expect(card.locator('form')).toHaveCount(0);

  await page.goto('/transport/index.html#/');
  // Transport corrects the size of a truck, and Dispatch uses it at once.
  await page.goto('/transport/index.html#/trucks');
  const truck = page.locator('tr', { hasText: 'TRK-003' });
  await truck.getByRole('button', { name: /^Change how many bags/ }).click();
  await page.fill('#s-cap', '0');
  await page.locator('#s-cap').evaluate((n) => { n.form.noValidate = true; }); // the service refuses it too
  await page.click('#s-go');
  await expect(page.locator('body')).toContainText('Enter how many bags the truck holds');
  await page.fill('#s-cap', '45');
  await shot(page, 'truck-size');
  await page.click('#s-go');
  await expect(truck).toContainText('45');
  await shot(page, 'trucks');
  await page.goto('/transport/index.html#/');
  await expect(page.locator('[data-dispatch] select[name="truckId"]').first()).toContainText('TRK-003 (45 bags)');

  await hotel.getByRole('button', { name: /^Send TRK-/ }).click();
  await expect(hotel).toHaveCount(0);
  expect(errors).toEqual([]);
});
