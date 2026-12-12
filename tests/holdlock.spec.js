// Owner report 2026-12-09 (iOS, real Instagram): "it shows the overlay but the actual video keeps
// playing". The loading hold preloads with the real play() at playbackRate 0, and something set
// the rate back. Required: during the hold at most a frozen frame, never motion, never sound;
// when it ends the video plays at once from where the hold started, with no second load.
// The engine's layers, each simulated here through the media shim (media-shim.js):
//   (a) rate lock: Instagram's playbackRate writes are recorded and applied at release;
//       defaultPlaybackRate is 0 during the hold (the load algorithm resets the rate to it).
//   (b) silence: muted during the hold; Instagram's muted writes are recorded and applied at release.
//   (c) motion guard: a rate that isn't 0 is set back to 0, or the video is paused instead.
//   (d) release: seek back to the hold's start, then Instagram's rate and muted, then play.
// Instagram must never see our own 'pause' / 'volumechange' events.
import { test, expect } from './helpers.js';

const logs = async (page) => (await page.evaluate(() => window.__friction.logs())).join('\n');
const raw = (page, id) => page.evaluate((id) => window.__media.raw(id), id);
const call = (page, i) => page.evaluate((i) => window.fx.callState(i), i);
// Late audio (a random mute right after release) and stalls off: what's checked at release is the
// hold's own doing.
const OPTS = { config: { tuning: true }, tune: { effects: { lateAudio: false, stall: false } } };

// Instagram's player: listeners on the element and on the document (capture and bubble), counting
// each event any of them gets once. `sound`: Instagram's sound state before the reel plays.
async function asInstagram(page, id, { sound = false } = {}) {
  // Its sound state first; its own 'volumechange' for that has been delivered before it listens.
  await page.evaluate(([id, sound]) => { document.getElementById(id).muted = !sound; }, [id, sound]);
  await page.evaluate((id) => {
  const v = document.getElementById(id);
  window.igEv = { pause: 0, volumechange: 0 };
  const seen = new WeakSet();
  const hit = (e) => { if (e.target === v && !seen.has(e)) { seen.add(e); window.igEv[e.type]++; } };
  for (const t of ['pause', 'volumechange']) {
    v.addEventListener(t, hit);
    document.addEventListener(t, hit);
    document.addEventListener(t, hit, true);
  }
  }, id);
}
const igEvents = (page) => page.evaluate(() => window.igEv);

/**
 * Steps the fake clock through the hold, sampling the element's real state (below the engine's
 * wrappers) every step, until it is released. Returns the samples and the state at release.
 */
async function throughHold(ig, page, id, { step = 50, max = 10_000, during } = {}) {
  const samples = [];
  for (let t = 0; t <= max; t += step) {
    if (await ig.released(id)) return { samples, t, atRelease: await raw(page, id) };
    samples.push(await raw(page, id));
    if (during) await during(t);
    await ig.runFor(step);
  }
  throw new Error(`${id} not released within ${max} ms`);
}

// Never motion, never sound while held: the position stays at the start (within the guard's
// 0.05 s), and the element is muted throughout.
function expectFrozenAndSilent(samples, t0 = 0) {
  expect(samples.length).toBeGreaterThan(3);
  for (const s of samples) {
    expect(s.t, 'never moves past the guard').toBeLessThanOrEqual(t0 + 0.05);
    expect(s.muted, 'never audible during the hold').toBe(true);
  }
}

// After release: playing from the hold's start with the given rate / muted, advancing at that rate.
async function expectPlaysFromStart(ig, page, id, { rate, muted }) {
  const r = await raw(page, id);
  expect(r).toMatchObject({ rate, muted, paused: false, defaultRate: 1 });
  // Every rate write and play() (the preload, the guard's, the release's) happened at the start
  // position: the release started it from there. (The fake clock moves on a little with the
  // overlay's last animation frames before `r` is read, so r.t itself can be a few ms on.)
  const pos = await page.evaluate((id) => window.__media.positions(id), id);
  expect(pos.length).toBeGreaterThanOrEqual(2);
  for (const p of pos) expect(p).toBeLessThanOrEqual(0.01);
  expect(r.t).toBeLessThanOrEqual(0.1);
  await ig.runFor(1000);
  const r2 = await raw(page, id);
  expect(Math.abs(r2.t - r.t - rate)).toBeLessThanOrEqual(0.02);
  // One preload, one real start: the release plays from the preloaded data, no second load.
  expect(await page.evaluate((id) => window.__media.preloads(id), id)).toBe(1);
  expect(await ig.mediaPlays(id)).toBe(1);
}

