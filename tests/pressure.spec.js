// Pressure mode (T.pressure.enabled): friction follows what has been seen, grows x2 every
// doubleAt pressure, and wears off linearly while the app is away. Off = the minutes ramp.
import { test, expect } from './helpers.js';

const ON = { config: { tuning: true }, tune: { T: { pressure: { enabled: true } } } };

// A reel filling the screen, as Instagram's Reels page shows one.
const addReel = (page, id, src) => page.evaluate(([id, src]) => {
  const v = document.createElement('video');
  v.id = id; v.src = src; v.muted = true;
  v.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:5';
  document.body.appendChild(v);
}, [id, src]);

test('pressure grows x2 every 30: a 1200 ms hold is 2400 at 30 and 4800 at 60, capped at 5000', async ({ ig, page }) => {
  await ig.open('/reels/', ON);
  let st = await page.evaluate(() => window.__friction.setPressure(30));
  expect(st.ramp).toBe('pressure');
  expect(st.growth).toBe(2);
  expect(st.avgVideoStartMs).toBe(2400);
  st = await page.evaluate(() => window.__friction.setPressure(60));
  expect(st.avgVideoStartMs).toBe(4800);
  // Per-effect caps hold however high it gets.
  st = await page.evaluate(() => window.__friction.setPressure(100000));
  expect(st.secondsBetweenStalls).toBeCloseTo(1 / 0.12, 1);
  expect(st.springBackChance).toBe(0.15);
  // Minutes don't matter in pressure mode.
  await page.evaluate(() => window.__friction.setPressure(0));
  st = await page.evaluate(() => window.__friction.setMinutes(30));
  expect(st.avgVideoStartMs).toBe(1200);
});

test('a new reel on screen adds 1 pressure, once per reel; a feed post adds 0.5', async ({ ig, page }) => {
  await ig.open('/reels/', ON);
  await addReel(page, 'pr1', '/media/a.mp4');
  await ig.runFor(1000);
  expect((await ig.status()).pressure).toBe(1);
  await ig.runFor(3000); // still the same reel
  expect((await ig.status()).pressure).toBe(1);
  await page.evaluate(() => { document.getElementById('pr1').src = '/media/b.mp4'; }); // Instagram reuses the element
  await ig.runFor(1000);
  expect((await ig.status()).pressure).toBe(2);

  await page.evaluate(() => {
    history.pushState(null, '', '/');
    const a = document.createElement('article');
    a.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh';
    document.body.appendChild(a);
  });
  await ig.runFor(2000);
  expect((await ig.status()).pressure).toBe(2.5);
});

test('pressure wears off linearly while away (60 an hour) and survives a reload', async ({ ig, page }) => {
  await ig.open('/reels/', ON);
  await page.evaluate(() => window.__friction.setPressure(90));
  // Away: the app in the background for 30 min (ticks don't run while hidden).
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  });
  await page.clock.fastForward(30 * 60 * 1000); // a jump: a ticking 30 min is too slow to run
  expect((await ig.status()).pressure).toBe(90);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect((await ig.status()).pressure).toBeCloseTo(60, 0);
  expect(await page.evaluate(() => window.__friction.logs())).toEqual(expect.arrayContaining([expect.stringMatching(/pressure: away 30 min, 90\.0 -> 60\.0/)]));
  // Never below 0.
  await page.evaluate(() => window.__friction.setPressure(5));
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!window.__friction)).toBe(true);
  expect((await ig.status()).pressure).toBe(5);
});

test('mode off (the default): the minutes ramp is unchanged, pressure is counted but unused', async ({ ig, page }) => {
  await ig.open('/reels/', { config: { tuning: true } });
  let st = await page.evaluate(() => window.__friction.setPressure(60));
  expect(st.ramp).toBe('minutes');
  expect(st.avgVideoStartMs).toBe(1200);
  st = await page.evaluate(() => window.__friction.setMinutes(10));
  expect(st.avgVideoStartMs).toBe(1800); // 1200 * (1 + 0.05 * 10)
  expect(st.saturation).toBe(0.94); // colour: 1 - 0.012 * (10 - 5)
  expect(st.springBackChance).toBe(0.06); // 0.02 + 0.004 * 10
});
