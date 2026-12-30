/**
 * "Find the difference" in a real browser (docs/checkin-only-tag-scan-plan.md).
 *
 * After a wrong count, Warehouse Loading and Airport Offload show a CHECKLIST of the bags — tick the ones
 * that really are on / came off the truck — and SGS signs the Transport voucher with a refused bag cleared by a note. None of them
 * has a scanner: a bag's airline tag is scanned once, at check-in. The service rules are unit-tested; this
 * checks the screens the unit tests cannot see.
 *
 * The line is built inside the page with the real services (same origin, same `rabel_v7` key every app
 * reads), then the app under test is opened and driven with clicks and keys.
 */
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => { window.CHECKIN_CONFIG = { demoData: true, ...window.CHECKIN_CONFIG }; });
});

/** Walk one traveler's two bags through the real services up to `stage`. @returns {Promise<{tripId:string, bagIds:string[]}>} */
async function buildLine(page, stage) {
  await page.goto('/index.html');
  return page.evaluate(async (upTo) => {
    const [{ getStore }, be, ck, tr, wh, ap, tv] = await Promise.all([
      import('/shared/store.js'), import('/shared/services/backendService.js'), import('/shared/services/checkinService.js'),
      import('/shared/services/transportService.js'), import('/shared/services/warehouseService.js'), import('/shared/services/airportService.js'),
      import('/shared/services/transportVoucherService.js'),
    ]);
    const store = getStore();
    const s = store.get();
    const u = (id) => s.users.find((x) => x.id === id);
    const c = (id) => ({ user: u(id), now: Date.now() });
    const qr = (v) => ({ value: v, method: 'HANDHELD', symbology: 'QR' });
    const t = s.travelers.find((x) => x.nusuk_id === '2000000001');
    const a = s.collectionAssignments.find((x) => x.traveler_id === t.id);

    be.matchAndVerify(s, t.id, c('BE-001'));
    ck.startRoute(s, a.id, {}, c('CHK-001'));
    ck.markArrived(s, a.id, { gps: { lat: 21.4, lng: 39.8 } }, c('CHK-001'));
    ck.confirmIdentity(s, a.id, { nusukId: t.nusuk_id, last4: t.passport.slice(-4), photoOk: true }, c('CHK-001')); if (ck.boardingPassOf(t)) ck.handBoardingPass(s, a.id, { value: ck.boardingPassOf(t), method: 'MANUAL' }, c('CHK-001'));
    const bags = ck.activeBags(s, a);
    ck.recordWeights(s, a.id, Object.fromEntries(bags.map((b) => [b.id, 20])), c('CHK-001'));
    for (const b of bags) ck.scanTag(s, a.id, b.id, { value: b.airline_tag_no, method: 'HANDHELD', symbology: 'ITF' }, c('CHK-001'));
    ck.completeCheckin(s, a.id, c('CHK-001'));
    ck.handToTransport(s, a.id, c('CHK-001'));

    const stops = tr.dispatchableStops(s, u('TM-001'), { areaId: 'AREA-AZIZIYAH' });
    const trip = tr.dispatchCollectionTrip(s, { residenceIds: stops.map((r) => r.residence.id), driverId: 'DRV-001', truckId: 'TRK-001' }, c('TM-001'));
    for (const stop of trip.stops) tr.loadStop(s, trip.id, stop.residence_id, { presented: bags.length }, c('TM-001'));
    tr.departTrip(s, trip.id, c('TM-001'));
    tr.arriveAtWarehouse(s, trip.id, c('TM-001'));
    const bagIds = [...trip.bag_ids];
    wh.startReceiving(s, trip.id, qr(trip.truck_id), c('WM-001'));
    wh.completeReceiving(s, trip.id, c('WM-001'));
    const run = tr.dispatchAirportTrip(s, { warehouseId: 'WH-MAKKAH', driverId: 'DRV-002', truckId: 'TRK-002' }, c('TM-001'));
    wh.screenBags(s, bagIds, c('WM-001'));

    wh.scanAirportTruck(s, run.id, qr(run.truck_id), c('WM-001'));
    if (upTo !== 'loading') {
      wh.loadBagsOntoTruck(s, run.id, { bagIds, counted: bagIds.length }, c('WM-001'));
      tv.issueVoucher(s, run.id, { sealNo: 'SEAL-4471', idChecked: true }, c('WM-001'));
      tr.departForAirport(s, run.id, c('TM-001'));
      tr.arriveAtAirport(s, run.id, c('TM-001'));
      ap.checkSeal(s, run.id, { sealNo: 'SEAL-4471', intact: true }, c('APC-001'));
      ap.scanTruckAtAirport(s, run.id, qr(run.truck_id), c('APC-001'));
    }
    if (upTo === 'sgs') ap.confirmOffloadCount(s, run.id, bagIds.length, c('APC-001'));
    store.save();
    return { tripId: run.id, bagIds };
  }, stage);
}

