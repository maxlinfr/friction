# Friction

Instagram that gets quietly worse the longer you doomscroll: no popups, no blocking.

The app is a full-screen instagram.com with a script (`Friction/Resources/friction.js`) injected into every page.
Friction only applies on **Reels, Explore and the home feed**. DMs, profiles and posting are never touched.

Everything follows one **pressure** score: 100 = full friction, and it keeps going past 100. A reel adds 2 (so about 50 reels, 10 min of Reels, reach 100), a feed video 2, a feed photo post 1, an Explore "load more" 2; a long reel or video adds 2 more per 12 s. Up to 10 it is free, then friction rises on a parabola through 100 and on, the waits growing until their caps. 20 points come off per hour the app is closed. DMs, profiles and posting never count. Details: DESIGN.md.

| Mechanic | What the user feels | Free (≤ 10) → 100 → cap |
|---|---|---|
| Loading screen (Reels) | frozen first frame, tinted layer + spinner, buttons still visible | none → ~5 s → 15 s |
| Mid-video buffering (Reels) | frame freezes with spinner, then continues | none → ~2 s every ~8 s → 6 s |
| Slow "load more" | feed runs out for a beat, like bad wifi | none → ~2.5 s → 7.5 s |
| Colour drain | saturation creeps down | 100% → 75% |
| Sticky swipes | some swipes spring back on Reels (not yet seen on a phone) | 0% → 15% |
| Heavy scrolling (off by default) | feed flicks stop sooner | iOS normal → a little heavier |

Each delay is `value at 100 × intensity × strength × ε` (within its cap), with ε lognormal (mean 1), so it never feels mechanical.
Video friction is on Reels only; the feed keeps the slow "load more". Intensity (Off / Light / Normal / Strong) lives in **iOS Settings → Friction**.

## Status & roadmap

- ✅ v1 app shell, friction engine, desktop + Safari userscript versions, experiment mode + analysis
- ✅ **Phase 1: feedback loop**: CI simulator screenshots, WebKit engine tests, userscript generator
- ⏳ **Phase 2: TestFlight-ready**: bundle ID, icon, privacy manifest, CI upload
- ⏳ **Phase 3: hub**: Instagram + YouTube Shorts
- 🕓 **Later: Screen Time block + redirect** (waiting on Apple's Family Controls approval)

Details and acceptance criteria: [CLAUDE.md](CLAUDE.md).

## Testing and CI

**Locally (Windows is fine):**

```
npm ci                         # once
npx playwright install webkit  # once
npm test                       # ~200 WebKit tests of the engine against a fake Instagram page (~5 min)
npm run build:userscripts      # regenerate testing/*.user.js after changing friction.js
npm run check:userscripts      # fails if the userscripts are out of date
```

The tests (`tests/`) load `friction.js` into WebKit on a local page that fakes instagram.com
(`/reels/`, `/`, `/explore/`, `/direct/...`) with `<video>` elements and fetch/XHR requests. They use a
fake clock, so delays don't take real time. They check that videos don't play until released, that
the loading overlay comes and goes, that feed requests are held and likes/comments/follows are not,
that OFF days have no friction, that DMs/profiles/posts/settings are never slowed, and that nothing
throws. Windows WebKit can't play video, so a small shim stands in for `play()`/`pause()`; real
playback (frozen frame without Instagram's pause icon) can only be checked on a phone.

**On every push** ([.github/workflows/build.yml](.github/workflows/build.yml)):

| Job | Runner | What it does |
|---|---|---|
| `engine-tests` | Linux | userscripts up to date + the Playwright suite; on failure uploads `playwright-report` |
| `ios` | macOS | unsigned device build → artifact **Friction-unsigned-ipa**; simulator build → boots an iPhone simulator, launches the app, takes 4 screenshots → artifact **screenshots** |

The macOS job only runs when the app bundle can change (`Friction/**`, `project.yml`, workflows) or
when started by hand (Actions → build → Run workflow). Docs-only pushes run nothing. Without a login,
the screenshots show Instagram's logged-out landing page; that's expected.

## Working on this with Claude Code

`CLAUDE.md` holds the standing project rules; Claude Code loads it every session, and
[DESIGN.md](DESIGN.md) holds the design/feel principles.
`.claude/skills/ci-loop/` is the build-review loop: push → GitHub's Mac builds → read failures and
screenshots → fix → repeat. `.claude/agents/` has three helpers (`engine-dev`, `ios-ci`, `reviewer`),
and hooks in `.claude/settings.json` block edits to generated files, HTML-string DOM APIs, secrets and
force-pushes, and ask before feel-default changes or pushes to main.
Requirements on your machine: **git**, **Node.js**, and the **GitHub CLI**
(`winget install GitHub.cli`, then `gh auth login`).

## Getting it on your iPhone from Windows (free)

GitHub's Macs build it; [Impactor](https://github.com/khcrysalis/impactor) (formerly Plume Impactor,
free and open source) signs and installs it.

1. In the **Actions** tab, open the latest `build` run that has a green `ios` job and download
   **Friction-unsigned-ipa** (unzip it to get `Friction-unsigned.ipa`).
2. On Windows 10+, install **iTunes** from apple.com (not the Microsoft Store; Impactor needs its
   drivers to see the phone), then **Impactor** from its
   [GitHub releases](https://github.com/khcrysalis/impactor/releases). Use only that page: you'll give it an Apple ID.
3. **Use a spare Apple ID for signing**, not your main one. Create one at account.apple.com with a different email.
   Your phone stays signed into your main account; the spare one is only ever typed into Impactor.
4. Close iTunes/iCloud, plug in and unlock the iPhone (tap **Trust** if asked), open Impactor, sign in with
   the spare Apple ID, select the `.ipa` and install.
5. On the phone: **Settings → Privacy & Security → Developer Mode → On** (restart), then
   **Settings → General → VPN & Device Management** → trust the spare account.

Free signing expires after **7 days**; re-install with Impactor (app data is kept).
Impactor keeps its signing keys on this PC; don't wipe its data casually, because each new key uses up
one of the free Apple ID's few certificate slots. If it misbehaves: run it as Administrator, install the
Visual C++ Redistributable, and check whether your antivirus is blocking it.

## Shipping to other people

1. **Apple Developer Program** ($99/yr, one account covers every app).
2. Phase 2 above, then create the app in **App Store Connect** and add testers.
3. **TestFlight**: up to 100 internal testers by email (no review) or 10,000 external by link (quick beta review).
4. **App Store review**: no Instagram name/logo in the app name, icon or screenshots; frame it as digital wellbeing.
5. **Screen Time** needs Apple to approve a Family Controls *distribution* request for the app **and each extension**. Submit right after enrolling; extension approvals can take weeks.

## Debugging

Turn on **Settings → Friction → Debug logging** to log every hold/stall/spring-back. On desktop, run
`__friction.status()` in the console. Instagram's web code changes often; if feed delays stop firing,
the friendly-name regex `FEEDISH` in `friction.js` is the first thing to check.
