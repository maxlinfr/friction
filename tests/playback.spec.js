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
    expect(await ig.opacity('v1')).toBe('0');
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
