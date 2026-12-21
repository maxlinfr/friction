# Friction: design principles

Read with CLAUDE.md. These are the judgement calls already made; agents check their work against
them. Changing one is a conversation with the owner, not an implementation detail.

## Friction feel
1. **It should read as bad wifi or a clunky app, never as a nag.** No popups, timers, counters,
   guilt copy or "you've been scrolling for X minutes". If a user could screenshot it and say
   "the app is judging me", it's wrong.
2. **Never show a paused state.** Buffering uses `playbackRate = 0`, not `pause()`, so Instagram's
   own paused UI never appears. Spinners imitate Instagram's own loading indicator.
3. **Nothing mechanical.** Every delay has lognormal jitter. No fixed intervals someone could learn.
4. **Free, then a ramp, never a wall.** Friction follows the pressure (below): none at all for
   the first few reels, so a quick check is plain Instagram, then a curve that starts flat. Even
   far past 100 you can still scroll; it is just slow.
5. **Fade, never snap.** Visual changes transition (colour returns over 2 s when you leave a surface).
6. **Never touch what matters.** DMs, profiles, posting, stories you open on purpose, settings and
   login: zero friction, always. A mutation request (like, comment, follow) is never delayed.
7. **Loading comes first, never mid-play.** A reel never plays, even for a moment, before its
   loading hold. On Reels the video stays visible: its frozen first frame under our loading overlay
   is the loading screen (owner decision 2026-12-09; hiding it showed Instagram's thumbnail and then
   a blank). When the hold ends, the video plays at once: the real loading happened behind the
   overlay. (The feed has no video friction for now, see below.)

