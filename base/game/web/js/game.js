/* =========================================================================
   Art Block Puzzle — merge-jigsaw engine v2
   Modes: campaign / daily / arcade / sprint / zen / quad / editor / challenge
   Features: economy hooks, haptics, peek, undo tokens, shuffle, pinned &
   color-mix tiles, combos, idle shimmer, win cinematic, ambient bg,
   quality scaler, battery saver, reduced-motion, colorblind seams,
   ghost replay, move-limit, chaos scramble.
   ========================================================================= */
'use strict';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

let W = 0, H = 0, DPR = 1;
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2.5);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = W * DPR; canvas.height = H * DPR;
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  computeLayout();
  // snap tiles to the new layout and redraw at once, so nothing overshoots the
  // board and the canvas never shows a blank frame after a resize/rotation.
  if (typeof G !== 'undefined' && G.level && board.cell) {
    const dragSet = (G.drag && G.drag.members) ? new Set(G.drag.members) : null;
    for (const t of G.tiles) {
      if (dragSet && dragSet.has(t)) continue;
      const c = cellCenter(t.gx, t.gy); t.px = c.x; t.py = c.y;
    }
    try { draw(); } catch (e) {}
  }
}
window.addEventListener('resize', resize);
// initial resize() is called after G exists (computeLayout needs it)

/* ---------------- synth audio (no assets) ---------------- */
const AudioFX = (() => {
  let ac = null, enabled = true;
  function ctx_() {
    if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} }
    if (ac && ac.state === 'suspended') ac.resume();
    return ac;
  }
  function tone(freq, dur, type = 'sine', vol = 0.12, when = 0, slide = 0) {
    if (!enabled) return;
    const a = ctx_(); if (!a) return;
    const t = a.currentTime + when;
    const o = a.createOscillator(), g = a.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(a.destination);
    o.start(t); o.stop(t + dur + 0.05);
  }
  return {
    setEnabled(v) { enabled = !!v; },
    unlock() { ctx_(); },
    pickup()  { tone(520, .07, 'triangle', .07, 0, 120); },
    drop()    { tone(300, .09, 'sine', .10, 0, -80); },
    deny()    { tone(180, .12, 'square', .05, 0, -40); },
    swap()    { tone(440, .08, 'triangle', .08, 0, 160); },
    shuffle() { tone(300, .2, 'sawtooth', .05, 0, 500); },
    merge(tier, famSize) {
      // pitch rises with family size — bigger merges sing higher
      const lift = Math.min(12, Math.log2(Math.max(2, famSize)) * 3);
      const base = [523, 659, 784, 1047];
      const n = tier === 0 ? 2 : tier === 1 ? 3 : tier === 2 ? 4 : 5;
      for (let i = 0; i < n; i++) tone(base[i % 4] * Math.pow(2, lift / 12) * (tier >= 2 ? 2 : 1), .18, 'sine', .09, i * .055);
    },
    win() { [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => tone(f, .32, 'triangle', .1, i * .09)); },
    fail() { [392, 330, 262].forEach((f, i) => tone(f, .3, 'sine', .09, i * .14)); },
    coin() { tone(988, .08, 'square', .05); tone(1319, .15, 'square', .05, .07); },
  };
})();

/* ---------------- haptics ---------------- */
function buzz(pattern) {
  if (!CONFIG.haptics) return;
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) {}
}
const HAPTIC = {
  pickup: () => buzz(8),
  drop:   () => buzz(6),
  merge:  tier => buzz(tier >= 2 ? [20, 30, 40] : 18),
  win:    () => buzz([40, 60, 40, 60, 120]),
  deny:   () => buzz([15, 40, 15]),
  coin:   () => buzz(12),
};

/* ---------------- tween / spring helpers ---------------- */
const Ease = {
  outCubic: t => 1 - Math.pow(1 - t, 3),
  inOutCubic: t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2,
  outBack: t => { const c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
  outElastic: t => t === 0 ? 0 : t === 1 ? 1 : Math.pow(2, -10 * t) * Math.sin((t * 10 - .75) * (2 * Math.PI / 3)) + 1,
  inQuad: t => t * t,
};

const tweens = [];
function tween(dur, update, done, ease = Ease.outCubic) {
  if (CONFIG.reducedMotion) dur = Math.min(dur, 120);
  tweens.push({ start: performance.now() / 1000, dur: dur / 1000, update, done, ease });
}
const springOwners = [];

/* ---------------- quality / perf ---------------- */
const Perf = {
  fpsAcc: 0, fpsN: 0, lowT: 0, low: false,
  batteryLow: false,
  osReduced: false,
  reduced() { return CONFIG.reducedMotion || this.osReduced || this.low || this.batteryLow; },
  particleMul() { return this.reduced() ? .3 : CONFIG.particleScale; },
  frame(now) {
    const dt = Math.min(.1, (now - (this._last || now)) / 1000); this._last = now;
    if (dt > 0) { this.fpsAcc += 1 / dt; this.fpsN++; }
    if (this.fpsN >= 90) {
      const fps = this.fpsAcc / this.fpsN;
      this.fpsAcc = 0; this.fpsN = 0;
      if (CONFIG.quality === 'auto' && !this.low && fps < 42) { this.lowT += 1; }
      else this.lowT = Math.max(0, this.lowT - 1);
      if (this.lowT >= 2 && !this.low) {
        this.low = true; DPR = Math.min(DPR, 1.5);
        resize();
        // switch quality silently (no mid-game toast) — surfaced only in Settings
        Telemetry && Telemetry.log('quality: auto-low fps=' + Math.round(fps));
      }
    }
    return dt;
  },
};
try {
  if (navigator.getBattery) navigator.getBattery().then(b => {
    const up = () => { Perf.batteryLow = b.level < .2 && !b.charging; };
    b.addEventListener('levelchange', up);
    b.addEventListener('chargingchange', up); up();
  });
} catch (e) {}
/* honor the OS "reduce motion" accessibility setting (goal 27) */
try {
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  Perf.osReduced = mq.matches;
  (mq.addEventListener ? mq.addEventListener.bind(mq, 'change') : mq.addListener.bind(mq))(e => { Perf.osReduced = e.matches; });
} catch (e) {}
/* low-end device detection -> start in performance mode (goal 29) */
try {
  const mem = navigator.deviceMemory || 4;
  const cores = navigator.hardwareConcurrency || 4;
  if (mem <= 2 || cores <= 2) { Perf.low = true; Perf.lowEnd = true; }
} catch (e) {}

/* ---------------- game state ---------------- */
const G = {
  level: null, tiles: [], grid: [], img: null,
  mode: 'campaign', levelIndex: 0, levelList: [],
  moves: 0, hints: 0, hintsMax: CONFIG.hintsPerLevel,
  undoTokens: CONFIG.undoTokensPerLevel,
  startTime: 0, timerOn: false, elapsed: 0,
  points: 0, combo: 0, comboBest: 0, sessionEarned: 0,
  drag: null, hoverCell: null, peek: false, peeking: false,
  selected: null,   // tap-to-swap: { tile, members }
  timeScale: 1, slowT: 0,
  shakeT: 0, shakeAmp: 0,
  particles: [], floaters: [], rings: [], edgeGlows: [], coins: [], seamFades: new Map(),
  linkBeams: [],
  busy: false, won: false, failed: false,
  undoStack: [], ghost: [], replaying: false,
  moveLimit: 0, moveLimitHit: false,
  sprint: null, quad: null, zen: false,
  winCine: 0, winFlash: 0, ambient: null, ambientHue: 0,
  lastResult: null,
};
resize();   // safe now — G is initialized
const SAVE_KEY = CONFIG.saveKey;

/* ---------------- level descriptors ----------------
   Normalized shape consumed by the engine:
   { id, name, mode, gridWidth, gridHeight,
     pieces:[{ox,oy,sx,sy,pinned}], img, thumb,
     par, moveLimit?, meta:{...} }                        */

/* a "free adjacency" = two board-adjacent cells holding two pieces that are
   already origin-adjacent in that same direction, i.e. a correct merge handed
   to the player at t=0. We count them and, above the difficulty cap, break
   them up so bigger grids don't start half-solved. */
function countFreeAdj(pos, gw, gh) {
  let c = 0;
  for (let cell = 0; cell < pos.length; cell++) {
    const a = pos[cell], ax = a % gw, ay = (a / gw) | 0;
    const cx = cell % gw, cy = (cell / gw) | 0;
    if (cx + 1 < gw) { const b = pos[cell + 1]; if (b % gw === ax + 1 && ((b / gw) | 0) === ay) c++; }
    if (cy + 1 < gh) { const b = pos[cell + gw]; if (b % gw === ax && ((b / gw) | 0) === ay + 1) c++; }
  }
  return c;
}

function genScramble(gw, gh, rng, chaos = 0) {
  const n = gw * gh;
  const pos = [...Array(n).keys()];           // pos[cell] = piece index at cell
  const swaps = n * 3 + chaos;
  for (let i = 0; i < swaps; i++) {
    let a = (rng() * n) | 0, b = (rng() * n) | 0;
    if (a === b) continue;
    [pos[a], pos[b]] = [pos[b], pos[a]];
  }
  // cap free starter-adjacencies by difficulty: 3x3 stays gentle, 4x4+ gets none
  const maxFree = gw <= 3 ? 2 : 0;
  let guard = n * 8;
  while (countFreeAdj(pos, gw, gh) > maxFree && guard-- > 0) {
    const a = (rng() * n) | 0, b = (rng() * n) | 0;
    if (a !== b) [pos[a], pos[b]] = [pos[b], pos[a]];
  }
  // pieces[i] has originGrid = i; startGrid = cell where pos[cell]===i
  const pieces = [];
  const startOf = new Array(n);
  pos.forEach((p, cell) => { startOf[p] = cell; });
  for (let i = 0; i < n; i++) {
    const cell = startOf[i];
    pieces.push({
      ox: i % gw, oy: (i / gw) | 0,
      sx: cell % gw, sy: (cell / gw) | 0,
      pinned: false,
    });
  }
  return pieces;
}

function applyPinned(pieces, gw, gh, rng, chance = CONFIG.pinnedChance) {
  if (chance <= 0) return;
  const pinnedSet = new Set();
  const canPin = i => {
    const p = pieces[i];
    const nbs = [[1,0],[-1,0],[0,1],[0,-1]];
    return nbs.some(([dx,dy]) => {
      const nx = p.ox + dx, ny = p.oy + dy;
      if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) return false;
      return !pinnedSet.has(ny * gw + nx);
    });
  };
  for (let i = 0; i < pieces.length; i++) {
    if (rng() < chance && canPin(i)) { pieces[i].pinned = true; pinnedSet.add(i); }
  }
}

async function campaignDesc(idx) {
  const name = G.levelList[idx];
  const base = `levels/${name}`;
  const [jl, img] = await Promise.all([
    fetch(`${base}/level.json`).then(r => r.json()),
    new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = `${base}/image.jpg`; }),
  ]);
  return {
    id: 'c:' + name, name: prettyName(name), mode: 'campaign',
    gridWidth: jl.gridWidth, gridHeight: jl.gridHeight,
    pieces: jl.pieces.map(p => ({ ox: p.originGrid.x, oy: p.originGrid.y, sx: p.startGrid.x, sy: p.startGrid.y, pinned: false })),
    img, thumb: `levels/${name}/thumb.jpg`,
    par: jl.pieces.length + Math.floor(Math.sqrt(jl.pieces.length)),
    meta: { folder: name, index: idx },
  };
}

function generatedDesc(opts) {
  const { seed, grid = 4, theme = '', pinned = false, colorMix = CONFIG.colorMixLevels,
          chaos = 0, mode = 'arcade', name = '', moveLimit = 0, meta = {} } = opts;
  const rng = mulberry32(hashSeed(String(seed)));
  const art = Art.generate(seed, theme);
  const pieces = genScramble(grid, grid, rng, chaos);
  if (pinned) applyPinned(pieces, grid, grid, rng);
  const n = grid * grid;
  return {
    id: meta.id || `${mode}:${seed}`, name: name || meta.name || '', mode,
    gridWidth: grid, gridHeight: grid, pieces,
    img: art.canvas, thumb: art.thumb,
    par: n + Math.floor(Math.sqrt(n)),
    moveLimit,
    meta: { ...meta, seed: String(seed), theme: art.theme },
  };
}

function descFromImage(img, grid, opts = {}) {
  // custom photo level — pieces are a plain scramble
  const rng = mulberry32(hashSeed(opts.seed || ('photo' + Date.now())));
  const pieces = genScramble(grid, grid, rng, opts.chaos || 0);
  if (opts.pinned) applyPinned(pieces, grid, grid, rng);
  const n = grid * grid;
  const th = document.createElement('canvas');
  const s = 160; th.width = s; th.height = s;
  th.getContext('2d').drawImage(img, 0, 0, s, s);
  return {
    id: opts.id || ('photo:' + (opts.seed || Date.now())),
    name: opts.name || 'My Photo', mode: opts.mode || 'editor',
    gridWidth: grid, gridHeight: grid, pieces,
    img, thumb: th.toDataURL('image/jpeg', .72),
    par: n + Math.floor(Math.sqrt(n)), moveLimit: opts.moveLimit || 0,
    meta: { ...opts.meta, seed: opts.seed },
  };
}

