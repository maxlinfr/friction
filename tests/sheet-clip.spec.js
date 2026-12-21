// Regression (CI 2026-12-21, chrome.spec "keyboard up in the comments sheet"): when the web view
// shrinks above the keyboard, WebKit scrolls the sheet's overflow:hidden wrapper to reveal the
// focused text box. Everything inside is then drawn that far off from where the engine put it
// (bar 83 px too high on the Linux runner). A managed sheet's clipping boxes must not scroll.
import { test, expect } from './helpers.js';

const transitionsDone = () => Promise.all(document.getAnimations()
  .filter((a) => typeof CSSTransition === 'function' && a instanceof CSSTransition)
  .map((a) => a.finished.catch((e) => e)));
const barBottom = (page) => page.evaluate(async (done) => {
  await new Function('return ' + done)()();
  return Math.round(document.getElementById('cbar').getBoundingClientRect().bottom);
}, transitionsDone.toString());

function buildSheet() {
  const vh = innerHeight;
  const dim = document.body.appendChild(document.createElement('div'));
  dim.id = 'dim';
  dim.style.cssText = 'position:fixed;inset:0;z-index:100;overflow:hidden;background:rgba(0,0,0,.65)';
  const sheet = dim.appendChild(document.createElement('div'));
  sheet.id = 'sheet';
  sheet.style.cssText = 'height:' + vh + 'px;overflow:hidden;background:#fff;transform:translateY(95px)';
  const wrap = sheet.appendChild(document.createElement('div'));
  wrap.style.cssText = 'display:flex;flex-direction:column;height:' + (vh - 96 - 95) + 'px';
  wrap.appendChild(document.createElement('div')).style.cssText = 'height:71px;flex:none';
  const area = wrap.appendChild(document.createElement('div'));
  area.style.cssText = 'position:relative;overflow:auto;flex:1';
  const col = area.appendChild(document.createElement('div'));
  col.id = 'col';
  col.style.cssText = 'display:flex;flex-direction:column;overflow:hidden;height:' + (vh - 96 - 95 - 71) + 'px';
  const list = col.appendChild(document.createElement('div'));
  list.id = 'list';
  list.style.cssText = 'flex:1;overflow:auto;background:#eee';
  list.appendChild(document.createElement('div')).style.cssText = 'height:3000px';
  const sec = col.appendChild(document.createElement('section'));
  sec.id = 'cbar';
  sec.style.cssText = 'height:50px;flex:none';
  const t = sec.appendChild(document.createElement('textarea'));
  t.id = 'cbox';
  t.setAttribute('aria-label', 'Add a comment…');
  t.style.cssText = 'width:300px;height:18px';
}

async function keyboardUp(ig, page) {
  await ig.open('/reels/', { webkit: true });
  await page.evaluate((build) => {
    document.documentElement.style.setProperty('--fr-sab', '34px');
    new Function('return ' + build)()();
  }, buildSheet.toString());
  await ig.runFor(1300);
  const vh = await page.evaluate(() => innerHeight);
  await page.evaluate(() => document.getElementById('cbox').focus());
  await page.setViewportSize({ width: page.viewportSize().width, height: vh - 300 });
  await page.evaluate(() => window.__friction.setKeyboard(true, 300));
  await ig.runFor(300);
  return vh;
}

test('a browser scroll of the sheet\'s clipping wrapper (revealing the focused box) does not move the bar', async ({ ig, page }) => {
  const vh = await keyboardUp(ig, page);
  // What the Linux WebKit runner does by itself on focus + resize; forced here so every machine sees it.
  await page.evaluate(() => { document.getElementById('dim').scrollTop = 83; document.getElementById('sheet').scrollTop = 40; });
  await ig.runFor(1500);
  expect(await page.evaluate(() => [document.getElementById('dim').scrollTop, document.getElementById('sheet').scrollTop])).toEqual([0, 0]);
  expect(await barBottom(page)).toBe(vh - 300); // on the keyboard
});

test('the sheet\'s own list still scrolls while its wrappers are held', async ({ ig, page }) => {
  await keyboardUp(ig, page);
  await page.evaluate(() => { document.getElementById('list').scrollTop = 120; });
  expect(await page.evaluate(() => document.getElementById('list').scrollTop)).toBe(120);
});

test('the wrappers are held while the sheet is managed and released when it goes', async ({ ig, page }) => {
  await keyboardUp(ig, page);
  const clipped = () => page.evaluate(() => [...document.querySelectorAll('[data-fr-clip]')].map((n) => n.id));
  expect(await clipped()).toEqual(['dim', 'sheet']);
  await page.evaluate(() => document.getElementById('cbar').remove()); // the bar goes, the wrappers stay
  await ig.runFor(1100);
  expect(await clipped()).toEqual([]);
  expect(await page.evaluate(() => getComputedStyle(document.getElementById('dim')).overflowY)).toBe('hidden');
});
