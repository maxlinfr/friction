// On-device tuning panel (CFG.tuning). Runs at iPhone width (375 px): the phone has no address
// bar and no Web Inspector, so this panel is the owner's only console.
import { test, expect } from './helpers.js';

const TUNING = { tuning: true, engine: 'engine-test-1', app: 'app-test-2' };
const panelSel = '[data-fr-tune="panel"]';
const btnSel = '[data-fr-tune="button"]';
const field = (key) => `[data-fr-key="${key}"]`;
const tuneStore = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('__fr_tune')));

test.use({ viewport: { width: 375, height: 667 } });

// Console errors fail these tests too (pageerror is already checked for every test).
let consoleErrors = [];
test.beforeEach(async ({ page }) => {
  consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
});
test.afterEach(async () => {
  expect(consoleErrors, 'console errors').toEqual([]);
});

async function openPanel(ig, page) {
  await ig.runFor(1000); // the 1 s tick (re)attaches the button if needed
  await page.click(btnSel);
  await expect(page.locator(panelSel)).toBeVisible();
}

test.describe('tuning panel', () => {
  test('hidden without CFG.tuning, and saved overrides are not applied', async ({ ig, page }) => {
    await ig.open('/reels/', { tune: { T: { videoStart: { base: 2222 } }, intensity: 0 } });
    await ig.runFor(3000);
    expect(await page.locator('[data-fr-tune]').count()).toBe(0);
    await page.evaluate(() => window.__friction.tuning.open());
    expect(await page.locator(panelSel).count()).toBe(0);
    expect((await ig.T()).videoStart.base).toBe(1200);
    expect((await ig.status()).intensity).toBe(1);
  });

  test('a small button bottom-left opens the panel; close removes it', async ({ ig, page }) => {
    await ig.open('/reels/', { config: TUNING });
    const b = await page.locator(btnSel).boundingBox();
    expect(b.width).toBeGreaterThanOrEqual(44);
    expect(b.height).toBeGreaterThanOrEqual(44);
    expect(b.x).toBeLessThan(20);
    expect(b.y + b.height).toBeLessThanOrEqual(667 - 50); // above Instagram's tab bar
    const dot = await page.locator(btnSel + ' span').boundingBox();
    expect(dot.width).toBe(30);
    expect(await page.locator(panelSel).count()).toBe(0); // closed: nothing but the button

    await openPanel(ig, page);
    const p = await page.locator(panelSel).boundingBox();
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.x + p.width).toBeLessThanOrEqual(375);
    // Nothing inside sticks out sideways at 375 px.
    expect(await page.evaluate((s) => { const b = document.querySelector(s + ' .__frt-body'); return b.scrollWidth <= b.clientWidth; }, panelSel)).toBe(true);
    // Every button is a >= 44 px touch target.
    const small = await page.evaluate((s) => [...document.querySelectorAll(s + ' button')]
      .map((b) => b.getBoundingClientRect()).filter((r) => r.width < 44 || r.height < 44).length, panelSel);
    expect(small).toBe(0);
    // Every tunable is there, nested ones included, plus ALPHA / SIGMA / intensity / effects.
    for (const k of ['T.videoStart.base', 'T.stall.cap', 'T.stallRateK', 'T.bufferTint', 'T.feedTapHold.floor',
      'T.heavyScroll.enabled', 'T.heavyScroll.perMin', 'ALPHA', 'SIGMA', 'intensity', 'effects.stall', 'effects.feedTap']) {
      expect(await page.locator(field(k)).count(), k).toBe(1);
    }
    const info = await page.locator('[data-fr-tune="info"]').textContent();
    expect(info).toContain('engine-test-1');
    expect(info).toContain('app-test-2');
    expect(info).toMatch(/surface\s+reels/);

    await page.click('[data-fr-tune="close"]');
    expect(await page.locator(panelSel).count()).toBe(0);
    expect(await page.locator(btnSel).count()).toBe(1);
  });

  test('save applies live, persists to __fr_tune, survives a reload; reset restores defaults', async ({ ig, page }) => {
    await ig.open('/reels/', { config: TUNING });
    await openPanel(ig, page);
    await page.fill(field('T.videoStart.base'), '2000');
    await page.click(`[aria-label="T.stall.cap plus"]`); // stepper: 4000 -> 4100
    await page.fill(field('ALPHA'), '0.07');
    await page.click('[data-fr-tune="save"]');
    expect(await page.locator('[data-fr-tune="msg"]').textContent()).toBe('Saved and applied');
    expect(await tuneStore(page)).toEqual({ T: { videoStart: { base: 2000 }, stall: { cap: 4100 } }, ALPHA: 0.07 });
    expect((await ig.T()).videoStart.base).toBe(2000); // live
    expect((await ig.T()).stall.cap).toBe(4100);
    const st = await page.evaluate(() => window.__friction.setMinutes(10));
    expect(st.avgVideoStartMs).toBe(3400); // the new base and ALPHA: 2000 * (1 + 0.07 * 10)

    await page.reload();
    await expect.poll(() => page.evaluate(() => !!window.__friction && !!window.fx)).toBe(true);
    expect((await ig.T()).videoStart.base).toBe(2000);
    expect((await page.evaluate(() => window.__friction.tuning.effective())).ALPHA).toBe(0.07);
    await openPanel(ig, page);
    expect(await page.inputValue(field('T.videoStart.base'))).toBe('2000');

    await page.click('[data-fr-tune="reset"]');
    expect(await tuneStore(page)).toBe(null);
    expect((await ig.T()).videoStart.base).toBe(1200);
    expect((await ig.T()).stall.cap).toBe(4000);
    expect((await page.evaluate(() => window.__friction.tuning.effective())).ALPHA).toBe(0.05);
    expect(await page.inputValue(field('T.videoStart.base'))).toBe('1200');
  });

  test('an invalid number is not saved', async ({ ig, page }) => {
    await ig.open('/reels/', { config: TUNING });
    await openPanel(ig, page);
    await page.fill(field('T.videoStart.base'), '');
    await page.click('[data-fr-tune="save"]');
    expect(await page.locator('[data-fr-tune="msg"]').textContent()).toMatch(/Not saved.*T\.videoStart\.base/);
    expect(await tuneStore(page)).toBe(null);
    expect((await ig.T()).videoStart.base).toBe(1200);
  });

  test('effect switch: video hold off -> Reels play at once; intensity override 0 -> no friction', async ({ ig, page }) => {
    await ig.open('/reels/', { config: TUNING });
    await openPanel(ig, page);
    await page.uncheck(field('effects.videoStart'));
    await page.click('[data-fr-tune="save"]');
    expect(await tuneStore(page)).toEqual({ effects: { videoStart: false } });
    await ig.play('v1');
    await expect.poll(() => ig.playState('v1')).toBe('resolved'); // clock stopped: not held
    expect(await ig.overlays()).toEqual([]);

    await page.fill(field('intensity'), '0');
    await page.click('[data-fr-tune="save"]');
    expect((await ig.status()).intensity).toBe(0);
    expect(await ig.videoSurfaceAttr()).toBe(false);
    await ig.fetchNamed('PolarisClipsTabDesktopPaginationQuery');
    await ig.expectArrives('PolarisClipsTabDesktopPaginationQuery');
  });

  test('simulate minutes uses setMinutes', async ({ ig, page }) => {
    await ig.open('/reels/', { config: TUNING });
    await openPanel(ig, page);
    await page.fill(field('minutes'), '12');
    await page.click('[data-fr-tune="set-minutes"]');
    expect((await ig.status()).minutes).toBe(12);
    await ig.runFor(1000);
    expect(await page.locator('[data-fr-tune="info"]').textContent()).toMatch(/minutes 12\.0/);
  });

  test('copy puts the full effective config JSON on the clipboard', async ({ ig, page }) => {
    await ig.open('/reels/', { config: TUNING });
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } },
    }));
    await openPanel(ig, page);
    await page.click('[data-fr-tune="copy"]');
    await expect.poll(() => page.evaluate(() => window.__copied || null)).not.toBe(null);
    const c = JSON.parse(await page.evaluate(() => window.__copied));
    expect(c.engine).toBe('engine-test-1');
    expect(c.app).toBe('app-test-2');
    expect(c.T).toEqual(await ig.T());
    expect(c.ALPHA).toBe(0.05);
    expect(c.SIGMA).toBe(0.4);
    expect(c.surface).toBe('reels');
    expect(c.effects.stall).toBe(true);
    expect(await page.locator('[data-fr-tune="msg"]').textContent()).toBe('Copied the effective config');
  });

  test('Log and Layout copy the log lines and a layout description', async ({ ig, page }) => {
    await ig.open('/reels/', { config: TUNING });
    await ig.play('v1');
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } },
    }));
    await openPanel(ig, page);
    await page.click('[data-fr-tune="copy-log"]');
    await expect.poll(() => page.evaluate(() => window.__copied || '')).toMatch(/hold #\d+ start/);
    await page.evaluate(() => { window.__copied = null; });
    await page.click('[data-fr-tune="copy-layout"]');
    await expect.poll(() => page.evaluate(() => window.__copied || null)).not.toBe(null);
    const L = JSON.parse(await page.evaluate(() => window.__copied));
    expect(L.path).toBe('/reels/');
    expect(L.surface).toBe('reels');
    expect(Array.isArray(L.video) && L.video[0].tag).toBe('video');
    expect(Array.isArray(L.atBottom)).toBe(true);
    // Our own panel is never what it reports at the edges.
    expect(JSON.stringify(L.atBottom)).not.toMatch(/__frt/);
  });

  test('copy falls back to a selectable text box when the clipboard is unavailable', async ({ ig, page }) => {
    await ig.open('/reels/', { config: TUNING });
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { writeText: () => Promise.reject(new Error('denied')) },
    }));
    await openPanel(ig, page);
    await page.click('[data-fr-tune="copy"]');
    await expect(page.locator('[data-fr-tune="copy-text"]')).toBeVisible();
    expect(JSON.parse(await page.inputValue('[data-fr-tune="copy-text"]')).T.videoStart.base).toBe(1200);
  });

  test('the log shows the last lines (debug off), including holds', async ({ ig, page }) => {
    await ig.open('/reels/', { config: TUNING });
    await ig.play('v1');
    await ig.runUntilReleased('v1');
    await openPanel(ig, page);
    const text = await page.locator('[data-fr-tune="log"]').textContent();
    expect(text).toMatch(/friction loaded/);
    expect(text).toMatch(/hold #1 start \d+ ms video/);
    expect(text).toMatch(/hold #1 released: playing/);
    expect((await page.evaluate(() => window.__friction.logs())).length).toBeLessThanOrEqual(30);
  });

  test('taps in the panel never reach the feed (no tap-to-play behind it)', async ({ ig, page }) => {
    await ig.open('/', { config: TUNING });
    await openPanel(ig, page);
    await page.mouse.click(150, 150); // over v1, but inside the open panel
    await ig.runFor(100);
    expect(await ig.overlays()).toEqual([]);
  });
});
