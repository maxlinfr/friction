# Friction audit (2026-12-21)

A read-only audit of the codebase at commit `9b6772e` (branch `feat/batch1`). It covers the engine, the tests and their git history, the hooks, CI and the Swift shell. Line numbers refer to that commit.

**Headline:** the friction itself is about 1,450 lines and reasonably solid. It's wrapped in about 2,700 lines that aren't friction: Instagram UI reskinning, remote-debugging probes and the tuning panel.

The test history is better than feared. Assertion changes line up with owner decisions recorded in DESIGN.md, and the core tests have an ON-day control. But the main safety net is mostly vacuous, and the suite has a flaky test.

**Suite:** 207 tests, **4 min 19 s** locally (3 workers), 206 passed and **1 failed**. That test passed 6 of 6 when rerun alone, so it's flaky (item 4).

## Ranked findings, worst first

**1. Swallowed errors make "no errors thrown" untestable.** [friction.js](Friction/Resources/friction.js): 197 empty `catch (_) {}`, and only 4 of 230 catches log anything.
- The test fixture fails a test on any uncaught page error ([helpers.js:188-194](tests/helpers.js#L188-L194)), but the engine swallows nearly everything first.
- A typo that throws a ReferenceError inside `syncGap` turns that feature off silently: on the phone, in tests and in Reports.
- The Phase 1 "no errors thrown" checkbox can't actually fail.
- **Fix:** keep rule 3, but enforce it in one place. A `hook(name, fn)` wrapper at each entry point (timers, listeners, monkeypatches) records the first error per name in the log ring and in `window.__frErrors`. The fixture asserts `__frErrors` is empty. Remove the nested inner try/catches. Expect some hidden failures to surface when you do this.

**2. Most of the engine isn't friction.** By section:

| Section | Lines |
|---|---|
| Friction core (pressure, network, overlay, hold, stall, colour, sticky swipes, stats) | ~1,450 |
| Reels tap emulation | 828 |
| Status-bar gap, dock, popup inset | 525 |
| Keyboard, page lock, comment bar, comments sheet | 469 |
| Tuning panel and Report | 460 |
| Debug probes | ~250 |
| App-nag dismissal and bounce | 105 |
| Sound-on | 66 |

- These are recorded as owner decisions in DESIGN.md, so this is a scope problem, not hidden slop. But it's the opposite of "the core idea is simple."
- The tap code ([friction.js:2748-3575](Friction/Resources/friction.js#L2748-L3575)) is the worst of it. It swallows Instagram's pointer-ups, sends it fake `pointercancel`/`touchcancel` events and replays synthetic taps. It holds back Instagram's `muted` writes and hides its mute icon by guessing at "small unlabelled svgs near the centre."
- It has needed fixes for reports #8, #16, #23, #25 and #26. Fighting Instagram's own gestures is the likeliest way to break Instagram, which rule 3 exists to prevent.
- **Fix:** delete taps, sound-on and the comments-sheet placement, or move all the "UI:" features into a separate `chrome.js` that only the app injects, with its own tests. `friction.js` should contain only friction.

**3. The Reels loading hold is protected by about seven stacked fallbacks.** [friction.js:2017-2468](Friction/Resources/friction.js#L2017-L2468):
- preload at playbackRate 0
- overrides of the `playbackRate`, `defaultPlaybackRate` and `muted` setters on `HTMLMediaElement.prototype`, for every video on the site
- a motion guard driven by events plus a 250 ms poll
- `seekBack`
- an 8 s cap that switches preloading off for the session
- a play() retry after `sleep(150)`
- a 1 s watchdog

The comments admit the reason: "Safety net (can't be verified off the phone)". The root cause is one choice: preloading behind the overlay so the wait is max(fake, real) rather than fake + real. That makes friction *shorter* and costs about 350 lines plus global setter overrides.
- **Fix (owner's call):** drop the preload. Call the real `play()` at release and keep the overlay until `playing`. A little extra real loading time is the product working as intended.

**4. The flaky test exposes a timing-window bug.** [holdlock.spec.js:165](tests/holdlock.spec.js#L165) failed with Instagram receiving a `volumechange` it shouldn't have.
- The engine hides its own events by matching them inside a 1,000 ms window (`OWN_EV_MS`, [friction.js:2040](Friction/Resources/friction.js#L2040)). Media events arrive as queued tasks, so on a busy machine (or phone) they can land outside the window.
- [playwright.config.js:10-12](playwright.config.js#L10-L12) already admits random timeouts at 6+ workers, and was patched by dropping to 3 workers.
- **Fix:** match each event to the write that caused it with a per-element counter and no time expiry. Or delete the need for it (taps and sound-on own most of this). Run CI with `--repeat-each=3` once so flakes surface rather than hide.

**5. Tests that can't fail, or that assert on log wording:**
- `videoSurfaceAttr()` reads `data-fr-v`, which the engine never sets: 14 assertions across [engine.spec.js](tests/engine.spec.js), [playback.spec.js](tests/playback.spec.js) and [tuning.spec.js](tests/tuning.spec.js). The `opacity('v1') === '1'` checks are the same: nothing hides videos any more. **Delete both.**
- `data-fr-ok` is now production code that only exists for tests ([friction.js:1738](Friction/Resources/friction.js#L1738) and 5 writes). **Should assert** on `mediaPlays`/`playState`, which already exist, then remove the attribute.
- 76 assertions match log text, 27 of them in doubletap. For example: `toMatch(/held-back muted=false \(pointerdown\) dropped \(tap\), replaying.../)`. Those expected values were copied from the output. **Should assert** on outcomes, such as the video's muted state and what Instagram received, or on counters in `status()`.
- The sticky-swipes test ([engine.spec.js:310-328](tests/engine.spec.js#L310-L328)) passes when the log says "spring back." **Should assert** that `scrollTop` returned to the previous reel.
- Commit `48cb58d` replaced "the composer's bottom is at vh − 23" with "`--fr-botgap` is 23px", checking the mechanism instead of the result. Commit `4f5914d` turned immediate checks into `expect.poll`. **Should assert** the element's position after `transitionsDone`; that helper exists now.
- Several tests only lock in fallbacks, for example "Instagram pausing the reel right after a tap gets it played again." They go when the fallbacks go.
- **Fine:** pressure.spec derives its numbers from the spec (55 gives strength 0.25 and a 1,250 ms hold), and the OFF-day tests have an ON-day control. No `.skip` or `.only` anywhere.

**6. Most page syncing is done by polling.** One 1 s `setInterval` runs 17 sync functions ([friction.js:221-244](Friction/Resources/friction.js#L221-L244)). A MutationObserver on the whole body runs most of the same set, throttled to 250 ms. Some functions ignore both:
- `syncDock` also retries at `[150, 500, 1200]` ms ([friction.js:753](Friction/Resources/friction.js#L753))
- the layout switch has a `LAYOUT_WAIT 1500` fallback
- `checkHash` waits 300 ms

Every second on the phone, this runs dialog `textContent` scans and `elementsFromPoint` at 5 heights. The root cause is that there's no single "page changed" signal.
- **Fix:** the pushState/popstate wrapper already exists. Make it plus one observer feed a single requestAnimationFrame-scheduled sync. The tick then only handles pressure and the session clock.

**7. Likely bug: the friends' desktop userscript gets the mobile tap emulation.** The tap code checks neither `hasApp()` nor `pointerType`, and the tests drive it with mouse clicks ([doubletap.spec.js:132](tests/doubletap.spec.js#L132)). So clicking a Reel in desktop Chrome probably gets intercepted. Not verified against real desktop Instagram.
- **Fix:** gate every "UI:" effect on `hasApp()`, or leave them out of the userscripts.

**8. Instagram selectors and markers are scattered.**
- `[id^="clipsoverlay"]` appears 9 times.
- English aria-labels ("Like", "Unlike", "Audio is muted", "Close") and the English nag-popup regexes are spread through the file.
- The "skip our own elements" check is written 13 different ways (`[data-fr-tune]`…).
- The magic z-index `2147483646` is used to identify the overlay, in the engine (5 times) and in the tests.
- **Fix:** one `SEL` table at the top, one `isOurs(n)` that checks a single `data-fr-own` attribute, and tests that use that attribute.

**9. Duplicated logic:**
- The gap strip is created twice: `syncGap` [1020-1027](Friction/Resources/friction.js#L1020-L1027) and `topInset` [1045-1052](Friction/Resources/friction.js#L1045-L1052).
- `isFrame` and `inContainer` are the same predicate.
- Three trackers record recent touches: `lastInput`, `fingers` and `lastTouch`.
- Two reel counters disagree on what counts: `countSeen` (pressure) and `countReel` (stats).
- "Biggest visible video" is computed 3 times.
- The FNV hash exists in three places (engine, helpers.js, summarize.py), and nothing checks that they agree.

**10. Remote-debugging code ships in the production engine.** `layoutProbe` (130 lines), `traceKeyboard`, `tapIconProbe`, `flashMissLog`, `checkOverflow` (a `querySelectorAll('*')`), and the "not matched" log lines. They're for diagnosing reports. **Fix:** move them into the dev-only panel file and load it only when `CFG.tuning` is on.

**11. Stale docs and comments:**
- CLAUDE.md engine facts say "Video friction only on reels + feed" and "A held video (Reels and feed)". The engine is Reels-only ([friction.js:2008](Friction/Resources/friction.js#L2008)), and the same bullet then says "No video friction on the feed."
- CLAUDE.md rule 2 says "once it exists"; the generator exists.
- [guard-git.mjs](.claude/hooks/guard-git.mjs) still checks `ALPHA`, which no longer exists.
- DESIGN.md's "being built in the current round" section has all shipped.
- Engine comments at [friction.js:1714](Friction/Resources/friction.js#L1714), [:1734](Friction/Resources/friction.js#L1734) and [:1762](Friction/Resources/friction.js#L1762) talk about hiding videos or a "pure loading screen (no image)"; videos are never hidden now.
- The section numbers run 1, 2, 6, 4, 3.
- [BrowserView.swift:44](Friction/BrowserView.swift#L44) says "in DM threads"; the resize now happens on every page.

**12. Generated userscripts are committed.** That's 2 × 4,144 lines, so every engine commit shows its diff three times. Minor. Mark them `linguist-generated` in `.gitattributes`, or build them in CI and publish from there.

## Guardrails that would stop each pattern coming back

There's no linter, no type checking, and no single verify command. CI runs `check:userscripts` and the tests as separate steps.

| Pattern | Guardrail |
|---|---|
| Silent typos (with 197 swallowed catches, the most dangerous gap) | ESLint `no-undef` and `no-unused-vars`, or `tsc --checkJs --noEmit` on friction.js |
| Empty catch blocks | ESLint `no-empty` with `allowEmptyCatch: false`; only the `hook()` wrapper may catch |
| `innerHTML` (rule 4) | `no-restricted-properties` in ESLint, so CI enforces it, not just the Claude hook |
| Magic delays | `no-restricted-syntax` on `setTimeout`/`setInterval` called with a number literal; delays must be named constants |
| Scattered Instagram selectors | `no-restricted-syntax` on string literals matching `/clipsoverlay\|aria-label=/` outside the `SEL` table |
| Dead test attributes | A small check that every `data-fr-*` used in tests is set somewhere in the engine |
| Log-wording assertions | Expose counters in `status()` and drop `logs()` from assertions (review rule) |
| Hash drift | A golden file of id/date → ON/OFF, checked by one JS test and one Python assert in CI |
| Flakiness | `retries: 0` (already set) plus a one-off `--repeat-each=3` run in CI |
| One command | `npm run verify` = lint + `check:userscripts` + test |

## Right-sized target

- **Keep:** engine.spec (holds, overlay, held vs. not-held requests, OFF day, never-slowed with its ON control), pressure.spec, feed.spec, messages.spec (the contract with Swift), and about 8 playback tests (release always plays; pause cancels cleanly; reused elements).
- **Cut tuning.spec** from 26 tests to 4: overrides apply, invalid values are ignored, hidden without `CFG.tuning`, and Copy works.
- **Delete or move with their features:** doubletap (36), sound (3), chrome (15), gap (25), dock (15), and holdlock (10) if the preload goes.
- **Result:** about 70 tests in under a minute (now 207 in 4.3 min). `friction.js` drops from 4,130 lines to about 1,300–1,500, and tests from 3,892 lines to about 1,200.
- **Hooks are fine as they are:** nothing runs the tests on commit, so nothing slows the dev loop.

## Order of fixes

1. **Guardrails:** ESLint (`no-undef`, `no-empty`, restricted `innerHTML`) plus `npm run verify`.
2. **Error wrapper:** add the `hook()` wrapper and `__frErrors`, then triage whatever surfaces.
3. **Dead tests:** delete the tautological assertions and the `data-fr-ok` dependency.
4. **Owner decisions:** whether UI chrome stays in scope (split it out or delete it), and whether to drop the rate-0 preload. That second one changes the feel, so it's a rule 7 call. These two decide most of the deletions and fix the flaky test as a side effect.
5. **Consolidate:** the `SEL` table and `isOurs`, one sync scheduler, merged input trackers and reel counters, the hash golden test.
6. **Docs:** cut CLAUDE.md's engine facts down to what the code can't tell you, and fix the stale lines in item 11.
