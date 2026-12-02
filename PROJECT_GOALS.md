# Art Block Puzzle — Project Goals

**Vision:** a polished, modern merge-jigsaw puzzle game built as a pure web app
(HTML/CSS/JS canvas), wrapped for Android via Capacitor. Zero backend
dependency — all progression, economy, and content live on-device. One
codebase powers the browser, the APK, and the PWA.

**Design pillars**

1. **Feel first** — every interaction should be juicy, springy, and honest.
2. **Zero-admin live ops** — new content and tuning ship as static files or
   config, never as server infrastructure.
3. **Offline-first** — the game is fully playable with no network.
4. **Respect the player** — no dark patterns, no forced ads, fair monetization.

---

## A. Core gameplay & modes

### 1. Daily Puzzle
One seeded level per calendar day — identical scramble for every player.
Weekday-driven grid sizes keep difficulty predictable. Local streak counter
with calendar UI.

### 2. Infinite level generator
Any image can become an endless series of seeded scrambles. Difficulty scales
with grid size and chaos factor — content never runs out and no upload queue
is ever needed.

### 3. Level editor
Players pick a photo (gallery or built-in), choose grid size and modifiers,
and get a shareable `ABPM-` code. Players generate the content library for us.

### 4. Star ratings & best scores
Per-level star rating driven by moves-vs-par and time, persisted locally.
Personal bests shown on the level card and win screen.

### 5. Combo multiplier
Consecutive merges without a non-merging swap build a ×2/×3 score multiplier,
shown in the HUD with a decay timer — rewards planning over flailing.

### 6. Smart hint with explanation
Hint highlights the *pair* that belongs together (animated beam between the
two tiles), not just a destination cell. Limited uses per level.

### 7. Undo tokens
Three undos per level restore the previous board state. Limited so skill
stays meaningful, generous enough to remove rage-quit moments.

### 8. Peek (hold-to-preview)
Hold the peek button to faintly reveal the solved image underneath for a
moment — anxiety-free alternative to spending a hint.

### 9. One-tap shuffle
Reshuffles remaining unsolved tiles when stuck, with a small move penalty.
Always available, never punishing.

### 10. Ghost replay
After winning, offer a short auto-play timelapse of the solve. Free,
shareable, and a powerful "how did they do that" marketing artifact.

### 11. Sprint mode
120-second score attack: solve as many seeded levels as possible. Separate
stats and personal best.

### 12. Zen mode
No timer, no move counter, ambient backdrop — pure relaxed play for players
who find the campaign stressful.

### 13. Quad mode
Four related images form a collage meta-puzzle; completing each stage
unlocks the next. Extends content value without new assets.

### 14. Chaos scramble
Optional "chaos" modifier adds extra random swaps after dealing — a harder
variant of any level for players who finish too easily.

### 15. Move-limit dailies
Daily variant: solve within N moves. Rewards efficient planning over
trial-and-error; tracked separately on the calendar.

### 16. Pinned tiles
Certain tiles start locked in place and can't move until their neighbors
merge — gentle forced-order puzzles, echoing the original's pin system.

### 17. Color-mix tiles
Tiles start color-shifted; correct merges gradually restore true color.
Visual progress *is* gameplay progress — highly satisfying feedback.

---

## B. Feel, polish & accessibility

### 18. Spring-physics animation system
All tile motion uses spring easing (pickup, drop, swap arcs, settle) with
squash & stretch — the modern replacement for the original's linear tweens.

### 19. Merge celebration tiers
Nice → Perfect → Mega → Masterpiece. Tier escalates with family size:
particle bursts, neon edge-glow, shockwave rings, floating text, and
brief slow-mo on the biggest merges only.

### 20. Win cinematic
Camera pull-back, light rays, and the finished photo filling the screen
before the stats card — a proper "ta-da" moment.

### 21. Seam dissolve
Merged tile borders don't pop — they dissolve with a light wipe, the
signature visual of the genre done right.

### 22. Ambient backgrounds
Each level/theme gets a subtle procedurally-shifted gradient backdrop —
variety with zero art cost.

### 23. Haptic feedback
`navigator.vibrate` patterns on pickup, snap, merge tiers, and win. Free on
Android, disproportionately improves feel.

### 24. Synthesized audio
WebAudio-generated pickup/drop/chimes/win arpeggio — no audio files, tiny
APK. Merge chimes rise in pitch as families grow.

### 25. Idle shimmer
Nearly-complete families subtly glow/pulse, guiding the eye toward the next
merge without giving away hints.

### 26. Colorblind-friendly seams
High-contrast, thicker border option for colorblind players — parity with
the original's color-blind filter.

### 27. Reduced-motion mode
Disables shake, confetti, and heavy particles for motion-sensitive players.

