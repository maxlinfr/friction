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

test('tapping Reels turns the bar into the dock at once, before the reel has loaded (bug 2026-12-02)', async ({ ig, page }) => {
  await ig.open('/');
  await page.evaluate(buildBars);
  await page.evaluate(() => document.getElementById('clipsoverlay123').remove()); // a feed: no reel UI
  await ig.runFor(1500);
  await page.evaluate(() => history.pushState(null, '', '/reels/')); // the reel is still loading
  await expect.poll(() => css(page, '#tabbar', 'backgroundColor')).toBe('rgba(0, 0, 0, 0)');
  expect(await css(page, '#tabbar svg', 'color')).toBe('rgb(255, 255, 255)');
  // ...but the page itself keeps the feed's layout until the reel is drawn.
  expect(await page.evaluate(() => document.documentElement.getAttribute('data-fr-s'))).toBe('feed');
  expect(await css(page, '#pagewrap', 'backgroundColor')).toBe('rgb(255, 255, 255)');
  // When the reel is drawn, the page behind the dock fades to black, never snaps (bug 2026-12-02);
  // leaving Reels it switches back at once.
  await page.evaluate(() => {
    const ov = document.createElement('div');
    ov.id = 'clipsoverlay9';
    ov.style.cssText = 'position:absolute;inset:0';
    document.getElementById('reelbox').appendChild(ov);
  });
  await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-fr-s'))).toBe('reels');
  expect(await css(page, '#pagewrap', 'transitionProperty')).toBe('background-color');
  await expect.poll(() => css(page, '#pagewrap', 'backgroundColor')).toBe('rgba(0, 0, 0, 0)');
  await page.evaluate(() => { history.pushState(null, '', '/'); document.getElementById('clipsoverlay9').remove(); });
  await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-fr-s'))).toBe('feed');
  expect(await css(page, '#pagewrap', 'backgroundColor')).toBe('rgb(255, 255, 255)');
});

test('a text box under the dock (a reel\'s comment box) makes the dock step aside (bug 2026-12-02)', async ({ ig, page }) => {
  await ig.open('/reels/');
  await page.evaluate(buildBars);
  await ig.runFor(1500);
  await page.evaluate(() => {
    const sheet = document.createElement('div');
    sheet.id = 'sheet';
    sheet.style.cssText = 'position:fixed;left:0;right:0;bottom:0;height:500px;background:#fff;z-index:1';
    const box = sheet.appendChild(document.createElement('textarea'));
    box.style.cssText = 'position:absolute;left:0;right:0;bottom:20px;height:40px';
    document.getElementById('reelbox').appendChild(sheet);
  });
  await ig.runFor(1100);
  await expect.poll(() => css(page, '#tabbar', 'opacity')).toBe('0');
  expect(await css(page, '#tabbar', 'pointerEvents')).toBe('none');
  await page.evaluate(() => document.getElementById('sheet').remove());
  await ig.runFor(1100);
  await expect.poll(() => css(page, '#tabbar', 'opacity')).toBe('1');
});

