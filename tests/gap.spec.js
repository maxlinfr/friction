// Status-bar gap (owner design, DESIGN.md "Full screen on Reels only"): the app's web view runs
// full-bleed, so on every page except Reels the engine leaves a gap of the top inset: in-flow
// content and top-anchored fixed elements move down, and a strip in the page's colour fills it.
// The pages are built like Instagram's on the owner's phone (layout probe, 402x812, dark mode).
import { test, expect } from './helpers.js';

// WebKit here has no safe areas; the engine reads the top inset through --fr-sat, which defaults
// to env(safe-area-inset-top) on a phone. 62 px: the owner's phone with the Dynamic Island.
const SAT = 62;
const setSat = (page, px) => page.evaluate((px) => document.documentElement.style.setProperty('--fr-sat', px + 'px'), px);

// Every page: the fixture's own <main> (videos) is taken out of the flow, plus a bottom tab bar
// (fixed, with the Explore link the dock looks for) and a zero-size fixed portal at the top.
function common() {
  const m = document.querySelector('main');
  if (m) m.style.display = 'none';
  const bar = document.createElement('div');
  bar.id = 'tabbar';
  bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;height:50px;padding-bottom:34px;background:#fff;z-index:2';
  const a = bar.appendChild(document.createElement('a'));
  a.href = '/explore/';
  a.textContent = 'Explore';
  document.body.appendChild(bar);
  const portal = document.createElement('div');
  portal.id = 'portal';
  portal.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:12';
  document.body.appendChild(portal);
}
// Runs in the page (installed by common()): a full-width fixed div anchored at the top.
function fixedDivHelper() {
  window.fixedDiv = (id, css) => {
    const d = document.createElement('div');
    d.id = id;
    d.style.cssText = 'position:fixed;left:0;right:0;top:0;' + css;
    return d;
  };
}

const PAGES = {
  // Feed / profile: a fixed 44 px header, content in normal flow under a 45 px relative nav spacer.
  feed() {
    const h = document.createElement('header');
    h.id = 'hdr';
    h.style.cssText = 'position:fixed;left:0;right:0;top:0;height:44px;z-index:1;background:rgb(12,16,20)';
    document.body.prepend(h);
    const wrap = document.createElement('div');
    const nav = wrap.appendChild(document.createElement('nav'));
    nav.style.cssText = 'position:relative;height:45px';
    const c = wrap.appendChild(document.createElement('div'));
    c.id = 'content';
    c.style.cssText = 'height:2000px;background:#222';
    document.body.prepend(wrap);
  },
  // Explore: a fixed 68 px search bar, content in <main> in normal flow.
  explore() {
    document.body.prepend(fixedDiv('search', 'height:68px;z-index:1;background:rgb(12,16,20)'));
    const m = document.createElement('main');
    m.id = 'content';
    m.style.cssText = 'padding-top:68px;height:1500px';
    document.body.prepend(m);
  },
  // DM thread: one fixed full-height container (inner padding-top 45 px) with the composer at its
  // bottom; a background layer at z -9999 with bottom: 34px.
  dm() {
    document.body.prepend(fixedDiv('bglayer', 'bottom:34px;z-index:-9999;background:rgb(12,16,20)'));
    const box = fixedDiv('chat', 'height:100vh;min-height:100vh;z-index:0;padding-top:45px;box-sizing:border-box;' +
      'display:flex;flex-direction:column;background:rgb(12,16,20)');
    const msgs = box.appendChild(document.createElement('div'));
    msgs.id = 'msgs';
    msgs.style.cssText = 'flex:1;overflow:auto';
    const comp = box.appendChild(document.createElement('div'));
    comp.id = 'composer';
    comp.style.cssText = 'height:78px;flex:none;background:#333';
    document.body.appendChild(box);
  },
  // Reels: a full-height fixed scroller.
  reels() {
    document.body.prepend(fixedDiv('reelbox', 'bottom:0;background:#000'));
  },
};
async function build(page, kind) {
  await page.evaluate(fixedDivHelper);
  await page.evaluate(common);
  await page.evaluate(PAGES[kind]);
}
const rect = (page, id) => page.evaluate((id) => {
  const r = document.getElementById(id).getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, height: r.height };
}, id);
const strip = (page) => page.evaluate(() => {
  const s = document.querySelector('[data-fr-strip]');
  if (!s) return null;
  const r = s.getBoundingClientRect(), cs = getComputedStyle(s);
  return { top: r.top, height: r.height, width: r.width, visible: cs.visibility === 'visible', bg: cs.backgroundColor, pe: cs.pointerEvents };
});
const gapAttr = (page) => page.evaluate(() => document.documentElement.hasAttribute('data-fr-gap'));

