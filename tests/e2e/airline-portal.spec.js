/**
 * The airline portal, Phase 1, in a real browser (docs/airline-portal-plan.md): System Admin makes the SV login on Airlines,
 * the airline signs in, sees only its own flights, uploads a documents file and sees the refused lines with why,
 * then sends a flight schedule that waits for Ops; Ops accepts it on Flights → Schedules from airlines.
 */
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ context }) => { await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; }); });

/** What the airline has chosen, once past its first sign-in. */
const PASSWORD = 'saudia-desk-1';

async function signIn(page, app, id, otp, secret = app === 'airline-portal' ? PASSWORD : '1234') {
  await page.goto(`/${app}/index.html#/login`);
  await page.fill('#employeeId', id);
  await page.fill('#pin', secret);
  await page.click('button[type="submit"]');
  if (otp) { await page.fill('#otp', otp); await page.click('button[type="submit"]'); }
  await expect(page.locator('.sidebar').first()).toBeVisible();
}

const day = (n) => new Date(Date.now() + n * 24 * 3600e3 + 3 * 3600e3).toISOString().slice(0, 10);

test('Admin makes the airline account; the airline uploads its documents and a schedule; Ops accepts the schedule', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  // System Admin: Airlines → SV → Create login. The password is made up, and shown once
  await signIn(page, 'system-admin', 'ADM-001', '123456');
  await page.click('#new');
  await expect(page.locator('#n-role option[value="airline"]')).toHaveCount(0); // one place makes airline logins
  await page.keyboard.press('Escape');
  await page.goto('/system-admin/index.html#/airlines');
  const sv = page.locator('tbody tr', { hasText: 'Saudia' });
  await expect(sv.locator('[data-login]')).toHaveText('Create login');
  await sv.locator('[data-login]').click();
  await expect(page.locator('#l-user')).toHaveText('AIR-SV');
  await expect(page.locator('#l-name')).toHaveValue('Saudia baggage desk');
  const first = await page.inputValue('#l-pass');
  expect(first).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
  await page.click('#l-go');
  await expect(page.locator('#l-card')).toContainText('Username: AIR-SV');
  await expect(page.locator('#l-card')).toContainText(`Password: ${first}`);
  await page.screenshot({ path: test.info().outputPath('admin-login-card.png') });
  await page.click('#l-done');
  await expect(page.locator('#l-card')).toHaveCount(0);
  await expect(sv).toContainText('Password not changed');
  await expect(sv).toContainText('Never signed in');
  await expect(sv.locator('[data-login]')).toHaveCount(0);
  await expect(sv.locator('.overflow-btn svg')).toBeVisible(); // the ⋯ is drawn again after the page redraws
  // every column, the ⋯ menu included, is on screen without scrolling sideways
  expect(await page.locator('.table-wrap').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: test.info().outputPath('admin-airlines.png') });

  // the airline's first sign-in: nothing opens until it has chosen its own password
  await page.goto('/airline-portal/index.html#/login');
  await page.fill('#employeeId', 'AIR-SV');
  await page.fill('#pin', first);
  await page.click('button[type="submit"]');
  await expect(page.locator('h1')).toHaveText('Choose your own password');
  await page.goto('/airline-portal/index.html#/uploads');
  await expect(page.locator('h1')).toHaveText('Choose your own password');
  await page.screenshot({ path: test.info().outputPath('first-password.png') });
  await page.fill('#current', first);
  await page.fill('#next', PASSWORD);
  await page.fill('#repeat', 'something-else');
  await page.click('button[type="submit"]');
  await expect(page.locator('#toast-root')).toContainText('not the same');
  await page.fill('#repeat', PASSWORD);
  await page.click('button[type="submit"]');

  // in: only SV flights, counts only
  await expect(page.locator('#my-flights')).toContainText('SV 1821');
  await expect(page.locator('#my-flights')).not.toContainText('GA 981');
  const line = await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js');
    const s = getStore().get();
    const t = s.travelers.find((x) => !x.legacy && x.booking_ref && s.flights.some((f) => f.id === x.flight_id && f.status === 'Scheduled' && f.airline_code === 'SV'));
    const f = s.flights.find((x) => x.id === t.flight_id);
    return [t.booking_ref, t.passport, f.code, f.flight_date, '', '0659999911'].join(',');
  });
  await page.click('#my-flights tbody tr a');
  await expect(page.locator('#missing')).toBeVisible();
  await expect(page.locator('#missing')).not.toContainText(/Aziziyah|Nusuk/);

  // documents: one good line, one GA line, one bad tag
  await page.goto('/airline-portal/index.html#/uploads');
  await page.click('[data-upload="documents"]');
  await page.fill('#t', `booking_ref,passport,flight,flight_date,boarding_pass_no,tag_no\n${line}\nGA1,X1,GA 981,,,1269999912\n${line.replace('0659999911', '06599')}`);
  await page.click('#go');
  await expect(page.locator('#go')).toHaveCount(0);
  await expect(page.locator('#refused tbody tr')).toHaveCount(2);
  await expect(page.locator('#refused')).toContainText('not a SV flight');
  await page.keyboard.press('Escape');
  await expect(page.locator('#history tbody tr')).toHaveCount(1);
  await expect(page.locator('#history')).toContainText('Imported');

  // schedule: waits for Ops
  await page.click('[data-upload="schedule"]');
  await page.fill('#t', `flight,flight_date,departure_time,baggage_cutoff_time,airport\nSV 1999,${day(3)},14:00,08:00,JED`);
  await page.click('#go');
  await expect(page.locator('#go')).toHaveCount(0);
  await expect(page.locator('#history')).toContainText('Waiting for Check In');
  const made = () => page.evaluate(async () => { const { getStore } = await import('/shared/store.js'); return getStore().get().flights.some((f) => f.code === 'SV 1999'); });
  expect(await made()).toBe(false);

  // Backend sees the upload and why its lines were refused
  await signIn(page, 'backend-team', 'BE-001');
  await page.goto('/backend-team/index.html#/airline-docs');
  await expect(page.locator('#airline-uploads tbody tr')).toHaveCount(2);
  await page.click('#airline-uploads [data-refused]');
  await expect(page.locator('#refused tbody tr')).toHaveCount(2);
  await expect(page.locator('#refused')).toContainText('not a SV flight');
  await page.screenshot({ path: test.info().outputPath('backend-uploads.png') });
  await page.keyboard.press('Escape');

  // Ops sees the same list, and accepts the schedule
  await signIn(page, 'operations-manager', 'OPS-001');
  await page.click('#airline-uploads-open');
  await expect(page.locator('#airline-uploads tbody tr')).toHaveCount(2);
  await page.screenshot({ path: test.info().outputPath('ops-uploads.png') });
  await page.click('#airline-uploads [data-refused]');
  await expect(page.locator('#refused tbody tr')).toHaveCount(2);
  await page.goto('/operations-manager/index.html#/forecast');
  await page.goto('/operations-manager/index.html#/');
  await page.reload();
  await expect(page.locator('#airline-uploads')).toHaveCount(0);
  await expect(page.locator('#airline-schedules')).toContainText('SV');
  await page.click('[data-sched-review]');
  await expect(page.locator('#sched-lines')).toContainText('SV 1999');
  await page.click('#sched-accept');
  await expect(page.locator('#airline-schedules')).toHaveCount(0);
  expect(await made()).toBe(true);

  // the airline sees it accepted
  await page.goto('/airline-portal/index.html#/uploads');
  await expect(page.locator('#history')).toContainText('Accepted');

  // it may change its password again from the account menu, or change its mind
  await page.click('#user-chip');
  await page.click('[data-act="password"]');
  await expect(page.locator('h1')).toHaveText('Change password');
  await page.click('#back');
  await expect(page.locator('#my-flights')).toBeVisible();

  // Admin: signed in and active; a reset makes a new first password, Disable shuts the airline out
  await page.goto('/system-admin/index.html#/airlines');
  await expect(sv).toContainText('Active');
  await expect(sv).toContainText('Last sign-in');
  await sv.locator('[aria-label^="More actions"]').click();
  await page.locator('[data-reset]:visible').click();
  await page.click('#l-go');
  await expect(page.locator('#l-card')).toContainText('Password: ');
  await page.click('#l-done');
  await expect(sv).toContainText('Password not changed');
  await sv.locator('[aria-label^="More actions"]').click();
  await page.locator('[data-disable]:visible').click();
  await page.fill('#d-why', 'Contact left');
  await page.click('#d-go');
  await expect(sv).toContainText('Disabled');
  await page.goto('/airline-portal/index.html#/');
  await expect(page.locator('#employeeId')).toBeVisible();
  expect(errors).toEqual([]);
});

