// UI dock (owner design 2026-12-01): on Reels the scroller runs full height and the tab bar
// becomes a black-to-clear blurred dock with white icons; everywhere the tab bar sits lower.
// The bars are built here like Instagram's on the owner's phone (layout probe, 402x874).
import { test, expect } from './helpers.js';

// sab: the simulated home-indicator inset (WebKit here has no safe areas; the engine reads it
// through --fr-sab, which defaults to env(safe-area-inset-bottom) on a phone). Default 34 px:
// the owner's phone.
const buildBars = (sab = 34) => {
  document.documentElement.style.setProperty('--fr-sab', sab + 'px');
  const bar = document.createElement('div');
  bar.id = 'tabbar';
  bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;padding-bottom:34px;background:#fff;z-index:2';
  const row = document.createElement('div');
  row.id = 'tabrow';
  row.style.cssText = 'height:50px;background:#fff;display:flex';
  const a = document.createElement('a');
  a.href = '/explore/';
  a.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
  row.appendChild(a);
  const badge = document.createElement('div');
  badge.id = 'badge';
  badge.style.cssText = 'width:8px;height:8px;background:red';
  row.appendChild(badge);
  bar.appendChild(row);
  const page = document.createElement('div'); // Instagram's white page wrapper around the bar
  page.id = 'pagewrap';
  page.style.cssText = 'background:#fff;width:100%';
  page.appendChild(bar);
  document.body.appendChild(page);
  const box = document.getElementById('v1').closest('main') || document.body.firstElementChild;
  box.id = box.id || 'reelbox';
  // Fixed with bottom AND an explicit height (the owner's phone: the height wins over bottom).
  box.style.cssText += ';position:fixed;left:0;right:0;top:0;bottom:79px;height:calc(100% - 79px);overflow:hidden';
  const ov = document.createElement('div');
  ov.id = 'clipsoverlay123';
  ov.style.cssText = 'position:absolute;inset:0;padding:20px 12px 20px 16px';
  box.appendChild(ov);
  return box.id;
};
const css = (page, sel, prop) => page.evaluate(([s, p]) => getComputedStyle(document.querySelector(s))[p], [sel, prop]);

test('Reels: full-height scroller, transparent dock, lifted reel UI, lower tab bar', async ({ ig, page }) => {
  await ig.open('/reels/');
  const boxId = await page.evaluate(buildBars);
  await ig.runFor(1500);
  expect(await page.evaluate(() => document.documentElement.getAttribute('data-fr-s'))).toBe('reels');
  expect(await css(page, '#' + boxId, 'bottom')).toBe('0px');
  const vh = await page.evaluate(() => innerHeight);
  expect(await page.evaluate((id) => document.getElementById(id).getBoundingClientRect().height, boxId)).toBe(vh);
  expect(await css(page, '#pagewrap', 'backgroundColor')).toBe('rgba(0, 0, 0, 0)');
  expect(await css(page, 'body', 'backgroundColor')).toBe('rgb(0, 0, 0)');
  expect(await css(page, '#tabbar', 'paddingBottom')).toBe('20px');
  expect(await css(page, '#tabbar', 'backgroundColor')).toBe('rgba(0, 0, 0, 0)');
  expect(await css(page, '#tabrow', 'backgroundColor')).toBe('rgba(0, 0, 0, 0)');
  expect(await css(page, '#badge', 'backgroundColor')).toBe('rgb(255, 0, 0)'); // badges untouched
  expect(await css(page, '#clipsoverlay123', 'paddingBottom')).toBe('90px');
  expect(await css(page, '#tabbar svg', 'color')).toBe('rgb(255, 255, 255)');
  const before = await page.evaluate(() => getComputedStyle(document.getElementById('tabbar'), '::before').backgroundImage);
  expect(before).toMatch(/linear-gradient/);
});

test('feed: tab bar lower but still white; leaving Reels restores the bar', async ({ ig, page }) => {
  await ig.open('/reels/');
  await page.evaluate(buildBars);
  await ig.runFor(1500);
  await page.evaluate(() => history.pushState(null, '', '/'));
  await ig.runFor(1500);
  expect(await css(page, '#tabbar', 'paddingBottom')).toBe('20px');
  // The dock fades back out (a CSS transition in real time), so wait for it to finish.
  await expect.poll(() => css(page, '#tabbar', 'backgroundColor')).toBe('rgb(255, 255, 255)');
  await expect.poll(() => css(page, '#tabbar svg', 'color')).not.toBe('rgb(255, 255, 255)');
});

