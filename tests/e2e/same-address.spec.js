/** Check-in Staff, on a phone: five travelers in one hotel are one stop — one start, one arrival, one hand-over. */
import { test, expect } from '@playwright/test';

const SHOTS = process.env.DESK_SHOTS;
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : null);

test('one start, one arrival and one hand-over for everyone at the address', async ({ page, context }) => {
  await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; });
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/checkin-staff/index.html#/login');
  await page.fill('#employeeId', 'CHK-001');
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  await expect(page.locator('.flt-card').first()).toBeVisible();
  // Four on SV 1821 in one hotel, spelled differently, and one on another Saudia flight.
  await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js'); const be = await import('/shared/services/backendService.js');
    const st = getStore(); const s = st.get(); const c = { user: s.users.find((u) => u.id === 'BE-001'), now: Date.now() };
    const { importFlightSchedule } = await import('/shared/services/flightService.js'); // Ops uploads SV 1830
    importFlightSchedule(s, `flight,flight_date,departure_time,baggage_cutoff_time,airport\nSV 1830,${new Date(Date.now() + 27 * 3600e3).toISOString().slice(0, 10)},12:00,06:00,JED`, { user: s.users.find((u) => u.id === 'OPS-001'), now: Date.now() });
    const g = [['Guest A', 'SV 1821', 'Makkah Towers'], ['Guest B', 'SV 1821', 'MAKKAH  TOWERS'], ['Guest C', 'SV 1821', 'Makkah-Towers'], ['Guest D', 'SV 1821', 'Makkah Towers'], ['Guest E', 'SV 1830', 'Makkah Towers']];
    const csv = (h, f) => [h, ...g.map(f)].join('\n');
    be.importNusukFile(s, csv('nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark', (r, i) => [2990000000 + i, r[0], `Q100000${i}`, r[1], r[2], 101 + i, '', 'Aziziyah', '+966500000099', ''].join()), c);
    be.importAirlineFile(s, csv('booking_ref,passport,name,flight,boarding_pass_no', (r, i) => [`ZZ${i}`, `Q100000${i}`, r[0], r[1], `BP${i}`].join()), c);
    be.importHajjMissionFile(s, csv('passport,name,group_no', (r, i) => [`Q100000${i}`, r[0], 'G1'].join()), c);
    for (const t of s.travelers.filter((x) => /^Guest/.test(x.name))) be.matchAndVerify(s, t.id, c);
    st.save();
  });
  await page.goto('/checkin-staff/index.html#/f/FLT-SV-1821');
  const stop = page.locator('.stop', { hasText: /makkah.towers/i });
  await expect(stop.locator('.cust')).toHaveCount(4);
  await stop.scrollIntoViewIfNeeded();
  await shot(page, 'stop');
  await stop.getByRole('button', { name: 'Start route for 4' }).click();
  await page.getByRole('button', { name: 'Start route for 4' }).last().click();
  await stop.getByRole('button', { name: 'Arrived: confirm 4' }).click();

  const sheet = page.locator('.modal');
  await expect(sheet.locator('.sheet-row')).toHaveCount(5);
  await expect(sheet.locator('.sheet-row', { hasText: 'Guest E' }).locator('input')).not.toBeChecked();
  await sheet.locator('.sheet-row', { hasText: 'Guest D' }).click(); // not in yet
  await shot(page, 'sheet');
  await sheet.getByRole('button', { name: 'Confirm arrival for 3' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(stop).toContainText('1 on the way · 3 waiting for you');
  await expect(stop.getByRole('button', { name: 'Also arrived: confirm 1' })).toBeVisible();
  await stop.scrollIntoViewIfNeeded();
  await shot(page, 'stop-arrived');

  await stop.getByRole('link', { name: 'Next traveler: Guest A' }).click();
  await expect(page.locator('#id-scan .rs-input')).toBeAttached(); // the Nusuk ID is still checked, one person at a time
  // Finish A and B behind the screen (their own steps are covered elsewhere), then come back to B's receipt.
  const b = await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js'); const ck = await import('/shared/services/checkinService.js');
    const st = getStore(); const s = st.get(); const c = { user: s.users.find((u) => u.id === 'CHK-001'), now: Date.now() }; let last;
    for (const name of ['Guest A', 'Guest B']) {
      const t = s.travelers.find((x) => x.name === name); const a = s.collectionAssignments.find((x) => x.traveler_id === t.id); const bags = ck.activeBags(s, a);
      ck.confirmIdentity(s, a.id, { nusukId: t.nusuk_id, last4: t.passport.slice(-4), photoOk: true }, c); if (ck.boardingPassOf(t)) ck.handBoardingPass(s, a.id, { value: ck.boardingPassOf(t), method: 'MANUAL' }, c); ck.checkBagCount(s, a.id, { presented: bags.length }, c);
      ck.recordWeights(s, a.id, Object.fromEntries(bags.map((x) => [x.id, 12])), c);
      for (const x of bags) ck.scanTag(s, a.id, x.id, { value: x.airline_tag_no, method: 'HANDHELD' }, c);
      ck.completeCheckin(s, a.id, c); last = a.id;
    }
    st.save(); return last;
  });
  await page.goto(`/checkin-staff/index.html#/a/${b}`);
  await expect(page.getByRole('link', { name: /Next traveler here: Guest C, flat 103/ })).toBeVisible();
  await shot(page, 'receipt');
  await page.locator('[data-act="handoff"]').click();
  await expect(sheet).toContainText('Not finished yet: Guest C, Guest D');
  await shot(page, 'handover');
  await sheet.getByRole('button', { name: 'Hand 4 bags to Transport' }).click();
  await page.goto('/checkin-staff/index.html#/f/FLT-SV-1821');
  await expect(stop).toContainText('1 on the way · 1 waiting for you · 2 done');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});
