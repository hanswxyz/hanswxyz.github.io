// Pour: hold to tilt, let go at the line. Everything is in millimeters and seconds.
// Physics runs on a fixed 240 Hz step so the pour feels the same at any frame rate.
(() => {
  'use strict';

  const plate = document.querySelector('[data-plate]');
  const canvas = plate.querySelector('[data-stage]');
  const ctx = canvas.getContext('2d');
  const $ = (s) => document.querySelector(s);
  const ui = {
    hold: $('[data-hold]'), next: $('[data-next]'), again: $('[data-again]'), copy: $('[data-copy]'),
    hint: $('[data-hint]'), sub: $('[data-sub]'), caption: $('[data-caption]'), list: $('[data-list]'),
    status: $('[data-status]'), title: $('.plate__title'), act: $('.plate__act'), nav: $('.plate__nav'),
    sound: $('[data-sound]'), soundLabel: $('[data-sound-label]'),
  };
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- vessels ---------- */
  const smax = (a, b, k) => (a + b + Math.sqrt((a - b) * (a - b) + k * k)) / 2;
  const ROUNDS = [
    { name: 'Tumbler', caption: 'Water into a tumbler.', pourer: 'jug', liquid: 'water',
      H: 96, base: 9, wall: 2.6, line: 70, r: (y) => 30 + 7 * (y / 96), Q: 95, up: 3.2, down: 6, glug: 0, foam: 0, clear: 56, rest: 0.32 },
    { name: 'Bowl', caption: 'Milk into a bowl.', pourer: 'carton', liquid: 'milk',
      H: 50, base: 7, wall: 3.2, line: 36, r: (y) => { const t = y / 50; return 32 + 42 * (1 - (1 - t) * (1 - t)); }, Q: 120, up: 3.6, down: 6, glug: 0.5, foam: 0, clear: 64, rest: 0.25 },
    { name: 'Teacup', caption: 'Tea into a teacup.', pourer: 'teapot', liquid: 'tea', handle: true,
      H: 56, base: 8, wall: 3, line: 42, r: (y) => 21 + 23 * Math.pow(y / 56, 1.5), Q: 55, up: 2.2, down: 4.5, glug: 0, foam: 0, clear: 54, rest: 0.12 },
    { name: 'Carafe', caption: 'Orange juice into a carafe. The neck fills fast.', pourer: 'carton', liquid: 'juice',
      H: 150, base: 8, wall: 2.4, line: 112,
      r: (y) => smax(Math.sqrt(Math.max(0, 40 * 40 - (y - 34) * (y - 34))), 14.5 + Math.max(0, y - 138) * 0.4, 5),
      Q: 55, up: 3.6, down: 9, glug: 0.5, foam: 0, clear: 40, rest: 0.25 },
    { name: 'Tall glass', caption: 'Cola into a tall glass. Wait for the foam.', pourer: 'can', liquid: 'cola',
      H: 140, base: 10, wall: 2.6, line: 116, r: (y) => 23 + 5 * (y / 140), Q: 85, up: 4, down: 7, glug: 0.22, foam: 2.2, clear: 52, rest: 0.3 },
  ];
  const DY = 0.25; // volume table resolution, mm
  for (const R of ROUNDS) {
    const n = Math.ceil(R.H / DY) + 1, cum = new Float64Array(n);
    for (let i = 1; i < n; i++) {
      const y = (i - 0.5) * DY, r = R.r(y);
      cum[i] = cum[i - 1] + Math.PI * r * r * DY;
    }
    R.cum = cum; R.Vmax = cum[n - 1]; R.rTop = R.r(R.H);
    let rm = 0; for (let y = 0; y <= R.H; y += 1) rm = Math.max(rm, R.r(y));
    R.rMax = rm;
  }
  const levelOf = (R, V) => {
    const c = R.cum;
    if (V <= 0) return 0;
    if (V >= R.Vmax) return R.H;
    let lo = 0, hi = c.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] < V) lo = m; else hi = m; }
    return (lo + (V - c[lo]) / (c[hi] - c[lo])) * DY;
  };

  /* ---------- state ---------- */
  const G = 9810 * 0.55;            // softened gravity so the stream reads
  const STEP = 1 / 240;
  let round = 0, results = [];
  let S;                            // per-glass state
  const holding = { on: false };

  function freshState(R) {
    const tRim = Math.sqrt(2 * R.clear / G);
    const spoutX = -R.rTop * 0.78;
    return {
      R, V: 0, foamV: 0, spilled: 0, a: 0, tFlow: 0, flowing: false, idle: 0, poured: false, done: false,
      spout: { x: spoutX, y: -(R.base + R.H + R.clear) },
      vxMax: (R.rTop * 1.05) / tRim,
      parts: [], drops: [], bubbles: [], seq: 0,
      wave: new Float32Array(28), waveV: new Float32Array(28),
      landRate: 0, landAcc: 0, puddle: 0, err: 0,
    };
  }

  /* ---------- physics ---------- */
  function step(dt) {
    const s = S, R = s.R;
    // tilt
    if (holding.on && !s.done) s.a += (1 - s.a) * (1 - Math.exp(-R.up * dt));
    else s.a -= s.a * (1 - Math.exp(-R.down * dt));
    const q = Math.pow(Math.max(0, (s.a - 0.12) / 0.88), 1.4);
    let Q = 0;
    if (q > 0.002) {
      s.tFlow += dt;
      Q = R.Q * q * (1 + R.glug * Math.sin(2 * Math.PI * 4.2 * s.tFlow)); // mL/s, cartons and cans glug
      s.poured = true;
    }
    // emit one parcel of liquid per step
    if (Q > 0.3) {
      const vx = s.vxMax * Math.pow(q, 0.7);
      s.parts.push({ x: s.spout.x, y: s.spout.y, vx, vy: 40, dv: Q * 1000 * dt, w: 1.1 + 4.4 * Math.sqrt(q), in: false, id: s.seq++, v0: Math.hypot(vx, 40) });
    } else s.seq++;

    // move the stream
    const rimY = -(R.base + R.H);
    const level = levelOf(R, s.V), surfY = -(R.base + level);
    const keep = [];
    for (const p of s.parts) {
      p.vy += G * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (!p.in && p.y >= rimY) {
        if (Math.abs(p.x) < R.rTop) p.in = true;
        else if (p.y >= 0) { s.puddle += p.dv; splash(p, 2); continue; }
      }
      if (p.in) {
        const hy = Math.max(0, Math.min(R.H, -p.y - R.base)), lim = R.r(hy) - 1.2;
        if (p.x > lim) { p.x = lim; p.vx = 0; } else if (p.x < -lim) { p.x = -lim; p.vx = 0; }
        if (p.y >= surfY - waveAt(p.x)) {
          land(p, level);
          continue;
        }
      }
      keep.push(p);
    }
    s.parts = keep;

    // foam settles back into the glass
    if (s.foamV > 0) {
      s.foamV *= Math.exp(-dt / 1.25);
      const room = R.Vmax - s.V;
      if (s.foamV > room) { s.foamV = room; }
      if (s.foamV < 1) s.foamV = 0;
    }

    // waves on the surface: a damped string
    const N = s.wave.length, u = s.wave, v = s.waveV;
    for (let i = 0; i < N; i++) {
      const l = u[i > 0 ? i - 1 : 0], r = u[i < N - 1 ? i + 1 : N - 1];
      v[i] += (900 * (l + r - 2 * u[i]) - 40 * u[i]) * dt;
      v[i] *= 1 - 3.2 * dt;
    }
    for (let i = 0; i < N; i++) u[i] = Math.max(-3, Math.min(3, u[i] + v[i] * dt));

    // droplets and bubbles
    for (const d of s.drops) { d.vy += G * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.life -= dt; }
    s.drops = s.drops.filter((d) => d.life > 0 && d.y <= d.y0);
    if (R.liquid === 'cola' && s.V > 2000 && Math.random() < dt * (6 + 30 * Math.min(1, s.foamV / 20000))) {
      const lv = levelOf(R, s.V), y = Math.random() * lv;
      s.bubbles.push({ x: (Math.random() * 2 - 1) * (R.r(y) - 3), y, r: 0.4 + Math.random() * 0.8 });
    }
    for (const b of s.bubbles) b.y += (14 + b.r * 18) * dt;
    s.bubbles = s.bubbles.filter((b) => b.y < levelOf(R, s.V));

    // landing rate drives the sound
    s.landRate += (s.landAcc / dt - s.landRate) * (1 - Math.exp(-dt / 0.06));
    s.landAcc = 0;

    // the glass is finished once nothing is moving for a moment
    const busy = holding.on || s.a > 0.02 || s.parts.length || s.foamV > 0.004 * s.V + 50;
    if (s.poured && !busy && !s.done) {
      s.idle += dt;
      if (s.idle > 0.9) finishGlass();
    } else s.idle = 0;
  }

  function waveAt(x) {
    const R = S.R, half = R.r(levelOf(R, S.V)) || 1, N = S.wave.length;
    const i = Math.round(((x / half) * 0.5 + 0.5) * (N - 1));
    return S.wave[Math.max(0, Math.min(N - 1, i))];
  }

  function land(p, level) {
    const s = S, R = s.R;
    s.V += p.dv;
    s.landAcc += p.dv;
    if (R.foam) s.foamV += p.dv * R.foam * Math.min(1.6, p.vy / 900);
    if (s.V > R.Vmax) { s.spilled += s.V - R.Vmax; s.V = R.Vmax; }
    const half = R.r(level) || 1, N = s.wave.length;
    const i = Math.round(((p.x / half) * 0.5 + 0.5) * (N - 1));
    if (i >= 0 && i < N && !reduce) s.waveV[i] -= Math.min(30, p.dv * p.vy * 2e-6);
    if (Math.random() < 0.35) splash(p, 1);
  }

  function splash(p, n) {
    if (reduce) return;
    for (let k = 0; k < n; k++) {
      S.drops.push({ x: p.x, y: p.y - 1, y0: p.y, vx: (Math.random() - 0.5) * 160, vy: -90 - Math.random() * 200, life: 0.3, r: 0.4 + Math.random() * 0.6 });
    }
  }

  /* ---------- rounds ---------- */
  function startGlass(i) {
    round = i;
    S = freshState(ROUNDS[i]);
    ui.caption.textContent = `Glass ${i + 1} of ${ROUNDS.length}. ${ROUNDS[i].caption}`;
    ui.sub.textContent = 'Hold to pour. Let go when it reaches the magenta line.';
    ui.hold.hidden = false; ui.hint.hidden = false;
    ui.next.hidden = true; ui.again.hidden = true; ui.copy.hidden = true; ui.list.hidden = true;
    layout();
  }

  function describe(err, spilled) {
    if (spilled) return 'Overflowed';
    const a = Math.abs(err);
    if (a < 0.5) return 'On the line';
    return `${a.toFixed(1)} mm ${err > 0 ? 'over' : 'under'}`;
  }

  function finishGlass() {
    const s = S, R = s.R;
    s.done = true;
    s.err = levelOf(R, s.V) - R.line;
    const spilled = s.spilled > 1000;
    const score = spilled ? R.H - R.line + 10 : Math.abs(s.err);
    results[round] = { name: R.name, err: s.err, spilled, score, V: s.V, R };
    const text = describe(s.err, spilled);
    ui.sub.textContent = text + '.';
    ui.status.textContent = `${R.name}: ${text}.`;
    ui.hold.hidden = true; ui.hint.hidden = true;
    holding.on = false; ui.hold.classList.remove('is-down');
    if (round < ROUNDS.length - 1) {
      ui.next.hidden = false;
      ui.next.focus({ preventScroll: true });
    } else {
      setTimeout(showFinal, 900);
    }
    sound.stop();
  }

  function showFinal() {
    const total = results.reduce((t, r) => t + r.score, 0);
    let best = null;
    try { best = parseFloat(localStorage.getItem('pour.best')); } catch (e) {}
    const isBest = !(best >= 0) || total < best;
    if (isBest) { try { localStorage.setItem('pour.best', total.toFixed(1)); } catch (e) {} }
    ui.caption.textContent = isBest && best >= 0 ? `Your best so far. The last best was ${best.toFixed(1)} mm.`
      : best >= 0 ? `Your best is ${best.toFixed(1)} mm.` : 'Five glasses, added up.';
    ui.sub.innerHTML = '';
    const t = document.createElement('span');
    t.className = 'pour__total';
    t.textContent = `${total.toFixed(1)} mm off in total.`;
    ui.sub.appendChild(t);
    ui.list.innerHTML = '';
    for (const r of results) {
      const li = document.createElement('li');
      const b = document.createElement('b'); b.textContent = r.name;
      const sp = document.createElement('span'); sp.textContent = describe(r.err, r.spilled);
      li.append(b, sp); ui.list.appendChild(li);
    }
    ui.list.hidden = false;
    ui.next.hidden = true; ui.again.hidden = false; ui.copy.hidden = false;
    ui.status.textContent = `${total.toFixed(1)} millimeters off in total.`;
    final = true;
    layout();
    ui.again.focus({ preventScroll: true });
  }
  let final = false;

  ui.next.addEventListener('click', () => startGlass(round + 1));
  ui.again.addEventListener('click', () => { results = []; final = false; startGlass(0); ui.hold.focus({ preventScroll: true }); });
  ui.copy.addEventListener('click', async () => {
    const total = results.reduce((t, r) => t + r.score, 0);
    const lines = [`Pour: ${total.toFixed(1)} mm off across five glasses.`, ...results.map((r) => `${r.name}: ${describe(r.err, r.spilled).toLowerCase()}`), location.href.split('#')[0]];
    try { await navigator.clipboard.writeText(lines.join('\n')); ui.copy.textContent = 'Copied'; }
    catch (e) { ui.copy.textContent = 'Copy failed'; }
    setTimeout(() => { ui.copy.textContent = 'Copy result'; }, 1800);
  });

  /* ---------- input ---------- */
  function press(e) {
    if (!S || S.done) return;
    if (e) e.preventDefault();
    if (!holding.on) { holding.on = true; ui.hold.classList.add('is-down'); sound.start(); }
  }
  function release() {
    if (!holding.on) return;
    holding.on = false; ui.hold.classList.remove('is-down');
  }
  ui.hold.addEventListener('pointerdown', (e) => { ui.hold.setPointerCapture?.(e.pointerId); press(e); });
  ui.hold.addEventListener('pointerup', release);
  ui.hold.addEventListener('pointercancel', release);
  ui.hold.addEventListener('lostpointercapture', release);
  ui.hold.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => { if (e.button === 0) { canvas.setPointerCapture?.(e.pointerId); press(e); } });
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  addEventListener('keydown', (e) => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    const t = e.target;
    if (t !== document.body && t !== ui.hold && t !== plate) return; // let other buttons work normally
    if (e.repeat) { e.preventDefault(); return; }
    press(e);
  });
  addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') release(); });
  addEventListener('blur', release);
  document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });

  /* ---------- sound: noise through a resonator tuned to the air column above the drink ---------- */
  const sound = (() => {
    let ac = null, bp, lp, gStream, gSplash, master, muted = false;
    function init() {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
      ac = new AC();
      const len = ac.sampleRate * 2, buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      const src = ac.createBufferSource(); src.buffer = buf; src.loop = true;
      bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 7;
      lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700;
      gStream = ac.createGain(); gStream.gain.value = 0;
      gSplash = ac.createGain(); gSplash.gain.value = 0;
      master = ac.createGain(); master.gain.value = muted ? 0 : 0.6;
      src.connect(bp).connect(gStream).connect(master);
      src.connect(lp).connect(gSplash).connect(master);
      master.connect(ac.destination);
      src.start();
    }
    return {
      start() { if (!ac) init(); if (ac && ac.state === 'suspended') ac.resume(); },
      stop() { if (ac) { gStream.gain.setTargetAtTime(0, ac.currentTime, 0.08); gSplash.gain.setTargetAtTime(0, ac.currentTime, 0.08); } },
      update() {
        if (!ac || !S) return;
        const R = S.R, lv = levelOf(R, S.V), air = Math.max(2, R.H - lv) + 0.6 * R.rTop;
        const f = Math.min(9000, Math.max(160, 343000 / (4 * air)));
        const rate = Math.min(1, S.landRate / (R.Q * 1000));
        bp.frequency.setTargetAtTime(f, ac.currentTime, 0.03);
        gStream.gain.setTargetAtTime(rate * 1.6, ac.currentTime, 0.04);
        gSplash.gain.setTargetAtTime(rate * 0.35, ac.currentTime, 0.04);
      },
      setMuted(m) { muted = m; if (master) master.gain.setTargetAtTime(m ? 0 : 0.6, ac.currentTime, 0.05); },
    };
  })();
  ui.sound.addEventListener('click', () => {
    const on = ui.sound.getAttribute('aria-pressed') !== 'true';
    ui.sound.setAttribute('aria-pressed', String(on));
    ui.sound.classList.toggle('is-on', on);
    ui.soundLabel.textContent = on ? 'Mute sound' : 'Turn sound on';
    sound.setMuted(!on);
  });

  /* ---------- drawing ---------- */
  let W = 0, H = 0, dpr = 1, frame = 18, C = {};
  let view = { s: 1, ox: 0, oy: 0 };

  function readColors() {
    const cs = getComputedStyle(document.documentElement), v = (n) => cs.getPropertyValue(n).trim();
    C = { paper: v('--paper'), ink: v('--ink'), inkSoft: v('--ink-soft'), magenta: v('--magenta'), rule: v('--rule'),
      glass: v('--shoal-1'), contour: v('--contour'), hatch: v('--hatch'), foam: v('--foam'),
      water: v('--water'), milk: v('--milk'), tea: v('--tea'), juice: v('--juice'), cola: v('--cola') };
    frame = parseFloat(v('--frame')) || 18;
  }

  function rectIn(el) {
    const a = el.getBoundingClientRect(), b = plate.getBoundingClientRect();
    return { x0: a.left - b.left, y0: a.top - b.top, x1: a.right - b.left, y1: a.bottom - b.top };
  }

  // world bounds of a glass and its pourer, in mm (x from the glass axis, y down from the table)
  function bounds(R) {
    const spoutX = -R.rTop * 0.78, spoutY = -(R.base + R.H + R.clear);
    return { x0: spoutX - 118, x1: R.rMax + R.wall + (R.handle ? 26 : 0) + 14, y0: spoutY - 112, y1: 10 };
  }

  function layout() {
    const r = plate.getBoundingClientRect();
    W = Math.round(r.width); H = Math.round(r.height);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    const nav = rectIn(ui.nav), title = rectIn(ui.title), act = rectIn(ui.act);
    const narrow = W < 761;
    // the free area for the drawing
    let box;
    if (narrow) box = { x0: frame + 24, x1: W - frame - 24, y0: nav.y1 + 28, y1: Math.min(title.y0, act.y0) - 24 };
    else box = { x0: Math.max(title.x1 + 40, W * 0.36), x1: W - frame - 48, y0: nav.y1 + 36, y1: act.y0 - 28 };
    if (final) {
      // five glasses on one shelf
      const gap = 26;
      let tw = 0, th = 0;
      for (const R of ROUNDS) { tw += 2 * (R.rMax + R.wall) + (R.handle ? 22 : 0); th = Math.max(th, R.base + R.H + 26); }
      tw += gap * (ROUNDS.length - 1);
      const s = Math.min(3.2, (box.x1 - box.x0) / tw, (box.y1 - box.y0) / th);
      view = { s, ox: box.x0 + ((box.x1 - box.x0) - tw * s) / 2, oy: box.y0 + ((box.y1 - box.y0) + th * s) / 2 - 18 * s, gap, shelf: true };
      return;
    }
    box.x1 -= narrow ? 92 : 120; // room for the result label
    const b = bounds(S.R), ww = b.x1 - b.x0, wh = b.y1 - b.y0;
    const s = Math.min(3.4, (box.x1 - box.x0) / ww, (box.y1 - box.y0) / wh);
    view = { s, ox: box.x0 + ((box.x1 - box.x0) - ww * s) / 2 - b.x0 * s, oy: box.y0 + ((box.y1 - box.y0) - wh * s) / 2 - b.y0 * s };
  }

  const X = (x) => view.ox + x * view.s;
  const Y = (y) => view.oy + y * view.s;

  // section outline of a vessel: wall polygon (both sides) and interior
  function wallPath(R, side) {
    const p = new Path2D(), sg = side, w = R.wall, steps = 48;
    p.moveTo(X(sg * (R.r(0) + w)), Y(0));
    for (let k = 0; k <= steps; k++) { const y = R.H * k / steps; p.lineTo(X(sg * (R.r(y) + w)), Y(-(R.base + y))); }
    // rounded lip
    const top = -(R.base + R.H);
    p.quadraticCurveTo(X(sg * (R.rTop + w / 2)), Y(top - w * 0.9), X(sg * R.rTop), Y(top));
    for (let k = steps; k >= 0; k--) { const y = R.H * k / steps; p.lineTo(X(sg * R.r(y)), Y(-(R.base + y))); }
    p.lineTo(X(0), Y(-R.base));
    p.lineTo(X(0), Y(0));
    p.closePath();
    return p;
  }

  function hatchFill(path, color) {
    ctx.save();
    ctx.clip(path);
    ctx.strokeStyle = color; ctx.globalAlpha = 0.55; ctx.lineWidth = 0.8;
    ctx.beginPath();
    const sp = 4.2;
    for (let x = -H; x < W + H; x += sp) { ctx.moveTo(x, 0); ctx.lineTo(x + H, H); }
    ctx.stroke();
    ctx.restore();
  }

  function liquidPath(R, V, foamV, waves) {
    const lv = levelOf(R, V), half = R.r(lv), N = waves ? waves.length : 0;
    const p = new Path2D();
    const steps = 40;
    p.moveTo(X(-R.r(0)), Y(-R.base));
    for (let k = 0; k <= steps; k++) { const y = lv * k / steps; p.lineTo(X(-R.r(y)), Y(-(R.base + y))); }
    const surf = [];
    for (let i = 0; i < Math.max(2, N); i++) {
      const t = i / (Math.max(2, N) - 1), x = -half + 2 * half * t;
      surf.push([x, -(R.base + lv) - (N ? waves[i] : 0)]);
    }
    for (const [x, y] of surf) p.lineTo(X(x), Y(y));
    for (let k = steps; k >= 0; k--) { const y = lv * k / steps; p.lineTo(X(R.r(y)), Y(-(R.base + y))); }
    p.closePath();
    return { p, surf, lv };
  }

  function drawVessel(R, st, opts = {}) {
    const s = view.s;
    const V = st.V, lv = levelOf(R, V);
    // interior glass tint
    ctx.fillStyle = C.glass; ctx.globalAlpha = 0.5;
    const inner = new Path2D();
    inner.moveTo(X(-R.r(0)), Y(-R.base));
    for (let k = 0; k <= 48; k++) { const y = R.H * k / 48; inner.lineTo(X(-R.r(y)), Y(-(R.base + y))); }
    for (let k = 48; k >= 0; k--) { const y = R.H * k / 48; inner.lineTo(X(R.r(y)), Y(-(R.base + y))); }
    inner.closePath();
    ctx.fill(inner); ctx.globalAlpha = 1;

    // liquid
    if (V > 1) {
      const { p, surf } = liquidPath(R, V, st.foamV, opts.waves);
      ctx.fillStyle = C[R.liquid]; ctx.globalAlpha = R.liquid === 'cola' ? 0.92 : R.liquid === 'milk' ? 1 : 0.82;
      ctx.fill(p); ctx.globalAlpha = 1;
      // bubbles
      if (opts.bubbles) {
        ctx.strokeStyle = C.foam; ctx.lineWidth = 0.8; ctx.globalAlpha = 0.6;
        for (const b of opts.bubbles) { ctx.beginPath(); ctx.arc(X(b.x), Y(-(R.base + b.y)), Math.max(0.8, b.r * s), 0, Math.PI * 2); ctx.stroke(); }
        ctx.globalAlpha = 1;
      }
      // foam head
      if (st.foamV > 1) {
        const top = levelOf(R, V + st.foamV);
        if (top - lv > 0.15) {
          const fp = new Path2D();
          const steps = 16;
          for (let k = 0; k <= steps; k++) { const y = lv + (top - lv) * k / steps; fp[k ? 'lineTo' : 'moveTo'](X(-R.r(y)), Y(-(R.base + y))); }
          const half = R.r(top), n = Math.max(4, Math.round(half * 2 / 4));
          for (let i = 0; i < n; i++) {
            const x0 = -half + (2 * half) * i / n, x1 = -half + (2 * half) * (i + 1) / n;
            fp.quadraticCurveTo(X((x0 + x1) / 2), Y(-(R.base + top) - 1.6), X(x1), Y(-(R.base + top)));
          }
          for (let k = steps; k >= 0; k--) { const y = lv + (top - lv) * k / steps; fp.lineTo(X(R.r(y)), Y(-(R.base + y))); }
          fp.closePath();
          ctx.fillStyle = C.foam; ctx.fill(fp);
          ctx.strokeStyle = C.inkSoft; ctx.lineWidth = 0.6; ctx.globalAlpha = 0.5; ctx.stroke(fp); ctx.globalAlpha = 1;
        }
      }
      // surface line
      ctx.beginPath();
      surf.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](X(x), Y(y)));
      ctx.strokeStyle = C.ink; ctx.globalAlpha = 0.7; ctx.lineWidth = 1; ctx.stroke(); ctx.globalAlpha = 1;
    }

    // walls in section, hatched
    for (const side of [-1, 1]) {
      const wp = wallPath(R, side);
      ctx.fillStyle = C.paper; ctx.fill(wp);
      hatchFill(wp, C.hatch);
      ctx.strokeStyle = C.ink; ctx.lineWidth = 1; ctx.stroke(wp);
    }
    // the axis of the section, as on a drawing
    ctx.save();
    ctx.setLineDash([10, 3, 2, 3]); ctx.strokeStyle = C.inkSoft; ctx.globalAlpha = 0.45; ctx.lineWidth = 0.7;
    ctx.beginPath(); ctx.moveTo(X(0), Y(6)); ctx.lineTo(X(0), Y(-(R.base + R.H) - 8)); ctx.stroke();
    ctx.restore();
    // teacup handle
    if (R.handle) {
      const y0 = -(R.base + R.H * 0.82), y1 = -(R.base + R.H * 0.3), xr = R.r(R.H * 0.82) + R.wall;
      ctx.beginPath();
      ctx.moveTo(X(xr - 1), Y(y0));
      ctx.bezierCurveTo(X(xr + 22), Y(y0 - 4), X(xr + 20), Y(y1 + 6), X(R.r(R.H * 0.3) + R.wall - 1), Y(y1));
      ctx.moveTo(X(xr - 1), Y(y0 + 5));
      ctx.bezierCurveTo(X(xr + 15), Y(y0 + 2), X(xr + 13), Y(y1 + 2), X(R.r(R.H * 0.3) + R.wall - 1), Y(y1 - 4));
      ctx.strokeStyle = C.ink; ctx.lineWidth = 1; ctx.stroke();
    }

    // the line to pour to
    const ly = Y(-(R.base + R.line)), lr = R.r(R.line);
    ctx.strokeStyle = C.magenta; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(X(-lr - R.wall - 5), ly); ctx.lineTo(X(lr + R.wall + 5), ly); ctx.stroke();

    // result: a dimension between the line and the level, figures set like soundings
    if (opts.result) {
      const err = lv - R.line, xr = X(R.rMax + R.wall + (R.handle ? 26 : 8));
      const yl = Y(-(R.base + lv));
      const label = opts.spilled ? 'over the rim' : Math.abs(err) < 0.5 ? 'on the line' : `${Math.abs(err).toFixed(1)} mm ${err > 0 ? 'over' : 'under'}`;
      ctx.fillStyle = C.magenta;
      if (opts.small) {
        ctx.font = 'italic 13px Newsreader, Georgia, serif';
        const words = label.split(' '), cut = words.length > 2 ? words.length - 1 : 1;
        [words.slice(0, cut).join(' '), words.slice(cut).join(' ')].forEach((t, k) => {
          ctx.fillText(t, X(0) - ctx.measureText(t).width / 2, Y(0) + 26 + k * 15);
        });
        return;
      }
      ctx.strokeStyle = C.ink; ctx.fillStyle = C.ink; ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(X(R.r(lv) + R.wall + 3), yl); ctx.lineTo(xr + 6, yl);
      ctx.moveTo(X(lr + R.wall + 6), ly); ctx.lineTo(xr + 6, ly);
      ctx.stroke();
      if (Math.abs(ly - yl) > 9) {
        ctx.beginPath(); ctx.moveTo(xr, ly); ctx.lineTo(xr, yl); ctx.stroke();
        arrow(xr, yl, ly > yl ? -1 : 1); arrow(xr, ly, ly > yl ? 1 : -1);
      }
      ctx.font = `italic ${W < 761 ? 15 : 17}px Newsreader, Georgia, serif`;
      ctx.fillStyle = C.magenta;
      ctx.fillText(label, xr + 12, (ly + yl) / 2 + 6);
    }
  }

  function arrow(x, y, dir) {
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 3, y + dir * 7); ctx.lineTo(x + 3, y + dir * 7); ctx.closePath(); ctx.fill();
  }

  function ground(x0, x1) {
    const y = Y(0);
    ctx.strokeStyle = C.ink; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x0, y + 0.5); ctx.lineTo(x1, y + 0.5); ctx.stroke();
    // short ground hatching, as under a drawn surface
    ctx.save(); ctx.globalAlpha = 0.45; ctx.lineWidth = 0.7; ctx.beginPath();
    for (let x = x0 + 4; x < x1; x += 7) { ctx.moveTo(x, y + 1); ctx.lineTo(x - 6, y + 8); }
    ctx.stroke(); ctx.restore();
  }

  // pourers, drawn upright with the spout tip at the origin; units are mm
  const POURERS = {
    jug(c) {
      c.moveTo(0, 0);
      c.quadraticCurveTo(-9, 2, -17, 7);
      c.lineTo(-60, 7);
      c.bezierCurveTo(-66, 28, -78, 66, -62, 112);
      c.lineTo(-22, 112);
      c.bezierCurveTo(-6, 66, -12, 32, -18, 21);
      c.quadraticCurveTo(-11, 9, 0, 0);
      c.closePath();
      c.moveTo(-17, 7); c.quadraticCurveTo(-38, 11, -60, 7);
      c.moveTo(-61, 24); c.bezierCurveTo(-92, 22, -96, 74, -67, 92);
      c.moveTo(-63, 34); c.bezierCurveTo(-82, 34, -84, 68, -66, 80);
    },
    carton(c) {
      c.moveTo(0, 0); c.lineTo(-4, 14); c.lineTo(-4, 128); c.lineTo(-58, 128); c.lineTo(-58, 14);
      c.lineTo(-31, -6); c.lineTo(-11, 8); c.closePath();
      c.moveTo(-58, 14); c.lineTo(-4, 14);
      c.moveTo(-31, -6); c.lineTo(-31, -12); c.lineTo(-24, -12);
      c.moveTo(-58, 46); c.lineTo(-4, 46);
    },
    teapot(c) {
      c.moveTo(-26, 52); c.bezierCurveTo(-12, 46, -8, 22, 0, 0);
      c.lineTo(4, 3); c.bezierCurveTo(-2, 26, -6, 54, -24, 66);
      c.moveTo(-26, 52);
      c.ellipse(-64, 54, 40, 30, 0, -0.18, Math.PI * 2 - 0.62, true);
      c.moveTo(-84, 26); c.quadraticCurveTo(-64, 14, -44, 26);
      c.moveTo(-68, 18); c.quadraticCurveTo(-64, 10, -60, 18);
      c.moveTo(-102, 36); c.bezierCurveTo(-122, 36, -122, 72, -100, 72);
      c.moveTo(-88, 84); c.lineTo(-40, 84);
    },
    can(c) {
      c.moveTo(0, 0); c.lineTo(-4, 6); c.lineTo(-4, 112); c.quadraticCurveTo(-4, 118, -10, 118);
      c.lineTo(-50, 118); c.quadraticCurveTo(-56, 118, -56, 112); c.lineTo(-56, 6); c.lineTo(-52, 0); c.closePath();
      c.moveTo(-4, 10); c.lineTo(-56, 10);
      c.moveTo(-4, 106); c.lineTo(-56, 106);
      c.moveTo(-20, -1); c.lineTo(-34, -1);
    },
  };

  function drawPourer(st) {
    const R = st.R, ang = R.rest + st.a * (1.55 - R.rest);
    ctx.save();
    ctx.translate(X(st.spout.x), Y(st.spout.y));
    ctx.rotate(ang);
    ctx.scale(view.s, view.s);
    const p = new Path2D();
    POURERS[R.pourer](p);
    ctx.fillStyle = C.paper; ctx.fill(p, 'evenodd');
    ctx.strokeStyle = C.ink; ctx.lineWidth = 1 / view.s; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.stroke(p);
    ctx.restore();
  }

  function drawStream(st) {
    const R = st.R, ps = st.parts;
    ctx.strokeStyle = C[R.liquid]; ctx.lineCap = 'round';
    ctx.globalAlpha = R.liquid === 'milk' ? 1 : 0.9;
    for (let i = 1; i < ps.length; i++) {
      const a = ps[i - 1], b = ps[i];
      if (b.id !== a.id + 1) continue;
      const thin = Math.sqrt(b.v0 / Math.max(b.v0, Math.hypot(b.vx, b.vy)));
      ctx.lineWidth = Math.max(1, b.w * thin * view.s);
      ctx.beginPath(); ctx.moveTo(X(a.x), Y(a.y)); ctx.lineTo(X(b.x), Y(b.y)); ctx.stroke();
    }
    // a lone parcel still in the air
    if (ps.length === 1) { const p = ps[0]; ctx.fillStyle = C[R.liquid]; ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), p.w * view.s / 2, 0, 7); ctx.fill(); }
    if (R.liquid === 'milk') {
      // milk needs an edge to read against the paper
      ctx.globalAlpha = 0.5; ctx.strokeStyle = C.inkSoft; ctx.lineWidth = 0.6;
      for (let i = 1; i < ps.length; i++) {
        const a = ps[i - 1], b = ps[i];
        if (b.id !== a.id + 1) continue;
        const thin = Math.sqrt(b.v0 / Math.max(b.v0, Math.hypot(b.vx, b.vy))), w = Math.max(1, b.w * thin * view.s) / 2;
        ctx.beginPath(); ctx.moveTo(X(a.x) - w, Y(a.y)); ctx.lineTo(X(b.x) - w, Y(b.y)); ctx.moveTo(X(a.x) + w, Y(a.y)); ctx.lineTo(X(b.x) + w, Y(b.y)); ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = C[R.liquid];
    for (const d of st.drops) { ctx.globalAlpha = Math.min(1, d.life * 4); ctx.beginPath(); ctx.arc(X(d.x), Y(d.y), Math.max(0.8, d.r * view.s), 0, 7); ctx.fill(); }
    ctx.globalAlpha = 1;
    // spill down the outside and a puddle on the table
    if (st.spilled > 0) {
      const top = -(R.base + R.H);
      ctx.strokeStyle = C[R.liquid]; ctx.lineWidth = Math.max(1.5, 2 * view.s);
      ctx.beginPath(); ctx.moveTo(X(R.rTop + R.wall), Y(top));
      for (let k = 0; k <= 20; k++) { const y = R.H * (1 - k / 20); ctx.lineTo(X(R.r(y) + R.wall + 1), Y(-(R.base + y))); }
      ctx.lineTo(X(R.r(0) + R.wall + 1), Y(0)); ctx.stroke();
    }
    const pud = st.puddle + st.spilled;
    if (pud > 200) {
      const w = Math.min(60, 6 + Math.sqrt(pud) * 0.3);
      ctx.fillStyle = C[R.liquid]; ctx.globalAlpha = 0.6;
      ctx.beginPath(); ctx.ellipse(X(R.r(0) + R.wall + w * 0.6), Y(0) - 1, w * view.s * 0.6, Math.max(1.5, 1.4 * view.s), 0, 0, 7); ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  // the neatline: the same alternating border as the chart on the home page, graduated in centimeters
  function border() {
    const f = frame, g = W < 700 ? 4 : 6;
    ctx.lineWidth = 1; ctx.strokeStyle = C.ink; ctx.fillStyle = C.paper;
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.rect(f, f, W - 2 * f, H - 2 * f); ctx.fill('evenodd');
    ctx.strokeRect(f + 0.5, f + 0.5, W - 2 * f - 1, H - 2 * f - 1);
    ctx.strokeRect(f + g + 0.5, f + g + 0.5, W - 2 * (f + g) - 1, H - 2 * (f + g) - 1);
    ctx.fillStyle = C.ink;
    let seg = 10 * view.s; // one centimeter at the drawing's scale
    while (seg < 14) seg *= 2;
    const x0 = view.ox; // aligned with the glass axis
    let k = Math.floor((f + g - x0) / seg);
    for (;; k++) {
      const a = x0 + k * seg; if (a > W - f - g) break;
      if (k % 2) continue;
      const lo = Math.max(a, f + g), hi = Math.min(a + seg, W - f - g);
      if (hi > lo) { ctx.fillRect(lo, f + 1, hi - lo, g); ctx.fillRect(lo, H - f - 1 - g, hi - lo, g); }
    }
    const y0 = view.oy;
    k = Math.floor((f + g - y0) / seg);
    for (;; k++) {
      const a = y0 + k * seg; if (a > H - f - g) break;
      if (k % 2) continue;
      const lo = Math.max(a, f + g), hi = Math.min(a + seg, H - f - g);
      if (hi > lo) { ctx.fillRect(f + 1, lo, g, hi - lo); ctx.fillRect(W - f - 1 - g, lo, g, hi - lo); }
    }
  }

  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = C.paper; ctx.fillRect(0, 0, W, H);
    if (final) {
      // all five glasses on one shelf, each with its result
      const v0 = { ...view };
      let x = v0.ox;
      ground(Math.max(frame + 12, x - 30), Math.min(W - frame - 12, v0.ox + 2000));
      for (const r of results) {
        const R = r.R, half = R.rMax + R.wall;
        view = { s: v0.s, ox: x + half * v0.s, oy: v0.oy };
        drawVessel(R, { V: r.V, foamV: 0 }, { result: true, small: true, spilled: r.spilled });
        x += (2 * half + (R.handle ? 22 : 0) + v0.gap) * v0.s;
      }
      view = v0;
      border();
      return;
    }
    const st = S, R = st.R;
    const b = bounds(R);
    ground(Math.max(frame + 12, X(b.x0) - 20), Math.min(W - frame - 12, X(b.x1) + 20));
    drawStream(st);
    drawVessel(R, st, { waves: st.wave, bubbles: st.bubbles, result: st.done, spilled: st.spilled > 1000 });
    drawPourer(st);
    border();
  }

  /* ---------- loop ---------- */
  let last = performance.now(), acc = 0;
  function frameLoop(now) {
    acc += Math.min(0.05, (now - last) / 1000); last = now;
    if (S && !final) while (acc >= STEP) { step(STEP); acc -= STEP; }
    else acc = 0;
    sound.update();
    draw();
    requestAnimationFrame(frameLoop);
  }

  function init() { readColors(); layout(); draw(); }
  startGlass(0);
  readColors();
  document.fonts?.ready.then(init);
  let rz, lastW = innerWidth;
  addEventListener('resize', () => { if (innerWidth === lastW && W) { clearTimeout(rz); rz = setTimeout(layout, 150); return; } lastW = innerWidth; clearTimeout(rz); rz = setTimeout(init, 120); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', readColors);
  requestAnimationFrame(frameLoop);

  // for automated checks only
  window.__pour = { get state() { return S; }, ROUNDS, levelOf, press, release, finishGlass, results: () => results };
})();