test('the follow-up reaches the airline: signing in to the portal sends its own overdue message to its bell', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/airline-portal/index.html#/login');
  // an SV account, made as System Admin would (the sample SV 1821 is hours from its cut-off with no documents)
  await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js');
    const { createStaff } = await import('/shared/services/staffService.js');
    const s = getStore().get();
    createStaff(s, { role: 'airline', name: 'Saudia desk', airline_code: 'SV', pin: 'saudia-desk-1' }, { user: s.users.find((u) => u.id === 'ADM-001'), now: Date.now() }).must_change_pin = false;
    getStore().save();
  });
  await signIn(page, 'airline-portal', 'AIR-SV');
  await expect(page.locator('#bell-badge-count')).not.toHaveText('');
  await page.click('#bell-btn');
  await expect(page.locator('.bell-item').first()).toContainText(/your documents are \d+ h overdue: SV 1821/i);
  await expect(page.locator('.bell-item', { hasText: 'GA 981' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('messages: the airline writes about a flight, Backend answers, Ops sees the same conversation (desktop, then phone)', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/airline-portal/index.html#/login');
  await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js');
    const { createStaff } = await import('/shared/services/staffService.js');
    const s = getStore().get();
    createStaff(s, { role: 'airline', name: 'Saudia desk', airline_code: 'SV', pin: 'saudia-desk-1' }, { user: s.users.find((u) => u.id === 'ADM-001'), now: Date.now() }).must_change_pin = false;
    getStore().save();
  });
  // the airline: from the flight, write
  await signIn(page, 'airline-portal', 'AIR-SV');
  await page.locator('#my-flights tr', { hasText: 'SV 1821' }).locator('a').click();
  await page.click('#flight-messages');
  await expect(page.locator('#msg-log .msg-system').first()).toContainText(/documents/i); // what it was already told
  await page.click('#msg-form button');
  await expect(page.locator('#toast-root')).toContainText('Write a message first');
  await page.fill('#msg-text', 'The printer is down. <b>Can we</b> send tomorrow?');
  await page.click('#msg-form button');
  await expect(page.locator('.msg-own')).toContainText('<b>Can we</b> send tomorrow?');
  await expect(page.locator('#msg-text')).toHaveValue('');
  // a draft survives leaving the page
  await page.fill('#msg-text', 'half a sent');
  await page.goto('/airline-portal/index.html#/uploads');
  await page.goto('/airline-portal/index.html#/messages');
  await page.locator('#msg-list .msg-row').click();
  await expect(page.locator('#msg-text')).toHaveValue('half a sent');

  // Backend: the bell opens the thread, and reading it clears the bell
  await signIn(page, 'backend-team', 'BE-001');
  await page.goto('/backend-team/index.html#/airline-docs');
  await expect(page.locator('#docs-messages')).toHaveText('1 new message');
  await page.click('#bell-btn');
  await page.locator('.bell-item', { hasText: 'SV wrote about SV 1821' }).click();
  await expect(page.locator('.msg-other')).toContainText('The printer is down');
  await page.fill('#msg-text', 'Yes, by 10:00.');
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('.msg-own')).toContainText('Yes, by 10:00.');
  await page.screenshot({ path: test.info().outputPath('backend-thread.png') });
  await page.goto('/backend-team/index.html#/airline-docs');
  await expect(page.locator('#docs-messages')).toHaveText('Messages with airlines');

  // Ops: answered already, so nothing is new; the conversation is there, and it can write from a flight's menu
  await signIn(page, 'operations-manager', 'OPS-001');
  await expect(page.locator('#airline-messages')).toHaveText('Airline messages');
  const card = page.locator('.flight-row', { hasText: 'SV 1821' }).first();
  await card.locator('[aria-label^="More actions"]').click();
  await page.locator('[data-message]:visible').click();
  await expect(page.locator('#msg-log')).toContainText('Yes, by 10:00.');
  await expect(page.locator('.sidebar [aria-current="page"]')).toContainText('Flights');

  // the airline on a phone: new on the menu, the list, then the thread; an answer arriving while typing is shown
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/airline-portal/index.html#/messages');
  await expect(page.locator('#msg-main')).toBeHidden();
  await expect(page.locator('#msg-list')).toContainText('1 new');
  await page.locator('#msg-list .msg-row').click();
  await expect(page.locator('#msg-list')).toBeHidden();
  await expect(page.locator('.msg-other')).toContainText('Backend');
  await page.fill('#msg-text', 'typing');
  await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js');
    const { postMessage } = await import('/shared/services/airlineMessageService.js');
    const s = getStore().get();
    postMessage(s, s.airlineMessages.find((m) => m.from === 'airline').flight_id, 'One more thing.', { user: s.users.find((u) => u.id === 'OPS-001'), now: Date.now() });
    getStore().save();
  });
  await expect(page.locator('#msg-log')).toContainText('One more thing.', { timeout: 8000 });
  await expect(page.locator('#msg-text')).toHaveValue('typing');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('phone-thread.png') });
  expect(errors).toEqual([]);
});

