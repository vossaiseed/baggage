/** Ops Flights page: Delayed · On time · Completed · Cancelled (docs/ops-flight-groups-plan.md), with real clicks. */
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; });
});

const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/ops-groups-${name}.png`, fullPage: true }) : null);

/** Four flights, one per group, and nothing else. */
async function board(page) {
  await page.goto('/index.html');
  await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js'); const { makeFlight, makeBag } = await import('/shared/models.js');
    const st = getStore(); const s = st.get(); const H = 3600e3; const at = (h) => new Date(Date.now() + h * H).toISOString();
    s.flights = [
      makeFlight({ id: 'FLT-SV-901', code: 'SV 901', airline_code: 'SV', route: 'JED → CGK', cut_off_at: at(0.25), status: 'Scheduled' }),
      makeFlight({ id: 'FLT-SV-902', code: 'SV 902', airline_code: 'SV', route: 'JED → KUL', cut_off_at: at(8), status: 'Scheduled' }),
      makeFlight({ id: 'FLT-SV-903', code: 'SV 903', airline_code: 'SV', route: 'JED → ISB', cut_off_at: at(-2), status: 'Scheduled' }),
      makeFlight({ id: 'FLT-SV-904', code: 'SV 904', airline_code: 'SV', route: 'JED → DAC', cut_off_at: at(6), status: 'Cancelled', cancel_reason: 'Storm' }),
    ];
    const bag = (id, flight, status) => makeBag({ id, flight_id: flight, status, airline_tag_no: `065900${id.slice(-4)}` });
    s.bags = [bag('BAG-0001', 'FLT-SV-901', 'Screened'), bag('BAG-0002', 'FLT-SV-902', 'Tag Assigned'), bag('BAG-0003', 'FLT-SV-903', 'Loaded on Aircraft'), bag('BAG-0004', 'FLT-SV-904', 'Rebooked')];
    s.exceptions = [];
    st.save();
  });
  await page.goto('/operations-manager/index.html#/login');
  await page.fill('#employeeId', 'OPS-001');
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  await expect(page.locator('#app-shell')).toBeVisible();
}

const codes = (page, group) => page.locator(`[data-group="${group}"] .flight-row h3`).allInnerTexts();

for (const [name, size] of /** @type {[string, {width:number,height:number}][]} */ ([['desktop', { width: 1366, height: 850 }], ['phone', { width: 390, height: 800 }]])) {
  test(`flights sit in Delayed, On time, Completed and Cancelled; the tiles count and filter them (${name})`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.setViewportSize(size);
    await board(page);

    await expect(page.locator('.fg-tile')).toHaveText([/1\s*Delayed/, /1\s*On time/, /1\s*Completed/, /1\s*Cancelled/]);
    await expect(page.locator('[data-group]')).toHaveCount(4);
    expect((await codes(page, 'delayed'))[0]).toContain('SV 901');
    expect((await codes(page, 'on_time'))[0]).toContain('SV 902');
    const late = page.locator('[data-flight="FLT-SV-901"]');
    await expect(late.locator('[data-group-chip]')).toHaveText('Will miss cut-off');
    await expect(late.locator('[data-group-reason]')).toContainText('not at the airport');
    await expect(page.locator('[data-flight="FLT-SV-902"] [data-group-chip]')).toHaveText('On time');
    await expect(page.locator('#app')).not.toContainText(/\bAmber\b|\bRed\b|On schedule/);
    await expect(page.locator('.next-card')).toContainText(/SV 901 · \d+ \w{3} is delayed: will miss cut-off/);

    // Completed is open: SV 903 is ready to close, so Ops has something to do; its button is Closure
    const done = page.locator('[data-flight="FLT-SV-903"]');
    await expect(done.locator('[data-group-chip]')).toHaveText('Ready to close');
    await expect(done.locator('.action-bar > .btn')).toHaveText('Closure');
    // Cancelled with nothing left to rebook starts folded
    await expect(page.locator('#fg-cancelled')).toBeHidden();
    await page.locator('[data-fold="cancelled"]').click();
    await expect(page.locator('[data-flight="FLT-SV-904"] [data-group-reason]')).toContainText('Storm');
    await shot(page, name);

    // a tile shows only its group; tapping it again shows all
    await page.locator('[data-only="delayed"]').click();
    await expect(page.locator('[data-group]')).toHaveCount(1);
    await expect(page.locator('[data-only="delayed"]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('[data-only="delayed"]').click();
    await expect(page.locator('[data-group]')).toHaveCount(4);
    // folding Delayed by hand hides it, unfolding brings it back
    await page.locator('[data-fold="delayed"]').click();
    await expect(page.locator('#fg-delayed')).toBeHidden();
    await expect(page.locator('[data-fold="delayed"]')).toBeFocused();
    await page.locator('[data-fold="delayed"]').click();
    await expect(page.locator('#fg-delayed')).toBeVisible();

    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });
}

test('a flight moves group on its own when its bags catch up, and Closed flights start folded', async ({ page }) => {
  await board(page);
  await expect(page.locator('[data-flight="FLT-SV-901"]')).toBeVisible();
  await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js'); const st = getStore(); const s = st.get();
    s.bags.find((b) => b.id === 'BAG-0001').status = 'Received at Airport';
    const f = s.flights.find((x) => x.id === 'FLT-SV-903'); f.status = 'Completed'; f.completed_at = new Date().toISOString();
    st.save();
  });
  await page.reload();
  await expect(page.locator('.fg-tile')).toHaveText([/0\s*Delayed/, /2\s*On time/, /1\s*Completed/, /1\s*Cancelled/]);
  await expect(page.locator('#fg-completed')).toBeHidden();
  await expect(page.locator('#fg-delayed')).toContainText('No flight is late.');
  await page.locator('[data-only="completed"]').click();
  await expect(page.locator('[data-flight="FLT-SV-903"] [data-group-chip]')).toHaveText('Closed');
});