// Report #12: on the search screen the tab bar sat over the results list.
test('the search screen has no tab bar; leaving it brings the bar back', async ({ ig, page }) => {
  await ig.open('/explore/search/');
  await page.evaluate(buildBars);
  await page.evaluate(() => document.getElementById('clipsoverlay123').remove());
  await ig.runFor(1100);
  await expect.poll(() => css(page, '#tabbar', 'opacity')).toBe('0');
  expect(await css(page, '#tabbar', 'pointerEvents')).toBe('none');
  await page.evaluate(() => history.pushState(null, '', '/explore/'));
  await ig.runFor(1100);
  await expect.poll(() => css(page, '#tabbar', 'opacity')).toBe('1');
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

// Report 2026-12-09 (#1): "Use the app" is not a dialog but a short fixed bar right above the tab bar.
const addBar = (page, id, text, bottom) => page.evaluate(([id, text, bottom]) => {
  const b = document.createElement('div');
  b.id = id;
  b.style.cssText = 'position:fixed;left:0;right:0;height:35px;background:#fff;bottom:' + bottom + 'px';
  b.appendChild(document.createElement('a')).textContent = text;
  const x = b.appendChild(document.createElement('div'));
  x.setAttribute('role', 'button');
  x.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg')).setAttribute('aria-label', 'Close');
  document.body.appendChild(b);
}, [id, text, bottom]);
const shown = (page, id) => page.evaluate((id) => getComputedStyle(document.getElementById(id)).display !== 'none', id);

test('the "Use the app" bar above the tab bar is hidden; a different bar there is left alone', async ({ ig, page }) => {
  await ig.open('/');
  await page.evaluate(buildBars);
  await page.evaluate(() => { document.getElementById('reelbox').style.display = 'none'; }); // a feed page
  await ig.runFor(1500);
  await addBar(page, 'nagbar', 'Use the app', 90); // sits ~20 px above the 70 px tab bar, like the report
  await addBar(page, 'otherbar', 'New posts', 140);
  await ig.runFor(1100);
  expect(await shown(page, 'nagbar')).toBe(false);
  expect(await shown(page, 'otherbar')).toBe(true);
  expect((await page.evaluate(() => window.__friction.logs())).join('\n')).toMatch(/app banner hidden: "Use the app"/);
});

test('the "Use the app" bar is never touched on DM pages', async ({ ig, page }) => {
  await ig.open('/direct/inbox/');
  await page.evaluate(buildBars);
  await page.evaluate(() => { document.getElementById('reelbox').style.display = 'none'; });
  await addBar(page, 'nagbar', 'Use the app', 90);
  await ig.runFor(2100);
  expect(await shown(page, 'nagbar')).toBe(true);
});

// Dialogs that must NEVER be auto-closed, even though they mention the app (strict by design).
const KEEP = {
  'a comments sheet where a comment says "just use the app"': (d) => {
    d.appendChild(document.createElement('p')).textContent = 'bob: just use the app lol';
    d.appendChild(document.createElement('textarea'));
    const x = d.appendChild(document.createElement('button')); x.setAttribute('aria-label', 'Close');
  },
  'a delete confirmation mentioning the app, with Cancel': (d) => {
    d.appendChild(document.createElement('p')).textContent = 'Delete post? You can restore it in the Instagram app.';
    d.appendChild(document.createElement('button')).textContent = 'Delete';
    d.appendChild(document.createElement('button')).textContent = 'Cancel';
  },
  'a long post modal whose caption says "open the app"': (d) => {
    d.appendChild(document.createElement('p')).textContent = 'open the app to see more. ' + 'caption words '.repeat(40);
    d.appendChild(document.createElement('button')).textContent = 'Not now';
  },
};
for (const [name, build] of Object.entries(KEEP)) {
  test(`never auto-closed: ${name}`, async ({ ig, page }) => {
    await ig.open('/');
    await page.evaluate((src) => {
      const d = document.createElement('div');
      d.id = 'keep';
      d.setAttribute('role', 'dialog');
      document.body.appendChild(d);
      (0, eval)('(' + src + ')')(d);
      for (const b of d.querySelectorAll('button')) b.onclick = () => d.remove();
    }, build.toString());
    await ig.runFor(2000);
    expect(await page.evaluate(() => !!document.getElementById('keep'))).toBe(true);
  });
}

test('never auto-closed on DM pages, even a real app nag', async ({ ig, page }) => {
  await ig.open('/direct/inbox/');
  await page.evaluate(() => {
    const d = document.createElement('div');
    d.id = 'keep';
    d.setAttribute('role', 'dialog');
    d.appendChild(document.createElement('p')).textContent = 'Open the Instagram app for the best experience';
    const b = d.appendChild(document.createElement('button')); b.textContent = 'Not now'; b.onclick = () => d.remove();
    document.body.appendChild(d);
  });
  await ig.runFor(2000);
  expect(await page.evaluate(() => !!document.getElementById('keep'))).toBe(true);
});

test('desktop layout: a fixed left sidebar holding the Explore link is never treated as the tab bar', async ({ ig, page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await ig.open('/reels/');
  await page.evaluate(() => {
    const side = document.createElement('div');
    side.id = 'sidebar';
    side.style.cssText = 'position:fixed;left:0;top:0;bottom:0;width:240px;background:#fff;padding-bottom:12px';
    const a = side.appendChild(document.createElement('a')); a.href = '/explore/'; a.textContent = 'Explore';
    document.body.appendChild(side);
  });
  await ig.runFor(1500);
  expect(await page.evaluate(() => document.getElementById('sidebar').hasAttribute('data-fr-tabbar'))).toBe(false);
  expect(await css(page, '#sidebar', 'paddingBottom')).toBe('12px');
  expect(await css(page, '#sidebar', 'backgroundColor')).toBe('rgb(255, 255, 255)');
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

// Report #11 (2026-12-11): the bar was back. Its close icon carries a text label (an svg <title>),
// so the bar's full text was "Use the appClose" and the exact match missed it.
test('the "Use the app" bar is hidden even when its close icon has a text label', async ({ ig, page }) => {
  await ig.open('/');
  await page.evaluate(buildBars);
  await page.evaluate(() => { document.getElementById('reelbox').style.display = 'none'; });
  await ig.runFor(1500);
  await page.evaluate(() => { window.__closedN = 0; document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#nagbar [role=button]')) window.__closedN++; }, true); });
  await addBar(page, 'nagbar', 'Use the app', 90);
  await page.evaluate(() => {
    const t = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    t.textContent = 'Close';
    document.querySelector('#nagbar svg').appendChild(t);
  });
  await ig.runFor(1100);
  expect(await shown(page, 'nagbar')).toBe(false);
  expect(await page.evaluate(() => window.__closedN)).toBe(1); // its own close button pressed once (owner 2026-12-12)
});
