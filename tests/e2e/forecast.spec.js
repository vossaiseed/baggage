/** Ops → Forecast and the Window Monitor (docs/forecast-plan.md), with real clicks. */
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; });
});

const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/forecast-${name}.png`, fullPage: true }) : null);

/**
 * Five flights: one past its cut-off with bags on the road, one at risk (collection closes in 30 min, visits left),
 * one on time, one imported (provisional, 48 h ahead) and one later than 24 h with a real cut-off.
 */
async function board(page) {
  await page.goto('/index.html');
  await page.evaluate(async () => {
    const { getStore } = await import('/shared/store.js');
    const st = getStore(); const s = st.get(); const H = 3600e3; const at = (h) => new Date(Date.now() + h * H).toISOString();
    const set = (code, h, extra = {}) => Object.assign(s.flights.find((f) => f.code === code), { cut_off_at: at(h), cut_off_provisional: false, ...extra });
    set('SV 1821', -10 / 60);
    s.bags.filter((b) => b.flight_id === 'FLT-SV-1821').forEach((b) => { b.status = 'In Transit to Airport'; });
    set('GA 981', 4.5);
    set('PK 760', 10);
    set('GA 7005', 48, { cut_off_provisional: true });
    const extra = s.flights.find((f) => f.status === 'Cancelled');
    if (extra) Object.assign(extra, { status: 'Scheduled', cut_off_at: at(30) });
    s.exceptions = [];
    // The sample flights carry no airline documents, which would make PK 760 At risk too ("airline documents missing",
    // tested in airlineDocsTimeline.test.js): count them as received, so each flight shows the rule it is here for.
    const { expectedDocs } = await import('/shared/services/airlineDocsService.js');
    for (const f of s.flights) { const e = expectedDocs(s, f.id); f.airline_docs = { received_at: at(-1), boarding_passes: e.boardingPasses, tags: e.tags, late: false }; f.airline_pack_received = { at: at(-1), late: false }; }
    st.save();
  });
}

async function signIn(page, app, id) {
  await page.goto(`/${app}/index.html#/login`);
  await page.fill('#employeeId', id);
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  await expect(page.locator('#app-shell, .wb-shell').first()).toBeVisible();
}

for (const [name, size] of /** @type {[string, {width:number,height:number}][]} */ ([['desktop', { width: 1366, height: 850 }], ['phone', { width: 390, height: 800 }]])) {
  test(`Ops Forecast: past cut-off on top, at risk says why, imported flights to confirm, tiles filter (${name})`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.setViewportSize(size);
    await board(page);
    await signIn(page, 'operations-manager', 'OPS-001');
    await page.goto('/operations-manager/index.html#/forecast');

    await expect(page.locator('[data-section="past"] [data-flight]')).toHaveCount(1);
    const late = page.locator('[data-flight="FLT-SV-1821"]');
    await expect(late).toContainText('P1');
    await expect(late.locator('[data-outlook]')).toHaveText('Will miss cut-off');
    const risk = page.locator('[data-flight="FLT-GA-981"]');
    await expect(risk.locator('[data-outlook]')).toHaveText('At risk');
    await expect(risk.locator('[data-reason]')).toContainText('residence collection closes in 30 min');
    await expect(risk.locator('.window-bar [data-now]')).toHaveAttribute('data-seg', 'collection');
    await expect(page.locator('[data-flight="FLT-PK-760"] [data-outlook]')).toHaveText('On time');
    await expect(page.locator('[data-confirm="FLT-GA-7005"]')).toContainText('Provisional cut-off');
    await expect(page.locator('[data-later]')).toContainText('1 more flight(s) after the next 24 hours');
    await expect(page.locator('#app')).not.toContainText(/\bAmber\b|\bRed\b|On schedule|Recomputed every/);
    await expect(page.locator('.fg-tile')).toHaveText([/1\s*Will miss cut-off/, /0\s*Behind/, /1\s*At risk/, /1\s*On time/]);
    await shot(page, name);

    await page.locator('[data-only="risk"]').click();
    await expect(page.locator('[data-flight]')).toHaveCount(1);
    await expect(page.locator('[data-confirm]')).toHaveCount(0);
    await page.locator('[data-only="risk"]').click();
    await expect(page.locator('[data-flight]')).toHaveCount(3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });
}