test('the printed pack: the airline marks it sent, Backend marks it received, and either can take a mistake back', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/airline-portal/index.html#/login');
  await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js');
    const { createStaff } = await import('/shared/services/staffService.js');
    const s = getStore().get();
    createStaff(s, { role: 'airline', name: 'Saudia desk', airline_code: 'SV', pin: 'saudia-desk-1' }, { user: s.users.find((u) => u.id === 'ADM-001'), now: Date.now() }).must_change_pin = false;
    getStore().save();
  });
  await signIn(page, 'airline-portal', 'AIR-SV');
  const mine = page.locator('#my-flights tr', { hasText: 'SV 1821' }).first();
  await expect(mine).toContainText('Not sent');
  await mine.locator('a').click();
  await page.click('#pack-sent');
  await expect(page.locator('#pack')).toContainText('Sent ');
  await page.click('#pack-undo');
  await expect(page.locator('#pack')).toContainText('Not sent');
  await page.click('#pack-sent');
  await expect(page.locator('#pack')).toContainText('Sent ');
  await page.screenshot({ path: test.info().outputPath('flight-pack.png'), fullPage: true });
  await page.goto('/airline-portal/index.html#/');
  await page.screenshot({ path: test.info().outputPath('my-flights.png') });

  await signIn(page, 'backend-team', 'BE-001');
  await page.goto('/backend-team/index.html#/airline-docs');
  const row = page.locator('tr', { has: page.locator('[data-pack]'), hasText: 'SV 1821' }).first();
  await expect(row).toContainText('Sent ');
  await row.locator('[data-pack]').click();
  await expect(page.locator('.modal')).toContainText('Check the box first');
  await page.click('.modal [data-act="confirm"]');
  const undo = page.locator('[data-pack-undo]');
  await expect(undo).toHaveCount(1);
  await page.screenshot({ path: test.info().outputPath('backend-pack.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.goto('/airline-portal/index.html#/');
  await page.locator('#my-flights tr', { hasText: 'SV 1821' }).first().locator('a').click();
  await expect(page.locator('#pack')).toContainText('Check In has it');
  await expect(page.locator('#pack button')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('phone-pack.png'), fullPage: true });
  await page.goto('/backend-team/index.html#/airline-docs');
  await undo.click();
  await expect(undo).toHaveCount(0);
  expect(errors).toEqual([]);
});
