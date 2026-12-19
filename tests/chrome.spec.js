// App chrome (owner 2026-12-14): the comment bar pinned like part of the app, the page lock, and
// the keyboard state from the app. Layouts follow the owner's reports (#13: the Reels comments
// sheet, a transformed layer; #14: a post's comments page).
import { test, expect } from './helpers.js';

// CSS transitions (the sheet's 0.25 s ease) run on real time, not the tests' fake clock: a
// measurement right after ig.runFor() can land mid-ease on a fast machine (CI 2026-12-19). So
// running transitions are waited out first (transitions always end; animations may loop).
const transitionsDone = () => Promise.all(document.getAnimations()
  .filter((a) => typeof CSSTransition === 'function' && a instanceof CSSTransition)
  .map((a) => a.finished.catch(() => {})));
const rect = (page, id) => page.evaluate(async ([id, done]) => {
  await new Function('return ' + done)()();
  const r = document.getElementById(id).getBoundingClientRect();
  return { top: Math.round(r.top), bottom: Math.round(r.bottom) };
}, [id, transitionsDone.toString()]);
const onTop = (page) => page.evaluate(() => {
  const r = document.getElementById('cbox').getBoundingClientRect();
  const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return t && t.id;
});
// A comment bar (avatar row + text box, 50 px) at the bottom of a column that holds the list.
function addBar(col) {
  const sec = col.appendChild(document.createElement('section'));
  sec.id = 'cbar';
  sec.style.cssText = 'height:50px;flex:none;margin-bottom:17px';
  const t = sec.appendChild(document.createElement('textarea'));
  t.id = 'cbox';
  t.setAttribute('aria-label', 'Add a comment…');
  t.style.cssText = 'width:300px;height:18px';
}

test('Reels sheet (reports #13, #15, #17): the bar shows at the bottom wherever the sheet was when found; moves with it', async ({ ig, page }) => {
  await ig.open('/reels/', { webkit: true });
  await page.evaluate((addBar) => {
    const vh = innerHeight;
    const dim = document.body.appendChild(document.createElement('div'));
    dim.style.cssText = 'position:fixed;inset:0;z-index:100;overflow:hidden;background:rgba(0,0,0,.65)';
    const sheet = dim.appendChild(document.createElement('div'));
    sheet.id = 'sheet';
    // Found while still sliding in (report #17): mostly below the screen.
    sheet.style.cssText = 'height:' + vh + 'px;overflow:hidden;background:#fff;transform:translateY(' + Math.round(vh * 0.9) + 'px)';
    const wrap = sheet.appendChild(document.createElement('div'));
    wrap.style.cssText = 'position:relative;display:flex;flex-direction:column;height:' + (Math.round(vh * 0.78) - 96) + 'px';
    wrap.appendChild(document.createElement('div')).style.cssText = 'height:43px;flex:none';
    const area = wrap.appendChild(document.createElement('div'));
    area.style.cssText = 'position:relative;overflow:auto;flex:1';
    const col = area.appendChild(document.createElement('div'));
    col.id = 'col';
    col.style.cssText = 'display:flex;flex-direction:column;overflow:hidden;height:' + (Math.round(vh * 0.78) - 43) + 'px';
    col.appendChild(document.createElement('div')).style.cssText = 'flex:1;overflow:auto;background:#eee';
    new Function('return ' + addBar)()(col);
  }, addBar.toString());
  await ig.runFor(1100);
  const vh = await page.evaluate(() => innerHeight);
  const colH = Math.round(vh * 0.78) - 43; // as built: Instagram's own column height
  await page.evaluate((vh) => { document.getElementById('sheet').style.transform = 'translateY(' + Math.round(vh * 0.22) + 'px)'; }, vh);
  await ig.runFor(300);
  expect(await page.evaluate(() => document.getElementById('col').getBoundingClientRect().height)).toBe(colH); // Instagram's column untouched
  expect(await onTop(page)).toBe('cbox');
  expect(await rect(page, 'cbar')).toEqual({ top: vh - 17 - 50, bottom: vh - 17 }); // its own 17 px margin below
  expect(await page.evaluate(() => getComputedStyle(document.getElementById('cbar')).position)).toBe('static'); // not pinned (#15)
  const log = (await page.evaluate(() => window.__friction.logs())).join('\n');
  expect(log).toMatch(/comment bar found: section .* in div/);
  expect(log).toMatch(/comment bar placed: .*\(its column\)/);
  // Dragging the sheet down 100 px takes the bar along (it belongs to the sheet).
  await page.evaluate((vh) => { document.getElementById('sheet').style.transform = 'translateY(' + (Math.round(vh * 0.22) + 100) + 'px)'; }, vh);
  await ig.runFor(300);
  expect(await rect(page, 'cbar')).toEqual({ top: vh - 17 - 50 + 100, bottom: vh - 17 + 100 });
  // The sheet closes: the bar is let go.
  await page.evaluate(() => document.getElementById('sheet').parentElement.remove());
  await ig.runFor(1100);
  expect((await page.evaluate(() => window.__friction.logs())).join('\n')).toMatch(/comment bar let go \(gone\)/);
});

