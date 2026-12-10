/**
 * Capture each departure role's home screen, in both themes, to `docs/baseline/`.
 *
 * This is a before/after record for the UI simplification work, NOT a visual-regression gate:
 * Phases 3–5 deliberately redesign these screens, so an assertion that they look unchanged would
 * be noise. Re-run it after a phase lands and compare the folders by eye.
 *
 *   npm run shots              → docs/baseline/
 *   npm run shots -- phase3    → docs/baseline-phase3/
 *
 * Needs the dev server (`npm run dev`); it starts one itself if 5173 is free.
 */
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'http://127.0.0.1:5173';
const label = process.argv[2] || 'baseline';
const outDir = resolve(root, 'docs', label === 'baseline' ? 'baseline' : `baseline-${label}`);

/** Every departure role, with the demo account that reaches its home screen. */
const ROLES = [
  { app: 'backend-team', id: 'BE-001', name: 'Backend Team' },
  { app: 'checkin-staff', id: 'CHK-001', name: 'Check-in Staff' },
  { app: 'transport', id: 'TM-001', name: 'Transport Manager' },
  { app: 'transport', id: 'TS-001', name: 'Transport Staff', suffix: 'staff' },
  { app: 'warehouse-staff', id: 'WM-001', name: 'Warehouse Manager' },
  { app: 'airport-coordinator', id: 'APC-001', name: 'Airport Coordinator' },
  { app: 'operations-manager', id: 'OPS-001', name: 'Operations Manager' },
  { app: 'window-monitor', id: 'MON-001', name: 'Window Monitor' },
  { app: 'system-admin', id: 'ADM-001', name: 'System Admin', otp: '123456' },
  // The Traveller signs in by Nusuk ID + passport, then OTP — a different form from the consoles.
  { app: 'pilgrim', name: 'Traveller', traveler: { id: '2000000001', passport: 'C1234567' }, otp: '123456' },
];

async function up() {
  try {
    const r = await fetch(`${BASE}/index.html`);
    if (r.ok) return null;
  } catch { /* not running yet */ }
  const proc = spawn('npx', ['http-server', '.', '-p', '5173', '-c-1', '--silent'], { cwd: root, stdio: 'ignore', detached: true });
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250));
    try { if ((await fetch(`${BASE}/index.html`)).ok) return proc; } catch { /* keep waiting */ }
  }
  throw new Error('dev server did not come up on 5173');
}

const server = await up();
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome' });
let shots = 0;

for (const theme of /** @type {const} */ (['light', 'dark'])) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme });
  const page = await ctx.newPage();

  // One fresh seed per theme pass, so every role reads the same demo data.
  await page.goto(`${BASE}/operations-manager/index.html?seed=departure#/login`);
  await page.waitForLoadState('networkidle');
  await page.evaluate((t) => localStorage.setItem('rabel_theme', t), theme);

  for (const role of ROLES) {
    const file = `${role.app}${role.suffix ? `-${role.suffix}` : ''}-${theme}.png`;
    try {
      await page.goto(`${BASE}/${role.app}/index.html#/login`);
      if (role.traveler) {
        await page.fill('#idOrRef', role.traveler.id);
        await page.fill('#passport', role.traveler.passport);
      } else {
        await page.fill('#employeeId', role.id);
        await page.fill('#pin', '1234');
      }
      await page.click('button[type="submit"]');
      if (role.otp) {
        await page.fill('#otp', role.otp);
        await page.click('button[type="submit"]');
      }
      await page.locator('.sidebar, .wb-topbar, .tabbar').first().waitFor({ state: 'visible', timeout: 10000 });
      await page.waitForTimeout(600); // let the first poll paint
      await page.screenshot({ path: resolve(outDir, file) });
      shots++;
      console.log(`  ${file.padEnd(40)} ${role.name}`);
    } catch (err) {
      console.error(`  ${file.padEnd(40)} FAILED — ${err.message.split('\n')[0]}`);
    }
    await page.evaluate(() => Object.keys(localStorage)
      .filter((k) => k.startsWith('rabel_session'))
      .forEach((k) => localStorage.removeItem(k)));
  }
  await ctx.close();
}

await browser.close();
if (server) process.kill(-server.pid);
console.log(`\n${label}: ${shots} screenshot(s) → ${outDir.replace(root + '/', '')}`);