test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 402, height: 812 }); });

test('feed: header and in-flow content move down by the inset; strip in the header\'s colour', async ({ ig, page }) => {
  await ig.open('/');
  await build(page, 'feed');
  await ig.runFor(1100);
  const before = await rect(page, 'content');
  expect((await rect(page, 'hdr')).top).toBe(0);
  await setSat(page, SAT);
  await ig.runFor(1100);
  expect(await gapAttr(page)).toBe(true);
  expect(await rect(page, 'hdr')).toEqual({ top: SAT, bottom: SAT + 44, height: 44 });
  expect((await rect(page, 'content')).top).toBe(before.top + SAT);
  const s = await strip(page);
  expect(s).toEqual({ top: 0, height: SAT, width: 402, visible: true, bg: 'rgb(12, 16, 20)', pe: 'none' });
  expect(await page.evaluate(() => document.getElementById('portal').hasAttribute('data-fr-top'))).toBe(false);
});

test('Explore: the fixed search bar moves down', async ({ ig, page }) => {
  await ig.open('/explore/');
  await build(page, 'explore');
  await setSat(page, SAT);
  await ig.runFor(1100);
  expect(await rect(page, 'search')).toEqual({ top: SAT, bottom: SAT + 68, height: 68 });
  expect((await rect(page, 'content')).top).toBe(SAT);
  expect((await strip(page)).bg).toBe('rgb(12, 16, 20)');
});

test('DM thread: the full-height chat starts below the inset and its composer stays on screen', async ({ ig, page }) => {
  await ig.open('/direct/t/12345/');
  await build(page, 'dm');
  await setSat(page, SAT);
  await ig.runFor(1100);
  const vh = await page.evaluate(() => innerHeight);
  expect(await page.evaluate(() => document.getElementById('chat').getAttribute('data-fr-top'))).toBe('full');
  // Not moved or resized (Instagram sizes it, also for the keyboard): its content starts below the
  // inset via a transparent top border inside its own box.
  const chat = await rect(page, 'chat');
  expect(chat.top).toBe(0);
  expect(chat.bottom).toBe(vh);
  expect((await rect(page, 'msgs')).top).toBe(SAT + 45); // Instagram's own padding is kept
  const comp = await rect(page, 'composer');
  expect(comp.top).toBeGreaterThanOrEqual(SAT);
  expect(comp.bottom).toBe(vh);
  expect(comp.height).toBe(78);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(vh); // no extra scroll
});

test('Reels: nothing moves and there is no strip', async ({ ig, page }) => {
  await ig.open('/reels/');
  await build(page, 'reels');
  await setSat(page, SAT);
  await ig.runFor(1100);
  expect(await gapAttr(page)).toBe(false);
  expect(await rect(page, 'reelbox')).toEqual({ top: 0, bottom: 812, height: 812 });
  expect(await page.evaluate(() => getComputedStyle(document.body).paddingTop)).toBe('0px');
  const s = await strip(page);
  expect(s === null || !s.visible).toBe(true);
});

// Bug 2026-12-02: the feed jumped up under the status bar for a frame before the reel replaced it.
// The layout now switches in the same task as Instagram draws the new page (before it's painted).
const sameTask = (page, fn) => page.evaluate(async (src) => { // run fn, then read after its microtasks only
  (0, eval)('(' + src + ')')();
  await Promise.resolve(); await Promise.resolve();
  return { gap: document.documentElement.hasAttribute('data-fr-gap'), s: document.documentElement.getAttribute('data-fr-s') };
}, fn.toString());