### 28. Auto-quality scaler
If FPS drops below ~45 for 2 seconds, silently reduce DPR and particle
effects ("Performance mode"). Players never see stutter.

### 29. Battery saver
Drops particles and glow effects when battery is low or the device reports
limited resources (`deviceMemory`/`hardwareConcurrency`).

### 30. Modern glassmorphism UI
Floating glass pills, blurred overlays, gradient accents, staggered card
entrances — a fully responsive design system in CSS.

---

## C. Economy, retention & social

### 31. Points economy
Points awarded per merge (scaled by tier × combo), level-completion bonus,
and daily bonuses. Hints, undo, and shuffle stay **free** — generosity is a
feature, not a bug.

### 32. Share score cards +25
Win screen generates a PNG score card (photo, level, moves, time, stars)
via canvas → Web Share API. **+25 bonus points** awarded when the share
completes — sharing literally pays.

### 33. Async challenges
"Beat my score" generates an `ABP1-` code encoding the level seed + target
score. Friend enters the code, plays the identical scramble, sees the
score to beat. Viral loop with zero server.

### 34. Comeback bonus
Returning after 3+ days away grants a welcome-back package: free hint
tokens and doubled points for 24 hours. Pure localStorage timestamps.

### 35. Streak freeze
Miss a day? Spend accumulated points to freeze the streak once per week —
the classic retention mechanic, trivially implemented.

### 36. 7-day login calendar
Daily reward track with cosmetic tile-frame unlocks — gives a reason to
open the app every day.

### 37. Achievement system
18+ unlockables (first merge, no-hint win, 10-game streak, quad complete…)
with a trophy room. Pure localStorage, zero cost.

### 38. Weekly stats
Personal dashboard: levels solved, best streak, total points, favorite
mode — gives players a sense of progression beyond level count.

### 39. Difficulty auto-tuner (local)
Tracks moves-vs-par per player; after repeated failures offers an "easier
scramble" option. Adapts to skill without any remote config.

---

## D. Distribution, platform & technical

### 40. Offline-first PWA
`manifest.webmanifest` + service worker — the same build installs to a
home screen from any browser *and* wraps to APK. One codebase, two channels.

### 41. Remote level drops (deferred)
`CONFIG.remoteLevelsUrl` hook in `config.js`: point it at any static JSON
manifest + image CDN and the game downloads new levels on launch with
local caching. **Strategy pending — intentionally not built yet.**

### 42. Asset streaming
Levels download on demand instead of shipping in the APK — the package
stays ~5 MB regardless of content volume.

### 43. Save-state versioning
Save schema versions with automatic migration — players never lose unlocks
or progress across game updates.

### 44. Crash-free telemetry-lite
Local error/diagnostics log (optionally shipped to a free endpoint later).
No Firebase SDK, no analytics bloat — we keep the data.

### 45. Android share integration
Native share sheet via Web Share API for score cards and challenge codes —
the game's organic marketing loop.

### 46. APK as primary artifact
Debug-signed APK committed to the repo for direct install; release signing
and Play Store listing are separate, later work.

### 47. Clean-room architecture
No Unity, no Play Services, no ad SDKs, no trackers. The APK is ~23 MB and
contains only the game + Capacitor shell.

### 48. Level format compatibility
Game consumes the original level JSON schema (`pieces`, `originGrid`,
`startGrid`) — any future content pipeline can emit the same format.

### 49. Seeded determinism everywhere
Campaign, daily, arcade, sprint, challenges, and editor all derive from
seeded RNG — identical inputs always produce identical levels, enabling
challenges, replays, and ghost modes.

### 50. Single-source configuration
Every tunable — point values, animation speeds, difficulty curve, feature
flags — lives in `config.js`. Balance changes ship as a one-file edit.

---

## Explicitly out of scope (decided)

- ~~Hidden-detail / photo-finish mode~~ — cut for scope.
- ~~Friend pass gift codes~~ — cut; challenges cover the viral loop.
- ~~Photo-vs-photo duel~~ — cut; async challenges cover competition.
- ~~Deep links (`artblockpuzzle://`)~~ — cut for now.
- ~~Forced/interstitial ads~~ — monetization stays fair: free hints,
  rewarded-style bonuses via engagement, optional "remove ads" IAP later.
- ~~Firebase / analytics SDK~~ — replaced by localStorage + config.js.

## Revenue strategy (future, when ready)

- **Inter-house ads at level-completion gaps** — not after every level;
  spaced every N levels / mode transitions, capped per session.
- **"Remove Ads" one-time IAP** — Play Billing, simplest possible purchase.
- **Theme packs as IAP** — image bundles + config flag; content drops are
  just files.
- **Hint packs stay free** — the +25 share bonus and daily rewards carry
  the economy; monetization never gates core fun.
