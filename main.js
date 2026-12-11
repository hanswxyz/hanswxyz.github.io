(() => {
  'use strict';

  /* ---------- email: assembled on click so it's never in the HTML ---------- */
  const btn = document.querySelector('[data-email]');
  if (btn) {
    btn.addEventListener('click', () => {
      const user = ['h', 'a', 'n', 's', 'w', 'a', 'n', 'g', '.', '0', '6'].join('');
      const host = ['gmail', 'com'].join('.');
      const a = document.createElement('a');
      a.href = 'mailto:' + user + '@' + host;
      a.textContent = user + '@' + host;
      btn.replaceWith(a);
      a.focus();
    });
  }

  const yr = document.querySelector('[data-year]');
  if (yr) yr.textContent = new Date().getFullYear();

  /* ---------- the chart ---------- */
  const canvas = document.querySelector('.chart__canvas');
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');
  const chart = canvas.parentElement;
  const titleEl = chart.querySelector('.chart__title');
  const navEl = chart.querySelector('.chart__nav');

  // seeded PRNG so the chart is the same on every visit
  const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  // 2D simplex noise (Gustavson)
  const perm = new Uint8Array(512);
  {
    const r = rng(20251014), p = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
    for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  }
  const GX = [1, -1, 1, -1, 1, -1, 0, 0], GY = [1, 1, -1, -1, 0, 0, 1, -1];
  const F2 = 0.5 * (Math.sqrt(3) - 1), G2 = (3 - Math.sqrt(3)) / 6;
  function noise(x, y) {
    const s = (x + y) * F2, i = Math.floor(x + s), j = Math.floor(y + s);
    const t = (i + j) * G2, x0 = x - (i - t), y0 = y - (j - t);
    const i1 = x0 > y0 ? 1 : 0, j1 = 1 - i1;
    const x1 = x0 - i1 + G2, y1 = y0 - j1 + G2, x2 = x0 - 1 + 2 * G2, y2 = y0 - 1 + 2 * G2;
    const ii = i & 255, jj = j & 255;
    let n = 0, q, g;
    q = 0.5 - x0 * x0 - y0 * y0; if (q > 0) { g = perm[ii + perm[jj]] & 7; q *= q; n += q * q * (GX[g] * x0 + GY[g] * y0); }
    q = 0.5 - x1 * x1 - y1 * y1; if (q > 0) { g = perm[ii + i1 + perm[jj + j1]] & 7; q *= q; n += q * q * (GX[g] * x1 + GY[g] * y1); }
    q = 0.5 - x2 * x2 - y2 * y2; if (q > 0) { g = perm[ii + 1 + perm[jj + 1]] & 7; q *= q; n += q * q * (GX[g] * x2 + GY[g] * y2); }
    return 70 * n;
  }

  // Elevation thresholds (field value) and the depths (m) they represent.
  // Above COAST is land. Everything is a monotone map from field value to depth.
  const COAST = 0.52;
  const BANDS = [COAST, 0.32, 0.12, -0.14];          // filled tints: 0–5, 5–20, 20–50 m
  const LINES = [COAST, 0.32, 0.12, -0.14, -0.42, -0.7]; // contours: 0, 5, 20, 50, 100, 200 m
  const DEPTHS = [0, 5, 20, 50, 100, 200];
  function depthAt(v) {
    if (v >= COAST) return 0;
    for (let k = 0; k < LINES.length - 1; k++) {
      if (v >= LINES[k + 1]) return DEPTHS[k] + (DEPTHS[k + 1] - DEPTHS[k]) * (LINES[k] - v) / (LINES[k] - LINES[k + 1]);
    }
    const k = LINES.length - 1;
    return DEPTHS[k] + (LINES[k] - v) * 140;
  }

  let W = 0, H = 0, dpr = 1, C = 5, cols = 0, rows = 0;
  let base = null, field = null, off = null, offCtx = null, img = null;
  let colors = {};
  let soundings = [];
  let frame = 18;

  const hex = (h) => { h = h.trim().replace('#', ''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; };
  function readColors() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n) => cs.getPropertyValue(n).trim();
    colors = {
      paper: hex(v('--paper')), s1: hex(v('--shoal-1')), s2: hex(v('--shoal-2')), s3: hex(v('--shoal-3')), land: hex(v('--land')),
      coast: v('--coast'), contour: v('--contour'), ink: v('--ink'), inkSoft: v('--ink-soft'), magenta: v('--magenta'), paperCss: v('--paper'),
    };
    frame = parseFloat(v('--frame')) || 18;
  }

  // rectangles (in chart coordinates) that should stay as open water / clear of soundings
  function rectOf(el, pad) {
    const a = el.getBoundingClientRect(), b = chart.getBoundingClientRect();
    return { x0: a.left - b.left - pad, y0: a.top - b.top - pad, x1: a.right - b.left + pad, y1: a.bottom - b.top + pad };
  }
  const distToRect = (x, y, r) => Math.hypot(Math.max(r.x0 - x, 0, x - r.x1), Math.max(r.y0 - y, 0, y - r.y1));
  const inRect = (x, y, r) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
  let titleRect, navRect, peak = { x: 0, y: 0 };

  function build() {
    const r = chart.getBoundingClientRect();
    W = Math.round(r.width); H = Math.round(r.height);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    C = W < 700 ? 4 : 5;
    cols = Math.ceil(W / C) + 2; rows = Math.ceil(H / C) + 2;
    base = new Float32Array(cols * rows);
    field = new Float32Array(cols * rows);
    off = document.createElement('canvas'); off.width = cols; off.height = rows;
    offCtx = off.getContext('2d');
    img = offCtx.createImageData(cols, rows);

    titleRect = rectOf(titleEl, 30);
    navRect = rectOf(navEl, 18);
    const s = 1 / Math.max(380, Math.min(560, W * 0.32)); // feature scale follows screen size

    for (let j = 0; j < rows; j++) {
      const y = j * C;
      for (let i = 0; i < cols; i++) {
        const x = i * C;
        let v = 0.62 * noise(x * s, y * s)
              + 0.26 * noise(x * s * 2.3 + 31.7, y * s * 2.3 - 11.2)
              + 0.07 * noise(x * s * 5.1 - 7.4, y * s * 5.1 + 23.9);
        // coastline enters from the upper right
        v += 0.55 * (x / W - 0.45) + 0.35 * (0.4 - y / H);
        // keep open water around the title so the name reads cleanly
        const d = distToRect(x, y, titleRect);
        v -= 1.15 * Math.exp(-(d * d) / (2 * 140 * 140));
        base[j * cols + i] = v;
      }
    }

    // highest point away from the title and nav: the lighthouse goes here
    let best = -Infinity, px = 0, py = 0;
    const mg = frame + 60;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const x = i * C, y = j * C;
        if (x < mg || y < mg || x > W - mg || y > H - mg) continue;
        if (inRect(x, y, titleRect) || distToRect(x, y, navRect) < 50) continue;
        if (base[j * cols + i] > best) { best = base[j * cols + i]; px = x; py = y; }
      }
    }
    peak = { x: px, y: py };
    window.__chartPeak = peak;
    window.dispatchEvent(new CustomEvent('chart:peak', { detail: peak }));

    // soundings: jittered grid, seeded
    const rand = rng(7919);
    soundings = [];
    const step = W < 700 ? 78 : 104, m = frame + 44;
    for (let y = m; y < H - m + 10; y += step) {
      for (let x = m; x < W - m; x += step) {
        const sx = x + (rand() - 0.5) * step * 0.7, sy = y + (rand() - 0.5) * step * 0.7;
        if (sx < m - 10 || sx > W - m + 10 || inRect(sx, sy, titleRect) || inRect(sx, sy, navRect)) continue;
        if (Math.hypot(sx - peak.x - 30, sy - peak.y) < 60) continue; // room for the light's label
        soundings.push([sx, sy]);
      }
    }
  }

  // pointer: a gaussian rise in the seafloor that follows the cursor
  const P = { x: 0, y: 0, tx: 0, ty: 0, a: 0, ta: 0, on: false };
  const SIG = 70, AMP = 0.62;

  function compose() {
    field.set(base);
    if (P.a < 0.002) return;
    const R = SIG * 3, i0 = Math.max(0, Math.floor((P.x - R) / C)), i1 = Math.min(cols - 1, Math.ceil((P.x + R) / C));
    const j0 = Math.max(0, Math.floor((P.y - R) / C)), j1 = Math.min(rows - 1, Math.ceil((P.y + R) / C));
    const k = 1 / (2 * SIG * SIG);
    for (let j = j0; j <= j1; j++) {
      const dy = j * C - P.y;
      for (let i = i0; i <= i1; i++) {
        const dx = i * C - P.x;
        field[j * cols + i] += P.a * Math.exp(-(dx * dx + dy * dy) * k);
      }
    }
  }

  const valueAt = (x, y) => {
    const i = Math.min(cols - 2, Math.max(0, x / C)), j = Math.min(rows - 2, Math.max(0, y / C));
    const i0 = i | 0, j0 = j | 0, fx = i - i0, fy = j - j0, o = j0 * cols + i0;
    return (field[o] * (1 - fx) + field[o + 1] * fx) * (1 - fy) + (field[o + cols] * (1 - fx) + field[o + cols + 1] * fx) * fy;
  };

  function paintBands() {
    const d = img.data, { paper, s1, s2, s3, land } = colors;
    for (let p = 0, n = cols * rows; p < n; p++) {
      const v = field[p];
      const c = v >= BANDS[0] ? land : v >= BANDS[1] ? s3 : v >= BANDS[2] ? s2 : v >= BANDS[3] ? s1 : paper;
      const q = p * 4; d[q] = c[0]; d[q + 1] = c[1]; d[q + 2] = c[2]; d[q + 3] = 255;
    }
    offCtx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(off, -C / 2, -C / 2, cols * C, rows * C);
  }

  // marching squares, one iso level, appended to the current path
  function contour(L) {
    for (let j = 0; j < rows - 1; j++) {
      const y0 = j * C, r0 = j * cols, r1 = r0 + cols;
      for (let i = 0; i < cols - 1; i++) {
        const a = field[r0 + i], b = field[r0 + i + 1], c = field[r1 + i + 1], d = field[r1 + i];
        const idx = (a > L ? 8 : 0) | (b > L ? 4 : 0) | (c > L ? 2 : 0) | (d > L ? 1 : 0);
        if (idx === 0 || idx === 15) continue;
        const x0 = i * C;
        const tX = x0 + C * (L - a) / (b - a), rY = y0 + C * (L - b) / (c - b);
        const bX = x0 + C * (L - d) / (c - d), lY = y0 + C * (L - a) / (d - a);
        const x1 = x0 + C, y1 = y0 + C;
        switch (idx) {
          case 1: case 14: ctx.moveTo(x0, lY); ctx.lineTo(bX, y1); break;
          case 2: case 13: ctx.moveTo(bX, y1); ctx.lineTo(x1, rY); break;
          case 3: case 12: ctx.moveTo(x0, lY); ctx.lineTo(x1, rY); break;
          case 4: case 11: ctx.moveTo(tX, y0); ctx.lineTo(x1, rY); break;
          case 6: case 9:  ctx.moveTo(tX, y0); ctx.lineTo(bX, y1); break;
          case 7: case 8:  ctx.moveTo(x0, lY); ctx.lineTo(tX, y0); break;
          case 5:  ctx.moveTo(x0, lY); ctx.lineTo(tX, y0); ctx.moveTo(bX, y1); ctx.lineTo(x1, rY); break;
          case 10: ctx.moveTo(tX, y0); ctx.lineTo(x1, rY); ctx.moveTo(x0, lY); ctx.lineTo(bX, y1); break;
        }
      }
    }
  }

  // depth label in chart style: whole meters, with a smaller lowered decimal under 10 m
  function sounding(x, y, depth, color, size) {
    ctx.fillStyle = color;
    const whole = Math.floor(depth), dec = Math.round((depth - whole) * 10) % 10;
    ctx.font = `italic ${size}px Newsreader, Georgia, serif`;
    if (depth < 10 && dec) {
      const w = ctx.measureText(String(whole)).width;
      const s2 = Math.round(size * 0.72);
      ctx.fillText(String(whole), x - w / 2 - s2 * 0.22, y);
      ctx.font = `italic ${s2}px Newsreader, Georgia, serif`;
      ctx.fillText(String(dec), x + w / 2 - s2 * 0.1, y + size * 0.28);
    } else {
      const t = String(Math.round(depth));
      ctx.fillText(t, x - ctx.measureText(t).width / 2, y);
    }
  }

  // neatline with an alternating graduated border and lat/long labels, centered on CMU
  const LAT0 = 40.4433, LON0 = -79.9436;
  function border() {
    const f = frame, g = W < 700 ? 4 : 6;
    const degPerPx = (W < 700 ? 0.06 : 0.11) / W;           // longitude degrees per px
    const latPerPx = degPerPx * Math.cos(LAT0 * Math.PI / 180);
    const lonL = LON0 - degPerPx * W / 2, latT = LAT0 + latPerPx * H / 2;
    const seg = 0.5 / 60; // half a minute of arc per segment

    ctx.lineWidth = 1;
    ctx.strokeStyle = colors.ink;
    ctx.fillStyle = colors.paperCss;
    // mask outside the frame with paper
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.rect(f, f, W - 2 * f, H - 2 * f); ctx.fill('evenodd');
    ctx.strokeRect(f + 0.5, f + 0.5, W - 2 * f - 1, H - 2 * f - 1);
    ctx.fillRect(f + 1, f + 1, W - 2 * f - 2, g);
    ctx.fillRect(f + 1, f + 1, g, H - 2 * f - 2);
    ctx.fillRect(f + 1, H - f - 1 - g, W - 2 * f - 2, g);
    ctx.fillRect(W - f - 1 - g, f + 1, g, H - 2 * f - 2);
    ctx.strokeRect(f + g + 0.5, f + g + 0.5, W - 2 * (f + g) - 1, H - 2 * (f + g) - 1);

    ctx.fillStyle = colors.ink;
    ctx.font = `400 10px "Public Sans", system-ui, sans-serif`;
    // longitude along top and bottom
    let k = Math.ceil(lonL / seg);
    for (;; k++) {
      const lon = k * seg, x = (lon - lonL) / degPerPx;
      if (x > W - f - g) break;
      const x2 = (lon + seg - lonL) / degPerPx;
      if (k % 2 === 0) {
        const a = Math.max(x, f + g), b = Math.min(x2, W - f - g);
        if (b > a) { ctx.fillRect(a, f + 1, b - a, g); ctx.fillRect(a, H - f - 1 - g, b - a, g); }
      }
      if (k % 2 === 0 && x > f + 40 && x < W - f - 60 && !(x + 60 > navRect.x0 && x < navRect.x1)) {
        const tot = Math.round(Math.abs(lon) * 60), d = Math.floor(tot / 60), m = tot % 60;
        ctx.fillText(`${d}°${String(m).padStart(2, '0')}′W`, x + 3, f + g + 13);
      }
    }
    // latitude along left and right
    k = Math.floor(latT / seg);
    for (;; k--) {
      const lat = k * seg, y = (latT - lat) / latPerPx;
      if (y > H - f - g) break;
      const y2 = (latT - (lat - seg)) / latPerPx;
      if (k % 2 === 0) {
        const a = Math.max(y, f + g), b = Math.min(y2, H - f - g);
        if (b > a) { ctx.fillRect(f + 1, a, g, b - a); ctx.fillRect(W - f - 1 - g, a, g, b - a); }
      }
      if (k % 2 === 0 && y > f + 30 && y < H - f - 30) {
        const tot = Math.round(lat * 60), d = Math.floor(tot / 60), m = tot % 60;
        ctx.save(); ctx.translate(f + g + 13, y - 3); ctx.rotate(-Math.PI / 2);
        ctx.fillText(`${d}°${String(m).padStart(2, '0')}′N`, 0, 0); ctx.restore();
      }
    }
  }

  function draw() {
    compose();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    paintBands();

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let k = 1; k < LINES.length; k++) contour(LINES[k]);
    ctx.strokeStyle = colors.contour; ctx.lineWidth = 0.8; ctx.stroke();
    ctx.beginPath(); contour(COAST);
    ctx.strokeStyle = colors.coast; ctx.lineWidth = 1.2; ctx.stroke();

    ctx.globalAlpha = 0.85;
    for (const [x, y] of soundings) {
      const v = valueAt(x, y);
      if (v >= COAST - 0.02) continue;
      sounding(x, y, depthAt(v), colors.inkSoft, 12);
    }
    ctx.globalAlpha = 1;

    if (P.on) {
      const v = valueAt(P.tx, P.ty);
      ctx.strokeStyle = colors.magenta; ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(P.tx - 6, P.ty); ctx.lineTo(P.tx + 6, P.ty);
      ctx.moveTo(P.tx, P.ty - 6); ctx.lineTo(P.tx, P.ty + 6);
      ctx.stroke();
      if (v >= COAST) {
        ctx.font = `italic 13px Newsreader, Georgia, serif`;
        ctx.fillStyle = colors.magenta;
        ctx.fillText('dry', P.tx + 10, P.ty - 8);
      } else {
        sounding(P.tx + 20, P.ty - 9, depthAt(v), colors.magenta, 16);
      }
    }

    border();
  }

  // animation only runs while the seafloor is settling after pointer movement
  let raf = 0;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function tick() {
    raf = 0;
    const e = reduce ? 1 : 0.16;
    P.x += (P.tx - P.x) * e; P.y += (P.ty - P.y) * e; P.a += (P.ta - P.a) * (reduce ? 1 : 0.09);
    draw();
    const settled = Math.abs(P.ta - P.a) < 0.002 && Math.abs(P.tx - P.x) < 0.3 && Math.abs(P.ty - P.y) < 0.3;
    if (!settled) raf = requestAnimationFrame(tick);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(tick); };

  if (matchMedia('(pointer: fine)').matches) {
    chart.addEventListener('pointermove', (e) => {
      const r = chart.getBoundingClientRect();
      P.tx = e.clientX - r.left; P.ty = e.clientY - r.top;
      if (!P.on || P.a < 0.01) { P.x = P.tx; P.y = P.ty; }
      P.on = !e.target.closest('a') && P.tx > frame && P.ty > frame && P.tx < W - frame && P.ty < H - frame;
      P.ta = P.on ? AMP : 0;
      kick();
    });
    chart.addEventListener('pointerleave', () => { P.on = false; P.ta = 0; kick(); });
  }

  let rz;
  function init() { readColors(); build(); draw(); }
  init();
  document.fonts?.ready.then(init);
  window.addEventListener('chart:relayout', () => { clearTimeout(rz); rz = setTimeout(init, 50); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { readColors(); draw(); });
  let lastW = window.innerWidth;
  addEventListener('resize', () => {
    // ignore mobile URL-bar height changes; only rebuild when width changes
    if (window.innerWidth === lastW && W) return;
    lastW = window.innerWidth;
    clearTimeout(rz); rz = setTimeout(init, 120);
  });
})();
