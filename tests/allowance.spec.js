// The reel allowance (owner 2026-12-19): one count drives all friction. 100 % = 50 reels; the
// first 15 are free; a parabola in between; a long reel counts once per 12 s; a feed post counts
// 0.5, an Explore "load more" 1; 10 reels come back per hour away.
import { test, expect } from './helpers.js';

const setReels = (page, n) => page.evaluate((n) => window.__friction.setReels(n), n);
// A reel filling the screen, as Instagram's Reels page shows one, played through the engine.
const addReel = (page, id, src) => page.evaluate(([id, src]) => {
  const v = document.createElement('video');
  v.id = id; v.src = src; v.muted = true; v.loop = true;
  v.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:5';
  document.body.appendChild(v);
  return window.fx.play(id);
}, [id, src]);

test('the curve: nothing up to 15 reels, a parabola to 100 % at 50, then flat', async ({ ig, page }) => {
  await ig.open('/reels/', { reels: 0 });
  const at = async (n) => setReels(page, n);
  expect((await at(0)).avgVideoStartMs).toBe(0);
  expect((await at(15)).avgVideoStartMs).toBe(0);
  const mid = await at(32.5); // halfway: strength 0.25
  expect(mid.strength).toBe(0.25);
  expect(mid.avgVideoStartMs).toBe(875);
  expect(mid.level).toBe(65);
  const full = await at(50);
  expect(full.avgVideoStartMs).toBe(3500);
  expect(full.secondsBetweenStalls).toBe(8);
  expect(full.saturation).toBe(0.75);
  expect(full.springBackChance).toBe(0.15);
  const past = await at(80); // the count goes on; the effects stay at 100 %
  expect(past.level).toBe(160);
  expect(past.avgVideoStartMs).toBe(3500);
});

test('the free reels feel like Instagram: no hold, no "load more" pause, no colour change', async ({ ig, page }) => {
  await ig.open('/reels/', { reels: 0 });
  await ig.play('v1');
  await expect.poll(() => ig.playState('v1')).toBe('resolved'); // clock stopped: not held
  expect(await ig.overlays()).toEqual([]);
  await ig.fetchNamed('PolarisClipsTabDesktopPaginationQuery');
  await ig.expectArrives('PolarisClipsTabDesktopPaginationQuery');
  expect(await ig.rootFilter()).toBe('');
});

test('below its floor a hold comes only now and then, and then at the floor', async ({ ig, page }) => {
  await ig.open('/reels/', { reels: 20 }); // strength 0.02: a 71 ms average hold, under the 700 ms floor
  await page.evaluate(() => { Math.random = () => 0.99; });
  await ig.play('v1');
  await expect.poll(() => ig.playState('v1')).toBe('resolved'); // not this time
  expect(await ig.overlays()).toEqual([]);
  await page.evaluate(() => { Math.random = () => 0; });
  await ig.play('v2');
  expect(await ig.overlays()).toHaveLength(1);
  expect(await ig.runUntilReleased('v2')).toBeGreaterThanOrEqual(700);
});

test('a reel counts once it plays on screen, once per reel; a long one once per 12 s; not with the phone put down', async ({ ig, page }) => {
  await ig.open('/reels/', { reels: 0 });
  await addReel(page, 'r1', '/__fixture/media/1.wav');
  await ig.runFor(1000);
  expect((await ig.status()).reels).toBe(1);
  await ig.runFor(10_000); // 11 s on it: still one reel
  expect((await ig.status()).reels).toBe(1);
  await ig.runFor(14_000); // 25 s: two
  expect((await ig.status()).reels).toBe(2);
  await ig.runFor(12_000); // 37 s: three (a 40 s reel watched through counts 3)
  expect((await ig.status()).reels).toBe(3);
  // Instagram reuses the element for the next reel.
  await page.evaluate(() => { const v = document.getElementById('r1'); v.src = '/__fixture/media/2.wav'; window.fx.play('r1'); });
  await ig.runFor(1000);
  expect((await ig.status()).reels).toBe(4);
  // No touch for over 2 minutes (a jump: ticking that long is too slow to run): time on the
  // reel stops counting, until the next touch.
  await page.clock.fastForward(130_000);
  const r = (await ig.status()).reels;
  await ig.runFor(25_000);
  expect((await ig.status()).reels).toBe(r);
  await page.evaluate(() => window.dispatchEvent(new Event('pointerdown')));
  await ig.runFor(25_000);
  expect((await ig.status()).reels).toBeGreaterThan(r);
});

test('a feed post counts 0.5, an Explore "load more" 1, a DM page nothing', async ({ ig, page }) => {
  await ig.open('/', { reels: 0 });
  await page.evaluate(() => {
    const a = document.createElement('article');
    a.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh';
    document.body.appendChild(a);
  });
  await ig.runFor(3000);
  expect((await ig.status()).reels).toBe(0.5);
  await page.evaluate(() => history.pushState(null, '', '/explore/'));
  await ig.fetchNamed('PolarisExploreGridQuery');
  expect((await ig.status()).reels).toBe(1.5);
  await page.evaluate(() => history.pushState(null, '', '/direct/inbox/'));
  await addReel(page, 'r2', '/__fixture/media/3.wav');
  await ig.runFor(30_000);
  expect((await ig.status()).reels).toBe(1.5);
});

test('away, 10 reels come back per hour (linear, never below 0); the count survives a reload', async ({ ig, page }) => {
  await ig.open('/reels/', { reels: 0 });
  await setReels(page, 50);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  });
  await page.clock.fastForward(60 * 60 * 1000); // a jump: a ticking hour is too slow to run
  expect((await ig.status()).reels).toBe(50); // nothing while hidden...
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect((await ig.status()).reels).toBeCloseTo(40, 1); // ...given back on return
  expect(await page.evaluate(() => window.__friction.logs().join('\n'))).toMatch(/reels: away 60 min, 50\.0 -> 40\.0/);
  await setReels(page, 7);
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!window.__friction)).toBe(true);
  expect((await ig.status()).reels).toBe(7);
});
