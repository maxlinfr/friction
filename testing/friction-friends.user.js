// ==UserScript==
// @name         Friction
// @namespace    friction
// @version      0.2.0
// @description  Instagram quietly gets slower the longer you doomscroll. Experiment mode: each day is randomly ON or OFF.
// @match        https://www.instagram.com/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// @downloadURL  https://raw.githubusercontent.com/maxlinfr/friction/main/testing/friction-friends.user.js
// @updateURL    https://raw.githubusercontent.com/maxlinfr/friction/main/testing/friction-friends.user.js
// ==/UserScript==

// Stats: open instagram.com/#friction
window.__FRICTION_CONFIG__ = { intensity: 1.0, experiment: true, debug: false };

// Friction engine — injected at document start into instagram.com.
// Goal: make the compulsive surfaces (Reels, Explore, home feed) feel a little
// worse over a session, in ways that read as "bad wifi / clunky app", never as a nag.
// Every hook is wrapped so a failure here can never break Instagram itself.
(() => {
  if (window.__friction) return;
  // From the app (FrictionSettings.configScript()) or a userscript header. tuning: show the
  // on-device tuning panel; engine / app: version strings shown in it (may be absent).
  const CFG = Object.assign({ intensity: 1.0, debug: false, experiment: false, tuning: false, engine: '', app: '' },
    window.__FRICTION_CONFIG__ || {});
  CFG.tuning = CFG.tuning === true;
  window.__friction = { cfg: CFG };
  const now = () => Date.now();

  // Messages to the app (WKScriptMessageHandler "friction"). A no-op on desktop / userscripts.
  const post = (msg) => {
    try {
      const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.friction;
      if (h && typeof h.postMessage === 'function') h.postMessage(msg);
    } catch (_) {}
  };
  // True inside the app (the "friction" handler exists); false on desktop / userscripts.
  const hasApp = () => {
    try {
      const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.friction;
      return !!(h && typeof h.postMessage === 'function');
    } catch (_) { return false; }
  };

  // ------------------------------------------------------ experiment mode
  // With experiment: true, each calendar day is randomly ON or OFF (50/50), fixed per
  // person per day. Usage is logged on both kinds of day so they can be compared.
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} };
  const today = () => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  const fnv = (str) => { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  let deviceId = lsGet('__fr_id');
  if (!deviceId) { deviceId = Math.random().toString(36).slice(2, 8); lsSet('__fr_id', deviceId); }
  // ------------------------------------------------- tuning overrides
  // Per-device tweaks saved by the tuning panel (localStorage __fr_tune):
  //   { T: { videoStart: { full: 3000 } }, SIGMA, intensity, effects: { stall: false } }
  // Applied only while CFG.tuning is on, so turning the panel off in Settings restores the
  // defaults below. They never change the defaults in this file.
  const TUNE_KEY = '__fr_tune';
  const finite = (v) => typeof v === 'number' && isFinite(v);
  const readTune = () => {
    if (!CFG.tuning) return {};
    try { const v = JSON.parse(lsGet(TUNE_KEY)); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
    catch (_) { return {}; }
  };
  let tune = readTune();
  // Per-effect switches (tuning panel only), all on by default; the panel saves a switch only when
  // it is off.
  const EFFECTS = {};
  const EFFECT_NAMES = {
    videoStart: 'Loading hold before videos (Reels)',
    feedHold: '"Loading more" pause (requests)',
    stall: 'Mid-video buffering',
    colour: 'Colour drain',
    springBack: 'Sticky swipes (Reels)',
    dock: 'UI: Reels dock + lower tab bar',
    gap: 'UI: gap below the status bar (non-Reels)',
    appNag: 'UI: dismiss "open the app" popups',
    noBounce: 'UI: no page bounce on pages that don\'t scroll',
    doubleTap: 'UI: Reels taps like the app (tap = pause, double tap = like)',
    commentBar: 'UI: comment bar pinned like the app (in the app only)',
    soundOn: 'UI: feed and Reels videos start with sound (in the app only)',
  };
  const applyEffects = () => {
    for (const k in EFFECT_NAMES) {
      const v = tune.effects && tune.effects[k];
      EFFECTS[k] = v !== false;
    }
  };
  applyEffects();
  // UI size (tuning panel, owner 2026-12-09): Instagram's mobile site is denser than its app. A
  // scale above 100 % lays the page out narrower and zooms it to fit the screen, like Safari's
  // page zoom (aA): everything grows together, no sideways scrolling. Done through Instagram's own
  // viewport meta (width = screen width / scale, and initial/min/max-scale = scale), restored
  // exactly when the scale goes back to 100 %. Not saved = 100 %: Instagram's own size.
  const UI_SCALE = { min: 80, max: 130 };
  const uiScale = () => (finite(tune.uiScale) ? Math.min(UI_SCALE.max, Math.max(UI_SCALE.min, tune.uiScale)) : 100);
  let vpMeta = null, vpWait = null, vpObs = null;
  let satMine = ''; // the --fr-sat value the engine wrote from the app's inset (applyNativeSat)
  function applyScale() {
    try {
      const m = document.querySelector('meta[name="viewport"]');
      if (!m) { // document start: wait for Instagram's meta to be parsed
        if (!vpWait && typeof MutationObserver === 'function' && uiScale() !== 100) {
          vpWait = new MutationObserver(() => {
            try { if (document.querySelector('meta[name="viewport"]')) { vpWait.disconnect(); vpWait = null; applyScale(); } } catch (_) {}
          });
          vpWait.observe(document, { childList: true, subtree: true });
        }
        return;
      }
      if (m !== vpMeta) { vpMeta = m; if (!m.hasAttribute('data-fr-orig')) m.setAttribute('data-fr-orig', m.getAttribute('content') || ''); }
      const orig = m.getAttribute('data-fr-orig');
      const pct = uiScale();
      let want = orig;
      if (pct !== 100) {
        const k = pct / 100, parts = new Map();
        for (const p of orig.split(',')) { const [a, b] = p.split('='); if (a && a.trim()) parts.set(a.trim(), (b || '').trim()); }
        parts.set('width', String(Math.round((screen.width || innerWidth) / k)));
        for (const key of ['initial-scale', 'minimum-scale', 'maximum-scale']) parts.set(key, String(Math.round(k * 10000) / 10000));
        // A page a few px wider than its layout width made iOS zoom out to fit it (1.03 instead of
        // 1.04), leaving a white strip down the right edge (reports #21, #22).
        parts.set('shrink-to-fit', 'no');
        want = [...parts].map(([a, b]) => (b ? a + '=' + b : a)).join(', ');
      }
      if (m.getAttribute('content') !== want) {
        m.setAttribute('content', want);
        log('ui size', pct + '%', want);
      }
      // The app's inset is in screen points: at a new scale it is a different number of CSS px.
      if (satMine) { try { applyNativeSat(); syncGap(); syncReelsPanel(); } catch (_) {} }
      // Instagram could rewrite its meta later: put ours back (only while a scale is set).
      if (!vpObs && pct !== 100 && typeof MutationObserver === 'function') {
        vpObs = new MutationObserver(() => { try { if (uiScale() !== 100) applyScale(); } catch (_) {} });
        vpObs.observe(m, { attributes: true, attributeFilter: ['content'] });
      }
    } catch (_) {}
  }
  applyScale();
  const tunedIntensity = () => (finite(tune.intensity) && tune.intensity >= 0 ? tune.intensity : (Number(CFG.intensity) || 0));

  let BASE = 0, condition = 'off', M = 0, ACTIVE = false;
  // Also used live by the tuning panel. The experiment day (ON/OFF) never changes with it.
  function setIntensity(v) {
    BASE = Number(v) || 0;
    condition = CFG.experiment
      ? (fnv(deviceId + '|' + today()) % 2 ? 'on' : 'off')
      : (BASE > 0 ? 'on' : 'off');
    M = condition === 'on' ? BASE : 0;
    ACTIVE = M > 0;
  }
  setIntensity(tunedIntensity());

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // The last log lines are always kept (debug or not): the tuning panel shows them, and on the
  // phone that is the only console there is.
  const RING = [], RING_MAX = 100;
  const pad2 = (n) => String(n).padStart(2, '0');
  const log = (...a) => {
    try {
      const line = a.map(String).join(' ');
      const d = new Date();
      RING.push(pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()) + ' ' + line);
      if (RING.length > RING_MAX) RING.shift();
      if (!CFG.debug) return;
      try { window.webkit.messageHandlers.friction.postMessage(line); }
      catch (_) { console.log('%c[friction]', 'color:#c60', ...a); } // desktop browser testing
    } catch (_) {}
  };
  window.__friction.logs = () => RING.slice();

  // ---------------------------------------------------------------- surfaces
  // Only these get friction. DMs, profiles, posting, settings stay fast.
  const surface = () => {
    const p = location.pathname;
    if (p.startsWith('/reels') || p.startsWith('/reel/')) return 'reels';
    if (p.startsWith('/explore')) return 'explore';
    if (p === '/') return 'feed';
    return null;
  };

  // ----------------------------------------------------------- session clock
  // t = seconds spent on friction surfaces this session.
  // A session ends after 10 minutes away from the app.
  const STORE = '__fr_session';
  const IDLE_RESET_MS = 10 * 60 * 1000;
  // Finished sessions go to a local log: { d: day, c: 'on'|'off', s: seconds on
  // Reels/Explore/feed, r: reels watched }. Nothing leaves the device unless the
  // user copies it from the stats panel (instagram.com/#friction).
  const LOG_KEY = '__fr_log';
  const readLog = () => { try { return JSON.parse(lsGet(LOG_KEY)) || []; } catch (_) { return []; } };
  function finalize(sess) {
    if (!sess || !(sess.t >= 10)) return; // ignore sub-10-second visits
    const lg = readLog();
    lg.push({ d: sess.day || today(), c: sess.cond || condition, s: sess.t, r: sess.reels || 0 });
    while (lg.length > 1000) lg.shift();
    lsSet(LOG_KEY, JSON.stringify(lg));
  }
  const freshSession = () => ({ t: 0, last: now(), day: today(), cond: condition, reels: 0 });
  let s = (() => {
    try {
      const v = JSON.parse(lsGet(STORE));
      if (v && now() - v.last < IDLE_RESET_MS && (v.cond || condition) === condition) return v;
      if (v) finalize(v);
    } catch (_) {}
    return freshSession();
  })();
  const minutes = () => s.t / 60;

  // Testing hooks (console): __friction.setPressure(60) sets the pressure, __friction.status()
  // shows where every effect is. setMinutes only moves the session clock (logged for the stats
  // panel); it no longer drives friction.
  window.__friction.setMinutes = (m) => { s.t = m * 60; s.last = now(); return status(); };
  window.__friction.status = () => status();
  // avg*Ms: the typical delay right now, within its cap, before jitter and before its floor.
  function status() {
    const k = strength();
    return {
      surface: surface(), minutes: +minutes().toFixed(1), intensity: M, condition, experiment: !!CFG.experiment,
      pressure: +pr.p.toFixed(1), reelsTo100: +(100 / Math.max(0.01, T.pressure.reel)).toFixed(1),
      strength: +k.toFixed(3),
      avgVideoStartMs: Math.round(Math.min(T.videoStart.cap, T.videoStart.full * k) * M),
      avgFeedHoldMs: Math.round(Math.min(T.feedHold.cap, T.feedHold.full * k) * M),
      avgStallMs: Math.round(Math.min(T.stall.cap, T.stall.full * k) * M),
      secondsBetweenStalls: +(1 / stallRate()).toFixed(1),
      saturation: +(surface() ? saturationNow() : 1).toFixed(2),
      springBackChance: +springChance().toFixed(3), swipesSeen,
      scrollDecel: decelNow(),
    };
  }

  let tick = 0;
  setInterval(() => {
    try {
      if (document.visibilityState !== 'visible') return;
      if (now() - s.last > IDLE_RESET_MS) { finalize(s); s = freshSession(); }
      if (surface()) s.t += 1;
      s.last = now();
      lsSet(STORE, JSON.stringify(s));
      pressureCatchUp();
      countSeen();
      timeOnVideo();
      applyVisuals();
      syncSurfaceAttr();
      dismissAppNag();
      checkOverflow();
      try { checkSheet(); } catch (_) {}
      syncBottomGap();
      syncCommentBar();
      syncReelsPanel();
      syncBounce();
      if (++tick % 5 === 0) sendScroll(false); // heavy scroll: re-check at most every 5 s
      ensureTuneButton();
      tapSweep();
    } catch (_) {}
  }, 1000);

  // ---------------------------------------------------------------- tunables
  const SIGMA = 0.4; // jitter of every delay: lognormal, mean 1

  // All tunables in one place. Every effect is set by its value at pressure 100 (`full`, times the
  // intensity) and follows the pressure curve: nothing up to the free points. Past 100 the waits
  // (loading hold, "loading more" pause, buffering length) keep growing, up to their `cap`; how
  // often buffering comes, colour, sticky swipes and heavy scrolling stay at their 100 value.
  const T = {
    // Pressure (owner 2026-12-21; replaces the reel allowance): one score, 100 = full friction,
    // and it goes on past 100. A reel adds `reel` (2: about 50 reels reach 100), a feed video
    // `video`, a feed photo post `post`, an Explore "load more" `explore`; a long reel or video
    // adds its points again every `secondsPerReel` of playing. Nothing up to `free`, then a
    // parabola (x^shape, or an exponential) through 100 and on. While the app is closed or in the
    // background, `backPerHour` points come off.
    pressure: { reel: 2, video: 2, post: 1, explore: 2, secondsPerReel: 12, free: 10, backPerHour: 20, shape: 2, exponential: false },
    videoStart: { full: 5000, floor: 700, cap: 15000 }, // loading hold before each reel (ms)
    feedHold:   { full: 2500, floor: 300, cap: 7500 },  // "loading more" pause (ms)
    stall:      { full: 2000, floor: 450, cap: 6000, every: 8 }, // buffering (ms); at 100 one every `every` s of watching
    loadingTint: 0.25,  // darkness of the layer over a loading video (0 = clear, 1 = black)
    bufferTint: 0.18,   // darkness over a buffering (frozen) video
    springBack: { full: 0.15 },  // sticky swipes: chance a swipe springs back, at 100 %
    colour: { full: 0.75 },      // colour drain: saturation left at 100 %
    heavyScroll: { enabled: false, normal: 0.998, full: 0.985 }, // feed momentum (iOS decelerationRate)
  };
  window.__friction.T = T; // live-tweak from the console, e.g. __friction.T.videoStart.full = 3000

  // Effective values: the defaults above, plus any tuning-panel overrides. Applied here, before
  // anything reads T (every reader runs later: timers, hooks, events). Saved keys that no longer
  // exist (the minutes ramp's, the reel allowance's) are ignored.
  const DEFAULTS = JSON.parse(JSON.stringify({ T, SIGMA }));
  const P = { SIGMA };
  function mergeTunables(dst, def, over) {
    for (const k in def) {
      const d = def[k], o = over && typeof over === 'object' ? over[k] : undefined;
      if (d && typeof d === 'object') { mergeTunables(dst[k], d, o); continue; }
      if (typeof d === 'number') dst[k] = finite(o) ? o : d;
      else if (typeof d === 'boolean') dst[k] = typeof o === 'boolean' ? o : d;
    }
  }
  function applyTunables() {
    try {
      mergeTunables(T, DEFAULTS.T, tune.T);
      P.SIGMA = finite(tune.SIGMA) ? tune.SIGMA : DEFAULTS.SIGMA;
    } catch (_) {}
  }
  applyTunables();

  // ----------------------------------------------------------------- pressure
  // One score drives all friction (owner 2026-12-21; before that a reel count, before that minutes):
  //   - A reel adds T.pressure.reel once it plays on screen after its loading hold (by element and
  //     source: Instagram reuses its video elements), so one flung past while loading adds nothing,
  //     and scrolling back to one already seen adds nothing.
  //   - A feed post reaching the middle of the screen adds T.pressure.post; once a video in it plays
  //     there, it is topped up to T.pressure.video (a video post counts like a reel).
  //   - A long reel or feed video adds its points again per T.pressure.secondsPerReel of playing,
  //     but not after 2 minutes without a touch (phone put down).
  //   - An Explore "load more" adds T.pressure.explore.
  //   - Time away (app closed or in the background) takes off T.pressure.backPerHour, linearly.
  //     DMs, profiles and posting neither add nor take off. Stored in localStorage __fr_press.
  const PRESS_KEY = '__fr_press', AWAY_MS = 3000, IDLE_INPUT_MS = 2 * 60 * 1000;
  let pr = (() => {
    try {
      const v = JSON.parse(lsGet(PRESS_KEY));
      if (v && finite(v.p) && finite(v.last)) return { p: Math.max(0, v.p), last: v.last };
    } catch (_) {}
    return { p: 0, last: now() };
  })();
  const savePressure = () => lsSet(PRESS_KEY, JSON.stringify({ p: Math.round(pr.p * 1000) / 1000, last: pr.last }));
  // Time away = a gap since the last visible tick (ticks only run while the page is visible).
  function pressureCatchUp() {
    try {
      const gap = now() - pr.last;
      if (gap > AWAY_MS) {
        const before = pr.p;
        pr.p = Math.max(0, pr.p - (Math.max(0, T.pressure.backPerHour) * gap) / 3600000);
        if (before - pr.p >= 0.05) log('pressure: away', Math.round(gap / 60000), 'min,', before.toFixed(1), '->', pr.p.toFixed(1));
      }
      pr.last = now();
      savePressure();
    } catch (_) {}
  }
  pressureCatchUp();
  document.addEventListener('visibilitychange', () => { try { if (document.visibilityState === 'visible') pressureCatchUp(); } catch (_) {} });
  function addPressure(n) {
    if (!(n > 0)) return;
    pr.p += n;
    savePressure();
  }
  // 0 up to the free points, 1 at 100, a parabola (or exponential) in between, and on past 1
  // above 100 (each wait stops at its cap; the rest use strength1()).
  function strength() {
    const a = T.pressure;
    const u = Math.min(10, Math.max(0, (pr.p - a.free) / Math.max(1, 100 - a.free)));
    if (a.exponential) return (Math.exp(4 * u) - 1) / (Math.exp(4) - 1);
    return Math.pow(u, Math.max(0.1, a.shape));
  }
  const strength1 = () => Math.min(1, strength());
  function stallRate() { return (strength1() * M) / Math.max(1, T.stall.every); } // per second of watching
  function saturationNow() { return EFFECTS.colour ? Math.min(1, Math.max(0, 1 - (1 - T.colour.full) * strength1() * M)) : 1; }
  function springChance() { return EFFECTS.springBack ? Math.min(1, T.springBack.full * strength1() * M) : 0; }

  let lastInput = now();
  for (const ev of ['pointerdown', 'touchstart', 'keydown', 'wheel']) {
    addEventListener(ev, () => { lastInput = now(); }, { capture: true, passive: true });
  }
  const seen = new WeakMap(); // video -> { k: source, sec, credit, worth }; article -> { got }
  // The video being watched: a released (not held), playing video in the middle of the screen.
  // On Reels it fills most of the screen; on the feed it only has to cross the middle.
  function watchedVideo(sf) {
    let best = null, bestD = Infinity;
    const y = innerHeight / 2;
    for (const v of document.querySelectorAll('video')) {
      if (v.__frHold || v.paused || !(v.currentSrc || v.src)) continue;
      const r = v.getBoundingClientRect(), mid = (r.top + r.bottom) / 2;
      if (sf === 'reels') {
        if (r.height < innerHeight * 0.5 || mid < innerHeight * 0.25 || mid > innerHeight * 0.75) continue;
      } else if (!(r.height > 0 && r.top < y && r.bottom > y)) continue;
      const d = Math.abs(mid - y);
      if (d < bestD) { best = v; bestD = d; }
    }
    return best;
  }
  function countSeen() {
    try {
      const sf = surface();
      if (sf !== 'reels' && sf !== 'feed') return;
      if (sf === 'feed') {
        const y = innerHeight / 2;
        for (const a of document.querySelectorAll('article')) {
          if (seen.has(a)) continue;
          const r = a.getBoundingClientRect();
          if (r.height > 0 && r.top < y && r.bottom > y) { seen.set(a, { got: T.pressure.post }); addPressure(T.pressure.post); }
        }
      }
      const v = watchedVideo(sf);
      if (!v) return;
      const k = v.currentSrc || v.src;
      const e = seen.get(v);
      if (e && e.k === k) return;
      const worth = sf === 'reels' ? T.pressure.reel : T.pressure.video;
      seen.set(v, { k, sec: 0, credit: 1, worth });
      // A feed video: its post already counted as a photo post; top it up to a video.
      const a = sf === 'feed' && v.closest ? v.closest('article') : null, ae = a && seen.get(a);
      if (ae) { const more = Math.max(0, worth - ae.got); ae.got += more; addPressure(more); }
      else addPressure(worth);
    } catch (_) {}
  }
  // Each 1 s tick: the watched video's time; past the first secondsPerReel it adds again.
  function timeOnVideo() {
    try {
      const sf = surface();
      if ((sf !== 'reels' && sf !== 'feed') || now() - lastInput > IDLE_INPUT_MS) return;
      const v = watchedVideo(sf), e = v && seen.get(v);
      if (!e || e.k !== (v.currentSrc || v.src)) return;
      e.sec += 1;
      const n = Math.max(1, Math.floor(e.sec / Math.max(1, T.pressure.secondsPerReel)));
      if (n > e.credit) { addPressure((n - e.credit) * e.worth); e.credit = n; }
    } catch (_) {}
  }
  let seenT = 0;
  document.addEventListener('scroll', () => {
    try { if (!seenT) seenT = setTimeout(() => { seenT = 0; countSeen(); }, 200); } catch (_) {}
  }, { capture: true, passive: true });
  document.addEventListener('playing', () => { try { countSeen(); } catch (_) {} }, true);
  window.__friction.setPressure = (n) => {
    pr.p = Math.max(0, Number(n) || 0); pr.last = now(); savePressure();
    try { applyVisuals(); sendScroll(false); } catch (_) {}
    return status();
  };

  const gauss = () => {
    let u = 0, v = 0;
    while (!u) u = Math.random();
    while (!v) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  // A delay right now: full * intensity * strength (past 1 above pressure 100), jittered, within
  // [floor, cap]. Below its floor
  // it comes only now and then (chance mean / floor), at the floor, so the average still follows
  // the curve and nothing ever flashes up for a few ms. 0 = none.
  const delay = ({ full, floor = 0, cap }, sigma = P.SIGMA) => {
    const mean = full * M * strength();
    if (!(mean > 0)) return 0;
    const lo = floor * M, hi = cap * M;
    if (mean < lo) return Math.random() < mean / lo ? lo : 0;
    const eps = Math.exp(sigma * gauss() - (sigma * sigma) / 2);
    return Math.max(lo, Math.min(hi, mean * eps));
  };

  // ------------------------------------------------- 1. slow feed pagination
  // Hold back the requests that load *more content*, so the feed "runs out"
  // for a beat. Likes, comments, DMs etc. are never delayed.
  const FEEDISH = /feed|timeline|clips|reels|explore|discover|chaining|sectional/i;
  const API_FEED = /\/api\/v1\/(feed|clips|discover|explore)\//i;

  const nameFromBody = (body) => {
    try {
      let b = '';
      if (typeof body === 'string') b = body;
      else if (body instanceof URLSearchParams) b = body.toString();
      else if (body instanceof FormData) b = String(body.get('fb_api_req_friendly_name') || '');
      const m = b.match(/fb_api_req_friendly_name=([^&]+)/);
      return m ? decodeURIComponent(m[1]) : (b && !b.includes('=') ? b : '');
    } catch (_) { return ''; }
  };
  const nameFromHeaders = (h) => {
    try {
      if (!h) return '';
      if (h instanceof Headers) return h.get('x-fb-friendly-name') || '';
      for (const k in h) if (k.toLowerCase() === 'x-fb-friendly-name') return h[k];
    } catch (_) {}
    return '';
  };
  // A "load more" on Explore is what Explore adds to the pressure (its grid has no one item in
  // view). 0 = no pause (the free points, or a draw below the floor).
  const loadMoreHold = () => {
    try { if (surface() === 'explore') addPressure(T.pressure.explore); } catch (_) {}
    return delay(T.feedHold);
  };
  const isFeedRequest = (url, name) => {
    if (!ACTIVE || !EFFECTS.feedHold || !surface()) return false;
    if (name) return FEEDISH.test(name) && !/mutation|comment/i.test(name);
    return API_FEED.test(String(url || ''));
  };

  try {
    const origFetch = window.fetch;
    window.fetch = function (input, init) {
      const args = arguments;
      try {
        const url = typeof input === 'string' ? input : input && input.url;
        const name = nameFromHeaders(init && init.headers) || nameFromBody(init && init.body);
        if (isFeedRequest(url, name)) {
          const d = loadMoreHold();
          if (d > 0) {
            log('net hold', d | 0, name || url);
            return sleep(d).then(() => origFetch.apply(this, args));
          }
        }
      } catch (_) {}
      return origFetch.apply(this, args);
    };

    const XP = XMLHttpRequest.prototype;
    const xOpen = XP.open, xSend = XP.send, xHeader = XP.setRequestHeader;
    XP.open = function (method, url) { this.__frUrl = url; return xOpen.apply(this, arguments); };
    XP.setRequestHeader = function (k, v) {
      try { if (String(k).toLowerCase() === 'x-fb-friendly-name') this.__frName = v; } catch (_) {}
      return xHeader.apply(this, arguments);
    };
    XP.send = function (body) {
      try {
        const name = this.__frName || nameFromBody(body);
        if (isFeedRequest(this.__frUrl, name)) {
          const d = loadMoreHold();
          if (d > 0) {
            log('xhr hold', d | 0, name || this.__frUrl);
            setTimeout(() => { try { xSend.call(this, body); } catch (_) {} }, d);
            return;
          }
        }
      } catch (_) {}
      return xSend.apply(this, arguments);
    };
  } catch (_) {}

  // ------------------------------------------- spinner / loading overlay
  // A neutral activity spinner drawn with DOM APIs (no innerHTML, so it works under
  // Trusted Types CSP). Inserted right after the <video> so it covers the video but
  // sits under Instagram's own buttons/caption layers.
  const SVGNS = 'http://www.w3.org/2000/svg';
  let cssReady = false;
  function ensureCss() {
    if (cssReady) return;
    const st = document.createElement('style');
    st.textContent = '@keyframes __frspin{to{transform:rotate(360deg)}}' +
      // (Videos are never hidden: the frozen first frame under the loading overlay is the loading
      // screen, owner decision 2026-12-09. Hiding showed Instagram's thumbnail, then a blank.)
      // The "Use the app" bar above the tab bar (see hideAppBanner).
      '[data-fr-nagbar]{display:none !important}' +
      // A page that doesn't scroll itself (a DM chat, Reels) must not rubber-band as a whole (syncBounce).
      'html[data-fr-still],html[data-fr-still] body{overscroll-behavior:none !important}' +
      // The boxes around the comment bar, sized to end at the bottom line (see syncCommentBar).
      '[data-fr-fit]{height:var(--fr-fit) !important;max-height:var(--fr-fit) !important;min-height:0 !important;' +
        'flex:0 0 auto !important;box-sizing:border-box !important}' +
      // The comment bar's column keeps room under the bar for the bottom gap (see fitBar).
      '[data-fr-cpad]{padding-bottom:calc(var(--fr-pb0,0px) + var(--fr-cpad,0px)) !important}' +
      // The Reels comments sheet, moved down onto the bottom line (see placeSheet).
      '[data-fr-drop]{translate:0 var(--fr-drop,0px) !important}' +
      '[data-fr-sheet]{transition:translate .25s ease}' +
      // The sheet's clipping boxes can't scroll (see clipSheet).
      '[data-fr-clip]{overflow:clip !important}' +
      // Instagram's mute flash after a tap on a reel (see flashWatch).
      '[data-fr-noflash]{opacity:0 !important;visibility:hidden !important}';
    (document.head || document.documentElement).appendChild(st);
    cssReady = true;
  }
  try { ensureCss(); } catch (_) { document.addEventListener('DOMContentLoaded', () => { try { ensureCss(); } catch (_) {} }); }

  // For the Log, once per session: the page is wider than the screen (the cause of a strip down
  // the right edge, reports #21, #22), and the first elements sticking out.
  let overflowLogged = false;
  function checkOverflow() {
    try {
      const root = document.documentElement;
      if (overflowLogged || !document.body || !root) return;
      const w = root.clientWidth;
      if (root.scrollWidth <= w + 1) return;
      overflowLogged = true;
      const wide = [];
      for (const e of document.body.querySelectorAll('*')) {
        const r = e.getBoundingClientRect();
        if (r.right > w + 1 && r.width > 0 && r.height > 0) {
          wide.push(describeShort(e) + ' ' + JSON.stringify(rectOf(e)));
          if (wide.length >= 4) break;
        }
      }
      log('page wider than the screen:', root.scrollWidth, '>', w, wide.join(' | ') || '(no element found)');
    } catch (_) {}
  }
  // Surface-dependent UI, re-synced on every page change.
  function syncSurfaceAttr() {
    syncDock();
    syncGap();
    syncSurfaceMsg();
    syncBounce();
  }

  // ------------------------------------------ UI: Reels dock + lower tab bar
  // Not friction: styling of Instagram's own bars (owner design, 2026-12-01). Applied on every
  // day and intensity, so experiment ON/OFF days look the same. On Reels the video runs the full
  // height and the tab bar becomes a dock: black fading to clear, blurring the video behind,
  // with white icons; the reel's own caption/buttons are lifted above it. Everywhere, the tab
  // bar's home-indicator padding shrinks so the icons sit a little lower.
  // Elements are found by structure (the fixed ancestor of the Explore/Reels tab link; the fixed
  // ancestor of the main reel video), never by Instagram's generated class names. Layout from
  // the owner's phone (402x874): tab bar fixed, 50 px of icons + 34 px padding; Reels scroller
  // fixed with bottom: 79px; each reel 874 px tall with its UI in [id^="clipsoverlay"].
  // Device-independent: the tab bar's bottom padding is the phone's real home-indicator inset
  // minus `lift` (never below 0, so phones without a home indicator are unchanged), and the
  // bar's icon-row height is measured on the device (--fr-bar). Instagram already sets
  // viewport-fit=cover, so env() insets are real. --fr-sab can be overridden (tests).
  // Layout follows the page Instagram has actually drawn, not the URL. Instagram changes the URL
  // first and renders the new page a moment later (longer on slow wifi). Switching to full screen
  // at the URL change would shift the still-visible feed up under the status bar for a frame
  // before the reel replaces it. So the switch into Reels waits until the reel's UI is on screen,
  // and the switch out waits until it is gone: both happen in the mutation callback for that
  // render (a microtask, before it is painted), so the page and the layout change in one frame.
  // LAYOUT_WAIT is a fallback in case the reel UI isn't recognised.
  const LAYOUT_WAIT = 1500;
  let layoutS = null, layoutT = 0, layoutTimer = 0;
  function reelsDrawn() {
    for (const e of document.querySelectorAll('[id^="clipsoverlay"]')) {
      const r = e.getBoundingClientRect();
      if (r.height >= innerHeight * 0.5 && r.bottom > 0 && r.top < innerHeight) return true;
    }
    return false;
  }
  function layoutSurface() {
    const s = surface() || 'none';
    if (layoutS === null || !document.body || s === layoutS) { layoutT = 0; return (layoutS = s); }
    if (s === 'reels' || layoutS === 'reels') {
      if (!layoutT) {
        layoutT = now();
        clearTimeout(layoutTimer);
        layoutTimer = setTimeout(checkLayout, LAYOUT_WAIT + 10);
      }
      const ready = (s === 'reels') === reelsDrawn();
      if (!ready) {
        if (now() - layoutT < LAYOUT_WAIT) return layoutS;
        log('layout: switched to', s, 'after', LAYOUT_WAIT, 'ms without seeing the page change');
      }
    }
    layoutT = 0;
    return (layoutS = s);
  }
  // While a switch is pending: called for every DOM change and once at the fallback time.
  function checkLayout() {
    try {
      const before = layoutS;
      layoutSurface();
      if (layoutS !== before) syncSurfaceAttr();
    } catch (_) {}
  }

  const DOCK = { lift: 14, uiPad: 20 };
  let dockCss = false, tabBar = null, reelBox = null, dockSurface = null;
  function ensureDockCss() {
    if (dockCss) return;
    const R = 'html[data-fr-dock][data-fr-s="reels"] '; // the page: once the reel is drawn
    // The tab bar itself turns into the dock the moment Reels is tapped (data-fr-bar follows the URL),
    // so its fade starts with the tap, not when the reel has loaded.
    const B = 'html[data-fr-dock][data-fr-bar="reels"] ';
    const st = document.createElement('style');
    st.setAttribute('data-fr-dock-css', '');
    const D = 'html[data-fr-dock] ';
    // Fade, never snap (DESIGN.md): the dock eases in and out when entering/leaving Reels. Only
    // then (data-fr-dock-anim, ~0.4 s): a tab bar Instagram just rebuilt must restyle instantly,
    // or it would fade in from white on every tab tap.
    const A = 'html[data-fr-dock][data-fr-dock-anim] ';
    st.textContent =
      'html[data-fr-dock]{--fr-sab:env(safe-area-inset-bottom,0px);' +
        '--fr-pad:max(0px,calc(var(--fr-sab) - ' + DOCK.lift + 'px))}' +
      D + '[data-fr-tabbar]{padding-bottom:var(--fr-pad) !important}' +
      A + '[data-fr-tabbar],' + A + '[data-fr-tabbg]{transition:background-color .25s ease,border-color .25s ease}' +
      A + '[data-fr-tabbar] svg,' + A + '[data-fr-tabbar] svg *{transition:color .25s ease,fill .25s ease,stroke .25s ease}' +
      A + '[data-fr-tabbar]::before{transition:opacity .25s ease}' +
      // Entering Reels, the page behind the dock (Instagram's white page wrapper, the body) turns
      // black when the reel is drawn: fade it like the dock instead of snapping. Only on the way in;
      // leaving, the feed's background must be there at once.
      'html[data-fr-dock][data-fr-dock-anim][data-fr-s="reels"],html[data-fr-dock][data-fr-dock-anim][data-fr-s="reels"] body,' +
        'html[data-fr-dock][data-fr-dock-anim][data-fr-s="reels"] [data-fr-pagebg]{transition:background-color .25s ease}' +
      D + '[data-fr-tabbar]::before{content:"";position:absolute;left:0;right:0;bottom:0;top:-24px;z-index:-1;' +
        'pointer-events:none;opacity:0;' +
        'background:linear-gradient(to top,rgba(0,0,0,.92),rgba(0,0,0,.6) 55%,rgba(0,0,0,0));' +
        '-webkit-mask-image:linear-gradient(to top,#000 55%,transparent);mask-image:linear-gradient(to top,#000 55%,transparent)}' +
      B + '[data-fr-tabbar]::before{opacity:1;-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px)}' +
      // The scroller may carry a fixed height as well as bottom: 79px; both must go.
      R + '[data-fr-reelbox]{bottom:0 !important;height:auto !important;max-height:none !important}' +
      R + '[id^="clipsoverlay"]{padding-bottom:calc(' + DOCK.uiPad + 'px + var(--fr-bar,50px) + var(--fr-pad)) !important}' +
      // Behind the video is black, not Instagram's white page, so no gap can read as a white band.
      'html[data-fr-dock][data-fr-s="reels"],' + R + 'body{background:#000 !important}' +
      R + '[data-fr-pagebg]{background:transparent !important}' +
      B + '[data-fr-tabbar],' + B + '[data-fr-tabbg]{background:transparent !important;border-color:transparent !important;box-shadow:none !important}' +
      B + '[data-fr-tabbar] svg{color:#fff !important}' +
      B + '[data-fr-tabbar] svg [fill]:not([fill="none"]){fill:#fff !important}' +
      B + '[data-fr-tabbar] svg [stroke]:not([stroke="none"]){stroke:#fff !important}' +
      D + '[data-fr-tabbar]{transition:opacity .2s ease}' +
      // The tab bar steps aside on the search screen (report #12: it sat over the results list) and
      // while the keyboard is up (it would sit on the keyboard).
      'html[data-fr-nobar] [data-fr-tabbar],html[data-fr-kbup] [data-fr-tabbar]{opacity:0 !important;pointer-events:none !important}';
    (document.head || document.documentElement).appendChild(st);
    dockCss = true;
  }
  function fixedAncestor(e) {
    for (let n = e; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      if (getComputedStyle(n).position === 'fixed') return n;
    }
    return null;
  }
  function biggestVideo() {
    let best = null, area = 0;
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect();
      const vis = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)) * r.width;
      if (vis > area) { area = vis; best = v; }
    }
    return best;
  }
  // A full-width layer that paints a background (not a badge or avatar).
  const paintsBg = (n) => n.getBoundingClientRect().width >= innerWidth * 0.9 &&
    getComputedStyle(n).backgroundColor !== 'rgba(0, 0, 0, 0)';
  function scanBar() {
    if (!tabBar) return;
    for (const n of tabBar.querySelectorAll('div:not([data-fr-tabbg])')) if (paintsBg(n)) n.setAttribute('data-fr-tabbg', '');
    const pg = tabBar.parentElement; // Instagram's white page wrapper, seen behind the Reels dock
    if (pg && pg !== document.body && !pg.hasAttribute('data-fr-pagebg') && paintsBg(pg)) pg.setAttribute('data-fr-pagebg', '');
  }
  function syncDock(rescan) {
    try {
      const root = document.documentElement;
      if (!root) return;
      const s = layoutSurface();
      root.toggleAttribute('data-fr-dock', !!EFFECTS.dock);
      const bar = surface() || 'none';
      if (root.getAttribute('data-fr-s') !== s || root.getAttribute('data-fr-bar') !== bar) { // a page change: let the dock fade
        root.setAttribute('data-fr-dock-anim', '');
        clearTimeout(syncDock.animT);
        syncDock.animT = setTimeout(() => { try { root.removeAttribute('data-fr-dock-anim'); } catch (_) {} }, 400);
      }
      root.setAttribute('data-fr-s', s);
      root.setAttribute('data-fr-bar', bar);
      root.toggleAttribute('data-fr-nobar', /^\/explore\/search(\/|$)/.test(location.pathname));
      if (!EFFECTS.dock || !document.body) return;
      ensureDockCss();
      watchDock();
      if (!tabBar || !tabBar.isConnected) {
        tabBar = null;
        const link = document.querySelector('a[href="/explore/"], a[href="/reels/"]');
        const bar = link && fixedAncestor(link);
        // A full-width bar along the bottom: the phone layout's tab bar. (On desktop Instagram the
        // fixed ancestor is the left sidebar, which must never be restyled.)
        const br = bar && bar.getBoundingClientRect();
        if (bar && br.bottom >= innerHeight - 2 && br.width >= innerWidth * 0.9 && br.height < innerHeight / 3) {
          tabBar = bar;
          bar.setAttribute('data-fr-tabbar', '');
          rescan = true;
          // The icon row's height on this device (bar height minus its bottom padding).
          const icons = Math.round(bar.getBoundingClientRect().height - (parseFloat(getComputedStyle(bar).paddingBottom) || 0));
          if (icons > 20 && icons < 120) root.style.setProperty('--fr-bar', icons + 'px');
          log('dock: tab bar', JSON.stringify(rectOf(bar)), 'icons', icons);
        }
      }
      if (rescan) scanBar();
      if (s === 'reels' && (!reelBox || !reelBox.isConnected)) {
        reelBox = null;
        const v = biggestVideo();
        // The reel UI can be drawn before its <video>: then its own fixed ancestor is the scroller.
        const ui = document.querySelector('[id^="clipsoverlay"]');
        const box = (v && fixedAncestor(v)) || (ui && fixedAncestor(ui));
        if (box && box !== tabBar) {
          reelBox = box;
          box.setAttribute('data-fr-reelbox', '');
          log('dock: reels box', JSON.stringify(rectOf(box)));
        }
      }
      // Instagram renders a new page's elements a moment after the URL changes: look again soon.
      if (s !== dockSurface) {
        dockSurface = s;
        for (const ms of [150, 500, 1200]) setTimeout(() => { try { syncDock(true); } catch (_) {} }, ms);
      }
    } catch (_) {}
  }
  // Instagram rebuilds the tab bar on every tab tap. Re-tag it in the mutation callback (a
  // microtask, before the next paint) so it never shows a frame of its original height/colour.
  // Anything else waits at least 250 ms between checks, to stay cheap on a busy page.
  // Shared with the status-bar gap below (started by whichever of the two is on).
  let dockObs = null, lastObs = 0, obsTrail = 0;
  let panelRaf = 0; // a Reels popup check queued for the next frame (syncReelsPanel)
  // The checks a page change needs. A burst of changes inside the 250 ms window still gets one run
  // at its end (review 2026-12-14: without it, the last change of a burst, such as the comments
  // sheet opening, waited for the 1 s tick).
  function obsSync() {
    lastObs = now();
    syncDock(false);
    dismissAppNag();
    syncBottomGap();
    syncCommentBar();
    syncReelsPanel();
  }
  function watchDock() {
    if (dockObs || !document.body || typeof MutationObserver !== 'function') return;
    dockObs = new MutationObserver((ms) => {
      try {
        if (layoutT) checkLayout(); // a Reels switch waiting for the page to render
        // Gap: new nodes may be a new page's header. Look at the top edge in the next animation
        // frame (before it is painted), at most once per frame.
        if (gapOn && !gapRaf && ms.some((m) => m.addedNodes.length > 0)) gapRaf = requestAnimationFrame(gapFrame);
        // Reels: a popup opening (Share, #24) is placed in the same frame, not up to 250 ms later.
        else if (!gapOn && !panelRaf && ms.some((m) => m.addedNodes.length > 0) && FULL_SCREEN()) {
          panelRaf = requestAnimationFrame(() => { panelRaf = 0; syncReelsPanel(); });
        }
        const lost = !!tabBar && !tabBar.isConnected;
        // Only new nodes inside the bar need an immediate restyle (a badge toggling attributes
        // doesn't); cheapest checks first, stop at the first hit.
        const inBar = !!tabBar && !lost && ms.some((m) => m.addedNodes.length > 0 &&
          (m.target === tabBar || tabBar.contains(m.target)));
        if (lost || inBar) { syncDock(true); return; }
        const t = now();
        if (t - lastObs < 250) {
          if (!obsTrail) obsTrail = setTimeout(() => { obsTrail = 0; try { obsSync(); } catch (_) {} }, 250 - (t - lastObs));
          return;
        }
        obsSync();
      } catch (_) {}
    });
    dockObs.observe(document.body, { childList: true, subtree: true });
  }

  // ------------------------------------- UI: gap below the status bar (non-Reels)
  // Not friction: layout (owner design, DESIGN.md "Full screen on Reels only"). The app's web view
  // runs full-bleed, so every page would start under the status bar / Dynamic Island. On every
  // page except Reels we leave a gap of the phone's top inset: in-flow content moves down (body
  // padding), top-anchored fixed elements (headers, the Explore search bar, the DM thread's
  // full-height chat) move down, and a strip in the page's own colour fills the gap. Reels stays
  // edge to edge. Applied on every day and intensity, like the dock.
  // --fr-sat is the inset (overridable inline on <html>, like --fr-sab; tests set it). When it is
  // 0 (the build with the native top inset, desktop, userscripts) nothing is tagged or styled.
  // Fixed elements are found by structure: what sits on the top edge (elementsFromPoint at y=1)
  // and its ancestors, fixed, nearly full width. Layout from the owner's phone (402x812): feed and
  // profile header fixed [0,0,402,44]; Explore search bar fixed [0,0,402,68]; a DM thread is one
  // fixed full-height container with the composer at its bottom (so it needs top AND bottom).
  // The strip is our own element, not body::before: its height is the resolved inset, so reading
  // it tells us whether there is an inset at all, and it can't collide with a ::before of Instagram's.
  let gapCss = false, gapOn = false, gapPx = 0, gapBg = null, gapStrip = null, gapRaf = 0, gapWait = null;
  const gapTagged = new Set();
  function ensureGapCss() {
    if (gapCss) return;
    const G = 'html[data-fr-gap] ';
    const st = document.createElement('style');
    st.setAttribute('data-fr-gap-css', '');
    st.textContent =
      'html{--fr-sat:env(safe-area-inset-top,0px)}' +
      // border-box: a body with a min-height of the viewport must not become scrollable by the inset.
      G + 'body{padding-top:var(--fr-sat) !important;box-sizing:border-box !important}' +
      // A top bar (header, search bar) moves down.
      G + '[data-fr-top="top"]{top:var(--fr-sat) !important}' +
      // A small control Instagram placed inside the inset keeps its own offset, below the inset.
      G + '[data-fr-top="nudge"]{top:calc(var(--fr-top0) + var(--fr-sat)) !important}' +
      // A full-height layer (DM thread) is NOT moved or resized: Instagram sizes it itself (also for
      // the keyboard). Its content starts below the inset via a transparent top border inside its
      // own box (border-box), which also keeps Instagram's padding and its background under it.
      G + '[data-fr-top="full"]{box-sizing:border-box !important;border-top:var(--fr-sat) solid transparent !important}' +
      // A full-screen panel over Reels (no gap there): the same inset (syncReelsPanel, #24).
      '[data-fr-modaltop]{box-sizing:border-box !important;border-top:var(--fr-sat) solid transparent !important}' +
      // A DM thread's composer stays off the screen's bottom edge (syncBottomGap): the same kind of
      // border at the bottom, so the chat above it shrinks instead of being covered.
      'html[data-fr-gap][data-fr-dmgap] [data-fr-top="full"]{border-bottom:var(--fr-botgap,0px) solid transparent !important}' +
      // ...easing in and out with the keyboard rather than snapping (DESIGN.md: fade, never snap).
      G + '[data-fr-top="full"]{transition:border-bottom-width .25s ease}' +
      // z-index 11: above page content (Instagram's nav row is z 11, earlier in the DOM) and moved
      // headers (z 1), below Instagram's modal portals (z 12), so a popup's dimming covers the
      // status bar too. Hidden, not display:none, so its height (the resolved inset) can be read.
      '[data-fr-strip]{position:fixed;left:0;right:0;top:0;height:var(--fr-sat);margin:0;padding:0;border:0;' +
        'pointer-events:none;z-index:11;background:var(--fr-topbg,Canvas);visibility:hidden}' +
      G + '[data-fr-strip]{visibility:visible}';
    (document.head || document.documentElement).appendChild(st);
    gapCss = true;
  }
  const clearBg = (c) => !c || c === 'transparent' || /^rgba\(.*,\s*0(\.0+)?\)$/.test(c);
  // A fixed element inside a transformed / filtered / contained ancestor is positioned relative to
  // that ancestor, not the screen: moving it as well would move it twice. (Not <html>: a filter
  // there, the colour drain, doesn't change what fixed means.)
  function inContainer(n) {
    for (let p = n.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.transform !== 'none' || cs.filter !== 'none' || cs.perspective !== 'none' ||
        /transform|filter|perspective/.test(cs.willChange || '') || /paint|layout|strict|content/.test(cs.contain || '')) return true;
    }
    return false;
  }
  // Tags fixed elements anchored at the top edge. Once moved they are no longer at y=1, so tags
  // are never removed here; a tag only matters while html[data-fr-gap] is set.
  function scanTop() {
    if (!gapOn || !document.body || typeof document.elementsFromPoint !== 'function') return;
    const seen = new Set();
    let added = false;
    for (const fx of [0.1, 0.5, 0.9]) {
      for (const hit of document.elementsFromPoint(innerWidth * fx, 1)) {
        for (let n = hit; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
          if (seen.has(n)) break;
          seen.add(n);
          if (n.hasAttribute('data-fr-top') || getComputedStyle(n).position !== 'fixed') continue;
          if (n === tabBar || n.hasAttribute('data-fr-tabbar') || n.hasAttribute('data-fr-strip') ||
            n.style.zIndex === '2147483646' || n.closest('[data-fr-tune],[data-fr-tapui]')) continue;
          const r = n.getBoundingClientRect();
          if (r.top > 1 || r.bottom <= 1 || r.height <= 0 || r.width < innerWidth * 0.9) continue; // portals are 0x0
          if (inContainer(n)) continue;
          // Tall layers (a DM thread, Explore's search results) are padded inside, not moved: moving
          // one down would push its bottom over the tab bar. Only short bars move.
          const full = r.bottom >= innerHeight - 2 || r.height > 150;
          n.setAttribute('data-fr-top', full ? 'full' : 'top');
          gapTagged.add(n);
          added = true;
          log('gap: moved', full ? 'full-height' : 'top', n.tagName.toLowerCase(), JSON.stringify(rectOf(n)),
            'own padding-top', getComputedStyle(n).paddingTop);
        }
      }
    }
    // Small controls placed inside the inset (report #6: a shared reel's close button, 24 px at
    // top 33 px, hidden under the strip): moved down by the inset, keeping their own top.
    for (const fy of [0.4, 0.75]) {
      for (const fx of [0.075, 0.5, 0.925]) {
        for (const hit of document.elementsFromPoint(innerWidth * fx, gapPx * fy)) {
          for (let n = hit; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
            if (seen.has(n)) break;
            seen.add(n);
            if (n.hasAttribute('data-fr-top')) break;
            const cs = getComputedStyle(n);
            if (cs.position !== 'fixed') continue;
            if (n === tabBar || n.hasAttribute('data-fr-tabbar') || n.hasAttribute('data-fr-strip') ||
              n.style.zIndex === '2147483646' || n.closest('[data-fr-tune],[data-fr-tapui]')) break;
            const r = n.getBoundingClientRect();
            if (r.top <= 1 || r.top >= gapPx || r.height <= 0 || r.height > 150 || r.width >= innerWidth * 0.9) break;
            // Its own top must be inside the inset too, not just where it is drawn this frame.
            // Report #28: the activity bubble under the heart, placed by Instagram from the
            // already-moved header (top 59.62 = the inset), was caught while animating in and
            // moved down a second time, over the stories.
            const t0 = parseFloat(cs.top);
            if (!/^-?[\d.]+px$/.test(cs.top) || t0 <= 1 || t0 >= gapPx - 1 || inContainer(n)) break;
            n.style.setProperty('--fr-top0', cs.top);
            n.setAttribute('data-fr-top', 'nudge');
            gapTagged.add(n);
            log('gap: moved a control out of the inset', n.tagName.toLowerCase(), JSON.stringify(rectOf(n)), 'top', cs.top);
            break;
          }
        }
      }
    }
    if (added) syncTopBg();
  }
  function gapFrame() {
    gapRaf = 0;
    try { pruneGap(); } catch (_) {}
    try { scanTop(); } catch (_) {}
  }
  // The strip takes the page's colour (dark mode is rgb(12,16,20), not black): the top-most moved
  // element that paints a background, else the page wrapper behind the tab bar, else body / html.
  // Re-read on every sync, as the theme can change. Unset: the CSS falls back to Canvas.
  function syncTopBg() {
    let c = null;
    const live = [];
    for (const e of gapTagged) {
      if (!e.isConnected) { gapTagged.delete(e); continue; }
      const r = e.getBoundingClientRect();
      if (r.height > 0 && r.top <= gapPx + 1 && r.bottom > gapPx) live.push([e, getComputedStyle(e)]);
    }
    live.sort((a, b) => (parseInt(b[1].zIndex, 10) || 0) - (parseInt(a[1].zIndex, 10) || 0));
    for (const [, cs] of live) if (!clearBg(cs.backgroundColor)) { c = cs.backgroundColor; break; }
    if (!c) {
      for (const e of [document.querySelector('[data-fr-pagebg]'), document.body, document.documentElement]) {
        const b = e && getComputedStyle(e).backgroundColor;
        if (!clearBg(b)) { c = b; break; }
      }
    }
    if (c === gapBg) return;
    gapBg = c;
    if (c) document.documentElement.style.setProperty('--fr-topbg', c);
    else document.documentElement.style.removeProperty('--fr-topbg');
  }
  function setGap(on) {
    gapOn = on;
    document.documentElement.toggleAttribute('data-fr-gap', on);
  }
  // Reels and stories are full screen, like the native app; everything else gets the gap.
  const FULL_SCREEN = () => layoutSurface() === 'reels' || /^\/stories\//.test(location.pathname);
  // The app also tells us the inset natively (__friction.setSafeTop / CFG.safeTop), used only if
  // env(safe-area-inset-top) doesn't reach CSS. Never overrides an inline --fr-sat (tests).
  let nativeTop = finite(Number(CFG.safeTop)) ? Number(CFG.safeTop) : 0;
  window.__friction.setSafeTop = (px) => {
    try { if (finite(Number(px)) && px >= 0) { nativeTop = Number(px); if (satMine) applyNativeSat(); syncGap(); syncReelsPanel(); } } catch (_) {}
  };
  // env() didn't reach CSS: --fr-sat is the app's inset, which is in screen points, converted to
  // CSS px at the UI scale (1 CSS px is scale/100 points; device review 2026-12-14: at 104 % the
  // gap was 2.5 pt too tall, at 130 % 18 pt). Re-applied when the scale or the inset changes.
  // Never touches a --fr-sat someone else set inline (tests). Returns whether it is in charge.
  function applyNativeSat() {
    const root = document.documentElement;
    const cur = root.style.getPropertyValue('--fr-sat');
    if ((cur && cur !== satMine) || !(nativeTop > 0)) return false;
    const v = Math.round(nativeTop / (uiScale() / 100) * 100) / 100 + 'px';
    if (cur !== v) {
      root.style.setProperty('--fr-sat', v);
      log('gap: env(safe-area-inset-top) is 0, using the app\'s inset', nativeTop, 'pt =', v, 'at', uiScale() + '%');
    }
    satMine = v;
    return true;
  }
  // A tag goes when its element stops being fixed (React re-used it for something else).
  function pruneGap() {
    for (const e of gapTagged) {
      if (!e.isConnected) { gapTagged.delete(e); continue; }
      if (getComputedStyle(e).position !== 'fixed') {
        e.removeAttribute('data-fr-top');
        gapTagged.delete(e);
        log('gap: untagged (no longer fixed)', e.tagName.toLowerCase());
        continue;
      }
      // Tagged while Instagram was still rendering it (a DM thread opened for the first time is
      // short while it loads): a moved-down "bar" that has grown into a full-height layer must be
      // padded inside instead, or the whole chat sits too low and runs off the bottom. One way
      // only (never back to "top"), so a layer can't flip-flop while it resizes.
      if (e.getAttribute('data-fr-top') === 'top') {
        const r = e.getBoundingClientRect();
        if (r.height > 150 || r.bottom - gapPx >= innerHeight - 2) {
          e.setAttribute('data-fr-top', 'full');
          log('gap: re-tagged full-height (it grew)', e.tagName.toLowerCase(), JSON.stringify(rectOf(e)));
        }
      }
    }
  }
  function syncGap() {
    try {
      const root = document.documentElement;
      if (!root) return;
      if (!EFFECTS.gap || FULL_SCREEN()) { setGap(false); return; }
      if (!document.body) { // document start: catch <body> the moment it is parsed, before it paints
        if (!gapWait && typeof MutationObserver === 'function') {
          gapWait = new MutationObserver(() => {
            try { if (document.body) { gapWait.disconnect(); syncGap(); } } catch (_) {}
          });
          gapWait.observe(root, { childList: true });
        }
        return;
      }
      ensureGapCss();
      if (!gapStrip || !gapStrip.isConnected) {
        gapStrip = gapStrip || document.createElement('div');
        gapStrip.setAttribute('data-fr-strip', '');
        gapStrip.setAttribute('aria-hidden', 'true');
        document.body.appendChild(gapStrip);
      }
      gapPx = parseFloat(getComputedStyle(gapStrip).height) || 0;
      if ((gapPx <= 0 || satMine) && applyNativeSat()) gapPx = parseFloat(getComputedStyle(gapStrip).height) || 0;
      if (gapPx <= 0) { setGap(false); return; } // no top inset: nothing to do
      watchDock(); // the shared observer: schedules scanTop() when a new page renders
      setGap(true);
      pruneGap();
      scanTop(); // also right away on a page change (pushState / popstate call this)
      syncTopBg();
    } catch (_) {}
  }
  // On Reels (no gap: the video runs full screen) a full-screen panel opened over the reel (Share,
  // issue #24: white, fixed 0,0 to the bottom) put its close X under the Dynamic Island. Such a
  // panel gets the inset as a transparent top border inside its own box, like a DM thread: its
  // background still fills the status bar, its content starts below it. Only opaque, tall, fixed
  // layers at the top edge, part of a dialog, with no video (not the reel, not the see-through dimming).
  const modalTagged = new Set();
  function topInset() {
    ensureGapCss();
    const root = document.documentElement;
    if (!gapStrip || !gapStrip.isConnected) {
      gapStrip = gapStrip || document.createElement('div');
      gapStrip.setAttribute('data-fr-strip', '');
      gapStrip.setAttribute('aria-hidden', 'true');
      document.body.appendChild(gapStrip);
    }
    let px = parseFloat(getComputedStyle(gapStrip).height) || 0;
    if ((px <= 0 || satMine) && applyNativeSat()) px = parseFloat(getComputedStyle(gapStrip).height) || 0;
    return px;
  }
  const opaqueBg = (c) => !clearBg(c) && !/^rgba\(.*,\s*0?\.\d+\)$/.test(c || '');
  function isTopPanel(n) {
    if (!n.isConnected || n.closest('[data-fr-tune],[data-fr-tapui]') || n.hasAttribute('data-fr-reelbox') || n.hasAttribute('data-fr-strip')) return false;
    const cs = getComputedStyle(n);
    if (cs.position !== 'fixed' || !opaqueBg(cs.backgroundColor)) return false;
    const r = n.getBoundingClientRect();
    if (r.width < innerWidth * 0.9) return false;
    // At the top edge, or full height and placed at top 0 but still sliding up (a transform).
    const atTop = r.top <= 1 && r.bottom > 1 && r.height >= innerHeight * 0.5;
    const sliding = (parseFloat(cs.top) || 0) <= 1 && r.height >= innerHeight * 0.9 && r.top < innerHeight;
    if (!atTop && !sliding) return false;
    // A popup (part of a dialog: report #24's Share panel sits inside one, with the dialog as its
    // ancestor; others may hold one), never the reel's own layers.
    return (!!n.closest('[role="dialog"]') || !!n.querySelector('[role="dialog"]')) &&
      !n.querySelector('video,[id^="clipsoverlay"],[data-fr-reelbox]');
  }
  function syncReelsPanel() {
    try {
      const on = EFFECTS.gap && FULL_SCREEN() && !!document.body && typeof document.elementsFromPoint === 'function';
      for (const e of modalTagged) {
        if (on && isTopPanel(e)) continue;
        e.removeAttribute('data-fr-modaltop');
        modalTagged.delete(e);
      }
      if (!on || topInset() <= 0) return;
      const seen = new Set();
      for (const [fx, fy] of [[0.1, 0], [0.5, 0], [0.9, 0], [0.5, 0.92]]) { // 0.92: one sliding up from the bottom
        for (const hit of document.elementsFromPoint(innerWidth * fx, fy ? innerHeight * fy : 1)) {
          for (let n = hit; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
            if (seen.has(n)) break;
            seen.add(n);
            if (n.hasAttribute('data-fr-modaltop') || !isTopPanel(n)) continue;
            n.setAttribute('data-fr-modaltop', '');
            modalTagged.add(n);
            log('gap: full-screen panel over Reels moved below the status bar', n.tagName.toLowerCase(), JSON.stringify(rectOf(n)));
            break; // its own children are inside the border already
          }
        }
      }
    } catch (_) {}
  }

  // ------------------------------------- UI: keyboard, page lock, comment bar (app chrome)
  // Owner 2026-12-14: parts of the page that belong to the app, not the page, are handled like app
  // chrome instead of patched one layout at a time.
  // Keyboard: the app shrinks the web view above the keyboard on every page (native resize), so
  // iOS never pans the page for it (the pan misplaced the caret and carried fixed headers along).
  // The app tells us the state: __friction.setKeyboard(up, height). While it is up the tab bar
  // steps aside (it would sit on the keyboard otherwise).
  let kbUp = false;
  window.__friction.setKeyboard = (up, height) => {
    try {
      up = !!up;
      const early = kbLeaving || kbComing;
      kbLeaving = kbComing = false;
      clearTimeout(kbLeaveTimer);
      clearTimeout(kbComingTimer);
      if (up === kbUp) { if (early) { syncBottomGap(); syncCommentBar(); } return; }
      kbUp = up;
      kickSheet();
      log('keyboard (from the app):', up ? 'up, ' + Math.round(Number(height) || 0) + ' pt' : 'down');
      document.documentElement.toggleAttribute('data-fr-kbup', up);
      syncBottomGap();
      syncCommentBar();
    } catch (_) {}
  };
  const isTextBox = (t) => t instanceof Element && t.matches('textarea,input,[contenteditable="true"],[role="textbox"]') &&
    !t.closest('[data-fr-tune]');
  // The keyboard is on its way down from the moment the text box lets go of focus (a swipe, Send,
  // a tap elsewhere): the bottom gap comes back right then, not when the app's message arrives.
  // Waiting let the composer drop to the screen's edge and jump back up (owner 2026-12-14). If the
  // keyboard stays up after all, the app never says "down" and this lapses after KB_LEAVE ms.
  // The same on the way up (review 2026-12-14): the gap goes when a text box gains focus, not when
  // the app's "up" arrives (the composer rose with the view, then dropped 23 px onto the keyboard).
  // A refocus cancels a pending "leaving"; each guess lapses after KB_LEAVE ms if the app never
  // confirms it (no keyboard after all, or outside the app).
  const KB_LEAVE = 1000;
  let kbLeaving = false, kbLeaveTimer = 0, kbComing = false, kbComingTimer = 0;
  const kbResync = () => { try { syncBottomGap(); syncCommentBar(); kickSheet(); } catch (_) {} };
  document.addEventListener('focusin', (e) => {
    try {
      if (!isTextBox(e.target)) return;
      const was = kbLeaving;
      kbLeaving = false;
      clearTimeout(kbLeaveTimer);
      if (!kbUp && hasApp()) {
        kbComing = true;
        clearTimeout(kbComingTimer);
        kbComingTimer = setTimeout(() => { kbComing = false; kbResync(); }, KB_LEAVE);
      }
      if (was || kbComing) kbResync();
    } catch (_) {}
  }, true);
  document.addEventListener('focusout', (e) => {
    try {
      if (kbComing && isTextBox(e.target) && !isTextBox(e.relatedTarget)) { // left before the keyboard came
        kbComing = false;
        clearTimeout(kbComingTimer);
        kbResync();
        return;
      }
      if (!kbUp || !isTextBox(e.target) || isTextBox(e.relatedTarget)) return;
      kbLeaving = true;
      clearTimeout(kbLeaveTimer);
      kbLeaveTimer = setTimeout(() => {
        try { kbLeaving = false; syncBottomGap(); syncCommentBar(); } catch (_) {}
      }, KB_LEAVE);
      syncBottomGap();
      syncCommentBar();
    } catch (_) {}
  }, true);

  // Bottom gap (owner 2026-12-14): edge to edge, a text box at the bottom (a DM composer, the
  // comment bar) hugged the screen's bottom edge. In the app its bottom sits BOTTOM_GAP px above the
  // screen's bottom instead, on phones with a home indicator (46 px was too high in DMs; the owner
  // asked for half). Never by drawing over the page: the DM layer gets a bottom border inside its
  // own box and the comment bar's column room below the bar (see fitBar), so the chat / comment
  // list above gets shorter and the newest message stays in view. None while the keyboard is up
  // (the box sits on the keyboard). --fr-sab can be set inline on <html> (tests).
  const BOTTOM_GAP = 23;
  let sabProbe = null, botGap = -1;
  function bottomGap() {
    if ((kbUp && !kbLeaving) || kbComing || !hasApp() || !document.body) return 0;
    if (!sabProbe || !sabProbe.isConnected) {
      sabProbe = sabProbe || document.createElement('div');
      sabProbe.setAttribute('aria-hidden', 'true');
      sabProbe.style.cssText = 'position:fixed;left:0;bottom:0;width:0;margin:0;padding:0;border:0;visibility:hidden;' +
        'pointer-events:none;height:var(--fr-sab,env(safe-area-inset-bottom,0px))';
      document.body.appendChild(sabProbe);
    }
    const sab = parseFloat(getComputedStyle(sabProbe).height) || 0;
    return sab > 0 ? BOTTOM_GAP : 0;
  }
  function syncBottomGap() {
    try {
      const root = document.documentElement;
      if (!root) return;
      const g = bottomGap();
      if (g !== botGap) {
        botGap = g;
        root.style.setProperty('--fr-botgap', g + 'px');
        log('bottom gap:', g ? g + ' px' : 'none', kbLeaving ? '(keyboard going down)' : kbComing ? '(keyboard coming up)' : kbUp ? '(keyboard up)' : '');
      }
      root.toggleAttribute('data-fr-dmgap', g > 0 && !!EFFECTS.gap && location.pathname.startsWith('/direct/t/'));
    } catch (_) {}
  }

  // Page lock: a page that is one fixed screen (a DM thread, a post's comments page: their lists
  // scroll inside) never scrolls as a page. The app holds the page at the top natively, before
  // anything is drawn (the JS reset it replaces made the DM header jump on keyboard close: iOS
  // scrolled the page 37 px, the reset overshot, Log 2026-12-14).
  const LOCK_PAGE = /^\/(direct\/t\/|(p|reel)\/[^/]+\/comments\/?$)/;
  let pageLocked = false; // the app starts unlocked (and unlocks on every page load)
  // Scroll positions per page, to put back after a locked page (scrollBackTo).
  const SCROLL_BACK_MIN = 100, SCROLL_BACK_WAIT = 120, SCROLL_BACK_MS = 1500;
  const scrollMem = new Map();
  let pathNow = location.pathname, pathPrev = null, lockFrom = null, scrollBack = null;
  function syncPageLock() {
    // Also while a comments sheet is open (Reels): the page scrolled 45-373 px under it when the
    // keyboard opened and bounced back when it closed, moving the whole sheet (#19, #20).
    const lock = !!EFFECTS.noBounce && (LOCK_PAGE.test(location.pathname) || !!(cbar && cbar.sheet));
    const p = location.pathname;
    if (p !== pathNow) { pathPrev = pathNow; pathNow = p; }
    if (lock === pageLocked) return;
    pageLocked = lock;
    post({ type: 'page', lock });
    log('page lock', lock ? 'on (the page itself never scrolls)' : 'off');
    try {
      if (lock) lockFrom = LOCK_PAGE.test(p) ? pathPrev : null;
      else {
        const y = lockFrom && p === lockFrom ? scrollMem.get(p) : 0;
        lockFrom = null;
        if (y > SCROLL_BACK_MIN) scrollBackTo(p, y);
      }
    } catch (_) {}
  }
  // Back from a locked page (report #27: a post's comments, opened from the feed): Instagram
  // restores the feed's scroll position as it draws it, but the app still holds the page at the
  // top until our "unlocked" message arrives, so the restore was undone and the feed started over.
  // Each page's scroll position is remembered (never while locked); on the way back to the page
  // the locked one was opened from, it is put back if it isn't there SCROLL_BACK_WAIT ms later
  // (Instagram's own restore wins if it worked), retried each frame until SCROLL_BACK_MS, as long
  // as no finger is down.
  addEventListener('scroll', () => {
    try {
      const p = location.pathname;
      if (!pageLocked && !scrollBack && !LOCK_PAGE.test(p)) scrollMem.set(p, scrollY);
    } catch (_) {}
  }, { passive: true });
  function scrollBackTo(p, y) {
    const sb = scrollBack = { p, y, at: now(), put: 0, from: Math.round(scrollY) };
    const step = () => {
      try {
        if (scrollBack !== sb) return;
        const t = now() - sb.at;
        const end = (why) => { scrollBack = null; if (why) log('page: back on', p + ',', why); };
        if (location.pathname !== p) return end('left again before the scroll position was put back');
        if (fingers > 0) return end(sb.put ? '' : 'a finger is down, scroll position left to the user');
        if (t > SCROLL_BACK_MS) return end(sb.put ? 'scroll position ' + Math.round(scrollY) + ' (wanted ' + Math.round(y) + ')' : 'the page never got tall enough to put the scroll position back');
        if (t >= SCROLL_BACK_WAIT) {
          if (Math.abs(scrollY - y) <= 40) return end(sb.put ? 'scroll position put back to ' + Math.round(y) + ' (it was ' + sb.from + ')' : '');
          const root = document.scrollingElement || document.documentElement;
          if (root.scrollHeight - innerHeight >= y - 10) { scrollTo(0, y); sb.put++; }
        }
        requestAnimationFrame(step);
      } catch (_) { scrollBack = null; }
    };
    requestAnimationFrame(step);
  }

  // Comment bar: Instagram's own "Add a comment" bar (with its emoji row, @-suggestions, Reply and
  // Post, all still Instagram's) always ends at the bottom of what is on screen: above the tab bar
  // when the tab bar shows, above the keyboard when it is up, else at the screen's bottom. Reports
  // #3, #5, #9, #13, #14: Instagram's columns are laid out taller or shorter than the screen in our
  // edge-to-edge app, so the bar ended up cut off, or scrolled away with the page. The bar sits at
  // the bottom of a column that holds the list (the list scrolls inside it). So every tall box
  // around the bar, up to the frame it lives in (the comments sheet, or the page), is given the
  // height that makes it end at that bottom line: the bar lands on the line, the list fills the
  // rest. Not pinned with position:fixed: inside Instagram's scrolling sheet a fixed bar was
  // hit-tested but not painted on the phone (report #15: blank, yet tapping opened the keyboard).
  // Only styled, never moved in the DOM. Inside the Reels sheet only the clipping boxes grow to the
  // end of Instagram's own column (see fitBar), so the bar moves with the sheet when dragged.
  const COMMENT_BOX = /comment/i;
  const BAR_MAX_H = 200;
  let cbar = null; // { bar, box, chain, frame, placed, ok }
  const isFrame = (cs) => cs.position === 'fixed' || cs.transform !== 'none' || cs.filter !== 'none' ||
    cs.perspective !== 'none' || /transform|filter|perspective/.test(cs.willChange || '') || /paint|layout|strict|content/.test(cs.contain || '');
  function findCommentBar() {
    if (NAG_NEVER.test(location.pathname)) return null;
    for (const e of document.querySelectorAll('textarea,input[type="text"],[contenteditable="true"],[role="textbox"]')) {
      const label = String(e.getAttribute('aria-label') || '') + ' ' + String(e.getAttribute('placeholder') || '');
      if (!COMMENT_BOX.test(label) || e.closest('[data-fr-tune]') || !e.getClientRects().length) continue;
      let bar = null, frame = null;
      const chain = []; // the tall boxes around the bar, inside its frame
      for (let n = e.parentElement; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
        if (isFrame(getComputedStyle(n))) { frame = n; break; }
        const h = n.getBoundingClientRect().height;
        if (h <= BAR_MAX_H) { if (!chain.length && n.getBoundingClientRect().width >= innerWidth * 0.8) bar = n; }
        else chain.push(n);
      }
      if (!bar || !chain.length) continue;
      return { bar, box: e, chain, frame };
    }
    return null;
  }
  function unpinBar(why) {
    const c = cbar;
    cbar = null;
    if (!c) return;
    for (const n of c.chain) clearFit(n);
    clearPad(c.chain[0]);
    if (c.frame) { clearDrop(c.frame); c.frame.removeAttribute('data-fr-sheet'); }
    if (c.clipped) for (const n of c.clipped) n.removeAttribute('data-fr-clip');
    log('comment bar let go (' + why + ')');
    syncPageLock();
  }
  // While the keyboard shrinks the view, WebKit scrolls an overflow:hidden box to reveal the
  // focused text box (CI 2026-12-21: the sheet's fixed wrapper scrolled 83 px, so everything in
  // it was drawn 83 px off from where placeSheet put it). overflow:clip forbids all scrolling,
  // programmatic too (Safari 16+; the app needs iOS 17), so the sheet and the boxes around it
  // (up to, not including, <body>) get it while we manage the sheet. Only boxes that are hidden
  // on both axes: the sheet's own lists (auto / scroll) are untouched and still scroll.
  // Returns the boxes, for unpinBar to put back.
  function clipSheet(frame) {
    const boxes = [];
    for (let n = frame; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.overflowX === 'hidden' && cs.overflowY === 'hidden') { n.setAttribute('data-fr-clip', ''); boxes.push(n); }
    }
    return boxes;
  }
  function syncCommentBar() {
    try {
      if (!document.body) return;
      if (cbar && (!cbar.box.isConnected || cbar.chain.some((n) => !n.isConnected) || !cbar.chain[0].contains(cbar.box))) unpinBar('gone');
      if (!EFFECTS.commentBar || !hasApp()) { if (cbar) unpinBar('switched off'); return; }
      if (!cbar) {
        const f = findCommentBar();
        if (!f) return;
        cbar = Object.assign(f, { placed: false, sheet: !!f.frame && getComputedStyle(f.frame).position !== 'fixed' });
        if (cbar.sheet) { f.frame.setAttribute('data-fr-sheet', ''); cbar.clipped = clipSheet(f.frame); calmVideos('the comments opened'); }
        log('comment bar found:', describeShort(f.bar), JSON.stringify(rectOf(f.bar)), 'in', f.frame ? describeShort(f.frame) : 'the page',
          '; sized:', f.chain.map(describeShort).join(' < '));
        syncPageLock();
      }
      fitBar();
    } catch (_) {}
  }
  // Does the tab bar show (not hidden by us, not under a sheet)?
  function tabBarShows() {
    // Hidden by us (search, keyboard): known without reading its opacity, which fades.
    if (!tabBar || !tabBar.isConnected || kbUp || document.documentElement.hasAttribute('data-fr-nobar')) return false;
    const r = tabBar.getBoundingClientRect();
    if (r.height <= 0 || r.top >= innerHeight) return false;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(20, r.height / 2));
    return !!hit && tabBar.contains(hit);
  }
  const setFit = (n, h) => {
    h = Math.max(0, Math.round(h)) + 'px';
    if (n.style.getPropertyValue('--fr-fit') !== h) n.style.setProperty('--fr-fit', h);
    if (!n.hasAttribute('data-fr-fit')) n.setAttribute('data-fr-fit', '');
  };
  const clearFit = (n) => { if (n.hasAttribute('data-fr-fit')) { n.removeAttribute('data-fr-fit'); n.style.removeProperty('--fr-fit'); } };
  // Room under the bar for the bottom gap: a bottom padding on its column (on top of the column's
  // own), only as much as the bar doesn't already have below it. Inside a column of fixed height
  // the bar moves up and the list gets shorter; a column sized to its contents grows instead.
  const curPad = (n) => n.hasAttribute('data-fr-cpad') ? parseFloat(n.style.getPropertyValue('--fr-cpad')) || 0 : 0;
  function padBar(c, gap) {
    const col = c.chain[0];
    const room = col.getBoundingClientRect().bottom - c.bar.getBoundingClientRect().bottom - curPad(col);
    const need = Math.max(0, Math.round(gap - Math.max(0, room)));
    if (need === curPad(col)) return;
    if (!need) { clearPad(col); return; }
    if (!col.hasAttribute('data-fr-cpad')) {
      col.style.setProperty('--fr-pb0', getComputedStyle(col).paddingBottom || '0px');
      col.setAttribute('data-fr-cpad', '');
    }
    col.style.setProperty('--fr-cpad', need + 'px');
  }
  const clearPad = (n) => {
    if (!n.hasAttribute('data-fr-cpad')) return;
    n.removeAttribute('data-fr-cpad');
    n.style.removeProperty('--fr-cpad');
    n.style.removeProperty('--fr-pb0');
  };
  // Reels comments sheet placement (reports #18-#20). Instagram lays the sheet out for Safari's
  // bottom toolbar: open, its column (and the bar) ends 96 px above the screen's bottom. Nothing
  // inside it is changed; the whole sheet is moved down instead, with the CSS `translate`
  // property: it adds to Instagram's own `transform`, so Instagram's slide and drag still run, and
  // taps land where it is drawn. It goes down until its column ends on the bottom line (screen
  // bottom less the bottom gap; the keyboard's top). The amount depends only on where Instagram
  // rests the open sheet, which is learned the first time (stored) and applied the moment a sheet
  // appears, so it slides in already in place. Re-measured whenever the sheet has rested for
  // SHEET_STILL_FRAMES frames with no finger on the screen (one rect read per frame while a sheet
  // is open; nothing is written unless the amount changes), and not while the keyboard is on its
  // way. Moves a sheet up only while the keyboard is up: Instagram doesn't fit the sheet to the
  // shorter view, so its bar would sit behind the keyboard; it is raised until the bar sits on
  // the keyboard (before the page lock, iOS scrolled the whole page for that; owner 2026-12-14).
  // Moves ease (0.25 s), Instagram's own slide and drag are unaffected.
  const SHEET_REST_KEY = '__fr_sheetrest', SHEET_STILL_FRAMES = 3;
  // Stored with the scale and screen it was measured at ("top@scale|height"): CSS px change with
  // the UI scale, so a rest from another scale is not used (device review 2026-12-14).
  const restFor = () => uiScale() + '|' + (screen.height || 0);
  let sheetRest = null, sheetRestFor = '', fingers = 0;
  try {
    const [t, f] = String(localStorage.getItem(SHEET_REST_KEY) || '').split('@');
    const v = parseFloat(t);
    if (v >= 0 && f) { sheetRest = v; sheetRestFor = f; }
  } catch (_) {}
  addEventListener('touchstart', (e) => { try { fingers = e.touches ? e.touches.length : 1; } catch (_) {} }, { capture: true, passive: true });
  for (const t of ['touchend', 'touchcancel']) {
    addEventListener(t, (e) => { try { fingers = e.touches ? e.touches.length : 0; if (!fingers) kickSheet(); } catch (_) {} }, { capture: true, passive: true });
  }
  // How far our move has the sheet down right now: the computed translate, which mid-ease is the
  // eased value, not the target. Subtracting the target instead (CI 2026-12-19) read Instagram's
  // place wrong while our move was still easing in, and the sheet was pushed to the limit.
  // (Also while it eases back after the move is cleared.)
  function dropNow(f) {
    const t = getComputedStyle(f).translate;
    if (!t || t === 'none') return 0;
    const parts = t.trim().split(/\s+/);
    return parts.length > 1 ? parseFloat(parts[1]) || 0 : 0;
  }
  const clearDrop = (f) => { if (f.hasAttribute('data-fr-drop')) { f.removeAttribute('data-fr-drop'); f.style.removeProperty('--fr-drop'); } };
  function placeSheet(c, restTop) {
    const fr = c.frame.getBoundingClientRect(), col = c.chain[0].getBoundingClientRect();
    const colEnd = col.bottom - fr.top; // inside the sheet
    const room = Math.max(0, col.bottom - c.bar.getBoundingClientRect().bottom); // the bar's own space below it
    const vh = document.documentElement.clientHeight || innerHeight;
    const want = Math.round(Math.min(vh * 0.4, Math.max(kbUp ? -vh : 0, vh - Math.max(0, bottomGap() - room) - (restTop + colEnd))));
    if (want === (c.drop || 0)) return;
    c.drop = want;
    if (want) { c.frame.style.setProperty('--fr-drop', want + 'px'); c.frame.setAttribute('data-fr-drop', ''); }
    else clearDrop(c.frame);
    log('comment sheet: moved down', want, 'px (Instagram rests it at', Math.round(restTop) + ', its column ends', Math.round(colEnd), 'into it)');
  }
  // The per-frame check runs only while something may be moving the sheet: from when it appears,
  // and again after a touch ends, the keyboard changes, or the 1 s tick sees it elsewhere; it
  // stops once the sheet has rested SHEET_CALM_FRAMES frames (review 2026-12-14: no idle loop).
  const SHEET_CALM_FRAMES = 30;
  function watchSheet(c) {
    if (!c || !c.sheet) return;
    if (!c.watching) {
      c.watching = true;
      if (sheetRest !== null && sheetRestFor === restFor()) placeSheet(c, sheetRest); // at once: it slides in already in place
    }
    c.calm = 0;
    if (c.loop) return;
    c.loop = true;
    let last = null, still = 0;
    const step = () => {
      try {
        if (cbar !== c || !c.frame.isConnected) { c.loop = false; return; } // let go
        const top = c.frame.getBoundingClientRect().top - dropNow(c.frame); // where Instagram has it
        still = last !== null && Math.abs(top - last) < 0.5 ? still + 1 : 0;
        last = top;
        const vh = document.documentElement.clientHeight || innerHeight;
        const settled = still >= SHEET_STILL_FRAMES && !fingers && !kbComing && !kbLeaving;
        const p = c.placedAt;
        if (settled && top < vh / 2 && (!p || Math.abs(top - p.top) >= 1 || p.kb !== kbUp || p.gap !== bottomGap())) {
          c.placedAt = { top, kb: kbUp, gap: bottomGap() };
          if (!kbUp && (top !== sheetRest || sheetRestFor !== restFor())) {
            sheetRest = top;
            sheetRestFor = restFor();
            try { localStorage.setItem(SHEET_REST_KEY, Math.round(top) + '@' + sheetRestFor); } catch (_) {}
          }
          placeSheet(c, top);
        }
        c.calm = settled ? c.calm + 1 : 0;
        if (c.calm >= SHEET_CALM_FRAMES) { c.loop = false; return; }
      } catch (_) {}
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  const kickSheet = () => { try { if (cbar && cbar.sheet) watchSheet(cbar); } catch (_) {} };
  // The 1 s tick: has the sheet been moved since it was last placed (by Instagram, with no touch)?
  function checkSheet() {
    const c = cbar;
    if (!c || !c.sheet || c.loop || !c.placedAt) return;
    if (Math.abs(c.frame.getBoundingClientRect().top - dropNow(c.frame) - c.placedAt.top) >= 1) watchSheet(c);
  }

  function fitBar() {
    const c = cbar;
    if (!c) return;
    const col = c.chain[0]; // the column holding the list and the bar
    let line, how;
    if (c.frame && getComputedStyle(c.frame).position !== 'fixed') {
      // A sheet that slides in (the Reels comments sheet). Instagram's layout inside it is never
      // sized against the screen: shrinking its column made it open only part way (#17), growing
      // it snapped the sheet to full screen (#19, #20). Only the boxes that clip the column (they
      // end 96 px short, #13) are made to end where it ends, measured inside the sheet, so it
      // doesn't matter where the sheet is. Where the sheet sits: see placeSheet.
      clearPad(col);
      clearFit(col);
      line = col.getBoundingClientRect().bottom;
      how = '(its column)';
      if (!c.watching) watchSheet(c); // later moves: kickSheet / checkSheet
      for (const n of c.chain.slice(1)) {
        if (getComputedStyle(n).overflowY === 'visible') clearFit(n);
        else setFit(n, line - n.getBoundingClientRect().top);
      }
    } else {
      // A page (a post's comments page): the bottom line is the tab bar's top, or the bottom of the
      // layout viewport (the app resizes it above the keyboard). Boxes scroll with the page, so
      // they're measured from the page's top.
      const bar = tabBarShows();
      padBar(c, bar ? 0 : bottomGap());
      line = bar ? tabBar.getBoundingClientRect().top : (document.documentElement.clientHeight || innerHeight);
      how = bar ? '(tab bar)' : kbUp ? '(keyboard)' : '(screen bottom)';
      const scroll = scrollY || 0;
      for (const n of c.chain) setFit(n, line - (n.getBoundingClientRect().top + scroll));
      line -= scroll;
    }
    const b = c.bar.getBoundingClientRect();
    const ok = b.bottom <= line + 1 && b.bottom >= line - 60;
    if (!c.placed || ok !== c.ok) {
      c.placed = true;
      c.ok = ok;
      log('comment bar', ok ? 'placed:' : 'NOT on the line:', JSON.stringify(rectOf(c.bar)), 'line', Math.round(line), how);
    }
  }
  try { addEventListener('resize', () => { try { syncCommentBar(); } catch (_) {} }); } catch (_) {}

  // A downward swipe closes the keyboard, like iOS Messages (owner 2026-12-14; it replaces the
  // tap above the text box). Any page, while a text box has focus: one finger, mostly downward,
  // at least SWIPE_DOWN px. Not a swipe that starts on the text box itself (selecting text) or in
  // the tuning panel; a move up or sideways first cancels it. Passive: the list still scrolls.
  const SWIPE_DOWN = 40;
  let swipe = null;
  document.addEventListener('touchstart', (e) => {
    try {
      swipe = null;
      if (!e.touches || e.touches.length !== 1 || !isTextBox(document.activeElement)) return;
      const t = e.target;
      if (t instanceof Element && (document.activeElement.contains(t) || t.closest('[data-fr-tune]'))) return;
      swipe = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    } catch (_) {}
  }, { capture: true, passive: true });
  document.addEventListener('touchmove', (e) => {
    try {
      const s = swipe;
      if (!s || !e.touches || e.touches.length !== 1) { swipe = null; return; }
      const dx = e.touches[0].clientX - s.x, dy = e.touches[0].clientY - s.y;
      if (dy < -20 || Math.abs(dx) > 40) { swipe = null; return; }
      if (dy < SWIPE_DOWN || dy < Math.abs(dx) * 1.5) return;
      swipe = null;
      const a = document.activeElement;
      if (!isTextBox(a)) return;
      a.blur();
      log('keyboard closed by a downward swipe');
    } catch (_) {}
  }, { capture: true, passive: true });
  document.addEventListener('touchend', () => { swipe = null; }, { capture: true, passive: true });
  document.addEventListener('touchcancel', () => { swipe = null; }, { capture: true, passive: true });

  // For the Log: how the page moves while the keyboard opens or closes. For 1.5 s after a text box
  // gains or loses focus, one line per frame in which something changed: page scroll, visual
  // viewport (top/height), layout viewport height, the full-height chat layer and the comment bar
  // (top/height), and what is under the header spot.
  let kbTrace = 0;
  function traceKeyboard(why) {
    if (typeof requestAnimationFrame !== 'function') return;
    const id = ++kbTrace, until = now() + 1500;
    let last = '', lines = 0;
    const step = () => {
      try {
        if (id !== kbTrace) return;
        const vv = window.visualViewport || {};
        const c = document.querySelector('[data-fr-top="full"]');
        const cr = c && c.getBoundingClientRect();
        const br = cbar && cbar.bar.getBoundingClientRect();
        const h = document.elementFromPoint(innerWidth / 2, gapPx + 22);
        const s = 'scrollY ' + Math.round(scrollY) + ' vv ' + Math.round(vv.offsetTop || 0) + '/' + Math.round(vv.height || 0) +
          ' clientH ' + document.documentElement.clientHeight + (cr ? ' chat ' + Math.round(cr.top) + '/' + Math.round(cr.height) : '') +
          (br ? ' bar ' + Math.round(br.top) + '/' + Math.round(br.height) : '') +
          ' header ' + (h ? describeShort(h) + '@' + Math.round(h.getBoundingClientRect().top) : 'none') + (kbUp ? ' kb' : '');
        if (s !== last && lines < 30) { last = s; lines++; log('kb trace (' + why + '):', s); }
        if (now() < until) requestAnimationFrame(step);
      } catch (_) {}
    };
    requestAnimationFrame(step);
  }
  document.addEventListener('focusin', (e) => { try { if (isTextBox(e.target)) traceKeyboard('open'); } catch (_) {} }, true);
  document.addEventListener('focusout', (e) => { try { if (isTextBox(e.target)) traceKeyboard('close'); } catch (_) {} }, true);

  // ------------------------------------- UI: dismiss "open the app" popups
  // Instagram's web app keeps asking to switch to the native app. In a dialog/sheet whose text is
  // about the app, press its own "Not now" / close button, once per popup. English UI only.
  // Strict on purpose (DESIGN.md: never touch what matters). Only a SHORT popup (little text, few
  // buttons, no text box) whose text is about switching to the app, never on DMs or account
  // pages, and only via a "Not now"-style button: never "Cancel", which can belong to a real
  // confirmation. textContent (no forced layout); a popup is re-read only when it changes.
  const NAG_TEXT = /open (the )?(instagram )?app|use the (instagram )?app|get the (instagram )?app|switch to the (instagram )?app|open instagram|(see|watch|view) (this|more|it).{0,40}in the (instagram )?app/i;
  const NAG_CLOSE = /^(not now|no thanks|close|continue (on|in) (the )?(web|browser)|stay on (the )?(web|browser)|use (the )?web( version)?)$/i;
  const NAG_NEVER = /^\/(direct|accounts)\//;
  function dismissAppNag() {
    try {
      if (!EFFECTS.appNag || !document.body || NAG_NEVER.test(location.pathname)) return;
      for (const d of document.querySelectorAll('[role="dialog"],[role="alertdialog"],[aria-modal="true"]')) {
        if (d.__frNag || d.closest('[data-fr-tune]')) continue;
        const text = String(d.textContent || '').replace(/\s+/g, ' ').trim();
        const sig = d.childElementCount + ':' + text.length;
        if (d.__frNagSig === sig) continue; // already checked, unchanged
        d.__frNagSig = sig;
        if (text.length > 300 || !NAG_TEXT.test(text)) continue;
        if (d.querySelector('textarea,input,[contenteditable],[role="textbox"]')) continue;
        const btns = [...d.querySelectorAll('button,[role="button"],a')];
        if (btns.length > 4) continue;
        const btn = btns.find((b) => NAG_CLOSE.test(String(b.textContent || '').replace(/\s+/g, ' ').trim()) ||
          /^close$/i.test(String(b.getAttribute('aria-label') || '').trim()));
        if (!btn) continue;
        d.__frNag = true;
        btn.click();
        log('app popup dismissed via', JSON.stringify(String(btn.textContent || btn.getAttribute('aria-label') || '').trim().slice(0, 30)));
      }
    } catch (_) {}
    try { hideAppBanner(); } catch (_) {}
  }
  // Not every nag is a dialog: Instagram also shows a short fixed bar just above the tab bar whose
  // only text is "Use the app" (report 2026-12-09). Found by position (what sits just above the tab
  // bar) and its exact text; hidden, not clicked, so nothing on Instagram's side is triggered.
  const NAG_BANNER = /^(use the app|open (the )?(instagram )?app|get the (instagram )?app|open instagram|switch to the app)$/i;
  const describeShort = (n) => {
    if (!(n instanceof Element)) return String(n);
    let d = n.tagName.toLowerCase();
    const c = String(n.className && n.className.baseVal !== undefined ? n.className.baseVal : n.className || '').trim().split(/\s+/)[0];
    if (c) d += '.' + c;
    return d;
  };
  let nagMissLogged = false;
  function hideAppBanner() {
    if (!EFFECTS.appNag || !document.body || NAG_NEVER.test(location.pathname) || typeof document.elementsFromPoint !== 'function') return;
    const top = tabBar && tabBar.isConnected ? tabBar.getBoundingClientRect().top : innerHeight;
    const seen = new Set();
    for (const dy of [4, 16, 30, 50, 80]) {
      const y = top - dy;
      if (y <= 0) continue;
      for (const hit of document.elementsFromPoint(innerWidth / 2, y)) {
        const fx = fixedAncestor(hit);
        if (!fx || seen.has(fx)) continue;
        seen.add(fx);
        if (fx === tabBar || fx.hasAttribute('data-fr-nagbar') || fx.closest('[data-fr-tune],[data-fr-strip]')) continue;
        const r = fx.getBoundingClientRect();
        if (r.width < innerWidth * 0.9 || r.height > 120 || r.height <= 0) continue;
        // What it shows (innerText: no hidden labels), with a close button's own label dropped
        // (report #11: the bar read "Use the app" on screen but wasn't matched).
        const shown = String(fx.innerText || fx.textContent || '').replace(/\s+/g, ' ').trim();
        const text = shown.replace(/\s*\b(close|dismiss|not now|x|×)$/i, '');
        if (text.length > 40 || !NAG_BANNER.test(text)) {
          if (/\bapp\b/i.test(shown) && shown.length <= 60 && !nagMissLogged) {
            nagMissLogged = true;
            log('app banner candidate not matched:', JSON.stringify(shown), JSON.stringify(rectOf(fx)));
          }
          continue;
        }
        if (fx.querySelector('input,textarea,[contenteditable]')) continue;
        fx.setAttribute('data-fr-nagbar', '');
        log('app banner hidden:', JSON.stringify(text), JSON.stringify(rectOf(fx)));
        // Also press its own close button once, so Instagram dismisses it for real (owner
        // 2026-12-12: hidden only, it still flashed for a frame on each page change).
        try {
          const x = fx.querySelector('[aria-label="Close"],[aria-label="Dismiss"],[aria-label="close"]');
          const btn = x && (x.closest('button,[role="button"]') || x);
          if (btn && fx.contains(btn) && typeof btn.click === 'function') { btn.click(); log('app banner closed via its close button'); }
          else if (btn) { btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window })); log('app banner closed via its close button'); }
        } catch (_) {}
      }
    }
  }
  // Rubber-banding: on a page that doesn't scroll itself (a DM thread, Reels: Instagram scrolls an
  // inner list), dragging past the end of that list pulled the whole page along. There, the page's
  // own bounce is switched off; pages that do scroll (feed, profiles) keep the native feel.
  // clientHeight, not innerHeight: WebKit's innerHeight shrinks with the keyboard.
  function syncBounce() {
    try {
      const root = document.documentElement;
      if (!root || !document.body) return;
      const se = document.scrollingElement || root;
      // A locked page (a DM thread, even while it loads and is taller than the screen, owner
      // 2026-12-12) is always still; the app keeps it from scrolling at all (syncPageLock).
      syncPageLock();
      syncBottomGap(); // also on every page change (syncBounce runs on pushState / popstate)
      const still = !!EFFECTS.noBounce && (pageLocked || se.scrollHeight <= (root.clientHeight || innerHeight) + 2);
      if (still !== root.hasAttribute('data-fr-still')) {
        root.toggleAttribute('data-fr-still', still);
        log('page bounce', still ? 'off (the page does not scroll)' : 'on');
      }
    } catch (_) {}
  }

  // ------------------------------------- messages to the app: surface + heavy scroll
  // { type: 'surface', surface: 'reels' | 'feed' | 'explore' | 'none' } on every change (and once
  // at startup); { type: 'scroll', decel } sets the native scroll view's decelerationRate.
  // Heavy scroll: on the feed, momentum dies sooner as the session goes on, so the same flick
  // covers less ground ("heavier"). The native scroll view does the physics; JS only picks the rate.
  let lastSurfaceMsg, lastDecel = null;
  function syncSurfaceMsg() {
    try {
      const name = layoutSurface(); // the status bar follows the page on screen
      if (name === lastSurfaceMsg) return;
      lastSurfaceMsg = name;
      post({ type: 'surface', surface: name });
      sendScroll(true);
    } catch (_) {}
  }
  function decelNow() {
    try {
      const h = T.heavyScroll;
      let d = h.normal;
      if (h.enabled && ACTIVE && surface() === 'feed') d = h.normal - (h.normal - h.full) * Math.min(1, strength1() * M);
      // Never send nonsense to UIKit: >= 1 means momentum that never stops.
      return Math.round(Math.min(0.9999, Math.max(0.8, d)) * 1e6) / 1e6;
    } catch (_) { return 0.998; }
  }
  // force: send even if unchanged (surface change, page load, tuning saved).
  function sendScroll(force) {
    try {
      const d = decelNow();
      if (!force && lastDecel !== null && Math.abs(d - lastDecel) < 0.0005) return;
      log('scroll decel', d);
      lastDecel = d;
      post({ type: 'scroll', decel: d });
    } catch (_) {}
  }
  addEventListener('load', () => sendScroll(true));
  syncSurfaceAttr();
  // A hard load (app launch, reload) onto a DM thread: syncBounce (page lock, bottom gap) can only
  // run once <body> exists; without this it waited for the 1 s tick (review 2026-12-14).
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { try { syncBounce(); } catch (_) {} });
  // Back/forward cache: the app unlocks on every page commit, so the lock is sent again.
  addEventListener('pageshow', (e) => { try { if (e.persisted) { pageLocked = false; syncPageLock(); } } catch (_) {} });
  // Some injectors run before <html> exists (document.documentElement === null), so the two
  // calls above did nothing. Redo them the moment <html> is inserted, before anything renders;
  // otherwise videos wouldn't be hidden until DOMContentLoaded / the first 1 s tick.
  if (!document.documentElement) {
    try {
      const mo = new MutationObserver(() => {
        if (!document.documentElement) return;
        mo.disconnect();
        try { ensureCss(); } catch (_) {}
        syncSurfaceAttr();
      });
      mo.observe(document, { childList: true });
    } catch (_) {}
  }
  for (const fn of ['pushState', 'replaceState']) {
    try {
      const orig = history[fn];
      history[fn] = function () { const r = orig.apply(this, arguments); syncSurfaceAttr(); return r; };
    } catch (_) {}
  }
  addEventListener('popstate', syncSurfaceAttr);

  // A reused <video> that gets a new source must be hidden again until released.
  const resetOk = (e) => {
    try {
      const el = e.target;
      if (el instanceof HTMLMediaElement && released.get(el) !== srcOf(el)) el.removeAttribute('data-fr-ok');
    } catch (_) {}
  };
  document.addEventListener('emptied', resetOk, true);
  document.addEventListener('loadstart', resetOk, true);
  // Thin rotating arc: a ring with a gap, spinning smoothly, like Instagram's
  // current video loading indicator.
  function makeSpinner() {
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('viewBox', '0 0 48 48');
    svg.setAttribute('width', '36');
    svg.setAttribute('height', '36');
    svg.style.animation = '__frspin 0.8s linear infinite';
    const c = document.createElementNS(SVGNS, 'circle');
    c.setAttribute('cx', '24'); c.setAttribute('cy', '24'); c.setAttribute('r', '20');
    c.setAttribute('fill', 'none');
    c.setAttribute('stroke', '#fff');
    c.setAttribute('stroke-opacity', '0.9');
    c.setAttribute('stroke-width', '3');
    c.setAttribute('stroke-linecap', 'round');
    c.setAttribute('stroke-dasharray', '88 38'); // ~70% of the ring drawn, ~30% gap
    svg.appendChild(c);
    return svg;
  }
  // blackout=true: pure loading screen (no image). false: frozen frame, slightly dimmed.
  // The overlay is position:fixed on <body> and tracks the video's on-screen box every
  // frame. Being outside Instagram's own layers means nothing they stack over the video
  // (preview thumbnails etc.) can cover it.
  const overlays = new Set();
  function showOverlay(el, blackout) {
    try {
      hideOverlay(el);
      ensureCss();
      const host = document.body || document.documentElement;
      const o = document.createElement('div');
      o.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483646;' +
        'display:flex;align-items:center;justify-content:center;pointer-events:none;' +
        'background:rgba(0,0,0,' + (blackout ? T.loadingTint : T.bufferTint) + ')';
      o.appendChild(makeSpinner());
      host.appendChild(o);
      el.__frOverlay = o;
      el.__frClips = clipsOf(el);
      overlays.add(el);
      position(el);
      log('overlay', blackout ? 'loading' : 'buffer', 'media', JSON.stringify(mediaRect(el, el.__frClips)),
        'element', JSON.stringify(rectOf(el)), 'clips', el.__frClips.length);
      if (overlays.size === 1) requestAnimationFrame(track);
    } catch (e) { log('overlay error', e && e.message); }
  }
  function rectOf(el) {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
  }
  // Ancestors that clip the video (overflow other than visible). Looked up once per overlay;
  // their boxes are re-read every frame.
  function clipsOf(el) {
    const out = [];
    try {
      for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
        const cs = getComputedStyle(p);
        if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') out.push(p);
      }
    } catch (_) {}
    return out;
  }
  // The part of the video's picture that is actually on screen: the element box, shrunk to
  // the picture for object-fit: contain (letterboxing), then intersected with every clipping
  // ancestor and the viewport. The overlay covers exactly this and nothing of the post around it.
  function mediaRect(el, clips) {
    const r = el.getBoundingClientRect();
    let l = r.left, t = r.top, rt = r.right, b = r.bottom;
    try {
      const fit = getComputedStyle(el).objectFit;
      const vw = el.videoWidth, vh = el.videoHeight;
      if ((fit === 'contain' || fit === 'scale-down') && vw > 0 && vh > 0 && r.width > 0 && r.height > 0) {
        const k = Math.min(r.width / vw, r.height / vh);
        const w = vw * k, h = vh * k;
        l = r.left + (r.width - w) / 2; t = r.top + (r.height - h) / 2; rt = l + w; b = t + h;
      }
    } catch (_) {}
    for (const p of clips || []) {
      const c = p.getBoundingClientRect();
      l = Math.max(l, c.left); t = Math.max(t, c.top); rt = Math.min(rt, c.right); b = Math.min(b, c.bottom);
    }
    l = Math.max(l, 0); t = Math.max(t, gapOn ? gapPx : 0); rt = Math.min(rt, innerWidth); b = Math.min(b, innerHeight);
    return { x: Math.round(l), y: Math.round(t), w: Math.round(Math.max(0, rt - l)), h: Math.round(Math.max(0, b - t)) };
  }
  function position(el) {
    const o = el.__frOverlay;
    if (!o) return;
    const r = mediaRect(el, el.__frClips);
    o.style.display = r.w > 0 && r.h > 0 ? 'flex' : 'none';
    o.style.left = r.x + 'px'; o.style.top = r.y + 'px';
    o.style.width = r.w + 'px'; o.style.height = r.h + 'px';
  }
  function track() {
    for (const el of overlays) {
      try {
        if (!el.__frOverlay || !el.isConnected) { hideOverlay(el); continue; }
        position(el);
      } catch (_) {}
    }
    if (overlays.size) requestAnimationFrame(track); // never skipped by a throw above (review 2026-12-14)
  }
  function hideOverlay(el) {
    try { if (el.__frOverlay) el.__frOverlay.remove(); } catch (_) {}
    el.__frOverlay = null;
    overlays.delete(el);
  }

  // Console self-test: covers the biggest on-screen video with the loading screen for 3 s.
  window.__friction.testOverlay = () => {
    const vids = [...document.querySelectorAll('video')]
      .map((v) => [v, v.getBoundingClientRect()])
      .filter(([, r]) => r.width > 0 && r.bottom > 0 && r.top < innerHeight)
      .sort((a, b) => b[1].width * b[1].height - a[1].width * a[1].height);
    if (!vids.length) return 'no visible <video> on this page';
    const v = vids[0][0];
    showOverlay(v, true);
    setTimeout(() => hideOverlay(v), 3000);
    return { videosOnPage: document.querySelectorAll('video').length, covering: rectOf(v) };
  };

  // Layout probe (tuning panel "Layout" button, or __friction.layout()). Describes how Instagram's
  // bars and the main video are built on this device: tags, roles, labels, boxes, positioning and
  // colours of the elements at the top and bottom edge, the tab bar, the biggest video and their
  // ancestors. The owner pastes it so restyling (e.g. the Reels dock) targets real structure, not
  // guessed class names. Read-only; skips our own panel and overlays.
  function layoutProbe() {
    const ours = (e) => !!(e && e.closest && e.closest('[data-fr-tune],[data-fr-strip],[data-fr-heart],[data-fr-tapui]')) || (e && e.style && e.style.zIndex === '2147483646');
    const describe = (e) => {
      try {
        const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
        const cls = typeof e.className === 'string' ? e.className : (e.className && e.className.baseVal) || '';
        const d = { tag: e.tagName.toLowerCase(), rect: [r.left, r.top, r.width, r.height].map(Math.round), pos: cs.position };
        for (const [k, v] of [['id', e.id], ['role', e.getAttribute('role')], ['aria', e.getAttribute('aria-label')],
          ['href', e.getAttribute('href')], ['cls', cls.slice(0, 80)], ['bg', cs.backgroundColor], ['bgImg', cs.backgroundImage],
          ['pad', cs.padding], ['z', cs.zIndex], ['bottom', cs.bottom], ['top', cs.top], ['filter', cs.backdropFilter || cs.webkitBackdropFilter]]) {
          if (v && v !== 'none' && v !== 'auto' && v !== '0px' && v !== 'rgba(0, 0, 0, 0)') d[k] = v;
        }
        return d;
      } catch (_) { return { error: true }; }
    };
    const chain = (e, n) => {
      const a = [];
      while (e && e !== document.documentElement && a.length < n) { a.push(describe(e)); e = e.parentElement; }
      return a;
    };
    const at = (x, y) => (document.elementsFromPoint ? document.elementsFromPoint(x, y) : []).find((e) => !ours(e)) || null;
    const out = {
      path: location.pathname, vw: innerWidth, vh: innerHeight, dpr: devicePixelRatio,
      viewport: (document.querySelector('meta[name="viewport"]') || {}).content || null,
      surface: surface() || 'none',
    };
    try { out.atTop = chain(at(innerWidth / 2, 8), 8); } catch (_) {}
    try { out.atBottom = chain(at(innerWidth / 2, innerHeight - 6), 8); } catch (_) {}
    try { // the status-bar gap: inset, strip colour, and what was moved down
      out.gap = { on: gapOn, px: gapPx, bg: gapBg, top: [...gapTagged].filter((e) => e.isConnected).slice(0, 8)
        .map((e) => Object.assign(describe(e), { frTop: e.getAttribute('data-fr-top') })) };
    } catch (_) {}
    try {
      const link = document.querySelector('a[href="/explore/"], a[href="/reels/"], a[href^="/direct/"]');
      out.tabLink = link ? chain(link, 10) : null;
    } catch (_) {}
    try {
      const vids = [...document.querySelectorAll('video')].map((v) => [v, v.getBoundingClientRect()])
        .filter(([, r]) => r.width > 0 && r.bottom > 0 && r.top < innerHeight)
        .sort((a, b) => b[1].width * b[1].height - a[1].width * a[1].height);
      out.video = vids.length ? chain(vids[0][0], 10) : null;
    } catch (_) {}
    try {
      out.fixed = [...document.querySelectorAll('body *')].filter((e) => {
        if (ours(e)) return false;
        const p = getComputedStyle(e).position;
        return p === 'fixed' || p === 'sticky';
      }).slice(0, 20).map((e) => Object.assign(describe(e), { text: String(e.innerText || '').trim().slice(0, 60) }));
    } catch (_) {}
    try { // popups/sheets, with their text and buttons, for the "open the app" dismisser
      out.dialogs = [...document.querySelectorAll('[role="dialog"],[role="alertdialog"],[aria-modal="true"]')]
        .filter((d) => !ours(d)).slice(0, 5).map((d) => Object.assign(describe(d), {
          text: String(d.innerText || '').trim().slice(0, 160),
          buttons: [...d.querySelectorAll('button,[role="button"],a')].slice(0, 8)
            .map((b) => String(b.innerText || b.getAttribute('aria-label') || '').trim().slice(0, 30)),
        }));
    } catch (_) {}
    try { // where the page is scrolled to, and how tall it is
      const se = document.scrollingElement || document.documentElement;
      out.scroll = { x: Math.round(scrollX), y: Math.round(scrollY), docH: se ? se.scrollHeight : null };
    } catch (_) {}
    try { // text boxes (report #3: the Reels comment box ends up below the screen), and what hides them
      out.inputs = [...document.querySelectorAll('textarea,input:not([type="hidden"]),[contenteditable="true"],[role="textbox"]')]
        .filter((e) => !e.closest('[data-fr-tune]')).slice(0, 8).map((e) => {
          const r = e.getBoundingClientRect();
          const d = Object.assign(describe(e), {
            placeholder: String(e.getAttribute('placeholder') || '').slice(0, 40) || undefined,
            inView: r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth,
          });
          if (d.aria) d.aria = String(d.aria).slice(0, 40); // its aria-label
          // The nearest ancestor that clips it or hides it.
          let n = e.parentElement;
          for (let i = 0; n && n !== document.documentElement && i < 12; i++, n = n.parentElement) {
            const cs = getComputedStyle(n);
            const clip = /hidden|clip|auto|scroll/.test(cs.overflowX + ' ' + cs.overflowY);
            const hide = cs.opacity === '0' || cs.visibility === 'hidden' || cs.display === 'none';
            if (!clip && !hide) continue;
            d.clippedBy = Object.assign(describe(n), { up: i + 1, overflow: cs.overflowX + ' ' + cs.overflowY },
              hide ? { opacity: cs.opacity, visibility: cs.visibility, display: cs.display } : {});
            break;
          }
          // What is actually on top at its centre (report #5: in the page but not seen), and its
          // own look (a text colour equal to its background, or opacity 0, would hide it too).
          try {
            const top = d.inView && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            if (top && top !== e && !e.contains(top)) d.coveredBy = Object.assign(describe(top), { z: getComputedStyle(top).zIndex });
            else if (top) d.onTop = true;
            const cs = getComputedStyle(e);
            d.look = { color: cs.color, bg: cs.backgroundColor, opacity: cs.opacity, visibility: cs.visibility,
              transform: cs.transform === 'none' ? undefined : cs.transform };
            // Report #9 follow-up: everything stacked at its centre, top first, and every ancestor
            // style that could hide or clip it (the lift didn't help, so the cause is elsewhere).
            if (d.inView && typeof document.elementsFromPoint === 'function') {
              d.stack = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2).slice(0, 8).map((n) => {
                const c = getComputedStyle(n);
                return describeShort(n) + ' ' + c.position + (c.zIndex !== 'auto' ? ' z' + c.zIndex : '') +
                  (n === e ? ' <-- the box' : n.contains(e) ? ' (ancestor)' : '');
              });
            }
            d.chain = [];
            for (let n = e, i = 0; n && n !== document.documentElement && i < 20; n = n.parentElement, i++) {
              const c = getComputedStyle(n), r2 = n.getBoundingClientRect(), x = {};
              if (c.opacity !== '1') x.opacity = c.opacity;
              if (c.visibility !== 'visible') x.visibility = c.visibility;
              if (c.clipPath && c.clipPath !== 'none') x.clipPath = c.clipPath;
              const mask = c.webkitMaskImage || c.maskImage;
              if (mask && mask !== 'none') x.mask = String(mask).slice(0, 40);
              if (c.overflow !== 'visible') x.overflow = c.overflow;
              if (c.transform !== 'none') x.transform = c.transform;
              if (c.position !== 'static') x.pos = c.position;
              if (c.zIndex !== 'auto') x.z = c.zIndex;
              if (c.pointerEvents === 'none') x.pe = 'none';
              if (c.contentVisibility && c.contentVisibility !== 'visible') x.cv = c.contentVisibility;
              if (Object.keys(x).length) d.chain.push(Object.assign({ up: i, n: describeShort(n), rect: [Math.round(r2.top), Math.round(r2.bottom)] }, x));
            }
          } catch (_) {}
          return d;
        });
    } catch (_) {}
    try { // the pinned comment bar (syncCommentBar), the keyboard and the page lock
      out.chrome = { kbUp, pageLocked };
      if (cbar) {
        Object.assign(out.chrome, { bar: describe(cbar.bar), placed: cbar.placed, onLine: cbar.ok,
          frame: cbar.frame ? describe(cbar.frame) : null,
          chain: cbar.chain.map((n) => Object.assign(describe(n), { fit: n.style.getPropertyValue('--fr-fit') })) });
      }
    } catch (_) {}
    return out;
  }
  window.__friction.layout =() => { try { return layoutProbe(); } catch (e) { return { error: e && e.message }; } };

  // ------------------------------------------------ 2. delayed video start
  // Each new video shows a black loading screen with a spinner first.
  // Keyed by src because Instagram reuses <video> elements as you scroll.
  const released = new WeakMap(); // el -> src allowed to play
  // src first: el.src changes the moment Instagram swaps the source, while currentSrc keeps
  // naming the previous reel until the browser's resource selection runs. Keyed on currentSrc,
  // a reused element's new reel was taken for the old (released) one: it skipped its hold,
  // then 'loadstart' hid it again while it played, invisible.
  const srcOf = (el) => { try { return el.src || el.currentSrc || ''; } catch (_) { return ''; } };
  // Video friction (holds, stalls): Reels only (owner 2026-12-12: "I don't want to see
  // the lag on videos played in the feed for now"; feed tap-to-play removed, report #7).
  const videoSurface = () => surface() === 'reels';
  const tail = (src) => (src ? String(src).split('?')[0].slice(-32) : '(no src)');
  const onScreen = (el) => { const r = mediaRect(el, clipsOf(el)); return r.w > 0 && r.h > 0; };
  const abortError = (why) => {
    const m = 'The play() request was interrupted by ' + why + '.';
    try { return new DOMException(m, 'AbortError'); } catch (_) { const e = new Error(m); e.name = 'AbortError'; return e; }
  };
  let origPlay, origPause, holdSeq = 0;

  // ---- media property locks (owner report 2026-12-09: "it shows the overlay but the actual video
  // keeps playing"). A hold preloads at playbackRate 0; something set the rate back (Instagram's
  // player, the media load algorithm, or iOS before data arrives). So while a hold preloads an
  // element, writes to its playbackRate / defaultPlaybackRate / muted by anyone but us are
  // recorded and applied at release, not applied now. Our own writes go straight to the
  // browser's setters (rawSet / setRate). The same muted wrapper holds back Instagram's mute
  // toggle during a tap on a reel (see "Reels taps like the app"). Getters stay the browser's,
  // except muted while a write of Instagram's is held: it reads back what Instagram last set.
  const MEDIA_PROPS = {};
  try {
    for (const k of ['playbackRate', 'defaultPlaybackRate', 'muted']) {
      const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, k);
      if (d && d.get && d.set && d.configurable) MEDIA_PROPS[k] = d;
    }
  } catch (_) {}
  const rawGet = (el, k) => { const d = MEDIA_PROPS[k]; return d ? d.get.call(el) : el[k]; };
  const rawSet = (el, k, v) => { const d = MEDIA_PROPS[k]; if (d) d.set.call(el, v); else el[k] = v; };
  const setRate = (el, v) => rawSet(el, 'playbackRate', v);
  // Logs a line once per hold per key (each lock says once that it fired).
  const hlog = (h, key, ...a) => { const l = h.logged || (h.logged = {}); if (l[key]) return; l[key] = true; log('hold #' + h.id, ...a); };
  // Our own 'pause' / 'volumechange' events are hidden from Instagram: a capture listener on
  // window (the first listener any event meets) stops them, for that element only, only for
  // writes we just made (each expected event is counted when we cause it, and expires after 1 s).
  const OWN_EV_MS = 1000;
  const ownEvLogged = {};
  function ownEvent(el, type) {
    try { const m = el.__frOwnEv || (el.__frOwnEv = {}); (m[type] || (m[type] = [])).push(now()); } catch (_) {}
  }
  function ownEventUndo(el, type) { try { el.__frOwnEv[type].pop(); } catch (_) {} }
  for (const type of ['pause', 'volumechange']) {
    try {
      addEventListener(type, (e) => {
        try {
          const el = e.target, q = el && el.__frOwnEv && el.__frOwnEv[type];
          if (!q || !q.length) return;
          const t = now();
          while (q.length && t - q[0] > OWN_EV_MS) q.shift();
          if (!q.length) return;
          q.shift();
          e.stopImmediatePropagation();
          if (!ownEvLogged[type]) { ownEvLogged[type] = true; log('hid our own', type, 'event from Instagram (first this session)'); }
        } catch (_) {}
      }, true);
    } catch (_) {}
  }
  // Sets muted ourselves; the 'volumechange' it causes is hidden. Returns whether it took.
  function ourMute(el, v) {
    try {
      const before = !!rawGet(el, 'muted');
      if (before === v) return true;
      ownEvent(el, 'volumechange');
      try { rawSet(el, 'muted', v); } catch (_) {}
      if (!!rawGet(el, 'muted') !== before) return true;
      ownEventUndo(el, 'volumechange');
    } catch (_) {}
    return false;
  }
  // Writes to the rate properties while a hold preloads the element: recorded, not applied.
  function rateHook(el, k, v) {
    const h = el.__frHold;
    if (!h || !h.rateSet) return false;
    const n = Number(v);
    if (!isFinite(n)) return false; // the browser's own setter throws, as usual
    // 0 is our own value read back and written again (report #7: Instagram copies the rate it
    // reads): never a wish, or the video would be left at rate 0 after the hold.
    if (n === 0) { hlog(h, k + '0', 'preload: Instagram wrote back ' + k + '=0 (ours), ignored'); return true; }
    if (k === 'playbackRate') h.igRate = n; else h.igDefault = n;
    hlog(h, k, 'preload: Instagram set ' + k + '=' + n + ', held at 0 (applied at release)');
    return true;
  }
  // A muted write while a hold preloads the element: recorded (applied at release), not applied.
  function holdMute(el, v) {
    const h = el.__frHold;
    if (!h || !h.muteSet) return false;
    h.igMuted = v;
    hlog(h, 'muted', 'preload: Instagram set muted=' + v + ', kept muted (applied at release)');
    return true;
  }
  function mutedHook(el, v) {
    v = !!v;
    const d = el.__frDefer;
    if (d && d.replaying) { d.writes.push(v); d.landed = true; } // our replay of Instagram's tap: its write lands
    else if (!(now() < (el.__frSoundUntil || 0))) {
      if (tapDefer(el, v)) return true;
      tapMuteMiss(el, v);
    }
    return holdMute(el, v);
  }
  // For the Log: a muted write on Reels during a real touch that was NOT held back, and why
  // (once per session per reason), so a Report shows if the tap hold-back misses Instagram's mute.
  const tapMissLogged = {};
  function tapMuteMiss(el, v) {
    try {
      if (!tapOn()) return;
      const ev = window.event;
      if (!ev || !ev.isTrusted || !/^(pointer|touch|mouse|click)/.test(ev.type)) return;
      const g = tapG;
      const why = !g ? 'no tap in progress' : g.kind !== 'reel' ? 'on our pause overlay'
        : !g.reel || g.reel.video !== el ? 'not the tapped reel\'s video' : 'not a tap';
      if (tapMissLogged[why]) return;
      tapMissLogged[why] = true;
      log('tap: Instagram set muted=' + v + ' during ' + ev.type + ', not held back (' + why + ')');
    } catch (_) {}
  }
  // What Instagram reads back while one of its muted writes is held: its own last wish.
  function mutedView(el) {
    const d = el.__frDefer;
    if (d && !d.landed) return d.v;
    const h = el.__frHold;
    if (h && h.muteSet) return h.igMuted !== undefined ? h.igMuted : h.prevMuted;
    return undefined;
  }
  function wrapMediaProp(k, hook, view) {
    const d = MEDIA_PROPS[k];
    if (!d) return;
    Object.defineProperty(HTMLMediaElement.prototype, k, {
      configurable: true,
      enumerable: d.enumerable,
      get: view ? function () {
        try { const v = view(this); if (v !== undefined) return v; } catch (_) {}
        return d.get.call(this);
      } : d.get,
      set(v) {
        let held = false;
        try { held = hook(this, v); } catch (_) {}
        if (!held) d.set.call(this, v);
      },
    });
  }
  try {
    wrapMediaProp('playbackRate', (el, v) => rateHook(el, 'playbackRate', v));
    wrapMediaProp('defaultPlaybackRate', (el, v) => rateHook(el, 'defaultPlaybackRate', v));
    wrapMediaProp('muted', mutedHook, mutedView);
  } catch (_) {}

  // A hold is one play() request being delayed: { id, src, tok, timer, promise, ... }.
  // Every play() for that element during the hold gets the same promise; pause() cancels it
  // and, like native play(), rejects it with an AbortError. The old code kept handing a
  // cancelled hold's promise to the *next* play(): that hold then ended without playing and
  // resolved anyway, so Instagram believed the reel was playing and never asked again
  // (the "stuck after the loading lag until I scroll away and back" bug).
  function newHold(el, src) {
    const h = { id: ++holdSeq, src, tok: (el.__frTok = (el.__frTok || 0) + 1), timer: 0, surface: surface() };
    h.promise = new Promise((res, rej) => { h.resolve = res; h.reject = rej; });
    h.promise.catch(() => {}); // a cancelled hold must never surface as an unhandled rejection
    el.__frHold = h;
    return h;
  }
  // Start the hold's clock. A play() for the same source as a hold that was cancelled
  // (pause, then play again) resumes that hold's deadline instead of drawing a fresh delay;
  // once the deadline has passed, the video has "finished loading" and plays at once.
  function timeHold(el, h, spec, label, pre) {
    const last = el.__frLast;
    const resumed = !!(last && last.src === h.src);
    const d = resumed ? Math.max(0, last.until - now()) : (pre > 0 ? pre : delay(spec));
    h.timed = true;
    el.__frLast = { src: h.src, until: now() + d };
    log('hold #' + h.id, 'start', d | 0, 'ms', label + (resumed ? ' (resumed)' : ''), tail(h.src));
    showOverlay(el, true);
    preload(el, h);
    h.timer = setTimeout(() => fakeDone(el, h), d);
  }

  // Real loading behind the fake hold (owner report 2026-12-09, "frozen video"). Holding play()
  // used to hold the real loading too: after the fake wait the video often still had to load,
  // so the owner saw a frozen first frame for a few more seconds (fake wait + real wait). Now
  // the real play() starts with the hold, at playbackRate 0: data buffers, nothing advances, no
  // sound, and no 'pause' event ever fires (DESIGN.md principle 2; never pause() for this). The
  // video shows its frozen frame under the loading overlay (Reels). When the fake hold ends, a video that
  // can play is released at once; otherwise the same overlay simply stays until it can (or
  // REAL_LOAD_CAP_MS later, so nothing can hang). Net wait = max(fake, real), never the sum.
  // Safety net (can't be verified off the phone): if a capped wait ends with no data at all
  // (readyState < HAVE_CURRENT_DATA), this device evidently doesn't load at rate 0. Then the
  // preload is off for the rest of this page session (memory only, not saved) and every later
  // hold behaves exactly as before: the real play() at release, no waiting.
  const REAL_LOAD_CAP_MS = 8000;
  const HAVE_CURRENT_DATA = 2, HAVE_FUTURE_DATA = 3;
  let preloadOff = false;
  const canPlayNow = (el) => { try { return el.readyState >= HAVE_FUTURE_DATA; } catch (_) { return true; } };
  // Ends the preload's locks: back to where the hold started (if the video moved), then the rate,
  // the default rate and the sound, each as Instagram last asked during the hold, or as before it.
  // Every way a hold ends comes through here: release, cancel (pause), endPreload (removal,
  // leaving the surface), the cap and preloadOff (both release), a rejected preload play().
  // A source change during the hold keeps the locks (the new source preloads behind them).
  function restoreRate(el, h) {
    try { if (h.guardT) { clearInterval(h.guardT); h.guardT = 0; } } catch (_) {}
    if (h.rateSet || h.prePaused) seekBack(el, h);
    const ig = [];
    if (h.rateSet) {
      h.rateSet = false;
      if (h.igRate !== undefined) ig.push('rate ' + h.igRate);
      try { setRate(el, h.igRate > 0 ? h.igRate : (h.prevRate > 0 ? h.prevRate : 1)); } catch (_) {} // never left at 0
    }
    if (h.defaultSet) {
      h.defaultSet = false;
      if (h.igDefault !== undefined) ig.push('default rate ' + h.igDefault);
      const d = h.igDefault !== undefined ? h.igDefault : h.prevDefault;
      try { rawSet(el, 'defaultPlaybackRate', finite(d) && d > 0 ? d : 1); } catch (_) {}
    }
    if (h.muteSet) {
      h.muteSet = false;
      if (h.igMuted !== undefined) ig.push('muted ' + h.igMuted);
      ourMute(el, h.igMuted !== undefined ? h.igMuted : !!h.prevMuted);
    }
    if (ig.length) log('hold #' + h.id, 'applied what Instagram set during the hold:', ig.join(', '));
  }
  // The video moved forward during the hold (see guard): back to where the hold started.
  function seekBack(el, h) {
    try {
      if (!finite(h.t0)) return;
      const dt = el.currentTime - h.t0;
      if (!(dt > 0.01)) return;
      el.currentTime = h.t0;
      log('hold #' + h.id, 'seeked back ' + dt.toFixed(2) + ' s to where the hold started');
    } catch (_) {}
  }
  // Motion guard: the last layer. While a hold preloads an element, on 'timeupdate', 'playing',
  // 'ratechange' and every 250 ms: a rate that isn't 0 is set back to 0; if that doesn't take, or
  // the position has moved on anyway, the element is paused instead (origPause, never MP.pause,
  // and its 'pause' event hidden from Instagram). Buffered data stays; release seeks back.
  const GUARD_MOVE_S = 0.05;
  let defaultRefusedLogged = false;
  function guard(el, h, why) {
    try {
      if (el.__frHold !== h || !h.rateSet || h.prePaused) return;
      const r = rawGet(el, 'playbackRate');
      if (r !== 0) {
        try { setRate(el, 0); } catch (_) {}
        if (rawGet(el, 'playbackRate') === 0) hlog(h, 'rezero', 'preload: playbackRate was ' + r + ' (' + why + '), set back to 0');
      }
      const r2 = rawGet(el, 'playbackRate');
      const dt = el.currentTime - (finite(h.t0) ? h.t0 : 0);
      if (!(dt > GUARD_MOVE_S) && r2 === 0) return;
      h.prePaused = true;
      if (!el.paused) { ownEvent(el, 'pause'); origPause.call(el); }
      log('hold #' + h.id, 'preload: video moved at rate 0 (rate ' + r2 + ', +' + Math.max(0, dt).toFixed(2) + ' s, ' + why +
        '), paused it instead');
    } catch (_) {}
  }
  for (const type of ['timeupdate', 'playing', 'ratechange']) {
    try {
      addEventListener(type, (e) => {
        try { const el = e.target, h = el && el.__frHold; if (h && h.rateSet) guard(el, h, type); } catch (_) {}
      }, true);
    } catch (_) {}
  }
  // Starts (or, after a source change, restarts) the real play() at rate 0. If rate 0 is refused
  // or the play() is rejected, the hold carries on as before: the real play() at release.
  function preload(el, h) {
    try {
      if (preloadOff) { h.preload = false; return; } // see REAL_LOAD_CAP_MS
      const n = (h.pre = (h.pre || 0) + 1);
      if (!h.rateSet) {
        // A stall left over from the element's previous source: its rate is ours now.
        h.prevRate = el.__frStalling ? (el.__frPrevRate || 1) : (rawGet(el, 'playbackRate') || 1);
        el.__frStalling = false;
        el.__frStallPaused = false;
      }
      try { setRate(el, 0); } catch (_) {}
      if (rawGet(el, 'playbackRate') !== 0) {
        h.preload = false;
        try { setRate(el, h.prevRate || 1); } catch (_) {}
        log('hold #' + h.id, 'preload skipped: playbackRate 0 refused');
        return;
      }
      h.rateSet = true;
      h.preload = true;
      // (a) the media load algorithm resets the rate to defaultPlaybackRate: make that 0 too.
      if (!h.defaultSet) {
        try {
          h.prevDefault = rawGet(el, 'defaultPlaybackRate');
          h.defaultSet = true;
          rawSet(el, 'defaultPlaybackRate', 0);
          if (rawGet(el, 'defaultPlaybackRate') !== 0 && !defaultRefusedLogged) {
            defaultRefusedLogged = true;
            log('hold #' + h.id, 'preload: defaultPlaybackRate 0 refused');
          }
        } catch (_) {}
      }
      // (b) silence: no sound, whatever happens to the rate.
      if (!h.muteSet) {
        h.prevMuted = !!rawGet(el, 'muted');
        h.muteSet = true;
        if (!h.prevMuted) {
          if (ourMute(el, true)) hlog(h, 'mute', 'preload: muted for the hold (sound was on)');
          else hlog(h, 'mute', 'preload: muting refused');
        }
      }
      // (c) where the hold starts; the guard watches from here.
      h.prePaused = false;
      try { h.t0 = el.currentTime; } catch (_) { h.t0 = NaN; }
      if (!h.guardT) {
        h.guardT = setInterval(() => {
          try {
            if (el.__frHold !== h || !h.rateSet) { clearInterval(h.guardT); h.guardT = 0; return; }
            guard(el, h, 'poll');
          } catch (_) {}
        }, 250);
      }
      let p;
      try { p = origPlay.call(el); } catch (e) { p = Promise.reject(e); }
      Promise.resolve(p).catch((e) => {
        try {
          if (el.__frHold !== h || h.pre !== n) return; // a newer attempt, or the hold is over
          if (h.prePaused) return; // the guard paused it: expected, the hold carries on
          h.preload = false;
          restoreRate(el, h);
          log('hold #' + h.id, 'preload play() rejected', (e && e.name) + ', loading starts at release');
          if (h.real) releaseHold(el, h); // the fake hold is already over: release as before
        } catch (_) {}
      });
    } catch (_) { h.preload = false; }
  }
  // The fake hold is over. Release now if the video can play (or nothing was preloading);
  // otherwise keep the overlay and wait for the real video.
  function fakeDone(el, h) {
    try {
      if (el.__frHold !== h) return;
      if (!h.preload || preloadOff || !el.isConnected || !stillThere(h) || canPlayNow(el)) { releaseHold(el, h); return; }
      h.real = now();
      log('hold #' + h.id, 'fake done, waiting for the video (readyState ' + el.readyState + ')');
      const t0 = el.currentTime;
      const ready = (why) => {
        if (el.__frHold !== h) { stopWait(h); return; }
        log('hold #' + h.id, 'released after real load +' + Math.round(now() - h.real) + ' ms (' + why + ')');
        releaseHold(el, h);
      };
      const onEv = (e) => {
        try {
          // (A position change after the guard paused it says nothing about data having arrived.)
          if (e.type === 'timeupdate' ? !h.prePaused && el.currentTime > t0 : canPlayNow(el)) ready(e.type);
        } catch (_) {}
      };
      const evs = ['canplay', 'canplaythrough', 'playing', 'timeupdate'];
      for (const t of evs) el.addEventListener(t, onEv);
      // Removal / navigation fire no media event: look every 250 ms (also catches a missed event).
      const poll = setInterval(() => {
        try {
          if (el.__frHold !== h) { stopWait(h); return; }
          if (!el.isConnected || !stillThere(h)) { releaseHold(el, h); return; }
          if (canPlayNow(el)) ready('readyState ' + el.readyState);
        } catch (_) {}
      }, 250);
      const cap = setTimeout(() => {
        try {
          if (el.__frHold !== h) { stopWait(h); return; }
          log('hold #' + h.id, 'video still not ready ' + REAL_LOAD_CAP_MS + ' ms after the fake hold (readyState ' +
            el.readyState + '), released anyway');
          if (!preloadOff && el.readyState < HAVE_CURRENT_DATA) {
            preloadOff = true;
            log('preload: video did not load at playbackRate 0 on this device, falling back to play-at-release');
          }
          releaseHold(el, h);
        } catch (_) {}
      }, REAL_LOAD_CAP_MS);
      h.stopWait = () => {
        for (const t of evs) { try { el.removeEventListener(t, onEv); } catch (_) {} }
        clearInterval(poll);
        clearTimeout(cap);
      };
    } catch (e) {
      log('hold #' + h.id, 'wait error', e && e.message);
      releaseHold(el, h);
    }
  }
  function stopWait(h) {
    try { if (h.stopWait) { const f = h.stopWait; h.stopWait = null; f(); } } catch (_) {}
  }
  // A hold that ends without playing: the preloading play() must not carry on behind it
  // (the caller was told the play failed, so it believes the video is paused).
  function endPreload(el, h) {
    try { if (h.rateSet && !el.paused) origPause.call(el); } catch (_) {}
    restoreRate(el, h);
  }
  function cancelHold(el, why) {
    const h = el.__frHold;
    if (!h) return;
    el.__frHold = null;
    clearTimeout(h.timer);
    stopWait(h);
    restoreRate(el, h); // MP.pause has already stopped a preloading element: no sound on the way out
    hideOverlay(el);
    log('hold #' + h.id, 'cancelled:', why);
    h.reject(abortError('a call to ' + why));
  }
  // The hold is over: show the video and make sure it actually ends up playing.
  function releaseHold(el, h) {
    try {
      if (el.__frHold !== h) return;
      el.__frHold = null;
      clearTimeout(h.timer);
      stopWait(h);
      if (!el.isConnected) {
        endPreload(el, h);
        hideOverlay(el);
        log('hold #' + h.id, 'ended: element removed, not played');
        h.reject(abortError('removal of the video'));
        return;
      }
      // Instagram is a SPA: the element can outlive a navigation. A hold started on one surface
      // never plays on another (e.g. a hold ending after a jump to DMs).
      if (!stillThere(h)) {
        endPreload(el, h);
        hideOverlay(el);
        log('hold #' + h.id, 'ended: left the', h.surface, 'surface (now', (surface() || 'none') + '), not played');
        h.reject(abortError('leaving the page'));
        return;
      }
      const src = srcOf(el);
      released.set(el, src);
      restoreRate(el, h);
      el.setAttribute('data-fr-ok', '');
      hideOverlay(el);
      const where = onScreen(el) ? 'on screen' : 'off screen';
      const current = () => el.__frTok === h.tok && el.isConnected && stillThere(h);
      Promise.resolve()
        .then(() => origPlay.call(el))
        .catch((e) => { // one retry: e.g. an AbortError because the source was still attaching
          if (!current()) throw e;
          log('hold #' + h.id, 'play() rejected', (e && e.name) + ', retrying');
          return sleep(150).then(() => { if (!current()) throw e; return origPlay.call(el); });
        })
        .then(() => {
          log('hold #' + h.id, 'released: playing,', where);
          h.resolve();
          countReel(el);
          scheduleStall(el);
          watchdog(el, h, src);
        }, (e) => {
          log('hold #' + h.id, 'released: play() failed', e && e.name);
          // The caller is told it failed: a preloaded element must not play on behind its back.
          try { if (current() && !el.paused) origPause.call(el); } catch (_) {}
          h.reject(e);
        });
    } catch (e) {
      log('hold #' + h.id, 'release error', e && e.message);
      try { restoreRate(el, h); el.setAttribute('data-fr-ok', ''); hideOverlay(el); h.resolve(origPlay.call(el)); } catch (_) {}
    }
  }
  // Video friction still applies, on the surface the hold started on.
  const stillThere = (h) => ACTIVE && videoSurface() && surface() === h.surface;
  // 1 s after a release, a video nobody paused must be playing. If it isn't (playback was
  // reset under us, or play() resolved without starting), start it once more.
  function watchdog(el, h, src) {
    setTimeout(() => {
      try {
        if (el.__frTok !== h.tok || !el.isConnected || !el.paused || el.ended || srcOf(el) !== src || !stillThere(h)) return;
        log('hold #' + h.id, 'still paused 1 s after release -> play()');
        Promise.resolve(origPlay.call(el)).catch((e) => log('hold #' + h.id, 'watchdog play() rejected', e && e.name));
      } catch (_) {}
    }, 1000);
  }

  try {
    const MP = HTMLMediaElement.prototype;
    origPlay = MP.play;
    origPause = MP.pause;

    MP.pause = function () {
      let done = false, r;
      try {
        this.__frTok = (this.__frTok || 0) + 1; // cancels any pending hold / stall
        clearTimeout(this.__frStallT);
        this.__frStallPaused = false; // never auto-resume a video the user paused
        endStall(this);
        // A preloading element stops first, then gets its rate and sound back (never a moment
        // of sound at the restored rate on the way to a pause).
        const h = this.__frHold;
        if (h && (h.rateSet || h.muteSet)) { r = origPause.apply(this, arguments); done = true; }
        cancelHold(this, 'pause()');
        hideOverlay(this);
      } catch (_) {}
      return done ? r : origPause.apply(this, arguments);
    };

    MP.play = function () {
      const el = this;
      try {
        // Paused by the user's tap (Reels taps): Instagram's play() waits for the user's resume.
        const up = el.__frUP;
        if (up) {
          if (up.src === srcOf(el) && el.isConnected) {
            if (!up.held) { up.held = true; log('tap: kept paused (Instagram asked to play)'); }
            const w = new Promise((res, rej) => up.waits.push({ res, rej }));
            w.catch(() => {}); // never an unhandled rejection of ours
            return w;
          }
          clearUserPause(el, 'new source');
        }
        if (!ACTIVE || !videoSurface()) { el.setAttribute('data-fr-ok', ''); return origPlay.apply(el, arguments); }
        const src = srcOf(el);
        if (released.get(el) === src || !EFFECTS.videoStart) {
          el.setAttribute('data-fr-ok', '');
          const p = origPlay.apply(el, arguments);
          scheduleStall(el);
          return p;
        }
        const h = el.__frHold;
        if (h) {
          if (h.src !== src) {
            log('hold #' + h.id, 'source changed during the hold', tail(src));
            h.src = src;
            if (h.timed) preload(el, h); // the new source loads behind the hold too
          }
          return h.promise;
        }
        // No hold drawn (the free reels, or a draw below the floor) and no unfinished one to
        // resume: it plays at once, like a reel that loaded fast.
        const last = el.__frLast;
        const pre = last && last.src === src && last.until > now() ? null : delay(T.videoStart);
        if (pre === 0) {
          released.set(el, src); // decided once per reel: a later play() of it never holds
          el.setAttribute('data-fr-ok', '');
          const p = origPlay.apply(el, arguments);
          scheduleStall(el);
          return p;
        }
        const nh = newHold(el, src);
        timeHold(el, nh, T.videoStart, 'video', pre);
        return nh.promise;
      } catch (_) {
        return origPlay.apply(el, arguments);
      }
    };

    // Fallback for videos that start via the autoplay attribute instead of play().
    document.addEventListener('play', (e) => {
      try {
        const el = e.target;
        if (el && el.__frUP && el.__frUP.src === srcOf(el) && !el.paused) { origPause.call(el); return; } // user-paused
        if (!ACTIVE || !(el instanceof HTMLMediaElement) || !videoSurface()) return;
        if (released.get(el) === srcOf(el) || el.__frHold) return;
        // Paused by now: nothing is playing, so there is nothing to hold. (E.g. the 'play' of a
        // hold's rate-0 preload arriving after a pause() cancelled that hold: holding it again
        // would start a video Instagram had just paused.)
        if (el.paused) return;
        if (!EFFECTS.videoStart) return;
        el.pause();
        const p = el.play();
        if (p && p.catch) p.catch(() => {});
      } catch (_) {}
    }, true);
  } catch (_) {}

  // ------------------------------------------- 6. mid-video buffering
  // Stalls arrive as a Poisson process over playback time; the rate follows the reel
  // pressure (T.stall.every at 100, no more often above). Uses playbackRate = 0 (no 'pause' event, so Instagram doesn't show its
  // paused UI); falls back to a real pause if the browser rejects rate 0.
  function scheduleStall(el) {
    try {
      clearTimeout(el.__frStallT);
      if (!EFFECTS.stall || !videoSurface()) return;
      const lam = stallRate(); // per second
      if (lam <= 0) return;
      const wait = Math.max(2500, (-Math.log(1 - Math.random()) / lam) * 1000);
      const tok = el.__frTok, key = srcOf(el);
      el.__frStallT = setTimeout(() => stall(el, tok, key), wait);
    } catch (_) {}
  }

  // While the comments are open the reel behind them plays on without buffering (owner
  // 2026-12-14: friction is for scrolling, not for reading or writing comments).
  const commenting = () => !!(cbar && cbar.sheet);
  function calmVideos(why) {
    for (const v of document.querySelectorAll('video')) {
      try {
        if (!v.__frStalling) continue;
        endStall(v);
        hideOverlay(v);
        scheduleStall(v);
        log('stall ended early (' + why + ')');
      } catch (_) {}
    }
  }
  function stall(el, tok, key) {
    try {
      if (el.__frTok !== tok || srcOf(el) !== key) return;
      if (commenting()) { scheduleStall(el); return; } // later, once the comments are closed
      if (el.__frHold) return; // a loading hold owns the element (and its rate-0 preload)
      if (el.__frUP) return; // paused by the user's tap
      if (!el.isConnected || el.paused || el.ended || !videoSurface()) return;
      const d = delay(T.stall);
      if (!(d > 0)) { scheduleStall(el); return; } // drawn below the floor: no stall this time
      el.__frPrevRate = rawGet(el, 'playbackRate') || 1;
      el.__frStalling = true;
      el.__frStallPaused = false;
      try { setRate(el, 0); } catch (_) {}
      if (rawGet(el, 'playbackRate') !== 0) { el.__frStallPaused = true; origPause.call(el); }
      showOverlay(el, false);
      log('stall', d | 0);
      setTimeout(() => {
        try {
          if (el.__frTok !== tok) return; // user paused or video changed; pause() cleaned up
          // A hold started meanwhile owns the overlay and the rate: leave both alone. (A new hold
          // bumps __frTok too; this is the second line of defence.)
          if (el.__frHold) return;
          endStall(el);
          hideOverlay(el);
          scheduleStall(el);
        } catch (_) {}
      }, d);
    } catch (_) {}
  }

  function endStall(el) {
    if (!el.__frStalling) return;
    el.__frStalling = false;
    try {
      if (el.__frStallPaused) { el.__frStallPaused = false; origPlay.call(el); }
      else setRate(el, el.__frPrevRate || 1);
    } catch (_) {}
  }

  // (Late audio, a short mute after a hold's release, was dropped on 2026-12-19: DESIGN.md.)

  // ------------------------------------------- UI: videos start with sound
  // Not friction (owner 2026-12-14): feed and Reels videos play with sound, like the app. Instagram's
  // web player starts muted (Safari's autoplay rule; the app allows sound without a tap). When a
  // video starts and Instagram thinks it is muted, Instagram's own sound toggle on that video is
  // pressed (the same synthetic tap as our sound button), so its global state and its icon stay in
  // step and later videos follow by themselves. If there is no toggle, or the video is still muted
  // SOUND_CHECK_MS later, the video itself is unmuted. A mute the user chooses (the sound going off
  // within SOUND_USER_MS of their own touch) is kept until the app is reopened. In the app only.
  const SOUND_CHECK_MS = 150, SOUND_USER_MS = 1000, SOUND_KEY = '__fr_soundoff';
  const SOUND_ICON = 'svg[aria-label="Audio is muted"]';
  let soundUserOff = false, lastTouch = 0, soundBusyUntil = 0;
  try { soundUserOff = sessionStorage.getItem(SOUND_KEY) === '1'; } catch (_) {}
  const soundLogged = {};
  const soundLog = (key, ...a) => { if (soundLogged[key]) return; soundLogged[key] = true; log(...a); };
  const soundSurface = () => EFFECTS.soundOn && hasApp() && (surface() === 'feed' || surface() === 'reels');
  // Instagram's toggle for this video: its "Audio is muted" icon's button, on the video.
  function soundToggleFor(el) {
    const vr = el.getBoundingClientRect();
    for (let n = el.parentElement, i = 0; n && n !== document.body && i < 10; n = n.parentElement, i++) {
      for (const icon of n.querySelectorAll(SOUND_ICON)) {
        const btn = icon.closest('button,[role="button"]') || icon.parentElement;
        const r = btn && btn.getBoundingClientRect();
        if (r && r.width > 0 && r.height > 0 && r.left < vr.right && r.right > vr.left && r.top < vr.bottom && r.bottom > vr.top) return btn;
      }
    }
    return null;
  }
  function autoSound(el) {
    if (!soundSurface() || soundUserOff || !el.isConnected || !el.muted) return; // el.muted: Instagram's view
    const r = el.getBoundingClientRect();
    if (r.width < innerWidth * 0.5 || r.bottom <= 0 || r.top >= innerHeight) return; // not the one being watched
    const key = el.currentSrc || el.src || '';
    if (el.__frSoundKey === key) return; // once per video
    el.__frSoundKey = key;
    soundBusyUntil = now() + SOUND_CHECK_MS + 300;
    const btn = soundToggleFor(el);
    if (btn) {
      el.__frSoundUntil = now() + SOUND_CHECK_MS + 300; // Instagram's writes from this press go through
      const b = btn.getBoundingClientRect();
      tapReplay(btn, b.left + b.width / 2, b.top + b.height / 2);
    }
    setTimeout(() => {
      try {
        if (!el.muted) { soundLog('ig', 'sound on: through Instagram\'s own toggle'); return; }
        el.muted = false; // through our wrapper: a loading hold keeps it until the release
        soundLog(btn ? 'direct' : 'notoggle', 'sound on:', btn ? 'Instagram\'s toggle didn\'t change it,' : 'no toggle found,', 'unmuted the video itself');
      } catch (_) {}
    }, SOUND_CHECK_MS);
  }
  document.addEventListener('playing', (e) => { try { if (e.target instanceof HTMLMediaElement) autoSound(e.target); } catch (_) {} }, true);
  addEventListener('pointerdown', (e) => { try { if (e.isTrusted) lastTouch = now(); } catch (_) {} }, { capture: true, passive: true });
  // The user's own choice: the sound changed soon after their touch, not by us.
  function soundChoice(off, how) {
    if (off === soundUserOff) return;
    soundUserOff = off;
    try { if (off) sessionStorage.setItem(SOUND_KEY, '1'); else sessionStorage.removeItem(SOUND_KEY); } catch (_) {}
    log('sound: turned', off ? 'off by the user (videos stay muted until the app is reopened)' : 'on by the user', how);
  }
  document.addEventListener('volumechange', (e) => {
    try {
      const el = e.target;
      if (!(el instanceof HTMLMediaElement) || now() < soundBusyUntil || now() - lastTouch > SOUND_USER_MS) return;
      soundChoice(!!rawGet(el, 'muted'), '(Instagram\'s control)');
    } catch (_) {}
  }, true);

  // --------------------------------------------------- 4. colour drains out
  // Saturation follows the pressure down to T.colour.full at 100.
  // Leaving the surface fades back over 2s so it never "snaps".
  let lastFilter = null;
  function applyVisuals() {
    const root = document.documentElement;
    if (!root) return;
    const sat = surface() ? saturationNow() : 1;
    const f = sat < 0.995 ? `saturate(${sat.toFixed(3)})` : '';
    if (f === lastFilter) return;
    if (lastFilter === null) root.style.transition = 'filter 2s ease';
    root.style.filter = f;
    lastFilter = f;
  }

  // ------------------------------------------------------ 3. sticky swipes
  // On Reels, a share of swipes that grows with the pressure don't "take": the reel springs
  // back (T.springBack.full at 100).
  let scroller = null, lastTop = 0, settleTimer = null, springing = false, swipesSeen = 0;
  document.addEventListener('scroll', (e) => {
    try {
      if (surface() !== 'reels') return;
      const el = e.target === document ? document.scrollingElement : e.target;
      if (!(el instanceof Element)) return;
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => { try { settle(el); } catch (_) {} }, 140);
    } catch (_) {}
  }, true);

  function settle(el) {
    const h = el.clientHeight;
    if (!h) return;
    const top = el.scrollTop;
    if (el !== scroller || springing) {
      // Never seen on the phone so far (2026-12-19): this says whether Instagram's Reels scroller
      // reaches us at all.
      if (el !== scroller) log('sticky swipes: watching', el.tagName.toLowerCase() + (el.id ? '#' + el.id : ''), 'height', h);
      scroller = el; lastTop = top; springing = false; return;
    }
    const p = springChance();
    if (top > lastTop + h * 0.5) swipesSeen++;
    if (top > lastTop + h * 0.5 && Math.random() < p) {
      springing = true;
      log('spring back');
      el.scrollTo({ top: lastTop, behavior: 'smooth' });
      return;
    }
    lastTop = top;
  }

  // ------------------------------------------- UI: Reels taps like the app
  // Not friction: like the native app (owner decision 2026-12-09; double-tap-to-like since
  // 2026-12-02). Applied on every day and intensity, like the dock; switch "doubleTap" in the
  // tuning panel (the key is kept so saved settings still apply).
  //   Single tap on the video = pause / resume, after the double-tap window (TAP.window). While
  //     paused, our own overlay shows a play symbol and, above it, a sound button.
  //   Double tap = a heart pops and the reel's own Like button is pressed, never Unlike; never a
  //     pause or a sound toggle. Further taps right after (a triple tap) only pop more hearts.
  //   Taps on real controls (dtReelAt) = untouched and instant.
  // Instagram's web Reels toggle mute on a tap, on pointer / touch events before any click. So
  // Instagram must not get the end of a tap on the video area, but it must get every swipe whole.
  // In the capture phase on window (the first listener there is), for targets dtReelAt accepts:
  //   - pointerdown / touchstart and all moves: always passed (Instagram's swiping needs them).
  //   - pointerup / touchend: passed for a swipe. For a tap, swallowed (stopImmediatePropagation),
  //     and Instagram is told the touch was cancelled (tapEndFor).
  //   - pointercancel / touchcancel: passed.
  //   - mousedown / mouseup / click / dblclick (compat events, after a tap only): swallowed, and
  //     preventDefault on click / dblclick.
  //   - never preventDefault on a pointer / touch event: those listeners are passive, so a swipe
  //     never waits for us. Our overlay's buttons (not Instagram's) swallow everything.
  //   - our own synthetic events (the sound button's, the cancels) are untrusted: always passed.
  // A tap = pointerup within TAP_MOVE px and TAP_TIME ms of its pointerdown, one finger, with no
  // scroll of the reel in between. Anything else is a swipe and does nothing.
  // Instagram also toggles mute on the down, which must pass: its muted write is held back until
  // the gesture is decided, then dropped for a tap or applied for a swipe (see tapDefer).
  // Like button structure (owner's phone): the reel's UI is [id^="clipsoverlay"], its Like button
  // holds svg[aria-label="Like"] ("Unlike" once liked). English UI only.
  const TAP = { window: 260 }; // ms between the two taps of a double tap (not a friction number)
  const TAP_MOVE = 10, TAP_TIME = 400; // a tap: moved at most this far (px), lifted this soon (ms)
  const DT_CONTROL = 'a,button,input,textarea,select,label,[contenteditable]:not([contenteditable="false"]),' +
    '[role="textbox"],[role="link"],[role="dialog"],[role="alertdialog"],[aria-modal="true"],[role="menu"],' +
    '[role="menuitem"],[role="slider"],[data-fr-tune],[data-fr-tabbar]';
  const DT_LIKE = 'svg[aria-label="Like"],svg[aria-label="Unlike"]';
  const dtLiked = new WeakMap(); // reel UI -> when we pressed its Like (Instagram may re-render late)
  let dtPending = null, dtBurst = 0, dtArmed = false, dtCss = false;
  const inRect = (r, x, y) => r.width > 0 && r.height > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  const visArea = (r) => Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) *
    Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
  // A [role=button] that is a real control: labelled (aria-label, text, or a labelled icon) and not
  // a layer over most of the video. Instagram may wrap the whole video in a role=button that
  // toggles mute, possibly holding the mute icon: that one is the video.
  function dtLabelled(n, area) {
    const lab = String(n.getAttribute('aria-label') || '').trim() || String(n.textContent || '').trim() ||
      n.querySelector('svg[aria-label]');
    if (!lab) return false;
    return !(area > 0 && visArea(n.getBoundingClientRect()) >= area * 0.6);
  }
  // A sheet, menu or popover open elsewhere (not around the reel): Instagram closes it on a tap
  // outside, so taps pass through to it while one is shown.
  const DT_SHEET = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[aria-modal="true"]';
  let dtSheetLogged = 0;
  function dtSheetOpen(root) {
    for (const d of document.querySelectorAll(DT_SHEET)) {
      if (d.contains(root) || d.closest('[data-fr-tune]')) continue;
      const r = d.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const cs = getComputedStyle(d);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      return d;
    }
    return null;
  }
  // The reel a tap at (x, y) on `target` landed on, or null when it isn't a tap on the video:
  // { ui: its clipsoverlay (or null), root: the reel's own subtree, start, area, video }.
  function dtReelAt(x, y, target) {
    if (!(target instanceof Element)) return null;
    let ui = null;
    for (const e of document.querySelectorAll('[id^="clipsoverlay"]')) {
      if (!inRect(e.getBoundingClientRect(), x, y)) continue;
      ui = e;
      if (e.contains(target)) break; // the one holding the target wins
    }
    const big = biggestVideo();
    const onBig = !!big && inRect(big.getBoundingClientRect(), x, y);
    if (!ui && !onBig) return null;
    const start = ui || big;
    // Up from the reel UI while the subtree holds no other reel (and never above the scroller).
    let root = start;
    for (let i = 0; i < 8 && !root.hasAttribute('data-fr-reelbox'); i++) {
      const p = root.parentElement;
      if (!p || p === document.body || p === document.documentElement) break;
      if (p.querySelectorAll('[id^="clipsoverlay"]').length > 1 || p.querySelectorAll('video').length > 1) break;
      root = p;
    }
    // Elsewhere in the page (a comments sheet portal, the tab bar, our panel): not the video.
    if (!root.contains(target)) return null;
    const v = root.querySelector('video') || (onBig ? big : null);
    const area = visArea((v || start).getBoundingClientRect());
    for (let n = target; n; n = n === root ? null : n.parentElement) {
      if (n.matches(DT_CONTROL)) return null;
      if (n.getAttribute('role') === 'button' && dtLabelled(n, area)) return null;
      // Anything else that looks tappable (a caption "more" span, an audio pill), smaller than the
      // video: Instagram's, untouched. (Review 2026-12-09: unrecognised controls went dead.)
      if (area > 0 && visArea(n.getBoundingClientRect()) < area * 0.6 && getComputedStyle(n).cursor === 'pointer') return null;
    }
    const sheet = dtSheetOpen(root);
    if (sheet) {
      if (now() - dtSheetLogged > 5000) { dtSheetLogged = now(); log('tap: passed through, a sheet is open', dtChain(sheet)); }
      return null;
    }
    return { ui, root, start, area, video: v };
  }
  // The reel's Like button, searched from its UI outwards: { btn, liked } or null.
  function dtLikeOf(reel) {
    for (let n = reel.start; n; n = n === reel.root ? null : n.parentElement) {
      // Comments' like buttons carry the same label. Only a level holding exactly ONE is the
      // reel's own; more than one means comments are in reach: give up rather than like a comment.
      const all = n.querySelectorAll(DT_LIKE);
      if (all.length > 1) return null;
      const svg = all[0];
      if (!svg) continue;
      const b = svg.closest('button,[role="button"]');
      const btn = b && reel.root.contains(b) && visArea(b.getBoundingClientRect()) < reel.area * 0.6 ? b : svg.parentElement;
      return { btn, liked: svg.getAttribute('aria-label') === 'Unlike' };
    }
    return null;
  }
  // For the Log: tag, role, label and id of the tap target and its ancestors.
  function dtChain(e) {
    const out = [];
    for (let n = e, i = 0; n && n instanceof Element && i < 6; n = n.parentElement, i++) {
      let d = n.tagName.toLowerCase();
      if (n.id) d += '#' + n.id;
      const role = n.getAttribute('role'), aria = n.getAttribute('aria-label');
      if (role) d += '[role=' + role + ']';
      if (aria) d += '[aria=' + JSON.stringify(aria.slice(0, 30)) + ']';
      out.push(d);
    }
    return out.join(' < ');
  }
  // Our own heart, popping at the tap point. Never takes taps, never covers a video's hold.
  function dtHeart(x, y) {
    try {
      const host = document.body || document.documentElement;
      if (!host) return;
      if (!dtCss) {
        const st = document.createElement('style');
        st.setAttribute('data-fr-heart-css', '');
        st.textContent = '@keyframes __frheart{0%{transform:scale(0);opacity:0}15%{transform:scale(1.2);opacity:1}' +
          '30%{transform:scale(.95)}45%{transform:scale(1)}75%{transform:scale(1);opacity:1}' +
          '100%{transform:scale(1.1) translateY(-20px);opacity:0}}';
        (document.head || document.documentElement).appendChild(st);
        dtCss = true;
      }
      const h = document.createElement('div');
      h.setAttribute('data-fr-heart', '');
      h.setAttribute('aria-hidden', 'true');
      h.style.cssText = 'position:fixed;left:' + Math.round(x) + 'px;top:' + Math.round(y) + 'px;width:96px;height:96px;' +
        'margin:-48px 0 0 -48px;pointer-events:none;z-index:2147483645;' +
        'filter:drop-shadow(0 2px 8px rgba(0,0,0,.35));animation:__frheart .6s ease-out forwards';
      const svg = document.createElementNS(SVGNS, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', '96');
      svg.setAttribute('height', '96');
      svg.style.display = 'block';
      const p = document.createElementNS(SVGNS, 'path');
      p.setAttribute('d', 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09' +
        'C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z');
      p.setAttribute('fill', '#fff');
      svg.appendChild(p);
      h.appendChild(svg);
      host.appendChild(h);
      setTimeout(() => { try { h.remove(); } catch (_) {} }, 700);
    } catch (_) {}
  }
  function dtLike(reel, x, y, target) {
    dtHeart(x, y);
    try {
      const like = dtLikeOf(reel);
      if (!like) { log('double tap: no like button found; tap target', dtChain(target)); return; }
      const key = reel.ui || reel.root;
      if (like.liked || now() - (dtLiked.get(key) || 0) < 3000) { log('double tap: already liked'); return; }
      dtLiked.set(key, now());
      if (typeof like.btn.click === 'function') like.btn.click();
      else like.btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      log('double tap: liked');
    } catch (e) { log('double tap: like error', e && e.message); }
  }
  // ---- user pause (a single tap). el.__frUP = { src, target, x, y, waits, box, snd, ... } while
  // the user has paused el. Instagram's own play() calls on it (it may resume on visibility) get a
  // promise that waits for the user's resume. It ends on resume, a new source, the reel scrolling
  // out of view, the video going away or leaving Reels; Instagram may play it again after that.
  // Friction keeps out: the pause() cancels any loading hold (and its overlay) or stall, and no
  // stall starts while user-paused. DESIGN.md principle 2 (never a paused state) is about
  // friction; this pause is the user's own, and this overlay is its paused UI.
  const tapPaused = new Set();
  let tapRaf = 0;
  const ICON_SOUND = ['M3 9v6h4l5 5V4L7 9H3z', 'M16.5 12c0-1.77-1-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z',
    'M14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z'];
  const ICON_MUTED = ['M3 9v6h4l5 5V4L7 9H3z', 'M22 9.41 20.59 8 18 10.59 15.41 8 14 9.41 16.59 12 14 14.59 15.41 16 18 13.41 ' +
    '20.59 16 22 14.59 19.41 12z'];
  function tapSvg(size, paths) {
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.style.display = 'block';
    tapPaths(svg, paths);
    return svg;
  }
  function tapPaths(svg, paths) {
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    for (const d of paths) {
      const p = document.createElementNS(SVGNS, 'path');
      p.setAttribute('d', d);
      p.setAttribute('fill', '#fff');
      svg.appendChild(p);
    }
  }
  // The sound button shows the video's current state.
  function tapIcon(up, muted) {
    up.snd.setAttribute('data-fr-muted', muted ? '1' : '0');
    up.snd.setAttribute('aria-label', muted ? 'Turn sound on' : 'Turn sound off');
    tapPaths(up.sndSvg, muted ? ICON_MUTED : ICON_SOUND);
  }
  // Fixed over the video's visible box, under the heart; only the two buttons take taps. The play
  // symbol sits in the centre, the sound button 16 px above it: compact, clear of Instagram's
  // controls along the right edge.
  function tapUi(el, up) {
    const box = document.createElement('div');
    box.setAttribute('data-fr-tapui', 'box');
    box.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483644;pointer-events:none;' +
      'display:flex;align-items:center;justify-content:center';
    box.__frVideo = el;
    // The play symbol fills a 72 px box in the centre; the sound button sits above it (siblings, so
    // the symbol's shadow / opacity don't apply to the button and its backdrop blur works).
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:relative;width:72px;height:72px;pointer-events:none';
    const play = document.createElement('div');
    play.setAttribute('data-fr-tapui', 'play');
    play.setAttribute('role', 'button');
    play.setAttribute('aria-label', 'Play');
    play.style.cssText = 'position:absolute;left:0;top:0;width:72px;height:72px;pointer-events:auto;cursor:pointer;opacity:.8;' +
      'filter:drop-shadow(0 2px 6px rgba(0,0,0,.4))';
    play.appendChild(tapSvg(72, ['M8 5v14l11-7z']));
    const snd = document.createElement('div');
    snd.setAttribute('data-fr-tapui', 'sound');
    snd.setAttribute('role', 'button');
    snd.style.cssText = 'position:absolute;left:50%;bottom:calc(100% + 16px);width:44px;height:44px;margin-left:-22px;' +
      'box-sizing:border-box;border-radius:50%;display:flex;align-items:center;justify-content:center;' +
      'pointer-events:auto;cursor:pointer;background:rgba(0,0,0,.3);border:1px solid rgba(255,255,255,.2);' +
      '-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px)';
    up.sndSvg = tapSvg(22, ICON_SOUND);
    snd.appendChild(up.sndSvg);
    wrap.appendChild(play);
    wrap.appendChild(snd);
    box.appendChild(wrap);
    up.box = box;
    up.snd = snd;
    tapIcon(up, !!el.muted);
    return box;
  }
  // Hidden while something that isn't part of the reels covers the video's centre (report #16: the
  // comments sheet opened over a paused reel and the play / sound icons stayed on top of it).
  function tapCovered(el, r) {
    const reels = el.closest('[data-fr-reelbox]') || reelBox;
    if (!reels || typeof document.elementsFromPoint !== 'function') return false;
    for (const hit of document.elementsFromPoint(r.x + r.w / 2, r.y + r.h / 2)) {
      if (hit.closest('[data-fr-tapui],[data-fr-tune],[data-fr-heart]') || (hit.style && hit.style.zIndex === '2147483646')) continue;
      return !reels.contains(hit);
    }
    return false;
  }
  function tapPosition(el, up) {
    const r = mediaRect(el, up.clips);
    const s = up.box.style;
    s.display = r.w > 0 && r.h > 0 && !tapCovered(el, r) ? 'flex' : 'none';
    s.left = r.x + 'px'; s.top = r.y + 'px'; s.width = r.w + 'px'; s.height = r.h + 'px';
  }
  // Ends user pauses that no longer apply, and keeps each overlay on its video. Every frame while
  // one is shown, and on the 1 s tick.
  function tapSweep() {
    for (const el of [...tapPaused]) {
      try {
        const up = el.__frUP;
        if (!up) { tapPaused.delete(el); continue; }
        const r = el.getBoundingClientRect(), a = r.width * r.height;
        const why = !el.isConnected ? 'the video is gone' : surface() !== 'reels' ? 'left Reels'
          : !EFFECTS.doubleTap ? 'switched off' : srcOf(el) !== up.src ? 'new source'
            : a <= 0 || visArea(r) < a * 0.5 ? 'scrolled away' : '';
        if (why === 'switched off') { log('tap: switched off while paused'); userResume(el); }
        else if (why) clearUserPause(el, why);
        else tapPosition(el, up);
      } catch (_) {}
    }
  }
  function tapTrack() {
    tapRaf = 0;
    try { tapSweep(); } catch (_) {}
    if (tapPaused.size) tapRaf = requestAnimationFrame(tapTrack);
  }
  function userPause(el, p) {
    if (el.__frUP) return;
    const up = { src: srcOf(el), target: p.target, x: p.x, y: p.y, waits: [], clips: clipsOf(el), held: false };
    el.__frUP = up;
    tapPaused.add(el); // first: the sweep can always clear it
    try {
      (document.body || document.documentElement).appendChild(tapUi(el, up));
      up.onVol = () => { try { if (el.__frUP === up) tapIcon(up, !!el.muted); } catch (_) {} };
      el.addEventListener('volumechange', up.onVol);
      tapPosition(el, up);
    } catch (e) { // no overlay, no pause: a paused reel the user can't see is paused is worse
      clearUserPause(el, 'overlay error');
      log('tap: pause failed', e && e.message);
      return;
    }
    try { el.pause(); } catch (_) {} // our MP.pause: cancels a loading hold / stall first
    if (!tapRaf) tapRaf = requestAnimationFrame(tapTrack);
    log('tap: paused', tail(up.src));
  }
  // Removes the pause (overlay, flag). Unless resuming, Instagram's waiting play() calls are
  // rejected like an interrupted native play().
  function clearUserPause(el, why, resuming) {
    const up = el.__frUP;
    if (!up) return null;
    el.__frUP = null;
    tapPaused.delete(el);
    try { if (up.box) up.box.remove(); } catch (_) {}
    try { el.removeEventListener('volumechange', up.onVol); } catch (_) {}
    if (!resuming) {
      for (const w of up.waits) { try { w.rej(abortError(why)); } catch (_) {} }
      log('tap: pause cleared,', why);
    }
    return up;
  }
  function userResume(el) {
    const up = clearUserPause(el, 'resumed', true);
    if (!up) return;
    log('tap: resumed');
    let p;
    try { p = el.play(); } catch (e) { p = Promise.reject(e); } // our MP.play: friction as usual
    Promise.resolve(p).then(() => { for (const w of up.waits) w.res(); }, (e) => { for (const w of up.waits) w.rej(e); });
  }
  // Sound through Instagram's own mute, so its global state (it carries to the next reels) stays in
  // sync: the tap sequence it listens to, on the element the pausing tap landed on. If the video's
  // muted state didn't change 100 ms later, the video itself is toggled (Log says which).
  function tapSound(el) {
    const up = el.__frUP;
    if (!up) return;
    const before = !!rawGet(el, 'muted');
    el.__frSoundUntil = now() + TAP_REPLAY_MS; // Instagram's mute writes from this are never held back
    tapReplay(up.target, up.x, up.y);
    setTimeout(() => {
      try {
        if (!!rawGet(el, 'muted') === before) {
          rawSet(el, 'muted', !before);
          log('tap: sound', before ? 'on' : 'off', 'via the video (fallback)');
        } else log('tap: sound', rawGet(el, 'muted') ? 'off' : 'on', 'via Instagram');
        soundChoice(!!rawGet(el, 'muted'), '(our sound button)');
        if (el.__frUP === up) tapIcon(up, !!rawGet(el, 'muted'));
      } catch (_) {}
    }, 100);
  }
  // The tap sequence Instagram listens to, as synthetic (untrusted) events on `tg` at (x, y).
  function tapReplay(tg, x, y) {
    if (!tg || !tg.isConnected) return false;
    const base = { bubbles: true, cancelable: true, composed: true, view: window, detail: 1, button: 0,
      clientX: x, clientY: y, screenX: x, screenY: y };
    const PE = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
    const ptr = Object.assign({ pointerId: 1, pointerType: 'touch', isPrimary: true, width: 1, height: 1 }, base);
    for (const [C, type, extra] of [[PE, 'pointerdown', { buttons: 1 }], [PE, 'pointerup', { buttons: 0 }],
      [MouseEvent, 'mousedown', { buttons: 1 }], [MouseEvent, 'mouseup', { buttons: 0 }], [MouseEvent, 'click', { buttons: 0 }]]) {
      try { tg.dispatchEvent(new C(type, Object.assign({}, C === PE ? ptr : base, extra))); } catch (_) {}
    }
    return true;
  }

  // ---- Instagram's mute during a tap (owner report 2026-12-09: "every tap toggles mute again").
  // Instagram's web Reels toggle mute on the touch-down (or something else we must let through,
  // since swiping needs every down). So a muted write to the tapped reel's video, by anyone but
  // us, while the gesture is undecided (or within TAP_LATE_MS after it was decided a tap), is held
  // back: recorded with the event it came on (window.event), not applied; the video's muted reads
  // back Instagram's value meanwhile. A swipe (moved, scrolled, cancelled, held too long) applies
  // it, so Instagram's behaviour is unchanged. A tap drops it, and if it would have changed the
  // sound, Instagram's tap is replayed (tapReplay, like the sound button) so its own mute state
  // flips back in line with the video; writes from the replay go through for TAP_REPLAY_MS. If
  // none comes, the video is left alone and the Log says so. The sound button is never held back.
  const TAP_LATE_MS = 600, TAP_REPLAY_MS = 150;
  let tapMuteSeen = false;
  function tapDefer(el, v) {
    const g = tapG;
    if (!g || g.kind !== 'reel' || !g.reel || g.reel.video !== el || !tapOn()) return false;
    const live = !g.done && !g.moved && !g.scrolled && now() - g.at <= TAP_TIME;
    let type = '';
    try { const ev = window.event; type = (ev && ev.type) || ''; } catch (_) {}
    // After the tap, only writes made in response to an input event are its (review 2026-12-09:
    // e.g. Instagram re-applying its global mute on resume must go through).
    const late = !!g.done && g.tap && now() - (g.decidedAt || 0) < TAP_LATE_MS && /^(pointer|touch|mouse|click|dblclick)/.test(type);
    if (!live && !late) return false;
    let d = el.__frDefer;
    if (!d || d.g !== g) {
      d = el.__frDefer = { g, v, type: type || 'no event (async)', writes: [], late };
      if (live) {
        setTimeout(() => {
          try { if (el.__frDefer === d && !g.done) tapMuteSwipe(g, 'held too long for a tap'); } catch (_) {}
        }, TAP_TIME + 20);
      }
    } else d.v = v;
    if (late) Promise.resolve().then(() => tapMuteTap(g));
    return true;
  }
  function tapMuteSeenLog(d, how) {
    if (tapMuteSeen) return;
    tapMuteSeen = true;
    log('tap: Instagram set muted=' + d.v + ' during ' + d.type + ', held back (' + how + ')');
  }
  // The gesture was a tap: drop the held write; replay Instagram's tap if it would have changed the sound.
  function tapMuteTap(g) {
    const v = g && g.reel && g.reel.video, d = v && v.__frDefer;
    if (!d || d.g !== g || d.replaying) return;
    tapMuteSeenLog(d, 'tap');
    // What Instagram would read without this hold-back: the loading hold's own view while it keeps
    // the video muted, else the video (review 2026-12-09: a tap during a hold desynced the icon).
    const h = v.__frHold;
    const raw = h && h.muteSet ? !!(h.igMuted !== undefined ? h.igMuted : h.prevMuted) : !!rawGet(v, 'muted');
    // upKept: our pointerup listener had already kept that finger-up from Instagram, so a write
    // "during pointerup" then came from something we can't block (tells report #8's cause apart).
    const what = 'tap: held-back muted=' + d.v + ' (' + d.type + (d.late ? ', after the tap' : '') +
      (/^pointerup/.test(d.type) ? (g.upKept ? ', up kept from Instagram' : ', up NOT kept') : '') + ')';
    if (d.v === raw) { v.__frDefer = null; log(what, 'dropped (tap, no change)'); return; }
    if (g.replayed) { v.__frDefer = null; log(what, 'dropped (tap); Instagram\'s tap was already replayed once'); return; }
    g.replayed = true;
    d.replaying = true;
    log(what, 'dropped (tap), replaying Instagram\'s tap so its mute matches the video (muted=' + raw + ')');
    try { if (g.kind === 'reel') flashWatch(g.reel); } catch (_) {}
    if (!tapReplay(g.target, g.x, g.y)) log('tap: replay impossible, the tap target is gone');
    d.timer = setTimeout(() => tapReplayDone(v, d), TAP_REPLAY_MS);
  }
  function tapReplayDone(v, d) {
    try {
      if (v.__frDefer !== d) return;
      v.__frDefer = null;
      clearTimeout(d.timer);
      const raw = !!rawGet(v, 'muted');
      if (!d.writes.length) {
        log('tap: replay: no muted write from Instagram within ' + TAP_REPLAY_MS + ' ms; video left as is (muted=' + raw +
          '), Instagram may think muted=' + d.v);
      } else log('tap: replay: Instagram set muted=' + d.writes.join(',') + ', video muted=' + raw);
    } catch (_) {}
  }
  // The gesture was not a tap: Instagram's held write is applied (through the hold's lock, if any).
  function tapMuteSwipe(g, why) {
    const v = g && g.reel && g.reel.video, d = v && v.__frDefer;
    if (!d || d.g !== g || d.replaying) return;
    v.__frDefer = null;
    tapMuteSeenLog(d, 'swipe');
    log('tap: held-back muted=' + d.v + ' (' + d.type + ') applied (' + why + ')');
    if (!holdMute(v, d.v)) rawSet(v, 'muted', d.v);
  }
  // A new touch: whatever the previous gesture still holds is settled now.
  function tapMuteFlush(g) {
    try {
      const v = g && g.reel && g.reel.video, d = v && v.__frDefer;
      if (!d || d.g !== g) return;
      if (d.replaying) tapReplayDone(v, d);
      else if (g.done && g.tap) tapMuteTap(g);
      else tapMuteSwipe(g, 'a new touch began');
    } catch (_) {}
  }
  // A single tap, once the double-tap window has passed without a second one.
  function dtSingle(p) {
    try {
      if (dtPending !== p) return;
      dtPending = null;
      clearTimeout(p.timer);
      const v = p.reel.video;
      if (!v || !v.isConnected || surface() !== 'reels' || (p.reel.ui && !inRect(p.reel.ui.getBoundingClientRect(), p.x, p.y))) {
        log('tap: single tap dropped, the reel is gone');
        return;
      }
      if (v.__frUP) userResume(v);
      else userPause(v, p);
    } catch (_) {}
  }
  function onReelTap(g) {
    const t = now();
    const p = dtPending;
    if (p && t - p.at > TAP.window) dtSingle(p); // its timer is late (busy page): it was a single tap
    if (dtPending || t < dtBurst) { // the second tap of a double tap, or more taps right after
      if (dtPending) { clearTimeout(dtPending.timer); dtPending = null; }
      dtBurst = t + TAP.window;
      dtLike(g.reel, g.x, g.y, g.target);
      return;
    }
    const np = { reel: g.reel, target: g.target, x: g.x, y: g.y, at: t, timer: 0 };
    np.timer = setTimeout(() => dtSingle(np), TAP.window);
    dtPending = np;
  }

  // ---- the listeners (see the top of this section for what is swallowed and why)
  let tapG = null; // the gesture in progress: { kind: 'reel' | 'play' | 'sound', reel?, id, x, y, at, target, moved, scrolled }
  const tapOn = () => EFFECTS.doubleTap && surface() === 'reels';
  const tapPoint = (e) => {
    const l = (e.changedTouches && e.changedTouches[0]) || (e.touches && e.touches[0]);
    return l ? { x: l.clientX, y: l.clientY } : { x: e.clientX, y: e.clientY };
  };
  // What a trusted event is on: our pause overlay's buttons, the video of a reel, or null.
  function tapWhat(e) {
    const t = e.target;
    const ui = t instanceof Element ? t.closest('[data-fr-tapui="sound"],[data-fr-tapui="play"]') : null;
    if (ui) return { kind: ui.getAttribute('data-fr-tapui'), ui };
    const pt = tapPoint(e);
    const reel = dtReelAt(pt.x, pt.y, t);
    return reel ? { kind: 'reel', reel } : null;
  }
  // Instagram sees every down / move / up of a swipe (its Reels swiping needs them: hiding the
  // downs and ups broke swiping, 2026-12-09). Only once a gesture is decided to be a tap are its
  // remaining events (up, touchend, the compat mouse events and click) kept from Instagram.
  // Instagram must still learn that the touch is over: with no end at all (2026-12-14) it held the
  // press, and a press held on a reel pauses it (issue #23: a double tap to like froze the reel
  // until a real press and release). So it gets a pointercancel + touchcancel where the finger
  // was. It takes that as a tap and toggles its mute (held back and undone, see tapMuteTap), which
  // flashes its mute icon (#8). Tried 2026-12-14: moving the finger 50 px sideways first, so it
  // wouldn't be a tap: Instagram then never let go of the press at all (#23 again). The flash is
  // to be hidden instead, once the Log shows what it is (tapIconProbe).
  const tapIsOurs = (w) => !!w && w.kind !== 'reel'; // our overlay's buttons: never Instagram's
  function tapEndFor(g) {
    const tg = g.target;
    if (!tg || !tg.isConnected) return;
    const x = g.x, y = g.y;
    try {
      const PE = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
      tg.dispatchEvent(new PE('pointercancel', { bubbles: true, cancelable: false, composed: true, view: window,
        pointerId: g.id, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y }));
    } catch (_) {}
    try {
      if (typeof TouchEvent !== 'function') return;
      let list = [];
      try { if (typeof Touch === 'function') list = [new Touch({ identifier: g.touchId || 0, target: tg, clientX: x, clientY: y })]; } catch (_) {}
      tg.dispatchEvent(new TouchEvent('touchcancel', { bubbles: true, cancelable: false, composed: true, view: window,
        touches: [], targetTouches: [], changedTouches: list }));
    } catch (_) {}
  }
  // For the Log, the first TAP_PROBES taps of a session: the icons on the reel (svg with a label,
  // or an element over its centre) before the tap and TAP_PROBE_MS after it, so a Report shows
  // what Instagram's mute flash is made of. Read-only.
  const TAP_PROBES = 3, TAP_PROBE_MS = 150;
  let tapProbes = 0;
  function tapIconSnap(g) {
    const v = g.reel && g.reel.video, root = (g.reel && (g.reel.root || g.reel.ui)) || document.body;
    const vr = v ? v.getBoundingClientRect() : null;
    const out = new Map();
    for (const svg of root.querySelectorAll('svg')) {
      const r = svg.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0 || (vr && !(r.left < vr.right && r.right > vr.left && r.top < vr.bottom && r.bottom > vr.top))) continue;
      let op = 1;
      for (let n = svg; n && n !== root; n = n.parentElement) op *= parseFloat(getComputedStyle(n).opacity) || 0;
      const host = svg.closest('[role="button"],button') || svg.parentElement;
      out.set(svg, (svg.getAttribute('aria-label') || '(no label)') + ' ' + JSON.stringify(rectOf(svg)) + ' op ' + op.toFixed(2) +
        ' in ' + describeShort(host));
    }
    return out;
  }
  function tapIconProbe(g) {
    if (tapProbes >= TAP_PROBES) return;
    tapProbes++;
    let before;
    try { before = tapIconSnap(g); } catch (_) { return; }
    setTimeout(() => {
      try {
        const after = tapIconSnap(g), lines = [];
        for (const [svg, d] of after) if (before.get(svg) !== d) lines.push(d);
        log('tap: icons that appeared or changed on the reel', TAP_PROBE_MS, 'ms after a tap:', lines.join(' | ') || 'none');
      } catch (_) {}
    }, TAP_PROBE_MS);
  }
  // Instagram's mute flash, hidden (#8, reports #25/#26): the cancel tapEndFor sends (and our
  // replay of Instagram's tap) make Instagram flash a ~21-32 px icon with no (or an empty) label
  // near the reel's centre, inside its tap layer. For FLASH_MS after a tap, each frame and each
  // change in the reel looks for such an svg (at most FLASH_MAX px, within FLASH_NEAR px of the
  // video's centre or the reel's visible centre) and hides its small wrapper (the circle behind
  // it too) with data-fr-noflash. Both run before the next paint, so it never shows. A tagged
  // wrapper stays hidden (Instagram reuses it for the next flash) unless it stops looking like
  // one (labelled, or grown). Report #26: v1 used svg:not([aria-label]) and never matched.
  const FLASH_MS = 900, FLASH_MAX = 48, FLASH_NEAR = 70, FLASH_BOX = 100;
  let flashReel = null, flashUntil = 0, flashRaf = 0, flashLogged = false, flashObs = null, flashHit = false, flashMiss = 0;
  const flashTagged = new Set();
  function flashRoot(reel) { return reel.root || reel.ui || (reel.video && reel.video.parentElement); }
  function flashWatch(reel) {
    if (!reel || !reel.video) return;
    if (reel !== flashReel || now() >= flashUntil) flashHit = false;
    flashReel = reel;
    flashUntil = now() + FLASH_MS;
    if (!flashRaf) flashRaf = requestAnimationFrame(flashStep);
    try {
      const root = flashRoot(reel);
      if (flashObs) flashObs.disconnect();
      if (root && typeof MutationObserver === 'function') {
        flashObs = new MutationObserver(() => { try { flashScan(); } catch (_) {} });
        flashObs.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
      }
    } catch (_) {}
    flashScan();
  }
  function flashStep() {
    flashRaf = 0;
    try { flashScan(); } catch (_) {}
    if (now() < flashUntil) { flashRaf = requestAnimationFrame(flashStep); return; }
    if (flashObs) { try { flashObs.disconnect(); } catch (_) {} flashObs = null; }
    if (!flashHit && flashMiss < 2) { flashMiss++; try { flashMissLog(); } catch (_) {} }
  }
  // Where the flash is measured from: the video's centre, and the centre of the reel on screen.
  function flashCentres(reel) {
    const out = [], v = reel.video, root = flashRoot(reel);
    for (const e of [v, root]) {
      if (!e) continue;
      const r = e.getBoundingClientRect();
      const l = Math.max(r.left, 0), t = Math.max(r.top, 0), rt = Math.min(r.right, innerWidth), b = Math.min(r.bottom, innerHeight);
      if (r.width > 0) out.push([r.left + r.width / 2, r.top + r.height / 2]);
      if (rt > l && b > t) out.push([(l + rt) / 2, (t + b) / 2]);
    }
    return out;
  }
  const flashDist = (r, cs) => Math.min(...cs.map(([x, y]) => Math.hypot(r.left + r.width / 2 - x, r.top + r.height / 2 - y)));
  function flashScan() {
    for (const e of flashTagged) { // no longer a flash: shown again
      if (!e.isConnected) { flashTagged.delete(e); continue; }
      const r = e.getBoundingClientRect(), svg = e.matches('svg') ? e : e.querySelector('svg');
      if (r.width > FLASH_BOX || r.height > FLASH_BOX || !svg || svg.getAttribute('aria-label')) {
        e.removeAttribute('data-fr-noflash');
        flashTagged.delete(e);
      }
    }
    const reel = flashReel, v = reel && reel.video;
    if (!v || !v.isConnected) return;
    const root = flashRoot(reel);
    if (!root) return;
    const cs = flashCentres(reel);
    if (!cs.length) return;
    for (const svg of root.querySelectorAll('svg')) {
      if (svg.getAttribute('aria-label') || svg.closest('[data-fr-tapui]')) continue;
      const r = svg.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0 || r.width > FLASH_MAX || r.height > FLASH_MAX) continue;
      if (flashDist(r, cs) > FLASH_NEAR) continue;
      if (svg.closest('[data-fr-noflash]')) { flashHit = true; continue; } // already hidden
      // Up to the largest wrapper that is still small (the icon's circle), never the reel itself.
      let box = svg;
      for (let p = svg.parentElement; p && p !== root; p = p.parentElement) {
        const pr = p.getBoundingClientRect();
        if (pr.width > FLASH_BOX || pr.height > FLASH_BOX || p.querySelector('video')) break;
        box = p;
      }
      box.setAttribute('data-fr-noflash', '');
      flashTagged.add(box);
      flashHit = true;
      if (!flashLogged) {
        flashLogged = true;
        log('tap: hid Instagram\'s mute flash', JSON.stringify(rectOf(box)), 'in', describeShort(box.parentElement || box));
      }
    }
  }
  // Nothing hidden after a tap: what small svgs there were near the middle, and why each was left.
  function flashMissLog() {
    const reel = flashReel, root = reel && flashRoot(reel);
    if (!root) { log('tap: mute flash: no reel to look in'); return; }
    const cs = flashCentres(reel), out = [];
    for (const svg of root.querySelectorAll('svg')) {
      const r = svg.getBoundingClientRect();
      if (r.width <= 0 || r.width > 120 || r.top > innerHeight * 0.8 || r.bottom < innerHeight * 0.2) continue;
      out.push('label=' + JSON.stringify(svg.getAttribute('aria-label')) + ' ' + JSON.stringify(rectOf(svg)) +
        ' dist ' + Math.round(flashDist(r, cs)) + (svg.closest('[data-fr-noflash]') ? ' (hidden)' : ''));
      if (out.length >= 6) break;
    }
    log('tap: mute flash not found after a tap; centres', JSON.stringify(cs.map((c) => c.map(Math.round))), 'svgs near the middle:', out.join(' | ') || 'none');
  }
  // Safety net, and the evidence for the Log: Instagram pausing the tapped reel shortly after a
  // tap (not our pause, no hold or stall, no finger down) means it still thought a press was held.
  // The reel is played again.
  const TAP_PAUSE_MS = 1500;
  let tapLast = null; // { video, at }
  addEventListener('pause', (e) => {
    try {
      const el = e.target, t = tapLast;
      if (!t || el !== t.video || now() - t.at > TAP_PAUSE_MS || el.__frUP || el.__frHold || el.__frStalling || fingers) return;
      if (!tapOn() || dtSheetOpen(el)) return;
      // Still the reel on screen (a swipe to the next one pauses the old one: that one stays paused).
      const r = el.getBoundingClientRect(), cy = r.top + r.height / 2;
      if (cy < 0 || cy > innerHeight || visArea(r) < r.width * r.height * 0.5) return;
      log('tap: Instagram paused the reel', Math.round(now() - t.at), 'ms after a tap (a press it thinks is held); playing it again');
      tapLast = null;
      try { el.play(); } catch (_) {}
    } catch (_) {}
  }, true);
  // Decides once whether the gesture was a tap, and acts on it. Later events of it ask again.
  function tapDecide(g, x, y) {
    if (g.done) return g.tap;
    g.done = true;
    g.decidedAt = now();
    g.tap = !g.moved && !g.scrolled && now() - g.at <= TAP_TIME && Math.hypot(x - g.x, y - g.y) <= TAP_MOVE;
    if (!g.tap) {
      try {
        tapMuteSwipe(g, g.moved || Math.hypot(x - g.x, y - g.y) > TAP_MOVE ? 'moved' : g.scrolled ? 'scrolled' : 'held too long for a tap');
      } catch (_) {}
      return false;
    }
    try {
      if (g.kind === 'reel') {
        tapIconProbe(g);
        try { flashWatch(g.reel); } catch (_) {}
        tapEndFor(g);
        const v = g.reel.video;
        tapLast = { video: v, at: now() };
        // The sound changed anyway: not through the muted property, so nothing could hold it back.
        if (v && !!rawGet(v, 'muted') !== g.muted0 && !tapMuteLogged) {
          tapMuteLogged = true;
          log('tap: the sound changed during the tap, not through video.muted (nothing held back)');
        }
        tapMuteTap(g);
        onReelTap(g);
        return true;
      }
      const box = g.ui.closest('[data-fr-tapui="box"]');
      const el = box && box.__frVideo;
      if (!el || !el.__frUP) return true;
      if (g.kind === 'sound') { tapSound(el); return true; }
      if (dtPending) { clearTimeout(dtPending.timer); dtPending = null; }
      dtBurst = now() + TAP.window; // a second tap right after (a double tap there) likes, never re-pauses
      userResume(el); // the play symbol
    } catch (_) {}
    return true;
  }
  let tapMuteLogged = false;
  // The gesture is no longer a tap (moved, scrolled, cancelled): Instagram's held write applies now.
  function tapNotTap(g, why) {
    try { tapMuteSwipe(g, why); } catch (_) {}
  }
  addEventListener('pointerdown', (e) => {
    try {
      if (!e.isTrusted || !tapOn()) return;
      if (!e.isPrimary) { if (tapG) { tapG.moved = true; tapNotTap(tapG, 'a second finger'); } return; } // not a tap
      if (tapG) tapMuteFlush(tapG);
      const w = tapWhat(e);
      if (!w) { tapG = null; return; }
      if (tapIsOurs(w)) e.stopImmediatePropagation();
      if (!dtArmed) { dtArmed = true; log('tap: armed (pointer events)'); }
      const v = w.reel && w.reel.video;
      tapG = Object.assign(w, { id: e.pointerId, x: e.clientX, y: e.clientY, at: now(), target: e.target,
        moved: false, scrolled: false, done: false, tap: false, muted0: !!(v && rawGet(v, 'muted')) });
    } catch (_) {}
  }, { capture: true, passive: true });
  addEventListener('pointermove', (e) => { // passed through, only watched
    try {
      const g = tapG;
      if (g && !g.done && !g.moved && e.pointerId === g.id && Math.hypot(e.clientX - g.x, e.clientY - g.y) > TAP_MOVE) {
        g.moved = true;
        tapNotTap(g, 'moved');
      }
    } catch (_) {}
  }, { capture: true, passive: true });
  // A scroll of anything holding the tapped element (the Reels scroller, the page) makes it a swipe.
  document.addEventListener('scroll', (e) => {
    try {
      const g = tapG, s = e.target;
      if (g && !g.done && !g.scrolled && s && typeof s.contains === 'function' && s.contains(g.target)) {
        g.scrolled = true;
        tapNotTap(g, 'scrolled');
      }
    } catch (_) {}
  }, { capture: true, passive: true });
  addEventListener('pointerup', (e) => {
    try {
      if (!e.isTrusted || !tapOn()) return;
      // Every primary down starts (or clears) tapG, so a primary up belongs to it even if its
      // pointerId differs (report #8: Instagram still muted "during pointerup" after a tap, so
      // that up reached it unmatched). Logged once if the ids ever differ.
      const g = tapG && (e.pointerId === tapG.id || e.isPrimary) ? tapG : null;
      if (g && e.pointerId !== g.id && !tapIdLogged) {
        tapIdLogged = true;
        log('tap: finger-up pointerId ' + e.pointerId + ' differs from its down (' + g.id + '), matched anyway');
      }
      if (!g) { if (tapIsOurs(tapWhat(e))) e.stopImmediatePropagation(); return; }
      if (tapDecide(g, e.clientX, e.clientY) || tapIsOurs(g)) { e.stopImmediatePropagation(); g.upKept = true; }
    } catch (_) {}
  }, { capture: true, passive: true });
  let tapIdLogged = false;
  addEventListener('pointercancel', (e) => { // the browser took the touch for a scroll: Instagram's
    try {
      if (!e.isTrusted || !tapOn()) return;
      const g = tapG && e.pointerId === tapG.id ? tapG : null;
      if (g && !g.done) { g.done = true; g.tap = false; tapNotTap(g, 'cancelled'); }
      if (g ? tapIsOurs(g) : tapIsOurs(tapWhat(e))) e.stopImmediatePropagation();
    } catch (_) {}
  }, { capture: true, passive: true });
  addEventListener('touchstart', (e) => {
    try {
      if (!e.isTrusted || !tapOn()) return;
      const g = tapG, t = e.changedTouches && e.changedTouches[0];
      if (g && !g.done && t) g.touchId = t.identifier;
      if (e.touches && e.touches.length > 1 && g && !g.done) { g.moved = true; tapNotTap(g, 'a second finger'); }
      if (g && !g.done ? tapIsOurs(g) : tapIsOurs(tapWhat(e))) e.stopImmediatePropagation();
    } catch (_) {}
  }, { capture: true, passive: true });
  addEventListener('touchend', (e) => {
    try {
      if (!e.isTrusted || !tapOn()) return;
      const g = tapG;
      if (!g) { if (tapIsOurs(tapWhat(e))) e.stopImmediatePropagation(); return; }
      const pt = tapPoint(e);
      if (tapDecide(g, pt.x, pt.y) || tapIsOurs(g)) e.stopImmediatePropagation();
    } catch (_) {}
  }, { capture: true, passive: true });
  addEventListener('touchcancel', (e) => {
    try {
      if (!e.isTrusted || !tapOn()) return;
      const g = tapG;
      if (g && !g.done) { g.done = true; g.tap = false; tapNotTap(g, 'cancelled'); }
      if (g && tapIsOurs(g)) e.stopImmediatePropagation();
    } catch (_) {}
  }, { capture: true, passive: true });
  // The compat mouse events and click come only after a tap on the phone (never after a swipe):
  // on the video they are the tap's, so Instagram never gets them.
  for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) {
    addEventListener(type, (e) => {
      try {
        if (!e.isTrusted || !tapOn() || !tapWhat(e)) return;
        e.stopImmediatePropagation();
        if (type === 'click' || type === 'dblclick') e.preventDefault();
      } catch (_) {}
    }, { capture: true, passive: false });
  }
  // A reused <video> given the next reel's source: that one plays normally.
  document.addEventListener('loadstart', (e) => {
    try {
      const el = e.target;
      if (el && el.__frUP && srcOf(el) !== el.__frUP.src) clearUserPause(el, 'new source');
    } catch (_) {}
  }, true);

  // ------------------------------------------------------- reels counter
  // Counts distinct reels that actually started playing (on ON and OFF days alike). A held
  // video's 'playing' comes from its rate-0 preload (nothing on screen yet): it is counted when
  // its hold releases it instead, so a reel skipped during its loading hold isn't counted.
  const counted = new WeakMap();
  function countReel(el) {
    try {
      if (!(el instanceof HTMLMediaElement) || surface() !== 'reels') return;
      const k = el.currentSrc || el.src || '';
      if (counted.get(el) === k) return;
      counted.set(el, k);
      s.reels = (s.reels || 0) + 1;
    } catch (_) {}
  }
  document.addEventListener('playing', (e) => {
    try { if (!e.target.__frHold) countReel(e.target); } catch (_) {}
  }, true);

  // ---------------------------------------------------------- stats panel
  // Open instagram.com/#friction to see your numbers and copy them to share.
  function summary() {
    const lg = readLog();
    if (s.t >= 10) lg.push({ d: s.day, c: s.cond, s: s.t, r: s.reels || 0, live: true });
    const agg = (c) => {
      const xs = lg.filter((x) => x.c === c);
      const days = new Set(xs.map((x) => x.d)).size;
      const sec = xs.reduce((a, x) => a + x.s, 0), reels = xs.reduce((a, x) => a + x.r, 0);
      return {
        days, sessions: xs.length,
        minPerDay: days ? +(sec / 60 / days).toFixed(1) : 0,
        minPerSession: xs.length ? +(sec / 60 / xs.length).toFixed(1) : 0,
        reelsPerDay: days ? +(reels / days).toFixed(1) : 0,
      };
    };
    return { id: deviceId, today: condition, on: agg('on'), off: agg('off'), log: lg };
  }
  window.__friction.stats = () => { const x = summary(); delete x.log; return x; };

  function exportCode() {
    const x = summary();
    const compact = x.log.map((e) => [e.d, e.c === 'on' ? 1 : 0, Math.round(e.s), e.r]);
    return 'FR1:' + btoa(JSON.stringify({ id: x.id, v: 1, l: compact }));
  }

  let panel = null;
  function mk(tag, css, text) {
    const n = document.createElement(tag);
    if (css) n.style.cssText = css;
    if (text != null) n.textContent = text;
    return n;
  }
  function openPanel() {
    try {
      if (panel || !document.body) return;
      const x = summary();
      panel = mk('div', 'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.55);' +
        'display:flex;align-items:center;justify-content:center;font:15px -apple-system,system-ui,sans-serif');
      const card = mk('div', 'background:#fff;color:#111;border-radius:16px;padding:20px;width:min(340px,88vw);' +
        'box-shadow:0 10px 40px rgba(0,0,0,.3)');
      card.appendChild(mk('div', 'font-weight:700;font-size:18px;margin-bottom:4px', 'Friction stats'));
      card.appendChild(mk('div', 'color:#666;font-size:13px;margin-bottom:14px',
        CFG.experiment ? `ID ${x.id} · today is an ${x.today.toUpperCase()} day` : `ID ${x.id} · friction ${x.today}`));
      const row = (label, a, b) => {
        const r = mk('div', 'display:grid;grid-template-columns:1.6fr 1fr 1fr;padding:6px 0;border-bottom:1px solid #eee');
        r.appendChild(mk('div', 'color:#555', label));
        r.appendChild(mk('div', 'text-align:right;font-weight:600', String(a)));
        r.appendChild(mk('div', 'text-align:right;font-weight:600', String(b)));
        card.appendChild(r);
      };
      row('', 'ON', 'OFF');
      row('Days', x.on.days, x.off.days);
      row('Doomscroll min / day', x.on.minPerDay, x.off.minPerDay);
      row('Min / session', x.on.minPerSession, x.off.minPerSession);
      row('Reels / day', x.on.reelsPerDay, x.off.reelsPerDay);
      const btns = mk('div', 'display:flex;gap:10px;margin-top:16px');
      const copy = mk('button', 'flex:1;padding:11px;border:0;border-radius:10px;background:#0095f6;color:#fff;font-weight:600;font-size:15px', 'Copy results');
      const close = mk('button', 'flex:1;padding:11px;border:0;border-radius:10px;background:#efefef;color:#111;font-weight:600;font-size:15px', 'Close');
      copy.onclick = async () => {
        const code = exportCode();
        try { await navigator.clipboard.writeText(code); copy.textContent = 'Copied ✓'; }
        catch (_) { prompt('Copy this and send it over:', code); }
      };
      close.onclick = () => { closePanel(); try { history.replaceState(null, '', location.pathname + location.search); } catch (_) {} };
      btns.appendChild(copy); btns.appendChild(close); card.appendChild(btns);
      panel.appendChild(card);
      document.body.appendChild(panel);
    } catch (e) { log('panel error', e && e.message); }
  }
  function closePanel() { try { if (panel) panel.remove(); } catch (_) {} panel = null; }
  const checkHash = () => { if (location.hash === '#friction') openPanel(); };
  addEventListener('hashchange', checkHash);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(checkHash, 300));
  else setTimeout(checkHash, 300);
  window.__friction.panel = openPanel;

  // --------------------------------------------------------- tuning panel
  // The phone has no Web Inspector, so tuning happens in the page. Only with CFG.tuning: a
  // small round button bottom-left (above Instagram's tab bar) opens a panel to edit every
  // value in T plus SIGMA, the intensity and per-effect switches. Save applies them live
  // and keeps them in localStorage __fr_tune; Reset drops them; Copy puts the effective config
  // on the clipboard. It also shows versions, surface, the pressure and the last log lines.
  // One card per effect (2026-12-19). Each field: k = key (as saved in __fr_tune), l = label,
  // h = hint, step = stepper step, min / max = accepted range. A card's `now` line says what that
  // effect does at this moment. Any tunable not listed here still gets a row under "Other".
  const sec = (ms) => (ms / 1000).toFixed(1) + ' s';
  const meanOf = (o) => { const m = o.full * M * strength(); return m > 0 ? Math.min(o.cap * M, m) : 0; };
  const holdText = (o) => { const m = meanOf(o); return m <= 0 ? 'none' : m < o.floor * M ? 'now and then, ' + sec(o.floor * M) : '≈ ' + sec(m); };
  const pct = (x) => Math.round(x * 100) + ' %';
  const PANEL = [
    { title: 'Pressure', fields: [
      { k: 'T.pressure.reel', l: 'A reel adds', h: 'points; 100 = full friction (2 = about 50 reels, 10 min of Reels)', step: 0.5 },
      { k: 'T.pressure.video', l: 'A feed video adds', h: 'points, once it plays in the middle of the screen', step: 0.5 },
      { k: 'T.pressure.post', l: 'A feed photo post adds', h: 'points, once it reaches the middle of the screen', step: 0.5 },
      { k: 'T.pressure.explore', l: 'An Explore "load more" adds', h: 'points', step: 0.5 },
      { k: 'T.pressure.secondsPerReel', l: 'A long reel or video adds again every', h: 'seconds of playing', step: 1, min: 1 },
      { k: 'T.pressure.free', l: 'Free up to', h: 'points; no friction at all until then', step: 1, max: 99 },
      { k: 'T.pressure.backPerHour', l: 'Points off per hour away', h: 'while the app is closed or in the background', step: 1 },
      { k: 'T.pressure.shape', l: 'Curve', h: '2 = parabola, 1 = straight line, 3 = sharper', step: 0.5, min: 0.1 },
      { k: 'T.pressure.exponential', l: 'Exponential curve instead', h: 'flatter at first, much steeper later' },
    ], now: () => 'pressure ' + pr.p.toFixed(1) + ' (≈ ' + Math.round(pr.p / Math.max(0.01, T.pressure.reel)) + ' reels) · friction ' +
      pct(strength()) + ' of full' + (pr.p <= T.pressure.free ? ' (free)' : '') },
    { title: 'Loading hold before a reel', effect: 'videoStart', fields: [
      { k: 'T.videoStart.full', l: 'Typical hold at 100', h: 'ms', step: 100 },
      { k: 'T.videoStart.floor', l: 'Shortest', h: 'ms; below this a hold comes only now and then', step: 50 },
      { k: 'T.videoStart.cap', l: 'Longest', h: 'ms; past 100 holds keep growing up to this', step: 100 },
      { k: 'T.loadingTint', l: 'Darkness over the video', h: '0 = clear, 1 = black', step: 0.05, max: 1 },
    ], now: () => 'now: ' + holdText(T.videoStart) },
    { title: '"Loading more" pause', effect: 'feedHold', fields: [
      { k: 'T.feedHold.full', l: 'Typical pause at 100', h: 'ms; the feed, Explore and Reels fetching more posts', step: 100 },
      { k: 'T.feedHold.floor', l: 'Shortest', h: 'ms; below this a pause comes only now and then', step: 50 },
      { k: 'T.feedHold.cap', l: 'Longest', h: 'ms; past 100 pauses keep growing up to this', step: 100 },
    ], now: () => 'now: ' + holdText(T.feedHold) },
    { title: 'Buffering mid-reel', effect: 'stall', fields: [
      { k: 'T.stall.every', l: 'At 100: one every', h: 'seconds of watching (rarer below 100, no more often above)', step: 1, min: 1 },
      { k: 'T.stall.full', l: 'Typical length at 100', h: 'ms', step: 100 },
      { k: 'T.stall.floor', l: 'Shortest', h: 'ms', step: 50 },
      { k: 'T.stall.cap', l: 'Longest', h: 'ms; past 100 buffering keeps growing up to this', step: 100 },
      { k: 'T.bufferTint', l: 'Darkness over the frozen video', h: '0 = clear, 1 = black', step: 0.05, max: 1 },
    ], now: () => { const r = stallRate(); return r > 0 ? 'now: one every ≈ ' + Math.round(1 / r) + ' s, ' + holdText(T.stall) : 'now: none'; } },
    { title: 'Sticky swipes (Reels)', effect: 'springBack', fields: [
      { k: 'T.springBack.full', l: 'Chance at 100', h: '0.15 = 15 % of swipes spring back', step: 0.01, max: 1 },
    ], now: () => 'now ' + pct(springChance()) + ' of swipes · full swipes seen since opening: ' + swipesSeen +
      (swipesSeen ? '' : ' (not confirmed on the phone yet)') },
    { title: 'Colour drain', effect: 'colour', fields: [
      { k: 'T.colour.full', l: 'Colour left at 100', h: '0.75 = 75 % of normal saturation', step: 0.05, max: 1 },
    ], now: () => 'now ' + pct(saturationNow()) + ' colour on Reels, Explore and the feed' },
    { title: 'Heavy scrolling (feed)', fields: [
      { k: 'T.heavyScroll.enabled', l: 'On', h: 'flicks on the feed stop sooner as friction grows' },
      { k: 'T.heavyScroll.normal', l: 'Normal', h: 'momentum kept per frame; iOS normal = 0.998', step: 0.001, min: 0.8, max: 0.9999 },
      { k: 'T.heavyScroll.full', l: 'At 100', h: 'iOS "fast" = 0.99; the app goes no lower than 0.8', step: 0.001, min: 0.8, max: 0.9999 },
    ], now: () => 'now ' + decelNow() + (surface() === 'feed' ? '' : ' (only on the feed)') },
    { title: 'Randomness', fields: [
      { k: 'SIGMA', l: 'Jitter', h: 'how much each delay varies; 0.4: most land between 0.55x and 1.5x the typical one', step: 0.05 },
    ] },
  ];
  const decimals = (x) => { const m = String(x).match(/\.(\d+)$/); return m ? m[1].length : 0; };
  const getPath = (o, path) => path.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
  const setPath = (o, path, v) => {
    const ks = path.split('.');
    let a = o;
    for (let i = 0; i < ks.length - 1; i++) a = a[ks[i]] = a[ks[i]] && typeof a[ks[i]] === 'object' ? a[ks[i]] : {};
    a[ks[ks.length - 1]] = v;
  };
  // Field keys: 'T.videoStart.full' ... 'SIGMA' (DEFAULTS has the same shape).
  function tunableKeys() {
    const out = [];
    const walk = (o, pre) => { for (const k in o) { if (o[k] && typeof o[k] === 'object') walk(o[k], pre + k + '.'); else out.push(pre + k); } };
    walk(DEFAULTS.T, 'T.');
    return out.concat(['SIGMA']);
  }
  const currentOf = (key) => (key === 'SIGMA' ? P[key] : getPath({ T }, key));

  function effectiveConfig() {
    return {
      engine: CFG.engine || null, app: CFG.app || null, tuning: CFG.tuning,
      id: deviceId, day: today(), experiment: !!CFG.experiment, condition,
      intensity: BASE, appIntensity: Number(CFG.intensity) || 0, M,
      surface: surface(), minutes: +minutes().toFixed(2), scrollDecel: decelNow(),
      pressure: +pr.p.toFixed(2), strength: +strength().toFixed(3),
      SIGMA: P.SIGMA, T: JSON.parse(JSON.stringify(T)),
      effects: Object.assign({}, EFFECTS), overrides: tune,
    };
  }
  function applyAllTuning() {
    applyScale();
    applyTunables();
    applyEffects();
    setIntensity(tunedIntensity());
    syncSurfaceAttr();
    try { applyVisuals(); } catch (_) {}
    sendScroll(true);
  }
  function saveTune(next) {
    tune = next;
    lsSet(TUNE_KEY, JSON.stringify(next));
    applyAllTuning();
    log('tuning saved', JSON.stringify(next));
  }
  function resetTune() {
    tune = {};
    try { localStorage.removeItem(TUNE_KEY); } catch (_) {}
    applyAllTuning();
    log('tuning reset to defaults');
  }

  const TUNE_CSS =
    '.__frt-btn{position:fixed;left:4px;bottom:calc(58px + env(safe-area-inset-bottom,0px));width:44px;height:44px;' +
      'margin:0;padding:0;border:0;background:transparent;z-index:2147483645;display:flex;align-items:center;' +
      'justify-content:center;-webkit-tap-highlight-color:transparent;touch-action:manipulation;cursor:pointer}' +
    '.__frt-btn span{display:block;width:30px;height:30px;border-radius:15px;background:rgba(120,120,128,.38);' +
      'color:rgba(255,255,255,.92);font:600 15px/30px -apple-system,system-ui,sans-serif;text-align:center;' +
      'box-shadow:0 1px 3px rgba(0,0,0,.25);pointer-events:none}' +
    '.__frt-panel{position:fixed;left:8px;right:8px;top:calc(8px + env(safe-area-inset-top,0px));' +
      'bottom:calc(8px + env(safe-area-inset-bottom,0px));max-width:440px;margin:0 auto;z-index:2147483647;' +
      'box-sizing:border-box;display:flex;flex-direction:column;background:#fff;color:#111;border-radius:14px;' +
      'box-shadow:0 8px 30px rgba(0,0,0,.35);font:14px/1.3 -apple-system,system-ui,sans-serif;overflow:hidden;text-align:left}' +
    '.__frt-panel *{box-sizing:border-box}' +
    '.__frt-head{display:flex;align-items:center;justify-content:space-between;padding:0 4px 0 14px;' +
      'border-bottom:1px solid rgba(127,127,127,.25);flex:none;font-weight:600;font-size:16px}' +
    '.__frt-body{overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:4px 12px 12px;flex:1}' +
    '.__frt-h{font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.04em;opacity:.6;margin:14px 0 2px}' +
    '.__frt-row{display:flex;align-items:center;gap:6px;min-height:48px;padding:2px 0;border-bottom:1px solid rgba(127,127,127,.15)}' +
    '.__frt-lab{flex:1;min-width:0}' +
    '.__frt-key{font-weight:600;font-size:13px;overflow-wrap:anywhere}' +
    '.__frt-hint{font-size:11px;opacity:.65}' +
    '.__frt-now{font-size:12px;color:#0a84ff;padding:2px 0 4px}' +
    '.__frt-panel button{min-width:44px;min-height:44px;margin:0;border:0;border-radius:10px;background:rgba(127,127,127,.18);' +
      'color:inherit;font:600 15px -apple-system,system-ui,sans-serif;padding:0 10px;touch-action:manipulation}' +
    '.__frt-panel input[type=number]{width:84px;height:44px;margin:0;font:16px -apple-system,system-ui,sans-serif;padding:0 6px;' +
      'border:1px solid rgba(127,127,127,.4);border-radius:8px;background:transparent;color:inherit;text-align:right}' +
    '.__frt-panel input[type=checkbox]{width:24px;height:24px;margin:0 10px}' +
    '.__frt-actions{display:flex;flex-wrap:wrap;gap:8px;padding:8px 12px;border-top:1px solid rgba(127,127,127,.25);flex:none}' +
    '.__frt-actions button{flex:1 0 auto}' +
    '.__frt-panel button.__frt-primary{background:#0a84ff;color:#fff}' +
    '.__frt-pre{font:11px/1.4 ui-monospace,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere;margin:4px 0;' +
      'background:rgba(127,127,127,.12);border-radius:8px;padding:8px}' +
    '.__frt-msg{font-size:12px;min-height:18px;padding:2px 12px 0;opacity:.8;flex:none}' +
    '.__frt-copy{width:100%;height:120px;font:11px ui-monospace,Menlo,monospace;margin:6px 0}' +
    '@media (prefers-color-scheme: dark){.__frt-panel{background:#1c1c1e;color:#f2f2f7}}';
  let tuneCss = false, tuneBtn = null, tunePanel = null, tuneTimer = 0;
  function ensureTuneCss() {
    if (tuneCss) return;
    const st = document.createElement('style');
    st.textContent = TUNE_CSS;
    (document.head || document.documentElement).appendChild(st);
    tuneCss = true;
  }
  const mkc = (tag, cls, text) => { const n = mk(tag, null, text); if (cls) n.className = cls; return n; };

  // Re-run every second (Instagram re-renders a lot; if it drops the button, it comes back).
  function ensureTuneButton() {
    try {
      if (!CFG.tuning || !document.body) return;
      if (tuneBtn && tuneBtn.isConnected) return;
      ensureTuneCss();
      tuneBtn = mkc('button', '__frt-btn');
      tuneBtn.type = 'button';
      tuneBtn.setAttribute('data-fr-tune', 'button');
      tuneBtn.setAttribute('aria-label', 'Friction tuning');
      tuneBtn.appendChild(mk('span', null, 'ƒ'));
      tuneBtn.addEventListener('click', (e) => {
        try { e.stopPropagation(); if (tunePanel) closeTune(); else openTune(); } catch (_) {}
      });
      document.body.appendChild(tuneBtn);
    } catch (_) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ensureTuneButton);
  else ensureTuneButton();

  function openTune() {
    try {
      if (!CFG.tuning || tunePanel || !document.body) return;
      ensureTuneCss();
      const p = mkc('div', '__frt-panel');
      p.setAttribute('data-fr-tune', 'panel');
      p.setAttribute('role', 'dialog');
      p.setAttribute('aria-label', 'Friction tuning');
      // Keep the panel's taps and keys away from Instagram's handlers.
      for (const ev of ['click', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'keydown', 'keyup', 'keypress', 'input', 'change', 'wheel']) {
        p.addEventListener(ev, (e) => { try { e.stopPropagation(); } catch (_) {} });
      }
      const head = mkc('div', '__frt-head', 'Friction tuning');
      const close = mkc('button', null, '✕');
      close.type = 'button';
      close.setAttribute('aria-label', 'Close');
      close.setAttribute('data-fr-tune', 'close');
      close.onclick = () => closeTune();
      head.appendChild(close);
      const body = mkc('div', '__frt-body');
      const msgEl = mkc('div', '__frt-msg');
      msgEl.setAttribute('data-fr-tune', 'msg');
      const say = (t) => { msgEl.textContent = t; };
      const inputs = new Map(); // key -> <input>
      const fieldSpec = new Map(); // key -> its PANEL field (range)

      const info = mkc('pre', '__frt-pre');
      info.setAttribute('data-fr-tune', 'info');
      body.appendChild(info);

      const section = (t) => body.appendChild(mkc('div', '__frt-h', t));
      // text: the plain name shown big; the key goes small after the hint (what Copy calls it).
      const label = (key, hint, text) => {
        const lab = mkc('div', '__frt-lab');
        lab.appendChild(mkc('div', '__frt-key', text || key));
        const small = [hint, text ? key : ''].filter(Boolean).join(' · ');
        if (small) lab.appendChild(mkc('div', '__frt-hint', small));
        return lab;
      };
      const numRow = (key, value, hint, step, placeholder, track = true, text) => {
        const r = mkc('div', '__frt-row');
        const inp = mk('input');
        inp.type = 'number';
        inp.step = String(step);
        inp.min = '0';
        inp.setAttribute('inputmode', 'decimal');
        inp.setAttribute('data-fr-key', key);
        inp.value = value == null ? '' : String(value);
        if (placeholder != null) inp.placeholder = String(placeholder);
        const dec = Math.max(decimals(step), decimals(value == null ? 0 : value));
        const bump = (dir) => {
          const cur = parseFloat(inp.value);
          const base = finite(cur) ? cur : (parseFloat(inp.placeholder) || 0);
          inp.value = String(+Math.max(0, base + dir * step).toFixed(dec));
        };
        const minus = mk('button', null, '−'), plus = mk('button', null, '+');
        minus.type = plus.type = 'button';
        minus.setAttribute('aria-label', key + ' minus');
        plus.setAttribute('aria-label', key + ' plus');
        minus.onclick = () => bump(-1);
        plus.onclick = () => bump(1);
        r.appendChild(label(key, hint, text)); r.appendChild(minus); r.appendChild(inp); r.appendChild(plus);
        body.appendChild(r);
        if (track) inputs.set(key, inp);
        return inp;
      };
      const boolRow = (key, checked, hint, text) => {
        const r = mkc('label', '__frt-row');
        const cb = mk('input');
        cb.type = 'checkbox';
        cb.checked = !!checked;
        cb.setAttribute('data-fr-key', key);
        r.appendChild(label(key, hint, text)); r.appendChild(cb);
        body.appendChild(r);
        inputs.set(key, cb);
      };

      body.appendChild(mkc('div', '__frt-hint',
        'Change one thing, Save, use Instagram for a while. Feel a later point with "Jump to pressure". ' +
        'When it feels right, Copy and send it: new defaults need the owner\'s OK.'));

      section('Session');
      numRow('intensity', finite(tune.intensity) ? tune.intensity : null,
        'override of the app setting; empty = use the app (' + (Number(CFG.intensity) || 0) + ')', 0.1, Number(CFG.intensity) || 0, true, 'Intensity (x everything)');
      numRow('uiScale', finite(tune.uiScale) ? tune.uiScale : null,
        'UI size in % (100 = Instagram as it comes; try 105-110); empty = 100', 5, 100, true, 'UI size');
      // Jump to a point in a session, to feel it now (applies at once, not saved).
      const jump = (key, labelText, value, hint, step, btnText, name, fn) => {
        const inp = numRow(key, value, hint, step, null, false, labelText);
        inp.setAttribute('data-fr-key', key);
        const r = mkc('div', '__frt-row');
        const b = mkc('button', null, btnText);
        b.type = 'button';
        b.setAttribute('data-fr-tune', name);
        b.onclick = () => {
          const v = parseFloat(inp.value);
          if (!finite(v) || v < 0) { say(labelText + ' must be a number >= 0'); return; }
          say(fn(v));
          refresh();
        };
        r.appendChild(b);
        body.appendChild(r);
      };
      jump('pressure', 'Jump to pressure', +pr.p.toFixed(1), 'to feel that point now (100 = full); counting goes on from there', 10, 'Set pressure', 'set-pressure',
        (v) => { window.__friction.setPressure(v); return 'Pressure set to ' + v; });

      // The cards.
      const listed = new Set(), nowLines = [];
      const field = (f) => {
        listed.add(f.k);
        const def = getPath(DEFAULTS, f.k), cur = currentOf(f.k);
        if (typeof def === 'boolean') { boolRow(f.k, cur, f.h, f.l); return; }
        const inp = numRow(f.k, cur, 'default ' + def + (f.h ? ' · ' + f.h : ''), f.step || (def >= 100 ? 50 : def >= 1 ? 1 : 0.01), def, true, f.l);
        fieldSpec.set(f.k, f);
        inp.__frInit = inp.value;
      };
      for (const c of PANEL) {
        section(c.title);
        if (c.now) { const n = mkc('div', '__frt-now'); n.setAttribute('data-fr-tune', 'now'); body.appendChild(n); nowLines.push([n, c.now]); }
        if (c.effect) { listed.add('effects.' + c.effect); boolRow('effects.' + c.effect, EFFECTS[c.effect], EFFECT_NAMES[c.effect], 'On'); }
        for (const f of c.fields) field(f);
      }
      const others = tunableKeys().filter((k) => !listed.has(k));
      if (others.length) { section('Other'); for (const k of others) field({ k, l: k }); }

      section('App fixes (not friction)');
      for (const k in EFFECT_NAMES) if (!listed.has('effects.' + k)) boolRow('effects.' + k, EFFECTS[k], EFFECT_NAMES[k]);

      section('Log (last ' + RING_MAX + ')');
      const logEl = mkc('pre', '__frt-pre');
      logEl.setAttribute('data-fr-tune', 'log');
      body.appendChild(logEl);

      const actions = mkc('div', '__frt-actions');
      const btn = (text, name, fn, primary) => {
        const b = mkc('button', primary ? '__frt-primary' : null, text);
        b.type = 'button';
        b.setAttribute('data-fr-tune', name);
        b.onclick = () => { try { fn(); } catch (e) { say('Error: ' + (e && e.message)); } };
        actions.appendChild(b);
      };
      btn('Save', 'save', () => {
        const next = {}, bad = [];
        for (const [key, inp] of inputs) {
          if (key.startsWith('effects.')) { if (!inp.checked) setPath(next, key, false); continue; }
          if (key === 'uiScale') {
            if (inp.value.trim() === '') continue;
            const v = parseFloat(inp.value);
            if (finite(v) && v >= UI_SCALE.min && v <= UI_SCALE.max) { if (v !== 100) next.uiScale = v; } else bad.push(key + ' (' + UI_SCALE.min + '-' + UI_SCALE.max + ')');
            continue;
          }
          if (key === 'intensity') {
            if (inp.value.trim() === '') continue;
            const v = parseFloat(inp.value);
            if (finite(v) && v >= 0) next.intensity = v; else bad.push(key);
            continue;
          }
          const def = getPath(DEFAULTS, key);
          if (typeof def === 'boolean') { if (inp.checked !== def) setPath(next, key, inp.checked); continue; }
          // Untouched: keep the exact value (and don't re-check a range it was saved under).
          if (inp.value === inp.__frInit) { const cur = currentOf(key); if (cur !== def) setPath(next, key, cur); continue; }
          const f = fieldSpec.get(key) || {};
          const v = parseFloat(inp.value);
          const lo = f.min != null ? f.min : 0, hi = f.max != null ? f.max : Infinity;
          if (!finite(v) || v < lo || v > hi) { bad.push(key + (f.min != null || f.max != null ? ' (' + lo + '-' + hi + ')' : '')); continue; }
          if (v !== def) setPath(next, key, v);
        }
        if (bad.length) { say('Not saved, not a valid number: ' + bad.join(', ')); return; }
        saveTune(next);
        say('Saved and applied');
        refresh();
      }, true);
      btn('Reset', 'reset', () => {
        resetTune();
        closeTune();
        openTune();
        if (tunePanel) { const m = tunePanel.querySelector('[data-fr-tune="msg"]'); if (m) m.textContent = 'Reset to defaults'; }
      });
      // Clipboard, or a selectable text box when WKWebView refuses the clipboard.
      const copyOut = (text, what) => {
        const done = 'Copied the ' + what;
        const fallback = () => {
          try {
            const old = body.querySelector('[data-fr-tune="copy-text"]');
            if (old) old.remove();
            const ta = mkc('textarea', '__frt-copy');
            ta.value = text;
            ta.readOnly = true;
            ta.setAttribute('data-fr-tune', 'copy-text');
            body.insertBefore(ta, body.firstChild);
            body.scrollTop = 0;
            ta.focus(); ta.select();
            let ok = false;
            try { ok = document.execCommand('copy'); } catch (_) {}
            say(ok ? done : 'Select the text above and copy it');
          } catch (_) { say('Copy failed'); }
        };
        try { navigator.clipboard.writeText(text).then(() => say(done), fallback); } catch (_) { fallback(); }
      };
      btn('Copy', 'copy', () => copyOut(JSON.stringify(effectiveConfig(), null, 1), 'effective config'));
      btn('Log', 'copy-log', () => copyOut(RING.join('\n') || '(empty)', 'log'));
      btn('Layout', 'copy-layout', () => copyOut(JSON.stringify(layoutProbe()), 'layout'));
      // Report: in the app, close the panel so the native screenshot shows the page, wait two
      // frames for it to repaint, then hand the report to the app (it adds the screenshot and
      // files it). Without the app there is no screenshot: copy the same report instead.
      // The payload is built at send time, so the 'report: ...' line is logged after it and is
      // never inside its own report.
      btn('Report', 'report', () => {
        if (!hasApp()) {
          copyOut(JSON.stringify(buildReport(), null, 1), 'report');
          log('report: no app, copied instead');
          return;
        }
        closeTune();
        afterTwoFrames(() => {
          post(buildReport());
          log('report: sent to the app');
        });
      });

      function refresh() {
        try {
          const c = effectiveConfig();
          const n = JSON.stringify(tune) === '{}' ? 'none' : JSON.stringify(tune).length + ' chars';
          info.textContent =
            'engine   ' + (c.engine || '-') + '\napp      ' + (c.app || '-') +
            '\nsurface  ' + (c.surface || 'none') + '   minutes ' + c.minutes.toFixed(1) +
            '\npressure ' + c.pressure.toFixed(1) + '   friction ' + Math.round(c.strength * 100) + ' %' +
            '\nintensity ' + c.intensity + ' (app ' + c.appIntensity + ')   M ' + c.M + '   ' + c.condition +
            (c.experiment ? ' day (experiment)' : '') +
            '\nscroll decel ' + c.scrollDecel + '   overrides ' + n;
          logEl.textContent = RING.join('\n') || '(empty)';
          for (const [el, fn] of nowLines) { try { el.textContent = fn(); } catch (_) {} }
        } catch (_) {}
      }
      refresh();
      tuneTimer = setInterval(refresh, 1000);

      p.appendChild(head); p.appendChild(body); p.appendChild(msgEl); p.appendChild(actions);
      document.body.appendChild(p);
      tunePanel = p;
    } catch (e) { log('tuning panel error', e && e.message); }
  }
  function closeTune() {
    try { clearInterval(tuneTimer); if (tunePanel) tunePanel.remove(); } catch (_) {}
    tunePanel = null;
  }

  // Bug report (tuning panel "Report"). Contract with the app (message handler "friction"):
  //   { type: 'report', at: ISO time, path: location.pathname (no query / hash),
  //     status: effectiveConfig() (what Copy gives), logs: [log lines, oldest first] (what Log
  //     gives), layout: layoutProbe() (what Layout gives), trimmed?: true }
  // Each part that throws becomes { error: message }; the report still goes. Over REPORT_MAX
  // characters of JSON, layout.fixed / .dialogs / .inputs are cut from the end, then logs from the
  // oldest, and trimmed: true is set.
  const REPORT_MAX = 200 * 1024;
  function buildReport() {
    const part = (fn) => { try { return fn(); } catch (e) { return { error: String((e && e.message) || e) }; } };
    const r = {
      type: 'report', at: part(() => new Date().toISOString()), path: part(() => location.pathname),
      status: part(effectiveConfig), logs: part(() => RING.slice()), layout: part(layoutProbe),
    };
    try {
      const big = () => JSON.stringify(r).length > REPORT_MAX;
      if (big()) {
        r.trimmed = true;
        const L = r.layout || {};
        for (const k of ['fixed', 'dialogs', 'inputs']) while (Array.isArray(L[k]) && L[k].length && big()) L[k].pop();
        while (Array.isArray(r.logs) && r.logs.length && big()) r.logs.shift();
      }
    } catch (_) {}
    return r;
  }
  // Two animation frames (rAF inside rAF), so a just-closed panel is off screen before the app
  // takes its screenshot; a timer stands in if rAF never fires (e.g. a hidden page). Runs once.
  function afterTwoFrames(fn) {
    let done = false;
    const go = () => { if (done) return; done = true; try { fn(); } catch (_) {} };
    try { requestAnimationFrame(() => { try { requestAnimationFrame(go); } catch (_) { go(); } }); } catch (_) {}
    setTimeout(go, 100);
  }
  window.__friction.tuning = { effective: effectiveConfig, open: openTune, close: closeTune, report: buildReport };

  log('friction loaded, intensity', M, 'condition', condition, 'pressure', pr.p.toFixed(1),
    'engine', CFG.engine || '-', 'app', CFG.app || '-');
})();