const readState = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('rabel_v7')));

async function signIn(page, app, employeeId) {
  await page.goto(`/${app}/index.html#/login`);
  await page.fill('#employeeId', employeeId);
  await page.fill('#pin', '1234');
  await page.click('button[type="submit"]');
  await expect(page.locator('#app-shell')).toBeVisible();
}

test('Warehouse Loading: a wrong count shows a checklist, not a scanner, and loads only the ticked bag', async ({ page }) => {
  const { tripId, bagIds } = await buildLine(page, 'loading');
  await signIn(page, 'warehouse-staff', 'WM-001');
  await page.goto('/warehouse-staff/index.html#/loading');

  // pick both screened bags, then count one too few
  await page.locator('[data-pick-flight]').first().check();
  await page.fill('#counted', '1');
  await page.click('#load-go');

  await expect(page.getByRole('heading', { name: 'Find the difference' })).toBeVisible();
  await expect(page.locator('#scanner-host')).toHaveCount(0);
  await expect(page.locator('[data-tick]')).toHaveCount(2);
  await expect(page.locator('#load-ticked')).toBeDisabled();

  await page.locator('[data-tick]').first().check();
  await expect(page.locator('#load-ticked')).toBeEnabled();
  await page.click('#load-ticked');

  await expect.poll(async () => (await readState(page)).trips.find((t) => t.id === tripId).bag_ids.length).toBe(1);
  const s = await readState(page);
  const statuses = bagIds.map((id) => s.bags.find((b) => b.id === id).status).sort();
  expect(statuses).toEqual(['Loaded to Airport Truck', 'Screened']);
  // no bag-tag scan anywhere after check-in
  expect(s.scanEvents.filter((e) => e.bag_id).every((e) => e.step === 'RESIDENCE_AIRLINE_TAG')).toBe(true);
});

test('Airport Offload: a wrong count shows a checklist, not a scanner; the ticked bag is received and the other reported missing', async ({ page }) => {
  const { tripId, bagIds } = await buildLine(page, 'offload');
  await signIn(page, 'airport-coordinator', 'APC-001');
  await page.goto(`/airport-coordinator/index.html#/dep/offload/${tripId}`);

  await page.fill('#counted', '1');
  await page.click('#complete');

  await expect(page.getByRole('heading', { name: 'Find the difference' })).toBeVisible();
  await expect(page.locator('#scanner-host')).toHaveCount(0);
  await expect(page.locator('[data-tick]')).toHaveCount(2);
  await expect(page.locator('#receive-ticked')).toBeDisabled();

  await page.locator('[data-tick]').first().check();
  await expect(page.locator('#receive-ticked')).toBeEnabled();
  await expect(page.locator('#receive-ticked')).toContainText('Report 1 missing and receive 1');
  await page.click('#receive-ticked');
  await page.locator('[data-act="confirm"]').click();

  await expect.poll(async () => (await readState(page)).trips.find((t) => t.id === tripId).offload.completed_at).toBeTruthy();
  const s = await readState(page);
  const statuses = bagIds.map((id) => s.bags.find((b) => b.id === id).status).sort();
  expect(statuses).toEqual(['In Transit to Airport', 'Received at Airport']);
  expect(s.trips.find((t) => t.id === tripId).offload.missing_bag_ids).toHaveLength(1);
  expect(s.exceptions.some((e) => e.type === 'Count Mismatch' && e.severity === 'High' && /Missing:/.test(e.notes))).toBe(true);
  expect(s.scanEvents.filter((e) => e.bag_id).every((e) => e.step === 'RESIDENCE_AIRLINE_TAG')).toBe(true);
});

/** How many pixels of a saved signature are drawn on: a blank picture is not a signature. */
const ink = (img) => img.evaluate(async (/** @type {HTMLImageElement} */ i) => {
  await i.decode();
  const c = document.createElement('canvas');
  [c.width, c.height] = [i.naturalWidth, i.naturalHeight];
  const g = c.getContext('2d');
  g.drawImage(i, 0, 0);
  return g.getImageData(0, 0, c.width, c.height).data.filter((v, n) => n % 4 === 3 && v > 60).length;
});

