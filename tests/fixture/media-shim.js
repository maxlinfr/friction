// Injected BEFORE the engine. Stands in for the browser's native media playback so the tests
// don't depend on codecs: Playwright's WebKit on Windows has no media backend at all (every
// source fails with MEDIA_ERR_SRC_NOT_SUPPORTED), and Linux builds vary.
//
// It replaces HTMLMediaElement.prototype.play / pause / paused / readyState / currentTime with a
// minimal model:
// play() flips paused to false and fires 'play'; once the element has data (readyState 4) it
// fires 'playing' and resolves. pause() fires 'pause' and rejects a still-pending play() with an
// AbortError. The engine then wraps these exactly as it wraps the native ones, so what we observe
// is the engine's real logic. Every call that reaches this layer is logged in window.__media.log
// with the element's playbackRate at that moment: a play() at rate 0 is the engine's preload
// behind a loading hold (data loads, nothing advances), any other play() is a real start.
//
// Loading: by default every element already has its data (readyState 4), so play() resolves at
// once. __media.loadIn(id, ms) makes it have none (readyState 0) until `ms` of (fake) time after
// the first play() that reaches this layer, preload or not; ms = null means never. An optional
// third argument is the readyState meanwhile (e.g. 2: the first frame, not enough to play).
//
// Playback position: currentTime is modelled too. It advances with the (fake) clock at the
// element's playbackRate while it is playing with data (readyState >= 3), resets to 0 when the
// src changes, and 'timeupdate' fires every 250 ms while it advances. Seeks are logged.
// muted stays native; writes that reach it are logged. __media.raw(id) reads the element's real
// state through the browser's own getters, below anything the engine wraps.
//
// Ways real WebKit can let a rate-0 preload move (owner report 2026-12-09, "the video keeps
// playing under the overlay"), for the engine's hold locks:
//   __media.resetOnPlay(id, { to, silent, sticky }): a play() at rate 0 sets the rate to `to`
//     (a number, or 'default' = defaultPlaybackRate, like the media load algorithm) by itself;
//     silent: its 'ratechange' never reaches the page; sticky: while that play goes on, rate-0
//     writes are ignored (iOS refusing rate 0).
//   __media.drift(id, s): the position jumps s seconds with no event at all.
//
// What this leaves UNVERIFIED (checked on-device only): that real WebKit video freezes on
// playbackRate = 0 without firing 'pause', that it keeps buffering at rate 0, and native play()
// promise/rejection semantics.
(() => {
  const MP = HTMLMediaElement.prototype;
  const paused = new WeakMap();
  const load = new WeakMap(); // el -> { rs, ms, started } while it is still loading
  const pending = new WeakMap(); // el -> [{ res, rej }] play() promises waiting for data
  const log = [];
  const idOf = (el) => el.id || '?';
  const fire = (el, type) => el.dispatchEvent(new Event(type));
  const rate = Object.getOwnPropertyDescriptor(MP, 'playbackRate');
  const defRate = Object.getOwnPropertyDescriptor(MP, 'defaultPlaybackRate');
  const mutedD = Object.getOwnPropertyDescriptor(MP, 'muted');
  const resets = {}; // id -> { to, silent, sticky } (resetOnPlay)
  const sticky = new WeakSet(); // rate-0 writes ignored while this rate-0 play goes on
  const silent = new WeakSet(); // the next 'ratechange' is swallowed
  // Position model: el -> { src, base, at, rate }. Position = base + (now - at) * rate.
  const clk = new WeakMap();
  const known = new Set();
  const running = (el) => (!el.paused && el.readyState >= 3 ? rate.get.call(el) : 0);
  function clock(el) {
    let c = clk.get(el);
    const src = el.src || '';
    if (!c || c.src !== src) { c = { src, base: 0, at: Date.now(), rate: 0 }; clk.set(el, c); }
    return c;
  }
  function fold(el) { const c = clock(el), t = Date.now(); c.base += ((t - c.at) / 1000) * c.rate; c.at = t; return c; }
  function rebase(el) { fold(el).rate = running(el); known.add(el); }
  addEventListener('ratechange', (e) => {
    if (silent.has(e.target)) { silent.delete(e.target); e.stopImmediatePropagation(); }
  }, true);
  setInterval(() => {
    for (const el of known) { const c = clk.get(el); if (c && c.rate !== 0 && el.isConnected) fire(el, 'timeupdate'); }
  }, 250);
  window.__media = {
    log,
    /** Real starts: play() calls that reached the media layer at a playbackRate other than 0. */
    plays: (id) => log.filter((e) => e.op === 'play' && e.id === id && e.rate !== 0).length,
    /** play() calls at playbackRate 0: the engine's preload behind a loading hold. */
    preloads: (id) => log.filter((e) => e.op === 'play' && e.id === id && e.rate === 0).length,
    pauses: (id) => log.filter((e) => e.op === 'pause' && e.id === id).length,
    /** playbackRate writes, optionally only those after fake time `since`. */
    rates: (id, since = -Infinity) => log.filter((e) => e.op === 'rate' && e.id === id && e.t > since).map(({ v, t }) => ({ v, t })),
    // Fault injection for the next real-start play() calls on an element, the ways real WebKit
    // can let a start fail: 'reject:<name>' rejects with a DOMException of that name (e.g.
    // AbortError when a source change interrupts playback); 'stuck' resolves but leaves the
    // element paused (playback reset under us). failPreload() does the same for rate-0 plays.
    faults: {},
    preFaults: {},
    failNext(id, how) { (this.faults[id] = this.faults[id] || []).push(how); },
    failPreload(id, how) { (this.preFaults[id] = this.preFaults[id] || []).push(how); },
    /** The browser starting a video by itself (autoplay attribute): no play() call, just 'play'. */
    autoplay(id) {
      const el = document.getElementById(id);
      paused.set(el, false);
      fire(el, 'play');
    },
    loadIn(id, ms, rs = 0) { // rs: the readyState until then (0 = no data, 2 = a frame but no more)
      const el = document.getElementById(id);
      fold(el);
      load.set(el, { rs, ms, started: false });
      rebase(el);
    },
    resetOnPlay(id, { to = 1, silent: quiet = false, sticky: stuck = false } = {}) { resets[id] = { to, silent: quiet, sticky: stuck }; },
    drift(id, sec) { fold(document.getElementById(id)).base += sec; },
    /** The element's real state, read below anything the engine wraps. */
    raw(id) {
      const el = document.getElementById(id);
      return { t: Math.round(el.currentTime * 1000) / 1000, rate: rate.get.call(el), defaultRate: defRate.get.call(el),
        muted: mutedD.get.call(el), paused: el.paused };
    },
    /** muted writes that reached the element, optionally only those after fake time `since`. */
    mutes: (id, since = -Infinity) => log.filter((e) => e.op === 'muted' && e.id === id && e.t > since).map((e) => e.v),
    seeks: (id) => log.filter((e) => e.op === 'seek' && e.id === id).map((e) => e.v),
    /** Positions at which playbackRate was written or play() called (ops 'rate' / 'play'). */
    positions: (id) => log.filter((e) => (e.op === 'rate' || e.op === 'play') && e.id === id).map((e) => e.pos),
  };
  Object.defineProperty(MP, 'paused', {
    configurable: true,
    get() { return paused.has(this) ? paused.get(this) : true; },
  });
  Object.defineProperty(MP, 'readyState', {
    configurable: true,
    get() { const l = load.get(this); return l ? l.rs : 4; },
  });
  // The element's data has arrived: like native, 'canplay' / 'canplaythrough', then 'playing'
  // and the waiting play() promises resolve if it is meant to be playing.
  function loaded(el) {
    fold(el);
    load.delete(el);
    rebase(el);
    fire(el, 'canplay');
    fire(el, 'canplaythrough');
    const ps = pending.get(el) || [];
    pending.delete(el);
    if (!el.paused) { fire(el, 'playing'); ps.forEach((p) => p.res()); }
  }
  function startLoading(el) {
    const l = load.get(el);
    if (!l || l.started) return;
    l.started = true;
    if (l.ms !== null && l.ms !== undefined && isFinite(l.ms)) setTimeout(() => { if (load.get(el) === l) loaded(el); }, l.ms);
  }
  // playbackRate stays native (so a rejected value would still fall back to pause in the
  // engine); writes are logged with the fake-clock time.
  Object.defineProperty(MP, 'playbackRate', {
    configurable: true,
    get() { return rate.get.call(this); },
    set(v) {
      if (sticky.has(this) && !this.paused && Number(v) === 0) { log.push({ op: 'rate-ignored', id: idOf(this), v: 0, t: Date.now() }); return; }
      fold(this);
      rate.set.call(this, v);
      rebase(this);
      log.push({ op: 'rate', id: idOf(this), v: rate.get.call(this), t: Date.now(), pos: this.currentTime });
    },
  });
  Object.defineProperty(MP, 'muted', {
    configurable: true,
    get() { return mutedD.get.call(this); },
    set(v) { mutedD.set.call(this, v); log.push({ op: 'muted', id: idOf(this), v: mutedD.get.call(this), t: Date.now() }); },
  });
  Object.defineProperty(MP, 'currentTime', {
    configurable: true,
    get() { const c = clock(this); return c.base + ((Date.now() - c.at) / 1000) * c.rate; },
    set(v) { fold(this).base = Number(v) || 0; rebase(this); log.push({ op: 'seek', id: idOf(this), v: Number(v) || 0, t: Date.now() }); },
  });
  MP.play = function () {
    const r = this.playbackRate;
    log.push({ op: 'play', id: idOf(this), t: Date.now(), rate: r, pos: this.currentTime });
    const q = r === 0 ? window.__media.preFaults : window.__media.faults;
    const fault = (q[idOf(this)] || []).shift();
    if (fault && fault.startsWith('reject:')) return Promise.reject(new DOMException('injected', fault.slice(7)));
    if (fault === 'stuck') { paused.set(this, true); return Promise.resolve(); }
    const was = this.paused;
    fold(this);
    paused.set(this, false);
    startLoading(this);
    const m = resets[idOf(this)];
    sticky.delete(this);
    if (m && r === 0) { // the browser putting the rate back by itself
      const to = m.to === 'default' ? defRate.get.call(this) : m.to;
      if (m.silent) silent.add(this);
      rate.set.call(this, to);
      log.push({ op: 'reset', id: idOf(this), v: rate.get.call(this), t: Date.now() });
      if (m.sticky) sticky.add(this);
    }
    rebase(this);
    const ready = this.readyState >= 3;
    // Native media events are async; a microtask keeps that without depending on timers
    // (which the tests fake with page.clock).
    if (was) queueMicrotask(() => { fire(this, 'play'); fire(this, ready ? 'playing' : 'waiting'); });
    if (ready) return Promise.resolve();
    return new Promise((res, rej) => {
      const ps = pending.get(this) || [];
      ps.push({ res, rej });
      pending.set(this, ps);
    });
  };
  MP.pause = function () {
    log.push({ op: 'pause', id: idOf(this), t: Date.now() });
    const was = this.paused;
    fold(this);
    paused.set(this, true);
    sticky.delete(this);
    rebase(this);
    const ps = pending.get(this) || [];
    pending.delete(this);
    ps.forEach((p) => p.rej(new DOMException('The play() request was interrupted by a call to pause().', 'AbortError')));
    if (!was) queueMicrotask(() => fire(this, 'pause'));
  };
})();