/* ---------------- level lifecycle ---------------- */
async function startLevel(idx) {           // campaign by index
  const desc = await campaignDesc(idx);
  startDescriptor(desc);
}
function startCampaignLevel(i) { return startLevel(i); }

async function startDaily() {
  const key = Seed.dailyKey();
  const dow = new Date().getDay();
  const grid = CONFIG.dailyGridByWeekday[dow];
  const moveLimit = dow === 3 ? grid * grid * 2 : 0;   // Wednesday = move-limit daily
  const desc = generatedDesc({
    seed: Seed.daily(), grid, mode: 'daily', pinned: dow === 5,
    name: `Daily · ${key}`, moveLimit,
    meta: { id: 'daily:' + key, name: 'Daily Puzzle', dailyKey: key },
  });
  desc.id = 'daily:' + key;
  startDescriptor(desc);
}

function startArcade() {
  const seed = 'arcade:' + (Meta && Meta.save ? Meta.save.arcadeSeed : Date.now());
  const grid = 3 + ((hashSeed(seed) >> 3) % 5);   // 3..7
  const desc = generatedDesc({
    seed, grid, mode: 'arcade', chaos: 0, pinned: (hashSeed(seed) % 4 === 0),
    meta: { id: 'arcade', name: 'Arcade' },
  });
  startDescriptor(desc);
}

function startZen() {
  const seed = 'zen:' + Date.now();
  const grid = 3 + ((Math.random() * 4) | 0);
  const desc = generatedDesc({
    seed, grid, mode: 'zen',
    meta: { id: 'zen', name: 'Zen' },
  });
  startDescriptor(desc);
}

function startSprint() {
  G.sprint = { endsAt: performance.now() + CONFIG.sprintSeconds * 1000, solved: 0, earned: 0 };
  G.zen = false;
  dealSprintPuzzle();
}
function dealSprintPuzzle() {
  const seed = 'sprint:' + Date.now() + ':' + G.sprint.solved;
  const grid = G.sprint.solved % 4 === 3 ? 4 : 3;
  const desc = generatedDesc({
    seed, grid, mode: 'sprint',
    meta: { id: 'sprint', name: 'Sprint' },
  });
  startDescriptor(desc, { keepSprint: true });
}

function startQuad() {
  const base = 'quad:' + Date.now();
  G.quad = { base, stage: 0, results: [] };
  dealQuadStage();
}
function dealQuadStage() {
  const i = G.quad.stage;
  const grid = i < 2 ? 3 : 4;
  const desc = generatedDesc({
    seed: `${G.quad.base}:${i}`, grid, mode: 'quad',
    meta: { id: `quad:${i}`, name: `Quad ${i + 1}/4` },
  });
  startDescriptor(desc, { keepQuad: true });
}

function startCustomLevel(desc) { startDescriptor(desc); }
function startChallenge(ch) {
  // ch = {seed, grid, theme?, targetMoves, points, label}
  const desc = generatedDesc({
    seed: ch.seed, grid: ch.grid, theme: ch.theme || '', mode: 'challenge',
    meta: { id: 'challenge:' + ch.seed, name: ch.label || 'Challenge', targetMoves: ch.targetMoves || 0, offerPoints: ch.points || 0, challengeRef: ch },
  });
  startDescriptor(desc);
}

async function startDescriptor(desc, opts = {}) {
  if (!desc || !desc.img) return;
  G.level = desc;
  G.img = desc.img;
  G.mode = desc.mode || 'campaign';
  G.levelIndex = (desc.meta && desc.meta.index !== undefined) ? desc.meta.index : -1;
  G.tiles = []; G.grid = []; G.won = false; G.failed = false;
  G.moves = 0; G.hints = G.hintsMax; G.undoTokens = CONFIG.undoTokensPerLevel;
  G.elapsed = 0; G.timerOn = false; G.undoStack = []; G.ghost = []; G.replaying = false;
  G.points = 0; G.combo = 0; G.comboBest = 0; G.sessionEarned = 0;
  G.moveLimit = desc.moveLimit || 0; G.moveLimitHit = false;
  G.particles.length = G.floaters.length = G.rings.length = G.edgeGlows.length = G.coins.length = 0;
  G.winFlash = 0;
  G.linkBeams.length = 0;
  G.seamFades.clear(); tweens.length = 0; springOwners.length = 0;
  G.winCine = 0; G.lastResult = null; G.peeking = false; G.selected = null;
  if (!opts.keepSprint) G.sprint = null;
  if (!opts.keepQuad) G.quad = null;

  const { gridWidth: gw, gridHeight: gh, pieces } = desc;
  G.grid = Array.from({ length: gh }, () => Array(gw).fill(null));
  pieces.forEach((p, i) => {
    const t = {
      id: i, ox: p.ox, oy: p.oy, sx: p.sx, sy: p.sy,
      gx: p.sx, gy: p.sy,
      px: 0, py: 0, tx: 0, ty: 0,
      scale: 1, tilt: 0, lift: 0, pinned: !!p.pinned,
      family: i, celebrated: false, adjN: 0,
      tint: null, tintA: 0,
      appearDelay: Math.random() * .25,
      __born: performance.now() / 1000,
    };
    if (desc.meta && desc.meta.colorMix !== false && CONFIG.colorMixLevels && desc.img) {
      t.tint = Art.cellAvgColor(desc.img, p.ox, p.oy, gw, gh);
      t.tintA = .55;
    }
    springOwners.push(t);
    G.tiles.push(t);
    if (t.gx >= 0 && t.gx < gw && t.gy >= 0 && t.gy < gh) G.grid[t.gy][t.gx] = t;
  });

  computeLayout();
  // ambient hue from level id
  G.ambientHue = hashSeed(String(desc.id || desc.name || 'x')) % 360;
  buildAmbient();

  // deal-in
  G.tiles.forEach((t, i) => {
    const c = cellCenter(t.gx, t.gy);
    t.py = c.y - 500; t.px = c.x;
    tween(520 + i * 14, p => {
      const e = Ease.outBack(p);
      t.py = (c.y - 500) * (1 - e) + c.y * e;
      t.px = c.x + Math.sin(i * 7.3) * 40 * (1 - p);
    }, null, t => t);
  });
  G.busy = true;
  setTimeout(() => { G.busy = false; }, 520 + G.tiles.length * 14 + 120);

  document.getElementById('level-name').textContent =
    desc.name || prettyName(desc.id) || modeLabel(G.mode);
  document.getElementById('mode-tag').textContent = modeLabel(G.mode);
  document.getElementById('win-overlay').classList.add('hidden');
  document.getElementById('fail-overlay').classList.add('hidden');
  document.getElementById('hub').classList.add('hidden');
  document.getElementById('topbar').classList.remove('hidden');
  document.getElementById('bottombar').classList.remove('hidden');
  document.body.classList.toggle('zen-mode', G.mode === 'zen');
  updateHUD();
  if (G.mode === 'campaign') preloadNextCampaign(desc.meta && desc.meta.index);
  if (window.Meta && Meta.onLevelStart) Meta.onLevelStart(desc);
}