for (const [name, size] of Object.entries({ desktop: { width: 1360, height: 900 }, phone: { width: 390, height: 844 } })) {
  test(`SGS signs the Transport voucher with a finger, leaves a refused bag out, and signs for it later (${name})`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.setViewportSize(size);
    const { tripId, bagIds } = await buildLine(page, 'sgs');
    await signIn(page, 'airport-coordinator', 'APC-001');
    await expect(page.locator('#app')).toContainText('1 truck waiting for the SGS signature');
    await page.goto('/airport-coordinator/index.html#/dep/voucher'); // the old page leads to the new one
    await expect(page).toHaveURL(/#\/dep\/sgs$/);
    await page.getByRole('link', { name: 'Open the voucher' }).click();
    await expect(page.locator('#scanner-host')).toHaveCount(0);

    const draw = async () => {
      await page.locator('#pad canvas').scrollIntoViewIfNeeded();
      const box = await page.locator('#pad canvas').boundingBox();
      await page.mouse.move(box.x + 30, box.y + 90);
      await page.mouse.down();
      for (const [x, y] of [[70, 40], [110, 110], [160, 50], [220, 95]]) await page.mouse.move(box.x + x, box.y + y, { steps: 4 });
      await page.mouse.up();
    };

    await page.locator('#officer').pressSequentially('Capt. Saleh');
    await expect(page.locator('#sign')).toBeDisabled();
    await expect(page.locator('#sign-hint')).toContainText('signs in the box');
    await page.locator('[data-refuse]').first().click();
    await page.locator('#reason').pressSequentially('Tag unreadable');
    await page.getByRole('button', { name: 'Leave it out' }).click();
    await expect(page.locator('.overlay')).toHaveCount(0);
    await expect(page.locator('.chip', { hasText: 'Refused: Tag unreadable' })).toBeVisible();
    await expect(page.locator('#officer')).toHaveValue('Capt. Saleh'); // not lost by the refusal
    await draw();
    await expect(page.locator('#sign')).toHaveText('Sign for 1 bag(s)');
    // the data sync asks this before it redraws a page; a drawing must count as unsaved work
    expect(await page.locator('#unsaved').evaluate((/** @type {HTMLInputElement} */ c) => c.checked !== c.defaultChecked)).toBe(true);
    // the sidebar sliding open, or a phone turned sideways, resizes the box: the drawing must be there again at once, or a
    // tap on Sign in that moment saves a blank picture (this observer runs right after the pad's own)
    expect(await page.locator('#pad').evaluate((/** @type {HTMLElement} */ box) => new Promise((resolve) => {
      const c = box.querySelector('canvas');
      let first = true;
      new ResizeObserver((_, me) => {
        if (first) { first = false; box.style.width = '80%'; return; }
        me.disconnect();
        const drawn = c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, n) => n % 4 === 3 && v > 60);
        box.style.width = '';
        resolve(drawn);
      }).observe(c);
    }))).toBe(true);
    await page.locator('#sign').click();
    await expect(page.locator('#signatures')).toContainText('Capt. Saleh (SGS)');
    expect(await ink(page.locator('#signatures img').first())).toBeGreaterThan(100);

    await page.locator('[data-accept] input').fill('Read the tag with the officer');
    await page.getByRole('button', { name: 'SGS takes it now' }).click();
    await page.locator('#officer').pressSequentially('Capt. Saleh');
    await page.setInputFiles('#paper', 'docs/baseline/airport-coordinator-light.png');
    await expect(page.locator('#paper-state')).toHaveText('Photo ready.');
    await draw();
    await page.locator('#sign').click();
    await expect(page.locator('[data-sgs-signature]')).toHaveCount(2);
    await expect(page.locator('#sign-form')).toHaveCount(0);
    expect(await ink(page.locator('#signatures img').nth(1))).toBeGreaterThan(100);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.goto('/airport-coordinator/index.html#/dep/sgs');
    await expect(page.locator('#signed')).toContainText('Capt. Saleh');

    const s = await readState(page);
    expect(bagIds.map((id) => s.bags.find((b) => b.id === id).status)).toEqual(['Handed to Airport Authority', 'Handed to Airport Authority']);
    const trip = s.trips.find((t) => t.id === tripId);
    expect(trip.sgs_signatures).toHaveLength(2);
    expect(trip.sgs_signatures[1].photo).toMatch(/^data:image\/jpeg/);
    expect(s.scanEvents.filter((e) => e.bag_id).every((e) => e.step === 'RESIDENCE_AIRLINE_TAG')).toBe(true);

    // Backend confirms the flight as loaded straight after the signature
    await signIn(page, 'backend-team', 'BE-001');
    await page.goto('/backend-team/index.html#/manifest');
    await page.locator('[data-confirm]:not([disabled])').click();
    await expect.poll(async () => (await readState(page)).bags.filter((b) => bagIds.includes(b.id) && b.status === 'Loaded on Aircraft').length).toBe(2);
    expect(errors).toEqual([]);
  });
}
