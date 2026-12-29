/**
 * Scan-scope guards (docs/checkin-only-tag-scan-plan.md).
 *
 * Rule: a bag's airline tag is scanned exactly ONCE, by Check-in Staff at the residence. Every later hand-off scans
 * the TRUCK's QR and matches the bag count; a difference is found by ticking bags off a list, never by scanning them.
 *
 * One exception, asked for by the owner: before a prohibited item is recorded, the Warehouse Manager scans the tag of the
 * bag it was found in (docs/prohibited-items-plan.md §12). It identifies the bag and moves nothing, so it is allowed in
 * that one service and that one dialog only.
 *
 * These read the source, not the behaviour, on purpose: they fail the day anyone adds a second place that scans a
 * bag's tag, whichever role or screen it is in. They are written to FAIL on the code as it stood before the plan
 * (the Warehouse Loading, Airport Offload and SGS-dispute fallbacks) and to pass once those are removed.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROLE_PRESETS } from '../../shared/rbac.js';
import * as wh from '../../shared/services/warehouseService.js';
import * as ap from '../../shared/services/airportService.js';
import * as ck from '../../shared/services/checkinService.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** The only step of the bag's journey that scans a BAG. */
const BAG_TAG_STEP = 'RESIDENCE_AIRLINE_TAG';
/** At the door the Check-in Staff also scan the TRAVELER's documents: the Nusuk ID card and the airline's boarding pass. Neither is a bag. */
const PERSON_STEPS = ['RESIDENCE_NUSUK_ID', 'RESIDENCE_BOARDING_PASS'];
/** The one exception: which bag was a prohibited item found in? */
const CHECK_STEP = 'WAREHOUSE_SECURITY_TAG';
const CHECK_SCREEN = 'warehouse-staff/js/views/scanBag.js';
/** Steps that scan a TRUCK (QR). They are not bag-tag scans and stay. */
const TRUCK_STEPS = ['COLLECTION_TRUCK_QR', 'WAREHOUSE_TRUCK_QR', 'WAREHOUSE_AIRPORT_TRUCK_QR', 'AIRPORT_TRUCK_QR'];
/** Per-bag scan functions the plan removes. */
const REMOVED_EXPORTS = { warehouse: ['scanBagToAirportTruck'], airport: ['scanBagAtAirport', 'scanDisputedTag'] };

/** Every live .js file under `dir` (no vendor, no hidden pre-v7 views, no tests, no node_modules). */
function liveFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'vendor' || name === '_legacy' || name === 'tests' || name === 'docs' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) liveFiles(p, out);
    else if (name.endsWith('.js') && !name.startsWith('legacy-')) out.push(p);
  }
  return out;
}
const rel = (p) => relative(ROOT, p).split('\\').join('/');
const read = (p) => readFileSync(p, 'utf8');

/** `{ file → [step, …] }` for every `step: 'X_Y'` literal handed to recordScan in the services. */
function scanStepsByService() {
  const dir = join(ROOT, 'shared', 'services');
  const out = {};
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.js'))) {
    const steps = [...read(join(dir, name)).matchAll(/\bstep:\s*'([A-Z][A-Z_]+)'/g)].map((m) => m[1]);
    if (steps.length) out[name] = [...new Set(steps)];
  }
  return out;
}

describe('the airline tag is scanned in one place only: Check-in', () => {
  it('only checkinService (and the prohibited-item check) records a bag-tag scan; every other service records truck QR scans only', () => {
    const byService = scanStepsByService();
    expect([...byService['checkinService.js']].sort()).toEqual([BAG_TAG_STEP, ...PERSON_STEPS].sort());
    expect(byService['securityCheckService.js']).toEqual([CHECK_STEP]);
    for (const [file, steps] of Object.entries(byService)) {
      if (file === 'checkinService.js' || file === 'securityCheckService.js') continue;
      for (const step of steps) expect(TRUCK_STEPS, `${file} records "${step}", which scans a bag`).toContain(step);
    }
    // and each truck step is really there — a guard that scans nothing would pass for the wrong reason
    const all = Object.values(byService).flat();
    for (const step of TRUCK_STEPS) expect(all, `${step} is missing`).toContain(step);
  });

  it('no service exports a per-bag scan other than Check-in\'s scanTag', () => {
    for (const name of REMOVED_EXPORTS.warehouse) expect(wh, `warehouseService still exports ${name}`).not.toHaveProperty(name);
    for (const name of REMOVED_EXPORTS.airport) expect(ap, `airportService still exports ${name}`).not.toHaveProperty(name);
    expect(typeof ck.scanTag).toBe('function');
  });

  it('only the Check-in app, and the prohibited-item dialog, mount a scanner that asks for an airline tag', () => {
    const offenders = [];
    for (const file of liveFiles(ROOT)) {
      const src = read(file);
      // shared/ui/scanner.js is the generic component: it only mentions the hint in its doc comment
      if (rel(file) === 'shared/ui/scanner.js' || rel(file).startsWith('checkin-staff/') || !/createScanner\(/.test(src)) continue;
      if (/hint:[^\n]*airline tag/i.test(src) || /setHint\([^)]*airline tag/i.test(src)) offenders.push(rel(file));
    }
    expect(offenders, 'these screens still ask for a bag\'s airline tag').toEqual([CHECK_SCREEN]);
    // … and Check-in still does: its scanner feeds scanTag
    const checkin = read(join(ROOT, 'checkin-staff/js/views/assignment.js'));
    expect(checkin).toMatch(/createScanner\(/);
    expect(checkin).toMatch(/ck\.scanTag\(/);
  });

  it('no screen outside Check-in calls a per-bag scan function', () => {
    const calls = /\b(scanBagToAirportTruck|scanBagAtAirport|scanDisputedTag|scanTag)\b/;
    const offenders = liveFiles(ROOT)
      .filter((f) => !rel(f).startsWith('shared/services/') && !rel(f).startsWith('checkin-staff/'))
      .filter((f) => calls.test(read(f)))
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it('only Check-in may attach a tag; every scan-capable role is for the truck QR', () => {
    const attachers = Object.values(ROLE_PRESETS).filter((r) => r.permissions.includes('tag:attach')).map((r) => r.id);
    expect(attachers).toEqual(['checkin']);
    // Backend, Ops, Admin, the Window Monitor and the Traveler hold no scan permission at all
    for (const id of ['backend', 'ops_manager', 'system_admin', 'window_monitor']) {
      const preset = Object.values(ROLE_PRESETS).find((r) => r.id === id);
      expect(preset, id).toBeTruthy();
      expect(preset.permissions, id).not.toContain('scan:record');
    }
  });
});
