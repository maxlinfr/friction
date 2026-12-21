// Pressure (owner 2026-12-21): one score drives all friction, 100 = full. A reel adds 2 (so about
// 50 reels reach 100), a feed video 2, a feed photo post 1, an Explore "load more" 2; a long reel
// or video adds again every 12 s. Free up to 10, then a parabola through 100 and on: the waits keep
// growing to their caps. 20 points come off per hour away.
import { test, expect } from './helpers.js';

const setPressure = (page, n) => page.evaluate((n) => window.__friction.setPressure(n), n);
const pressure = async (ig) => (await ig.status()).pressure;
// A reel filling the screen, as Instagram's Reels page shows one, played through the engine.
const addReel = (page, id, src) => page.evaluate(([id, src]) => {
  const v = document.createElement('video');
  v.id = id; v.src = src; v.muted = true; v.loop = true;
  v.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:5';
  document.body.appendChild(v);
  return window.fx.play(id);
}, [id, src]);
// A feed post across the middle of the screen; with `src`, a video in it (not yet playing).
const addPost = (page, id, src) => page.evaluate(([id, src]) => {
  const a = document.createElement('article');
  a.id = id;
  a.style.cssText = 'position:fixed;left:0;top:10vh;width:100vw;height:80vh;z-index:5';
  if (src) {
    const v = document.createElement('video');
    v.id = id + '-v'; v.src = src; v.muted = true; v.loop = true;
    v.style.cssText = 'display:block;width:100%;height:80vh';
    a.appendChild(v);
  }
  document.body.appendChild(a);
}, [id, src]);

test('the curve: nothing up to 10, a parabola to full at 100, the waits growing on past it to their caps', async ({ ig, page }) => {
  await ig.open('/reels/', { pressure: 0 });
  const at = async (n) => setPressure(page, n);
  expect((await at(0)).avgVideoStartMs).toBe(0);
  expect((await at(10)).avgVideoStartMs).toBe(0);
  const mid = await at(55); // halfway: strength 0.25
  expect(mid.strength).toBe(0.25);
  expect(mid.avgVideoStartMs).toBe(1250);
  expect(mid.reelsTo100).toBe(50);
  const full = await at(100);
  expect(full.avgVideoStartMs).toBe(5000);
  expect(full.avgFeedHoldMs).toBe(2500);
  expect(full.secondsBetweenStalls).toBe(8);
  expect(full.saturation).toBe(0.75);
  expect(full.springBackChance).toBe(0.15);
  const past = await at(145); // strength 2.25: the waits keep growing...
  expect(past.avgVideoStartMs).toBe(11250);
  expect(past.avgStallMs).toBe(4500);
  // ...the rest stays at its 100 value
  expect(past.secondsBetweenStalls).toBe(8);
  expect(past.saturation).toBe(0.75);
  expect(past.springBackChance).toBe(0.15);
  const far = await at(400); // every wait at its cap
  expect(far.avgVideoStartMs).toBe(15000);
  expect(far.avgFeedHoldMs).toBe(7500);
  expect(far.avgStallMs).toBe(6000);
});

test('past 100 a hold can be longer than its 100 value, never longer than the cap', async ({ ig, page }) => {
  test.setTimeout(120_000);
  await ig.open('/reels/', { pressure: 400 });
  await page.evaluate(() => { Math.random = () => 0.5; });
  await ig.play('v1');
  expect(await ig.overlays()).toHaveLength(1);
  const held = await ig.runUntilReleased('v1', { step: 500, max: 16_000 });
  expect(held).toBeGreaterThan(5000);
  expect(held).toBeLessThanOrEqual(15_500);
});

test('the free zone feels like Instagram: no hold, no "load more" pause, no colour change', async ({ ig, page }) => {
  await ig.open('/reels/', { pressure: 0 });
  await ig.play('v1');
  await expect.poll(() => ig.playState('v1')).toBe('resolved'); // clock stopped: not held
  expect(await ig.overlays()).toEqual([]);
  await ig.fetchNamed('PolarisClipsTabDesktopPaginationQuery');
  await ig.expectArrives('PolarisClipsTabDesktopPaginationQuery');
  expect(await ig.rootFilter()).toBe('');
});

