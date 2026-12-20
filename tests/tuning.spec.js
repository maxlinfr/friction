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
    for (const k of ['T.videoStart.base', 'T.stall.cap', 'T.stallRateK', 'T.bufferTint',
      'T.heavyScroll.enabled', 'T.heavyScroll.perMin', 'ALPHA', 'SIGMA', 'intensity', 'effects.stall', 'effects.commentBar']) {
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

  test('cards (2026-12-19): plain labels and live lines, buffering in seconds, saved values kept exactly, ranges checked, late audio gone', async ({ ig, page }) => {
    // The owner's saved values, one of them shown in other units (a rate shown as "every N s").
    await ig.open('/reels/', { config: TUNING, tune: { T: { stallRate0: 0.04, heavyScroll: { heaviest: 0.5 } } } });
    await openPanel(ig, page);
    const panel = page.locator(panelSel);
    await expect(panel).toContainText('Loading hold before a reel');
    await expect(panel).toContainText('Typical hold');
    await expect(panel).toContainText('App fixes (not friction)');
    expect(await page.locator(field('effects.lateAudio')).count()).toBe(0);
    expect(await page.locator(field('T.pressure.enabled')).count()).toBe(1);
    expect(await page.locator(field('T.colour.floor')).count()).toBe(1);
    expect(await page.locator(field('T.springBack.max')).count()).toBe(1);
    await expect(page.locator('[data-fr-tune="now"]').first()).toContainText('friction x1.00');
    expect(await page.inputValue(field('T.stallRate0'))).toBe('25'); // 1 / 0.04
    // Untouched: saved exactly as they were (not 1 / 25 rounded, and not re-checked).
    await page.click('[data-fr-tune="save"]');
    expect(await tuneStore(page)).toEqual({ T: { stallRate0: 0.04, heavyScroll: { heaviest: 0.5 } } });
    // Edited in seconds, stored as a rate.
    await page.fill(field('T.stallRateMax'), '5');
    await page.click('[data-fr-tune="save"]');
    expect((await ig.T()).stallRateMax).toBe(0.2);
    expect((await ig.status()).secondsBetweenStalls).toBe(25);
    // Out of range is refused.
    await page.fill(field('T.heavyScroll.heaviest'), '0.6');
    await page.click('[data-fr-tune="save"]');
    expect(await page.locator('[data-fr-tune="msg"]').textContent()).toMatch(/Not saved.*heaviest \(0\.8-0\.9999\)/);
    // Jump to pressure.
    await page.fill(field('T.heavyScroll.heaviest'), '0.985');
    await page.check(field('T.pressure.enabled'));
    await page.click('[data-fr-tune="save"]');
    await page.fill(field('pressure'), '30');
    await page.click('[data-fr-tune="set-pressure"]');
    expect((await ig.status()).growth).toBe(2);
    await ig.runFor(1000);
    expect(await page.locator('[data-fr-tune="info"]').textContent()).toMatch(/ramp\s+pressure\s+pressure 30\.\d\s+friction x2\.\d\d/);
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

  test('Layout lists text boxes (with what clips them) and the scroll position (report #3)', async ({ ig, page }) => {
    await ig.open('/reels/', { config: TUNING });
    await openPanel(ig, page); // its own inputs must not be listed
    await page.evaluate(() => {
      // Like the Reels comments sheet: the comment box sits below the bottom of a clipping box.
      const sheet = document.createElement('div');
      sheet.id = 'sheet';
      sheet.style.cssText = 'position:fixed;left:0;right:0;top:400px;height:120px;overflow:hidden';
      const inner = document.createElement('div');
      const ta = document.createElement('textarea');
      ta.id = 'comment';
      ta.setAttribute('placeholder', 'Add a comment for this reel, a long placeholder text');
      ta.setAttribute('aria-label', 'Add a comment');
      ta.style.cssText = 'position:absolute;left:0;top:200px;width:300px;height:40px;box-sizing:border-box';
      inner.appendChild(ta);
      sheet.appendChild(inner);
      const hidden = document.createElement('input');
      hidden.type = 'hidden';
      sheet.appendChild(hidden);
      const ce = document.createElement('div');
      ce.setAttribute('contenteditable', 'true');
      ce.textContent = 'x';
      document.body.appendChild(ce);
      document.body.appendChild(sheet);
    });
    const L = await page.evaluate(() => window.__friction.layout());
    expect(L.scroll).toEqual({ x: 0, y: 0, docH: expect.any(Number) });
    expect(L.scroll.docH).toBeGreaterThanOrEqual(667);
    expect(L.inputs.length).toBe(2); // the textarea and the contenteditable; not the hidden input or the panel's fields
    const ta = L.inputs.find((i) => i.id === 'comment');
    expect(ta.tag).toBe('textarea');
    expect(ta.placeholder).toBe('Add a comment for this reel, a long plac');
    expect(ta.aria).toBe('Add a comment');
    expect(ta.inView).toBe(true); // 600..640: on screen, but below its clipping box (400..520)
    expect(ta.rect).toEqual([0, 600, 300, 40]);
    expect(ta.clippedBy).toMatchObject({ tag: 'div', id: 'sheet', up: 2, overflow: 'hidden hidden', rect: [0, 400, 375, 120] });
    const ce = L.inputs.find((i) => i.tag === 'div');
    expect(ce.clippedBy).toBeUndefined();
    expect(L.inputs.some((i) => /__frt/.test(i.cls || ''))).toBe(false);
  });

  // Report: contract with the app's report sheet (message { type: 'report', ... }).
  test('Report closes the panel, waits two frames, then posts one report to the app', async ({ ig, page }) => {
    await ig.open('/reels/', { config: TUNING, webkit: true });
    await ig.play('v1');
    // Note whether the panel was on screen at the moment each report reached the app.
    await page.evaluate((sel) => {
      const h = window.webkit.messageHandlers.friction, orig = h.postMessage;
      window.__panelAtReport = [];
      h.postMessage = (m) => {
        if (m && m.type === 'report') window.__panelAtReport.push(!!document.querySelector(sel));
        orig.call(h, m);
      };
    }, panelSel);
    await openPanel(ig, page);
    await page.click('[data-fr-tune="report"]');
    expect(await page.locator(panelSel).count()).toBe(0); // closed at once
    expect(await page.locator(btnSel).count()).toBe(1); // the tune button stays
    expect(await ig.posted('report')).toEqual([]); // not before the frames
    await ig.runFor(150);
    const reports = await ig.posted('report');
    expect(reports.length).toBe(1);
    const r = reports[0];
    expect(Object.keys(r).sort()).toEqual(['at', 'layout', 'logs', 'path', 'status', 'type']);
    expect(new Date(r.at).toISOString()).toBe(r.at);
    expect(r.path).toBe('/reels/');
    expect(r.status.surface).toBe('reels');
    expect(r.status.T).toEqual(await ig.T());
    expect(r.status.engine).toBe('engine-test-1');
    expect(Array.isArray(r.logs) && r.logs.every((l) => typeof l === 'string')).toBe(true);
    expect(r.logs.join('\n')).toMatch(/hold #\d+ start/);
    expect(r.logs.join('\n')).not.toMatch(/report:/); // its own line comes after it is built
    expect(r.layout.vw).toBe(375);
    expect(r.layout.vh).toBe(667);
    expect(r.layout.path).toBe('/reels/');
    expect(await page.evaluate(() => window.__panelAtReport)).toEqual([false]);
    expect((await page.evaluate(() => window.__friction.logs())).filter((l) => /report: sent to the app$/.test(l)).length).toBe(1);
    await ig.runFor(1000);
    expect((await ig.posted('report')).length).toBe(1); // the timer fallback doesn't send it twice
  });

  test('Report path has no query string or hash', async ({ ig, page }) => {
    await ig.open('/reel/C0ffee/?utm=x#y', { config: TUNING, webkit: true });
    await openPanel(ig, page);
    await page.click('[data-fr-tune="report"]');
    await ig.runFor(150);
    expect((await ig.posted('report'))[0].path).toBe('/reel/C0ffee/');
  });

  test('Report without the app copies the same report and logs the fallback', async ({ ig, page }) => {
    await ig.open('/reels/', { config: TUNING });
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } },
    }));
    await openPanel(ig, page);
    await page.click('[data-fr-tune="report"]');
    await expect.poll(() => page.evaluate(() => window.__copied || null)).not.toBe(null);
    const r = JSON.parse(await page.evaluate(() => window.__copied));
    expect(r.type).toBe('report');
    expect(r.path).toBe('/reels/');
    expect(r.status.surface).toBe('reels');
    expect(r.status.T).toEqual(await ig.T());
    expect(Array.isArray(r.logs)).toBe(true);
    expect(r.layout.vw).toBe(375);
    expect(await page.locator('[data-fr-tune="msg"]').textContent()).toBe('Copied the report');
    expect(await page.locator(panelSel).count()).toBe(1); // nothing to screenshot: the panel stays
    expect((await page.evaluate(() => window.__friction.logs())).filter((l) => /report: no app, copied instead$/.test(l)).length).toBe(1);
  });

  test('Report still goes when the layout probe throws (layout: { error })', async ({ ig, page }) => {
    await ig.open('/reels/', { config: TUNING, webkit: true });
    await openPanel(ig, page);
    // The probe reads the viewport meta outside its own per-section try blocks: make that throw.
    await page.evaluate(() => {
      const q = Document.prototype.querySelector;
      document.querySelector = function (s) {
        if (String(s).includes('viewport')) throw new Error('probe boom');
        return q.call(this, s);
      };
    });
    await page.click('[data-fr-tune="report"]');
    await ig.runFor(150);
    const reports = await ig.posted('report');
    expect(reports.length).toBe(1);
    expect(reports[0].layout).toEqual({ error: 'probe boom' });
    expect(reports[0].status.surface).toBe('reels');
    expect(reports[0].logs.length).toBeGreaterThan(0);
  });

  test('an oversized report is trimmed: layout lists first, then the oldest logs', async ({ ig, page }) => {
    const MAX = 200 * 1024;
    await ig.open('/reels/', { config: TUNING });
    await ig.play('v1');
    await ig.runUntilReleased('v1'); // a few more log lines
    await page.evaluate(() => { // 30 fixed elements: the probe lists 20 of them
      for (let i = 0; i < 30; i++) {
        const d = document.createElement('div');
        d.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px';
        d.textContent = 'fixed ' + i + ' ' + 'x'.repeat(50);
        document.body.appendChild(d);
      }
    });
    // Grow the status part through CFG.engine (shown in status as engine) to force each stage.
    const report = (pad) => page.evaluate((n) => {
      window.__friction.cfg.engine = 'z'.repeat(n);
      return window.__friction.tuning.report();
    }, pad);
    const r0 = await report(13);
    expect(r0.trimmed).toBeUndefined();
    expect(r0.layout.fixed.length).toBe(20);
    expect(r0.logs.length).toBeGreaterThanOrEqual(4);
    const S = JSON.stringify(r0).length, F = JSON.stringify(r0.layout.fixed).length;
    const Lg = JSON.stringify(r0.logs).length;

    // Over by half the fixed list: only fixed elements go, from the end; logs are untouched.
    const r1 = await report(13 + MAX - S + Math.floor(F / 2));
    expect(r1.trimmed).toBe(true);
    expect(r1.layout.fixed.length).toBeGreaterThan(0);
    expect(r1.layout.fixed.length).toBeLessThan(20);
    expect(r1.layout.fixed).toEqual(r0.layout.fixed.slice(0, r1.layout.fixed.length));
    expect(r1.logs).toEqual(r0.logs);
    expect(JSON.stringify(r1).length).toBeLessThanOrEqual(MAX);

    // Over by the fixed list plus half the logs: no fixed elements, the newest logs kept.
    const r2 = await report(13 + MAX - S + F + Math.floor(Lg / 2));
    expect(r2.trimmed).toBe(true);
    expect(r2.layout.fixed).toEqual([]);
    expect(r2.logs.length).toBeGreaterThan(0);
    expect(r2.logs.length).toBeLessThan(r0.logs.length);
    expect(r2.logs).toEqual(r0.logs.slice(-r2.logs.length));
    expect(JSON.stringify(r2).length).toBeLessThanOrEqual(MAX);

    // Too big even then: everything trimmable is gone, and it is still a report.
    const r3 = await report(MAX + 10);
    expect(r3.trimmed).toBe(true);
    expect(r3.type).toBe('report');
    expect(r3.layout.fixed).toEqual([]);
    expect(r3.logs).toEqual([]);
    expect(r3.status.surface).toBe('reels');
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

// UI size (owner 2026-12-09): Instagram's mobile site is denser than its app; the scale zooms the
// page like Safari's page zoom, through Instagram's own viewport meta.
const vp = (page) => page.evaluate(() => document.querySelector('meta[name="viewport"]').getAttribute('content'));
test.describe('UI size', () => {
  test('default: Instagram\'s viewport untouched', async ({ ig, page }) => {
    await ig.open('/', { config: TUNING });
    await ig.runFor(1000);
    expect(await vp(page)).toBe('width=device-width, initial-scale=1');
  });

  test('saved 110 %: laid out narrower and zoomed to fit; back to 100 % restores it exactly', async ({ ig, page }) => {
    await ig.open('/', { config: TUNING, tune: { uiScale: 110 } });
    await ig.runFor(1000);
    const w = await page.evaluate(() => Math.round(screen.width / 1.1));
    expect(await vp(page)).toBe(`width=${w}, initial-scale=1.1, minimum-scale=1.1, maximum-scale=1.1, shrink-to-fit=no`);
    await openPanel(ig, page);
    await page.fill(field('uiScale'), '100');
    await page.click('[data-fr-tune="save"]');
    expect(await vp(page)).toBe('width=device-width, initial-scale=1');
    expect((await tuneStore(page)).uiScale).toBeUndefined();
  });

  test('set from the panel, applied at once; out of range is refused', async ({ ig, page }) => {
    await ig.open('/', { config: TUNING });
    await openPanel(ig, page);
    await page.fill(field('uiScale'), '200');
    await page.click('[data-fr-tune="save"]');
    expect(await page.locator('[data-fr-tune="msg"]').textContent()).toMatch(/uiScale \(80-130\)/);
    expect(await vp(page)).toBe('width=device-width, initial-scale=1');
    await page.fill(field('uiScale'), '105');
    await page.click('[data-fr-tune="save"]');
    expect(await vp(page)).toMatch(/initial-scale=1\.05, minimum-scale=1\.05, maximum-scale=1\.05, shrink-to-fit=no$/);
    expect((await tuneStore(page)).uiScale).toBe(105);
  });

  // Device review 2026-12-14: the app's top inset is in screen points; at a UI scale one CSS px is
  // scale/100 points, so the gap is inset / scale in CSS px (at 104 % it was 2.5 pt too tall).
  test('the app\'s top inset is converted at the UI scale, and follows a scale change', async ({ ig, page }) => {
    await ig.open('/', { config: TUNING, tune: { uiScale: 104 } });
    await page.evaluate(() => window.__friction.setSafeTop(62));
    await ig.runFor(1100);
    const strip = () => page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('[data-fr-strip]')).height));
    expect(await strip()).toBeCloseTo(62 / 1.04, 1);
    await openPanel(ig, page);
    await page.fill(field('uiScale'), '130');
    await page.click('[data-fr-tune="save"]');
    expect(await strip()).toBeCloseTo(62 / 1.3, 1);
    await page.fill(field('uiScale'), '100');
    await page.click('[data-fr-tune="save"]');
    expect(await strip()).toBeCloseTo(62, 1);
  });

  test('Instagram rewriting its meta gets the scale put back', async ({ ig, page }) => {
    await ig.open('/', { config: TUNING, tune: { uiScale: 110 } });
    await ig.runFor(1000);
    await page.evaluate(() => document.querySelector('meta[name="viewport"]').setAttribute('content', 'width=device-width, initial-scale=1'));
    await expect.poll(() => vp(page)).toMatch(/initial-scale=1\.1,/);
  });

  test('without the tuning panel a saved scale is ignored', async ({ ig, page }) => {
    await ig.open('/', { tune: { uiScale: 110 } });
    await ig.runFor(1000);
    expect(await vp(page)).toBe('width=device-width, initial-scale=1');
  });
});
