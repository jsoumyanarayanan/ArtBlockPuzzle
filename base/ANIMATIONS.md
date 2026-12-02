# Art Block Puzzle — Animation Analysis & Redesign Spec

Source: recovered class/method names from `global-metadata.dat` (IL2CPP metadata)
+ teardown report. All original motion is DOTween/DOTween Pro code-tweens
(`ToEaseFunction` exposes ~36 easing variants; `DOPunchScale`, `DOShakeScale`,
`DOBlendablePunchRotation` are used). No Animator-controller clips.

## 1. Original animation inventory

### Gameplay feel layer
| Moment | Implementation | Mood |
|---|---|---|
| Pickup | `Piece` drag → scale up, `PieceSortingOrder.IncreaseSortingOrder` raises above neighbors | tactile, responsive |
| Drag | follows pointer, `SnapManager` resolves nearest legal cell | direct manipulation |
| Swap | `SwapManager`/`MoveSession` exchange two tiles with a short tween | snappy, fair |
| Merge fuse | `MergeManager` union-find groups correct neighbors into a family | satisfying "click" |
| Seam vanish | `PieceStrokeManager` removes internal borders | the core reward — image "heals" |
| Merge praise | `MergeCongratsManager` tiers: Nice → Perfect → Mega (`MegaMergeEligible`) | escalating delight |
| Edge glow | `ExcellentEdgeVfx`: glowing trail on new outer edges (`ExcellentTrailDuration`, `ExcellentEdgeVfxLifetime`) | premium polish |
| Particles | `MergeParticle` pool + `GiftParticle` | confetti-ish reward |
| Hint | `HintManager.MoveAsHint`/`EasyHint` ghost-animates a move; `HintIdleAnimation` wiggles the hint button | helpful, never pushy |
| Daily gravity | `ApplyColumnGravityAnimated` tiles fall; broken families dissolve seams back | playful physics |
| Special tiles | `PiecePin`, hidden pieces, `StickerManager` sprites | collection hooks |

### Presentation layer
| Moment | Implementation |
|---|---|
| Menu idle | `PlayButtonIdleAnimation` breathing, `LogoAnimation`, `LoaderAnimation` |
| Board fit | `TargetScaleManager`, `CameraAutoSizer`, `ColorBlindFilter` |
| Streak | `StreakManager`/`StreakDay` messages ("Great pace", "Great planning") |

## 2. Redesign — modern animation language (same mood)

Keep: warm, cozy, forgiving, reward-forward. Change: tween curves → spring
physics, linear fades → choreographed staggered motion, flat particles →
trail/glow systems. All durations 120–380 ms; nothing blocks input except the
swap itself.

### A. Pick up / drag / drop  (replaces scale+sort tween)
- **Spring lift:** on grab, tile scales 1.0 → 1.06 with slight overshoot
  (`easeOutBack`, ~180 ms) + 2° tilt toward drag direction + soft drop shadow.
- While dragging: subtle 0.5 % "breathing" scale, magnetism — snap radius
  visually pulls tile toward candidate cell (original only snapped on release;
  we preview the landing cell with a glowing outline).
- **Drop:** spring settle (`stiffness ~260, damping ~18`) + 60 ms squash on
  landing (scaleY 0.92 → 1.0). Haptic tick on snap.

### B. Swap  (replaces linear exchange)
- Arc motion: both tiles lift, trade places along a shallow parabola
  (~220 ms, staggered 30 ms), land with micro-bounce. If swap creates a merge,
  land *into* the merge celebration rather than a separate anim.

### C. Merge / family fuse  (the signature moment — biggest upgrade)
- **Ripple fuse:** when a family forms, tiles don't just "join" — a soft
  radial ripple travels from the merge centroid outward; each tile does a
  40 ms anticipation squash then a 120 ms settle. Internal seams dissolve via
  alpha-mask wipe (center-out) instead of instant removal.
- **Seam erase:** stroke fades with a light "bleed" — a 200 ms gradient wipe
  following the shared edge, so the picture looks like it's developing.
- Family root gets a barely-visible warm glow for ~600 ms, then settles.

### D. MergeCongrats tiers  (Nice / Perfect / Mega — keep names & mood)
| Tier | Trigger (approx.) | Modern treatment |
|---|---|---|
| Nice | 2-tile merge | soft chime + 8-particle sparkle burst + tile pulse (scale 1.0→1.08→1.0) |
| Perfect | row/rect completion | golden edge flash sweeps the family perimeter, particle count ×3, slight slow-mo (0.85× for 150 ms) |
| Mega | large family / `MegaMergeEligible` | full celebration: confetti burst from centroid, `ExcellentEdgeVfx`-style neon trail around the family, camera micro-shake (1–2 px, 100 ms), rising pitch arpeggio |
- Add one tier above if wanted: **Masterpiece** — whole-image completion:
  seams all dissolve in a wave, image does a 3° "proud" tilt, light rays.

### E. Hint  (replaces ghost tween)
- Hint piece lifts with a breathing glow (2 pulses, ~1.2 s), target cell shows
  a pulsing ring, then an animated "ghost" tile slides the path on release.
- Hint button idle: gentle sine bob (original had `HintIdleAnimation` — keep
  concept, make it smoother: 2.4 s period, 4 px amplitude).

### F. Daily gravity mode
- Tiles fall with **real-ish spring gravity**: accelerate, overshoot 4 %,
  settle with squash. Broken families play seam-*redraw* (reverse of fuse)
  with a soft "snap" — readable cause-and-effect.

### G. UI / menu
- Play button: breathing scale 1.0↔1.04, 2.4 s ease-in-out sine (was likely
  a looped tween — same idea, smoother curve).
- Screen transitions: shared-axis slide + fade (280 ms, `easeInOutCubic`),
  no hard cuts. Streak cards slide up with spring.

### H. Accessibility / feel guards
- `prefers-reduced-motion` → replace shakes/confetti with fades.
- All celebration anims pause-safe: snapshot mid-state, resume on return
  (matches original `SnapshotManager` philosophy).
- Animation budget: ≤ ~40 concurrent tweens; particle pools preallocated
  (original already pooled `MergeParticle`).

## 3. What stays identical (mood anchors)
- Tile art, level JSON, grid sizes, merge rules, union-find families,
  seam concept, tier names, hint economy, daily mode rules.
- Pacing: feedback snappy (<400 ms), never blocks the next input.
