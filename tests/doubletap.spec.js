// Double-tap to like on Reels (lead decision 2026-12-02): a tap on the video is held for the
// double-tap window; alone, it is replayed so Instagram toggles mute as usual; with a second tap,
// both are swallowed, a heart pops and the reel's Like button is pressed (never Unlike).
// Styling, not friction: every day and intensity; switch "doubleTap" in the tuning panel.
import { test, expect } from './helpers.js';

const WINDOW = 260; // TAP.window in friction.js

// A reel built like Instagram's on the owner's phone: the video, and over it the reel UI
// ([id^="clipsoverlay"]) holding an unlabelled role=button tap layer (mute toggle, with the
// mute icon inside it), the Like button, the author link and a labelled "More" button.
// Instagram's handlers sit on the document in the bubble phase, like React's root listener.
const buildReel = (liked = false) => {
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
  window.ig = { mutes: 0, likes: 0, more: 0, author: 0, lastMute: null };
  document.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    if (t.closest('#like')) {
      window.ig.likes++;
      const s = document.querySelector('#like svg');
      s.setAttribute('aria-label', s.getAttribute('aria-label') === 'Like' ? 'Unlike' : 'Like');
    } else if (t.closest('#more')) window.ig.more++;
    else if (t.closest('#author')) { e.preventDefault(); window.ig.author++; }
    else if (t.closest('#taplayer')) {
      window.ig.mutes++;
      window.ig.lastMute = { x: e.clientX, y: e.clientY, trusted: e.isTrusted };
      v.muted = !v.muted;
    }
  });
};
const state = (page) => page.evaluate(() => Object.assign({}, window.ig, {
  label: document.querySelector('#like svg') && document.querySelector('#like svg').getAttribute('aria-label'),
  hearts: document.querySelectorAll('[data-fr-heart]').length,
}));
const centre = (page, sel) => page.evaluate((sel) => {
  const r = document.querySelector(sel).getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
}, sel);
const logs = async (page) => (await page.evaluate(() => window.__friction.logs())).join('\n');
async function tapVideo(page, n = 1) {
  const p = await centre(page, '#reel');
  for (let i = 0; i < n; i++) await page.mouse.click(p.x, p.y);
  return p;
}

test('single tap on a reel: held for the double-tap window, then Instagram\'s mute toggle runs once', async ({ ig, page }) => {
  await ig.open('/reels/');
  await page.evaluate(buildReel);
  const p = await tapVideo(page);
  expect((await state(page)).mutes).toBe(0);
  await ig.runFor(WINDOW - 20);
  expect((await state(page)).mutes).toBe(0);
  await ig.runFor(40);
  const s = await state(page);
  expect(s.mutes).toBe(1);
  expect(s.lastMute).toEqual({ x: p.x, y: p.y, trusted: false }); // the replay, at the tap point
  expect(s.likes).toBe(0);
  expect(s.hearts).toBe(0);
  expect(await page.evaluate(() => document.getElementById('v1').muted)).toBe(false);
  await ig.runFor(2000);
  expect((await state(page)).mutes).toBe(1);
  const l = await logs(page);
  expect(l).toMatch(/double tap: armed on click/);
  expect(l).toMatch(/double tap: single tap replayed/);
});

test('double tap: no mute toggle, Like pressed once, a heart pops at the tap point and goes away', async ({ ig, page }) => {
  await ig.open('/reels/');
  await page.evaluate(buildReel);
  const p = await tapVideo(page, 2);
  let s = await state(page);
  expect(s.mutes).toBe(0);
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
  expect(s.mutes).toBe(0);
  expect(s.likes).toBe(1);
  expect(s.hearts).toBe(0);
  expect(await logs(page)).toMatch(/double tap: liked/);
});

test('triple tap / the browser\'s dblclick: more hearts, still one like, never unliked', async ({ ig, page }) => {
  await ig.open('/reels/');
  await page.evaluate(buildReel);
  await page.evaluate(() => {
    window.ig.dbl = 0;
    document.addEventListener('dblclick', () => { window.ig.dbl++; });
  });
  const p = await centre(page, '#reel');
  await page.mouse.dblclick(p.x, p.y);
  await page.mouse.click(p.x, p.y);
  const s = await state(page);
  expect(s.mutes).toBe(0);
  expect(s.likes).toBe(1);
  expect(s.label).toBe('Unlike');
  expect(s.hearts).toBe(2);
  expect(s.dbl).toBe(0); // swallowed: Instagram never sees a dblclick after our double tap
  await ig.runFor(1000);
  expect((await state(page)).mutes).toBe(0);
});

