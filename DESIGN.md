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
4. **Ramp, don't wall.** Friction starts mild and grows with time on the surface. Grace periods
   before colour drain (5 min) and sticky swipes (3 min).
5. **Fade, never snap.** Visual changes transition (colour returns over 2 s when you leave a surface).
6. **Never touch what matters.** DMs, profiles, posting, stories you open on purpose, settings and
   login: zero friction, always. A mutation request (like, comment, follow) is never delayed.
7. **No flash of the next reel.** A video stays hidden until friction releases it.

## Prospective: friction redesign (agreed direction, not implemented)
The current engine still uses the time-based ramp above. This is where it's heading. The numbers
are set with the owner before anything is built (CLAUDE.md rule 7). Once it ships, it replaces
principle 4's "grows with time on the surface".

1. **Pressure, not time.** One shared pressure score drives all friction. A reel adds pressure when
   it first *appears* on screen, not when it plays. Feed posts and Explore opens add pressure too,
   each with its own scaling, and each surface turns pressure into friction with its own curve.
2. **Exponential growth, no ceiling.** Friction grows exponentially with pressure. There is no
   overall cap.
3. **Linear decay with time away.** Pressure drops by a fixed amount per hour outside the app.
   Friction should be easier to gain than to lose, so a big binge takes proportionally longer to
   wear off. This replaces the current "reset after 10 minutes away".
4. **Hard per-event caps.** However high pressure gets, each effect has a limit: the longest single
   loading hold, the most of a video's playback that can be spent buffering, the highest
   spring-back chance, and a saturation floor.
5. **Fewer effects.**
   - Core: the loading hold between reels, and occasional mid-video buffering.
     Proposed as core: the load-more hold on the feed and Explore.
   - Secondary, capped: sticky swipes.
   - Colour drain: much milder, or off. It must never feel forced or obvious.
   - Dropped: late audio and tap delay.
   - Beta only, after testing with others: temporary quality dips, and staggered Explore thumbnails.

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
