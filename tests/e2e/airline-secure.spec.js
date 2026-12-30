/**
 * The airline portal with its own server (docs/airline-security-plan.md, step 1), in a real browser. The server is the
 * real code, run here in Node over an in-memory database; only Supabase itself is pretended.
 */
import { test, expect } from '@playwright/test';
import { createStore } from '../../shared/store.js';
import { createStaff } from '../../shared/services/staffService.js';
import { postMessage } from '../../shared/services/airlineMessageService.js';
import { airlineServer } from '../helpers/airlineServer.js';

const HOST = 'https://fake-supabase.test';

test('an airline signs in with e-mail and password; its browser never holds or asks for the shared data', async ({ context, page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const s = createStore({ storage: null, baseAccounts: true, demoData: true }).get();
  const by = (id) => s.users.find((u) => u.id === id);
  const SV = createStaff(s, { role: 'airline', name: 'Saudia desk', airline_code: 'SV' }, { user: by('ADM-001'), now: Date.now() });
  const flight = s.flights.find((f) => f.code === 'SV 1821');
  postMessage(s, flight.id, 'Please send the rest today.', { user: by('BE-001'), now: Date.now() });
  const people = { 'desk@saudia.test': { password: 'a long password', staffId: SV.id } };
  const srv = airlineServer(s, people);
  const other = s.travelers.find((t) => !t.legacy && s.flights.some((f) => f.id === t.flight_id && f.airline_code === 'GA'));

  const rpc = [];
  const answers = [];
  let down = false;
  await context.addInitScript((url) => { window.CHECKIN_CONFIG = { supabase: { url, publishableKey: 'sb_publishable_test' }, airlineServer: `${url}/functions/v1/airline` }; }, HOST);
  await context.route(`${HOST}/**`, async (route) => {
    const r = route.request();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (down) { await route.abort('internetdisconnected'); return; }
    if (r.url().includes('/rest/')) rpc.push(r.url());
    const init = { method: r.method(), headers: await r.allHeaders(), body: r.method() === 'POST' ? r.postData() || '' : undefined };
    const res = r.method() === 'OPTIONS' ? new Response(null, { status: 204 })
      : r.url().includes('/functions/v1/airline') ? await srv.handler(new Request(r.url(), init)) : await srv.supabase(r.url(), init);
    const body = await res.text();
    if (r.url().includes('/functions/')) answers.push(body);
    await route.fulfill({ status: res.status, headers: cors, body });
  });

  await page.goto('/airline-portal/index.html');
  await expect(page.locator('#employeeId')).toHaveAttribute('type', 'email');
  await page.fill('#employeeId', 'desk@saudia.test');
  await page.fill('#pin', 'wrong');
  await page.click('button[type="submit"]');
  await expect(page.locator('#login-alert')).toContainText('Wrong e-mail or password');
  await page.fill('#pin', 'a long password');
  await page.click('button[type="submit"]');
  await expect(page.locator('#my-flights')).toContainText('SV 1821');
  await expect(page.locator('#my-flights')).not.toContainText('GA 981');
  await expect(page.locator('#bell-badge-count')).not.toHaveText('');

  // an action goes to the server, and what comes back is shown
  await page.locator('#my-flights tr', { hasText: 'SV 1821' }).locator('a').click();
  await page.click('#pack-sent');
  await expect(page.locator('#pack')).toContainText('Sent ');
  expect(srv.db.rows.get(`flights/${flight.id}`).data.airline_pack_sent.by).toBe(SV.id);

  // messages: opening it marks it read on the server; writing reaches it; one press, one message
  await page.click('#flight-messages');
  await expect(page.locator('.msg-other')).toContainText('Please send the rest today.');
  await expect.poll(() => srv.db.table('airline_messages').find((m) => m.from === 'check_in').seen_airline_at).toBeTruthy();
  await page.fill('#msg-text', 'By 18:00.');
  await page.locator('#msg-form button').dblclick();
  await expect(page.locator('.msg-own')).toHaveCount(1);
  await expect(page.locator('#msg-text')).toHaveValue('');
  expect(srv.db.table('airline_messages').filter((m) => m.text === 'By 18:00.')).toHaveLength(1);

  // an upload: the refused line comes back with why
  const t = s.travelers.find((x) => !x.legacy && x.flight_id === flight.id && x.booking_ref);
  await page.goto('/airline-portal/index.html#/uploads');
  await page.click('[data-upload="documents"]');
  await page.fill('#t', `booking_ref,passport,flight,flight_date,boarding_pass_no,tag_no\n${t.booking_ref},,SV 1821,,,0659999911\nX,,GA 981,,,1269999912`);
  await page.click('#go');
  await expect(page.locator('#refused tbody tr')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('#history')).toContainText('Imported');

  // no connection: said so, and what was typed stays
  down = true;
  await page.click('[data-upload="documents"]');
  await page.fill('#t', 'booking_ref\nkept');
  await page.click('#go');
  await expect(page.locator('#toast-root')).toContainText('Cannot reach Check In');
  await expect(page.locator('#t')).toHaveValue('booking_ref\nkept');
  down = false;
  await page.keyboard.press('Escape');

  // a reload keeps the session of this tab
  await page.reload();
  await expect(page.locator('#history')).toContainText('Imported');

  // nothing of the shared data was asked for, sent or kept
  expect(rpc).toEqual([]);
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(kept).not.toContain('rabel_v7');
  for (const secret of [other.name, other.passport, t.passport, t.nusuk_id]) { expect(kept).not.toContain(secret); expect(answers.join()).not.toContain(secret); }

  // Admin disables the account: the next request signs it out
  const row = srv.db.rows.get(`staff_users/${SV.id}`);
  srv.db.handle('app_push', { changes: [{ t: 'staff_users', id: SV.id, data: { ...row.data, status: 'Disabled' }, base: row.v }] });
  await page.goto('/airline-portal/index.html#/');
  await page.reload();
  await expect(page.locator('#employeeId')).toBeVisible();
  expect(srv.errors).toEqual([]);
  expect(errors).toEqual([]);
});