test('comments page (report #14): ends above the tab bar, the list fills the rest; keyboard up: on the keyboard, no tab bar', async ({ ig, page }) => {
  await ig.open('/p/Abc123/comments/', { webkit: true });
  await page.evaluate((addBar) => {
    const bar = document.createElement('div'); // Instagram's tab bar (fixed, at the bottom)
    bar.id = 'tabbar';
    bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;height:70px;background:#fff;z-index:2';
    const a = bar.appendChild(document.createElement('a'));
    a.href = '/explore/';
    a.textContent = 'Explore';
    document.body.appendChild(bar);
    const col = document.body.appendChild(document.createElement('main'));
    col.id = 'col';
    col.style.cssText = 'position:absolute;left:0;right:0;top:0;display:flex;flex-direction:column;height:' + (innerHeight + 60) + 'px'; // from the top, past the screen
    const list = col.appendChild(document.createElement('div'));
    list.id = 'list';
    list.style.cssText = 'flex:1;min-height:0;overflow:auto;background:#eee';
    new Function('return ' + addBar)()(col);
  }, addBar.toString());
  await ig.runFor(1600);
  const vh = await page.evaluate(() => innerHeight);
  expect(await rect(page, 'cbar')).toEqual({ top: vh - 70 - 17 - 50, bottom: vh - 70 - 17 });
  expect((await rect(page, 'list')).bottom).toBe(vh - 70 - 17 - 50); // the list ends where the bar starts
  expect(await ig.posted('page')).toEqual([{ type: 'page', lock: true }]); // the page itself never scrolls
  // The app reports the keyboard (it has shrunk the web view above it): the bar sits on it.
  await page.evaluate(() => window.__friction.setKeyboard(true, 300));
  await ig.runFor(300);
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.getElementById('tabbar')).opacity)).toBe('0'); // fades
  expect(await rect(page, 'cbar')).toEqual({ top: vh - 17 - 50, bottom: vh - 17 });
  await page.evaluate(() => window.__friction.setKeyboard(false, 0));
  await ig.runFor(300);
  expect(await rect(page, 'cbar')).toEqual({ top: vh - 70 - 17 - 50, bottom: vh - 70 - 17 });
});

// The Reels sheet as on the phone (report #18, 402x874): vh tall, at translateY(95), laid out for
// Safari's toolbar, so its column (and the bar) end 96 px above the screen's bottom.
function buildSheet18(addBar) {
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
  col.appendChild(document.createElement('div')).style.cssText = 'flex:1;overflow:auto;background:#eee';
  new Function('return ' + addBar)()(col);
  document.getElementById('cbar').style.marginBottom = '0px'; // on the phone the bar ends with its column
}
const sheet18 = (page) => page.evaluate(([addBar, build]) => {
  document.documentElement.style.setProperty('--fr-sab', '34px');
  new Function('return ' + build)()(addBar);
}, [addBar.toString(), buildSheet18.toString()]);
const finger = (page, type, n) => page.evaluate(([type, n]) => {
  const e = new Event(type, { bubbles: true });
  Object.defineProperty(e, 'touches', { value: Array.from({ length: n }, () => ({ clientX: 0, clientY: 0 })) });
  document.body.dispatchEvent(e);
}, [type, n]);

