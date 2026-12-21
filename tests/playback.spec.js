// Regression tests for "some videos never play after the loading hold" (owner, real iPhone:
// the reel stayed on the loading screen / black until scrolled away and back).
// Every scenario ends the same way: if Instagram still wants the video playing when the hold
// ends, the browser was told to play it, it is not paused, and it is visible (data-fr-ok).
import { test, expect } from './helpers.js';

const call = (page, i) => page.evaluate((i) => window.fx.callState(i), i);
const pause = (page, id) => page.evaluate((id) => document.getElementById(id).pause(), id);
const logs = (page) => page.evaluate(() => window.__friction.logs());

async function expectPlayingAndVisible(ig, id) {
  expect(await ig.released(id), `${id} has data-fr-ok`).toBe(true);
  expect(await ig.opacity(id), `${id} is visible`).toBe('1');
  expect((await ig.video(id)).paused, `${id} is playing`).toBe(false);
  expect(await ig.overlays(), 'no loading overlay left behind').toEqual([]);
}

test.describe('video start: release always ends in a playing, visible video', () => {
  test('play, pause, play again during the hold (Instagram re-syncing its player)', async ({ ig, page }) => {
    // The root cause: the 2nd play() got the 1st hold's promise back, and that hold had been
    // cancelled by the pause, so when it ended it played nothing and resolved anyway.
    await ig.open('/reels/');
    const { videoStart } = await ig.T();
    const first = await ig.play('v1');
    await ig.runFor(100);
    await pause(page, 'v1');
    const second = await ig.play('v1');
    // Native semantics: pause() interrupts a pending play() with an AbortError.
    await expect.poll(() => call(page, first)).toBe('rejected:AbortError');
    expect(await ig.overlays()).toHaveLength(1); // the new play() is held again

    const t = 100 + (await ig.runUntilReleased('v1'));
    // Resumes the first hold's deadline instead of drawing a second full delay.
    expect(t).toBeLessThanOrEqual(videoStart.cap + 50);
    await expect.poll(() => call(page, second)).toBe('resolved');
    await expectPlayingAndVisible(ig, 'v1');
    expect(await ig.mediaPlays('v1')).toBe(1);
  });

  test('swiped away and back after the hold would have ended: plays at once', async ({ ig, page }) => {
    await ig.open('/reels/');
    const { videoStart } = await ig.T();
    await ig.play('v1');
    await ig.runFor(100);
    await pause(page, 'v1');
    await ig.runFor(videoStart.cap); // the hold's deadline has passed: it "finished loading"
    const back = await ig.play('v1');
    await ig.runFor(1);
    await expect.poll(() => call(page, back)).toBe('resolved');
    await expectPlayingAndVisible(ig, 'v1');
  });

  test('origPlay rejects once at release (e.g. AbortError): retried, ends up playing', async ({ ig, page }) => {
    await ig.open('/reels/');
    await page.evaluate(() => window.__media.failNext('v1', 'reject:AbortError'));
    const c = await ig.play('v1');
    await ig.runUntilReleased('v1');
    await ig.runFor(500); // the retry
    await expect.poll(() => call(page, c)).toBe('resolved');
    await expectPlayingAndVisible(ig, 'v1');
    expect(await ig.mediaPlays('v1')).toBe(2);
    expect((await logs(page)).join('\n')).toMatch(/rejected AbortError, retrying/);
  });

  test('origPlay rejects twice: the caller gets the rejection, like native play()', async ({ ig, page }) => {
    await ig.open('/reels/');
    await page.evaluate(() => { window.__media.failNext('v1', 'reject:NotAllowedError'); window.__media.failNext('v1', 'reject:NotAllowedError'); });
    const c = await ig.play('v1');
    await ig.runUntilReleased('v1');
    await ig.runFor(500);
    await expect.poll(() => call(page, c)).toBe('rejected:NotAllowedError');
    expect(await ig.overlays()).toEqual([]);
  });

  test('play() resolved but the element stayed paused: the watchdog starts it', async ({ ig, page }) => {
    await ig.open('/reels/');
    await page.evaluate(() => window.__media.failNext('v1', 'stuck'));
    await ig.play('v1');
    await ig.runUntilReleased('v1');
    expect((await ig.video('v1')).paused).toBe(true);
    await ig.runFor(1500);
    await expectPlayingAndVisible(ig, 'v1');
    expect((await logs(page)).join('\n')).toMatch(/still paused/);
  });

  test('a pause right after release is respected (no watchdog restart)', async ({ ig, page }) => {
    await ig.open('/reels/');
    await ig.play('v1');
    await ig.runUntilReleased('v1');
    await expect.poll(() => ig.playState('v1')).toBe('resolved');
    await pause(page, 'v1');
    await ig.runFor(3000);
    expect((await ig.video('v1')).paused).toBe(true);
    expect(await ig.mediaPlays('v1')).toBe(1);
  });

  test('a reused <video> given a new src and played at once is held, then plays visibly', async ({ ig, page }) => {
    // currentSrc lags behind src until the browser's resource selection runs, so keying on
    // currentSrc first took the new reel for the old (already released) one.
    await ig.open('/reels/');
    await ig.play('v1');
    await ig.runUntilReleased('v1');
    await expect.poll(() => ig.playState('v1')).toBe('resolved');
    const c = await page.evaluate(() => {
      const v = document.getElementById('v1');
      v.src = '/__fixture/media/3.wav';
      return window.fx.play('v1');
    });
    expect((await ig.video('v1')).playbackRate).toBe(0); // the new reel is frozen under the overlay
    expect(await ig.overlays()).toHaveLength(1);
    await ig.runUntilReleased('v1');
    await expect.poll(() => call(page, c)).toBe('resolved');
    await expectPlayingAndVisible(ig, 'v1');
  });

  test('src set during the hold: the new source is the one released', async ({ ig, page }) => {
    await ig.open('/reels/');
    const c = await ig.play('v1');
    await ig.runFor(100);
    await page.evaluate(() => { document.getElementById('v1').src = '/__fixture/media/4.wav'; });
    const c2 = await ig.play('v1');
    await ig.runUntilReleased('v1');
    await expect.poll(() => call(page, c)).toBe('resolved');
    await expect.poll(() => call(page, c2)).toBe('resolved');
    await expectPlayingAndVisible(ig, 'v1');
    await ig.runFor(1000); // loadstart for the new src has fired by now: still visible
    expect(await ig.opacity('v1')).toBe('1');
  });

  test('every hold start and end is logged with its outcome', async ({ ig, page }) => {
    await ig.open('/reels/');
    await ig.play('v1');
    await ig.runFor(50);
    await pause(page, 'v1');
    await ig.play('v2');
    await ig.runUntilReleased('v2');
    await expect.poll(() => ig.playState('v2')).toBe('resolved');
    const text = (await logs(page)).join('\n');
    expect(text).toMatch(/hold #1 start \d+ ms/);
    expect(text).toMatch(/hold #1 cancelled: pause\(\)/);
    expect(text).toMatch(/hold #2 start \d+ ms/);
    expect(text).toMatch(/hold #2 released: playing, on screen/);
  });
});

// Owner report 2026-12-09 ("frozen video"): after the fake loading hold, the real video often
// still had to load, so a frozen first frame followed the spinner: fake wait + real wait. Now the
// real play() starts with the hold at playbackRate 0 (buffers, nothing advances, no 'pause'), and
// the spinner stays after the fake hold until the video can really play: max(fake, real).
// __media.loadIn(id, ms) (media-shim.js) makes a video get its data `ms` after its first play().
// Small intensity: shorter fake holds, so the overlay's per-frame tracking costs less real time.
const SMALL = { config: { intensity: 0.3 } };
const fakeMs = async (page, n = 1) => {
  const line = (await logs(page)).find((l) => l.includes('hold #' + n + ' start'));
  return Number(/start (\d+) ms/.exec(line)[1]);
};
const countPauseEvents = (page, id) => page.evaluate((id) => {
  window.__pauseEvents = 0;
  document.getElementById(id).addEventListener('pause', () => { window.__pauseEvents++; });
}, id);

test.describe('loading hold absorbs the real loading (max(fake, real), never fake + real)', () => {
  test('ready before the fake hold ends: released at the fake time, as before', async ({ ig, page }) => {
    await ig.open('/reels/');
    const { videoStart } = await ig.T();
    await page.evaluate(() => window.__media.loadIn('v1', 300)); // < videoStart.floor
    await ig.play('v1');
    const d = await fakeMs(page);
    const t = await ig.runUntilReleased('v1');
    expect(t).toBeGreaterThanOrEqual(Math.max(d, videoStart.floor));
    expect(t).toBeLessThanOrEqual(d + 50);
    await expect.poll(() => ig.playState('v1')).toBe('resolved');
    await expectPlayingAndVisible(ig, 'v1');
    expect((await ig.video('v1')).playbackRate).toBe(1);
    const text = (await logs(page)).join('\n');
    expect(text).not.toMatch(/fake done/);
    expect(text).toMatch(/hold #1 released: playing, on screen/);
    expect(await page.evaluate(() => window.__media.preloads('v1'))).toBe(1);
    expect(await ig.mediaPlays('v1')).toBe(1);
  });

  test('not ready when the fake hold ends: the spinner stays over the frozen video until canplay', async ({ ig, page }) => {
    await ig.open('/reels/', SMALL);
    const { loadingTint } = await ig.T();
    await countPauseEvents(page, 'v1');
    const LOAD = 2500; // longer than any fake hold at intensity 0.3 (cap 5000 * 0.3)
    await page.evaluate((ms) => window.__media.loadIn('v1', ms), LOAD);
    await ig.play('v1');
    const d = await fakeMs(page);
    expect(d).toBeLessThan(LOAD - 200);

    // (c) The real play() reached the media layer at once, at rate 0, rate set first.
    const log0 = await page.evaluate(() => window.__media.log.filter((e) => e.id === 'v1').map((e) => e.op + ':' + (e.op === 'play' ? e.rate : e.v)));
    expect(log0).toEqual(['rate:0', 'play:0']);
    expect((await ig.video('v1'))).toEqual({ paused: false, playbackRate: 0 });

    await ig.runFor(d + 100); // the fake hold is over, the video still has no data
    expect(await ig.released('v1')).toBe(false);
    expect(await ig.overlays()).toEqual([{ background: `rgba(0, 0, 0, ${loadingTint})`, display: 'flex' }]);
    expect(await ig.video('v1')).toEqual({ paused: false, playbackRate: 0 }); // not advancing
    expect(await ig.mediaPlays('v1')).toBe(0);
    expect(await ig.playState('v1')).toBe('pending');
    expect((await logs(page)).join('\n')).toMatch(/hold #1 fake done, waiting for the video \(readyState 0\)/);

    const t = d + 100 + (await ig.runUntilReleased('v1'));
    expect(t).toBeGreaterThanOrEqual(LOAD); // released at the canplay moment, not before
    expect(t).toBeLessThanOrEqual(LOAD + 50);
    await expect.poll(() => ig.playState('v1')).toBe('resolved');
    await expectPlayingAndVisible(ig, 'v1');
    expect((await ig.video('v1')).playbackRate).toBe(1);
    const line = (await logs(page)).find((l) => /hold #1 released after real load/.test(l));
    expect(line).toMatch(/released after real load \+\d+ ms \(canplay\)/);
    expect(Math.abs(Number(/\+(\d+) ms/.exec(line)[1]) - (LOAD - d))).toBeLessThanOrEqual(1);
    // Never a pause: not called on the media layer, no 'pause' event Instagram could see.
    expect(await ig.mediaPauses('v1')).toBe(0);
    expect(await page.evaluate(() => window.__pauseEvents)).toBe(0);
  });

  test('never ready: released anyway at the cap after the fake hold, with a log line', async ({ ig, page }) => {
    test.setTimeout(90_000); // ~9 s of fake time with the overlay up
    await ig.open('/reels/', SMALL);
    await page.evaluate(() => window.__media.loadIn('v1', null));
    await ig.play('v1');
    const d = await fakeMs(page);
    await ig.runFor(d + 8000 - 300);
    expect(await ig.released('v1')).toBe(false);
    expect(await ig.overlays()).toHaveLength(1);
    await ig.runFor(600);
    expect(await ig.released('v1')).toBe(true);
    expect(await ig.opacity('v1')).toBe('1');
    expect(await ig.overlays()).toEqual([]);
    expect((await ig.video('v1')).playbackRate).toBe(1);
    expect((await logs(page)).join('\n')).toMatch(/hold #1 video still not ready 8000 ms after the fake hold \(readyState 0\), released anyway/);
  });

  test('safety net: a capped wait with no data at all turns the preload off for the session', async ({ ig, page }) => {
    // If iOS doesn't buffer at rate 0, every hold would end at the cap. One capped wait with
    // readyState < 2 switches the preload off (memory only); later holds are exactly as before.
    test.setTimeout(150_000); // two capped waits, ~18 s of fake time with an overlay up
    await ig.open('/reels/', SMALL);
    const offLine = 'preload: video did not load at playbackRate 0 on this device, falling back to play-at-release';
    const offLines = async () => (await logs(page)).filter((l) => l.endsWith(offLine)).length;

    // A frame but not enough to play (readyState 2) at the cap: the preload did load something.
    await page.evaluate(() => window.__media.loadIn('v1', null, 2));
    await ig.play('v1');
    await ig.runFor((await fakeMs(page, 1)) + 8000 + 300);
    expect(await ig.released('v1')).toBe(true);
    expect((await logs(page)).join('\n')).toMatch(/hold #1 video still not ready 8000 ms after the fake hold \(readyState 2\)/);
    expect(await offLines()).toBe(0);

    // No data at all at the cap: the preload is switched off, logged once.
    await page.evaluate(() => window.__media.loadIn('v2', null));
    await ig.play('v2');
    expect(await page.evaluate(() => window.__media.preloads('v2'))).toBe(1); // still preloading
    await ig.runFor((await fakeMs(page, 2)) + 8000 + 300);
    expect(await ig.released('v2')).toBe(true);
    expect(await offLines()).toBe(1);

    // Later holds: no rate-0 preload, no waiting; the real play() at the fake time, as before.
    await page.evaluate(() => window.__media.loadIn('v3', null));
    const c = await ig.play('v3');
    const d = await fakeMs(page, 3);
    expect(await page.evaluate(() => window.__media.preloads('v3'))).toBe(0);
    expect(await page.evaluate(() => window.__media.rates('v3'))).toEqual([]);
    const t = await ig.runUntilReleased('v3');
    expect(t).toBeLessThanOrEqual(d + 50);
    expect(await ig.mediaPlays('v3')).toBe(1);
    expect(await ig.overlays()).toEqual([]);
    const text = (await logs(page)).join('\n');
    expect(text).not.toMatch(/hold #3 fake done/);
    expect(await offLines()).toBe(1);
    expect(await call(page, c)).toBe('pending'); // like native: v3 never gets data
  });

  test('a stall in progress when a reused element gets a new src + hold: the stall\'s end leaves the hold alone', async ({ ig, page }) => {
    test.setTimeout(150_000);
    await ig.open('/reels/');
    const { stall, loadingTint } = await ig.T();
    await ig.play('v1');
    await ig.runUntilReleased('v1', { step: 250 });
    await expect.poll(() => ig.playState('v1')).toBe('resolved');
    const since = await page.evaluate(() => Date.now());
    const rates = () => page.evaluate((since) => window.__media.rates('v1', since), since);
    // Play on until a stall has started (rate 0 under the buffer tint). 100 ms steps: shorter
    // than any stall (floor 450), so it is caught while still frozen.
    for (let t = 0; t < 600_000 && (await rates()).length < 1; t += 100) await ig.runFor(100);
    expect((await rates()).map((r) => r.v)).toEqual([0]);
    const playsBefore = await ig.mediaPlays('v1');
    // Instagram recycles the element for the next reel mid-stall; it is still loading.
    const c = await page.evaluate((cap) => {
      const v = document.getElementById('v1');
      v.src = '/__fixture/media/6.wav';
      window.__media.loadIn('v1', cap + 1000); // longer than any stall, inside REAL_LOAD_CAP_MS (8 s)
      return window.fx.play('v1');
    }, stall.cap);
    await ig.runFor(stall.cap + 100); // the old stall's end time has passed, inside the hold
    expect(await ig.overlays()).toEqual([{ background: `rgba(0, 0, 0, ${loadingTint})`, display: 'flex' }]);
    expect((await ig.video('v1')).playbackRate).toBe(0);
    expect(await ig.released('v1')).toBe(false);
    expect(await ig.mediaPlays('v1')).toBe(playsBefore);
    expect(await call(page, c)).toBe('pending');
    await ig.runUntilReleased('v1');
    await expect.poll(() => call(page, c)).toBe('resolved');
    await expectPlayingAndVisible(ig, 'v1');
    expect((await ig.video('v1')).playbackRate).toBe(1);
  });

  test('the preload play() is rejected: the hold carries on as before (real play() at release)', async ({ ig, page }) => {
    await ig.open('/reels/');
    await page.evaluate(() => window.__media.failPreload('v1', 'reject:NotAllowedError'));
    const c = await ig.play('v1');
    const d = await fakeMs(page);
    await ig.runFor(1);
    expect((await ig.video('v1')).playbackRate).toBe(1); // restored at once
    const t = await ig.runUntilReleased('v1');
    expect(t).toBeLessThanOrEqual(d + 50);
    await expect.poll(() => call(page, c)).toBe('resolved');
    await expectPlayingAndVisible(ig, 'v1');
    expect((await logs(page)).join('\n')).toMatch(/hold #1 preload play\(\) rejected NotAllowedError, loading starts at release/);
  });

  test('pause() while waiting for the real video cancels cleanly (rate restored, nothing plays later)', async ({ ig, page }) => {
    await ig.open('/reels/', SMALL);
    await page.evaluate(() => window.__media.loadIn('v1', 2500));
    const c = await ig.play('v1');
    const d = await fakeMs(page);
    await ig.runFor(d + 100);
    await pause(page, 'v1');
    await expect.poll(() => call(page, c)).toBe('rejected:AbortError');
    expect(await ig.overlays()).toEqual([]);
    expect(await ig.video('v1')).toEqual({ paused: true, playbackRate: 1 });
    await ig.runFor(5000); // the data arrives: nobody acts on it
    expect(await ig.released('v1')).toBe(false);
    expect(await ig.mediaPlays('v1')).toBe(0);
    expect(await ig.overlays()).toEqual([]);
    expect((await logs(page)).join('\n')).toMatch(/hold #1 cancelled: pause\(\)/);
  });

  test('the preload\'s own play event arriving after a pause does not start a new hold', async ({ ig, page }) => {
    await ig.open('/reels/');
    await page.evaluate(() => { window.fx.play('v1'); document.getElementById('v1').pause(); });
    await ig.runFor(10_000);
    expect(await ig.overlays()).toEqual([]);
    expect(await ig.released('v1')).toBe(false);
    expect(await ig.mediaPlays('v1')).toBe(0);
    expect(await page.evaluate(() => window.__media.preloads('v1'))).toBe(1);
    expect((await ig.video('v1')).paused).toBe(true);
  });

  test('leaving Reels while waiting for the real video: not played, preload stopped', async ({ ig, page }) => {
    await ig.open('/reels/', SMALL);
    await page.evaluate(() => window.__media.loadIn('v1', 10_000));
    const c = await ig.play('v1');
    const d = await fakeMs(page);
    await ig.runFor(d + 100);
    await page.evaluate(() => history.pushState(null, '', '/direct/inbox/'));
    await ig.runFor(300);
    await expect.poll(() => call(page, c)).toBe('rejected:AbortError');
    expect(await ig.video('v1')).toEqual({ paused: true, playbackRate: 1 });
    expect(await ig.overlays()).toEqual([]);
    expect((await logs(page)).join('\n')).toMatch(/hold #1 ended: left the reels surface/);
  });

  test('a new src while waiting for the real video: the new source preloads and is released when ready', async ({ ig, page }) => {
    await ig.open('/reels/', SMALL);
    await page.evaluate(() => window.__media.loadIn('v1', 10_000));
    const c = await ig.play('v1');
    const d = await fakeMs(page);
    await ig.runFor(d + 100);
    const c2 = await page.evaluate(() => {
      const v = document.getElementById('v1');
      v.src = '/__fixture/media/5.wav';
      window.__media.loadIn('v1', 400);
      return window.fx.play('v1');
    });
    expect(await page.evaluate(() => window.__media.preloads('v1'))).toBe(2);
    const t = await ig.runUntilReleased('v1');
    expect(t).toBeGreaterThanOrEqual(400);
    expect(t).toBeLessThanOrEqual(450);
    await expect.poll(() => call(page, c)).toBe('resolved');
    await expect.poll(() => call(page, c2)).toBe('resolved');
    await expectPlayingAndVisible(ig, 'v1');
    const text = (await logs(page)).join('\n');
    expect(text).toMatch(/hold #1 source changed during the hold/);
    expect(text).toMatch(/hold #1 released after real load/);
  });

  test('scrolling back to a released video: plays at once, no hold and no rate-0 preload', async ({ ig, page }) => {
    await ig.open('/reels/');
    await ig.play('v1');
    await ig.runUntilReleased('v1');
    await expect.poll(() => ig.playState('v1')).toBe('resolved');
    await pause(page, 'v1');
    const writes = (await page.evaluate(() => window.__media.rates('v1'))).length;
    const back = await ig.play('v1');
    await expect.poll(() => call(page, back)).toBe('resolved');
    expect(await ig.overlays()).toEqual([]);
    expect(await page.evaluate(() => window.__media.preloads('v1'))).toBe(1); // only the first hold's
    expect((await page.evaluate(() => window.__media.rates('v1'))).length).toBe(writes);
  });

  for (const [name, opts] of [
    ['loading hold switched off', { config: { tuning: true }, tune: { effects: { videoStart: false } } }],
    ['OFF day', { config: { intensity: 0 } }],
  ]) {
    test(`${name}: no hold and no rate-0 trick at all`, async ({ ig, page }) => {
      await ig.open('/reels/', opts);
      await ig.play('v1');
      await expect.poll(() => ig.playState('v1')).toBe('resolved');
      expect(await ig.overlays()).toEqual([]);
      expect(await page.evaluate(() => window.__media.preloads('v1'))).toBe(0);
      expect(await page.evaluate(() => window.__media.rates('v1'))).toEqual([]);
      expect(await ig.mediaPlays('v1')).toBe(1);
    });
  }

  test('reels counter: a reel skipped during its hold is not counted, a released one is, once', async ({ ig, page }) => {
    // The preload's 'playing' (rate 0, nothing on screen) must not count as a watched reel.
    await ig.open('/reels/');
    const reels = async () => { await ig.runFor(1000); return JSON.parse(await page.evaluate(() => localStorage.getItem('__fr_session'))).reels; };
    await ig.play('v1');
    await ig.runFor(100);
    await pause(page, 'v1');
    expect(await reels()).toBe(0);
    await ig.play('v2');
    await ig.runUntilReleased('v2');
    await expect.poll(() => ig.playState('v2')).toBe('resolved');
    expect(await reels()).toBe(1);
  });
});