test('feed to Reels: the gap stays until the reel is drawn, then goes before that frame is painted', async ({ ig, page }) => {
  await ig.open('/');
  await build(page, 'feed');
  await setSat(page, SAT);
  await ig.runFor(1100);
  expect((await rect(page, 'hdr')).top).toBe(SAT);
  await page.evaluate(() => history.pushState(null, '', '/reels/'));
  await ig.runFor(300); // Instagram still loading the reel (slow wifi): the feed keeps its layout
  expect(await gapAttr(page)).toBe(true);
  expect((await rect(page, 'hdr')).top).toBe(SAT);
  expect(await page.evaluate(() => document.documentElement.getAttribute('data-fr-s'))).toBe('feed');
  expect(await sameTask(page, () => {
    const ov = document.createElement('div');
    ov.id = 'clipsoverlay1';
    ov.style.cssText = 'position:fixed;inset:0';
    document.body.appendChild(ov);
  })).toEqual({ gap: false, s: 'reels' });
  expect((await strip(page)).visible).toBe(false);
  // Back to the feed: full screen until the reel is gone, then the gap in the same task.
  await page.evaluate(() => history.pushState(null, '', '/'));
  expect(await gapAttr(page)).toBe(false);
  expect(await sameTask(page, () => document.getElementById('clipsoverlay1').remove())).toEqual({ gap: true, s: 'feed' });
  expect((await rect(page, 'hdr')).top).toBe(SAT);
});

test('feed to Reels when the reel UI is never recognised: switches after the fallback wait', async ({ ig, page }) => {
  await ig.open('/');
  await build(page, 'feed');
  await setSat(page, SAT);
  await ig.runFor(1100);
  await page.evaluate(() => history.pushState(null, '', '/reels/'));
  await ig.runFor(1000);
  expect(await gapAttr(page)).toBe(true);
  await ig.runFor(600);
  expect(await gapAttr(page)).toBe(false);
  expect((await page.evaluate(() => window.__friction.logs())).join(' ')).toMatch(/layout: switched to reels after 1500 ms/);
});

test('opening the app straight onto Reels is full screen at once (no wait)', async ({ ig, page }) => {
  await ig.open('/reels/');
  await build(page, 'reels');
  await setSat(page, SAT);
  await ig.runFor(100);
  expect(await gapAttr(page)).toBe(false);
});

test('the bottom tab bar is never moved', async ({ ig, page }) => {
  await ig.open('/');
  await build(page, 'feed');
  await ig.runFor(1100);
  const before = await rect(page, 'tabbar');
  await setSat(page, SAT);
  await ig.runFor(1100);
  expect(await rect(page, 'tabbar')).toEqual(before);
  expect(before.bottom).toBe(812);
  expect(await page.evaluate(() => document.getElementById('tabbar').hasAttribute('data-fr-top'))).toBe(false);
});

test('--fr-sat 0 (no top inset, the current build): nothing changes', async ({ ig, page }) => {
  await ig.open('/direct/t/12345/');
  await build(page, 'dm');
  await page.evaluate(PAGES.feed);
  await setSat(page, 0);
  await ig.runFor(2100);
  expect(await gapAttr(page)).toBe(false);
  expect(await page.evaluate(() => document.querySelectorAll('[data-fr-top]').length)).toBe(0);
  expect((await rect(page, 'hdr')).top).toBe(0);
  expect((await rect(page, 'chat')).top).toBe(0);
  expect(await page.evaluate(() => getComputedStyle(document.body).paddingTop)).toBe('0px');
  const s = await strip(page);
  expect(s.height).toBe(0);
  expect(s.visible).toBe(false);
});

test('a header inserted after load (a page change) is moved by the first animation frame', async ({ ig, page }) => {
  await ig.open('/');
  await build(page, 'feed');
  await setSat(page, SAT);
  await ig.runFor(1100);
  await ig.runFor(1100); // fake time now ~0.2 s past a 1 s tick: no tick in the next frame
  await page.evaluate(async () => {
    document.getElementById('hdr').remove();
    const h = document.createElement('header');
    h.id = 'hdr2';
    h.style.cssText = 'position:fixed;left:0;right:0;top:0;height:44px;z-index:1;background:rgb(12,16,20)';
    document.body.appendChild(h);
    await Promise.resolve(); // the engine's mutation observer runs (a microtask)
    window.__rec = { beforeFrame: h.getBoundingClientRect().top };
    // Registered after the engine's frame callback, so it runs right after it, before paint.
    requestAnimationFrame(() => { window.__rec.inFrame = h.getBoundingClientRect().top; });
  });
  await ig.runFor(16); // exactly one (fake) animation frame
  expect(await page.evaluate(() => window.__rec)).toEqual({ beforeFrame: 0, inFrame: 62 });
});

