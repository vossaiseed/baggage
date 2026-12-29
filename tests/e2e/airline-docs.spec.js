/**
 * The airline's pre-printed boarding passes and tags, in a real browser:
 * Backend records what arrived (Ops and System Admin are told) and the Check-in Staff, at the door, scan the Nusuk ID
 * card — typing its number when it will not scan — and scan the boarding pass before handing it over.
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

test('Backend records the airline documents and Ops and System Admin are told', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await signIn(page, 'backend-team', 'BE-001');
  await page.goto('/backend-team/index.html#/airline-docs');
  await expect(page.locator('.tabs [aria-current="page"]')).toContainText('From the airline');
  const row = page.locator('tr[data-flight]').first();
  await expect(row).toBeVisible();
  const flightId = await row.getAttribute('data-flight');
  await row.locator('[data-receive]').click();
  await expect(page.locator('#bp-n')).toHaveValue(''); // typed, never pre-filled
  await page.locator('.modal button[type="submit"]').click();
  await expect(page.locator('.modal')).toBeVisible(); // a blank count is refused by the form
  await page.fill('#bp-n', '1');
  await page.fill('#tag-n', '1');
  await page.locator('.modal button[type="submit"]').click();
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect(page.locator(`tr[data-flight="${flightId}"]`)).toContainText(/Received|still missing/); // the list re-sorts: find the row again
  await expect(page.locator(`tr[data-flight="${flightId}"]`)).toContainText('1 of');
  const roles = await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js');
    return getStore().get().notifications.filter((n) => /Airline documents/.test(n.title)).map((n) => n.roles);
  });
  expect(roles).toEqual([['ops_manager', 'system_admin']]);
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
      return { id: a.id, nusukId: t.nusuk_id, bp: ck.boardingPassOf(t), tags: ck.activeBags(s, a).map((b) => b.airline_tag_no), name: t.name };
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
  await expect(page.locator('#weigh-card')).toBeVisible();

  // count, weigh, tags (behind the screen: their own steps are covered elsewhere), then the boarding pass
  await page.evaluate(async ({ id, tags }) => {
    const { getStore } = await import('/shared/store.js'); const ck = await import('/shared/services/checkinService.js');
    const st = getStore(); const s = st.get(); const c = { user: s.users.find((u) => u.id === 'CHK-001'), now: Date.now() };
    const bags = ck.activeBags(s, s.collectionAssignments.find((a) => a.id === id));
    ck.checkBagCount(s, id, { presented: bags.length }, c);
    ck.recordWeights(s, id, Object.fromEntries(bags.map((b) => [b.id, 18])), c);
    for (const b of bags) ck.scanTag(s, id, b.id, { value: b.airline_tag_no, method: 'HANDHELD', symbology: 'ITF' }, c);
    st.save();
    void tags;
  }, stop);
  await page.reload();
  await expect(page.locator('#bp-card')).toHaveClass(/is-current/);
  await expect(page.locator('[data-act="complete"]')).toBeDisabled();
  await expect(page.locator('#match-card')).toContainText('Boarding pass not handed');
  await page.click('[data-act="bp-scan"]');
  const dlg = page.locator('.modal');
  await dlg.locator('[data-rs-manual]').click();
  await dlg.locator('.rs-input').fill(stop.bp);
  await dlg.locator('.rs-input').press('Enter');
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect(page.locator('#bp-card')).toContainText(`${stop.bp} handed to ${stop.name}`);
  await expect(page.locator('[data-act="complete"]')).toBeEnabled();
  await page.click('[data-act="complete"]');
  await expect(page.locator('.step-card', { hasText: 'Digital receipt' })).toContainText(`Boarding pass ${stop.bp}`);
  expect(errors).toEqual([]);
});
