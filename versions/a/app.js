(() => {
  'use strict';

  /* ---------- email: assembled on click so it never appears in the HTML ---------- */
  const emailBtn = document.querySelector('[data-email]');
  if (emailBtn) {
    emailBtn.addEventListener('click', () => {
      const user = String.fromCharCode(...[104, 97, 110, 115, 119, 97, 110, 103, 46, 48, 54]);
      const host = ['com', 'gmail'].reverse().join('.');
      const a = document.createElement('a');
      a.href = 'mailto:' + user + '@' + host;
      a.textContent = user + '@' + host;
      emailBtn.replaceWith(a);
      a.focus();
    });
  }
  const yr = document.querySelector('[data-year]');
  if (yr) yr.textContent = new Date().getFullYear();

  /* ---------- the board ---------- */
  const canvas = document.querySelector('[data-board]');
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');
  const frame = document.querySelector('[data-tilt-frame]');
  const slider = document.querySelector('[data-tilt]');
  const dropBtn = document.querySelector('[data-drop]');
  const motionBtn = document.querySelector('[data-motion]');
  const out = {
    n: document.querySelector('[data-n]'),
    mean: document.querySelector('[data-mean]'),
    sd: document.querySelector('[data-sd]'),
    emean: document.querySelector('[data-emean]'),
    esd: document.querySelector('[data-esd]'),
  };
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const ROWS = 12, BINS = ROWS + 1, PER_ROW = 4;
  const C = { panel: '#33251b', line: '#4a3727', brass: '#cfa75a', brassDim: 'rgba(207,167,90,.5)' };

  // geometry, in CSS pixels
  let W = 0, H = 0, dpr = 1, s = 0, d = 0, pegR = 0, cx = 0, vs = 0;
  let neckY = 0, pegY0 = 0, binTop = 0, binBot = 0, rowH = 0, capRows = 0, left = 0;
  let staticLayer, settledLayer, beadSprite;

  // state
  let tilt = 0, queue = 0, spawnAcc = 0, running = true, visible = true;
  let counts = new Array(BINS).fill(0);
  let expected = new Float64Array(BINS);
  let N = 0, sx = 0, sx2 = 0, em = 0, ex2 = 0;
  let drain = null; // { t, y, vy }
  const active = [];

  const p = () => 0.5 + 0.36 * tilt;
  const pegX = (row, k) => cx + (k - row / 2) * s;
  const binX = (k) => cx + (k - ROWS / 2) * s;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function hash(i) { // stable jitter per slot
    const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  }

  function layer(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    const g = c.getContext('2d'); g.scale(dpr, dpr);
    return c;
  }

  function measure() {
    const r = canvas.getBoundingClientRect();
    W = r.width; H = r.height; dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);

    const padX = 14, padTop = 18, padBot = 16;
    // vertical budget: funnel 3s, pegs (ROWS-1)*0.92s, gap 1.1s, bins get the rest (at least 38%)
    const sH = (H * 0.66 - padTop - padBot) / (3.2 + (ROWS - 1) * 0.92 + 1.1);
    const sW = (W - padX * 2) / (BINS + 0.6);
    s = Math.max(14, Math.min(sH, sW, 46));
    vs = s * 0.92;
    d = (s - 2) / PER_ROW;
    pegR = Math.max(1.6, s * 0.075);
    cx = W / 2;
    neckY = padTop + s * 2.6;
    pegY0 = padTop + s * 3.4;
    binTop = pegY0 + (ROWS - 1) * vs + s * 1.1;
    binBot = H - padBot;
    rowH = d * 0.94;
    capRows = Math.floor((binBot - binTop - d) / rowH);
    left = binX(0) - s / 2;

    beadSprite = makeBead(d);
    drawStatic();
    redrawSettled();
  }

  function makeBead(size) {
    const c = layer(size + 2, size + 2), g = c.getContext('2d');
    const r = size / 2, o = r + 1;
    const grad = g.createRadialGradient(o - r * 0.35, o - r * 0.4, r * 0.1, o, o, r);
    grad.addColorStop(0, '#f4f2ec');
    grad.addColorStop(0.35, '#b8bcbb');
    grad.addColorStop(1, '#4b4f50');
    g.fillStyle = grad;
    g.beginPath(); g.arc(o, o, r, 0, Math.PI * 2); g.fill();
    return c;
  }

  function drawStatic() {
    staticLayer = layer(W, H);
    const g = staticLayer.getContext('2d');
    const x0 = left - s * 0.3, x1 = binX(ROWS) + s / 2 + s * 0.3;

    // panel
    g.fillStyle = C.panel;
    roundRect(g, x0, 4, x1 - x0, H - 8, 6); g.fill();
    g.strokeStyle = C.line; g.lineWidth = 1; g.stroke();

    // funnel
    g.strokeStyle = C.brass; g.lineWidth = 1.25; g.lineCap = 'round';
    g.beginPath();
    g.moveTo(cx - s * 2.6, neckY - s * 1.9); g.lineTo(cx - d * 0.9, neckY);
    g.moveTo(cx + s * 2.6, neckY - s * 1.9); g.lineTo(cx + d * 0.9, neckY);
    g.stroke();

    // a resting pile of beads in the hopper
    const slope = (s * 1.9) / (s * 2.6 - d * 0.9);
    for (let row = 0, y = neckY - d * 0.6; y > neckY - s * 1.15; row++, y -= d * 0.88) {
      const half = d * 0.9 + (neckY - y) / slope - d * 0.55;
      const n = Math.max(1, Math.floor((half * 2) / d));
      const x0 = cx - (n - 1) * d / 2 + (row % 2 ? d * 0.25 : -d * 0.25) * (n > 1 ? 1 : 0);
      for (let i = 0; i < n; i++) g.drawImage(beadSprite, x0 + i * d - d / 2 - 1, y - d / 2 - 1, d + 2, d + 2);
    }

    // pegs
    for (let row = 0; row < ROWS; row++) {
      for (let k = 0; k <= row; k++) {
        const x = pegX(row, k), y = pegY0 + row * vs;
        const grad = g.createRadialGradient(x - pegR * .3, y - pegR * .3, 0, x, y, pegR);
        grad.addColorStop(0, '#f3dca4'); grad.addColorStop(1, '#8a6a2e');
        g.fillStyle = grad;
        g.beginPath(); g.arc(x, y, pegR, 0, Math.PI * 2); g.fill();
      }
    }

    // bins
    g.strokeStyle = C.brassDim; g.lineWidth = 1;
    g.beginPath();
    for (let k = 0; k <= BINS; k++) {
      const x = Math.round(left + k * s) + 0.5;
      g.moveTo(x, binTop); g.lineTo(x, binBot);
    }
    g.moveTo(left, binBot + 0.5); g.lineTo(left + BINS * s, binBot + 0.5);
    g.stroke();
  }

  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }

  function slot(k, i) {
    const row = Math.floor(i / PER_ROW), col = i % PER_ROW;
    const shift = (row % 2) * 0.35 - 0.17;
    const cell = (s - 2) / PER_ROW;
    return {
      x: left + k * s + 1 + (col + 0.5) * cell + (hash(k * 997 + i) - 0.5) * cell * 0.12 + shift * cell * 0.3,
      y: binBot - d / 2 - 1 - row * rowH,
    };
  }

  function stamp(k, i) {
    const g = settledLayer.getContext('2d');
    const q = slot(k, i);
    g.drawImage(beadSprite, q.x - d / 2 - 1, q.y - d / 2 - 1, d + 2, d + 2);
  }

  function redrawSettled() {
    settledLayer = layer(W, H);
    for (let k = 0; k < BINS; k++) for (let i = 0; i < counts[k]; i++) stamp(k, i);
  }

  /* ---------- beads ---------- */
  function spawn() {
    const b = {
      k: 0, row: -1, t: 0, p: p(),
      x0: cx + (Math.random() - 0.5) * d * 0.6, y0: neckY - d,
      x1: pegX(0, 0) + (Math.random() - 0.5) * s * 0.06, y1: pegY0 - pegR - d / 2,
      dur: 240, hop: 0, phase: 'pegs', vy: 0, x: 0, y: 0,
    };
    b.x = b.x0; b.y = b.y0;
    active.push(b);
  }

  function nextSegment(b) {
    b.row++;
    if (Math.random() < b.p) b.k++;
    b.x0 = b.x; b.y0 = b.y; b.t = 0;
    b.hop = s * (0.12 + Math.random() * 0.16);
    if (b.row < ROWS - 1) {
      b.x1 = pegX(b.row + 1, b.k) + (Math.random() - 0.5) * s * 0.08;
      b.y1 = pegY0 + (b.row + 1) * vs - pegR - d / 2;
      b.dur = 95 + Math.random() * 30;
    } else {
      b.phase = 'out';
      b.x1 = binX(b.k) + (Math.random() - 0.5) * s * 0.2;
      b.y1 = binTop;
      b.dur = 120;
    }
  }

  function settle(b) {
    const k = b.k, i = counts[k];
    if (Math.floor(i / PER_ROW) >= capRows) return; // bin full; the drain will clear it
    stamp(k, i);
    counts[k]++;
    N++; sx += k; sx2 += k * k;
    em += ROWS * b.p; ex2 += ROWS * b.p * (1 - b.p) + (ROWS * b.p) ** 2;
    addPmf(b.p);
    if (Math.floor(counts[k] / PER_ROW) >= capRows - 1) startDrain();
  }

  const lnFact = [0]; for (let i = 1; i <= ROWS; i++) lnFact[i] = lnFact[i - 1] + Math.log(i);
  function addPmf(pp) {
    for (let k = 0; k <= ROWS; k++) {
      expected[k] += Math.exp(lnFact[ROWS] - lnFact[k] - lnFact[ROWS - k] + k * Math.log(pp) + (ROWS - k) * Math.log(1 - pp));
    }
  }

  function startDrain() { if (!drain) drain = { y: 0, vy: 0, t: 0 }; }

  function resetCounts() {
    counts = new Array(BINS).fill(0);
    expected = new Float64Array(BINS);
    N = 0; sx = sx2 = em = ex2 = 0;
    settledLayer = layer(W, H);
  }

  function step(dt) {
    // spawning
    if (!drain) {
      const rate = queue > 0 ? 90 : (running ? 26 : 0);
      spawnAcc += rate * dt / 1000;
      while (spawnAcc >= 1) { spawnAcc--; spawn(); if (queue > 0) queue--; }
    }
    // movement
    for (let i = active.length - 1; i >= 0; i--) {
      const b = active[i];
      if (b.phase === 'fall') {
        b.vy += 2600 * dt / 1000;
        b.y += b.vy * dt / 1000;
        if (!drain) { const q = slot(b.k, counts[b.k]); b.tx = q.x; b.ty = q.y; }
        b.x += (b.tx - b.x) * Math.min(1, dt / 60);
        if (b.y >= b.ty) {
          if (drain) { b.ty = binBot - d / 2; if (b.y < binBot) continue; active.splice(i, 1); continue; }
          active.splice(i, 1); settle(b);
        }
        continue;
      }
      b.t += dt / b.dur;
      const t = Math.min(1, b.t);
      b.x = b.x0 + (b.x1 - b.x0) * (0.5 - 0.5 * Math.cos(Math.PI * t));
      b.y = b.y0 + (b.y1 - b.y0) * t * t - b.hop * 4 * t * (1 - t);
      if (b.t >= 1) {
        if (b.phase === 'out') {
          const q = slot(b.k, counts[b.k]);
          b.phase = 'fall'; b.vy = 260; b.tx = q.x; b.ty = q.y;
        } else nextSegment(b);
      }
    }
    // drain: the bin floor opens and the piles drop away
    if (drain) {
      drain.t += dt;
      drain.vy += 2200 * dt / 1000;
      drain.y += drain.vy * dt / 1000;
      if (drain.y > H) { drain = null; resetCounts(); }
    }
  }

  function render() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(staticLayer, 0, 0, W, H);

    if (drain) {
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, W, binBot + 1); ctx.clip();
      ctx.globalAlpha = Math.max(0, 1 - drain.y / (H * 0.6));
      ctx.drawImage(settledLayer, 0, drain.y, W, H);
      ctx.restore();
    } else {
      ctx.drawImage(settledLayer, 0, 0, W, H);
      // expected pile height for each bin
      if (N > 0) {
        ctx.strokeStyle = C.brass; ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let k = 0; k < BINS; k++) {
          const rows = expected[k] / PER_ROW;
          if (rows < 0.6) continue;
          const y = Math.round(binBot - 1 - rows * rowH) + 0.5;
          ctx.moveTo(left + k * s + 3, y); ctx.lineTo(left + (k + 1) * s - 3, y);
        }
        ctx.stroke();
      }
    }

    for (const b of active) ctx.drawImage(beadSprite, b.x - d / 2 - 1, b.y - d / 2 - 1, d + 2, d + 2);
  }

  let lastStats = 0;
  function stats(now) {
    if (now - lastStats < 160) return;
    lastStats = now;
    out.n.textContent = N.toLocaleString('en-US');
    if (N > 1) {
      const m = sx / N;
      out.mean.textContent = m.toFixed(2);
      out.sd.textContent = Math.sqrt(Math.max(0, sx2 / N - m * m) * N / (N - 1)).toFixed(2);
      const e = em / N;
      out.emean.textContent = e.toFixed(2);
      out.esd.textContent = Math.sqrt(Math.max(0, ex2 / N - e * e)).toFixed(2);
    } else {
      out.mean.textContent = out.sd.textContent = '–';
      const pp = p();
      out.emean.textContent = (ROWS * pp).toFixed(2);
      out.esd.textContent = Math.sqrt(ROWS * pp * (1 - pp)).toFixed(2);
    }
  }

  let last = 0, raf = 0;
  function frameLoop(now) {
    const dt = Math.min(48, now - (last || now));
    last = now;
    step(dt);
    render();
    stats(now);
    raf = (visible && !document.hidden) ? requestAnimationFrame(frameLoop) : 0;
  }
  function wake() { if (!raf && !reduce) { last = 0; raf = requestAnimationFrame(frameLoop); } }

  /* ---------- tilt ---------- */
  function setTilt(v, fromSlider) {
    tilt = clamp(v, -1, 1);
    frame.style.transform = `rotate(${(tilt * 4.5).toFixed(2)}deg)`;
    if (!fromSlider) slider.value = tilt.toFixed(2);
    if (N === 0) stats(Infinity);
  }
  slider.addEventListener('input', () => setTilt(parseFloat(slider.value), true));

  let drag = null;
  frame.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, t: tilt, id: e.pointerId, moved: false };
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) > 6) { drag.moved = true; frame.classList.add('is-dragging'); try { frame.setPointerCapture(e.pointerId); } catch (_) {} }
    if (drag.moved) setTilt(drag.t + dx / 180);
  });
  const endDrag = () => { if (drag) frame.classList.remove('is-dragging'); drag = null; };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  if (window.DeviceOrientationEvent && matchMedia('(pointer: coarse)').matches) {
    motionBtn.hidden = false;
    let listening = false;
    motionBtn.addEventListener('click', async () => {
      if (listening) {
        window.removeEventListener('deviceorientation', onOrient);
        listening = false; motionBtn.textContent = 'Use phone tilt'; setTilt(0); return;
      }
      try {
        if (typeof DeviceOrientationEvent.requestPermission === 'function') {
          const r = await DeviceOrientationEvent.requestPermission();
          if (r !== 'granted') { motionBtn.textContent = 'Tilt access was declined'; return; }
        }
        window.addEventListener('deviceorientation', onOrient);
        listening = true; motionBtn.textContent = 'Stop phone tilt';
      } catch (_) { motionBtn.textContent = 'Phone tilt unavailable'; motionBtn.disabled = true; }
    });
  }
  function onOrient(e) { if (e.gamma != null) setTilt(e.gamma / 28); }

  dropBtn.addEventListener('click', () => {
    if (reduce) { instant(100); return; }
    queue += 100; wake();
  });

  /* ---------- reduced motion: fill the board without animation ---------- */
  function instant(n) {
    for (let i = 0; i < n; i++) {
      let k = 0; const pp = p();
      for (let r = 0; r < ROWS; r++) if (Math.random() < pp) k++;
      const b = { k, p: pp };
      if (Math.floor(counts[k] / PER_ROW) >= capRows - 1) { resetCounts(); }
      settle(b);
    }
    drain = null;
    render(); stats(Infinity);
  }

  /* ---------- lifecycle ---------- */
  measure();
  let rt = 0;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { measure(); render(); }, 120); });
  new IntersectionObserver(([en]) => { visible = en.isIntersecting; if (visible) wake(); }).observe(canvas);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });

  if (reduce) { instant(420); }
  else wake();
})();