test('double tap on an already-liked reel: not unliked, heart still shown', async ({ ig, page }) => {
  await ig.open('/reels/');
  await page.evaluate(buildReel, true);
  await tapVideo(page, 2);
  const s = await state(page);
  expect(s.likes).toBe(0);
  expect(s.label).toBe('Unlike');
  expect(s.hearts).toBe(1);
  expect(s.mutes).toBe(0);
  await ig.runFor(1000);
  expect((await state(page)).mutes).toBe(0);
  expect(await logs(page)).toMatch(/double tap: already liked/);
});

test('taps on real controls (Like, a link, a labelled button) reach Instagram at once', async ({ ig, page }) => {
  await ig.open('/reels/');
  await page.evaluate(buildReel);
  for (const sel of ['#like', '#author', '#more']) {
    const p = await centre(page, sel);
    await page.mouse.click(p.x, p.y);
  }
  const s = await state(page); // no clock advance: nothing was held
  expect(s).toMatchObject({ likes: 1, author: 1, more: 1, mutes: 0, hearts: 0, label: 'Unlike' });
  // Tapping the Like button twice quickly is Instagram's own like / unlike, untouched.
  const p = await centre(page, '#like');
  await page.mouse.click(p.x, p.y);
  expect((await state(page)).likes).toBe(2);
  await ig.runFor(1000);
  expect((await state(page)).mutes).toBe(0);
});

test('a tap on the video, then quickly on a control: the held tap is replayed first, then the control acts', async ({ ig, page }) => {
  await ig.open('/reels/');
  await page.evaluate(buildReel);
  await page.evaluate(() => {
    window.order = [];
    document.addEventListener('click', (e) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t && t.closest('#more')) window.order.push('more');
      else if (t && t.closest('#taplayer')) window.order.push('mute');
    });
  });
  await tapVideo(page);
  const m = await centre(page, '#more');
  await page.mouse.click(m.x, m.y);
  expect(await page.evaluate(() => window.order)).toEqual(['mute', 'more']);
  await ig.runFor(1000);
  expect((await state(page)).mutes).toBe(1);
});

test('no Like button found: the heart still pops and the Log describes the tap target', async ({ ig, page }) => {
  await ig.open('/reels/');
  await page.evaluate(buildReel);
  await page.evaluate(() => document.getElementById('like').remove());
  await tapVideo(page, 2);
  expect((await state(page)).hearts).toBe(1);
  expect(await logs(page)).toMatch(/double tap: no like button found; tap target div#taplayer\[role=button\] < div#clipsoverlay1 < div#reel/);
  await ig.runFor(1000);
  expect((await state(page)).mutes).toBe(0);
});

test('never likes a comment: with comments in reach and no reel Like found, nothing is liked (review 2026-12-02)', async ({ ig, page }) => {
  await ig.open('/reels/');
  await page.evaluate(buildReel);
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

test('a held tap is dropped if its reel is gone (swiped away) before the window ends', async ({ ig, page }) => {
  await ig.open('/reels/');
  await page.evaluate(buildReel);
  await tapVideo(page);
  await page.evaluate(() => document.getElementById('reel').remove());
  await ig.runFor(1000);
  expect((await state(page)).mutes).toBe(0);
  expect(await logs(page)).toMatch(/single tap dropped/);
});

test('OFF experiment day: double tap still likes (UI, not friction)', async ({ ig, page }) => {
  await ig.open('/reels/', { config: { experiment: true }, experimentDay: 'off' });
  expect((await ig.status()).condition).toBe('off');
  await page.evaluate(buildReel);
  await tapVideo(page, 2);
  expect(await state(page)).toMatchObject({ likes: 1, mutes: 0, hearts: 1 });
});

test('doubleTap switched off in the tuning panel: taps act at once, double tap = two mute toggles', async ({ ig, page }) => {
  await ig.open('/reels/', { config: { tuning: true }, tune: { effects: { doubleTap: false } } });
  await page.evaluate(buildReel);
  await tapVideo(page);
  expect((await state(page)).mutes).toBe(1);
  await ig.runFor(1000);
  await tapVideo(page, 2);
  expect(await state(page)).toMatchObject({ mutes: 3, likes: 0, hearts: 0 });
});

test('feed: nothing is held or intercepted', async ({ ig, page }) => {
  await ig.open('/');
  await page.evaluate(buildReel);
  await tapVideo(page);
  expect((await state(page)).mutes).toBe(1);
  await ig.runFor(1000);
  await tapVideo(page, 2);
  expect(await state(page)).toMatchObject({ mutes: 3, likes: 0, hearts: 0 });
});
