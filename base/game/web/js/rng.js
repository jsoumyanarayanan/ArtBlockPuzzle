/* =========================================================================
   Seeded RNG + hashing helpers — deterministic content generation
   ========================================================================= */
'use strict';

/* mulberry32 — small fast seeded PRNG */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* hash a string -> uint32 seed */
function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/* seed helpers */
const Seed = {
  fromString(s) { return hashSeed(String(s)); },
  daily(date = new Date()) {
    const y = date.getFullYear(), m = date.getMonth() + 1, d = date.getDate();
    return hashSeed(`daily-${y}-${m}-${d}`);
  },
  dailyKey(date = new Date()) {
    const y = date.getFullYear(), m = String(date.getMonth() + 1).padStart(2, '0'), d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  },
  weekKey(date = new Date()) {
    const onejan = new Date(date.getFullYear(), 0, 1);
    const week = Math.ceil((((date - onejan) / 86400000) + onejan.getDay() + 1) / 7);
    return `${date.getFullYear()}-W${String(week).padStart(2, '0')}`;
  },
};

/* Fisher-Yates shuffle using a seeded rng; returns new array */
function shuffled(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = (rng() * (i + 1)) | 0;
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* pick n distinct indices */
function pickN(n, count, rng) {
  const idx = [...Array(n).keys()];
  const out = [];
  for (let i = 0; i < count && idx.length; i++) out.push(idx.splice((rng() * idx.length) | 0, 1)[0]);
  return out;
}
