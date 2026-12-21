// Reels taps like the app (owner decision 2026-12-09; double-tap-to-like since 2026-12-02):
// a single tap on the video pauses / resumes (after the double-tap window), with our own paused
// overlay (play symbol + sound button); a double tap likes (heart, never unlike, never a comment)
// and never pauses or toggles sound. Instagram never sees taps on the video area: its tap layer
// toggles mute on pointerup, like on the phone. Taps on real controls reach Instagram at once.
// Styling, not friction: every day and intensity; switch "doubleTap" in the tuning panel.
import { test, expect } from './helpers.js';

const WINDOW = 260; // TAP.window in friction.js
const NO_FRICTION = { config: { intensity: 0 } }; // most tests: no loading holds in the way

// A reel built like Instagram's on the owner's phone: the video, and over it the reel UI
// ([id^="clipsoverlay"]) holding an unlabelled role=button tap layer (mute toggle, with the
// mute icon inside it), the Like button, the author link and a labelled "More" button.
// Instagram's handlers sit on the document in the bubble phase, like React's root listener.
// The tap layer toggles mute on pointerup and counts every event it gets. Variant
// { muteOn: 'pointerdown' } (owner report 2026-12-09: every tap toggled mute once the downs
// passed through): it toggles its own mute state (ig.igMuted) on pointerdown and writes it to the
// video, like the phone. `opt`: `liked` (boolean) or { liked, muteOn }.
const buildReel = (opt) => {
  const { liked = false, muteOn = 'pointerup' } = opt && typeof opt === 'object' ? opt : { liked: !!opt };
  for (const id of ['v2', 'clip3']) document.getElementById(id).remove();
  const SVG = 'http://www.w3.org/2000/svg';
  const icon = (label) => {
    const s = document.createElementNS(SVG, 'svg');
    s.setAttribute('aria-label', label);
    s.setAttribute('width', '24'); s.setAttribute('height', '24');
    return s;
  };
  const div = (id, css, role) => {
    const d = document.createElement('div');
    d.id = id;
    d.style.cssText = css;
    if (role) d.setAttribute('role', role);
    return d;
  };
  const v = document.getElementById('v1');
  const reel = div('reel', 'position:relative;width:320px;height:300px');
  v.replaceWith(reel);
  reel.appendChild(v);
  const ov = reel.appendChild(div('clipsoverlay1', 'position:absolute;inset:0'));
  const tapL = ov.appendChild(div('taplayer', 'position:absolute;inset:0', 'button'));
  tapL.appendChild(icon('Audio is muted')).style.cssText = 'position:absolute;right:8px;top:8px';
  const like = ov.appendChild(div('like', 'position:absolute;right:8px;bottom:60px;width:40px;height:40px', 'button'));
  like.appendChild(icon(liked ? 'Unlike' : 'Like'));
  const more = ov.appendChild(div('more', 'position:absolute;right:8px;bottom:10px;width:40px;height:40px', 'button'));
  more.setAttribute('aria-label', 'More');
  const a = ov.appendChild(document.createElement('a'));
  a.id = 'author';
  a.href = '/someone/';
  a.textContent = 'someone';
  a.style.cssText = 'position:absolute;left:8px;bottom:10px';
  window.ig = { mutes: 0, likes: 0, more: 0, author: 0, lastMute: null, noMute: false, seen: {}, trusted: {}, igMuted: v.muted, muteLog: [] };
  const onTapLayer = (e) => e.target instanceof Element && !!e.target.closest('#taplayer');
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'touchcancel', 'mousedown', 'mouseup', 'click', 'dblclick']) {
    document.addEventListener(type, (e) => {
      if (!onTapLayer(e)) return;
      window.ig.seen[type] = (window.ig.seen[type] || 0) + 1;
      if (e.isTrusted) window.ig.trusted[type] = (window.ig.trusted[type] || 0) + 1; // the user's own, not replays
    });
  }
  if (muteOn === 'pointerdown') {
    document.addEventListener('pointerdown', (e) => {
      if (!onTapLayer(e) || window.ig.noMute || (window.ig.trustedOnly && !e.isTrusted)) return;
      window.ig.mutes++;
      window.ig.igMuted = !window.ig.igMuted;
      window.ig.muteLog.push({ to: window.ig.igMuted, trusted: e.isTrusted });
      v.muted = window.ig.igMuted;
    });
  }
  // Like Instagram on the phone (issue #23): a press held 500 ms pauses the reel (hold to pause),
  // until the press ends (pointerup or pointercancel); a move past 10 px is no longer a tap or a press.
  let down = null, holdT = 0;
  const endPress = () => { clearTimeout(holdT); down = null; };
  document.addEventListener('pointerdown', (e) => {
    endPress();
    if (!onTapLayer(e)) return;
    down = { x: e.clientX, y: e.clientY };
    holdT = setTimeout(() => { if (down) { window.ig.holdPauses = (window.ig.holdPauses || 0) + 1; v.pause(); } }, 500);
  });
  document.addEventListener('pointermove', (e) => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10) endPress();
  });
  const tapEnd = (e) => {
    const d = down;
    endPress();
    if (muteOn !== 'pointerup') return;
    if (!onTapLayer(e) || window.ig.noMute || !d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10) return;
    window.ig.mutes++;
    window.ig.lastMute = { x: e.clientX, y: e.clientY, trusted: e.isTrusted };
    v.muted = !v.muted;
  };
  document.addEventListener('pointerup', tapEnd);
  document.addEventListener('pointercancel', endPress);
  document.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    if (t.closest('#like')) {
      window.ig.likes++;
      const s = document.querySelector('#like svg');
      s.setAttribute('aria-label', s.getAttribute('aria-label') === 'Like' ? 'Unlike' : 'Like');
    } else if (t.closest('#more')) window.ig.more++;
    else if (t.closest('#author')) { e.preventDefault(); window.ig.author++; }
  });
};
const state = (page) => page.evaluate(() => Object.assign({}, window.ig, {
  label: document.querySelector('#like svg') && document.querySelector('#like svg').getAttribute('aria-label'),
  hearts: document.querySelectorAll('[data-fr-heart]').length,
  paused: document.getElementById('v1').paused,
  muted: document.getElementById('v1').muted,
  ui: document.querySelectorAll('[data-fr-tapui="box"]').length,
}));
const centre = (page, sel) => page.evaluate((sel) => {
  const r = document.querySelector(sel).getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
}, sel);
const rect = (page, sel) => page.evaluate((sel) => {
  const e = document.querySelector(sel);
  if (!e) return null;
  const r = e.getBoundingClientRect();
  return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
}, sel);
// Instagram may see a tap's down, never the rest of a tap (nor a cancel in its place).
const noTapEnd = (seen) => {
  for (const t of ['pointerup', 'touchend', 'mousedown', 'mouseup', 'click', 'dblclick']) expect(seen[t], t).toBeUndefined();
};
const logs = async (page) => (await page.evaluate(() => window.__friction.logs())).join('\n');
const call = (page, i) => page.evaluate((i) => window.fx.callState(i), i);
const AWAY = { x: 60, y: 240 }; // on the video, clear of our overlay's buttons and Instagram's controls
async function tapVideo(page, n = 1, at) {
  const p = at || await centre(page, '#reel');
  for (let i = 0; i < n; i++) await page.mouse.click(p.x, p.y);
  return p;
}
const tapSel = async (page, sel) => { const p = await centre(page, sel); await page.mouse.click(p.x, p.y); };
/** A playing reel: no friction, Instagram's play() resolved. */
async function playingReel(ig, page, opts = NO_FRICTION, liked = false) {
  await ig.open('/reels/', opts);
  await page.evaluate(buildReel, liked);
  const c = await ig.play('v1');
  await expect.poll(() => call(page, c)).toBe('resolved');
}
async function pauseByTap(ig, page) {
  await tapVideo(page, 1, AWAY);
  await ig.runFor(WINDOW + 20);
  expect((await state(page)).paused).toBe(true);
}

