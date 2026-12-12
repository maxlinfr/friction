// Feed tap-to-play (owner decision 2026-12-01; OFF by default since 2026-12-10, report #7: it took
// several taps to play). Switched on in the tuning panel: on the home feed, videos don't autoplay.
// They show their thumbnail; a tap shows the loading overlay for a T.feedTapHold hold, then plays.
// By default the feed is held like Reels (the default test below).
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

/** Open options with tap-to-play switched on in the tuning panel (merged with `o`). */
const TAP = (o = {}) => Object.assign({}, o, {
  config: Object.assign({ tuning: true }, o.config || {}),
  tune: Object.assign({}, o.tune || {}, { effects: Object.assign({ feedTap: true }, (o.tune && o.tune.effects) || {}) }),
});

test.describe('feed: tap to play', () => {
  test('a feed video stays visible and its autoplay is refused like a browser autoplay block', async ({ ig, page }) => {
    await ig.open('/', TAP());
    expect(await ig.videoSurfaceAttr()).toBe(false); // thumbnails are not hidden on the feed
    expect(await ig.opacity('v1')).toBe('1');
    const c = await ig.play('v1'); // Instagram's autoplay as the post scrolls into view
    // NotAllowedError (not a pending promise): Instagram then treats it as paused and shows its
    // own play button, so one tap plays it. A pending promise made the first tap a pause.
    await expect.poll(() => call(page, c)).toBe('rejected:NotAllowedError');
    // Instagram retrying at once (e.g. muted) is refused again; the log line is throttled.
    const c2 = await ig.play('v1');
    await expect.poll(() => call(page, c2)).toBe('rejected:NotAllowedError');
    const lines = (await page.evaluate(() => window.__friction.logs())).filter((l) => l.includes('autoplay refused'));
    expect(lines).toHaveLength(1);
    await ig.runFor(10_000);
    expect(await ig.mediaPlays('v1')).toBe(0);
    expect(await ig.overlays()).toEqual([]);
    expect((await ig.video('v1')).paused).toBe(true);
  });

  test('tap -> loading overlay -> plays after a feedTapHold hold; Instagram\'s play() from the tap resolves', async ({ ig, page }) => {
    // Stalls off: one can start 2.5 s after release (measured: 3 runs in 40 failed, before and after
    // the hold-lock change), and the end of this test looks 3 s after release for no overlay at all.
    await ig.open('/', TAP({ tune: { effects: { stall: false } } }));
    const { feedTapHold, loadingTint } = await ig.T();
    const auto = await ig.play('v1');
    await expect.poll(() => call(page, auto)).toBe('rejected:NotAllowedError');
    await tap(page, '#v1');
    const c = await ig.play('v1'); // Instagram's own play button handler, from the same tap
    const shown = await ig.overlays();
    expect(shown).toEqual([{ background: `rgba(0, 0, 0, ${loadingTint})`, display: 'flex' }]);
    await ig.runFor(feedTapHold.floor - 50);
    expect(await ig.mediaPlays('v1')).toBe(0);
    const hold = feedTapHold.floor - 50 + (await ig.runUntilReleased('v1'));
    expect(hold).toBeGreaterThanOrEqual(feedTapHold.floor);
    expect(hold).toBeLessThanOrEqual(feedTapHold.cap + 50);
    await expect.poll(() => call(page, c)).toBe('resolved');
    expect(await ig.overlays()).toEqual([]);
    expect((await ig.video('v1')).paused).toBe(false);
    expect(await ig.mediaPlays('v1')).toBe(1);
    expect((await page.evaluate(() => window.__friction.logs())).join('\n')).toMatch(/hold #\d+ start \d+ ms feed tap/);

    // Later taps (mute toggles etc.) pass straight through: no overlay, no pause, no replay.
    await ig.runFor(1000);
    await tap(page, '#v1');
    await ig.runFor(2000);
    expect(await ig.overlays()).toEqual([]);
    expect((await ig.video('v1')).paused).toBe(false);
    expect(await ig.mediaPlays('v1')).toBe(1);
    expect(await ig.mediaPauses('v1')).toBe(0);
  });

  test('tap hold: a video still loading after the hold keeps its spinner until it can play (max(fake, real))', async ({ ig, page }) => {
    await ig.open('/', TAP({ config: { intensity: 0.3 } }));
    const LOAD = 2500; // longer than any feed tap hold at intensity 0.3
    await page.evaluate((ms) => window.__media.loadIn('v1', ms), LOAD);
    await tap(page, '#v1');
    const c = await ig.play('v1');
    const line = (await page.evaluate(() => window.__friction.logs())).find((l) => /hold #\d+ start \d+ ms feed tap/.test(l));
    const d = Number(/start (\d+) ms/.exec(line)[1]);
    // Loading behind the hold: the real play() at rate 0, nothing advancing.
    expect(await ig.video('v1')).toEqual({ paused: false, playbackRate: 0 });
    await ig.runFor(d + 100);
    expect(await ig.overlays()).toHaveLength(1);
    expect(await ig.released('v1')).toBe(false);
    expect(await ig.mediaPlays('v1')).toBe(0);
    const t = d + 100 + (await ig.runUntilReleased('v1'));
    expect(t).toBeGreaterThanOrEqual(LOAD);
    expect(t).toBeLessThanOrEqual(LOAD + 50);
    await expect.poll(() => call(page, c)).toBe('resolved');
    expect(await ig.overlays()).toEqual([]);
    expect(await ig.video('v1')).toEqual({ paused: false, playbackRate: 1 });
    expect(await ig.mediaPauses('v1')).toBe(0);
  });

  test('a tap on a video Instagram never asked to play also loads, then plays it', async ({ ig, page }) => {
    await ig.open('/', TAP());
    await tap(page, '#v2');
    expect(await ig.overlays()).toHaveLength(1);
    await ig.runUntilReleased('v2');
    await expect.poll(async () => (await ig.video('v2')).paused).toBe(false);
  });

  test('Instagram\'s play() right after a tap (its own tap handler) is held, not blocked', async ({ ig, page }) => {
    await ig.open('/', TAP());
    await tap(page, '#v2');
    const c = await ig.play('v2');
    await ig.runUntilReleased('v2');
    await expect.poll(() => call(page, c)).toBe('resolved');
    expect(await ig.mediaPlays('v2')).toBe(1);
  });

  test('a tap outside every video does nothing', async ({ ig, page }) => {
    await ig.open('/', TAP());
    const c = await ig.play('v1');
    await page.mouse.click(1000, 650);
    await ig.runFor(6000);
    expect(await call(page, c)).toBe('rejected:NotAllowedError');
    expect(await ig.overlays()).toEqual([]);
  });

  test('a tap on Instagram\'s own layer over the video (same media box) counts as a video tap', async ({ ig, page }) => {
    await ig.open('/', TAP());
    expect(await page.evaluate(() => { const r = document.getElementById('clip3').getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).id; })).toBe('tap3'); // precondition
    await tap(page, '#v3');
    expect(await ig.overlays()).toHaveLength(1);
    await ig.runUntilReleased('v3');
    await expect.poll(async () => (await ig.video('v3')).paused).toBe(false);
  });

  // Things that lie over part of a feed video but are not the video. Built over v1's lower half.
  const COVERS = {
    'a fixed tab bar (no semantics)': () => {
      const b = document.createElement('div');
      b.style.cssText = 'position:fixed;left:0;right:0;top:220px;height:60px;background:#111;z-index:5';
      b.appendChild(document.createElement('a')).textContent = 'Messages';
      document.body.appendChild(b);
    },
    'a <nav> bar': () => {
      const n = document.createElement('nav');
      n.style.cssText = 'position:fixed;left:0;right:0;top:220px;height:60px;background:#111;z-index:5';
      document.body.appendChild(n);
    },
    'a [role=dialog] (share sheet / comments)': () => {
      const d = document.createElement('div');
      d.setAttribute('role', 'dialog');
      d.style.cssText = 'position:fixed;left:20px;top:150px;width:280px;height:140px;background:#222;z-index:5';
      d.appendChild(document.createElement('button')).textContent = 'Copy link';
      document.body.appendChild(d);
    },
    'a [role=menu] inside the post ("..." menu)': () => {
      const m = document.createElement('div');
      m.setAttribute('role', 'menu');
      m.style.cssText = 'position:absolute;left:20px;top:150px;width:200px;height:120px;background:#222;z-index:5';
      m.appendChild(document.createElement('div')).setAttribute('role', 'menuitem');
      document.querySelector('main').appendChild(m);
    },
  };
  for (const [name, build] of Object.entries(COVERS)) {
    test(`a tap on ${name} over the video doesn't start a hold`, async ({ ig, page }) => {
      await ig.open('/', TAP());
      const c = await ig.play('v1'); // Instagram's autoplay, refused until a tap
      await page.evaluate(build);
      await page.mouse.click(160, 250); // inside v1's box, on the cover
      expect(await page.evaluate(() => document.elementFromPoint(160, 250).tagName)).not.toBe('VIDEO'); // precondition
      await ig.runFor(6000);
      expect(await ig.overlays()).toEqual([]);
      expect(await call(page, c)).toBe('rejected:NotAllowedError');
      expect(await ig.mediaPlays('v1')).toBe(0);
      // Control: the uncovered top of the same video still works.
      await page.mouse.click(160, 60);
      expect(await ig.overlays()).toHaveLength(1);
    });
  }

  test('a feed tap hold doesn\'t play after navigating away from the feed', async ({ ig, page }) => {
    await ig.open('/', TAP());
    await tap(page, '#v1');
    const c = await ig.play('v1'); // Instagram's play() from the tap joins the hold
    expect(await ig.overlays()).toHaveLength(1);
    await page.evaluate(() => history.pushState(null, '', '/direct/inbox/'));
    await ig.runFor(6000);
    expect(await ig.mediaPlays('v1')).toBe(0);
    expect((await ig.video('v1')).paused).toBe(true);
    expect(await ig.overlays()).toEqual([]);
    expect(await call(page, c)).toBe('rejected:AbortError');
    expect((await page.evaluate(() => window.__friction.logs())).join('\n'))
      .toMatch(/hold #\d+ ended: left the feed surface \(now none\), not played/);
  });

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
    await ig.open('/', TAP());
    await tap(page, '#v3');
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

  test('buffering stalls still happen on the feed once a tapped video plays', async ({ ig, page }) => {
    test.setTimeout(150_000);
    await ig.open('/', TAP());
    await tap(page, '#v1');
    await ig.runUntilReleased('v1', { step: 250 });
    const since = await page.evaluate(() => Date.now()); // after the hold's own rate writes
    const rates = () => page.evaluate((since) => window.__media.rates('v1', since), since);
    for (let t = 0; t < 600_000 && (await rates()).length < 2; t += 10_000) await ig.runFor(10_000);
    const r = await rates();
    expect(r.length).toBeGreaterThanOrEqual(2);
    expect(r[0].v).toBe(0);
    expect(r[1].v).toBe(1);
  });

  test('default (tap-to-play off, report #7): the feed is held like Reels, video visible under the overlay', async ({ ig, page }) => {
    await ig.open('/');
    expect(await ig.videoSurfaceAttr()).toBe(false);
    expect(await ig.opacity('v1')).toBe('1');
    await ig.play('v1');
    expect(await ig.overlays()).toHaveLength(1);
    await ig.runUntilReleased('v1');
    await expect.poll(() => ig.playState('v1')).toBe('resolved');
  });

  test('OFF day: feed videos autoplay normally', async ({ ig, page }) => {
    await ig.open('/', { config: { intensity: 0 } });
    await ig.play('v1');
    await expect.poll(() => ig.playState('v1')).toBe('resolved');
    expect(await ig.overlays()).toEqual([]);
  });
});
