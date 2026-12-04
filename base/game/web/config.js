/* =========================================================================
   Art Block Puzzle — config & feature flags
   Everything tunable lives here. Remote content hook is intentionally
   inert until a manifest URL is provided (see REMOTE_LEVELS below).
   ========================================================================= */
'use strict';

const CONFIG = {
  version: 2,

  /* ---- economy ---- */
  points: {
    mergeBase: { 0: 4, 1: 10, 2: 24, 3: 50 },     // tier -> base points (rebalanced down)
    comboStep: 0.35,                              // +35% per combo step, cap below
    comboMaxMult: 3,
    winBonus: 20,
    dailyBonus: 60,
    challengeBonus: 50,
    sprintPerSolve: 25,
    quadBonus: 150,
    shareBonus: 25,                               // awarded once per day, on real share
    streakDayBonus: 15,                           // x streak day
    freezeCost: 50,
    loginCalendar: [10, 15, 20, 30, 40, 60, 100], // 7-day login rewards
  },

  /* ---- ads / monetization ----
     Core-game build: intentionally empty. If interstitials or IAP are
     added later, wire them here behind these flags. */
  monetization: { enabled: false, interstitialEveryLevels: 3, removeAdsSku: '' },

  /* ---- remote level drops (PENDING FEATURE) ----
     Point remoteLevelsUrl at a static JSON manifest:
       [{ "id":"...", "name":"...", "jsonUrl":"...", "imgUrl":"...", "grid":[w,h] }]
     The game fetches it on hub open and merges results into Play > Remote.
     Image fetching/caching strategy is deferred — leave '' to disable. */
  remoteLevelsUrl: '',
  remoteCacheKey: 'abp_remote_levels_v1',

  /* ---- telemetry-lite ----
     Errors are always kept in a local ring buffer (Settings > Diagnostics).
     Set telemetryUrl to also POST them somewhere you control. */
  telemetryUrl: '',

  /* ---- play-store / review ----
     Leave '' — the game never references any store listing. */
  storeUrl: '',

  /* ---- gameplay ---- */
  undoTokensPerLevel: 3,
  hintsPerLevel: 3,
  peekHoldMs: 1400,
  peekMs: 2600,                 // tap-toggle peek duration
  shufflePenaltyMoves: 2,
  pinnedChance: 0.12,          // fraction of tiles pinned in pinned-variant levels
  colorMixLevels: true,        // color-restore mechanic on/off globally
  sprintSeconds: 120,
  dailyGridByWeekday: [3, 3, 4, 4, 5, 5, 6], // Sun..Sat
  quadStageCount: 4,

  /* ---- feel ---- */
  haptics: true,
  reducedMotion: false,        // user toggle (persisted)
  colorBlind: false,           // thicker high-contrast seams
  quality: 'auto',             // 'auto' | 'low' | 'high'
  particleScale: 1,

  /* ---- save ---- */
  saveKey: 'abp_save_v2',
  legacySaveKey: 'abp_save_v1',
};
