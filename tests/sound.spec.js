// Videos start with sound (owner 2026-12-14), in the app only: through Instagram's own sound toggle
// when there is one (so its icon and global state agree), else on the video itself. A mute the
// user chooses is kept.
import { test, expect } from './helpers.js';

// A feed post: a big video and, on it, Instagram's sound toggle (a button holding the
// "Audio is muted" / "Audio is playing" icon) that flips the video's sound on click.
function addPost([id, withToggle]) {
  const box = document.body.appendChild(document.createElement('article'));
  box.style.cssText = 'position:relative;width:' + innerWidth + 'px;height:300px';
  const v = box.appendChild(document.createElement('video'));
  v.id = id;
  v.style.cssText = 'width:100%;height:100%;display:block';
  v.muted = true; // Instagram's web player starts muted
  if (withToggle) {
    const b = box.appendChild(document.createElement('button'));
    b.id = id + '-snd';
    b.style.cssText = 'position:absolute;right:8px;bottom:8px;width:28px;height:28px';
    const s = b.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
    s.setAttribute('aria-label', 'Audio is muted');
    b.addEventListener('click', () => {
      v.muted = !v.muted;
      s.setAttribute('aria-label', v.muted ? 'Audio is muted' : 'Audio is playing');
    });
  }
  window.scrollTo(0, box.offsetTop);
}
const playing = (page, id) => page.evaluate((id) => document.getElementById(id).dispatchEvent(new Event('playing')), id);
const muted = (page, id) => page.evaluate((id) => document.getElementById(id).muted, id);
const label = (page, id) => page.evaluate((id) => document.querySelector('#' + id + '-snd svg').getAttribute('aria-label'), id);
const logs = async (page) => (await page.evaluate(() => window.__friction.logs())).join('\n');

test('a feed video starts with sound through Instagram\'s own toggle; a mute the user picks is kept for the next video', async ({ ig, page }) => {
  await ig.open('/', { webkit: true });
  await page.evaluate(addPost, ['a', true]);
  await playing(page, 'a');
  await ig.runFor(200);
  expect(await muted(page, 'a')).toBe(false);
  expect(await label(page, 'a')).toBe('Audio is playing'); // Instagram's icon agrees
  expect(await logs(page)).toMatch(/sound on: through Instagram's own toggle/);
  // The user mutes it with Instagram's button.
  await ig.runFor(1000);
  const b = await page.evaluate(() => { const r = document.getElementById('a-snd').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.mouse.click(b.x, b.y);
  expect(await muted(page, 'a')).toBe(true);
  expect(await logs(page)).toMatch(/sound: turned off by the user/);
  // The next video stays muted.
  await page.evaluate(addPost, ['b', true]);
  await playing(page, 'b');
  await ig.runFor(200);
  expect(await muted(page, 'b')).toBe(true);
});

test('no toggle found: the video itself is unmuted', async ({ ig, page }) => {
  await ig.open('/', { webkit: true });
  await page.evaluate(addPost, ['a', false]);
  await playing(page, 'a');
  await ig.runFor(200);
  expect(await muted(page, 'a')).toBe(false);
  expect(await logs(page)).toMatch(/sound on: no toggle found, unmuted the video itself/);
});

test('outside the app nothing changes (a browser has no unmuted autoplay)', async ({ ig, page }) => {
  await ig.open('/');
  await page.evaluate(addPost, ['c', true]);
  await playing(page, 'c');
  await ig.runFor(200);
  expect(await muted(page, 'c')).toBe(true);
});
