/** Ops assigns a residence to Yusuf; Yusuf sees it first, Omar cannot start it (docs/ops-assign-checkin-plan.md). */
import { test, expect } from '@playwright/test';

const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/assign-${name}.png`, fullPage: true }) : null);

async function signIn(page, app, id) {
  await page.goto(`/${app}/index.html#/login`);
  await page.fill('#employeeId', id);
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  await expect(page.locator('#app-shell')).toBeVisible();
}

for (const [name, size, scheme] of /** @type {[string, {width:number,height:number}, 'light'|'dark'][]} */ ([['desktop', { width: 1366, height: 850 }, 'light'], ['phone', { width: 390, height: 844 }, 'dark']])) {
  test(`assign, keep others out, and change it during the day (${name}, ${scheme})`, async ({ page, context }) => {
    const errors = [];
    test.setTimeout(60000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; });
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(size);
    await page.goto('/index.html');
    await page.evaluate(async () => {
      const { getStore } = await import('/shared/store.js'); const be = await import('/shared/services/backendService.js');
      const st = getStore(); const s = st.get(); const c = { user: s.users.find((u) => u.id === 'BE-001'), now: Date.now() };
      const g = ['Hilton', 'Hilton', 'Al Noor'];
      const csv = (h, f) => [h, ...g.map(f)].join('\n');
      be.importNusukFile(s, csv('nusuk_id,name,passport,flight,building,flat_no,street,district,phone,landmark', (b, i) => [2990000000 + i, `Guest ${i}`, `Q100000${i}`, 'SV 1821', b, 101 + i, '', 'Aziziyah', '+966500000099', ''].join()), c);
      be.importAirlineFile(s, csv('booking_ref,passport,name,flight,boarding_pass_no', (b, i) => [`ZZ${i}`, `Q100000${i}`, `Guest ${i}`, 'SV 1821', `BP${i}`].join()), c);
      be.importHajjMissionFile(s, csv('passport,name,group_no', (b, i) => [`Q100000${i}`, `Guest ${i}`, 'G1'].join()), c);
      for (const t of s.travelers.filter((x) => /^Guest/.test(x.name))) be.matchAndVerify(s, t.id, c);
      st.save();
    });

    // Ops adds a second Check-in account, which used to be refused.
    await signIn(page, 'operations-manager', 'OPS-001');
    await page.goto('/operations-manager/index.html#/assign/FLT-SV-1821');
    await expect(page.locator('#as-one')).toContainText('Omar is the only active Check-in account');
    await page.goto('/operations-manager/index.html#/staff');
    await page.getByRole('button', { name: 'New account' }).click();
    await page.locator('#n-role').selectOption('checkin');
    await page.locator('#n-name').fill('Yusuf');
    await page.locator('#n-area').selectOption('AREA-AZIZIYAH');
    await page.locator('#n-go').click();
    await expect(page.locator('tbody tr', { hasText: 'Yusuf' })).toBeVisible();
    const yusuf = await page.evaluate(async () => (await import('/shared/store.js')).getStore().get().users.find((u) => u.name === 'Yusuf').employee_id);

    // From the flight's menu to the page; Hilton goes to Yusuf.
    await page.goto('/operations-manager/index.html#/');
    const next = page.locator('.next-card');
    await expect(next).toContainText('residences not assigned');
    await expect(next.getByRole('link', { name: 'Assign staff' })).toHaveAttribute('href', '#/assign/FLT-SV-1821');
    await page.getByRole('button', { name: /More actions for SV 1821/ }).click();
    await page.getByRole('menuitem', { name: 'Assign check-in staff' }).click();
    await expect(page.locator('#as-one')).toHaveCount(0);
    const hilton = page.locator('tr[data-place]', { hasText: 'Hilton' });
    await expect(hilton).toContainText('Not assigned');
    await hilton.getByRole('checkbox').scrollIntoViewIfNeeded();
    await expect(hilton.locator('.chip')).toBeInViewport({ ratio: 1 }); // also on a phone, without scrolling the table
    await expect(page.locator('#as-go')).toBeDisabled();
    await hilton.getByRole('checkbox').check();
    await shot(page, `page-${name}`);
    await page.getByRole('button', { name: 'Assign 1 residence' }).click();
    const drawer = page.locator('.drawer');
    await expect(drawer.locator('#as-save')).toBeDisabled();
    await drawer.locator('.as-person', { hasText: 'Yusuf' }).click();
    await expect(drawer).toContainText('2 of 2 travelers ticked');
    await shot(page, `panel-${name}`);
    await drawer.getByRole('button', { name: 'Assign to Yusuf' }).click();
    await expect(hilton).toContainText('Yusuf');
    await expect(hilton).not.toContainText('Not assigned');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // The team schedule names him on his building; Backend sees the name too, read only.
    await page.goto('/operations-manager/index.html#/teams');
    const day = page.locator('#team-day');
    await expect(day).toBeVisible();
    for (const value of await day.locator('option').evaluateAll((o) => o.map((x) => /** @type {HTMLOptionElement} */ (x).value))) {
      await day.selectOption(value);
      if (await page.locator('tr[data-team]', { hasText: 'Hilton' }).count()) break;
    }
    await expect(page.locator('tr[data-team]', { hasText: 'Hilton' }).locator('[data-staff]')).toHaveText('Yusuf');
    await expect(page.locator('tr[data-team]', { hasText: 'Al Noor' }).getByRole('link', { name: 'Not assigned' })).toHaveAttribute('href', '#/assign/FLT-SV-1821');
    await page.evaluate(() => { window.print = () => {}; });
    await shot(page, `teams-${name}`);
    await signIn(page, 'backend-team', 'BE-001');
    await page.goto('/backend-team/index.html#/checkin/f/FLT-SV-1821');
    await expect(page.locator('.desk-row', { hasText: 'Guest 0' })).toContainText('Assigned to Yusuf');
    await expect(page.locator('.desk-row', { hasText: 'Guest 2' })).not.toContainText('Assigned to');
    await shot(page, `desk-${name}`);

    // Yusuf: the message (with the role's own ones), his residence first, and he can start it.
    await signIn(page, 'checkin-staff', yusuf);
    await expect(page.locator('#bell-badge-count')).toHaveText(/\d/);
    await page.goto('/checkin-staff/index.html#/f/FLT-SV-1821');
    const mine = page.locator('[data-whose="mine"]');
    await expect(mine.locator('.stop')).toContainText('Hilton');
    await expect(mine.getByRole('button', { name: 'Start route for 2' })).toBeVisible();
    await expect(page.locator('[data-whose="open"]')).toContainText('Al Noor');
    await expect(page.locator('.cust-status').first()).toHaveText('To visit');
    await expect(page.locator('[data-whose="other"]')).toHaveCount(0);
    await shot(page, `yusuf-${name}`);
    await page.locator('#bell-btn').click();
    await expect(page.locator('.bell-dropdown')).toContainText('1 residence assigned to you');
    await page.locator('.bell-dropdown').getByRole('button', { name: /mark all/i }).click();
    await expect(page.locator('#bell-badge-count')).toHaveClass(/visually-hidden/);

    // Omar: folded under Other staff, no button to start, and the fold survives the page's own redraw.
    await page.evaluate(async () => (await import('/checkin-staff/js/store.js')).setSession(null));
    await signIn(page, 'checkin-staff', 'CHK-001');
    await expect(page.locator('.flt-card', { hasText: 'SV 1821' })).toContainText('2 with other staff');
    await page.goto('/checkin-staff/index.html#/f/FLT-SV-1821');
    const other = page.locator('details[data-whose="other"]');
    await expect(other).toContainText('Yusuf');
    await expect(other.locator('.stop')).toBeHidden();
    await other.locator('summary').click();
    await expect(other.locator('.stop')).toBeVisible();
    await expect(other.getByRole('button', { name: /Start route/ })).toHaveCount(0);
    await page.waitForTimeout(3500);
    await expect(other.locator('.stop')).toBeVisible();
    await shot(page, `omar-${name}`);
    await other.locator('.cust').first().click();
    await expect(page.locator('[data-not-yours]')).toContainText('Assigned to Yusuf');
    await expect(page.getByRole('button', { name: 'Start route' })).toHaveCount(0);

    // Yusuf sets off; Ops sends Omar instead, with a reason, from the residence's menu.
    await page.evaluate(async () => {
      const { getStore } = await import('/shared/store.js'); const av = await import('/shared/services/addressVisitService.js');
      const st = getStore(); const s = st.get(); const y = s.users.find((u) => u.name === 'Yusuf');
      av.startRouteAtAddress(s, s.collectionAssignments.filter((a) => a.assigned_staff_id === y.id).map((a) => a.id), {}, { user: y, now: Date.now() });
      st.save();
    });
    await page.goto('/operations-manager/index.html#/assign/FLT-SV-1821');
    await expect(hilton).toContainText('2 on the way');
    await hilton.getByRole('button', { name: /More actions/ }).click();
    await page.getByRole('menuitem', { name: 'Change person' }).click();
    await drawer.locator('.as-person', { hasText: 'Omar' }).click();
    await expect(drawer.locator('#as-save')).toHaveText('Say why first');
    await drawer.locator('#as-why').pressSequentially('Car broke down');
    await shot(page, `change-${name}`);
    await drawer.getByRole('button', { name: 'Assign to Omar' }).click();
    await expect(hilton).toContainText('Omar');
    await expect(hilton).toContainText('2 to visit');

    // Disabling or moving Omar would leave Hilton with nobody: Ops is told first, and can stop.
    await page.goto('/operations-manager/index.html#/staff');
    const omar = page.locator('tbody tr', { hasText: 'CHK-001' });
    await omar.getByRole('combobox').selectOption('AREA-SHISHA');
    await expect(page.locator('.modal')).toContainText('Omar still has 1 residence in other areas: 1 on SV 1821');
    await page.locator('.modal').getByRole('button', { name: 'Cancel' }).click();
    await expect(omar.getByRole('combobox')).toHaveValue('*');
    await omar.getByRole('button', { name: /More actions/ }).click();
    await page.getByRole('menuitem', { name: 'Disable account' }).click();
    await expect(page.locator('#d-left')).toContainText('Omar still has 1 residence');
    await shot(page, `disable-${name}`);
    expect(errors).toEqual([]);
  });
}