test('gap switched off in the tuning panel: nothing moves', async ({ ig, page }) => {
  await ig.open('/', { config: { tuning: true }, tune: { effects: { gap: false } } });
  await build(page, 'feed');
  await setSat(page, SAT);
  await ig.runFor(1100);
  expect(await gapAttr(page)).toBe(false);
  expect((await rect(page, 'hdr')).top).toBe(0);
  expect(await page.evaluate(() => getComputedStyle(document.body).paddingTop)).toBe('0px');
  const s = await strip(page);
  expect(s === null || !s.visible).toBe(true);
});

test('light mode: with a transparent header the strip takes the page colour', async ({ ig, page }) => {
  await ig.open('/');
  await page.evaluate(() => { document.body.style.background = 'rgb(255, 255, 255)'; });
  await build(page, 'feed');
  await page.evaluate(() => { document.getElementById('hdr').style.background = 'transparent'; });
  await setSat(page, SAT);
  await ig.runFor(1100);
  expect((await strip(page)).bg).toBe('rgb(255, 255, 255)');
  // The theme changes: the strip follows on the next sync.
  await page.evaluate(() => { document.body.style.background = 'rgb(12, 16, 20)'; });
  await ig.runFor(1000);
  expect((await strip(page)).bg).toBe('rgb(12, 16, 20)');
});

// ---- review fixes (round 1d)

test('DM keyboard: when Instagram shrinks the chat (inline height), the composer follows it', async ({ ig, page }) => {
  await ig.open('/direct/t/12345/');
  await build(page, 'dm');
  await setSat(page, SAT);
  await ig.runFor(1100);
  // The keyboard opens: Instagram sizes the chat to the visual viewport, e.g. 500 px.
  await page.evaluate(() => { const c = document.getElementById('chat'); c.style.height = '500px'; c.style.minHeight = '0'; });
  await ig.runFor(100);
  expect((await rect(page, 'chat')).height).toBe(500); // our CSS never overrides Instagram's height
  expect((await rect(page, 'composer')).bottom).toBe(500); // still right above the keyboard
});

