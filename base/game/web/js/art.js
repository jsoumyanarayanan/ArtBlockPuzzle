/* =========================================================================
   Procedural artwork — generates puzzle images from a seed + theme.
   Powers infinite/arcade/daily/editor/challenge levels with zero assets.
   ========================================================================= */
'use strict';

const Art = (() => {

  const SIZE = 1024;

  /* ---------- helpers ---------- */
  function vgrad(ctx, x, y, w, h, stops) {
    const g = ctx.createLinearGradient(x, y, x + w * .3, y + h);
    stops.forEach(s => g.addColorStop(s[0], s[1]));
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
  }
  function rgrad(ctx, x, y, w, h, stops) {
    const g = ctx.createRadialGradient(x + w / 2, y + h / 2, 10, x + w / 2, y + h / 2, Math.max(w, h) * .75);
    stops.forEach(s => g.addColorStop(s[0], s[1]));
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
  }
  function blob(ctx, cx, cy, r, color, alpha = 1) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    const n = 9, pts = [];
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const rr = r * (.72 + .28 * Math.sin(a * 3 + cx));
      pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
    }
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      ctx.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
    }
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  function stars(ctx, rng, n, w, h, ymax = .6) {
    ctx.save();
    for (let i = 0; i < n; i++) {
      const x = rng() * w, y = rng() * h * ymax, r = .6 + rng() * 2.2;
      ctx.globalAlpha = .35 + rng() * .6;
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(x, y, r, 0, 6.29); ctx.fill();
    }
    ctx.restore();
  }
  function hills(ctx, rng, w, h, baseY, amp, color, alpha = 1) {
    ctx.save();
    ctx.globalAlpha = alpha; ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(0, h);
    const n = 6;
    for (let i = 0; i <= n; i++) {
      const x = (i / n) * w;
      const y = baseY - Math.abs(Math.sin(i * 1.7 + rng() * .5)) * amp - rng() * amp * .4;
      ctx.quadraticCurveTo(x - w / n / 2, y - amp * .3, x, y);
    }
    ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  /* ---------- themes ---------- */
  const THEMES = {
    /* warm sunset over hills */
    sunset(ctx, rng, w, h) {
      vgrad(ctx, 0, 0, w, h, [[0, '#2b1055'], [.35, '#7597de'], [.55, '#ff9a5a'], [.75, '#ffd97a'], [1, '#ff5e62']]);
      const sx = w * (.3 + rng() * .4), sy = h * (.42 + rng() * .1);
      rgrad(ctx, sx - w * .18, sy - w * .18, w * .36, w * .36, [[0, 'rgba(255,240,180,1)'], [.4, 'rgba(255,180,90,.85)'], [1, 'rgba(255,120,60,0)']]);
      hills(ctx, rng, w, h, h * .68, h * .1, '#3a1c5e', .8);
      hills(ctx, rng, w, h, h * .8, h * .08, '#241040', .9);
      stars(ctx, rng, 40, w, h * .4);
    },
    /* aurora bands */
    aurora(ctx, rng, w, h) {
      vgrad(ctx, 0, 0, w, h, [[0, '#020b1e'], [.6, '#071a33'], [1, '#0a2f2a']]);
      stars(ctx, rng, 160, w, h);
      const cols = ['#3dffb0', '#4ecdc4', '#8f7bff', '#57e6ff'];
      for (let b = 0; b < 4; b++) {
        ctx.save();
        ctx.globalAlpha = .16 + rng() * .12;
        ctx.fillStyle = cols[b % 4];
        ctx.filter = 'blur(28px)';
        const y0 = h * (.15 + b * .16) + rng() * 40;
        ctx.beginPath(); ctx.moveTo(0, y0);
        for (let x = 0; x <= w; x += 32) {
          ctx.lineTo(x, y0 + Math.sin(x * .008 + b * 2 + rng() * .4) * h * .07 + Math.sin(x * .02 + b) * 18);
        }
        ctx.lineTo(w, y0 + h * .22); ctx.lineTo(0, y0 + h * .22);
        ctx.closePath(); ctx.fill();
        ctx.restore();
      }
      // mountains
      ctx.fillStyle = '#04091a';
      ctx.beginPath(); ctx.moveTo(0, h);
      for (let x = 0; x <= w; x += 60) ctx.lineTo(x, h * .82 - Math.abs(Math.sin(x * .01 + 2)) * h * .18 - rng() * 30);
      ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
    },
    /* ocean waves */
    ocean(ctx, rng, w, h) {
      vgrad(ctx, 0, 0, w, h, [[0, '#0f4c81'], [.5, '#1b7fa8'], [.8, '#57c4ad'], [1, '#a8e6cf']]);
      const sunX = w * (.25 + rng() * .5), sunY = h * (.22 + rng() * .12);
      rgrad(ctx, sunX - 90, sunY - 90, 180, 180, [[0, 'rgba(255,255,220,.9)'], [1, 'rgba(255,255,220,0)']]);
      for (let i = 0; i < 7; i++) {
        const y = h * (.45 + i * .07), amp = 8 + i * 3;
        ctx.strokeStyle = `rgba(255,255,255,${.08 + i * .02})`;
        ctx.lineWidth = 3 + i;
        ctx.beginPath();
        for (let x = 0; x <= w; x += 8) {
          const yy = y + Math.sin(x * .02 + i * 1.4) * amp;
          x === 0 ? ctx.moveTo(x, yy) : ctx.lineTo(x, yy);
        }
        ctx.stroke();
      }
    },
    /* geometric bauhaus */
    bauhaus(ctx, rng, w, h) {
      const pal = ['#e63946', '#f1faee', '#457b9d', '#a8dadc', '#f4a261', '#2a9d8f'];
      ctx.fillStyle = pal[(rng() * pal.length) | 0]; ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 26; i++) {
        const c = pal[(rng() * pal.length) | 0];
        const x = rng() * w, y = rng() * h, s = 40 + rng() * 220;
        ctx.save(); ctx.globalAlpha = .75 + rng() * .25; ctx.fillStyle = c;
        const kind = (rng() * 4) | 0;
        if (kind === 0) { ctx.beginPath(); ctx.arc(x, y, s / 2, 0, 6.29); ctx.fill(); }
        else if (kind === 1) ctx.fillRect(x - s / 2, y - s / 2, s, s * (.4 + rng() * .8));
        else if (kind === 2) {
          ctx.beginPath(); ctx.moveTo(x, y - s / 2); ctx.lineTo(x + s / 2, y + s / 2); ctx.lineTo(x - s / 2, y + s / 2); ctx.closePath(); ctx.fill();
        } else {
          ctx.lineWidth = 8 + rng() * 14; ctx.strokeStyle = c;
          ctx.beginPath(); ctx.arc(x, y, s / 2, rng() * 6, rng() * 3 + 1); ctx.stroke();
        }
        ctx.restore();
      }
    },
    /* mandala / kaleidoscope */
    mandala(ctx, rng, w, h) {
      const cx = w / 2, cy = h / 2;
      const pal = ['#ffd166', '#ef476f', '#06d6a0', '#118ab2', '#f78c6b', '#c77dff'];
      vgrad(ctx, 0, 0, w, h, [[0, '#12082e'], [1, '#2d1b4e']]);
      const layers = 9;
      for (let L = 0; L < layers; L++) {
        const r = 60 + L * 55 + rng() * 20;
        const n = 6 + L * 2, col = pal[L % pal.length];
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + L * .3;
          ctx.save();
          ctx.translate(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
          ctx.rotate(a + Math.PI / 2);
          ctx.globalAlpha = .5 + rng() * .4;
          ctx.fillStyle = col;
          const s = 26 + rng() * 30;
          ctx.beginPath();
          ctx.ellipse(0, 0, s, s * .38, 0, 0, 6.29);
          ctx.fill();
          ctx.restore();
        }
      }
      rgrad(ctx, cx - 130, cy - 130, 260, 260, [[0, 'rgba(255,230,150,.95)'], [1, 'rgba(255,180,120,0)']]);
    },
    /* neon city night */
    city(ctx, rng, w, h) {
      vgrad(ctx, 0, 0, w, h, [[0, '#0b0b2a'], [.7, '#1d1140'], [1, '#3a1650']]);
      stars(ctx, rng, 60, w, h * .5);
      const moonX = w * (.7 + rng() * .2), moonY = h * .18;
      rgrad(ctx, moonX - 70, moonY - 70, 140, 140, [[0, 'rgba(240,240,255,.95)'], [1, 'rgba(240,240,255,0)']]);
      // skyline back
      ctx.fillStyle = '#140a2e';
      let x = 0;
      while (x < w) { const bw = 40 + rng() * 90, bh = h * (.2 + rng() * .3); ctx.fillRect(x, h - bh, bw, bh); x += bw + rng() * 14; }
      // lit windows front layer
      ctx.fillStyle = '#1f0f3d'; x = 0;
      const wins = [];
      while (x < w) { const bw = 55 + rng() * 110, bh = h * (.28 + rng() * .34); ctx.fillRect(x, h - bh, bw, bh); wins.push([x, h - bh, bw, bh]); x += bw + rng() * 10; }
      for (const [bx, by, bw, bh] of wins) {
        const cols = ['#ffd166', '#4ecdc4', '#ff8fab', '#8fd0ff'];
        for (let wy = by + 10; wy < by + bh - 10; wy += 18) {
          for (let wx = bx + 8; wx < bx + bw - 10; wx += 16) {
            if (rng() < .4) { ctx.fillStyle = cols[(rng() * cols.length) | 0]; ctx.globalAlpha = .5 + rng() * .5; ctx.fillRect(wx, wy, 7, 10); }
          }
        }
      }
      ctx.globalAlpha = 1;
    },
    /* candy mosaic */
    mosaic(ctx, rng, w, h) {
      const pal = ['#ff595e', '#ffca3a', '#8ac926', '#1982c4', '#6a4c93', '#ff924c'];
      ctx.fillStyle = '#1b1035'; ctx.fillRect(0, 0, w, h);
      const s = 64;
      for (let y = 0; y < h; y += s) for (let x = 0; x < w; x += s) {
        const c = pal[(rng() * pal.length) | 0];
        ctx.fillStyle = c; ctx.globalAlpha = .85;
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(x + 3, y + 3, s - 6, s - 6, 14) : ctx.rect(x + 3, y + 3, s - 6, s - 6);
        ctx.fill();
        // inner accent
        if (rng() < .3) { ctx.globalAlpha = .5; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x + s / 2, y + s / 2, s * .18, 0, 6.29); ctx.fill(); }
      }
      ctx.globalAlpha = 1;
    },
    /* forest fog */
    forest(ctx, rng, w, h) {
      vgrad(ctx, 0, 0, w, h, [[0, '#dff3ff'], [.6, '#b8e0c8'], [1, '#7fb98e']]);
      for (let L = 0; L < 4; L++) {
        const yBase = h * (.45 + L * .14), sz = 60 + L * 45;
        for (let x = -20; x < w + 40; x += 46 + rng() * 30) {
          ctx.fillStyle = `rgba(${30 + L * 12},${70 + L * 18},${50 + L * 10},${.5 + L * .12})`;
          // pine
          for (let t = 0; t < 3; t++) {
            const ty = yBase - t * sz * .32, tw = sz * (1 - t * .22);
            ctx.beginPath();
            ctx.moveTo(x, ty - sz * .5); ctx.lineTo(x - tw / 2, ty); ctx.lineTo(x + tw / 2, ty);
            ctx.closePath(); ctx.fill();
          }
          ctx.fillRect(x - 4, yBase, 8, sz * .4);
        }
        ctx.fillStyle = `rgba(220,240,235,${.25 - L * .04})`;
        ctx.fillRect(0, yBase + 10, w, 30);
      }
      blob(ctx, w * (.3 + rng() * .4), h * .2, 60 + rng() * 40, 'rgba(255,255,255,.5)');
    },
    /* abstract ribbons */
    ribbons(ctx, rng, w, h) {
      vgrad(ctx, 0, 0, w, h, [[0, '#0f2027'], [1, '#203a43']]);
      const pal = ['#f83600', '#f9d423', '#00c9ff', '#92fe9d', '#f5576c', '#4facfe'];
      for (let i = 0; i < 14; i++) {
        ctx.save();
        ctx.strokeStyle = pal[i % pal.length];
        ctx.globalAlpha = .5 + rng() * .4;
        ctx.lineWidth = 14 + rng() * 46;
        ctx.lineCap = 'round';
        ctx.shadowColor = pal[i % pal.length]; ctx.shadowBlur = 24;
        ctx.beginPath();
        let x = rng() * w * .3, y = rng() * h;
        ctx.moveTo(x, y);
        for (let s = 0; s < 5; s++) {
          x += w * (.12 + rng() * .2); y += (rng() - .5) * h * .5;
          ctx.quadraticCurveTo(x - w * .08, y + (rng() - .5) * 200, x, y);
        }
        ctx.stroke(); ctx.restore();
      }
    },
  };

  const THEME_NAMES = Object.keys(THEMES);

  /* ---------- public ---------- */
  /**
   * Generate a puzzle image.
   * @param {number|string} seed
   * @param {string} [theme] — theme name or '' for seeded pick
   * @param {number} [size=1024]
   * @returns {{canvas:HTMLCanvasElement, thumb:string, theme:string}}
   */
  /* distinguishability score: downscale to a 6x6 grid of average colors and
     return the mean color distance between orthogonally-adjacent cells. A low
     score means neighbouring tiles look nearly identical -> an unfair puzzle. */
  function boardContrast(canvas, n = 6) {
    const s = document.createElement('canvas'); s.width = s.height = n;
    const g = s.getContext('2d', { willReadFrequently: true });
    g.drawImage(canvas, 0, 0, n, n);
    const d = g.getImageData(0, 0, n, n).data;
    const at = (x, y) => { const i = (y * n + x) * 4; return [d[i], d[i + 1], d[i + 2]]; };
    let sum = 0, cnt = 0;
    const dist = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (x + 1 < n) { sum += dist(at(x, y), at(x + 1, y)); cnt++; }
      if (y + 1 < n) { sum += dist(at(x, y), at(x, y + 1)); cnt++; }
    }
    return cnt ? sum / cnt : 0;
  }

  function renderOnce(seed, theme, size) {
    const rng = mulberry32(hashSeed(String(seed)));
    const tname = theme && THEMES[theme] ? theme : THEME_NAMES[(rng() * THEME_NAMES.length) | 0];
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    THEMES[tname](g, rng, size, size);
    // subtle paper grain so tiles feel tactile
    g.save(); g.globalAlpha = .05;
    for (let i = 0; i < 900; i++) {
      g.fillStyle = rng() < .5 ? '#fff' : '#000';
      g.fillRect(rng() * size, rng() * size, 1.5, 1.5);
    }
    g.restore();
    return { canvas: c, theme: tname };
  }

  function generate(seed, theme, size = SIZE) {
    // reject low-contrast art: tiles must be tellable apart. Retries stay
    // deterministic (seed-derived) so the same seed always yields the same art.
    const MIN_CONTRAST = 28;   // mean adjacent-cell color delta (0..765)
    let best = null, bestScore = -1;
    for (let attempt = 0; attempt < 5; attempt++) {
      const r = renderOnce(attempt === 0 ? seed : `${seed}#${attempt}`, theme, size);
      const score = boardContrast(r.canvas);
      if (score > bestScore) { bestScore = score; best = r; }
      if (score >= MIN_CONTRAST) break;
    }
    const c = best.canvas;
    // thumb
    const th = document.createElement('canvas');
    th.width = th.height = 160;
    th.getContext('2d').drawImage(c, 0, 0, 160, 160);
    return { canvas: c, thumb: th.toDataURL('image/jpeg', .72), theme: best.theme };
  }

  /** sample average color of a grid cell region -> '#rrggbb' */
  function cellAvgColor(img, ox, oy, gw, gh) {
    const s = 24;
    const c = document.createElement('canvas');
    c.width = c.height = s;
    const g = c.getContext('2d', { willReadFrequently: true });
    const sw = img.width / gw, sh = img.height / gh;
    g.drawImage(img, ox * sw, oy * sh, sw, sh, 0, 0, s, s);
    const d = g.getImageData(0, 0, s, s).data;
    let r = 0, gg = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 16) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; n++; }
    const hx = v => Math.round(v / n).toString(16).padStart(2, '0');
    return `#${hx(r)}${hx(gg)}${hx(b)}`;
  }

  return { generate, cellAvgColor, THEMES: THEME_NAMES };
})();
