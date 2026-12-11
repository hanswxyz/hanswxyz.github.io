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

  /* ---------- data ----------
     Class of 2024 counts as published on CMU's First Destination Outcomes dashboard (January 2025).
     The four outcome counts add up to 4,682; the dashboard's knowledge rate says 4,680 of 5,188.
     The 506 left over are shown as "Not reported". */
  const TOTAL = 5188;
  const OUTCOMES = [
    ['working', 'Working', 3635],
    ['cont', 'Continuing education', 656],
    ['seeking', 'Seeking', 308],
    ['other', 'Other', 83],
  ];
  const known = OUTCOMES.reduce((s, o) => s + o[2], 0);
  OUTCOMES.push(['unknown', 'Not reported', TOTAL - known]);
  const WORKING = 3635;

  const TOP = {
    industry: [
      ['Internet & software', 659], ['Higher education', 239], ['Electronic & computer hardware', 224],
      ['Investment banking', 131], ['Other industries', 102], ['Financial services', 96],
      ['Investment & portfolio management', 94], ['Information technology', 90], ['Management consulting', 85],
    ],
    title: [
      ['Software engineer', 484], ['Machine learning engineer', 82], ['Data scientist', 66],
      ['Product manager', 55], ['Software development engineer', 48], ['Research assistant', 38],
      ['Research scientist', 36], ['Backend software engineer', 34], ['Product designer', 30],
    ],
    employer: [
      ['Carnegie Mellon University', 130], ['Amazon', 92], ['Apple', 80], ['Self-employed', 75],
      ['Google', 57], ['Microsoft', 54], ['Meta', 52], ['TikTok', 42], ['Deloitte', 34],
    ],
  };
  const REST = { industry: 'All other industries', title: 'All other titles', employer: 'All other employers' };
  const NOTES = {
    outcome: 'Outcomes are known for 90.2% of the class.',
    industry: 'Industries of the 3,635 graduates who are working.',
    title: 'Job titles of the 3,635 graduates who are working.',
    employer: 'Employers of the 3,635 graduates who are working.',
  };

  const COLORS = { working: '#1f5d73', cont: '#6c8b56', seeking: '#c3964a', other: '#a5573b', unknown: '#b3c0bf' };

  /* ---------- dots ---------- */
  const field = document.querySelector('[data-field]');
  const canvas = document.querySelector('[data-canvas]');
  const labelsEl = document.querySelector('[data-labels]');
  const noteEl = document.querySelector('[data-note]');
  const tabs = [...document.querySelectorAll('[data-view]')];
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function mulberry(a) {
    return () => {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const rnd = mulberry(2024);

  const dots = [];
  for (const [key, , n] of OUTCOMES) for (let i = 0; i < n; i++) dots.push({ o: key, x: 0, y: 0, sx: 0, sy: 0, tx: 0, ty: 0, t0: 0, dur: 1, jitter: rnd() });
  // a fixed shuffle of the working graduates, so regrouping sends dots across the field
  const workingIdx = dots.map((d, i) => i).filter((i) => dots[i].o === 'working');
  for (let i = workingIdx.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [workingIdx[i], workingIdx[j]] = [workingIdx[j], workingIdx[i]]; }

  function groupsFor(view) {
    if (view === 'outcome') {
      const idx = {}; OUTCOMES.forEach(([k]) => { idx[k] = []; });
      dots.forEach((d, i) => idx[d.o].push(i));
      return OUTCOMES.map(([k, label, n]) => ({ label, n, pct: n / TOTAL, members: idx[k] }));
    }
    const groups = []; let at = 0;
    for (const [label, n] of TOP[view]) { groups.push({ label, n, pct: n / WORKING, members: workingIdx.slice(at, at + n) }); at += n; }
    groups.push({ label: REST[view], n: WORKING - at, pct: (WORKING - at) / WORKING, members: workingIdx.slice(at) });
    const others = dots.map((d, i) => i).filter((i) => dots[i].o !== 'working');
    groups.push({ label: 'Not working, or not reported', n: others.length, pct: null, members: others, muted: true });
    return groups;
  }

  /* ---------- layout ---------- */
  let W = 0, dpr = 1, s = 6, r = 2, labelW = 240, cols = 100, gap = 14, H = 0, stacked = false;
  let view = 'outcome', groups = [], layouts = {};
  let sprites = {};

  function makeSprites() {
    sprites = {};
    for (const [k, c] of Object.entries(COLORS)) {
      const size = Math.ceil((r * 2 + 2) * dpr);
      const cv = document.createElement('canvas'); cv.width = cv.height = size;
      const g = cv.getContext('2d');
      g.fillStyle = c; g.beginPath(); g.arc(size / 2, size / 2, r * dpr, 0, Math.PI * 2); g.fill();
      sprites[k] = cv;
    }
  }

  function measureLabel(text, count) {
    const li = document.createElement('li');
    li.className = 'field__label'; li.style.visibility = 'hidden';
    li.innerHTML = `${text}<b>${count}</b>`;
    labelsEl.appendChild(li);
    const h = li.offsetHeight; li.remove();
    return h;
  }

  function computeLayout(v) {
    const gs = groupsFor(v);
    let y = 0;
    for (const g of gs) {
      g.countText = countText(g);
      g.labelH = measureLabel(g.label, g.countText);
      const rows = Math.ceil(g.n / cols);
      if (stacked) {
        // narrow screens: label on its own line above the band
        g.labelTop = y;
        g.top = y + g.labelH + 4;
        g.h = rows * s;
        y = g.top + g.h + gap;
      } else {
        g.labelTop = g.top = y;
        g.h = Math.max(rows * s, g.labelH);
        y += g.h + gap;
      }
    }
    return { groups: gs, height: y - gap };
  }
  function countText(g) {
    const n = g.n.toLocaleString('en-US');
    return g.pct == null ? n : `${n} (${(g.pct * 100).toFixed(g.pct < 0.1 ? 1 : 0)}%)`;
  }

  function measure() {
    const rect = field.getBoundingClientRect();
    W = rect.width; dpr = Math.min(window.devicePixelRatio || 1, 2);
    const narrow = W < 640;
    stacked = narrow;
    field.classList.toggle('is-stacked', stacked);
    labelW = stacked ? 0 : (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--label-w')) * 16 || 240);
    s = narrow ? 5 : 6.5;
    r = narrow ? 1.7 : 2.3;
    gap = narrow ? 16 : 12;
    cols = Math.max(20, Math.floor((W - labelW) / s));
    layouts = {};
    H = 0;
    for (const v of ['outcome', 'industry', 'title', 'employer']) { layouts[v] = computeLayout(v); H = Math.max(H, layouts[v].height); }
    field.style.height = H + 'px';
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    makeSprites();
  }

  function targets(v, animate) {
    const L = layouts[v];
    groups = L.groups;
    const now = performance.now();
    for (const g of groups) {
      g.members.forEach((di, i) => {
        const d = dots[di];
        const col = i % cols, row = Math.floor(i / cols);
        const tx = labelW + col * s + s / 2, ty = g.top + row * s + s / 2;
        d.muted = !!g.muted;
        if (animate) {
          d.sx = d.x; d.sy = d.y; d.tx = tx; d.ty = ty;
          // later rows and a little randomness spread the move out
          d.t0 = now + (row / Math.max(1, groups.length * 4)) * 60 + d.jitter * 420;
          d.dur = 750 + d.jitter * 300;
        } else { d.x = d.sx = d.tx = tx; d.y = d.sy = d.ty = ty; d.t0 = 0; d.dur = 1; }
      });
    }
    renderLabels();
  }

  function renderLabels() {
    labelsEl.innerHTML = '';
    for (const g of groups) {
      const li = document.createElement('li');
      li.className = 'field__label';
      li.style.top = g.labelTop + 'px';
      li.innerHTML = `${escapeHtml(g.label)}<b>${g.countText}</b>`;
      if (g.muted) li.style.color = 'var(--ink-soft)';
      labelsEl.appendChild(li);
      g.li = li;
    }
    noteEl.textContent = NOTES[view];
  }
  function escapeHtml(t) { return t.replace(/&/g, '&amp;').replace(/</g, '&lt;'); }

  /* ---------- drawing ---------- */
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  let pointer = null, hover = null;
  function draw(now) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let moving = false;
    const R = 46, R2 = R * R;
    const size = sprites.working.width, half = size / 2;
    for (const d of dots) {
      if (d.t0) {
        const t = (now - d.t0) / d.dur;
        if (t >= 1) { d.x = d.tx; d.y = d.ty; d.t0 = 0; }
        else if (t > 0) {
          const e = ease(t);
          // curve the path a little so dots swirl rather than slide
          const bend = Math.sin(Math.PI * e) * (d.jitter - 0.5) * 60;
          d.x = d.sx + (d.tx - d.sx) * e + bend; d.y = d.sy + (d.ty - d.sy) * e;
          moving = true;
        } else moving = true;
      }
      let x = d.x, y = d.y;
      if (pointer) {
        const dx = x - pointer.x, dy = y - pointer.y, q = dx * dx + dy * dy;
        if (q < R2 && q > 0.01) { const f = (1 - Math.sqrt(q) / R) ** 2 * 14 / Math.sqrt(q); x += dx * f; y += dy * f; }
      }
      const dim = hover && hover.members !== undefined && !hover.set.has(d);
      ctx.globalAlpha = dim ? 0.22 : (d.muted ? 0.55 : 1);
      ctx.drawImage(sprites[d.o], x * dpr - half, y * dpr - half);
    }
    ctx.globalAlpha = 1;
    return moving;
  }

  let raf = 0;
  function loop(now) {
    const moving = draw(now);
    raf = (moving || pointer) ? requestAnimationFrame(loop) : 0;
  }
  function wake() { if (!raf) raf = requestAnimationFrame(loop); }

  /* ---------- views ---------- */
  function setView(v, animate) {
    view = v;
    tabs.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === v)));
    targets(v, animate && !reduce);
    hover = null;
    wake();
  }
  tabs.forEach((b) => b.addEventListener('click', () => { stopAuto(); setView(b.dataset.view, true); }));

  // cycle through the groupings until the visitor takes over
  const ORDER = ['outcome', 'industry', 'title', 'employer'];
  let autoTimer = 0;
  function stopAuto() { clearInterval(autoTimer); autoTimer = 0; }
  function startAuto() {
    if (reduce) return;
    autoTimer = setInterval(() => {
      if (document.hidden) return;
      const r = field.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) return;
      setView(ORDER[(ORDER.indexOf(view) + 1) % ORDER.length], true);
    }, 6000);
  }

  /* ---------- pointer: dots part around the cursor; hovering a row highlights it ---------- */
  function local(e) { const b = canvas.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; }
  canvas.addEventListener('pointermove', (e) => {
    pointer = local(e);
    const g = groups.find((gr) => pointer.y >= gr.labelTop - gap / 2 && pointer.y < gr.top + gr.h + gap / 2);
    if (g !== (hover && hover.g)) {
      groups.forEach((gr) => gr.li && gr.li.classList.toggle('is-dim', !!g && gr !== g));
      hover = g ? { g, members: g.members, set: new Set(g.members.map((i) => dots[i])) } : null;
    }
    wake();
  });
  canvas.addEventListener('pointerleave', () => {
    pointer = null; hover = null;
    groups.forEach((gr) => gr.li && gr.li.classList.remove('is-dim'));
    wake();
  });
  canvas.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') stopAuto(); });

  /* ---------- start ---------- */
  function start() {
    measure();
    if (reduce) { setView('outcome', false); draw(0); return; }
    // begin as a loose cloud, then settle into groups
    for (const d of dots) {
      const a = rnd() * Math.PI * 2, rad = Math.sqrt(rnd()) * Math.min(W, H) * 0.42;
      d.x = labelW + (W - labelW) / 2 + Math.cos(a) * rad * 1.4;
      d.y = H / 2 + Math.sin(a) * rad * 0.8;
    }
    setView('outcome', true);
    startAuto();
  }

  let lastW = 0, rt = 0;
  window.addEventListener('resize', () => {
    clearTimeout(rt);
    rt = setTimeout(() => {
      if (Math.abs(field.getBoundingClientRect().width - lastW) < 2) return;
      lastW = field.getBoundingClientRect().width;
      measure(); targets(view, false); draw(performance.now());
    }, 150);
  });

  const ready = Promise.race([document.fonts ? document.fonts.ready : Promise.resolve(), new Promise((r) => setTimeout(r, 1500))]);
  ready.then(() => { lastW = field.getBoundingClientRect().width; start(); });
})();