test('a rebuilt tab bar (every tab tap) is styled before the next paint, not on the next tick', async ({ ig, page }) => {
  await ig.open('/reels/');
  await page.evaluate(buildBars);
  await ig.runFor(1500);
  // Replace the bar like Instagram does, then read styles after only a microtask: no clock tick.
  const pad = await page.evaluate(async () => {
    const old = document.getElementById('tabbar');
    const nb = old.cloneNode(true);
    for (const n of [nb, ...nb.querySelectorAll('*')]) { n.removeAttribute('data-fr-tabbar'); n.removeAttribute('data-fr-tabbg'); }
    old.replaceWith(nb);
    await Promise.resolve();
    return [getComputedStyle(nb).paddingBottom, getComputedStyle(nb).backgroundColor, getComputedStyle(nb.firstChild).backgroundColor];
  });
  expect(pad).toEqual(['20px', 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)']);
});

test('an "open the app" popup is dismissed with its own Not now button; other dialogs are left alone', async ({ ig, page }) => {
  await ig.open('/');
  await page.evaluate(() => {
    const mk = (id, text, btn) => {
      const d = document.createElement('div');
      d.id = id;
      d.setAttribute('role', 'dialog');
      d.appendChild(document.createElement('p')).textContent = text;
      const b = d.appendChild(document.createElement('button'));
      b.textContent = btn;
      b.onclick = () => d.remove();
      document.body.appendChild(d);
    };
    mk('nag', 'See this post in the app. Open Instagram', 'Not now');
    mk('other', 'Unfollow this account?', 'Cancel');
  });
  await ig.runFor(1500);
  expect(await page.evaluate(() => !!document.getElementById('nag'))).toBe(false);
  expect(await page.evaluate(() => !!document.getElementById('other'))).toBe(true);
  expect((await page.evaluate(() => window.__friction.logs())).join('\n')).toMatch(/app popup dismissed via "Not now"/);
});

// Real iPhone sizes: SE (no home indicator), 14, 16 Pro (owner), Pro Max.
for (const [w, h, sab, name] of [[375, 667, 0, 'iPhone SE'], [390, 844, 34, 'iPhone 14'],
  [402, 874, 34, 'iPhone 16 Pro'], [430, 932, 34, 'iPhone Pro Max']]) {
  test(`device ${name} (${w}x${h}, home inset ${sab}): bar padding, lifted UI, full-height Reels`, async ({ ig, page }) => {
    await page.setViewportSize({ width: w, height: h });
    await ig.open('/reels/');
    const boxId = await page.evaluate(buildBars, sab);
    await ig.runFor(1500);
    const pad = Math.max(0, sab - 14);
    expect(await css(page, '#tabbar', 'paddingBottom')).toBe(pad + 'px'); // never more than the phone's own inset
    expect(await css(page, '#clipsoverlay123', 'paddingBottom')).toBe((20 + 50 + pad) + 'px');
    const g = await page.evaluate((id) => ({
      box: document.getElementById(id).getBoundingClientRect().height,
      row: document.getElementById('tabrow').getBoundingClientRect(),
      vh: innerHeight, vw: innerWidth,
    }), boxId);
    expect(g.box).toBe(g.vh);
    expect(g.row.bottom).toBeLessThanOrEqual(g.vh - pad); // icons stay above the home indicator
    expect(g.row.width).toBe(g.vw);
  });
}

test('dock switched off in the tuning panel: Instagram\'s bars untouched', async ({ ig, page }) => {
  await ig.open('/reels/', { config: { tuning: true }, tune: { effects: { dock: false } } });
  await page.evaluate(buildBars);
  await ig.runFor(1500);
  expect(await css(page, '#tabbar', 'paddingBottom')).toBe('34px');
  expect(await css(page, '#tabbar', 'backgroundColor')).toBe('rgb(255, 255, 255)');
});
