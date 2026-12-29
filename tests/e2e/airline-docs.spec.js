/**
 * The airline's pre-printed boarding passes and tags, in a real browser:
 * Backend imports the airline's documents file (Ops is told, Backend too when it is short) and the Check-in Staff, at the door, scan the Nusuk ID
 * card — typing its number when it will not scan — then scan the boarding pass and give it, before the bags.
 */
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ context }) => { await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; }); });

async function signIn(page, app, id) {
  await page.goto(`/${app}/index.html#/login`);
  await page.fill('#employeeId', id);
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  await expect(page.locator('.sidebar').first()).toBeVisible();
}

test('Backend imports the airline documents file, refused lines are listed, and Ops is told', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await signIn(page, 'backend-team', 'BE-001');
  await page.goto('/backend-team/index.html#/airline-docs');
  await expect(page.locator('.tabs [aria-current="page"]')).toContainText('From the airline');
  await expect(page.locator('[data-receive]')).toHaveCount(0); // nothing is typed in: the airline's file is imported
  // one traveler of a live flight, and a tag number the airline would print (its BTIC code, never on file yet)
  const line = await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js');
    const s = getStore().get();
    const t = s.travelers.find((x) => !x.legacy && x.booking_ref && s.flights.some((f) => f.id === x.flight_id && f.status === 'Scheduled' && f.airline_code === 'SV'));
    const f = s.flights.find((x) => x.id === t.flight_id);
    return { flightId: f.id, row: [t.booking_ref, t.passport, f.code, f.flight_date, '', '0659999901'].join(',') };
  });
  await page.click('#docs-import');
  await page.fill('#t', `booking_ref,passport,flight,flight_date,boarding_pass_no,tag_no\n${line.row}\nNOBODY,X0000000,SV 1821,,,0659999902\nNOBODY,X0000000,XX 9999,,,0659999903`);
  await page.click('#go');
  await expect(page.locator('#go')).toHaveCount(0);
  await expect(page.locator('#docs-refused tbody tr')).toHaveCount(2); // each refused line with why
  await expect(page.locator('#docs-refused')).toContainText('not in the flight schedule');
  const after = await page.evaluate(async (flightId) => {
    const { getStore } = await import('/shared/store.js');
    const s = getStore().get();
    return {
      tag: s.bagTags.find((x) => x.lpn === '0659999901')?.source,
      docs: s.flights.find((f) => f.id === flightId).airline_docs?.tags,
      roles: s.notifications.filter((n) => /Airline documents/.test(n.title)).map((n) => n.roles),
    };
  }, line.flightId);
  expect(after.tag).toBe('Airline documents');
  expect(after.docs).toBeGreaterThan(0);
  expect(after.roles.length).toBe(1);
  expect(after.roles[0]).toContain('ops_manager');
  expect(after.roles[0]).not.toContain('system_admin'); // the alerts go to Ops and Backend now
  expect(errors).toEqual([]);
});

test('at the door: type the Nusuk ID when the card will not scan, then scan the boarding pass and hand it over', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await signIn(page, 'checkin-staff', 'CHK-001');
  const stop = await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js');
    const backend = await import('/shared/services/backendService.js');
    const ck = await import('/shared/services/checkinService.js');
    const store = getStore(); const s = store.get();
    const be = { user: s.users.find((u) => u.id === 'BE-001'), now: Date.now() };
    for (const a of s.collectionAssignments.filter((x) => x.status === 'Assigned')) {
      const t = s.travelers.find((x) => x.id === a.traveler_id);
      if (!t.nusuk_id || !ck.boardingPassOf(t)) continue;
      try { if (!t.data_verified) backend.matchAndVerify(s, t.id, be); } catch { continue; }
      if (!ck.activeBags(s, a).every((b) => b.status === 'Tag Assigned')) continue;
      store.save();
      return { id: a.id, nusukId: t.nusuk_id, bp: ck.boardingPassOf(t), name: t.name };
    }
    return null;
  });
  expect(stop).not.toBeNull();
  await page.goto(`/checkin-staff/index.html#/a/${stop.id}`);
  await page.locator('[data-act="start"]').click();
  await page.locator('[data-act="arrived"]').click();
  await expect(page.locator('#last4')).toHaveCount(0); // the passport is no longer typed

  // a wrong number is refused and said so in the scanner
  await page.check('#photo-ok');
  await page.click('#id-scan [data-rs-manual]');
  const idInput = page.locator('#id-scan .rs-input');
  await idInput.fill('1111111111');
  await idInput.press('Enter');
  await expect(page.locator('#id-scan .rs-result.fail')).toContainText('does not match');
  await idInput.fill(stop.nusukId);
  await idInput.press('Enter');

  // the boarding pass comes next, on the card itself; the bags are not open yet
  await expect(page.locator('#bp-card')).toHaveClass(/is-current/);
  await expect(page.locator('#bags-card')).toContainText('Opens when the boarding pass is given');
  await expect(page.locator('#presented')).toHaveCount(0);
  await page.click('#bp-scan [data-rs-manual]');
  const bpInput = page.locator('#bp-scan .rs-input');
  await bpInput.fill('BP-NOT-THEIRS');
  await bpInput.press('Enter');
  await expect(page.locator('#bp-scan .rs-result.fail')).toContainText('not');
  await bpInput.fill(stop.bp);
  await bpInput.press('Enter');
  await expect(page.locator('#bp-card')).toContainText(`${stop.bp} given to ${stop.name}`);
  await expect(page.locator('#presented')).toBeVisible();

  // count, tags and weights behind the screen: door.spec.js covers their own steps
  await page.evaluate(async ({ id }) => {
    const { getStore } = await import('/shared/store.js'); const ck = await import('/shared/services/checkinService.js');
    const st = getStore(); const s = st.get(); const c = { user: s.users.find((u) => u.id === 'CHK-001'), now: Date.now() };
    const bags = ck.activeBags(s, s.collectionAssignments.find((a) => a.id === id));
    ck.checkBagCount(s, id, { presented: bags.length }, c);
    for (const b of bags) ck.scanTag(s, id, b.id, { value: b.airline_tag_no, method: 'HANDHELD', symbology: 'ITF' }, c);
    ck.recordWeights(s, id, Object.fromEntries(bags.map((b) => [b.id, 18])), c);
    st.save();
  }, stop);
  await page.reload();
  await expect(page.locator('[data-act="complete"]')).toBeEnabled();
  await page.click('[data-act="complete"]');
  await expect(page.locator('.step-card', { hasText: 'Digital receipt' })).toContainText(`Boarding pass ${stop.bp}`);
  expect(errors).toEqual([]);
});