function preloadNextCampaign(idx) {
  const next = G.levelList[(idx || 0) + 1];
  if (next) { const i = new Image(); i.src = `levels/${next}/image.jpg`; }
}
function modeLabel(m) {
  return { campaign: 'Campaign', daily: 'Daily', arcade: 'Arcade', sprint: 'Sprint',
           zen: 'Zen', quad: 'Quad', editor: 'Editor', challenge: 'Challenge' }[m] || m;
}
function prettyName(n) {
  const base = String(n || '').replace(/_\d+x\d+$/, '');
  const m = base.match(/^level[_-]?(\d+)$/i);
  if (m) return 'Level ' + parseInt(m[1], 10);
  return base.replace(/[_-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

/* ---------------- layout ---------------- */
let board = { x: 0, y: 0, cell: 0, w: 0, h: 0 };
function computeLayout() {
  if (!G.level) return;
  const gw = G.level.gridWidth, gh = G.level.gridHeight;
  const top = 84, bottom = 96;
  const availW = W - 24, availH = H - top - bottom;
  const cell = Math.floor(Math.min(availW / gw, availH / gh));
  board.cell = cell;
  board.w = cell * gw; board.h = cell * gh;
  board.x = Math.round((W - board.w) / 2);
  board.y = Math.round(top + (availH - board.h) / 2);
  buildAmbient();
}
function cellCenter(gx, gy) {
  return { x: board.x + (gx + .5) * board.cell, y: board.y + (gy + .5) * board.cell };
}
function cellAt(px, py) {
  const gx = Math.floor((px - board.x) / board.cell);
  const gy = Math.floor((py - board.y) / board.cell);
  const gw = G.level.gridWidth, gh = G.level.gridHeight;
  if (gx < 0 || gy < 0 || gx >= gw || gy >= gh) return null;
  const c = cellCenter(gx, gy);
  if (Math.hypot(px - c.x, py - c.y) > board.cell * 1.05) return null;
  return { gx, gy };
}
/* Drop-only hit test: clamps a release up to one cell outside the board onto
   the nearest edge cell, so a near-miss lands instead of springing home.
   Returns null only when released well off the board. */
function dropCellAt(px, py) {
  if (!G.level || !board.cell) return null;
  const gw = G.level.gridWidth, gh = G.level.gridHeight;
  let gx = Math.floor((px - board.x) / board.cell);
  let gy = Math.floor((py - board.y) / board.cell);
  if (gx < -1 || gy < -1 || gx > gw || gy > gh) return null;   // far outside -> home
  gx = Math.max(0, Math.min(gw - 1, gx));
  gy = Math.max(0, Math.min(gh - 1, gy));
  return { gx, gy };
}

/* ---------------- ambient background ---------------- */
function buildAmbient() {
  if (!G.level) { G.ambient = null; return; }
  const hue = G.ambientHue;
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, `hsl(${hue} 45% 16%)`);
  g.addColorStop(.55, `hsl(${(hue + 40) % 360} 40% 12%)`);
  g.addColorStop(1, `hsl(${(hue + 80) % 360} 45% 10%)`);
  G.ambient = g;
}
function drawAmbient(now) {
  if (!G.ambient) return;
  ctx.fillStyle = G.ambient;
  ctx.fillRect(0, 0, W, H);
  // static corner vignette for cinematic depth (cheap, always on)
  const _vg = ctx.createRadialGradient(W / 2, H * .42, Math.min(W, H) * .18, W / 2, H * .5, Math.max(W, H) * .72);
  _vg.addColorStop(0, 'rgba(0,0,0,0)');
  _vg.addColorStop(1, 'rgba(0,0,0,.45)');
  ctx.fillStyle = _vg; ctx.fillRect(0, 0, W, H);
  if (Perf.reduced()) return;
  // two slow-drifting color blobs
  const t = now / 10000;
  const blobs = [
    [W * (.5 + .35 * Math.sin(t)), H * (.3 + .2 * Math.cos(t * .8)), G.ambientHue, .16],
    [W * (.5 - .3 * Math.cos(t * .7)), H * (.65 + .15 * Math.sin(t * 1.1)), (G.ambientHue + 120) % 360, .12],
  ];
  for (const [x, y, h, a] of blobs) {
    const r = Math.max(W, H) * .55;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `hsla(${h},70%,55%,${a})`);
    g.addColorStop(1, 'hsla(0,0%,0%,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
}

/* ---------------- families ---------------- */
function neighbors4(t) {
  return [[1, 0], [-1, 0], [0, 1], [0, -1]];
}
function correctAdj(t, u, dx, dy) {
  return u && u.ox - t.ox === dx && u.oy - t.oy === dy;
}
function computeFamilies() {
  const parent = new Map(G.tiles.map(t => [t.id, t.id]));
  const find = id => { while (parent.get(id) !== id) { parent.set(id, parent.get(parent.get(id))); id = parent.get(id); } return id; };
  const uni = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  const adjPairs = new Set();
  for (const t of G.tiles) {
    t.adjN = 0;
    for (const [dx, dy] of neighbors4(t)) {
      const u = G.grid[t.gy + dy] && G.grid[t.gy + dy][t.gx + dx];
      if (u && correctAdj(t, u, dx, dy)) {
        t.adjN++;
        if (u.id > t.id) {
          uni(t.id, u.id);
          adjPairs.add(t.id < u.id ? `${t.id}-${u.id}` : `${u.id}-${t.id}`);
        }
      }
    }
  }
  const fams = new Map();
  for (const t of G.tiles) {
    const r = find(t.id);
    t.family = r;
    if (!fams.has(r)) fams.set(r, []);
    fams.get(r).push(t);
  }
  for (const m of fams.values()) for (const t of m) t.famSize = m.length;
  return { fams, adjPairs };
}
let _fams = new Map();
// computeFamilies() returns { fams, adjPairs }; _fams must hold the Map, not
// the wrapper object, or _fams.get(...) throws the instant a move merges.
function refreshFamilies() { _fams = computeFamilies().fams; }

/* unpin tiles that gained a correct neighbor */
function unpinCheck() {
  for (const t of G.tiles) {
    if (!t.pinned) continue;
    let ok = false;
    for (const [dx, dy] of neighbors4(t)) {
      const u = G.grid[t.gy + dy] && G.grid[t.gy + dy][t.gx + dx];
      if (u && correctAdj(t, u, dx, dy)) { ok = true; break; }
    }
    if (ok) {
      t.pinned = false;
      G.rings.push({ x: cellCenter(t.gx, t.gy).x, y: cellCenter(t.gx, t.gy).y, r: board.cell * .4, life: 0, max: .6, color: 'rgba(150,255,190,.8)' });
      floater(cellCenter(t.gx, t.gy).x, cellCenter(t.gx, t.gy).y - 20, 'Unlocked!', '#96ffbe', 15);
      HAPTIC.coin();
    }
  }
}

/* ---------------- merge resolution ---------------- */
function resolveBoard(oldAdj, newAdjSet) {
  refreshFamilies();
  unpinCheck();
  const newAdj = [...newAdjSet].filter(k => !oldAdj.has(k));
  const lostAdj = [...oldAdj].filter(k => !newAdjSet.has(k));
  // combo: gaining adjacencies builds it, losing resets it
  const delta = newAdj.length - lostAdj.length;
  if (delta > 0) G.combo = Math.min(G.combo + delta, 12);
  else if (delta < 0) G.combo = 0;
  G.comboBest = Math.max(G.comboBest, G.combo);

  if (!newAdj.length) { checkWin(); updateHUD(); return; }

  const famCelebrated = new Set();
  for (const key of newAdj) {
    const [a] = key.split('-').map(Number);
    famCelebrated.add(G.tiles[a].family);
  }
  let bestTier = 0, bestFam = null, earned = 0;
  const mult = Math.min(CONFIG.points.comboMaxMult, 1 + G.combo * CONFIG.points.comboStep);
  for (const root of famCelebrated) {
    const members = _fams.get(root) || [];
    const size = members.length, total = G.tiles.length;
    let tier = size >= total - 1 ? 3 : size >= 9 ? 2 : size >= 4 ? 1 : 0;
    if (tier > bestTier) { bestTier = tier; bestFam = members; }
    const pts = Math.round(CONFIG.points.mergeBase[tier] * mult);
    earned += pts;
    celebrateFamily(members, tier, pts);
  }
  if (bestFam) { AudioFX.merge(bestTier, bestFam.length); HAPTIC.merge(bestTier); }
  for (const key of newAdj) {
    const [a, b] = key.split('-').map(Number);
    seamFadesSet(G.tiles[a], G.tiles[b]);
  }
  if (earned > 0) awardPoints(earned);
  if (G.combo >= 2) floater(W / 2, board.y - 14, `Combo ×${Math.min(G.combo, 12)}`, '#ffd97a', 16);
  if (bestTier >= 1) { G.timeScale = 0.82; G.slowT = .18; }
  if (bestTier >= 2) { G.shakeT = .16; G.shakeAmp = 3; megaConfetti(bestFam); }
  checkWin();
  updateHUD();
  if (window.Meta && Meta.onMerge) Meta.onMerge(bestTier, earned, G.combo);
}

function awardPoints(n) {
  if (G.replaying) return;
  G.points += n; G.sessionEarned += n;
  if (window.Meta && Meta.addPoints) Meta.addPoints(n);
  if (window.Meta && Meta.onPoints) Meta.onPoints(n);
}

function seamFadesSet(a, b) {
  const dx = b.gx - a.gx, dy = b.gy - a.gy;
  if (Math.abs(dx) + Math.abs(dy) !== 1) return;
  const key = dx === 1 ? `h:${a.gx + 1}:${a.gy}` : dx === -1 ? `h:${a.gx}:${a.gy}` : dy === 1 ? `v:${a.gx}:${a.gy + 1}` : `v:${a.gx}:${a.gy}`;
  G.seamFades.set(key, performance.now());
}

function celebrateFamily(members, tier, pts) {
  if (!members || members.length < 2) return;
  let cx = 0, cy = 0;
  for (const t of members) { const c = cellCenter(t.gx, t.gy); cx += c.x; cy += c.y; }
  cx /= members.length; cy /= members.length;
  members.forEach((t, i) => {
    const c = cellCenter(t.gx, t.gy);
    const d = Math.hypot(c.x - cx, c.y - cy);
    const delay = d * .0012 + i * .012;
    setTimeout(() => pulseTile(t, tier), delay * 1000);
  });
  const pm = Perf.particleMul();
  const counts = [Math.round(10 * pm), Math.round(22 * pm), Math.round(48 * pm), Math.round(90 * pm)][tier];
  const colors = ['#ffd97a', '#ff9d5c', '#ff7eb0', '#7ec8ff', '#9dff8f', '#fff'];
  for (let i = 0; i < counts; i++) {
    const ang = Math.random() * Math.PI * 2;
    const sp = 60 + Math.random() * (tier >= 2 ? 380 : 200);
    G.particles.push({
      x: cx, y: cy, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 60,
      g: 500, life: 0, max: .5 + Math.random() * .6,
      size: 2 + Math.random() * (tier >= 2 ? 5 : 3),
      color: colors[(Math.random() * colors.length) | 0],
      rot: Math.random() * 6.28, vr: (Math.random() - .5) * 12,
      rect: tier >= 1,
    });
  }
  const labels = ['Nice!', 'Perfect!', 'MEGA!', 'Masterpiece!'];
  const grads = [
    ['#ffffff', '#d6e6ff'],
    ['#fff4c2', '#ffd34d', '#ff9f3c'],
    ['#ffd6f0', '#ff8ad0', '#c558ff'],
    ['#fff0b0', '#ffd34d', '#ff6f61', '#ff5fa2'],
  ];
  wordArt(cx, cy - board.cell * .8, labels[tier], grads[tier], 28 + tier * 10);
  if (pts) G.floaters.push({ x: cx, y: cy - board.cell * .8 - 34, text: `+${pts}`, life: 0, max: 1.05, size: 19, color: '#ffd34d' });
  G.rings.push({ x: cx, y: cy, r: 8, life: 0, max: .5, color: ['rgba(255,255,255,.5)', 'rgba(255,217,122,.7)', 'rgba(255,125,92,.8)', 'rgba(255,126,176,.9)'][tier] });
  if (tier >= 1) {
    const segs = familyPerimeter(members);
    G.edgeGlows.push({ segs, life: 0, max: .9, color: ['#ffd97a', '#ff9d5c', '#ff7eb0'][Math.min(tier, 2)] });
  }
}

function pulseTile(t, tier) {
  tween(300, p => {
    const s = Math.sin(p * Math.PI);
    t.scale = 1 + s * (.1 + tier * .04);
    t.lift = s * (tier + 1) * 4;
  }, () => { t.scale = 1; t.lift = 0; });
}

function familyPerimeter(members) {
  const set = new Set(members.map(t => `${t.gx},${t.gy}`));
  const segs = [];
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (const t of members) {
    for (const [dx, dy] of dirs) {
      if (!set.has(`${t.gx + dx},${t.gy + dy}`)) {
        const x0 = board.x + t.gx * board.cell, y0 = board.y + t.gy * board.cell;
        const s = board.cell;
        if (dx === 1) segs.push([x0 + s, y0, x0 + s, y0 + s]);
        else if (dx === -1) segs.push([x0, y0, x0, y0 + s]);
        else if (dy === 1) segs.push([x0, y0 + s, x0 + s, y0 + s]);
        else segs.push([x0, y0, x0 + s, y0]);
      }
    }
  }
  return segs;
}

function megaConfetti(members) {
  let cx = 0, cy = 0;
  for (const t of members) { const c = cellCenter(t.gx, t.gy); cx += c.x; cy += c.y; }
  cx /= members.length; cy /= members.length;
  const pm = Perf.particleMul();
  for (let i = 0; i < Math.round(70 * pm); i++) {
    const ang = -Math.PI / 2 + (Math.random() - .5) * 1.8;
    const sp = 250 + Math.random() * 450;
    G.particles.push({
      x: cx, y: cy, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
      g: 620, life: 0, max: .9 + Math.random() * .7,
      size: 3 + Math.random() * 4,
      color: ['#ffd97a', '#ff6b6b', '#4ecdc4', '#45b7d1', '#96e6a1', '#ff9de2'][(Math.random() * 6) | 0],
      rot: Math.random() * 6.28, vr: (Math.random() - .5) * 16, rect: true,
    });
  }
}

/* ---------------- win / fail ---------------- */
function parFor() {
  const n = G.tiles.length;
  return n + Math.floor(Math.sqrt(n));
}
function starsFor(moves) {
  const par = parFor();
  return moves <= par ? 3 : moves <= par * 1.6 ? 2 : 1;
}

function checkWin() {
  if (G.won || G.failed || !G.tiles.length) return;
  if (!G.tiles.every(t => t.gx === t.ox && t.gy === t.oy)) return;
  G.won = true;
  G.timerOn = false;
  if (G.replaying) {
    floater(W / 2, H * .4, 'Replay complete!', '#9fd8ff', 24);
    AudioFX.win();
    return;
  }
  AudioFX.win(); HAPTIC.win();
  celebrateWin();                          // joyful full-screen celebration (~1s)
  G.winCine = .0001;                       // start cinematic clock
  const stars = starsFor(G.moves);
  const mins = Math.floor(G.elapsed / 60), secs = Math.floor(G.elapsed % 60);
  G.lastResult = {
    stars, moves: G.moves, time: G.elapsed,
    par: parFor(), mode: G.mode,
    levelId: G.level.id, levelName: G.level.name || prettyName(G.level.id),
    thumb: G.level.thumb, img: G.level.img,
    grid: `${G.level.gridWidth}x${G.level.gridHeight}`,
    points: G.sessionEarned, comboBest: G.comboBest,
    challengeTarget: (G.level.meta && G.level.meta.targetMoves) || 0,
    challengeOffer: (G.level.meta && G.level.meta.offerPoints) || 0,
    ghost: G.ghost.slice(0, 400),
  };
  // sprint/zen/arcade flow — keep playing, small celebration
  if (G.mode === 'sprint') {
    G.sprint.solved++; G.sprint.earned += CONFIG.points.sprintPerSolve + G.sessionEarned;
    awardPoints(CONFIG.points.sprintPerSolve);
    floater(W / 2, H * .35, `Solved! +${CONFIG.points.sprintPerSolve}`, '#9dffb0', 22);
    setTimeout(() => { if (!G.failed) dealSprintPuzzle(); }, 900);
    return;
  }
  if (G.mode === 'zen' || G.mode === 'arcade') {
    floater(W / 2, H * .35, G.mode === 'zen' ? 'Beautiful.' : 'Next!', '#fff', 24);
    const nextSeed = G.mode === 'arcade'
      ? (window.Meta && Meta.save ? Meta.bumpArcade() : 'arcade:' + Date.now())
      : 'zen:' + Date.now();
    setTimeout(() => {
      if (G.mode === 'zen') startZen();
      else {
        const grid = 3 + ((hashSeed(nextSeed) >> 3) % 5);
        startDescriptor(generatedDesc({ seed: nextSeed, grid, mode: 'arcade', meta: { id: 'arcade', name: 'Arcade' } }));
      }
    }, 1100);
    return;
  }
  if (G.mode === 'quad') {
    const thumb = levelThumbCanvas(G.level.img, G.level.gridWidth, G.level.gridHeight);
    G.quad.results.push({ thumb, stars, moves: G.moves, time: G.elapsed });
    if (G.quad.stage < CONFIG.quadStageCount - 1) {
      G.quad.stage++;
      floater(W / 2, H * .35, `Stage ${G.quad.stage}/4`, '#ffd97a', 22);
      setTimeout(dealQuadStage, 1000);
      return;
    }
    // final stage done -> collage + bonus
    awardPoints(CONFIG.points.quadBonus);
    G.quad.collage = makeQuadCollage(G.quad.results.map(r => r.thumb));
    G.lastResult.quadCollage = G.quad.collage;
    G.lastResult.quadStats = G.quad.results.map(r => ({ stars: r.stars, moves: r.moves, time: r.time }));
    setTimeout(showWin, 1400);
    return;
  }
  // persistent modes -> overlay after cinematic
  if (window.Meta) Meta.onWin(G.lastResult);
  // coins fly up to the vault while the cinematic plays, before the card
  const coinAmt = G.lastResult.points || 0;
  if (coinAmt > 0 && !Perf.reduced()) setTimeout(() => coinFly(coinAmt, board.x + board.w / 2, board.y + board.h / 2), 450);
  setTimeout(showWin, G.mode === 'campaign' || G.mode === 'daily' || G.mode === 'editor' || G.mode === 'challenge' ? 1500 : 900);
}

function levelThumbCanvas(img, gw, gh) {
  const c = document.createElement('canvas'); c.width = c.height = 160;
  c.getContext('2d').drawImage(img, 0, 0, 160, 160);
  return c;
}
function makeQuadCollage(thumbs) {
  const c = document.createElement('canvas'); c.width = 640; c.height = 640;
  const g = c.getContext('2d');
  g.fillStyle = '#14172a'; g.fillRect(0, 0, 640, 640);
  thumbs.slice(0, 4).forEach((th, i) => {
    const x = (i % 2) * 320, y = ((i / 2) | 0) * 320;
    g.drawImage(th, x + 8, y + 8, 304, 304);
  });
  return c;
}

function failLevel(reason) {
  if (G.won || G.failed) return;
  G.failed = true; G.timerOn = false;
  AudioFX.fail(); HAPTIC.deny();
  document.getElementById('fail-reason').textContent = reason || 'Out of moves';
  document.getElementById('fail-overlay').classList.remove('hidden');
  if (window.Meta) Meta.onFail && Meta.onFail(G.mode);
}

function checkMoveLimit() {
  if (G.moveLimit && G.moves >= G.moveLimit && !G.won) {
    failLevel(`Move limit reached (${G.moveLimit})`);
  }
}

/* joyful full-screen celebration on completion — confetti rain + burst +
   rings + a soft flash. Replaces any sense of a 1-3 star "score". */
function celebrateWin() {
  const pm = Perf.particleMul();
  const COLS = ['#ffd34d', '#ff9f3c', '#ff6f61', '#ff5fa2', '#c558ff', '#56e06a', '#4db8ff', '#ffffff'];
  const pick = () => COLS[(Math.random() * COLS.length) | 0];
  if (!Perf.reduced()) {
    // confetti rain across the whole screen
    for (let i = 0; i < Math.round(130 * pm); i++) {
      G.particles.push({
        x: Math.random() * W, y: -20 - Math.random() * H * .5,
        vx: (Math.random() - .5) * 120, vy: 140 + Math.random() * 260, g: 180,
        life: 0, max: 1.7 + Math.random() * 1.3, size: 4 + Math.random() * 6,
        color: pick(), rot: Math.random() * 6.28, vr: (Math.random() - .5) * 16, rect: Math.random() < .7,
      });
    }
    // central joy burst
    for (let i = 0; i < Math.round(70 * pm); i++) {
      const a = Math.random() * 6.28, sp = 220 + Math.random() * 520;
      G.particles.push({
        x: W / 2, y: H * .44, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 120, g: 440,
        life: 0, max: .9 + Math.random() * .7, size: 4 + Math.random() * 5,
        color: pick(), rot: Math.random() * 6.28, vr: (Math.random() - .5) * 16, rect: true,
      });
    }
    G.rings.push({ x: W / 2, y: H * .44, r: 24, life: 0, max: .9, color: 'rgba(255,211,77,.9)', grow: Math.max(W, H) * .55, screen: true });
    G.rings.push({ x: W / 2, y: H * .44, r: 24, life: 0, max: 1.15, color: 'rgba(255,95,162,.8)', grow: Math.max(W, H) * .6, screen: true });
  }
  G.winFlash = 1;
  wordArt(W / 2, H * .36, ['Awesome!', 'Brilliant!', 'Gorgeous!', 'Beautiful!', 'Lovely!'][(Math.random() * 5) | 0],
    ['#fff0b0', '#ffd34d', '#ff6f61', '#ff5fa2'], 40);
}

function showWin() {
  const r = G.lastResult; if (!r) return;
  document.getElementById('win-title').textContent = 'Puzzle Complete!';
  const collageWrap = document.getElementById('win-collage-wrap');
  if (r.quadCollage) {
    collageWrap.classList.remove('hidden');
    document.getElementById('win-collage').src = r.quadCollage.toDataURL('image/jpeg', .85);
  } else collageWrap.classList.add('hidden');
  // reveal the completed picture (hidden during play for curiosity)
  const twrap = document.getElementById('win-thumb-wrap'), timg = document.getElementById('win-thumb');
  if (!r.quadCollage && (r.thumb || r.img)) {
    try { timg.src = r.thumb || (r.img.toDataURL ? r.img.toDataURL('image/jpeg', .85) : r.img.src); } catch (e) {}
    twrap.classList.remove('hidden');
  } else twrap.classList.add('hidden');
  // no 1-of-3 star judgement — the celebration carries the joy
  document.getElementById('win-stars').style.display = 'none';
  // coin reward with count-up
  const coinWrap = document.getElementById('win-coins'), coinEl = document.getElementById('win-coin-count');
  const coinTarget = r.points || 0;
  if (coinTarget > 0) {
    coinWrap.classList.remove('hidden');
    const t0 = performance.now(), cdur = 850;
    (function tick() {
      const p = Math.min(1, (performance.now() - t0) / cdur), e = p * p * (3 - 2 * p);
      coinEl.textContent = Math.round(coinTarget * e);
      if (p < 1) requestAnimationFrame(tick); else coinEl.textContent = coinTarget;
    })();
  } else coinWrap.classList.add('hidden');
  const mins = Math.floor(r.time / 60), secs = Math.floor(r.time % 60);
  let stat = `${r.moves} moves · ${mins}:${String(secs).padStart(2, '0')} · par ${r.par}`;
  if (r.points) stat += ` · +${r.points} pts`;
  if (r.comboBest >= 2) stat += ` · best combo ×${Math.min(r.comboBest, 12)}`;
  if (r.challengeTarget) stat += r.moves <= r.challengeTarget ? ` · Target beaten (${r.challengeTarget})` : ` · Target ${r.challengeTarget}`;
  // personal-best hook — celebratory, never shaming
  if (r.newBest) stat = '🏆 New personal best!  ·  ' + stat;
  else if (r.bestMoves) stat += `  ·  best ${r.bestMoves} moves`;
  document.getElementById('win-stats').textContent = stat;
  // mode-specific buttons
  document.getElementById('btn-next').style.display =
    (G.mode === 'campaign' && G.levelIndex !== undefined && G.levelList[G.levelIndex + 1]) ||
    (G.mode === 'arcade') ? '' : 'none';
  document.getElementById('btn-next').textContent = G.mode === 'arcade' ? 'Next Puzzle' : 'Next Level';
  document.getElementById('btn-ghost').classList.toggle('hidden', !(r.ghost && r.ghost.length));
  document.getElementById('btn-share').style.display = '';
  document.getElementById('btn-challenge').style.display = (G.level.meta && G.level.meta.seed) ? '' : 'none';
  document.getElementById('win-overlay').classList.remove('hidden');
  if (!Perf.reduced()) {
    for (let i = 0; i < Math.round(60 * Perf.particleMul()); i++) {
      G.particles.push({
        x: Math.random() * W, y: -20 - Math.random() * 100, vx: (Math.random() - .5) * 60, vy: 80 + Math.random() * 120,
        g: 140, life: 0, max: 2.2 + Math.random(), size: 3 + Math.random() * 4,
        color: ['#ffd97a', '#ff6b6b', '#4ecdc4', '#45b7d1', '#96e6a1', '#ff9de2'][(Math.random() * 6) | 0],
        rot: Math.random() * 6.28, vr: (Math.random() - .5) * 10, rect: true,
      });
    }
  }
  if (window.Meta && Meta.checkReview) Meta.checkReview();
}

/* ---------------- moves / undo / ghost ---------------- */
function snapshot() {
  G.undoStack.push({ tiles: G.tiles.map(t => ({ id: t.id, gx: t.gx, gy: t.gy })), moves: G.moves });
  if (G.undoStack.length > 60) G.undoStack.shift();
}
function applySnapshot(s) {
  G.grid = Array.from({ length: G.level.gridHeight }, () => Array(G.level.gridWidth).fill(null));
  for (const st of s.tiles) {
    const t = G.tiles[st.id];
    t.gx = st.gx; t.gy = st.gy;
    G.grid[t.gy][t.gx] = t;
    const c = cellCenter(t.gx, t.gy);
    t.px = c.x; t.py = c.y;
  }
  G.moves = s.moves; G.combo = 0;
  refreshFamilies();
  G.won = false; G.failed = false;
  document.getElementById('win-overlay').classList.add('hidden');
  document.getElementById('fail-overlay').classList.add('hidden');
  updateHUD();
  checkWin();
}
function undo() {
  if (G.undoTokens <= 0 || G.undoStack.length === 0 || G.busy || G.won || G.failed) return;
  G.undoTokens--;
  applySnapshot(G.undoStack.pop());
  AudioFX.swap(); HAPTIC.drop();
  updateHUD();
}
function resetLevel() {
  const d = G.level;
  if (!d) return;
  if (d.mode === 'campaign') { startCampaignLevel(d.meta.index); return; }
  if (d.mode === 'daily') { startDaily(); return; }
  if (d.mode === 'challenge') { startChallenge(d.meta.challengeRef || {}); return; }
  if (d.mode === 'editor' && d.meta && d.meta.photoId && window.Meta) {
    const p = Meta.save.photos.find(x => x.id === d.meta.photoId);
    if (p) { Meta.photoDesc(p).then(dd => startDescriptor(dd)); return; }
  }
  if (d.mode === 'editor' && d.meta && d.meta.seed) {
    startDescriptor(generatedDesc({
      seed: d.meta.seed, grid: d.gridWidth, theme: d.meta.theme || '',
      mode: 'editor', name: d.name,
      meta: { ...d.meta, customDesc: true },
    }));
    return;
  }
  // generated modes: regenerate same seed
  if (d.meta && d.meta.seed) {
    const keep = G.sprint ? { keepSprint: true } : {};
    startDescriptor(generatedDesc({
      seed: d.meta.seed, grid: d.gridWidth, theme: d.meta.theme || '',
      mode: d.mode, moveLimit: d.moveLimit,
      meta: { ...d.meta, colorMix: d.meta.colorMix },
    }), keep);
    if (G.quad) { /* quad restart handled by caller */ }
    return;
  }
  startDescriptor(d);
}

function doSwap(a, b, opts = {}) {
  const countMove = opts.countMove !== false;
  // error-proofing: never act on missing/duplicate refs, and never swap a
  // tile that is not currently sitting on the cell we think it is (a stale
  // reference from an interrupted animation would corrupt the grid).
  if (!a || !b || a === b) return;
  if (!G.grid[a.gy] || !G.grid[b.gy]) return;
  if (G.grid[a.gy][a.gx] !== a || G.grid[b.gy][b.gx] !== b) return;
  G.__adjBefore = adjSnapshot();
  if (countMove) {
    snapshot();
    G.moves++;
    G.ghost.push([a.gx, a.gy, b.gx, b.gy]);
    if (G.ghost.length > 400) G.ghost.shift();
    if (!G.timerOn) { G.timerOn = true; G.startTime = performance.now() - G.elapsed * 1000; }
    if (window.Meta && Meta.onMove) Meta.onMove();
  }
  G.busy = true;                       // lock input for the entire swap→resolve cycle
  swapTilesNow(a, b, () => { G.busy = false; });
  if (countMove) { updateHUD(); checkMoveLimit(); }
}

/* animate the position swap (grid refs already updated here).
   onDone (optional) runs after the board is resolved — used to release the
   input lock. Shuffle/ghost callers pass none and manage their own lock. */
function swapTilesNow(a, b, onDone) {
  G.grid[a.gy][a.gx] = b; G.grid[b.gy][b.gx] = a;
  const ax = a.gx, ay = a.gy;
  a.gx = b.gx; a.gy = b.gy; b.gx = ax; b.gy = ay;
  const ca = cellCenter(a.gx, a.gy), cb = cellCenter(b.gx, b.gy);
  const a0x = a.px, a0y = a.py, b0x = b.px, b0y = b.py;
  const arc = board.cell * .3;
  const dur = CONFIG.reducedMotion ? 90 : 190;
  tween(dur, p => {
    const e = Ease.inOutCubic(p);
    const h = Math.sin(p * Math.PI) * arc;
    a.px = a0x + (ca.x - a0x) * e; a.py = a0y + (ca.y - a0y) * e - h;
    b.px = b0x + (cb.x - b0x) * e; b.py = b0y + (cb.y - b0y) * e - h;
  }, () => {
    a.px = ca.x; a.py = ca.y; b.px = cb.x; b.py = cb.y;
    try { afterSwap(); } finally { if (onDone) onDone(); }
  });
  [a, b].forEach((t, i) => setTimeout(() => {
    tween(140, p => { t.scale = 1 - Math.sin(p * Math.PI) * .12; }, () => { t.scale = 1; }, Ease.outCubic);
  }, dur + i * 10));
  AudioFX.swap();
}

function afterSwap() {
  const oldAdj = G.__adjBefore || new Set();
  const { adjPairs } = computeFamilies();
  resolveBoard(oldAdj, adjPairs);
}
function adjSnapshot() {
  const { adjPairs } = computeFamilies();
  return adjPairs;
}

/* ---------------- grouped (merged) movement ----------------
   A merged family is a rigid block: dragging any member moves the whole
   block together, and the block must fit entirely in its new position. */
function groupMembers(t) {
  // connected component of t under correct-adjacency (the rigid merged block)
  const seen = new Set([t.id]); const out = [t]; const stack = [t];
  while (stack.length) {
    const cur = stack.pop();
    for (const [dx, dy] of neighbors4(cur)) {
      const u = G.grid[cur.gy + dy] && G.grid[cur.gy + dy][cur.gx + dx];
      if (u && !seen.has(u.id) && correctAdj(cur, u, dx, dy)) { seen.add(u.id); out.push(u); stack.push(u); }
    }
  }
  return out;
}

/* animate a set of tiles from their current px,py to their (already updated)
   grid cells, easing lift/scale/tilt back to rest. Caller owns G.busy. */
function animateTilesToCells(tiles, onDone) {
  const dur = CONFIG.reducedMotion ? 90 : 205;
  const arc = board.cell * .22;
  const starts = tiles.map(t => ({ t, x: t.px, y: t.py, c: cellCenter(t.gx, t.gy), l0: t.lift || 0, s0: t.scale || 1, ti0: t.tilt || 0 }));
  tween(dur, p => {
    const e = Ease.inOutCubic(p), h = Math.sin(p * Math.PI) * arc;
    for (const s of starts) {
      s.t.px = s.x + (s.c.x - s.x) * e; s.t.py = s.y + (s.c.y - s.y) * e - h;
      s.t.lift = s.l0 * (1 - e); s.t.scale = 1 + (s.s0 - 1) * (1 - e); s.t.tilt = s.ti0 * (1 - e);
    }
  }, () => {
    for (const s of starts) { s.t.px = s.c.x; s.t.py = s.c.y; s.t.lift = 0; s.t.scale = 1; s.t.tilt = 0; }
    try { afterSwap(); } finally { if (onDone) onDone(); }
  });
  AudioFX.swap();
}

/* Validate + commit a rigid group move. Returns false (no move) if the block
   does not fit entirely on the board or would displace a pinned tile. */
function groupMove(members, anchor, targetCell) {
  const gw = G.level.gridWidth, gh = G.level.gridHeight;
  const ox = targetCell.gx - anchor.gx, oy = targetCell.gy - anchor.gy;
  if (ox === 0 && oy === 0) return false;
  const ids = new Set(members.map(m => m.id));
  // every member must land in-bounds (the whole block fits in the space)
  const dest = [];
  for (const m of members) {
    const nx = m.gx + ox, ny = m.gy + oy;
    if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) return false;
    dest.push({ m, nx, ny });
  }
  // may not displace a pinned non-member
  for (const { nx, ny } of dest) { const occ = G.grid[ny][nx]; if (occ && occ.pinned && !ids.has(occ.id)) return false; }
  // displaced = non-members currently sitting in destination cells
  const destKeys = new Set(dest.map(c => c.ny * gw + c.nx));
  const displaced = [];
  for (const { nx, ny } of dest) { const occ = G.grid[ny][nx]; if (occ && !ids.has(occ.id)) displaced.push(occ); }
  // vacated = member cells the block leaves behind
  const vacated = [];
  for (const m of members) { if (!destKeys.has(m.gy * gw + m.gx)) vacated.push({ gx: m.gx, gy: m.gy }); }
  if (displaced.length !== vacated.length) return false; // safety invariant
  // ---- commit ----
  G.__adjBefore = adjSnapshot();
  snapshot();
  G.moves++;
  if (!G.timerOn) { G.timerOn = true; G.startTime = performance.now() - G.elapsed * 1000; }
  if (window.Meta && Meta.onMove) Meta.onMove();
  // clear every involved cell, then reassign
  for (const m of members) G.grid[m.gy][m.gx] = null;
  for (const d of displaced) G.grid[d.gy][d.gx] = null;
  const involved = [];
  for (const { m, nx, ny } of dest) { m.gx = nx; m.gy = ny; G.grid[ny][nx] = m; involved.push(m); }
  displaced.sort((a, b) => (a.gy - b.gy) || (a.gx - b.gx));
  vacated.sort((a, b) => (a.gy - b.gy) || (a.gx - b.gx));
  displaced.forEach((d, i) => { const v = vacated[i]; d.gx = v.gx; d.gy = v.gy; G.grid[v.gy][v.gx] = d; involved.push(d); });
  // record for ghost replay (net positions of every involved tile)
  G.ghost.push({ g: 1, moves: involved.map(t => [t.id, t.gx, t.gy]) });
  if (G.ghost.length > 400) G.ghost.shift();
  G.busy = true;
  animateTilesToCells(involved, () => { G.busy = false; });
  updateHUD(); checkMoveLimit();
  return true;
}
function applyGroupGhost(moves) {
  const tiles = moves.map(([id]) => G.tiles[id]);
  for (const t of tiles) if (G.grid[t.gy]) G.grid[t.gy][t.gx] = null;
  const involved = [];
  for (const [id, gx, gy] of moves) { const t = G.tiles[id]; t.gx = gx; t.gy = gy; G.grid[gy][gx] = t; involved.push(t); }
  animateTilesToCells(involved, null);
}

/* ---------------- shuffle / peek / chaos ---------------- */
let _peekTimer = null;
function togglePeek() {
  if (!G.level || G.won || G.failed) return;
  if (G.peeking) { G.peeking = false; G.peekUntil = 0; if (_peekTimer) clearTimeout(_peekTimer); return; }
  G.peeking = true;
  G.peekUntil = performance.now() + (CONFIG.peekMs || 2600);
  HAPTIC.pickup();
  if (_peekTimer) clearTimeout(_peekTimer);
  _peekTimer = setTimeout(() => { G.peeking = false; G.peekUntil = 0; }, CONFIG.peekMs || 2600);
}
function shuffleBoard() {
  if (G.busy || G.won || G.failed || !G.tiles.length) return;
  if (G.moves < 2) { floater(W / 2, H * .4, 'Make a few moves first', '#fff', 16); return; }
  G.busy = true;
  const pairs = [];
  const idx = [...Array(G.tiles.length).keys()];
  const rng = Math.random;
  const nSwaps = Math.max(6, G.tiles.length);
  const avail = G.tiles.filter(t => !t.pinned);
  for (let i = 0; i < nSwaps && avail.length > 1; i++) {
    const a = avail[(rng() * avail.length) | 0], b = avail[(rng() * avail.length) | 0];
    if (a === b || (a.gx === b.gx && a.gy === b.gy)) continue;
    if (G.grid[a.gy][a.gx] !== a || G.grid[b.gy][b.gx] !== b) continue;
    pairs.push([a, b]);
  }
  // execute visually with slight stagger, no move counting beyond penalty
  G.moves += CONFIG.shufflePenaltyMoves;
  if (!G.timerOn) { G.timerOn = true; G.startTime = performance.now() - G.elapsed * 1000; }
  AudioFX.shuffle(); HAPTIC.deny();
  let i = 0;
  const step = () => {
    if (i >= pairs.length) {
      G.busy = false;
      const { adjPairs } = computeFamilies();
      resolveBoard(new Set(), adjPairs);
      updateHUD(); checkMoveLimit();
      return;
    }
    const [a, b] = pairs[i++];
    if (G.grid[a.gy][a.gx] === a && G.grid[b.gy][b.gx] === b) {
      G.__adjBefore = adjSnapshot();
      swapTilesNow(a, b);
    }
    setTimeout(step, 90);
  };
  step();
  updateHUD();
  if (window.Meta && Meta.onShuffle) Meta.onShuffle();
}

/* ---------------- hint (explains the pair) ---------------- */
function findHint() {
  const before = adjSnapshot();
  let best = null, bestScore = 0;
  for (const t of G.tiles) {
    if (t.pinned) continue;
    for (const [dx, dy] of neighbors4(t)) {
      const nx = t.gx + dx, ny = t.gy + dy;
      if (nx < 0 || ny < 0 || nx >= G.level.gridWidth || ny >= G.level.gridHeight) continue;
      const u = G.grid[ny][nx];
      if (!u || u === t || u.pinned) continue;
      G.grid[t.gy][t.gx] = u; G.grid[u.gy][u.gx] = t;
      const tx = t.gx, ty = t.gy; t.gx = u.gx; t.gy = u.gy; u.gx = tx; u.gy = ty;
      const { adjPairs } = computeFamilies();
      const score = adjPairs.size - before.size;
      t.gx = tx; t.gy = ty; u.gx = nx; u.gy = ny;
      G.grid[t.gy][t.gx] = t; G.grid[u.gy][u.gx] = u;
      if (score > bestScore) { bestScore = score; best = [t.id, u.id]; }
    }
  }
  refreshFamilies();
  return best;
}
function useHint() {
  if (G.busy || G.won || G.failed) { flashHintBtn(); return; }
  if (G.hints <= 0) { flashHintBtn(); floater(W / 2, board.y - 14, 'Out of hints', '#ffd6a0', 16); HAPTIC.deny(); return; }
  const h = findHint();
  if (!h) { flashHintBtn(); floater(W / 2, board.y - 14, 'No hint right now — keep going!', '#9fd8ff', 16); HAPTIC.deny(); return; }
  G.hints--; updateHUD();
  const a = G.tiles[h[0]], b = G.tiles[h[1]];
  const ca = cellCenter(a.gx, a.gy), cb = cellCenter(b.gx, b.gy);
  // explain: draw a link between the pair + label
  G.rings.push({ x: ca.x, y: ca.y, r: board.cell * .4, life: 0, max: 1.1, color: 'rgba(120,220,255,.9)' });
  G.rings.push({ x: cb.x, y: cb.y, r: board.cell * .4, life: 0, max: 1.1, color: 'rgba(120,220,255,.9)' });
  G.linkBeams.push({ x1: ca.x, y1: ca.y, x2: cb.x, y2: cb.y, life: 0, max: 1.1 });
  G.floaters.push({ x: (ca.x + cb.x) / 2, y: (ca.y + cb.y) / 2 - 34, text: 'These belong together!', life: 0, max: 1.1, size: 17, color: '#8fd0ff' });
  HAPTIC.pickup();
  setTimeout(() => { if (!G.won && !G.failed) doSwap(a, b); }, 950);
}
function flashHintBtn() {
  const el = document.getElementById('btn-hint');
  el.style.opacity = .4; setTimeout(() => el.style.opacity = 1, 300);
}

/* ---------------- ghost replay ---------------- */
function startGhostReplay() {
  const r = G.lastResult;
  if (!r || !r.ghost || !r.ghost.length || G.replaying) return;
  document.getElementById('win-overlay').classList.add('hidden');
  // reset board to scrambled start then replay swaps
  replayingReset();
  G.replaying = true; G.busy = true;
  let i = 0;
  const step = () => {
    if (i >= r.ghost.length || G.won) { G.replaying = false; G.busy = false; return; }
    const entry = r.ghost[i++];
    if (entry && entry.g) {
      // grouped move: replay the net permutation of all involved tiles
      G.__adjBefore = adjSnapshot();
      applyGroupGhost(entry.moves);
    } else {
      const [ax, ay, bx, by] = entry;
      const a = G.grid[ay] && G.grid[ay][ax], b = G.grid[by] && G.grid[by][bx];
      if (a && b && a !== b) {
        G.__adjBefore = adjSnapshot();
        swapTilesNow(a, b);
      }
    }
    setTimeout(step, CONFIG.reducedMotion ? 120 : 330);
  };
  step();
}
function replayingReset() {
  // rebuild grid to the level's initial scramble
  const desc = G.level;
  G.grid = Array.from({ length: desc.gridHeight }, () => Array(desc.gridWidth).fill(null));
  for (const t of G.tiles) {
    t.gx = t.sx; t.gy = t.sy;
    G.grid[t.gy][t.gx] = t;
    const c = cellCenter(t.gx, t.gy);
    t.px = c.x; t.py = c.y; t.scale = 1; t.lift = 0;
  }
  G.moves = 0; G.won = false; G.failed = false; G.combo = 0;
  refreshFamilies();
  document.getElementById('win-overlay').classList.add('hidden');
  document.getElementById('fail-overlay').classList.add('hidden');
  updateHUD();
}

/* ---------------- input ---------------- */
function tileHome(t) {
  const c = cellCenter(t.gx, t.gy);
  const x0 = t.px, y0 = t.py;
  tween(200, p => { const e2 = Ease.outBack(p); t.px = x0 + (c.x - x0) * e2; t.py = y0 + (c.y - y0) * e2; },
    () => { t.px = c.x; t.py = c.y; });
}
function tileAt(px, py) {
  let best = null, bd = 1e9;
  for (const t of G.tiles) {
    const d = Math.hypot(px - t.px, py - (t.py - t.lift));
    const r = board.cell * .72 * (t.scale || 1);
    if (d < r && d < bd) { bd = d; best = t; }
  }
  return best;
}

canvas.addEventListener('pointerdown', e => {
  AudioFX.unlock();
  // G.drag guard: ignore a second finger while a drag is already live, so a
  // multi-touch can never abandon the first tile in a lifted/stuck state.
  if (!G.level || G.won || G.failed || G.busy || G.replaying || G.drag) return;
  const t = tileAt(e.clientX, e.clientY);
  if (!t) { if (G.selected) clearSelection(); return; }   // tap empty space -> drop selection
  if (t.pinned) {
    floater(t.px, t.py - board.cell, 'Pinned — free it first', '#ffb0a0', 14);
    HAPTIC.deny();
    return;
  }
  const members = groupMembers(t);
  // a block locked by a pinned member can't be dragged as a whole
  if (members.length > 1 && members.some(m => m.pinned)) {
    floater(t.px, t.py - board.cell, 'Locked by a pinned tile', '#ffb0a0', 14);
    HAPTIC.deny();
    return;
  }
  G.drag = { tile: t, id: e.pointerId, offX: e.clientX - t.px, offY: e.clientY - (t.py - t.lift), moved: false, lastX: e.clientX, lastY: e.clientY, vx: 0, members, groupDest: null, groupFits: false, downX: e.clientX, downY: e.clientY, t0: performance.now() };
  canvas.setPointerCapture(e.pointerId);
  AudioFX.pickup(); HAPTIC.pickup();
  members.forEach(m => tween(160, p => { m.scale = 1 + Ease.outBack(p) * .09; m.lift = Ease.outBack(p) * 10; }, null));
});
canvas.addEventListener('pointermove', e => {
  if (!G.drag || e.pointerId !== G.drag.id) return;
  const d = G.drag, t = d.tile;
  d.vx = e.clientX - d.lastX; d.lastX = e.clientX; d.lastY = e.clientY;
  const tx = e.clientX - d.offX, ty = e.clientY - d.offY - t.lift * .4;
  t.px += (tx - t.px) * .6;
  t.py += (ty - t.py) * .6;
  const hc = G.hoverCell = cellAt(e.clientX, e.clientY);
  if (hc) {
    const cc = cellCenter(hc.gx, hc.gy);
    const occ = G.grid[hc.gy][hc.gx];
    const pull = (occ !== t && !(occ && occ.pinned)) ? .14 : 0;
    if (pull) { t.px += (cc.x - t.px) * pull; t.py += (cc.y - t.py) * pull; }
  }
  t.tilt = Math.max(-.14, Math.min(.14, d.vx * .006));
  if (!d.moved && G.selected) G.selected = null;   // a real drag cancels any tap-selection
  d.moved = true;
  // carry the rest of the merged block rigidly with the anchor tile
  if (d.members.length > 1) {
    for (const m of d.members) {
      if (m === t) continue;
      m.px = t.px + (m.gx - t.gx) * board.cell;
      m.py = t.py + (m.gy - t.gy) * board.cell;
      m.lift = t.lift; m.tilt = t.tilt;
    }
    // compute whether the whole block fits at the hovered offset (for preview)
    const gw = G.level.gridWidth, gh = G.level.gridHeight;
    const tc = hc || dropCellAt(e.clientX - d.offX, e.clientY - d.offY);
    d.groupDest = null; d.groupFits = false;
    if (tc) {
      const ox = tc.gx - t.gx, oy = tc.gy - t.gy;
      const ids = new Set(d.members.map(m => m.id));
      const dest = d.members.map(m => ({ gx: m.gx + ox, gy: m.gy + oy }));
      const inb = dest.every(c => c.gx >= 0 && c.gy >= 0 && c.gx < gw && c.gy < gh);
      const pinBlock = inb && dest.some(c => { const o = G.grid[c.gy][c.gx]; return o && o.pinned && !ids.has(o.id); });
      d.groupDest = dest;
      d.groupFits = inb && !pinBlock && (ox !== 0 || oy !== 0);
    }
  }
});
canvas.addEventListener('pointerup', e => {
  if (!G.drag || e.pointerId !== G.drag.id) return;
  const d = G.drag, t = d.tile;
  const members = d.members || [t];
  G.drag = null; G.hoverCell = null;
  // ease the picked-up visual (scale/lift/tilt) back to rest on every tile
  const resetVisual = m => tween(220, p => { m.scale = (1 + Ease.outBack(p) * .09) * (1 - p * .09); m.lift = (1 - p) * 10; m.tilt *= (1 - p); }, () => { m.scale = 1; m.lift = 0; m.tilt = 0; });
  // --- tap-to-swap: a tap (no real movement) selects, a second tap swaps ---
  const tapDist = Math.hypot(e.clientX - d.downX, e.clientY - d.downY);
  if (!d.moved && tapDist < 12 && performance.now() - d.t0 < 500) {
    members.forEach(resetVisual);
    handleTap(t, members);
    return;
  }
  // Decide the drop from the tile's intended CENTER (release point minus the
  // grab offset), not the eased visual px which lags behind a fast flick.
  const cx = e.clientX - d.offX, cy = e.clientY - d.offY;
  let cell = dropCellAt(cx, cy);
  if (!cell) cell = dropCellAt(t.px, t.py - t.lift);

  // ---- merged block: move/validate the whole group ----
  if (members.length > 1) {
    if (cell && groupMove(members, t, cell)) { HAPTIC.drop(); return; }
    // doesn't fit (out of bounds / pinned blocker) -> spring the block home
    members.forEach(m => { resetVisual(m); tileHome(m); });
    AudioFX.drop(); HAPTIC.deny();
    return;
  }

  // ---- single tile ----
  resetVisual(t);
  if (cell) {
    const occupant = G.grid[cell.gy][cell.gx];
    if (occupant && occupant !== t) {
      if (occupant.pinned) {
        tileHome(t);
        floater(t.px, t.py - board.cell, 'Pinned', '#ffb0a0', 14);
        HAPTIC.deny();
        return;
      }
      doSwap(t, occupant);
      HAPTIC.drop();
      return;
    } else if (occupant === t) {
      tileHome(t);
      AudioFX.drop(); HAPTIC.drop();
      return;
    }
  }
  tileHome(t);
  AudioFX.drop(); HAPTIC.drop();
});
/* Any interrupted/lost drag ends cleanly: drag state cleared, the tile's
   scale/lift/tilt eased back to rest, and the tile sprung to its home cell.
   Fires for pointercancel and for lostpointercapture (capture lost without a
   pointerup). After a normal pointerup G.drag is already null, so this no-ops. */
function cancelDrag() {
  const d = G.drag;
  G.drag = null; G.hoverCell = null;
  if (!d || !d.tile) return;
  const members = d.members || [d.tile];
  for (const m of members) {
    const s0 = m.scale || 1, l0 = m.lift || 0, ti0 = m.tilt || 0;
    tween(220, p => { m.scale = 1 + (s0 - 1) * (1 - p); m.lift = l0 * (1 - p); m.tilt = ti0 * (1 - p); },
      () => { m.scale = 1; m.lift = 0; m.tilt = 0; });
    if (!G.won && !G.failed) tileHome(m);
  }
}
/* ---- tap-to-swap: a no-move tap selects a tile/block, the next tap on
   another tile swaps (single) or relocates (block). Purely additive — drag
   is untouched, this only runs when the pointer barely moved. ---- */
function selectTile(t, members) {
  G.selected = { tile: t, members: members || groupMembers(t) };
  AudioFX.pickup(); HAPTIC.pickup();
  tween(160, p => { t.scale = 1 + Ease.outBack(p) * .06; }, () => { t.scale = 1; });
}
function clearSelection() { G.selected = null; }
function handleTap(t, members) {
  const sel = G.selected;
  if (!sel) { selectTile(t, members); return; }
  const anchor = sel.tile, selMembers = sel.members || [anchor];
  // tapping the same tile, or anywhere inside the selected block, cancels
  if (sel.tile === t || selMembers.indexOf(t) !== -1) { clearSelection(); AudioFX.drop(); return; }
  clearSelection();
  const cell = { gx: t.gx, gy: t.gy };
  if (selMembers.length > 1) {
    if (groupMove(selMembers, anchor, cell)) { HAPTIC.drop(); return; }
    floater(t.px, t.py - board.cell, "Won't fit there", '#ffb0a0', 14);
    AudioFX.drop(); HAPTIC.deny(); return;
  }
  const occupant = G.grid[cell.gy][cell.gx];
  if (occupant && occupant.pinned) { floater(t.px, t.py - board.cell, 'Pinned', '#ffb0a0', 14); HAPTIC.deny(); return; }
  if (occupant && occupant !== anchor) { doSwap(anchor, occupant); HAPTIC.drop(); return; }
  tileHome(anchor); AudioFX.drop();
}
canvas.addEventListener('pointercancel', cancelDrag);
canvas.addEventListener('lostpointercapture', cancelDrag);

/* ---------------- HUD ---------------- */
function fmtTime(s) {
  const m = Math.floor(s / 60), sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
}
function updateHUD() {
  document.getElementById('stat-moves').textContent = G.moveLimit ? `${G.moves}/${G.moveLimit}` : G.moves;
  const zen = G.mode === 'zen';
  document.getElementById('stat-time').textContent = fmtTime(G.elapsed);
  document.getElementById('stat-time').style.display = zen ? 'none' : '';
  document.getElementById('stat-moves').style.display = zen ? 'none' : '';
  document.getElementById('stat-points').textContent = '🪙 ' + G.points;
  document.getElementById('combo-badge').style.display = G.combo >= 2 ? '' : 'none';
  document.getElementById('combo-badge').textContent = `×${Math.min(G.combo, 12)}`;
  document.getElementById('hint-count').textContent = G.hints;
  document.getElementById('btn-hint').disabled = G.hints <= 0;
  const ub = document.getElementById('btn-undo');
  ub.disabled = G.undoTokens <= 0 || G.undoStack.length === 0;
  ub.querySelector('em').textContent = G.undoTokens;
  document.getElementById('btn-shuffle').disabled = G.moves < 2 || G.won || G.failed;
  document.getElementById('btn-peek').disabled = false;
  // sprint timer override
  if (G.sprint && !G.sprint.done) {
    const left = Math.max(0, (G.sprint.endsAt - performance.now()) / 1000);
    document.getElementById('stat-time').textContent = fmtTime(left);
    document.getElementById('stat-time').style.display = '';
    document.getElementById('stat-moves').textContent = G.sprint.solved;
    document.getElementById('stat-moves').style.display = '';
  }
}

/* ---------------- render ---------------- */
function draw() {
  const now = performance.now();
  ctx.clearRect(0, 0, W, H);
  drawAmbient(now);
  if (!G.level) return;

  ctx.save();
  if (G.shakeT > 0) {
    G.shakeT -= G.dt || 0;
    const a = G.shakeAmp * (G.shakeT / .16);
    ctx.translate((Math.random() - .5) * a * 2, (Math.random() - .5) * a * 2);
  }

  const cell = board.cell;
  const gw = G.level.gridWidth, gh = G.level.gridHeight;

  // board backdrop — premium framed "well" with soft depth
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 40; ctx.shadowOffsetY = 18;
  roundRect(board.x - 10, board.y - 10, board.w + 20, board.h + 20, 18);
  const _well = ctx.createLinearGradient(0, board.y - 10, 0, board.y + board.h + 10);
  _well.addColorStop(0, 'rgba(10,12,28,.55)');
  _well.addColorStop(1, 'rgba(4,5,14,.62)');
  ctx.fillStyle = _well;
  ctx.fill();
  ctx.restore();
  // thin light rim around the well
  ctx.save();
  roundRect(board.x - 10, board.y - 10, board.w + 20, board.h + 20, 18);
  ctx.strokeStyle = 'rgba(255,255,255,.09)'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.restore();

  // win cinematic: light rays + photo reveal
  if (G.winCine > 0 && !Perf.reduced()) {
    G.winCine += (G.dt || .016);
    const p = Math.min(1, G.winCine / 1.4);
    const cx = board.x + board.w / 2, cy = board.y + board.h / 2;
    const R = Math.max(W, H);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(G.winCine * .15);
    for (let i = 0; i < 12; i++) {
      ctx.rotate(Math.PI / 6);
      const g = ctx.createLinearGradient(0, 0, R, 0);
      g.addColorStop(0, `rgba(255,230,160,${.10 * (1 - p)})`);
      g.addColorStop(1, 'rgba(255,230,160,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(R, -R * .05); ctx.lineTo(R, R * .05); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
    // solved photo fades in over the board
    if (p > .35) {
      const a = Math.min(.85, (p - .35) * 1.6);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.drawImage(G.img, board.x, board.y, board.w, board.h);
      ctx.restore();
    }
  }

  // peek overlay — tap to toggle a clear view of the finished picture.
  // Fades in/out and shows remaining time so it never feels like a glitch.
  if (G.peeking && !G.won) {
    const left = G.peekUntil ? Math.max(0, G.peekUntil - now) : 1;
    const total = CONFIG.peekMs || 2600;
    // ease alpha up at the start and down in the last 500ms
    const inP = Math.min(1, (total - left) / 220);
    const outP = Math.min(1, left / 500);
    const a = 0.85 * Math.min(inP, outP);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.drawImage(G.img, board.x, board.y, board.w, board.h);
    ctx.restore();
    // thin countdown bar along the top of the board
    const frac = G.peekUntil ? left / total : 1;
    ctx.save();
    ctx.fillStyle = 'rgba(255,214,90,.9)';
    roundRect(board.x, board.y - 6, board.w * frac, 4, 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.92)';
    ctx.font = '800 12px Fredoka, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('PEEK', board.x + board.w / 2, board.y - 12);
    ctx.restore();
  }

  // drop preview
  if (G.drag && !G.won && G.drag.members && G.drag.members.length > 1) {
    // grouped block: outline every destination cell, green if it fits, red if not
    if (G.drag.groupDest) {
      const fits = G.drag.groupFits;
      const stroke = fits ? 'rgba(130,240,170,.95)' : 'rgba(255,110,120,.95)';
      const fill = fits ? 'rgba(130,240,170,.14)' : 'rgba(255,110,120,.14)';
      ctx.save();
      ctx.lineWidth = 3; ctx.setLineDash([8, 6]); ctx.lineDashOffset = -now / 40;
      for (const c of G.drag.groupDest) {
        if (c.gx < 0 || c.gy < 0 || c.gx >= gw || c.gy >= gh) continue;
        const x = board.x + c.gx * cell, y = board.y + c.gy * cell;
        ctx.fillStyle = fill; roundRect(x + 3, y + 3, cell - 6, cell - 6, 8); ctx.fill();
        ctx.strokeStyle = stroke; roundRect(x + 3, y + 3, cell - 6, cell - 6, 8); ctx.stroke();
      }
      ctx.restore();
    }
  } else if (G.drag && G.hoverCell && !G.won) {
    const { gx, gy } = G.hoverCell;
    const occupant = G.grid[gy][gx];
    if (occupant !== G.drag.tile && !(occupant && occupant.pinned)) {
      const x = board.x + gx * cell, y = board.y + gy * cell;
      ctx.save();
      ctx.fillStyle = 'rgba(140,220,255,.12)';
      roundRect(x + 3, y + 3, cell - 6, cell - 6, 8);
      ctx.fill();
      ctx.strokeStyle = 'rgba(140,220,255,.9)';
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 6]);
      ctx.lineDashOffset = -now / 40;
      roundRect(x + 3, y + 3, cell - 6, cell - 6, 8);
      ctx.stroke();
      ctx.restore();
    }
  }

  // tap-to-swap selection ring — a soft breathing outline on the chosen tile/block
  if (G.selected && !G.drag && !G.won) {
    ctx.save();
    const pulse = .5 + .5 * Math.sin(now / 260);
    ctx.lineWidth = 3.5; ctx.setLineDash([9, 6]); ctx.lineDashOffset = -now / 34;
    ctx.strokeStyle = `rgba(255,214,90,${.65 + pulse * .3})`;
    ctx.shadowColor = 'rgba(255,200,70,.6)'; ctx.shadowBlur = 10;
    for (const m of G.selected.members) {
      const x = board.x + m.gx * cell, y = board.y + m.gy * cell;
      roundRect(x + 3, y + 3, cell - 6, cell - 6, 9); ctx.stroke();
    }
    ctx.restore();
  }

  const dragSet = (G.drag && G.drag.members) ? new Set(G.drag.members) : null;
  const isDrag = t => !!dragSet && dragSet.has(t);
  const drawList = [...G.tiles].sort((a, b) => (isDrag(a) ? 1 : 0) - (isDrag(b) ? 1 : 0));

  // color-mix dimming is disabled: tiles stay at full original color, and the
  // merged state is shown by the steady family border + seams instead of a veil.
  const colorMix = false;

  for (const t of drawList) {
    const nowSec = now / 1000;
    const appearP = Math.min(1, Math.max(0, (nowSec - t.__born - t.appearDelay * .3) / .35));
    const alpha = appearP * appearP * (3 - 2 * appearP);
    const liftPx = (t.lift || 0);
    const sc = (t.scale || 1) * (1 + liftPx * .004);
    const dw = cell * sc, dh = cell * sc;
    const dx = t.px - dw / 2, dy = t.py - liftPx - dh / 2;

    ctx.save();
    ctx.globalAlpha = alpha;
    if (t.tilt) { ctx.translate(t.px, t.py - liftPx); ctx.rotate(t.tilt); ctx.translate(-t.px, -(t.py - liftPx)); }
    const lifted = liftPx > 1 || isDrag(t);
    if (lifted) {
      ctx.save();
      const lift = Math.max(liftPx, 6);
      ctx.shadowColor = 'rgba(0,0,0,.5)';
      ctx.shadowBlur = 14 + lift * .9; ctx.shadowOffsetY = 6 + lift * .5;
      ctx.fillStyle = '#000';
      roundRect(dx + 5, dy + 8, dw - 10, dh - 10, 8); ctx.fill();
      ctx.restore();
    }
    ctx.drawImage(G.img, t.ox * (G.img.width / gw), t.oy * (G.img.height / gh), G.img.width / gw, G.img.height / gh, dx, dy, dw, dh);
    // specular gloss sweep on a lifted/dragged tile — makes it feel picked up
    if (lifted) {
      ctx.save();
      ctx.beginPath(); ctx.rect(dx, dy, dw, dh); ctx.clip();
      const _gl = ctx.createLinearGradient(dx, dy, dx, dy + dh);
      _gl.addColorStop(0, 'rgba(255,255,255,.24)');
      _gl.addColorStop(.4, 'rgba(255,255,255,.05)');
      _gl.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = _gl; ctx.fillRect(dx, dy, dw, dh);
      ctx.restore();
    }
    // pinned badge
    if (t.pinned) {
      ctx.fillStyle = 'rgba(255,120,90,.95)';
      ctx.beginPath(); ctx.arc(dx + dw - 10, dy + 10, 9, 0, 6.29); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = '800 11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('P', dx + dw - 10, dy + 11);
    }
    // color-mix veil: darkens until the tile's edges are resolved
    if (colorMix && t.tintA > .02 && !G.won) {
      const resolved = Math.min(1, (t.adjN || 0) / 3 + ((t.famSize || 1) - 1) * .12);
      const a = t.tintA * (1 - resolved);
      if (a > .02) {
        ctx.save();
        ctx.beginPath(); roundRect(dx, dy, dw, dh, 5); ctx.clip();
        ctx.globalCompositeOperation = 'source-atop';
        ctx.globalAlpha = alpha * a;
        ctx.fillStyle = '#0a0818';
        ctx.fillRect(dx, dy, dw, dh);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  // merged families get a calm, STEADY outline around their perimeter
  // (replaces the old pulsing shimmer — no vibration, just a clear border)
  if (!G.won) {
    ctx.save();
    ctx.lineWidth = Math.max(2, cell * .045);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,.26)';
    ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 4;
    const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const t of G.tiles) {
      if ((t.famSize || 1) < 2 || isDrag(t)) continue;
      const x0 = board.x + t.gx * cell, y0 = board.y + t.gy * cell;
      for (const [dx, dy] of nb) {
        const u = G.grid[t.gy + dy] && G.grid[t.gy + dy][t.gx + dx];
        if (u && sameFamily2(t, u)) continue;   // interior edge — skip
        ctx.beginPath();
        if (dx === 1) { ctx.moveTo(x0 + cell, y0); ctx.lineTo(x0 + cell, y0 + cell); }
        else if (dx === -1) { ctx.moveTo(x0, y0); ctx.lineTo(x0, y0 + cell); }
        else if (dy === 1) { ctx.moveTo(x0, y0 + cell); ctx.lineTo(x0 + cell, y0 + cell); }
        else { ctx.moveTo(x0, y0); ctx.lineTo(x0 + cell, y0); }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  drawSeams(cell, gw, gh);
  drawHintBeam();
  drawEffects(cell);
  ctx.restore();
}

function drawHintBeam() {
  if (!G.linkBeams) return;
  const now = performance.now();
  for (let i = G.linkBeams.length - 1; i >= 0; i--) {
    const b = G.linkBeams[i];
    b.life += G.dt || 0;
    if (b.life > b.max) { G.linkBeams.splice(i, 1); continue; }
    const p = b.life / b.max;
    const a = p < .2 ? p / .2 : 1 - (p - .2) / .8;
    ctx.save();
    ctx.globalAlpha = a * .8;
    ctx.strokeStyle = '#8fd0ff';
    ctx.lineWidth = 4; ctx.lineCap = 'round';
    ctx.setLineDash([10, 8]);
    ctx.lineDashOffset = -now / 30;
    ctx.beginPath();
    // slight arc for style
    const mx = (b.x1 + b.x2) / 2, my = (b.y1 + b.y2) / 2 - 24;
    ctx.moveTo(b.x1, b.y1);
    ctx.quadraticCurveTo(mx, my, b.x2, b.y2);
    ctx.stroke();
    ctx.restore();
  }
}

function drawSeams(cell, gw, gh) {
  refreshFamilies();
  const now = performance.now();
  const thick = CONFIG.colorBlind ? 1.9 : 1;
  ctx.save();
  ctx.lineWidth = Math.max(1.5, cell * .022) * thick;
  const seamColor = CONFIG.colorBlind ? 'rgba(10,8,24,.85)' : 'rgba(24,20,40,.34)';
  const outerColor = CONFIG.colorBlind ? 'rgba(10,8,24,.9)' : 'rgba(24,20,40,.5)';
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const t = G.grid[y][x];
      if (!t) continue;
      const x0 = board.x + x * cell, y0 = board.y + y * cell;
      const dirs = [[1, 0, 'h'], [-1, 0, 'h'], [0, 1, 'v'], [0, -1, 'v']];
      for (const [dx, dy, o] of dirs) {
        const nx = x + dx, ny = y + dy;
        const u = (nx >= 0 && ny >= 0 && nx < gw && ny < gh) ? G.grid[ny][nx] : null;
        const sameFam = u && sameFamily2(t, u);
        let alpha = CONFIG.colorBlind ? .8 : .34;
        if (sameFam) {
          const ekey = canonicalEdgeKey(x, y, nx, ny);
          const ft = G.seamFades.get(ekey);
          if (ft) {
            const p = (now - ft) / 260;
            if (p < 1) { alpha *= (1 - p); } else G.seamFades.delete(ekey);
          } else continue;
        }
        if (!u) alpha = CONFIG.colorBlind ? .9 : .5;
        ctx.strokeStyle = CONFIG.colorBlind ? `rgba(10,8,24,${Math.min(1, alpha)})` : `rgba(24,20,40,${alpha})`;
        ctx.beginPath();
        if (o === 'h') {
          const ex = dx === 1 ? x0 + cell : x0;
          ctx.moveTo(ex, y0 + 1); ctx.lineTo(ex, y0 + cell - 1);
        } else {
          const ey = dy === 1 ? y0 + cell : y0;
          ctx.moveTo(x0 + 1, ey); ctx.lineTo(x0 + cell - 1, ey);
        }
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}
function canonicalEdgeKey(x1, y1, x2, y2) {
  if (y1 === y2) return `h:${Math.min(x1, x2) + 1}:${y1}`;
  return `v:${x1}:${Math.min(y1, y2) + 1}`;
}
function sameFamily2(a, b) {
  return _fams && a.family === b.family && _fams.get(a.family) && _fams.get(a.family).length > 1;
}

function drawEffects(cell) {
  const now = performance.now() / 1000;
  // win celebration glow flash
  if (G.winFlash > 0) {
    G.winFlash -= (G.dt || .016) * 1.3;
    const a = Math.max(0, G.winFlash);
    const g = ctx.createRadialGradient(W / 2, H * .44, 0, W / 2, H * .44, Math.max(W, H) * .72);
    g.addColorStop(0, `rgba(255,242,205,${.4 * a})`);
    g.addColorStop(1, 'rgba(255,242,205,0)');
    ctx.save(); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); ctx.restore();
  }
  for (let i = G.particles.length - 1; i >= 0; i--) {
    const p = G.particles[i];
    p.life += G.dt || 0;
    if (p.life > p.max) { G.particles.splice(i, 1); continue; }
    p.vy += p.g * (G.dt || 0);
    p.x += p.vx * (G.dt || 0); p.y += p.vy * (G.dt || 0);
    p.rot += p.vr * (G.dt || 0);
    const a = 1 - p.life / p.max;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.fillStyle = p.color;
    if (p.rect) ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
    else { ctx.beginPath(); ctx.arc(0, 0, p.size / 2, 0, 6.29); ctx.fill(); }
    ctx.restore();
  }
  for (let i = G.rings.length - 1; i >= 0; i--) {
    const r = G.rings[i];
    r.life += G.dt || 0;
    if (r.life > r.max) { G.rings.splice(i, 1); continue; }
    const p = r.life / r.max;
    // expansion is clamped to roughly a tile unless the ring opts into a big
    // screen-space grow (win celebration). Board rings are clipped to the board.
    const grow = r.grow != null ? r.grow : board.cell * .55;
    ctx.save();
    if (!r.screen && board.cell) { roundRect(board.x - 6, board.y - 6, board.w + 12, board.h + 12, 16); ctx.clip(); }
    ctx.globalAlpha = (1 - p) * .8;
    ctx.strokeStyle = r.color;
    ctx.lineWidth = 3 * (1 - p) + 1;
    ctx.beginPath(); ctx.arc(r.x, r.y, r.r + p * grow, 0, 6.29); ctx.stroke();
    ctx.restore();
  }
  for (let i = G.edgeGlows.length - 1; i >= 0; i--) {
    const g = G.edgeGlows[i];
    g.life += G.dt || 0;
    if (g.life > g.max) { G.edgeGlows.splice(i, 1); continue; }
    const p = g.life / g.max;
    const a = p < .15 ? p / .15 : 1 - (p - .15) / .85;
    ctx.save();
    ctx.globalAlpha = a * .9;
    ctx.strokeStyle = g.color;
    ctx.lineWidth = 4 + Math.sin(p * Math.PI) * 3;
    ctx.shadowColor = g.color; ctx.shadowBlur = 16;
    ctx.beginPath();
    for (const [x1, y1, x2, y2] of g.segs) { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); }
    ctx.stroke();
    ctx.restore();
  }
  for (let i = G.floaters.length - 1; i >= 0; i--) {
    const f = G.floaters[i];
    f.life += G.dt || 0;
    if (f.life > f.max) { G.floaters.splice(i, 1); continue; }
    const p = f.life / f.max;
    const pop = f.grad ? (p < .22 ? Ease.outBack(p / .22) * 1.1 : 1.1 - Math.min(1, (p - .22) / .78) * .1) : (p < .18 ? Ease.outBack(p / .18) : 1);
    const y = f.y - p * (f.grad ? 46 : 60);
    ctx.save();
    ctx.globalAlpha = p > .72 ? 1 - (p - .72) / .28 : 1;
    ctx.translate(f.x, y);
    ctx.scale(pop, pop);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (f.grad) {
      // word-art: rounded display font, thick dark outline, gradient fill, glow
      ctx.font = `700 ${f.size}px "Fredoka", -apple-system, sans-serif`;
      ctx.lineWidth = f.size * .22; ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(24,10,44,.85)';
      ctx.strokeText(f.text, 0, 0);
      const g = ctx.createLinearGradient(0, -f.size * .6, 0, f.size * .6);
      f.grad.forEach((c, k) => g.addColorStop(k / (f.grad.length - 1), c));
      ctx.shadowColor = 'rgba(255,210,120,.6)'; ctx.shadowBlur = 16;
      ctx.fillStyle = g;
      ctx.fillText(f.text, 0, 0);
    } else {
      ctx.font = `800 ${f.size}px -apple-system, "Segoe UI", sans-serif`;
      ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(20,16,40,.55)';
      ctx.strokeText(f.text, 0, 0);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, 0, 0);
    }
    ctx.restore();
  }
  // flying coins -> coin vault
  for (let i = G.coins.length - 1; i >= 0; i--) {
    const c = G.coins[i];
    c.life += G.dt || 0;
    if (c.life < c.delay) continue;
    const t = (c.life - c.delay);
    if (t <= c.scatter) {
      // brief scatter/arc out from the merge point
      const k = t / c.scatter;
      c.x = c.sx + c.vx * k * .3; c.y = c.sy + c.vy * k * .3 + 300 * k * k * .02;
      c.cx = c.x; c.cy = c.y;
    } else {
      const k = Math.min(1, (t - c.scatter) / c.fly);
      const e = k * k * (3 - 2 * k);
      c.x = (c.cx != null ? c.cx : c.sx) + ((c.tx) - (c.cx != null ? c.cx : c.sx)) * e;
      c.y = (c.cy != null ? c.cy : c.sy) + ((c.ty) - (c.cy != null ? c.cy : c.sy)) * e - Math.sin(k * Math.PI) * 40;
      if (k >= 1) { G.coins.splice(i, 1); bumpVault(); AudioFX.drop && AudioFX.drop(); continue; }
    }
    // draw a shiny coin
    const r = board.cell ? Math.max(9, board.cell * .16) : 12;
    ctx.save();
    ctx.translate(c.x, c.y);
    const gg = ctx.createLinearGradient(-r, -r, r, r);
    gg.addColorStop(0, '#ffe79a'); gg.addColorStop(.5, '#ffcf4d'); gg.addColorStop(1, '#e8a81c');
    ctx.fillStyle = gg; ctx.strokeStyle = '#b9820f'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, 6.29); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.75)';
    ctx.beginPath(); ctx.ellipse(-r * .3, -r * .35, r * .28, r * .18, -.5, 0, 6.29); ctx.fill();
    ctx.restore();
  }
}

function floater(x, y, text, color, size = 18) {
  G.floaters.push({ x, y, text, life: 0, max: 1.4, size, color: color || '#fff' });
}
/* A floating word-art label (gradient fill, outline, pop) for merge praise. */
function wordArt(x, y, text, grad, size = 30) {
  G.floaters.push({ x, y, text, life: 0, max: 1.3, size, color: '#fff', grad });
}
/* Coin burst that arcs from (fromX,fromY) up to the coin vault in the HUD,
   bumping the vault counter as each coin lands. Pure visual (points already
   awarded). */
function coinFly(amount, fromX, fromY) {
  const el = document.getElementById('stat-points');
  let tx = W - 46, ty = 40 + (window.visualViewport ? 0 : 0);
  if (el) { const r = el.getBoundingClientRect(); tx = r.left + r.width / 2; ty = r.top + r.height / 2; }
  const n = Math.max(6, Math.min(20, Math.round(amount / 6) + 5));
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, sp = 20 + Math.random() * 60;
    G.coins.push({
      x: fromX + Math.cos(a) * sp * .4, y: fromY + Math.sin(a) * sp * .4,
      sx: fromX, sy: fromY, tx, ty,
      vx: Math.cos(a) * sp, vy: -40 - Math.random() * 80,
      delay: .02 + i * .035, life: 0, scatter: .28, fly: .55 + Math.random() * .12, spin: Math.random() * 6.28,
    });
  }
  AudioFX.pickup && AudioFX.pickup();
}
function bumpVault() {
  const el = document.getElementById('stat-points');
  if (!el) return;
  el.style.transition = 'transform .12s cubic-bezier(.2,1.6,.3,1)';
  el.style.transform = 'scale(1.35)';
  setTimeout(() => { el.style.transform = 'scale(1)'; }, 120);
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/* ---------------- main loop ---------------- */
let last = performance.now();
function loop(now) {
  try {
    loopBody(now);
  } catch (err) {
    // Never let a single frame's exception kill the render loop (that is what
    // freezes tiles mid-move). Log it, recover interactivity, keep animating.
    try { if (window.Meta && Meta.Telemetry) Meta.Telemetry.log('loop: ' + (err && err.message || err)); } catch (e) {}
    G.busy = false; G.drag = null; G.hoverCell = null;
  }
  requestAnimationFrame(loop);
}
function loopBody(now) {
  const rawDt = Perf.frame(now);
  let dt = rawDt * G.timeScale;
  if (G.slowT > 0) { G.slowT -= rawDt; if (G.slowT <= 0) G.timeScale = 1; }
  if (G.timerOn && !G.won && !G.failed) {
    G.elapsed = (now - G.startTime) / 1000;
    if (Math.floor(G.elapsed) !== Math.floor(G.elapsed - rawDt)) updateHUD();
  }
  if (G.sprint && !G.sprint.done) {
    if (now >= G.sprint.endsAt && !G.won) {
      G.sprint.done = true;
      endSprint();
    } else if (Math.floor((G.sprint.endsAt - now) / 1000) !== Math.floor((G.sprint.endsAt - now - rawDt * 1000) / 1000)) {
      updateHUD();
    }
  }
  const nowSec = now / 1000;
  for (let i = tweens.length - 1; i >= 0; i--) {
    const tw = tweens[i];
    const p = Math.min(1, Math.max(0, (nowSec - tw.start) / tw.dur));
    tw.update(tw.ease ? tw.ease(p) : p);
    if (p >= 1) { tweens.splice(i, 1); if (tw.done) tw.done(); }
  }
  // stray-tile watchdog: recover tiles left off-board (cancelled gestures, etc.)
  if (G.level && !G.busy && !G.won && !G.failed && board) {
    const dragging = G.drag && G.drag.members;
    for (const t of G.tiles) {
      if (dragging && dragging.indexOf(t) !== -1) continue;
      const c = cellCenter(t.gx, t.gy);
      const dist = Math.hypot(t.px - c.x, t.py - c.y);
      if (dist > board.cell * 1.6) {
        if (!t.__stray) t.__stray = nowSec;
        else if (nowSec - t.__stray > 1.2) { t.__stray = 0; tileHome(t); }
      } else t.__stray = 0;
    }
  }
  G.dt = rawDt;
  draw();
}

function endSprint() {
  G.sprint.done = true;
  const s = G.sprint;
  G.lastResult = {
    stars: 0, moves: s.solved, time: CONFIG.sprintSeconds,
    par: 0, mode: 'sprint', levelId: 'sprint', levelName: 'Sprint',
    points: s.earned, sprintSolved: s.solved,
  };
  if (window.Meta) Meta.onSprintEnd(s);
  document.getElementById('win-title').textContent = "Time's Up!";
  document.getElementById('win-stars').style.display = 'none';
  document.getElementById('win-thumb-wrap').classList.add('hidden');
  document.getElementById('win-collage-wrap').classList.add('hidden');
  // coin tally for the run
  const coinWrap = document.getElementById('win-coins'), coinEl = document.getElementById('win-coin-count');
  if (s.earned > 0) { coinWrap.classList.remove('hidden'); coinEl.textContent = s.earned; }
  else coinWrap.classList.add('hidden');
  document.getElementById('win-stats').textContent =
    `You solved ${s.solved} puzzle${s.solved === 1 ? '' : 's'} in ${CONFIG.sprintSeconds}s`;
  document.getElementById('btn-next').style.display = 'none';
  document.getElementById('btn-ghost').style.display = 'none';
  document.getElementById('btn-share').style.display = '';
  document.getElementById('btn-challenge').style.display = 'none';
  document.getElementById('win-overlay').classList.remove('hidden');
}

/* ---------------- boot ---------------- */
const Game = {
  startCampaignLevel, startDaily, startArcade, startZen, startSprint, startQuad,
  startCustomLevel, startChallenge, startDescriptor, showHub: null,
  generatedDesc, descFromImage,
  get state() { return G; },
};
window.Game = Game;
window.togglePeek = togglePeek;

(async function boot() {
  if (window.Meta) { Meta.load(); await Meta.bootExtra && Meta.bootExtra(); }
  await loadLevelList();
  if (window.Meta && Meta.migrateLegacy) Meta.migrateLegacy(G.levelList);
  if (window.Meta) Meta.onBoot && Meta.onBoot();
  buildHub();
  // a shared ?c= deep link opens that exact puzzle; otherwise resume campaign
  const deepLink = (window.Meta && Meta.consumeDeepLink) ? Meta.consumeDeepLink() : null;
  if (deepLink) {
    startChallenge(deepLink);
  } else {
    // auto-start first unlocked campaign level for instant play
    const startIdx = Math.min((Meta && Meta.save ? Meta.save.unlocked || 1 : 1) - 1, G.levelList.length - 1);
    await startLevel(Math.max(0, startIdx));
  }
  document.getElementById('loader').classList.add('gone');
  requestAnimationFrame(loop);
})();

async function loadLevelList() {
  try {
    const res = await fetch('levels/manifest.json');
    G.levelList = await res.json();
  } catch (e) {
    G.levelList = ['level_01_3x3'];
  }
}

/* campaign level-select grid builder (used inside hub Play tab) */
function buildCampaignGrid(container) {
  container.innerHTML = '';
  const unlocked = (window.Meta && Meta.save) ? Meta.save.unlocked || 1 : 1;
  G.levelList.forEach((name, i) => {
    const card = document.createElement('button');
    const stars = (window.Meta && Meta.save && Meta.save.stars) ? (Meta.save.stars['c:' + name] || 0) : 0;
    // unsolved previews stay a mystery (blurred) until the level is completed
    card.className = 'level-card' + (i >= unlocked ? ' locked' : '') + (stars === 0 ? ' unsolved' : '');
    const best = (window.Meta && Meta.save && Meta.save.best) ? Meta.save.best['c:' + name] : null;
    card.innerHTML = `
      <img src="levels/${name}/thumb.jpg" alt="" loading="lazy">
      <div class="meta">
        <b>${prettyName(name)}</b>
        <span>${name.match(/_(\d+x\d+)$/)?.[1] || ''}${best ? ' · best ' + best.moves : ''}</span>
        <div class="stars">${stars > 0 ? '✓ Done' : ''}</div>
      </div>`;
    card.onclick = () => { if (i < unlocked) startCampaignLevel(i); };
    container.appendChild(card);
  });
}

/* hub show/hide + tab switching (wired by meta.js) */
function showHub(tab) {
  document.getElementById('hub').classList.remove('hidden');
  document.getElementById('topbar').classList.add('hidden');
  document.getElementById('bottombar').classList.add('hidden');
  document.body.classList.remove('zen-mode');
  if (window.Meta) Meta.refreshHub && Meta.refreshHub(tab || 'play');
}
function buildHub() {
  const hub = document.getElementById('hub');
  if (hub) hub.classList.add('hidden');
}
Game.showHub = showHub;
