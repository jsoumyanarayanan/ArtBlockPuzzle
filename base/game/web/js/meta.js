/* =========================================================================
   Art Block Puzzle — meta layer
   Save v2 + migration, points/streaks/login calendar, achievements,
   weekly stats, share cards, challenge codes, level editor, remote-level
   hook, telemetry-lite, settings, hub UI, PWA registration.
   ========================================================================= */
'use strict';

const Meta = (() => {

  /* ================= save (v2) ================= */
  const DEF = () => ({
    v: 2,
    points: 0,
    unlocked: 1,                       // campaign levels unlocked (count)
    stars: {},                         // levelId -> 0..3
    best: {},                          // levelId -> {moves,time,stars}
    totals: { wins: 0, merges: 0, plays: 0, shares: 0, hintsUsed: 0, shuffles: 0, undoUsed: 0 },
    streak: { count: 0, lastDailyKey: '', freezeWeek: '', freezesLeft: 1 },
    login: { lastKey: '', streak: 0 },
    loginCalendar: [],                 // dates already rewarded [{key,idx}]
    achievements: {},                  // id -> timestamp
    customs: [],                       // {seed,theme,grid,name}
    photos: [],                        // {id,name,grid,img}
    arcadeSeed: 1,
    sprintBest: { solved: 0, earned: 0 },
    dailyDays: [],                     // distinct daily keys played
    weekly: {},                        // weekKey -> {wins,points}
    settings: { haptics: true, sfx: true, reducedMotion: false, colorBlind: false, quality: 'auto' },
    diag: [],
    lastPlayTs: 0,
    playSeconds: 0,
    reviewAsked: false,
    shareToday: {},                    // date -> count (soft cap awareness)
    tutorialDone: false,               // first-run interactive tutorial seen
  });

  let save = DEF();

  function load() {
    try {
      const raw = localStorage.getItem(CONFIG.saveKey);
      if (raw) {
        const s = JSON.parse(raw);
        save = Object.assign(DEF(), s);
        save.totals = Object.assign(DEF().totals, s.totals || {});
        save.settings = Object.assign(DEF().settings, s.settings || {});
        save.streak = Object.assign(DEF().streak, s.streak || {});
        save.login = Object.assign(DEF().login, s.login || {});
      } else {
        // maybe legacy v1
        const leg = localStorage.getItem(CONFIG.legacySaveKey);
        if (leg) {
          const s = JSON.parse(leg);
          save.unlocked = s.unlocked || 1;
          save.__legacyStars = s.stars || {};
        }
      }
    } catch (e) { save = DEF(); }
    applySettings();
  }

  function persist() {
    try { localStorage.setItem(CONFIG.saveKey, JSON.stringify(save)); } catch (e) {}
  }

  /* migrate v1 star map (index -> levelId) once level list is known */
  function migrateLegacy(levelList) {
    if (!save.__legacyStars || !levelList) return;
    for (const k in save.__legacyStars) {
      const name = levelList[+k];
      if (name) save.stars['c:' + name] = Math.max(save.stars['c:' + name] || 0, save.__legacyStars[k]);
    }
    delete save.__legacyStars;
    persist();
  }

  /* ================= settings ================= */
  function applySettings() {
    const s = save.settings;
    CONFIG.haptics = !!s.haptics;
    CONFIG.reducedMotion = !!s.reducedMotion;
    CONFIG.colorBlind = !!s.colorBlind;
    CONFIG.quality = s.quality || 'auto';
    if (window.AudioFX) AudioFX.setEnabled(!!s.sfx);
    if (CONFIG.quality === 'low') Perf.low = true;
    if (CONFIG.quality === 'high') Perf.low = false;
  }
  function setSetting(k, v) { save.settings[k] = v; applySettings(); persist(); }

  /* ================= economy ================= */
  function addPoints(n) {
    save.points += n;
    const wk = Seed.weekKey();
    save.weekly[wk] = save.weekly[wk] || { wins: 0, points: 0 };
    save.weekly[wk].points += n;
    persist();
    updatePointsChip();
  }
  function updatePointsChip() {
    const el = document.getElementById('hub-points');
    if (el) el.textContent = save.points;
    const el2 = document.getElementById('stat-points-total');
    if (el2) el2.textContent = save.points;
  }
  /* share reward is granted at most once per day, only on a real share */
  function grantShareReward() {
    const day = new Date().toISOString().slice(0, 10);
    if (save.lastShareDay === day) return false;
    save.lastShareDay = day;
    addPoints(CONFIG.points.shareBonus);
    return true;
  }

  /* login calendar — 7-day reward cycle, auto-claimed */
  function checkLoginCalendar() {
    const today = Seed.dailyKey();
    const y = new Date(); y.setDate(y.getDate() - 1);
    const yKey = Seed.dailyKey(y);
    if (save.login.lastKey !== today) {
      save.login.streak = (save.login.lastKey === yKey) ? save.login.streak + 1 : 1;
      save.login.lastKey = today;
      const idx = Math.min(save.login.streak, CONFIG.points.loginCalendar.length) - 1;
      const already = (save.loginCalendar || []).some(d => d.key === today);
      if (!already) {
        const reward = CONFIG.points.loginCalendar[idx];
        save.loginCalendar.push({ key: today, idx });
        if ((save.loginCalendar || []).length > 30) save.loginCalendar = save.loginCalendar.slice(-30);
        addPoints(reward);
        setTimeout(() => floaterMsg(`Day ${save.login.streak} login — +${reward} pts`), 800);
        AudioFX.coin && AudioFX.coin();
      }
      persist();
    }
  }

  /* comeback bonus — returning after 3+ days */
  function checkComeback() {
    const now = Date.now();
    const last = save.lastPlayTs || 0;
    save.lastPlayTs = now;
    if (last && now - last > 3 * 86400000) {
      addPoints(150);
      setTimeout(() => floaterMsg('Welcome back! +150 pts'), 1200);
    }
    persist();
  }

  /* daily streak with freeze */
  function dailyPlayed() {
    const key = Seed.dailyKey();
    if (save.dailyDays.includes(key)) return;
    save.dailyDays.push(key);
    if (save.dailyDays.length > 60) save.dailyDays = save.dailyDays.slice(-60);

    const y = new Date(); y.setDate(y.getDate() - 1);
    const yKey = Seed.dailyKey(y);
    const twoAgo = new Date(); twoAgo.setDate(twoAgo.getDate() - 2);
    const tKey = Seed.dailyKey(twoAgo);

    if (save.streak.lastDailyKey === key) return;         // already counted
    if (save.streak.lastDailyKey === yKey) {
      save.streak.count++;
    } else if (save.streak.lastDailyKey === tKey && save.streak.freezesLeft > 0 &&
               save.streak.freezeWeek !== Seed.weekKey()) {
      // missed exactly one day and have a freeze -> consume it
      save.streak.count++;
      save.streak.freezesLeft--;
      save.streak.freezeWeek = Seed.weekKey();
      setTimeout(() => floaterMsg('Streak freeze used — streak saved!'), 1000);
    } else {
      save.streak.count = 1;
    }
    save.streak.lastDailyKey = key;
    addPoints(CONFIG.points.streakDayBonus * Math.min(save.streak.count, 7));
    persist();
  }

  /* ================= achievements ================= */
  const ACH = {
    first_win:   { icon: '🎉', name: 'First Solve', desc: 'Complete your first puzzle' },
    wins_5:      { icon: '🏅', name: 'Getting Warm', desc: 'Solve 5 puzzles' },
    wins_25:     { icon: '🥈', name: 'Dedicated', desc: 'Solve 25 puzzles' },
    wins_100:    { icon: '🥇', name: 'Centurion', desc: 'Solve 100 puzzles' },
    merges_50:   { icon: '🧩', name: 'Neighborly', desc: 'Land 50 merges' },
    mega:        { icon: '💥', name: 'Mega Merge', desc: 'Trigger a MEGA merge' },
    masterpiece: { icon: '👑', name: 'Masterpiece', desc: 'Complete a whole picture in one family' },
    no_hint:     { icon: '🧠', name: 'Self Reliant', desc: 'Win without using a hint' },
    speed:       { icon: '⚡', name: 'Speed Artist', desc: 'Win at ≤75% of par moves' },
    daily_3:     { icon: '📅', name: 'Daily Devotee', desc: 'Play the daily puzzle 3 days' },
    daily_7:     { icon: '🔥', name: 'Week Warrior', desc: 'Daily streak of 7' },
    share_1:     { icon: '📤', name: 'Spread the Word', desc: 'Share a score card' },
    editor_1:    { icon: '🎨', name: 'Level Designer', desc: 'Create a custom level' },
    challenge_1: { icon: '⚔️', name: 'Challenger', desc: 'Win a friend challenge' },
    sprint_10:   { icon: '⏱️', name: 'Sprinter', desc: 'Solve 10 puzzles in one sprint' },
    quad_1:      { icon: '🖼️', name: 'Quad Master', desc: 'Finish a Quad challenge' },
    streak_7:    { icon: '❄️', name: 'Ice Cold', desc: 'Reach a 7-day daily streak' },
    rich_2k:     { icon: '💰', name: 'Tycoon', desc: 'Earn 2,000 lifetime points' },
  };

  function unlock(id) {
    if (save.achievements[id]) return;
    save.achievements[id] = Date.now();
    persist();
    const a = ACH[id];
    if (a) {
      floaterMsg(`Achievement: ${a.icon} ${a.name}`);
      AudioFX.coin && AudioFX.coin();
      buildMorePanel && buildMorePanel();
    }
  }
  function check(ev, data) {
    const t = save.totals;
    switch (ev) {
      case 'win': {
        t.wins++;
        if (t.wins >= 1) unlock('first_win');
        if (t.wins >= 5) unlock('wins_5');
        if (t.wins >= 25) unlock('wins_25');
        if (t.wins >= 100) unlock('wins_100');
        if (data.hintsUsed === 0) unlock('no_hint');
        if (data.par && data.moves <= data.par * .75) unlock('speed');
        if (data.mode === 'daily') { if (save.dailyDays.length >= 3) unlock('daily_3'); if (save.streak.count >= 7) unlock('daily_7'); if (save.streak.count >= 7) unlock('streak_7'); }
        if (data.mode === 'challenge' && data.challengeWon) unlock('challenge_1');
        if (data.mode === 'quad') unlock('quad_1');
        if (save.points >= 2000) unlock('rich_2k');
        break;
      }
      case 'merge':
        t.merges += data.count || 1;
        if (t.merges >= 50) unlock('merges_50');
        if (data.tier >= 2) unlock('mega');
        if (data.tier >= 3) unlock('masterpiece');
        break;
      case 'share': unlock('share_1'); break;
      case 'editor': unlock('editor_1'); break;
      case 'sprint': if (data.solved >= 10) unlock('sprint_10'); break;
    }
    persist();
  }

  /* ================= share cards ================= */
  async function shareResult(r) {
    // build card
    const c = document.createElement('canvas');
    c.width = 640; c.height = 400;
    const g = c.getContext('2d');
    const hue = hashSeed(String(r.levelId || 'x')) % 360;
    const grad = g.createLinearGradient(0, 0, 640, 400);
    grad.addColorStop(0, `hsl(${hue} 55% 22%)`);
    grad.addColorStop(1, `hsl(${(hue + 60) % 360} 60% 12%)`);
    g.fillStyle = grad; g.fillRect(0, 0, 640, 400);
    // thumb
    try {
      const src = r.quadCollage ? r.quadCollage.toDataURL('image/jpeg', .85) : (r.thumb || r.img);
      const img = await loadImgAny(src);
      if (img) {
        const s = Math.min(300, img.width || 300);
        g.save();
        g.beginPath(); g.roundRect ? g.roundRect(30, 40, 280, 320, 18) : g.rect(30, 40, 280, 320);
        g.clip(); g.drawImage(img, 30, 40, 280, 320); g.restore();
      }
    } catch (e) {}
    g.fillStyle = '#fff';
    g.font = '800 34px -apple-system, sans-serif'; g.textAlign = 'left';
    g.fillText(r.levelName || 'Puzzle', 340, 90);
    g.font = '700 20px -apple-system, sans-serif'; g.fillStyle = '#ffd97a';
    if (r.newBest) g.fillText('🏆 New personal best!', 340, 130);
    else if (r.bestMoves) g.fillText(`Best: ${r.bestMoves} moves`, 340, 130);
    g.fillStyle = '#cdd6ff'; g.font = '500 19px -apple-system, sans-serif';
    const mins = Math.floor((r.time || 0) / 60), secs = Math.floor((r.time || 0) % 60);
    g.fillText(`${r.moves} moves · ${mins}:${String(secs).padStart(2, '0')}`, 340, 168);
    if (r.points) { g.fillStyle = '#9dffb0'; g.fillText(`+${r.points} pts`, 340, 200); }
    if (r.sprintSolved != null) g.fillText(`${r.sprintSolved} puzzles solved`, 340, 200);
    g.fillStyle = 'rgba(255,255,255,.55)'; g.font = '600 16px -apple-system, sans-serif';
    g.fillText('Art Block Puzzle', 340, 346);
    g.fillStyle = 'rgba(255,255,255,.4)'; g.font = '500 13px -apple-system, sans-serif';
    g.fillText('Can you beat it? Play link in the message', 340, 370);
    const blob = await new Promise(res => c.toBlob(res, 'image/png'));
    const file = new File([blob], 'art-block-puzzle.png', { type: 'image/png' });
    const link = buildPlayLink(r);
    const text = `I solved "${r.levelName || 'a puzzle'}" in ${r.moves} moves on Art Block Puzzle! Can you beat me? ${link}`;
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], text });
      } else if (navigator.share) {
        await navigator.share({ text });
      } else {
        // fallback: download
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = 'art-block-puzzle.png'; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      }
      save.totals.shares++;
      const rewarded = grantShareReward();
      persist();
      check('share');
      floaterMsg(rewarded ? `Shared! +${CONFIG.points.shareBonus} coins` : 'Shared!');
      return true;
    } catch (e) {
      if (e && e.name === 'AbortError') return false;   // user cancelled — no bonus
      // share API missing/failed -> still give the card
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'art-block-puzzle.png'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      const rewarded = grantShareReward();
      check('share');
      floaterMsg(rewarded ? `Card saved! +${CONFIG.points.shareBonus} coins` : 'Card saved!');
      return true;
    }
  }
  function loadImgAny(src) {
    return new Promise((res, rej) => {
      if (!src) return rej();
      if (src.startsWith('data:') || src.startsWith('blob:')) {
        const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src;
      } else {
        const i = new Image(); i.crossOrigin = 'anonymous';
        i.onload = () => res(i); i.onerror = () => { const j = new Image(); j.onload = () => res(j); j.onerror = rej; j.src = src; };
        i.src = src;
      }
    });
  }

  /* ================= challenge codes ================= */
  function b64url(obj) {
    return btoa(unescape(encodeURIComponent(JSON.stringify(obj))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64url(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    return JSON.parse(decodeURIComponent(escape(atob(s))));
  }
  function encodeChallenge(r) {
    // r = lastResult; produce a short shareable code
    const g = Game.state.level;
    const seed = (g && g.meta && g.meta.seed) || ('lv:' + (g ? g.id : 'x'));
    const grid = g ? g.gridWidth : 4;
    const theme = (g && g.meta && g.meta.theme) || '';
    const obj = { v: 1, s: seed, g: grid, t: theme, mv: r.moves, p: Math.min(200, r.points || 50), l: r.levelName || 'Challenge' };
    return 'ABP1-' + b64url(obj);
  }
  /* a tappable deep link that opens this exact puzzle for a friend */
  function buildPlayLink(r) {
    try {
      const code = encodeChallenge(r);
      const base = location.origin + location.pathname.replace(/[^/]*$/, '');
      return `${base}?c=${code}`;
    } catch (e) { return location.origin + location.pathname; }
  }
  function decodeChallenge(code) {
    try {
      code = String(code).trim();
      const m = code.match(/ABP1-([A-Za-z0-9_-]+)/);
      if (!m) return null;
      const o = unb64url(m[1]);
      if (o.v !== 1 || !o.s || !o.g) return null;
      return { seed: o.s, grid: Math.min(7, Math.max(3, o.g)), theme: o.t || '', targetMoves: o.mv || 0, points: o.p || 0, label: o.l || 'Friend Challenge' };
    } catch (e) { return null; }
  }

  /* read a ?c=ABP1-... deep link, decode the puzzle, and clear the param so a
     reload doesn't re-trigger it. Returns a challenge object or null. */
  function consumeDeepLink() {
    try {
      const params = new URLSearchParams(location.search);
      const code = params.get('c');
      if (!code) return null;
      const ch = decodeChallenge(code);
      // strip the param from the address bar without reloading
      params.delete('c');
      const qs = params.toString();
      history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
      return ch;
    } catch (e) { return null; }
  }

  /* ================= level editor ================= */
  function randomSeed() { return Math.random().toString(36).slice(2, 8); }
  function createCustom(seed, theme, grid, name) {
    const c = { seed: String(seed), theme, grid, name: name || `Custom ${seed}` };
    save.customs.unshift(c);
    if (save.customs.length > 30) save.customs.pop();
    persist();
    check('editor');
    const desc = generatedDescPublic({ seed: 'ed:' + c.seed, grid, theme, mode: 'editor', name: c.name, meta: { customDesc: true } });
    return desc;
  }
  function encodeCustom(c) {
    return 'ABPM-' + b64url({ v: 1, s: c.seed, g: c.grid, t: c.theme, n: c.name });
  }
  function decodeCustom(code) {
    try {
      const m = String(code).trim().match(/ABPM-([A-Za-z0-9_-]+)/);
      if (!m) return null;
      const o = unb64url(m[1]);
      if (o.v !== 1 || !o.s) return null;
      return { seed: String(o.s), grid: Math.min(7, Math.max(3, o.g || 4)), theme: o.t || '', name: o.n || 'Shared Level' };
    } catch (e) { return null; }
  }
  function addCustomFromCode(code) {
    const c = decodeCustom(code);
    if (!c) return null;
    if (!save.customs.some(x => x.seed === c.seed && x.grid === c.grid)) {
      save.customs.unshift(c);
      if (save.customs.length > 30) save.customs.pop();
      persist();
    }
    return c;
  }
  /* photo levels — stored as downscaled dataURLs, capped */
  async function addPhotoLevel(file, grid) {
    const bmp = await createImageBitmap(file).catch(() => null);
    const img = bmp || await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
    // downscale to <=1280
    const max = 1280;
    const sc = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', .82);
    if (url.length > 480000) { floaterMsg('Photo too large — try a smaller image'); return null; }
    const p = { id: 'photo:' + Date.now(), name: file.name ? file.name.replace(/\.[^.]+$/, '') : 'My Photo', grid, img: url };
    save.photos.unshift(p);
    if (save.photos.length > 8) save.photos.pop();
    persist();
    const desc = await photoDesc(p);
    return desc;
  }
  async function photoDesc(p) {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = p.img; });
    return descFromImagePublic(img, p.grid, { id: p.id, name: p.name, mode: 'editor', seed: p.id, meta: { photoId: p.id } });
  }

  /* helpers that call into game.js public surface */
  function generatedDescPublic(opts) { return Game.generatedDesc(opts); }
  function descFromImagePublic(img, grid, opts) { return Game.descFromImage(img, grid, opts); }

  /* ================= remote levels hook ================= */
  let remoteLevels = [];
  async function fetchRemoteLevels() {
    if (!CONFIG.remoteLevelsUrl) { remoteLevels = []; return; }
    try {
      const res = await fetch(CONFIG.remoteLevelsUrl, { cache: 'no-cache' });
      const list = await res.json();
      remoteLevels = Array.isArray(list) ? list.slice(0, 24) : [];
      renderRemoteSection();
    } catch (e) { remoteLevels = []; }
  }
  async function playRemoteLevel(entry) {
    try {
      const [jl, img] = await Promise.all([
        fetch(entry.jsonUrl).then(r => r.json()),
        loadImgAny(entry.imgUrl),
      ]);
      const desc = {
        id: 'remote:' + entry.id, name: entry.name || 'Remote', mode: 'campaign',
        gridWidth: jl.gridWidth || entry.grid[0], gridHeight: jl.gridHeight || entry.grid[1],
        pieces: jl.pieces.map(p => ({ ox: p.originGrid.x, oy: p.originGrid.y, sx: p.startGrid.x, sy: p.startGrid.y, pinned: false })),
        img, thumb: entry.imgUrl, par: 0, meta: { remote: true },
      };
      desc.par = desc.pieces.length + Math.floor(Math.sqrt(desc.pieces.length));
      Game.startDescriptor(desc);
    } catch (e) { floaterMsg('Could not load remote level'); }
  }

  /* ================= telemetry-lite ================= */
  const Telemetry = {
    log(msg) {
      try {
        save.diag.push({ t: Date.now(), m: String(msg).slice(0, 300) });
        if (save.diag.length > 50) save.diag = save.diag.slice(-50);
      } catch (e) {}
      if (CONFIG.telemetryUrl) {
        try { navigator.sendBeacon && navigator.sendBeacon(CONFIG.telemetryUrl, JSON.stringify({ m: msg })); } catch (e) {}
      }
    },
    install() {
      window.addEventListener('error', e => Telemetry.log('err: ' + (e.message || e.error)));
      window.addEventListener('unhandledrejection', e => Telemetry.log('rej: ' + (e.reason && e.reason.message || e.reason)));
    },
  };

  /* ================= floater messages (DOM) ================= */
  function floaterMsg(text) {
    let el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 2400);
  }

  /* ================= first-run interactive tutorial ================= */
  const Tutorial = {
    active: false, step: 0,
    steps: [
      { text: 'Welcome! 🎨 Drag a tile onto another to swap them — or tap one tile, then another. Try a move now.', wait: 'move' },
      { text: 'Nice! Rebuild the hidden picture by getting every piece into its right spot.' },
      { text: 'Stuck? Tap 👁 Peek for a timed look at the finished art, or 💡 Hint to light up a correct move.' },
      { text: 'Matching pieces lock together and move as one block. Complete the picture to win. Have fun! 🎉' },
    ],
    start() {
      if (this.active || save.tutorialDone) return;
      this.active = true; this.step = 0; this.render();
    },
    render() {
      const coach = document.getElementById('coach');
      if (!coach) return;
      const s = this.steps[this.step];
      document.getElementById('coach-text').textContent = s.text;
      const dots = document.getElementById('coach-dots');
      dots.innerHTML = this.steps.map((_, i) => `<i class="${i === this.step ? 'on' : ''}"></i>`).join('');
      const next = document.getElementById('coach-next');
      // a step that waits for a real move hides Next until the move happens
      next.style.display = s.wait === 'move' ? 'none' : '';
      next.textContent = this.step === this.steps.length - 1 ? 'Got it' : 'Next';
      coach.classList.remove('hidden');
    },
    advance() {
      if (!this.active) return;
      if (this.step >= this.steps.length - 1) return this.finish();
      this.step++; this.render();
    },
    onMove() {
      if (this.active && this.steps[this.step].wait === 'move') this.advance();
    },
    finish() {
      this.active = false;
      const coach = document.getElementById('coach');
      if (coach) coach.classList.add('hidden');
      save.tutorialDone = true; persist();
    },
  };
  function wireCoach() {
    const next = document.getElementById('coach-next');
    const skip = document.getElementById('coach-skip');
    if (next) next.onclick = () => Tutorial.advance();
    if (skip) skip.onclick = () => Tutorial.finish();
  }

  /* ================= review/share nudge ================= */
  function checkReview() {
    if (save.reviewAsked) return;
    if (save.totals.wins < 3) return;
    save.reviewAsked = true; persist();
    setTimeout(() => showModal('Enjoying the game?',
      `<p style="color:#aab;font-size:14px;line-height:1.5">If you're having fun, share Art Block Puzzle with a friend — it helps a lot!</p>`,
      [
        { label: 'Share', cls: 'primary', fn: () => { const r = Game.state.lastResult; if (r) shareResult(r); } },
        { label: 'Maybe later', fn: closeModal },
      ]), 1200);
  }

  /* ================= modal helper ================= */
  function showModal(title, bodyHtml, buttons) {
    let ov = document.getElementById('modal-overlay');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'modal-overlay';
      ov.className = 'overlay hidden';
      ov.innerHTML = `<div class="card" id="modal-card" style="max-width:420px"></div>`;
      document.body.appendChild(ov);
    }
    const card = document.getElementById('modal-card');
    card.innerHTML = `<h2 style="font-size:22px;margin-bottom:12px">${title}</h2><div class="modal-body">${bodyHtml}</div><div class="card-btns" style="flex-wrap:wrap"></div>`;
    const btns = card.querySelector('.card-btns');
    buttons.forEach(b => {
      const btn = document.createElement('button');
      btn.className = 'big-btn' + (b.cls ? ' ' + b.cls : '');
      btn.textContent = b.label;
      btn.onclick = () => { if (b.fn) b.fn(); };
      btns.appendChild(btn);
    });
    ov.classList.remove('hidden');
  }
  function closeModal() { document.getElementById('modal-overlay').classList.add('hidden'); }

  /* ================= hub UI ================= */
  function el(id) { return document.getElementById(id); }

  function refreshHub(tab) {
    updatePointsChip();
    el('hub-streak').textContent = save.streak.count ? `🔥 ${save.streak.count}` : '';
    buildCampaignGrid(el('campaign-grid'));
    buildDailyCard();
    buildSprintCard();
    buildEditorPanel();
    buildMorePanel();
    renderRemoteSection();
    fetchRemoteLevels();
    switchTab(tab || 'play');
  }

  function switchTab(name) {
    document.querySelectorAll('#hub .tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('#hub .tabpane').forEach(p => p.classList.toggle('active', p.id === 'tab-' + name));
  }

  function buildDailyCard() {
    const slot = el('daily-slot');
    if (!slot) return;
    const key = Seed.dailyKey();
    const played = save.dailyDays.includes(key);
    const dow = new Date().getDay();
    const grid = CONFIG.dailyGridByWeekday[dow];
    const limit = dow === 3 ? 'Move limit!' : `${grid}×${grid}`;
    slot.innerHTML = `
      <div class="mode-card">
        <div class="mode-icon">📅</div>
        <div class="mode-info">
          <b>Daily Puzzle</b>
          <span>${key} · ${limit}${played ? ' · done today' : ''}</span>
        </div>
        <button class="play-btn" id="btn-play-daily">${played ? 'Replay' : 'Play'}</button>
      </div>
      <div class="mode-sub">Streak: ${save.streak.count} day${save.streak.count === 1 ? '' : 's'} · +${CONFIG.points.dailyBonus} pts · freeze ×${save.streak.freezesLeft}</div>`;
    el('btn-play-daily').onclick = () => Game.startDaily();
  }

  function buildSprintCard() {
    const slot = el('sprint-slot');
    if (!slot) return;
    const best = save.sprintBest;
    slot.innerHTML = `
      <div class="mode-card">
        <div class="mode-icon">⏱️</div>
        <div class="mode-info">
          <b>Sprint</b>
          <span>${CONFIG.sprintSeconds}s · best ${best.solved} solved</span>
        </div>
        <button class="play-btn" id="btn-play-sprint">Play</button>
      </div>
      <div class="mode-sub">Solve as many small puzzles as you can before time runs out</div>`;
    el('btn-play-sprint').onclick = () => Game.startSprint();
  }

  let editorSeed = randomSeed();
  function buildEditorPanel() {
    const c = el('editor-panel');
    if (!c) return;
    c.innerHTML = `
      <div class="editor-grid">
        <label>Theme
          <select id="ed-theme"><option value="random">Random</option>${Art.THEMES.map(t => `<option value="${t}">${pretty(t)}</option>`).join('')}</select>
        </label>
        <label>Grid
          <div class="seg" id="ed-grid">${[3,4,5,6,7].map(g => `<button data-g="${g}">${g}×${g}</button>`).join('')}</div>
        </label>
        <label>Seed <code id="ed-seed">${editorSeed}</code>
          <button class="mini-btn" id="ed-reroll">↻</button>
        </label>
        <label>Name <input id="ed-name" placeholder="My level" maxlength="24"></label>
      </div>
      <div class="editor-actions">
        <button class="big-btn primary" id="ed-create">Create & Play</button>
        <button class="big-btn" id="ed-photo">📷 Photo</button>
        <input type="file" id="ed-photo-input" accept="image/*" hidden>
      </div>
      <div id="ed-mylevels"></div>
      <div class="import-row">
        <input id="ed-import" placeholder="Paste level code (ABPM-…)" />
        <button class="mini-btn" id="ed-import-btn">Add</button>
      </div>`;
    let grid = 4;
    c.querySelectorAll('#ed-grid button').forEach(b => {
      b.classList.toggle('on', +b.dataset.g === grid);
      b.onclick = () => { grid = +b.dataset.g; c.querySelectorAll('#ed-grid button').forEach(x => x.classList.toggle('on', x === b)); };
    });
    el('ed-reroll').onclick = () => { editorSeed = randomSeed(); el('ed-seed').textContent = editorSeed; };
    el('ed-create').onclick = () => {
      const theme = el('ed-theme').value === 'random' ? '' : el('ed-theme').value;
      const name = el('ed-name').value.trim() || undefined;
      const desc = createCustom(editorSeed, theme, grid, name);
      editorSeed = randomSeed(); el('ed-seed').textContent = editorSeed;
      Game.startDescriptor(desc);
    };
    el('ed-photo').onclick = () => el('ed-photo-input').click();
    el('ed-photo-input').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      const desc = await addPhotoLevel(f, grid);
      if (desc) Game.startDescriptor(desc);
      e.target.value = '';
    };
    el('ed-import-btn').onclick = () => {
      const code = el('ed-import').value.trim();
      const c2 = addCustomFromCode(code);
      if (c2) { floaterMsg('Level added!'); buildEditorPanel(); el('ed-import').value = ''; }
      else floaterMsg('Invalid code');
    };
    renderMyLevels();
  }
  function renderMyLevels() {
    const c = el('ed-mylevels');
    if (!c) return;
    const items = [...save.customs.map(x => ({ ...x, kind: 'custom' })), ...save.photos.map(p => ({ kind: 'photo', id: p.id, name: p.name, grid: p.grid }))];
    c.innerHTML = items.length ? '<div class="mylevels-title">My levels</div>' : '';
    items.slice(0, 12).forEach(it => {
      const row = document.createElement('div');
      row.className = 'mylevel-row';
      row.innerHTML = `<span>🎨 ${escapeHtml(it.name)} <em>${it.grid}×${it.grid}</em></span>`;
      const play = document.createElement('button');
      play.className = 'mini-btn'; play.textContent = 'Play';
      play.onclick = async () => {
        if (it.kind === 'photo') {
          const p = save.photos.find(x => x.id === it.id);
          if (p) { const d = await photoDesc(p); Game.startDescriptor(d); }
        } else {
          const desc = generatedDescPublic({ seed: 'ed:' + it.seed, grid: it.grid, theme: it.theme || '', mode: 'editor', name: it.name, meta: { customDesc: true, editorSeed: it.seed, editorTheme: it.theme, editorGrid: it.grid } });
          Game.startDescriptor(desc);
        }
      };
      const share = document.createElement('button');
      share.className = 'mini-btn'; share.textContent = 'Code';
      share.onclick = async () => {
        const code = it.kind === 'custom' ? encodeCustom(it) : '';
        if (!code) { floaterMsg('Photo levels can\'t be shared as codes'); return; }
        try { await navigator.clipboard.writeText(code); floaterMsg('Code copied!'); }
        catch (e) { floaterMsg(code); }
      };
      row.appendChild(play); row.appendChild(share);
      c.appendChild(row);
    });
  }
  function pretty(t) { return t ? t[0].toUpperCase() + t.slice(1) : t; }
  function escapeHtml(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  function buildMorePanel() {
    const c = el('more-panel');
    if (!c) return;
    c.innerHTML = `
      <button class="mode-card wide" id="m-stats"><div class="mode-icon">📊</div><div class="mode-info"><b>Stats</b><span>Wins, points, weekly progress</span></div></button>
      <button class="mode-card wide" id="m-ach"><div class="mode-icon">🏆</div><div class="mode-info"><b>Achievements</b><span>${Object.keys(save.achievements).length}/${Object.keys(ACH).length} unlocked</span></div></button>
      <button class="mode-card wide" id="m-challenge"><div class="mode-icon">⚔️</div><div class="mode-info"><b>Challenges</b><span>Enter a friend's code</span></div></button>
      <button class="mode-card wide" id="m-settings"><div class="mode-icon">⚙️</div><div class="mode-info"><b>Settings</b><span>Haptics, motion, display</span></div></button>`;
    el('m-stats').onclick = showStats;
    el('m-ach').onclick = showAchievements;
    el('m-challenge').onclick = showChallengeModal;
    el('m-settings').onclick = showSettings;
  }

  function renderRemoteSection() {
    const c = el('remote-section');
    if (!c) return;
    if (!remoteLevels.length) { c.innerHTML = ''; c.style.display = 'none'; return; }
    c.style.display = '';
    c.innerHTML = '<div class="mylevels-title">Remote levels</div>';
    remoteLevels.forEach((r, i) => {
      const row = document.createElement('div');
      row.className = 'mylevel-row';
      row.innerHTML = `<span>🌐 ${escapeHtml(r.name || r.id)}</span>`;
      const b = document.createElement('button');
      b.className = 'mini-btn'; b.textContent = 'Play';
      b.onclick = () => playRemoteLevel(r);
      row.appendChild(b); c.appendChild(row);
    });
  }

  /* ================= screens ================= */
  function showStats() {
    const t = save.totals, wk = Seed.weekKey();
    const w = save.weekly[wk] || { wins: 0, points: 0 };
    const rows = [
      ['Total points', save.points],
      ['Puzzles solved', t.wins],
      ['Merges landed', t.merges],
      ['Hints used', t.hintsUsed],
      ['Shares', t.shares],
      ['This week', `${w.wins} wins · ${w.points} pts`],
      ['Daily streak', `${save.streak.count} day${save.streak.count === 1 ? '' : 's'}`],
      ['Login streak', `${save.login.streak} day${save.login.streak === 1 ? '' : 's'}`],
      ['Sprint best', `${save.sprintBest.solved} solved`],
      ['Play time', fmtPlay(save.playSeconds || 0)],
    ];
    showModal('Stats', rows.map(([k, v]) => `<div class="stat-row"><span>${k}</span><b>${v}</b></div>`).join(''),
      [{ label: 'Close', fn: closeModal }]);
  }
  function fmtPlay(s) {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return h ? `${h}h ${m}m` : `${m}m`;
  }

  function showAchievements() {
    const html = Object.entries(ACH).map(([id, a]) => {
      const got = save.achievements[id];
      return `<div class="ach-row ${got ? '' : 'locked'}">
        <span class="ach-icon">${got ? a.icon : '🔒'}</span>
        <div><b>${a.name}</b><span>${a.desc}</span></div>
        ${got ? '<em>✓</em>' : ''}</div>`;
    }).join('');
    showModal('Achievements', `<div class="ach-list">${html}</div>`, [{ label: 'Close', fn: closeModal }]);
  }

  function showChallengeModal() {
    showModal('Enter challenge code',
      `<input id="ch-input" placeholder="ABP1-…" style="width:100%;padding:12px;border-radius:12px;border:1px solid #3a4060;background:#1a1e30;color:#fff;font-size:15px" />
       <p style="color:#889;font-size:12px;margin-top:8px">Or create one from the win screen's Challenge button.</p>`,
      [
        { label: 'Play', cls: 'primary', fn: () => {
          const ch = decodeChallenge(el('ch-input').value);
          if (!ch) { floaterMsg('Invalid challenge code'); return; }
          closeModal();
          Game.startChallenge(ch);
        } },
        { label: 'Cancel', fn: closeModal },
      ]);
  }

  function showSettings() {
    const s = save.settings;
    const row = (key, label, val) => `
      <label class="set-row"><span>${label}</span>
        <input type="checkbox" data-set="${key}" ${val ? 'checked' : ''} /></label>`;
    showModal('Settings', `
      ${row('haptics', 'Haptic feedback', s.haptics)}
      ${row('sfx', 'Sound effects', s.sfx)}
      ${row('reducedMotion', 'Reduced motion', s.reducedMotion)}
      ${row('colorBlind', 'High-contrast seams', s.colorBlind)}
      <label class="set-row"><span>Quality</span>
        <select data-set="quality">
          <option value="auto" ${s.quality === 'auto' ? 'selected' : ''}>Auto</option>
          <option value="high" ${s.quality === 'high' ? 'selected' : ''}>High</option>
          <option value="low" ${s.quality === 'low' ? 'selected' : ''}>Low (battery saver)</option>
        </select></label>
      <div class="set-row"><span>Points</span><b>${save.points}</b></div>
      <div class="set-row"><span>Storage</span><b>${(JSON.stringify(save).length / 1024).toFixed(0)} KB</b></div>
      <button class="big-btn" id="set-diag" style="margin-top:8px">Copy diagnostics</button>
      <button class="big-btn" id="set-erase" style="margin-top:8px;color:#ff8f8f">Erase all progress</button>`,
      [{ label: 'Close', fn: closeModal }]);
    document.querySelectorAll('#modal-card [data-set]').forEach(inp => {
      inp.onchange = () => {
        const k = inp.dataset.set;
        setSetting(k, inp.type === 'checkbox' ? inp.checked : inp.value);
      };
    });
    el('set-diag').onclick = () => {
      const txt = JSON.stringify(save.diag.slice(-30), null, 1);
      (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject())
        .then(() => floaterMsg('Diagnostics copied'))
        .catch(() => floaterMsg('Diag: ' + txt.slice(0, 200)));
    };
    el('set-erase').onclick = () => {
      if (confirm('Erase ALL progress? This cannot be undone.')) {
        localStorage.removeItem(CONFIG.saveKey);
        localStorage.removeItem(CONFIG.legacySaveKey);
        location.reload();
      }
    };
  }

  /* ================= game-event hooks ================= */
  function onBoot() {
    wireUI();
    wireCoach();
    Telemetry.install();
    checkLoginCalendar();
    checkComeback();
    persist();
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').then(reg => {
        // if an update is already waiting from a prior visit, offer it now
        if (reg.waiting && navigator.serviceWorker.controller) showUpdateToast(reg);
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) showUpdateToast(reg);
          });
        });
      }).catch(() => {});
      // Only reload when the user accepted an update — NOT on the first SW's
      // initial clients.claim(), which also fires controllerchange.
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (_swUpdating) location.reload();
      });
    }
  }
  let _swUpdating = false;

  /* "update ready" toast — a fresh version is cached and waiting; tapping it
     activates the new service worker and reloads once it takes control. */
  let _updateShown = false;
  function showUpdateToast(reg) {
    if (_updateShown) return; _updateShown = true;
    let t = document.getElementById('update-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'update-toast';
      t.innerHTML = `<span>New version ready</span><button id="update-refresh">Refresh</button>`;
      document.body.appendChild(t);
    }
    t.classList.add('show');
    document.getElementById('update-refresh').onclick = () => {
      _swUpdating = true;
      const w = reg.waiting || reg.installing;
      if (w) w.postMessage('skipWaiting'); else location.reload();
    };
  }

  function onLevelStart(desc) {
    save.totals.plays++;
    persist();
    if (desc.mode === 'daily') dailyPlayed();
    // first-run coach — only on a fresh player's first campaign puzzle
    if (!save.tutorialDone && desc.mode === 'campaign' && !Tutorial.active) {
      setTimeout(() => { const g = Game.state; if (g && g.level && !g.won) Tutorial.start(); }, 1500);
    }
  }

  function onMove() {
    save.playSeconds = (save.playSeconds || 0);
    Tutorial.onMove();
  }

  function onMerge(tier, pts, combo) {
    check('merge', { tier, count: 1 });
  }

  function onWin(r) {
    const g = Game.state;
    // stars + best for persistent levels
    const id = r.levelId;
    if (id && (r.mode === 'campaign' || r.mode === 'daily' || r.mode === 'editor' || r.mode === 'challenge')) {
      save.stars[id] = Math.max(save.stars[id] || 0, r.stars);
      const b = save.best[id];
      if (!b || r.moves < b.moves) { r.newBest = !!b; save.best[id] = { moves: r.moves, time: r.time, stars: r.stars }; }
      r.bestMoves = save.best[id].moves;
      if (r.mode === 'campaign' && r.levelId && Game.state.level && Game.state.level.meta) {
        const idx = Game.state.level.meta.index;
        if (idx !== undefined && idx + 1 >= save.unlocked && idx + 1 < (Game.state.levelList || []).length) {
          save.unlocked = idx + 2;
        }
      }
    }
    const wk = Seed.weekKey();
    save.weekly[wk] = save.weekly[wk] || { wins: 0, points: 0 };
    save.weekly[wk].wins++;
    // challenge resolution
    let challengeWon = false;
    if (r.mode === 'challenge' && r.challengeTarget) {
      challengeWon = r.moves <= r.challengeTarget;
      if (challengeWon) addPoints(r.challengeOffer || CONFIG.points.challengeBonus);
    }
    if (r.mode === 'daily') {
      // daily bonus is granted once per calendar day; replays don't re-pay
      const dkey = Seed.dailyKey();
      if (save.lastDailyReward !== dkey) { save.lastDailyReward = dkey; addPoints(CONFIG.points.dailyBonus); }
    }
    save.playSeconds = (save.playSeconds || 0) + (r.time || 0);
    const hintsUsed = Math.max(0, (g.hintsMax || 0) - (g.hints || 0));
    save.totals.hintsUsed = (save.totals.hintsUsed || 0) + hintsUsed;
    check('win', {
      mode: r.mode, moves: r.moves, par: r.par, hintsUsed,
      challengeWon,
    });
    if (r.mode === 'quad') check('win', { mode: 'quad' });
    persist();
    updatePointsChip();
    // ghost save for campaign/daily best
    if (r.ghost && r.ghost.length && (r.mode === 'campaign' || r.mode === 'daily')) {
      save['ghost:' + id] = r.ghost.slice(0, 400);
      persist();
    }
  }

  function onFail(mode) { persist(); }

  function onSprintEnd(s) {
    if (s.solved > (save.sprintBest.solved || 0) || (s.solved === save.sprintBest.solved && s.earned > (save.sprintBest.earned || 0))) {
      save.sprintBest = { solved: s.solved, earned: s.earned };
    }
    addPoints(s.earned);
    check('sprint', { solved: s.solved });
    check('win', { mode: 'sprint' });
    persist();
    floaterMsg(`Sprint over — ${s.solved} solved, +${s.earned} pts`);
  }

  function onShuffle() { save.totals.shuffles++; persist(); }

  function bumpArcade() {
    save.arcadeSeed = (save.arcadeSeed || 1) + 1;
    persist();
    return 'arcade:' + save.arcadeSeed;
  }

  /* wire static UI once DOM is ready */
  function wireUI() {
    // home button -> hub
    const home = document.getElementById('btn-home');
    if (home) home.onclick = () => {
      const g = Game.state;
      const midLevel = g && g.level && !g.won && !g.failed && g.moves > 0 &&
        g.mode !== 'zen' && g.mode !== 'sprint';
      if (midLevel && !confirm('Leave this puzzle? Your progress on it will be lost.')) return;
      Game.showHub('play');
    };
    // bottombar extras
    const peek = document.getElementById('btn-peek');
    if (peek) {
      // tap to toggle a clear, timed look at the finished picture
      peek.onclick = () => { if (window.togglePeek) togglePeek(); };
    }
    const shuffle = document.getElementById('btn-shuffle');
    if (shuffle) shuffle.onclick = () => { Game.state && shuffleBoardPublic(); };
    const undo = document.getElementById('btn-undo');
    if (undo) undo.onclick = () => { Game.state && undoPublic(); };
    const hint = document.getElementById('btn-hint');
    if (hint) hint.onclick = () => { Game.state && hintPublic(); };
    const reset = document.getElementById('btn-reset');
    if (reset) reset.onclick = () => { if (window.resetLevel) resetLevel(); };
    // win buttons
    const share = document.getElementById('btn-share');
    if (share) share.onclick = () => { const r = Game.state.lastResult; if (r) shareResult(r); };
    const challenge = document.getElementById('btn-challenge');
    if (challenge) challenge.onclick = () => {
      const r = Game.state.lastResult; if (!r) return;
      const link = buildPlayLink(r);
      const text = `Beat my score in "${r.levelName || 'Art Block Puzzle'}" — ${r.moves} moves! Play it: ${link}`;
      (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject())
        .then(() => floaterMsg('Challenge link copied!'))
        .catch(() => floaterMsg('Link: ' + link));
      if (navigator.share) navigator.share({ text }).catch(() => {});
    };
    const ghost = document.getElementById('btn-ghost');
    if (ghost) ghost.onclick = () => startGhostReplayPublic();
    const replay = document.getElementById('btn-replay');
    if (replay) replay.onclick = () => {
      const r = Game.state.lastResult;
      const g = Game.state;
      document.getElementById('win-overlay').classList.add('hidden');
      if (r && r.mode === 'sprint') { Game.startSprint(); return; }
      if (r && r.mode === 'quad') { Game.startQuad(); return; }
      if (g.level && g.level.mode === 'daily') { Game.startDaily(); return; }
      if (g.level && g.level.mode === 'arcade') { Game.startArcade(); return; }
      if (g.level && g.level.mode === 'zen') { Game.startZen(); return; }
      if (g.level && g.level.mode === 'challenge' && g.level.meta && g.level.meta.challengeRef) {
        Game.startChallenge(g.level.meta.challengeRef); return;
      }
      if (g.level && g.level.mode === 'editor' && g.level.meta && g.level.meta.editorSeed !== undefined) {
        // rebuild same editor level
        const m = g.level.meta;
        const desc = generatedDescPublic({ seed: m.seed, grid: g.level.gridWidth, theme: m.theme || '', mode: 'editor', name: g.level.name, meta: { customDesc: true } });
        Game.startDescriptor(desc); return;
      }
      if (g.level && g.level.mode === 'campaign' && g.level.meta) { Game.startCampaignLevel(g.level.meta.index); return; }
      if (g.level) Game.startDescriptor(g.level);
    };
    const next = document.getElementById('btn-next');
    if (next) next.onclick = () => {
      const g = Game.state;
      if (g.mode === 'arcade') {
        const seed = 'arcade:' + (save.arcadeSeed = (save.arcadeSeed || 1) + 1);
        persist();
        const grid = 3 + ((hashSeed(seed) >> 3) % 5);
        Game.startDescriptor(generatedDescPublic({ seed, grid, mode: 'arcade', meta: { id: 'arcade', name: 'Arcade' } }));
        return;
      }
      if (g.level && g.level.mode === 'campaign' && g.level.meta && g.level.meta.index !== undefined) {
        Game.startCampaignLevel(g.level.meta.index + 1);
      }
    };
    // fail overlay buttons
    const fm = document.getElementById('btn-fail-menu');
    if (fm) fm.onclick = () => { document.getElementById('fail-overlay').classList.add('hidden'); Game.showHub('play'); };
    const fr = document.getElementById('btn-fail-retry');
    if (fr) fr.onclick = () => { document.getElementById('fail-overlay').classList.add('hidden'); if (window.resetLevel) resetLevel(); };
    // hub tabs
    document.querySelectorAll('#hub .tab').forEach(b => {
      b.onclick = () => switchTab(b.dataset.tab);
    });
    // play-now buttons on hub cards
    const pa = document.getElementById('btn-play-arcade');
    if (pa) pa.onclick = () => Game.startArcade();
    const pq = document.getElementById('btn-play-quad');
    if (pq) pq.onclick = () => Game.startQuad();
    const pz = document.getElementById('btn-play-zen');
    if (pz) pz.onclick = () => Game.startZen();
    const pch = document.getElementById('btn-play-challenge');
    if (pch) pch.onclick = showChallengeModal;
  }

  /* public wrappers into game.js functions */
  function shuffleBoardPublic() { if (window.shuffleBoard) shuffleBoard(); }
  function undoPublic() { if (window.undo) undo(); }
  function hintPublic() { if (window.useHint) useHint(); }
  function startGhostReplayPublic() { if (window.startGhostReplay) startGhostReplay(); }

  return {
    save, load, persist, applySettings, setSetting,
    addPoints, updatePointsChip,
    ACH, unlock, check,
    shareResult, encodeChallenge, decodeChallenge, buildPlayLink, consumeDeepLink,
    createCustom, encodeCustom, decodeCustom, addCustomFromCode, addPhotoLevel, photoDesc,
    fetchRemoteLevels, playRemoteLevel,
    floaterMsg, showModal, closeModal,
    refreshHub, switchTab, wireUI, onBoot, onLevelStart, onMove, onMerge, onWin, onFail, onSprintEnd, onShuffle,
    bumpArcade, migrateLegacy, checkReview, dailyPlayed,
    generatedDesc: generatedDescPublic, descFromImage: descFromImagePublic,
    Telemetry,
  };
})();

window.Meta = Meta;
Meta.load();   // self-load: game.js boot may run before this file executes