test('Reels sheet laid out for Safari (#18-#20): moved down whole so the bar ends 23 px above the bottom; Instagram\'s layout untouched', async ({ ig, page }) => {
  await ig.open('/reels/', { webkit: true });
  await sheet18(page);
  await ig.runFor(1300); // found, then seen resting
  const vh = await page.evaluate(() => innerHeight);
  expect(await rect(page, 'cbar')).toEqual({ top: vh - 23 - 50, bottom: vh - 23 });
  expect(await onTop(page)).toBe('cbox');
  expect((await page.evaluate(() => window.__friction.logs())).join('\n')).toMatch(/comment sheet: moved down 73 px \(Instagram rests it at 95/);
  // Nothing inside the sheet was resized and its own transform is Instagram's (#17, #19).
  expect(await page.evaluate(() => document.getElementById('col').getBoundingClientRect().height)).toBe(vh - 96 - 95 - 71);
  expect(await page.evaluate(() => document.getElementById('sheet').style.transform)).toBe('translateY(95px)');
  expect(await ig.posted('page')).toEqual([{ type: 'page', lock: true }]); // the page can't scroll under it
  // Dragged down 100 px and held: the bar goes along, nothing is re-placed under the finger.
  await finger(page, 'touchstart', 1);
  await page.evaluate(() => { document.getElementById('sheet').style.transform = 'translateY(195px)'; });
  await ig.runFor(300);
  expect((await rect(page, 'cbar')).bottom).toBe(vh - 23 + 100);
  // Let go: Instagram puts it back.
  await page.evaluate(() => { document.getElementById('sheet').style.transform = 'translateY(95px)'; });
  await finger(page, 'touchend', 0);
  await ig.runFor(300);
  expect((await rect(page, 'cbar')).bottom).toBe(vh - 23);
  // Closed: let go, the page unlocked.
  await page.evaluate(() => document.getElementById('dim').remove());
  await ig.runFor(1100);
  expect((await ig.posted('page')).slice(-1)).toEqual([{ type: 'page', lock: false }]);
});

test('keyboard up in the comments sheet: the sheet is raised so the bar sits on the keyboard (owner 2026-12-14: it was covered)', async ({ ig, page }) => {
  await ig.open('/reels/', { webkit: true });
  await sheet18(page);
  await ig.runFor(1300);
  const vh = await page.evaluate(() => innerHeight);
  const barBottom = () => rect(page, 'cbar').then((r) => r.bottom);
  await expect.poll(barBottom).toBe(vh - 23);
  // The app shrinks the web view above the keyboard; Instagram's sheet keeps its size.
  await page.evaluate(() => document.getElementById('cbox').focus());
  await page.setViewportSize({ width: page.viewportSize().width, height: vh - 300 });
  await page.evaluate(() => window.__friction.setKeyboard(true, 300));
  await ig.runFor(300);
  await expect.poll(barBottom).toBe(vh - 300); // on the keyboard, not behind it
  expect(await onTop(page)).toBe('cbox');
  expect(await page.evaluate(() => document.getElementById('sheet').style.transform)).toBe('translateY(95px)'); // Instagram's own, untouched
  // Keyboard down: back to its place.
  await page.evaluate(() => document.getElementById('cbox').blur());
  await page.setViewportSize({ width: page.viewportSize().width, height: vh });
  await page.evaluate(() => window.__friction.setKeyboard(false, 0));
  await ig.runFor(300);
  await expect.poll(barBottom).toBe(vh - 23);
});

test('no buffering while the comments are open: a stall in progress ends, no new ones start', async ({ ig, page }) => {
  test.setTimeout(150_000);
  await ig.open('/reels/', { webkit: true });
  await ig.play('v1');
  await ig.runUntilReleased('v1', { step: 250 });
  const since = await page.evaluate(() => Date.now());
  const stalls = () => page.evaluate((since) => window.__media.rates('v1', since).filter((r) => r.v === 0).length, since);
  for (let t = 0; t < 600_000 && (await stalls()) < 1; t += 250) await ig.runFor(250); // play on until one starts (stalls last 450+ ms)
  expect((await ig.video('v1')).playbackRate).toBe(0); // buffering right now
  await sheet18(page);
  await ig.runFor(300);
  expect((await ig.video('v1')).playbackRate).toBe(1); // ended when the comments opened
  expect((await page.evaluate(() => window.__friction.logs())).join('\n')).toMatch(/stall ended early \(the comments opened\)/);
  const before = await stalls();
  await ig.runFor(60_000); // about two stalls' worth at this rate
  expect(await stalls()).toBe(before); // none while they stay open
});

test('the next comments sheet is in place from its first frame (where Instagram rests it is remembered)', async ({ ig, page }) => {
  await ig.open('/reels/', { webkit: true });
  await sheet18(page);
  await ig.runFor(1300);
  await page.evaluate(() => document.getElementById('dim').remove());
  await ig.runFor(1100);
  // Opens again, still sliding in (well below its resting place).
  await sheet18(page);
  await page.evaluate(() => { document.getElementById('sheet').style.transform = 'translateY(600px)'; });
  await ig.runFor(1100); // found; it never rests while it slides
  const vh = await page.evaluate(() => innerHeight);
  expect((await rect(page, 'cbar')).bottom).toBe(vh - 23 + 600 - 95); // already moved down: lands in place
});

// Device review 2026-12-14: the remembered place is in CSS px, which change with the UI scale, so
// it is stored with the scale and screen height it was measured at, and only used with those.
// CI 2026-12-19: on a fast machine the watcher saw the sheet mid-ease (our own move easing in),
// took that for Instagram moving it, and pushed it further each time, up to the limit. A slow ease
// makes that happen here too: where Instagram has the sheet is read net of the eased value.
test('our own move still easing in is not mistaken for Instagram moving the sheet', async ({ ig, page }) => {
  await ig.open('/reels/', { webkit: true });
  await page.addStyleTag({ content: '[data-fr-sheet]{transition-duration:5s !important}' });
  await sheet18(page);
  await ig.runFor(1300);
  expect(await page.evaluate(() => document.getElementById('sheet').style.getPropertyValue('--fr-drop'))).toBe('73px');
  expect(await page.evaluate(() => localStorage.getItem('__fr_sheetrest'))).toMatch(/^95@/);
});

test('the remembered sheet place is stored with the UI scale and screen height it was measured at', async ({ ig, page }) => {
  await ig.open('/reels/', { webkit: true });
  await sheet18(page);
  await ig.runFor(1300);
  const stored = await page.evaluate(() => localStorage.getItem('__fr_sheetrest'));
  const h = await page.evaluate(() => screen.height);
  expect(stored).toMatch(new RegExp('^\\d+@100\\|' + h + '$'));
});

test('outside the app (no message handler) the comment bar is left alone', async ({ ig, page }) => {
  await ig.open('/p/Abc123/comments/');
  await page.evaluate((addBar) => {
    const col = document.body.appendChild(document.createElement('main'));
    col.style.cssText = 'display:flex;flex-direction:column;height:600px';
    new Function('return ' + addBar)()(col);
  }, addBar.toString());
  await ig.runFor(1600);
  expect(await page.evaluate(() => document.querySelector('[data-fr-fit]'))).toBe(null);
});

test('bottom gap: on a phone with a home indicator the comment bar sits 23 px up, the list gets shorter', async ({ ig, page }) => {
  await ig.open('/p/Abc123/comments/', { webkit: true });
  await page.evaluate((addBar) => {
    document.documentElement.style.setProperty('--fr-sab', '34px');
    const col = document.body.appendChild(document.createElement('main'));
    col.id = 'col';
    col.style.cssText = 'position:absolute;left:0;right:0;top:0;display:flex;flex-direction:column;height:' + (innerHeight + 60) + 'px';
    const list = col.appendChild(document.createElement('div'));
    list.id = 'list';
    list.style.cssText = 'flex:1;min-height:0;overflow:auto;background:#eee';
    new Function('return ' + addBar)()(col);
  }, addBar.toString());
  await ig.runFor(1600);
  const vh = await page.evaluate(() => innerHeight);
  expect(await rect(page, 'cbar')).toEqual({ top: vh - 23 - 50, bottom: vh - 23 }); // its own 17 px margin is part of the 23
  expect((await rect(page, 'list')).bottom).toBe(vh - 23 - 50);
  await page.evaluate(() => window.__friction.setKeyboard(true, 300)); // on the keyboard: its own margin only
  await ig.runFor(300);
  expect(await rect(page, 'cbar')).toEqual({ top: vh - 17 - 50, bottom: vh - 17 });
});

test('a downward swipe closes the keyboard; a swipe up, sideways or on the text box does not', async ({ ig, page }) => {
  await ig.open('/direct/t/12345/', { webkit: true });
  await page.evaluate(() => {
    const list = document.body.appendChild(document.createElement('div'));
    list.id = 'list';
    list.style.cssText = 'position:fixed;left:0;right:0;top:0;height:500px';
    const t = document.body.appendChild(document.createElement('textarea'));
    t.id = 'msg';
    t.style.cssText = 'position:fixed;left:0;bottom:0;width:300px;height:30px';
    // Touch input isn't available here: events with a touches list, like WebKit's on the phone.
    window.swipeOn = (id, dx, dy) => {
      const el = document.getElementById(id);
      const fire = (type, x, y) => {
        const e = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(e, 'touches', { value: type === 'touchend' ? [] : [{ clientX: x, clientY: y }] });
        el.dispatchEvent(e);
      };
      fire('touchstart', 100, 100);
      for (let i = 1; i <= 4; i++) fire('touchmove', 100 + dx * i / 4, 100 + dy * i / 4);
      fire('touchend');
    };
  });
  await ig.runFor(300);
  const focused = () => page.evaluate(() => document.activeElement && document.activeElement.id);
  const focus = () => page.evaluate(() => document.getElementById('msg').focus());
  await focus();
  for (const [id, dx, dy] of [['list', 0, -80], ['list', 80, 30], ['msg', 0, 80], ['list', 0, 25]]) {
    await page.evaluate(([id, dx, dy]) => window.swipeOn(id, dx, dy), [id, dx, dy]);
    expect(await focused(), id + ' ' + dx + ',' + dy).toBe('msg');
  }
  await page.evaluate(() => window.swipeOn('list', 10, 80));
  expect(await focused()).not.toBe('msg');
  expect((await page.evaluate(() => window.__friction.logs())).join('\n')).toMatch(/keyboard closed by a downward swipe/);
});

test('page lock: on for DM threads and comments pages, off elsewhere (message to the app)', async ({ ig, page }) => {
  await ig.open('/direct/t/12345/', { webkit: true });
  await ig.runFor(1100);
  for (const [path, lock] of [['/someuser/', false], ['/reel/C0ffee/comments/', true], ['/', false]]) {
    await page.evaluate((p) => history.pushState(null, '', p), path);
    await ig.runFor(1100);
    expect((await ig.posted('page')).slice(-1), path).toEqual([{ type: 'page', lock }]);
  }
  expect((await ig.posted('page'))[0]).toEqual({ type: 'page', lock: true });
});

// Report #27 (2026-12-15): back from a post's comments (a locked page) the feed started over: the
// app still held the page at the top when Instagram restored the scroll position.
const logs = async (page) => (await page.evaluate(() => window.__friction.logs())).join('\n');
async function feedThenComments(ig, page) {
  await ig.open('/', { webkit: true });
  await page.evaluate(() => {
    const d = document.body.appendChild(document.createElement('div'));
    d.style.height = '6000px';
    scrollTo(0, 3000);
  });
  await ig.runFor(200);
  await page.evaluate(() => { history.pushState({}, '', '/p/Abc123/comments/'); scrollTo(0, 0); });
  await ig.runFor(300);
  expect(await logs(page)).toMatch(/page lock on/);
}
test('back from a post\'s comments to the feed: the feed\'s scroll position is put back (report #27)', async ({ ig, page }) => {
  await feedThenComments(ig, page);
  // Back: the app's lock (not yet released) undoes Instagram's restore, the page is at the top.
  await page.evaluate(() => { history.pushState({}, '', '/'); scrollTo(0, 0); });
  await ig.runFor(500);
  expect(await page.evaluate(() => Math.round(scrollY))).toBe(3000);
  expect(await logs(page)).toMatch(/page: back on \/, scroll position put back to 3000 \(it was 0\)/);
});
test('from a post\'s comments to another page: no scroll position is put back', async ({ ig, page }) => {
  await feedThenComments(ig, page);
  await page.evaluate(() => { history.pushState({}, '', '/explore/'); scrollTo(0, 0); });
  await ig.runFor(500);
  expect(await page.evaluate(() => Math.round(scrollY))).toBe(0);
});
test('back to the feed with a finger already down: the scroll position is left to the user', async ({ ig, page }) => {
  await feedThenComments(ig, page);
  await page.evaluate(() => {
    history.pushState({}, '', '/');
    scrollTo(0, 0);
    const e = new Event('touchstart', { bubbles: true }); // desktop WebKit has no Touch constructor
    Object.defineProperty(e, 'touches', { value: [{ clientX: 100, clientY: 400 }] });
    document.body.dispatchEvent(e);
  });
  await ig.runFor(500);
  expect(await page.evaluate(() => Math.round(scrollY))).toBe(0);
});