test('double tap to like (issue #23): the reel keeps playing, Instagram never thinks a press is held', async ({ ig, page }) => {
  await playingReel(ig, page);
  await tapVideo(page, 2, AWAY);
  await ig.runFor(2000);
  const s = await state(page);
  expect(s.likes).toBe(1);
  expect(s.paused).toBe(false);
  expect(s.holdPauses).toBeUndefined();
  expect(s.mutes).toBe(0);
});

test('safety net: Instagram pausing the reel right after a tap anyway gets it played again', async ({ ig, page }) => {
  await playingReel(ig, page);
  await tapVideo(page, 2, AWAY);
  await ig.runFor(300);
  await page.evaluate(() => document.getElementById('v1').pause()); // Instagram, still thinking a press is held
  await ig.runFor(100);
  expect((await state(page)).paused).toBe(false);
  expect(await logs(page)).toMatch(/tap: Instagram paused the reel \d+ ms after a tap/);
  // Later, a pause of Instagram's is its own business.
  await ig.runFor(2000);
  await page.evaluate(() => document.getElementById('v1').pause());
  await ig.runFor(100);
  expect((await state(page)).paused).toBe(true);
});

test('Instagram\'s mute flash after a tap (reports #25/#26) is hidden before it shows, also with an empty label', async ({ ig, page }) => {
  await playingReel(ig, page);
  // Like the phone: the cancel makes Instagram show an unlabelled ~26 px icon in a circle near the
  // reel's centre (a little off it), inside its tap layer.
  await page.evaluate(() => {
    const layer = document.getElementById('taplayer');
    document.addEventListener('pointercancel', () => {
      if (document.getElementById('igflash')) return;
      const c = layer.appendChild(document.createElement('div'));
      c.id = 'igflash';
      c.style.cssText = 'position:absolute;left:162px;top:142px;width:44px;height:44px;border-radius:50%;background:rgba(0,0,0,.5)';
      const s = c.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
      s.setAttribute('width', '26'); s.setAttribute('height', '26');
      s.setAttribute('aria-label', ''); // report #26: an empty label is still no label
      // What a later frame of a paint would see: the circle's visibility at the first frame.
      requestAnimationFrame(() => { window.ig.flashFirstFrame = getComputedStyle(c).visibility; });
    });
  });
  await tapVideo(page, 2, AWAY);
  await ig.runFor(100);
  const vis = (sel) => page.evaluate((sel) => getComputedStyle(document.querySelector(sel)).visibility, sel);
  expect(await page.evaluate(() => window.ig.flashFirstFrame)).toBe('hidden');
  expect(await vis('#igflash')).toBe('hidden');
  expect(await vis('#taplayer')).toBe('visible'); // never the reel's own layer
  expect(await vis('#taplayer svg[aria-label]')).toBe('visible'); // nor labelled icons
  expect(await logs(page)).toMatch(/tap: hid Instagram's mute flash/);
  expect(await logs(page)).not.toMatch(/mute flash not found/);
  // Instagram reuses it for the next flash: it stays hidden. Labelled, it is shown again.
  await ig.runFor(2500);
  expect(await vis('#igflash')).toBe('hidden');
  await page.evaluate(() => document.querySelector('#igflash svg').setAttribute('aria-label', 'Play'));
  await tapVideo(page, 2, AWAY);
  await ig.runFor(100);
  expect(await vis('#igflash')).toBe('visible');
});

test('mute flash not found after a tap: the Log lists the small icons near the middle and why', async ({ ig, page }) => {
  await playingReel(ig, page);
  await page.evaluate(() => {
    const c = document.getElementById('taplayer').appendChild(document.createElement('div'));
    c.style.cssText = 'position:absolute;left:10px;top:250px;width:30px;height:30px';
    c.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg')).setAttribute('width', '30');
  });
  await tapVideo(page, 2, AWAY);
  await ig.runFor(1500);
  expect(await logs(page)).toMatch(/tap: mute flash not found after a tap; centres \[\[.*svgs near the middle: .*label=null .*dist \d+/);
});

test('single tap: paused after the double-tap window, our overlay shown, Instagram saw nothing', async ({ ig, page }) => {
  await playingReel(ig, page);
  await tapVideo(page, 1, AWAY);
  expect((await state(page)).paused).toBe(false);
  await ig.runFor(WINDOW - 20);
  expect((await state(page)).paused).toBe(false); // waits for a possible second tap
  await ig.runFor(40);
  const s = await state(page);
  expect(s.paused).toBe(true);
  expect(s.ui).toBe(1);
  expect(s.mutes).toBe(0);
  noTapEnd(s.seen); // the end of the tap never reached Instagram's tap layer
  expect(s.seen.pointerdown).toBe(1); // the start did (its swiping needs every down)...
  expect(s.seen.pointercancel).toBe(1); // ...then told the press is over (#23)
  expect(s.holdPauses).toBeUndefined(); // Instagram never thought the press was held
  expect(s.likes).toBe(0);
  expect(s.hearts).toBe(0);
  // Over the video's box; play symbol centred, sound button 16 px above it; only they take taps.
  const box = await rect(page, '[data-fr-tapui="box"]');
  expect(box).toEqual(await rect(page, '#v1'));
  const play = await rect(page, '[data-fr-tapui="play"]');
  const snd = await rect(page, '[data-fr-tapui="sound"]');
  expect(play.w).toBe(72);
  expect(Math.abs(play.x + play.w / 2 - (box.x + box.w / 2))).toBeLessThanOrEqual(1);
  expect(Math.abs(play.y + play.h / 2 - (box.y + box.h / 2))).toBeLessThanOrEqual(1);
  expect(snd.w).toBe(44);
  expect(play.y - (snd.y + snd.h)).toBe(16);
  expect(Math.abs(snd.x + snd.w / 2 - (play.x + play.w / 2))).toBeLessThanOrEqual(1);
  const css = await page.evaluate(() => {
    const cs = (sel) => getComputedStyle(document.querySelector(sel));
    return { z: cs('[data-fr-tapui="box"]').zIndex, box: cs('[data-fr-tapui="box"]').pointerEvents,
      play: cs('[data-fr-tapui="play"]').pointerEvents, snd: cs('[data-fr-tapui="sound"]').pointerEvents,
      muted: document.querySelector('[data-fr-tapui="sound"]').getAttribute('data-fr-muted') };
  });
  expect(css).toEqual({ z: '2147483644', box: 'none', play: 'auto', snd: 'auto', muted: '1' });
  expect(await logs(page)).toMatch(/tap: paused/);
  // Nothing else happens later (no replayed tap, no mute).
  await ig.runFor(2000);
  expect(await state(page)).toMatchObject({ paused: true, mutes: 0, ui: 1 });
  noTapEnd((await state(page)).seen);
});

test('tap again on the video resumes (after the window); a tap on the play symbol resumes at once', async ({ ig, page }) => {
  await playingReel(ig, page);
  await pauseByTap(ig, page);
  await tapVideo(page, 1, AWAY);
  await ig.runFor(WINDOW + 20);
  let s = await state(page);
  expect(s).toMatchObject({ paused: false, ui: 0, mutes: 0 });
  noTapEnd(s.seen);
  expect(await logs(page)).toMatch(/tap: resumed/);

  await pauseByTap(ig, page);
  await tapSel(page, '[data-fr-tapui="play"]');
  s = await state(page); // no clock advance
  expect(s).toMatchObject({ paused: false, ui: 0, mutes: 0 });
  noTapEnd(s.seen);
});

test('sound button: toggles sound through Instagram\'s own mute, once per tap, and stays paused', async ({ ig, page }) => {
  await playingReel(ig, page);
  await pauseByTap(ig, page);
  expect((await state(page)).muted).toBe(true);
  await tapSel(page, '[data-fr-tapui="sound"]');
  let s = await state(page);
  expect(s.mutes).toBe(1); // Instagram's handler, from our synthetic sequence
  expect(s.lastMute.trusted).toBe(false);
  expect(s.muted).toBe(false);
  await ig.runFor(150);
  s = await state(page);
  expect(s).toMatchObject({ mutes: 1, muted: false, paused: true, ui: 1 });
  expect(await page.evaluate(() => document.querySelector('[data-fr-tapui="sound"]').getAttribute('data-fr-muted'))).toBe('0');
  expect(await logs(page)).toMatch(/tap: sound on via Instagram/);
  await tapSel(page, '[data-fr-tapui="sound"]');
  await ig.runFor(WINDOW + 150);
  s = await state(page);
  expect(s).toMatchObject({ mutes: 2, muted: true, paused: true, ui: 1 });
  expect(await logs(page)).toMatch(/tap: sound off via Instagram/);
});

test('sound button: Instagram doesn\'t react -> the video\'s own muted is toggled (fallback, logged)', async ({ ig, page }) => {
  await playingReel(ig, page);
  await pauseByTap(ig, page);
  await page.evaluate(() => { window.ig.noMute = true; });
  await tapSel(page, '[data-fr-tapui="sound"]');
  expect((await state(page)).muted).toBe(true);
  await ig.runFor(150);
  const s = await state(page);
  expect(s).toMatchObject({ mutes: 0, muted: false, paused: true });
  expect(await logs(page)).toMatch(/tap: sound on via the video \(fallback\)/);
});

test('double tap: liked once, a heart pops at the tap point; never paused, mute never toggled', async ({ ig, page }) => {
  await playingReel(ig, page);
  const p = await tapVideo(page, 2);
  let s = await state(page);
  expect(s.likes).toBe(1);
  expect(s.label).toBe('Unlike');
  expect(s.hearts).toBe(1);
  const heart = await page.evaluate(() => {
    const h = document.querySelector('[data-fr-heart]');
    const r = h.getBoundingClientRect(), cs = getComputedStyle(h);
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, pe: cs.pointerEvents, pos: cs.position,
      path: !!h.querySelector('svg path') };
  });
  expect(heart.pe).toBe('none');
  expect(heart.pos).toBe('fixed');
  expect(heart.path).toBe(true);
  expect(Math.abs(heart.cx - p.x)).toBeLessThanOrEqual(30); // centred (the pop animation scales it)
  expect(Math.abs(heart.cy - p.y)).toBeLessThanOrEqual(30);
  await ig.runFor(1000);
  s = await state(page);
  expect(s).toMatchObject({ likes: 1, hearts: 0, paused: false, ui: 0, mutes: 0 });
  noTapEnd(s.seen);
  expect(await logs(page)).toMatch(/double tap: liked/);
});

test('triple tap / the browser\'s dblclick: more hearts, still one like, never unliked, never paused', async ({ ig, page }) => {
  await playingReel(ig, page);
  const p = await centre(page, '#reel');
  await page.mouse.dblclick(p.x, p.y);
  await page.mouse.click(p.x, p.y);
  const s = await state(page);
  expect(s.likes).toBe(1);
  expect(s.label).toBe('Unlike');
  expect(s.hearts).toBe(2);
  noTapEnd(s.seen); // incl. dblclick: Instagram never sees one
  await ig.runFor(1000);
  expect(await state(page)).toMatchObject({ mutes: 0, paused: false, ui: 0 });
});

test('double tap on an already-liked reel: not unliked, heart still shown', async ({ ig, page }) => {
  await playingReel(ig, page, NO_FRICTION, true);
  await tapVideo(page, 2);
  const s = await state(page);
  expect(s.likes).toBe(0);
  expect(s.label).toBe('Unlike');
  expect(s.hearts).toBe(1);
  await ig.runFor(1000);
  expect(await state(page)).toMatchObject({ mutes: 0, paused: false });
  expect(await logs(page)).toMatch(/double tap: already liked/);
});

test('taps on real controls (Like, a link, a labelled button) reach Instagram at once', async ({ ig, page }) => {
  await playingReel(ig, page);
  for (const sel of ['#like', '#author', '#more']) await tapSel(page, sel);
  const s = await state(page); // no clock advance: nothing was held
  expect(s).toMatchObject({ likes: 1, author: 1, more: 1, mutes: 0, hearts: 0, label: 'Unlike', paused: false });
  // Tapping the Like button twice quickly is Instagram's own like / unlike, untouched.
  await tapSel(page, '#like');
  expect((await state(page)).likes).toBe(2);
  await ig.runFor(1000);
  expect(await state(page)).toMatchObject({ mutes: 0, paused: false, ui: 0 });
});

test('Instagram calling play() while user-paused doesn\'t resume; the user\'s resume settles it', async ({ ig, page }) => {
  await playingReel(ig, page);
  await pauseByTap(ig, page);
  const before = await ig.mediaPlays('v1');
  const c = await ig.play('v1');
  await ig.runFor(2000);
  expect(await call(page, c)).toBe('pending');
  expect(await state(page)).toMatchObject({ paused: true, ui: 1 });
  expect(await ig.mediaPlays('v1')).toBe(before);
  expect(await logs(page)).toMatch(/tap: kept paused \(Instagram asked to play\)/);
  await tapSel(page, '[data-fr-tapui="play"]');
  await expect.poll(() => call(page, c)).toBe('resolved');
  expect((await state(page)).paused).toBe(false);
});

test('the next reel in the same <video> (new src) plays normally: the pause is cleared', async ({ ig, page }) => {
  await playingReel(ig, page);
  await pauseByTap(ig, page);
  const waiting = await ig.play('v1'); // Instagram's play() for the old reel, held
  const c = await page.evaluate(() => {
    document.getElementById('v1').src = '/__fixture/media/7.wav';
    return window.fx.play('v1');
  });
  await expect.poll(() => call(page, c)).toBe('resolved');
  await expect.poll(() => call(page, waiting)).toBe('rejected:AbortError');
  expect(await state(page)).toMatchObject({ paused: false, ui: 0 });
  expect(await logs(page)).toMatch(/tap: pause cleared, new source/);
});

test('a paused reel scrolled out of view: the pause is cleared, Instagram may play it again', async ({ ig, page }) => {
  await playingReel(ig, page);
  await pauseByTap(ig, page);
  await page.evaluate(() => { document.getElementById('reel').style.marginTop = '-2000px'; });
  await ig.runFor(1100); // animation frames (and the 1 s tick as a backup)
  expect((await state(page)).ui).toBe(0);
  expect(await logs(page)).toMatch(/tap: pause cleared, scrolled away/);
  const c = await ig.play('v1');
  await expect.poll(() => call(page, c)).toBe('resolved');
  expect((await state(page)).paused).toBe(false);
});

test('a swipe (down, move 60 px, up) or a tap with a scroll in between is not a tap; Instagram sees all of it', async ({ ig, page }) => {
  await playingReel(ig, page);
  const p = await centre(page, '#reel');
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x, p.y - 60, { steps: 5 });
  await page.mouse.up();
  await ig.runFor(1000);
  let s = await state(page);
  expect(s).toMatchObject({ paused: false, ui: 0, mutes: 0, likes: 0, hearts: 0 });
  // Instagram got the whole swipe: its down and its up (review 2026-12-09: swallowing them
  // broke swiping between reels), and no cancel of ours.
  expect(s.seen).toMatchObject({ pointerdown: 1, pointerup: 1 });
  expect(s.seen.pointercancel).toBeUndefined();

  await page.mouse.move(AWAY.x, AWAY.y);
  await page.mouse.down();
  await page.evaluate(() => document.dispatchEvent(new Event('scroll'))); // the reels scroller moved
  await page.mouse.up();
  await ig.runFor(1000);
  s = await state(page);
  expect(s).toMatchObject({ paused: false, ui: 0, likes: 0, hearts: 0 });
  expect(s.seen).toMatchObject({ pointerdown: 2, pointerup: 2 });
  expect(s.seen.pointercancel).toBeUndefined();
});

test('a pause during a loading hold cancels the hold cleanly; resuming plays without a new full hold', async ({ ig, page }) => {
  test.setTimeout(90_000); // runs past the longest hold (15 s of fake time)
  await ig.open('/reels/'); // friction on
  await page.evaluate(buildReel);
  const c = await ig.play('v1');
  expect(await ig.overlays()).toHaveLength(1); // the loading hold
  await pauseByTap(ig, page);
  await expect.poll(() => call(page, c)).toBe('rejected:AbortError');
  expect(await ig.overlays()).toEqual([]); // the hold's overlay is gone: only ours
  expect((await state(page)).ui).toBe(1);
  expect(await logs(page)).toMatch(/hold #1 cancelled: pause\(\)/);
  const { videoStart } = await ig.T();
  await ig.runFor(videoStart.cap + 500);
  expect(await ig.released('v1')).toBe(false);
  expect(await ig.mediaPlays('v1')).toBe(0);
  expect((await ig.video('v1')).playbackRate).toBe(1); // the preload's rate 0 was given back
  await tapSel(page, '[data-fr-tapui="play"]');
  await ig.runFor(10); // the old deadline has passed: "finished loading"
  expect(await ig.released('v1')).toBe(true);
  expect(await state(page)).toMatchObject({ paused: false, ui: 0 });
  // Playing again; no stall started while it was user-paused.
  expect((await ig.video('v1')).playbackRate).toBe(1);
});

test('no Like button found: the heart still pops and the Log describes the tap target', async ({ ig, page }) => {
  await playingReel(ig, page);
  await page.evaluate(() => document.getElementById('like').remove());
  await tapVideo(page, 2);
  expect((await state(page)).hearts).toBe(1);
  expect(await logs(page)).toMatch(/double tap: no like button found; tap target div#taplayer\[role=button\] < div#clipsoverlay1 < div#reel/);
  await ig.runFor(1000);
  expect(await state(page)).toMatchObject({ mutes: 0, paused: false });
});

test('never likes a comment: with comments in reach and no reel Like found, nothing is liked (review 2026-12-02)', async ({ ig, page }) => {
  await playingReel(ig, page);
  await page.evaluate(() => {
    document.getElementById('like').remove(); // the reel's own Like isn't recognised
    const list = document.createElement('div'); // inline comments next to the reel, not a dialog
    list.id = 'comments';
    window.ig.commentLikes = 0;
    for (let i = 0; i < 3; i++) {
      const b = list.appendChild(document.createElement('div'));
      b.setAttribute('role', 'button');
      b.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg')).setAttribute('aria-label', 'Like');
      b.addEventListener('click', () => { window.ig.commentLikes++; });
    }
    document.getElementById('reel').after(list);
  });
  await tapVideo(page, 2);
  expect(await page.evaluate(() => window.ig.commentLikes)).toBe(0);
  expect(await logs(page)).toMatch(/double tap: no like button found/);
});

test('a pending single tap is dropped if its reel is gone (swiped away) before the window ends', async ({ ig, page }) => {
  await playingReel(ig, page);
  await tapVideo(page, 1, AWAY);
  await page.evaluate(() => document.getElementById('reel').remove());
  await ig.runFor(1000);
  expect(await page.evaluate(() => document.querySelectorAll('[data-fr-tapui]').length)).toBe(0);
  expect(await logs(page)).toMatch(/tap: single tap dropped/);
});

test('OFF experiment day: taps still work like the app (UI, not friction)', async ({ ig, page }) => {
  await ig.open('/reels/', { config: { experiment: true }, experimentDay: 'off' });
  expect((await ig.status()).condition).toBe('off');
  await page.evaluate(buildReel);
  const c = await ig.play('v1');
  await expect.poll(() => call(page, c)).toBe('resolved');
  await tapVideo(page, 2);
  expect(await state(page)).toMatchObject({ likes: 1, mutes: 0, hearts: 1 });
  await ig.runFor(1000);
  await pauseByTap(ig, page);
});

test('switched off in the tuning panel: Instagram gets every event as before (tap = its mute toggle)', async ({ ig, page }) => {
  await playingReel(ig, page, { config: { tuning: true, intensity: 0 }, tune: { effects: { doubleTap: false } } });
  await tapVideo(page, 1, AWAY);
  let s = await state(page);
  expect(s.mutes).toBe(1);
  expect(s.seen).toMatchObject({ pointerdown: 1, pointerup: 1, mousedown: 1, mouseup: 1, click: 1 });
  await ig.runFor(1000);
  await tapVideo(page, 2);
  s = await state(page);
  expect(s).toMatchObject({ mutes: 3, likes: 0, hearts: 0, paused: false, ui: 0 });
});

test('feed: nothing is held or intercepted', async ({ ig, page }) => {
  await ig.open('/');
  await page.evaluate(buildReel);
  await tapVideo(page);
  expect((await state(page)).mutes).toBe(1);
  await ig.runFor(1000);
  await tapVideo(page, 2);
  expect(await state(page)).toMatchObject({ mutes: 3, likes: 0, hearts: 0, ui: 0 });
});

test('the tuning panel names the switch after what it does now', async ({ ig, page }) => {
  await ig.open('/reels/', { config: { tuning: true } });
  await ig.runFor(1000);
  await page.click('[data-fr-tune="button"]');
  await expect(page.locator('[data-fr-tune="panel"]')).toContainText('UI: Reels taps like the app (tap = pause, double tap = like)');
});

// Review 2026-12-09 fixes.
test('an unlabelled tappable span (cursor: pointer, e.g. caption "more") reaches Instagram; no pause', async ({ ig, page }) => {
  await playingReel(ig, page);
  await page.evaluate(() => {
    const sp = document.getElementById('clipsoverlay1').appendChild(document.createElement('span'));
    sp.id = 'caption';
    sp.textContent = 'more';
    sp.style.cssText = 'position:absolute;left:8px;bottom:40px;cursor:pointer';
    window.ig.caption = 0;
    document.addEventListener('click', (e) => { if (e.target instanceof Element && e.target.closest('#caption')) window.ig.caption++; });
  });
  await tapSel(page, '#caption');
  await ig.runFor(WINDOW + 20);
  expect(await state(page)).toMatchObject({ caption: 1, paused: false, ui: 0, mutes: 0 });
});

test('a sheet open elsewhere: taps on the video pass through to Instagram (it closes the sheet)', async ({ ig, page }) => {
  await playingReel(ig, page);
  await page.evaluate(() => {
    const d = document.body.appendChild(document.createElement('div'));
    d.setAttribute('role', 'dialog');
    d.style.cssText = 'position:fixed;left:0;right:0;bottom:0;height:120px;background:#222';
  });
  await tapVideo(page, 1, AWAY);
  await ig.runFor(WINDOW + 20);
  const s = await state(page);
  expect(s).toMatchObject({ paused: false, ui: 0, mutes: 1 });
  expect(s.seen).toMatchObject({ pointerdown: 1, pointerup: 1, click: 1 });
  expect(await logs(page)).toMatch(/tap: passed through, a sheet is open/);
});

test('double tap on the play symbol: resumes and likes, never pauses again', async ({ ig, page }) => {
  await playingReel(ig, page);
  await pauseByTap(ig, page);
  const p = await centre(page, '[data-fr-tapui="play"]');
  await page.mouse.click(p.x, p.y);
  await page.mouse.click(p.x, p.y);
  await ig.runFor(WINDOW + 100);
  expect(await state(page)).toMatchObject({ paused: false, ui: 0, likes: 1, label: 'Unlike', mutes: 0 });
});

test('switched off while paused: the reel plays again and the overlay goes', async ({ ig, page }) => {
  await playingReel(ig, page, { config: { tuning: true, intensity: 0 } });
  await pauseByTap(ig, page);
  await page.click('[data-fr-tune="button"]');
  await page.uncheck('[data-fr-key="effects.doubleTap"]');
  await page.click('[data-fr-tune="save"]');
  await ig.runFor(1100);
  expect(await state(page)).toMatchObject({ paused: false, ui: 0 });
  expect(await logs(page)).toMatch(/tap: switched off while paused/);
});

// Owner report 2026-12-09: with every down passed through (swiping needs them), Instagram toggled
// mute on the touch-down of every tap. Its muted write is now held back until the gesture is
// decided: dropped for a tap (and its tap replayed so its own mute state flips back), applied for
// a swipe. These run against the pointerdown variant of the fixture's tap layer.
test.describe('Instagram toggling mute on the touch-down', () => {
  const DOWN = { muteOn: 'pointerdown' };
  /** The video's real muted, below the engine's muted wrapper, and the writes that reached it. */
  const rawMuted = (page) => page.evaluate(() => window.__media.raw('v1').muted);
  const mediaMutes = (page) => page.evaluate(() => window.__media.mutes('v1'));
  async function downReel(ig, page) {
    await ig.open('/reels/', NO_FRICTION);
    await page.evaluate(buildReel, DOWN);
    const c = await ig.play('v1');
    await expect.poll(() => call(page, c)).toBe('resolved');
    expect(await rawMuted(page)).toBe(true);
  }

  // Review 2026-12-09: during a loading hold the video is muted by the hold, but Instagram reads its
  // own value (sound on). A tap then must still be replayed, so Instagram's state stays in line.
  test('tap during a loading hold with sound on: sound stays on, Instagram\'s mute state matches the video', async ({ ig, page }) => {
    await ig.open('/reels/');
    await page.evaluate(buildReel, DOWN);
    await page.evaluate(() => { const v = document.getElementById('v1'); v.muted = false; window.ig.igMuted = false; });
    await ig.play('v1');
    expect(await ig.overlays()).toHaveLength(1); // held
    await tapVideo(page, 1, AWAY);
    await ig.runFor(WINDOW + 200);
    const s = await state(page);
    expect(s.paused).toBe(true); // the tap paused it (and ended the hold)
    expect(await rawMuted(page)).toBe(false); // sound on, as before the hold
    expect(s.igMuted).toBe(false); // Instagram agrees
    expect(await logs(page)).toMatch(/replaying Instagram's tap/);
  });

  test('single tap: pauses, the sound never changes, Instagram\'s own mute state ends equal to the video\'s', async ({ ig, page }) => {
    await downReel(ig, page);
    await tapVideo(page, 1, AWAY);
    // Instagram's write on the down is held back: the video is still muted, and Instagram reads
    // back its own value until the gesture is settled.
    expect(await rawMuted(page)).toBe(true);
    await ig.runFor(WINDOW + 20);
    const s = await state(page);
    expect(s).toMatchObject({ paused: true, ui: 1, muted: true, igMuted: true, likes: 0 });
    expect(await rawMuted(page)).toBe(true);
    // The only write that reached the video is the replay's (muted=true, a no-op): never unmuted.
    expect(await mediaMutes(page)).toEqual([true]);
    // The real down toggled it, the replayed tap toggled it back.
    expect(s.muteLog).toEqual([{ to: false, trusted: true }, { to: true, trusted: false }]);
    noTapEnd(s.trusted); // the user's tap end never reached Instagram (the replay's events are ours)
    expect(s.trusted.pointerdown).toBe(1);
    const text = await logs(page);
    expect(text).toMatch(/tap: Instagram set muted=false during pointerdown, held back \(tap\)/);
    expect(text).toMatch(/tap: held-back muted=false \(pointerdown\) dropped \(tap\), replaying Instagram's tap so its mute matches the video \(muted=true\)/);
    expect(text).toMatch(/tap: replay: Instagram set muted=true, video muted=true/);
    // A second single tap resumes, still no sound change.
    await tapVideo(page, 1, AWAY);
    await ig.runFor(WINDOW + 20);
    expect(await state(page)).toMatchObject({ paused: false, ui: 0, muted: true, igMuted: true });
    expect(await mediaMutes(page)).toEqual([true, true]);
  });

  test('double tap: likes, never pauses, the sound never changes', async ({ ig, page }) => {
    await downReel(ig, page);
    await tapVideo(page, 2);
    await ig.runFor(1000);
    const s = await state(page);
    expect(s).toMatchObject({ likes: 1, label: 'Unlike', paused: false, ui: 0, muted: true, igMuted: true });
    expect(await rawMuted(page)).toBe(true);
    expect(await mediaMutes(page)).toEqual([true, true]); // only the replays' no-op writes: never unmuted
    expect(s.muteLog.map((m) => m.to)).toEqual([false, true, false, true]); // each tap's toggle, then its replay
  });

  test('a swipe passes through whole: Instagram\'s mute write is applied as normal', async ({ ig, page }) => {
    await downReel(ig, page);
    const p = await centre(page, '#reel');
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    expect(await rawMuted(page)).toBe(true); // held while it could still be a tap...
    expect((await state(page)).muted).toBe(false); // ...while Instagram reads back what it set
    await page.mouse.move(p.x, p.y - 60, { steps: 5 });
    expect(await rawMuted(page)).toBe(false); // moved: a swipe, Instagram's write applied at once
    await page.mouse.up();
    await ig.runFor(1000);
    const s = await state(page);
    expect(s).toMatchObject({ paused: false, ui: 0, likes: 0, muted: false, igMuted: false, mutes: 1 });
    expect(s.seen).toMatchObject({ pointerdown: 1, pointerup: 1 });
    expect(s.seen.pointercancel).toBeUndefined();
    expect(await mediaMutes(page)).toEqual([false]);
    expect(await logs(page)).toMatch(/tap: held-back muted=false \(pointerdown\) applied \(moved\)/);
  });

  test('Instagram ignores the replayed tap: the video is left alone and the Log says so', async ({ ig, page }) => {
    await downReel(ig, page);
    await page.evaluate(() => { window.ig.trustedOnly = true; });
    await tapVideo(page, 1, AWAY);
    await ig.runFor(WINDOW + 20);
    const s = await state(page);
    expect(s).toMatchObject({ paused: true, muted: true, igMuted: false }); // Instagram's state is now off by one
    expect(await rawMuted(page)).toBe(true);
    expect(await mediaMutes(page)).toEqual([]);
    expect(await logs(page)).toMatch(/tap: replay: no muted write from Instagram within 150 ms; video left as is \(muted=true\), Instagram may think muted=false/);
  });

  test('the sound button still toggles sound through Instagram (never held back)', async ({ ig, page }) => {
    await downReel(ig, page);
    await pauseByTap(ig, page);
    await tapSel(page, '[data-fr-tapui="sound"]');
    let s = await state(page);
    expect(s).toMatchObject({ muted: false, igMuted: false, paused: true, ui: 1 });
    expect(await rawMuted(page)).toBe(false);
    await ig.runFor(150);
    expect(await logs(page)).toMatch(/tap: sound on via Instagram/);
    await tapSel(page, '[data-fr-tapui="sound"]');
    await ig.runFor(WINDOW + 150);
    s = await state(page);
    expect(s).toMatchObject({ muted: true, igMuted: true, paused: true, ui: 1 });
    expect(await mediaMutes(page)).toEqual([true, false, true]); // the pausing tap's replay (no-op), then the two sound taps
    expect(await logs(page)).toMatch(/tap: sound off via Instagram/);
  });
});

// Report #16: a reel paused by a tap, then its comments sheet opened over it: our play / sound
// icons stayed on top of the sheet. They hide while something outside the reels covers the video.
test('the paused overlay hides while a sheet outside the reels covers the video, and comes back after', async ({ ig, page }) => {
  await playingReel(ig, page);
  await page.evaluate(() => document.getElementById('v1').parentElement.setAttribute('data-fr-reelbox', ''));
  await pauseByTap(ig, page);
  const shown = () => page.evaluate(() => getComputedStyle(document.querySelector('[data-fr-tapui="box"]')).display);
  expect(await shown()).toBe('flex');
  await page.evaluate(() => {
    const s = document.body.appendChild(document.createElement('div'));
    s.id = 'sheet';
    s.style.cssText = 'position:fixed;inset:0;z-index:100;background:#fff';
  });
  await ig.runFor(100);
  expect(await shown()).toBe('none');
  await page.evaluate(() => document.getElementById('sheet').remove());
  await ig.runFor(100);
  expect(await shown()).toBe('flex');
  expect((await state(page)).paused).toBe(true); // still the user's pause
});