## Pressure (owner 2026-12-21; replaces the reel allowance of 2026-12-19, which replaced the time ramp)
One score drives all friction: how much of the endless parts you have taken in. 100 = full
friction, and the score goes on past 100. Each thing you do adds points; 50 reels is only the
benchmark that sets a reel's worth, so any mix (40 reels and some feed, say) can reach 100.
- **Basis.** Public data has no distribution of binge lengths. The best anchor is Hunt et al. 2018
  (college students, ~18–22): limiting each app to ~10 min a day reduced loneliness and depression.
  Regret studies (Guo et al., CHI 2025) find regret follows unintended use more than length, so the
  free part covers a quick deliberate check, not a "typical" session (typical is what Instagram
  achieves, not what's healthy).
- **Points:** a reel 2 (so ~50 reels, about 10 minutes of pure Reels at the owner's measured pace of
  ~5 a minute, reach 100), once it plays on screen after its loading hold (one flung past while
  loading adds nothing); a long reel 2 more per 12 s of playing, but not after 2 minutes without a
  touch. On the feed a photo post 1 once it reaches the middle of the screen, and a video post 2,
  like a reel (owner 2026-12-21), once its video plays there, with the same 2 per 12 s. An Explore
  "load more" 2. Plain time in the app does **not** count (owner: DMs, profiles and posting must
  stay free, or people do them in the real app, one tap from its Reels).
- **Free up to 10** (about 5 reels, a quick check): no hold, no pause, nothing. The first try had
  15 of 50 reels free; the owner found the free part too long against the ramp, so the ramp felt
  abrupt.
- **Then a parabola** (strength = u², u = 0 at 10 to 1 at 100, and on past 1), switchable to an
  exponential in the tuning panel. No separate "drift zone": a flat start already is one.
- **Every effect is set by its value at 100,** times the intensity. A hold whose average is below
  its floor comes only now and then, at the floor, so nothing flashes up for a few ms.
- **Past 100 the waits keep growing** (owner 2026-12-21: more reels, more pressure) up to a cap: the
  loading hold 5 s at 100, at most 15 s (reached around 165, ~83 reels); the "load more" pause
  2.5 s, at most 7.5 s; buffering 2 s, at most 6 s. How often buffering comes, colour drain,
  sticky swipes and heavy scrolling stay at their 100 value.
- **Away:** 20 points (10 reels) come off per hour the app is closed or in the background, linearly.
  Pages without friction neither add nor take off. There is no 10-minute session reset.
- **Effects:** core = the loading hold before a reel and mid-reel buffering, plus the "load more"
  pause; secondary = sticky swipes (capped, still unconfirmed on the phone); colour drain milder
  (75 % at 100; the owner has it off); heavy scrolling optional. Dropped: late audio (removed
  2026-12-19) and tap delay. Beta only, after testing with others: quality dips, staggered Explore
  thumbnails. Not built: a separate curve per surface.
- **At 100** a reel waits ~5 s to load and buffers ~2 s every ~8 s of watching: about half the time
  on Reels is waiting, so leaving is the nicer option, but it is never blocked.

**Decided 2026-12-01, being built in the current round**
- ~~**Feed videos are tap-to-play.**~~ **Dropped 2026-12-10 (owner, report #7):** Instagram's own
  tap pauses a feed video, so it took several taps to play. Feed videos now autoplay through the
  normal loading hold, like Reels. The tap-to-play code was removed on 2026-12-14 (it's in git
  history).
- **No video friction on the feed, for now** (owner 2026-12-12): feed videos play straight away,
  with no loading hold or buffering. Reels keep it. Load-more holds on the feed stay.
- **The loading overlay covers only the video's visible area,** never the rest of the post.
- **Scrolling back is free.** A reel or feed video you've already watched plays straight away when you
  scroll back to it, like cached content on a slow connection. Friction targets *new* content;
  rewatching isn't the doomscroll loop. Mid-video buffering still applies. If Instagram has recycled
  the player, a fresh hold is fine, since it reads as the cache being cleared.
- **App chrome, not page tweaks** (owner 2026-12-14). Parts that belong to the app are handled like
  app chrome instead of patched one Instagram layout at a time:
  - *Comment bar:* Instagram's own "Add a comment" bar (emoji row, @-suggestions, Reply, Post all
    still Instagram's) always ends at the bottom line: above the tab bar, above the keyboard when it
    is up, else the screen bottom. The boxes around it are sized to end there, so it can't be cut
    off or scroll away, and the list fills the rest. Not position:fixed (inside Instagram's sheet a
    fixed bar wasn't painted on the phone, report #15). In the Reels sheet it moves with the sheet
    when dragged. Only styled, never moved in the DOM. In the app only ("UI: comment bar").
  - *Bottom gap:* in the app, a text box at the bottom (DM composer, comment bar) ends 23 px above
    the screen's bottom (46 was too high), not on the edge. The chat or comment list above it gets
    shorter, so nothing is covered. None while the keyboard is up (the box sits on the keyboard),
    above the tab bar, or on phones without a home indicator. It comes back the moment the text
    box lets go of focus, so closing the keyboard never shows the box on the edge.
  - *Reels comments sheet:* Instagram lays it out for Safari's bottom toolbar (its column ends 96 px
    short). Nothing inside it is resized (shrinking it opened it part way, #17; growing it snapped
    it to full screen, #19/#20). The whole sheet is moved down instead, so its bar ends on the same
    line, from its first frame (where Instagram rests the sheet is remembered). The page is locked
    while the sheet is open, so with the keyboard up the engine raises the sheet itself until the
    bar sits on the keyboard. No mid-video buffering while the comments are open (friction is for
    scrolling, not for reading or writing comments; owner 2026-12-14).
  - *Keyboard:* a downward swipe anywhere (not on the text box itself) closes it, like Messages.
  - *Page lock:* a page that is one fixed screen (a DM thread, a post's comments page) never scrolls
    as a page; the app holds it at the top natively. Their lists scroll inside.
  - *Considered:* a fully native comment bar (always robust, but loses Instagram's emoji row and
    @-suggestions). Kept in reserve if the pinned bar keeps breaking.
- **Heavy scrolling on the feed** means momentum, not recoil. Each flick glides less far as friction
  builds, so covering the same distance takes more swipes, while dragging still tracks the finger
  1:1. It's done through the native scroll view's deceleration rate. Off by default until the owner
  tunes it.
- **Full screen on Reels and stories only.** There, the content runs under the Dynamic Island,
  top to bottom. Every other page starts below the status bar, so Instagram's header never covers
  the clock. A full-screen popup opened over a reel (Share) also starts below it (#24), so its
  close button is never under the Dynamic Island.
  - *How:* the web view is full screen. When the keyboard is up, on every page, it shrinks to sit
    above the keyboard, animated with the keyboard's own curve, so iOS never pans the page (the pan
    misplaced the caret and carried headers along; DMs since round 2, every page since 2026-12-14).
    The app tells the engine the keyboard state; the tab bar steps aside while it is up.
  - On non-Reels pages the engine leaves a gap the size of the top inset, filled with a strip in
    Instagram's own page colour (dark mode is rgb 12,16,20, not black).
  - It moves top bars down and pads full-height screens (DMs) inside their own box, so the
    keyboard handling is untouched. The strip sits under Instagram's popups.
  - Layout, not friction: it applies every day and at every intensity, and can be switched off
    ("UI: gap") in the tuning panel.
  - It needs the top inset to reach the page, via `env(safe-area-inset-top)` or, as a fallback,
    the app reporting it natively.
- **Reels dock.** On Reels, Instagram's white tab bar becomes a dock: black at the bottom fading
  to clear, blurring the video behind it, with white icons. The reel's caption and buttons sit
  above it. The tab bar's icons sit a little lower everywhere. This is styling, not friction: it
  applies on every day and intensity, and can be switched off in the tuning panel.
- **Videos start with sound** (owner 2026-12-14), on the feed and Reels, in the app only: through
  Instagram's own sound toggle, so its icon agrees. A mute the user picks is kept until the app is
  reopened. Not friction; can be switched off ("UI: … start with sound").
- **Reels taps work like the app** (decided 2026-12-02, revised 2026-12-09). Taps on a reel's video
  are the engine's, not Instagram's (Instagram muted on touch, so a double tap also toggled sound).
    Instagram is told a tap's touch was cancelled: with no end at all it held the press and the
    reel froze (#23); a cancel made to look like a slide-off it never let go of either. It takes
    the cancel as a tap and flashes its mute icon (the toggle itself is undone); right after
    a tap the engine hides small unlabelled icons near the reel's centre before they paint, and
    keeps that icon hidden (#25, #26).
  - One tap pauses: a play symbol in the middle, and a see-through sound button above it that
    toggles sound through Instagram's own mute (so it carries to the next reels). Tap again to play.
  - A double tap pops a heart and presses the reel's own Like: never unlike, never a comment's like.
    It never pauses or touches the sound. The single tap waits about a quarter second for it.
  - Taps on real controls (like, comment, share, profile, caption, follow, the tab bar) are never
    touched. Swiping between reels is untouched.
  - The pause is the user's own, so our overlay is a paused state on purpose (principle 2 is about
    friction). It ends when the reel changes or scrolls away.
  - Reels only, for now. Styling, not friction: every day and
    intensity, and it can be switched off in the tuning panel.
- **Developer tools, for dev builds only:** a "Live engine" switch, so the engine updates from GitHub
  without re-sideloading, and an on-phone tuning panel. Both must be removed for TestFlight and the
  App Store (guideline 2.5.2).
  - **Report** (decided 2026-12-09), in the tuning panel. It opens a native sheet showing what will
    be sent: the owner's description, device info, engine status, the log, the page layout (which
    can include text on the page, such as DMs) and, if switched on, a screenshot. Nothing leaves
    the phone until the owner taps Send.
  - It goes to a **private** GitHub repo (default `maxlinfr/friction-reports`) as an issue plus
    files. It must never go to `maxlinfr/friction`, which is public; the app refuses that repo.
  - The GitHub token is pasted on the phone and kept only in the iOS Keychain (this device only).
    It is never in the repo, logs or settings.
  - Dev-only like the rest: compile it out, or replace it, for TestFlight and the App Store, since
    beta testers won't have a token.

**Still to decide**
- Does time in DMs or profiles count as "away" for decay? The proposal is yes.
- The numbers: pressure per reel, post and Explore open; the growth rate; the decay per hour; and
  each cap.
- Whether the load-more hold stays a core effect.

## App UI (wrapper and later the hub)
1. **Plain and native.** System fonts, system colours, SF Symbols, light and dark mode. No brand
   theatre; the app should feel like a utility.
2. **Out of the way.** Settings live in iOS Settings until there's a real reason for in-app UI.
3. **No Instagram name, logo or look-alike** in the app name, icon or screenshots (App Store review).
   Frame it as digital wellbeing.
4. **Hub (Phase 3):** a home screen of plain tiles, one per site. Opening a site should feel like
   opening that site, not a dashboard.

## Stats and experiment
1. Stats are opt-in to view (`#friction`), local-only, and exportable as a code the user chooses to send.
2. The stats panel is the one place we may look like our own UI; keep it small and neutral.