// Bug 2026-12-02: with the keyboard open, iOS pans the visible area down and the chat's header
// went off the top. A fake visualViewport stands in for the keyboard (desktop WebKit has none).
test('DM keyboard: the chat is pinned to the visible area, so its header stays on screen', async ({ ig, page }) => {
  await page.addInitScript(() => {
    const vv = new EventTarget();
    Object.assign(vv, { offsetTop: 0, offsetLeft: 0, height: 812, width: 402, scale: 1, pageTop: 0, pageLeft: 0 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
    window.__kb = (top, h) => { vv.offsetTop = top; vv.height = h; vv.dispatchEvent(new Event('resize')); };
  });
  await ig.open('/direct/t/12345/');
  await build(page, 'dm');
  await setSat(page, SAT);
  await ig.runFor(1100);
  await page.evaluate(() => window.__kb(336, 476)); // keyboard up: visible area is y 336..812
  expect(await rect(page, 'chat')).toEqual({ top: 336, bottom: 812, height: 476 });
  expect((await rect(page, 'msgs')).top).toBe(336 + SAT + 45); // header row below the status bar
  expect((await rect(page, 'composer')).bottom).toBe(812); // right above the keyboard
  await page.evaluate(() => window.__kb(0, 812)); // keyboard down
  expect(await rect(page, 'chat')).toEqual({ top: 0, bottom: 812, height: 812 });
  // The visible area shrinks without panning: the chat fits above the keyboard.
  await page.evaluate(() => window.__kb(0, 476));
  expect(await rect(page, 'chat')).toEqual({ top: 0, bottom: 476, height: 476 });
});

test('Explore search results (a tall layer at the top) are padded inside, never pushed over the tab bar (bug 2026-12-02)', async ({ ig, page }) => {
  await ig.open('/explore/search/');
  await build(page, 'explore');
  await page.evaluate(() => {
    const list = fixedDiv('results', 'height:calc(100% - 84px);z-index:5;background:rgb(12,16,20)');
    list.appendChild(document.createElement('div')).id = 'firstrow';
    document.body.appendChild(list);
  });
  await setSat(page, SAT);
  await ig.runFor(1100);
  expect(await page.evaluate(() => document.getElementById('results').getAttribute('data-fr-top'))).toBe('full');
  expect(await rect(page, 'results')).toEqual({ top: 0, bottom: 812 - 84, height: 812 - 84 }); // ends at the tab bar
  expect((await rect(page, 'firstrow')).top).toBe(SAT); // first row below the status bar
});

// Bug 2026-12-09: a DM thread opened for the first time is short while it loads, got moved down
// as a "bar", and kept that after growing to full height (chat too low, off the bottom).
test('DM thread first open: a layer tagged while short is re-tagged full-height once it grows', async ({ ig, page }) => {
  await ig.open('/direct/t/12345/');
  await build(page, 'dm');
  await page.evaluate(() => { const c = document.getElementById('chat'); c.style.height = '60px'; c.style.minHeight = '0'; });
  await setSat(page, SAT);
  await ig.runFor(1100);
  expect(await page.evaluate(() => document.getElementById('chat').getAttribute('data-fr-top'))).toBe('top');
  await page.evaluate(() => { // loaded: Instagram sizes it to the screen and adds the messages
    const c = document.getElementById('chat'); c.style.height = '100vh'; c.style.minHeight = '100vh';
    c.appendChild(document.createElement('div'));
  });
  await ig.runFor(100);
  expect(await page.evaluate(() => document.getElementById('chat').getAttribute('data-fr-top'))).toBe('full');
  const vh = await page.evaluate(() => innerHeight);
  expect(await rect(page, 'chat')).toEqual({ top: 0, bottom: vh, height: vh });
  expect((await rect(page, 'composer')).bottom).toBe(vh);
});

// Owner 2026-12-09: on a DM chat the whole page rubber-banded on top of the chat's own scrolling.
// The bounce itself is iOS-only (desktop WebKit here doesn't report overscroll-behavior), so check the
// engine's switch and that its rule is in the page: [switched off, rule present].
const still = (page) => page.evaluate(() => [document.documentElement.hasAttribute('data-fr-still'),
  [...document.querySelectorAll('style')].some((s) => /html\[data-fr-still\][^{]*\{overscroll-behavior:none/.test(s.textContent))]);
test('page bounce: off on a page that does not scroll (DM chat), on for a scrolling page (feed)', async ({ ig, page }) => {
  await ig.open('/direct/t/12345/');
  await build(page, 'dm');
  await setSat(page, SAT);
  await ig.runFor(1100);
  expect(await still(page)).toEqual([true, true]);
  await page.evaluate(() => { // to the feed: a page that scrolls itself
    for (const id of ['chat', 'bglayer']) document.getElementById(id).remove();
    history.pushState(null, '', '/');
    const c = document.createElement('div'); c.style.height = '3000px'; document.body.appendChild(c);
  });
  await ig.runFor(1100);
  expect((await still(page))[0]).toBe(false);
});

test('page bounce switch off in the tuning panel: the DM page keeps its bounce', async ({ ig, page }) => {
  await ig.open('/direct/t/12345/', { config: { tuning: true }, tune: { effects: { noBounce: false } } });
  await build(page, 'dm');
  await ig.runFor(1100);
  expect((await still(page))[0]).toBe(false);
});

test('stories are full screen like Reels: no gap, no strip', async ({ ig, page }) => {
  await ig.open('/stories/someone/123/');
  await build(page, 'feed');
  await setSat(page, SAT);
  await ig.runFor(1100);
  expect(await gapAttr(page)).toBe(false);
  expect((await rect(page, 'hdr')).top).toBe(0);
});

test('Instagram popups (z 12 portals) draw above the strip, so their dimming covers the status bar', async ({ ig, page }) => {
  await ig.open('/');
  await build(page, 'feed');
  await setSat(page, SAT);
  await ig.runFor(1100);
  const z = await page.evaluate(() => getComputedStyle(document.querySelector('[data-fr-strip]')).zIndex);
  expect(Number(z)).toBeLessThan(12);
  expect(Number(z)).toBeGreaterThan(1); // above moved headers / content
});

test('a tagged element that stops being fixed loses its tag (no double move)', async ({ ig, page }) => {
  await ig.open('/');
  await build(page, 'feed');
  await setSat(page, SAT);
  await ig.runFor(1100);
  expect(await page.evaluate(() => document.getElementById('hdr').getAttribute('data-fr-top'))).toBe('top');
  await page.evaluate(() => { document.getElementById('hdr').style.position = 'relative'; });
  await ig.runFor(1100);
  expect(await page.evaluate(() => document.getElementById('hdr').hasAttribute('data-fr-top'))).toBe(false);
});

test('env() inset missing: the app\'s native inset (__friction.setSafeTop) is used instead', async ({ ig, page }) => {
  await ig.open('/');
  await build(page, 'feed');
  await ig.runFor(1100);
  expect(await gapAttr(page)).toBe(false); // no env inset here, no inline --fr-sat
  await page.evaluate((px) => window.__friction.setSafeTop(px), SAT);
  await ig.runFor(1100);
  expect(await gapAttr(page)).toBe(true);
  expect((await rect(page, 'hdr')).top).toBe(SAT);
});

// Report #6 (2026-12-10): a reel opened from a DM showed its close button inside the inset
// (24 px at top 33 px), under the strip: no way out. Small controls there move down by the inset.
test('a small control Instagram placed inside the inset (a close button) moves below it', async ({ ig, page }) => {
  await ig.open('/direct/t/12345/');
  await build(page, 'dm');
  await page.evaluate(() => {
    const x = document.createElement('div');
    x.id = 'closex';
    x.setAttribute('role', 'button');
    x.style.cssText = 'position:fixed;left:16px;top:33px;width:24px;height:24px;background:#fff;z-index:1';
    document.body.appendChild(x);
  });
  await setSat(page, SAT);
  await ig.runFor(1100);
  expect((await rect(page, 'closex')).top).toBe(33 + SAT);
  expect(await page.evaluate(() => document.getElementById('closex').getAttribute('data-fr-top'))).toBe('nudge');
  // On top at its centre now (the strip no longer covers it).
  expect(await page.evaluate(() => document.elementFromPoint(28, 33 + 62 + 12).id)).toBe('closex');
});

// Report #10 (2026-12-10): with the keyboard up in a DM thread, iOS still scrolled the page (the
// caret ended at the top, and the header dropped when the keyboard closed). Kept at the top.
test('DM thread: while typing, a page scroll is reset to the top', async ({ ig, page }) => {
  await ig.open('/direct/t/12345/');
  await build(page, 'dm');
  await page.evaluate(() => {
    const pad = document.body.appendChild(document.createElement('div'));
    pad.style.height = '2000px'; // something iOS could scroll
    const t = document.body.appendChild(document.createElement('textarea'));
    t.id = 'msg';
    t.style.cssText = 'position:fixed;left:0;bottom:0;width:200px;height:30px';
    t.focus();
    window.scrollTo(0, 300);
  });
  await expect.poll(async () => { await ig.runFor(50); return page.evaluate(() => scrollY); }).toBe(0);
  expect((await page.evaluate(() => window.__friction.logs())).join('\n')).toMatch(/dm: page scroll 300 reset to 0 while typing/);
});

// Reports #3, #5, #9: in the Reels comments sheet, Instagram's comment list (a positioned layer laid
// out a screen tall) was drawn over the "Add a comment" box. The box's branch is lifted above it.
test('a comment box covered by the comment list is lifted on top; other text boxes are left alone', async ({ ig, page }) => {
  await ig.open('/reels/');
  await page.evaluate(() => {
    const sheet = document.body.appendChild(document.createElement('div'));
    sheet.style.cssText = 'position:fixed;left:0;right:0;top:150px;bottom:0;background:#222';
    const composer = sheet.appendChild(document.createElement('div'));
    composer.id = 'composer';
    composer.style.cssText = 'position:absolute;left:0;right:0;bottom:20px;height:40px';
    const t = composer.appendChild(document.createElement('textarea'));
    t.id = 'cbox';
    t.setAttribute('aria-label', 'Add a comment…');
    t.style.cssText = 'width:300px;height:18px';
    const list = sheet.appendChild(document.createElement('div'));
    list.id = 'list';
    list.style.cssText = 'position:relative;height:2000px;background:#333'; // later sibling, on top
    const other = list.appendChild(document.createElement('input'));
    other.id = 'other';
    other.setAttribute('aria-label', 'Search');
  });
  const centre = () => page.evaluate(() => {
    const r = document.getElementById('cbox').getBoundingClientRect();
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).id;
  });
  expect(await centre()).toBe('list'); // precondition: covered
  await ig.runFor(1100);
  expect(await centre()).toBe('cbox');
  expect((await page.evaluate(() => window.__friction.logs())).join('\n')).toMatch(/comment box lifted above div -> now on top/);
  expect(await page.evaluate(() => document.getElementById('list').style.zIndex)).toBe('');
});

// Report #13: the sheet's scroll area ends 96 px above the bottom of the column inside it, so the
// "Add a comment" row at the column's bottom is cut off. Built like the report's layout.
test('a comment box cut off below the sheet\'s scroll area is brought on screen', async ({ ig, page }) => {
  await ig.open('/reels/');
  await page.evaluate(() => {
    const vh = innerHeight;
    const dim = document.body.appendChild(document.createElement('div'));
    dim.style.cssText = 'position:fixed;inset:0;z-index:100;overflow:hidden;background:rgba(0,0,0,.65)';
    const sheet = dim.appendChild(document.createElement('div'));
    sheet.id = 'sheet';
    sheet.style.cssText = 'height:' + vh + 'px;overflow:hidden;background:#fff;transform:translateY(' + Math.round(vh * 0.22) + 'px)';
    const wrap = sheet.appendChild(document.createElement('div'));
    wrap.style.cssText = 'position:relative;display:flex;flex-direction:column;height:' + (Math.round(vh * 0.78) - 96) + 'px';
    wrap.appendChild(document.createElement('div')).style.cssText = 'height:43px;flex:none';
    const area = wrap.appendChild(document.createElement('div'));
    area.id = 'area';
    area.style.cssText = 'position:relative;overflow:auto;flex:1';
    const col = area.appendChild(document.createElement('div'));
    col.style.cssText = 'display:flex;flex-direction:column;overflow:hidden;height:' + (Math.round(vh * 0.78) - 43) + 'px';
    col.appendChild(document.createElement('div')).style.cssText = 'flex:1;overflow:auto;background:#eee';
    const sec = col.appendChild(document.createElement('section'));
    sec.style.cssText = 'height:50px;flex:none;margin-bottom:17px';
    const t = sec.appendChild(document.createElement('textarea'));
    t.id = 'cbox';
    t.setAttribute('aria-label', 'Add a comment…');
    t.style.cssText = 'width:300px;height:18px';
  });
  const onTop = () => page.evaluate(() => {
    const r = document.getElementById('cbox').getBoundingClientRect();
    const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return t && t.id;
  });
  expect(await onTop()).toBe('sheet'); // precondition: cut off, its own ancestor is hit
  await ig.runFor(1100);
  expect(await onTop()).toBe('cbox');
  expect((await page.evaluate(() => window.__friction.logs())).join('\n')).toMatch(/comment box: its scroll area div grew by 96 px/);
});

// Owner 2026-12-12: the page scroll still showed in a DM thread while it loaded (page taller than
// the screen for a moment). A DM thread's page never scrolls; other pages are untouched.
test('DM thread: the page itself can never scroll, even while it is taller than the screen', async ({ ig, page }) => {
  await ig.open('/direct/t/12345/');
  await build(page, 'dm');
  await page.evaluate(() => { document.body.appendChild(document.createElement('div')).style.height = '2000px'; });
  await ig.runFor(1100);
  expect(await page.evaluate(() => document.documentElement.hasAttribute('data-fr-nopage'))).toBe(true);
  // Not overflow:hidden (with it the header moved when the keyboard closed, owner 2026-12-14):
  // any page scroll is reset instead.
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).not.toBe('hidden');
  await page.evaluate(() => window.scrollTo(0, 300));
  await expect.poll(async () => { await ig.runFor(50); return page.evaluate(() => scrollY); }).toBe(0);
  await page.evaluate(() => history.pushState(null, '', '/someuser/'));
  await ig.runFor(1100);
  expect(await page.evaluate(() => document.documentElement.hasAttribute('data-fr-nopage'))).toBe(false);
});
