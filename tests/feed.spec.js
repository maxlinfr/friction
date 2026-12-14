// Feed videos: no video friction on the feed (owner 2026-12-12; feed tap-to-play removed, report
// #7). Plus the loading overlay's placement, checked on Reels.
import { test, expect } from './helpers.js';

const call = (page, i) => page.evaluate((i) => window.fx.callState(i), i);
const box = (page, sel) => page.evaluate((sel) => {
  const r = document.querySelector(sel).getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
}, sel);
/** A real tap (pointerdown/up + click) in the middle of the element's visible box. */
async function tap(page, sel) {
  const clip = sel === '#v3' ? '#clip3' : sel;
  const b = await box(page, clip);
  await page.mouse.click(b.x + b.w / 2, b.y + b.h / 2);
}
/** The overlay's box (engine overlays are fixed divs on <body> with this z-index). */
const overlayBox = (page) => page.evaluate(() => {
  const o = [...document.querySelectorAll('body > div')].find((d) => d.style.zIndex === '2147483646');
  if (!o) return null;
  const r = o.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
});

test.describe('feed and overlay placement', () => {
  test('a Reels hold doesn\'t play after navigating to a profile, or from Reels to the feed', async ({ ig, page }) => {
    await ig.open('/reels/');
    await ig.play('v1');
    await ig.play('v2');
    await page.evaluate(() => history.pushState(null, '', '/someuser/'));
    await ig.runFor(6000);
    expect(await ig.mediaPlays('v1')).toBe(0);
    await page.evaluate(() => history.pushState(null, '', '/reels/'));
    const c = await ig.play('v3');
    await page.evaluate(() => history.pushState(null, '', '/'));
    await ig.runFor(6000);
    expect(await ig.mediaPlays('v3')).toBe(0);
    expect(await call(page, c)).toBe('rejected:AbortError');
  });

  test('the overlay covers only the visible media box, not the oversized element', async ({ ig, page }) => {
    await ig.open('/reels/');
    await ig.play('v3');
    const clip = await box(page, '#clip3');
    const el = await box(page, '#v3');
    expect(el.w).toBeGreaterThan(clip.w); // precondition: the element is bigger than its box
    const o = await overlayBox(page);
    expect(o).toEqual(clip);
    const text = (await page.evaluate(() => window.__friction.logs())).join('\n');
    expect(text).toMatch(/overlay loading media \{"x":400,"y":20,"w":200,"h":150\} element \{"x":300,"y":-55,"w":400,"h":300\}/);
  });

  test('Reels: the overlay is clipped the same way', async ({ ig, page }) => {
    await ig.open('/reels/');
    await ig.play('v3');
    expect(await overlayBox(page)).toEqual(await box(page, '#clip3'));
  });

  test('a tap does nothing on Reels (unchanged: held on play(), not on taps)', async ({ ig, page }) => {
    await ig.open('/reels/');
    await tap(page, '#v1');
    expect(await ig.overlays()).toEqual([]);
    await ig.runFor(6000);
    expect(await ig.mediaPlays('v1')).toBe(0);
    expect((await ig.video('v1')).paused).toBe(true); // not played until Instagram plays it
  });

  test('default: feed videos play straight away, no video friction on the feed (owner 2026-12-12)', async ({ ig, page }) => {
    await ig.open('/');
    await ig.play('v1');
    await expect.poll(() => ig.playState('v1')).toBe('resolved');
    expect(await ig.overlays()).toEqual([]);
  });

  test('OFF day: feed videos autoplay normally', async ({ ig, page }) => {
    await ig.open('/', { config: { intensity: 0 } });
    await ig.play('v1');
    await expect.poll(() => ig.playState('v1')).toBe('resolved');
    expect(await ig.overlays()).toEqual([]);
  });
});