test('below its floor a hold comes only now and then, and then at the floor', async ({ ig, page }) => {
  await ig.open('/reels/', { pressure: 20 }); // strength 0.012: a 62 ms average hold, under the 700 ms floor
  await page.evaluate(() => { Math.random = () => 0.99; });
  await ig.play('v1');
  await expect.poll(() => ig.playState('v1')).toBe('resolved'); // not this time
  expect(await ig.overlays()).toEqual([]);
  await page.evaluate(() => { Math.random = () => 0; });
  await ig.play('v2');
  expect(await ig.overlays()).toHaveLength(1);
  expect(await ig.runUntilReleased('v2')).toBeGreaterThanOrEqual(700);
});

test('a reel adds 2 once it plays on screen, once per reel; a long one 2 more per 12 s; not with the phone put down', async ({ ig, page }) => {
  await ig.open('/reels/', { pressure: 0 });
  await addReel(page, 'r1', '/__fixture/media/1.wav');
  await ig.runFor(1000);
  expect(await pressure(ig)).toBe(2);
  await ig.runFor(10_000); // 11 s on it: still one reel
  expect(await pressure(ig)).toBe(2);
  await ig.runFor(14_000); // 25 s: two reels' worth
  expect(await pressure(ig)).toBe(4);
  await ig.runFor(12_000); // 37 s: three (a 40 s reel watched through counts 3)
  expect(await pressure(ig)).toBe(6);
  // Instagram reuses the element for the next reel.
  await page.evaluate(() => { const v = document.getElementById('r1'); v.src = '/__fixture/media/2.wav'; window.fx.play('r1'); });
  await ig.runFor(1000);
  expect(await pressure(ig)).toBe(8);
  // No touch for over 2 minutes (a jump: ticking that long is too slow to run): time on the
  // reel stops counting, until the next touch.
  await page.clock.fastForward(130_000);
  const p = await pressure(ig);
  await ig.runFor(25_000);
  expect(await pressure(ig)).toBe(p);
  await page.evaluate(() => window.dispatchEvent(new Event('pointerdown')));
  await ig.runFor(25_000);
  expect(await pressure(ig)).toBeGreaterThan(p);
});

test('feed: a photo post adds 1; a video post is topped up to 2 once it plays, and a long one adds 2 per 12 s', async ({ ig, page }) => {
  await ig.open('/', { pressure: 0 });
  await addPost(page, 'p1');
  await ig.runFor(2000);
  expect(await pressure(ig)).toBe(1);
  await page.evaluate(() => document.getElementById('p1').remove());
  await addPost(page, 'p2', '/__fixture/media/1.wav');
  await ig.runFor(2000);
  expect(await pressure(ig)).toBe(2); // scrolled past without playing: a post
  await page.evaluate(() => window.fx.play('p2-v'));
  await ig.runFor(1000);
  expect(await pressure(ig)).toBe(3); // it plays: a video, like a reel
  await ig.runFor(10_000);
  expect(await pressure(ig)).toBe(3); // 11 s of it: still one
  await ig.runFor(14_000);
  expect(await pressure(ig)).toBe(5); // 25 s: two
});

test('an Explore "load more" adds 2, a DM page nothing', async ({ ig, page }) => {
  await ig.open('/explore/', { pressure: 0 });
  await ig.fetchNamed('PolarisExploreGridQuery');
  expect(await pressure(ig)).toBe(2);
  await page.evaluate(() => history.pushState(null, '', '/direct/inbox/'));
  await addReel(page, 'r2', '/__fixture/media/3.wav');
  await ig.runFor(30_000);
  expect(await pressure(ig)).toBe(2);
});

test('away, 20 points come off per hour (linear, never below 0); the pressure survives a reload', async ({ ig, page }) => {
  await ig.open('/reels/', { pressure: 0 });
  await setPressure(page, 100);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  });
  await page.clock.fastForward(60 * 60 * 1000); // a jump: a ticking hour is too slow to run
  expect(await pressure(ig)).toBe(100); // nothing while hidden...
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(await pressure(ig)).toBeCloseTo(80, 1); // ...taken off on return
  expect(await page.evaluate(() => window.__friction.logs().join('\n'))).toMatch(/pressure: away 60 min, 100\.0 -> 80\.0/);
  await setPressure(page, 7);
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!window.__friction)).toBe(true);
  expect(await pressure(ig)).toBe(7);
});