test.describe('loading hold: the video stays frozen and silent under the overlay', () => {
  test('(a) Instagram writes playbackRate during the hold: held at 0, its last value applied at release', async ({ ig, page }) => {
    await ig.open('/reels/', OPTS);
    await asInstagram(page, 'v1', { sound: true });
    // Instagram's player re-asserting its rate on 'play' (the preload's), and again later.
    await page.evaluate(() => {
      const v = document.getElementById('v1');
      v.addEventListener('play', () => { v.playbackRate = 1; });
    });
    const c = await ig.play('v1');
    expect((await raw(page, 'v1')).rate).toBe(0);
    const { samples } = await throughHold(ig, page, 'v1', {
      during: async (t) => {
        if (t === 200) await page.evaluate(() => { document.getElementById('v1').playbackRate = 1.5; });
      },
    });
    expectFrozenAndSilent(samples);
    for (const s of samples) expect(s.rate).toBe(0);
    await expect.poll(() => call(page, c)).toBe('resolved');
    await expectPlaysFromStart(ig, page, 'v1', { rate: 1.5, muted: false });
    expect(await igEvents(page)).toEqual({ pause: 0, volumechange: 0 });
    const text = await logs(page);
    expect(text).toMatch(/hold #1 preload: Instagram set playbackRate=1, held at 0 \(applied at release\)/);
    expect(text).toMatch(/hold #1 preload: muted for the hold \(sound was on\)/);
    expect(text).toMatch(/hold #1 applied what Instagram set during the hold: rate 1\.5/);
    expect(text).not.toMatch(/paused it instead/);
  });

  // Report #7 (2026-12-10): Instagram read the rate (0, ours) and wrote it back; that was applied
  // at release / cancel as its wish, leaving videos stuck at rate 0 (several taps to play).
  test('(a) Instagram writing back the 0 it reads is ignored: the video plays at its old rate after the hold', async ({ ig, page }) => {
    await ig.open('/reels/', OPTS);
    await asInstagram(page, 'v1', { sound: true });
    await page.evaluate(() => {
      const v = document.getElementById('v1');
      v.addEventListener('play', () => { v.playbackRate = v.playbackRate; }); // reads 0, writes 0
    });
    const c = await ig.play('v1');
    await ig.runUntilReleased('v1');
    await expect.poll(() => call(page, c)).toBe('resolved');
    expect((await raw(page, 'v1')).rate).toBe(1);
    const text = await logs(page);
    expect(text).toMatch(/hold #1 preload: Instagram wrote back playbackRate=0 \(ours\), ignored/);
    expect(text).not.toMatch(/applied what Instagram set during the hold: rate 0/);
    // A cancelled hold (Instagram pauses it) doesn't leave it at 0 either.
    await page.evaluate(() => { const v = document.getElementById('v2'); v.addEventListener('play', () => { v.playbackRate = v.playbackRate; }); });
    await ig.play('v2');
    await ig.runFor(100);
    await page.evaluate(() => document.getElementById('v2').pause());
    expect((await raw(page, 'v2')).rate).toBe(1);
  });

  test('(a) the browser resets the rate to defaultPlaybackRate on play(): that is 0 during the hold', async ({ ig, page }) => {
    await ig.open('/reels/', OPTS);
    await asInstagram(page, 'v1');
    await page.evaluate(() => window.__media.resetOnPlay('v1', { to: 'default' }));
    await ig.play('v1');
    const { samples } = await throughHold(ig, page, 'v1');
    expectFrozenAndSilent(samples);
    for (const s of samples) expect(s).toMatchObject({ rate: 0, defaultRate: 0 });
    await expectPlaysFromStart(ig, page, 'v1', { rate: 1, muted: true });
    expect(await igEvents(page)).toEqual({ pause: 0, volumechange: 0 });
    const text = await logs(page);
    expect(text).not.toMatch(/set back to 0/);
    expect(text).not.toMatch(/paused it instead/);
  });

  test('(c) the rate silently reset to 1 when play() starts: set back to 0 at once, nothing moves', async ({ ig, page }) => {
    await ig.open('/reels/', OPTS);
    await asInstagram(page, 'v1', { sound: true });
    await page.evaluate(() => window.__media.resetOnPlay('v1', { to: 1, silent: true }));
    await ig.play('v1');
    const { samples } = await throughHold(ig, page, 'v1');
    expectFrozenAndSilent(samples);
    await expectPlaysFromStart(ig, page, 'v1', { rate: 1, muted: false });
    expect(await igEvents(page)).toEqual({ pause: 0, volumechange: 0 });
    const text = await logs(page);
    expect(text).toMatch(/hold #1 preload: playbackRate was 1 \(playing\), set back to 0/);
    expect(text).not.toMatch(/paused it instead/);
    expect(await ig.mediaPauses('v1')).toBe(0);
  });

  test('(c) rate reset to 1 and rate 0 refused while playing: paused instead, its pause hidden from Instagram', async ({ ig, page }) => {
    await ig.open('/reels/', OPTS);
    await asInstagram(page, 'v1', { sound: true });
    await page.evaluate(() => window.__media.resetOnPlay('v1', { to: 1, silent: true, sticky: true }));
    const c = await ig.play('v1');
    const { samples } = await throughHold(ig, page, 'v1');
    expectFrozenAndSilent(samples);
    for (const s of samples) expect(s.paused).toBe(true); // the fallback: really paused, so nothing moves
    await expect.poll(() => call(page, c)).toBe('resolved');
    await expectPlaysFromStart(ig, page, 'v1', { rate: 1, muted: false });
    expect(await igEvents(page)).toEqual({ pause: 0, volumechange: 0 });
    expect(await ig.mediaPauses('v1')).toBe(1); // ours, never seen by Instagram
    const text = await logs(page);
    expect(text).toMatch(/hold #1 preload: video moved at rate 0 \(rate 1, \+0\.00 s, playing\), paused it instead/);
    expect(text).toMatch(/hid our own pause event from Instagram/);
    expect(text).not.toMatch(/preload play\(\) rejected/); // our pause's AbortError isn't a failed preload
  });

  test('(c)(d) the position moves with no event at all: the 250 ms poll pauses it, release seeks back to the start', async ({ ig, page }) => {
    await ig.open('/reels/', OPTS);
    await asInstagram(page, 'v1', { sound: true });
    await ig.play('v1');
    await page.evaluate(() => window.__media.drift('v1', 0.3)); // e.g. iOS playing a moment before rate 0 took
    await ig.runFor(300);
    const text0 = await logs(page);
    expect(text0).toMatch(/hold #1 preload: video moved at rate 0 \(rate 0, \+0\.30 s, poll\), paused it instead/);
    const r = await raw(page, 'v1');
    expect(r).toMatchObject({ paused: true, muted: true, rate: 0 });
    expect(r.t).toBeCloseTo(0.3, 3); // paused right there: no further motion
    await ig.runUntilReleased('v1');
    expect(await page.evaluate(() => window.__media.seeks('v1'))).toEqual([0]);
    await expectPlaysFromStart(ig, page, 'v1', { rate: 1, muted: false });
    expect(await igEvents(page)).toEqual({ pause: 0, volumechange: 0 });
    expect(await logs(page)).toMatch(/hold #1 seeked back 0\.30 s to where the hold started/);
  });

  test('(b) Instagram unmutes during the hold: stays muted, unmuted at release, Instagram reads its own value', async ({ ig, page }) => {
    await ig.open('/reels/', OPTS);
    await asInstagram(page, 'v1', { sound: false });
    // Instagram syncing its (global) sound-on state onto the video when it starts.
    await page.evaluate(() => {
      const v = document.getElementById('v1');
      v.addEventListener('play', () => { v.muted = false; window.igRead = v.muted; });
    });
    await ig.play('v1');
    const { samples } = await throughHold(ig, page, 'v1');
    expectFrozenAndSilent(samples);
    expect(await page.evaluate(() => window.igRead)).toBe(false);
    await expectPlaysFromStart(ig, page, 'v1', { rate: 1, muted: false });
    expect(await igEvents(page)).toEqual({ pause: 0, volumechange: 0 });
    expect(await logs(page)).toMatch(/hold #1 preload: Instagram set muted=false, kept muted \(applied at release\)/);
  });

  test('(b) Instagram mutes during the hold (sound was on): muted throughout, still muted after release', async ({ ig, page }) => {
    await ig.open('/reels/', OPTS);
    await asInstagram(page, 'v1', { sound: true });
    await ig.play('v1');
    expect(await page.evaluate(() => document.getElementById('v1').muted)).toBe(false); // what Instagram reads
    const { samples } = await throughHold(ig, page, 'v1', {
      during: async (t) => { if (t === 100) await page.evaluate(() => { document.getElementById('v1').muted = true; }); },
    });
    expectFrozenAndSilent(samples);
    await expectPlaysFromStart(ig, page, 'v1', { rate: 1, muted: true });
    expect(await igEvents(page)).toEqual({ pause: 0, volumechange: 0 });
    // Writes that reached the element: Instagram's sound on before the reel, then the hold's
    // mute. Never unmuted since.
    expect(await page.evaluate(() => window.__media.mutes('v1'))).toEqual([false, true]);
    expect(await logs(page)).toMatch(/hold #1 applied what Instagram set during the hold: muted true/);
  });

  test('a pause during the hold gives back Instagram\'s rate and sound, from where the hold started', async ({ ig, page }) => {
    await ig.open('/reels/', OPTS);
    await asInstagram(page, 'v1', { sound: false });
    const c = await ig.play('v1');
    await ig.runFor(100);
    await page.evaluate(() => {
      const v = document.getElementById('v1');
      v.playbackRate = 1.25;
      v.muted = false;
    });
    expect(await raw(page, 'v1')).toMatchObject({ rate: 0, muted: true, paused: false });
    await page.evaluate(() => document.getElementById('v1').pause()); // Instagram's own pause
    await expect.poll(() => call(page, c)).toBe('rejected:AbortError');
    const r = await raw(page, 'v1');
    expect(r).toMatchObject({ paused: true, rate: 1.25, muted: false, defaultRate: 1, t: 0 });
    // Instagram's own pause() is Instagram's: its event is seen. Our unmute's isn't.
    expect(await igEvents(page)).toEqual({ pause: 1, volumechange: 0 });
    await ig.runFor(5000);
    expect((await raw(page, 'v1')).t).toBe(0);
    expect(await ig.mediaPlays('v1')).toBe(0);
  });
});
