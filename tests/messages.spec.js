// Messages to the app (contract with the Swift side, window.webkit.messageHandlers.friction):
//   { type: 'surface', surface: 'reels' | 'feed' | 'explore' | 'none' }  on every change + startup
//   { type: 'scroll', decel }  scroll view decelerationRate (heavy scroll on the feed)
//   { type: 'page', lock }  lock the page itself at the top (DM threads, comments pages; chrome.spec.js)
// The handler is stubbed like the app's WKScriptMessageHandler (helpers.js, webkit: true).
import { test, expect } from './helpers.js';

const HEAVY = { tuning: true };
const heavyOn = { T: { heavyScroll: { enabled: true } } };
const decels = async (ig) => (await ig.posted('scroll')).map((m) => m.decel);
const setMinutes = (page, m) => page.evaluate((m) => window.__friction.setMinutes(m), m);
// Like Instagram: the URL changes, then the new page is drawn (a Reels page has its reel UI,
// [id^="clipsoverlay"]; any other page doesn't).
const nav = (page, path) => page.evaluate((p) => {
  history.pushState(null, '', p);
  for (const e of document.querySelectorAll('[id^="clipsoverlay"]')) e.remove();
  if (p.startsWith('/reels/') || p.startsWith('/reel/')) {
    const ov = document.createElement('div');
    ov.id = 'clipsoverlay1';
    ov.style.cssText = 'position:fixed;inset:0';
    document.body.appendChild(ov);
  }
}, path);

test.describe('messages to the app', () => {
  test('startup: surface first, then the scroll rate; heavy scroll is off by default', async ({ ig, page }) => {
    await ig.open('/reels/', { webkit: true });
    const all = await ig.posted();
    expect(all[0]).toEqual({ type: 'surface', surface: 'reels' });
    expect(all[1]).toEqual({ type: 'scroll', decel: 0.998 });
    expect((await ig.T()).heavyScroll).toEqual({ enabled: false, normal: 0.998, heaviest: 0.985, perMin: 0.0004 });
  });

  test('every SPA surface change posts the surface (once) and the scroll rate', async ({ ig, page }) => {
    await ig.open('/direct/inbox/', { webkit: true });
    for (const [path, name] of [['/', 'feed'], ['/explore/', 'explore'], ['/reels/', 'reels'], ['/someuser/', 'none'], ['/reel/C0ffee/', 'reels']]) {
      await nav(page, path);
      await expect.poll(async () => (await ig.posted()).slice(-2), path).toEqual([{ type: 'surface', surface: name }, { type: 'scroll', decel: 0.998 }]);
    }
    await page.evaluate(() => { // popstate -> /someuser/, and Instagram takes the reel down
      history.back();
      addEventListener('popstate', () => document.getElementById('clipsoverlay1').remove(), { once: true });
    });
    await expect.poll(async () => (await ig.posted('surface')).at(-1)).toEqual({ type: 'surface', surface: 'none' });
    const n = (await ig.posted('surface')).length;
    await ig.runFor(5000); // the 1 s ticks re-sync but don't repeat an unchanged surface
    expect((await ig.posted('surface')).length).toBe(n);
  });

  test('heavy scroll disabled: always normal, even deep into a feed session', async ({ ig, page }) => {
    await ig.open('/', { webkit: true });
    await setMinutes(page, 60);
    await ig.runFor(30_000);
    for (const d of await decels(ig)) expect(d).toBe(0.998);
  });

  test('heavy scroll enabled: feed decel = max(heaviest, normal - perMin * M * minutes); normal elsewhere', async ({ ig, page }) => {
    await ig.open('/', { webkit: true, config: HEAVY, tune: heavyOn });
    expect((await decels(ig))[0]).toBe(0.998); // minutes 0
    await setMinutes(page, 10);
    expect((await decels(ig)).at(-1)).toBe(0.994);
    await setMinutes(page, 100);
    expect((await decels(ig)).at(-1)).toBe(0.985); // floored at heaviest
    await nav(page, '/direct/t/1/');
    expect((await ig.posted()).filter((m) => m.type !== 'page').slice(-2)).toEqual([{ type: 'surface', surface: 'none' }, { type: 'scroll', decel: 0.998 }]);
    await nav(page, '/reels/');
    expect((await decels(ig)).at(-1)).toBe(0.998); // feed only
    await nav(page, '/');
    expect((await decels(ig)).at(-1)).toBe(0.985);
  });

  test('heavy scroll: re-sent only on a change >= 0.0005, checked at most every 5 s', async ({ ig, page }) => {
    await ig.open('/', { webkit: true, config: HEAVY, tune: heavyOn });
    await setMinutes(page, 10);
    const n = (await decels(ig)).length;
    await ig.runFor(30_000); // +0.5 min on the feed: the rate moves by 0.0002 -> nothing sent
    expect((await decels(ig)).length).toBe(n);
    await ig.runFor(60_000); // +1.5 min total: moved by 0.0006 -> sent once, on a 5 s check
    const d = await decels(ig);
    expect(d.length).toBe(n + 1);
    expect(d.at(-1)).toBeCloseTo(0.998 - 0.0004 * 11.25, 4);
  });

  test('heavy scroll scales with intensity and is off on an OFF day', async ({ ig, page }) => {
    await ig.open('/', { webkit: true, config: { ...HEAVY, intensity: 0 }, tune: heavyOn });
    await setMinutes(page, 30);
    await ig.runFor(10_000);
    for (const d of await decels(ig)) expect(d).toBe(0.998);
  });

  test('heavy scroll is live-tunable: enabling it in T takes effect at the next check', async ({ ig, page }) => {
    await ig.open('/', { webkit: true });
    await setMinutes(page, 10);
    await page.evaluate(() => { window.__friction.T.heavyScroll.enabled = true; });
    await ig.runFor(5000);
    expect((await decels(ig)).at(-1)).toBeCloseTo(0.994, 4); // + a few seconds of session
  });

  test('saving in the tuning panel re-sends the scroll rate at once', async ({ ig, page }) => {
    await ig.open('/', { webkit: true, config: HEAVY });
    await setMinutes(page, 10);
    await ig.runFor(1000);
    await page.click('[data-fr-tune="button"]');
    await page.check('[data-fr-key="T.heavyScroll.enabled"]');
    await page.click('[data-fr-tune="save"]');
    expect((await decels(ig)).at(-1)).toBeCloseTo(0.994, 4);
  });

  test('debug log lines are still posted as strings alongside the objects', async ({ ig, page }) => {
    await ig.open('/reels/', { webkit: true, config: { debug: true } });
    const raw = await page.evaluate(() => window.__posted);
    expect(raw.some((m) => typeof m === 'string' && m.startsWith('friction loaded'))).toBe(true);
    expect(raw.some((m) => m && m.type === 'surface')).toBe(true);
  });

  test('without a message handler (desktop / userscripts) nothing breaks', async ({ ig, page }) => {
    await ig.open('/', {});
    expect(await page.evaluate(() => typeof window.webkit === 'undefined' || !window.webkit.messageHandlers ||
      !window.webkit.messageHandlers.friction)).toBe(true);
    await nav(page, '/reels/');
    await ig.runFor(6000);
    expect((await ig.status()).scrollDecel).toBe(0.998);
  });
});
