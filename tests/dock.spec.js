// UI dock (owner design 2026-12-01): on Reels the scroller runs full height and the tab bar
// becomes a black-to-clear blurred dock with white icons; everywhere the tab bar sits lower.
// The bars are built here like Instagram's on the owner's phone (layout probe, 402x874).
import { test, expect } from './helpers.js';

const buildBars = () => {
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
  document.body.appendChild(bar);
  const box = document.getElementById('v1').closest('main') || document.body.firstElementChild;
  box.id = box.id || 'reelbox';
  box.style.cssText += ';position:fixed;left:0;right:0;top:0;bottom:79px;overflow:hidden';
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
  expect(await css(page, '#tabbar', 'backgroundColor')).toBe('rgb(255, 255, 255)');
  expect(await css(page, '#tabbar svg', 'color')).not.toBe('rgb(255, 255, 255)');
});

test('dock switched off in the tuning panel: Instagram\'s bars untouched', async ({ ig, page }) => {
  await ig.open('/reels/', { config: { tuning: true }, tune: { effects: { dock: false } } });
  await page.evaluate(buildBars);
  await ig.runFor(1500);
  expect(await css(page, '#tabbar', 'paddingBottom')).toBe('34px');
  expect(await css(page, '#tabbar', 'backgroundColor')).toBe('rgb(255, 255, 255)');
});