test('Edit cut-off on an imported flight moves it into the next 24 hours', async ({ page }) => {
  await board(page);
  await signIn(page, 'operations-manager', 'OPS-001');
  await page.goto('/operations-manager/index.html#/forecast');
  await page.locator('[data-confirm="FLT-GA-7005"] [data-edit]').click();
  const local = await page.evaluate(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .format(new Date(Date.now() + 8 * 3600e3)).replace(', ', 'T'));
  await page.fill('#e-cut', local);
  await page.click('#e-go');
  await expect(page.locator('[data-confirm]')).toHaveCount(0);
  await expect(page.locator('[data-section="next"] [data-flight="FLT-GA-7005"]')).toBeVisible();
});

test('the Window Monitor shows the same flights, words and window bar, and names the flights waiting for a cut-off', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await board(page);
  await signIn(page, 'window-monitor', 'MON-001');
  await expect(page.locator('[data-section="past"] [data-flight="FLT-SV-1821"]')).toBeVisible();
  await expect(page.locator('[data-flight="FLT-GA-981"] [data-outlook]')).toHaveText('At risk');
  await expect(page.locator('[data-flight="FLT-PK-760"] .window-bar')).toBeVisible();
  await expect(page.locator('.wb-status')).toContainText('1 will miss cut-off');
  await expect(page.locator('.wb-status')).toContainText('1 at risk');
  await expect(page.locator('[data-later]')).toContainText('waiting for a real cut-off: GA 7005');
  await expect(page.locator('#app')).not.toContainText(/\bamber\b|\bred\b|All on schedule|recomputed every/);
  await shot(page, 'monitor');
  expect(errors).toEqual([]);
});

test('Areas and Reports use the same words: On time · At risk · Behind · Will miss cut-off', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await board(page);
  await signIn(page, 'operations-manager', 'OPS-001');
  await page.goto('/operations-manager/index.html#/areas');
  await expect(page.locator('[data-area]').first()).toBeVisible();
  const words = await page.locator('[data-area] [data-outlook]').allInnerTexts();
  expect(words.length).toBeGreaterThan(0);
  for (const w of words) expect(['On time', 'At risk', 'Behind', 'Will miss cut-off']).toContain(w.trim());
  await expect(page.locator('#app')).not.toContainText(/\bAmber\b|\bRed\b|On schedule/);
  await shot(page, 'areas');

  await page.goto('/operations-manager/index.html#/reports');
  await page.getByRole('tab', { name: 'All', exact: true }).click();
  const row = (code) => page.locator('tr', { hasText: code }).first();
  await expect(row('GA 981').locator('[data-outlook]')).toHaveText('At risk');
  await expect(row('SV 1821').locator('[data-outlook]')).toHaveText('Will miss cut-off');
  await expect(row('PK 760').locator('[data-outlook]')).toHaveText('On time');
  await expect(page.locator('#app')).not.toContainText(/\bAmber\b|\bRed\b|On schedule/);
  expect(errors).toEqual([]);
});

test('Transport\'s Window board uses the same words as Ops → Areas', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await board(page);
  await signIn(page, 'operations-manager', 'OPS-001');
  await page.goto('/operations-manager/index.html#/areas');
  await expect(page.locator('[data-area]').first()).toBeVisible();
  const opsWords = Object.fromEntries(await page.locator('[data-area]').evaluateAll((els) => els.map((e) => [e.dataset.area, e.querySelector('[data-outlook]')?.textContent.trim()])));

  await signIn(page, 'transport', 'TM-001');
  await page.goto('/transport/index.html#/window');
  await expect(page.locator('[data-area]').first()).toBeVisible();
  const tmWords = Object.fromEntries(await page.locator('[data-area]').evaluateAll((els) => els.map((e) => [e.dataset.area, e.querySelector('[data-outlook]')?.textContent.trim()])));
  expect(Object.keys(tmWords).length).toBeGreaterThan(0);
  for (const [id, w] of Object.entries(tmWords)) {
    expect(['On time', 'At risk', 'Behind', 'Will miss cut-off']).toContain(w);
    if (opsWords[id]) expect(w).toBe(opsWords[id]);
  }
  await expect(page.locator('#app')).not.toContainText(/\bAmber\b|\bRed\b|On schedule/);
  await shot(page, 'transport-window');
  expect(errors).toEqual([]);
});
