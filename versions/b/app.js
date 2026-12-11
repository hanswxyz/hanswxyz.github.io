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

  /* ---------- the print ---------- */
  const canvas = document.querySelector('[data-print]');
  const sheet = document.querySelector('.sheet');
  const statusEl = document.querySelector('[data-status]');
  const actionBtn = document.querySelector('[data-action]');
  if (!canvas) return;
  const gl = canvas.getContext('webgl', { antialias: false, premultipliedAlpha: false });
  if (!gl) { statusEl.textContent = ''; return; }

  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coarse = matchMedia('(pointer: coarse)').matches;
  const EXP_SCALE = 0.25, COAT_SCALE = 0.5;

  const VERT = `
    attribute vec2 aPos; varying vec2 vUv;
    void main() { vUv = vec2(aPos.x * .5 + .5, .5 - aPos.y * .5); gl_Position = vec4(aPos, 0., 1.); }`;
  const FRAG = `
    precision mediump float;
    varying vec2 vUv;
    uniform sampler2D uMask, uCoat, uExp;
    uniform float uAmb, uWash, uTime, uLightOn;
    uniform vec2 uRes, uLight;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
      return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), f.x), f.y);
    }
    void main() {
      vec2 uv = vUv;
      vec2 px = uv * uRes;
      float m = texture2D(uMask, uv).r;
      float coat = texture2D(uCoat, uv).r;
      float sun = .9 + .1 * (1. - uv.x * .6 - uv.y * .4);
      float e = (uAmb * sun + texture2D(uExp, uv).r * 1.5) * (1. - .97 * m);
      float n = noise(px / 140.) * .5 + noise(px / 31.) * .3 + noise(px / 7.) * .2;
      float d = 1. - exp(-2.3 * e * (.78 + .36 * n));

      vec3 paper = vec3(.925, .933, .918);
      vec3 sens = vec3(.80, .79, .50);
      vec3 bronze = vec3(.34, .38, .41);
      vec3 unwashed = mix(sens, bronze, smoothstep(0., .95, d));
      vec3 pmid = vec3(.20, .38, .62), pdeep = vec3(.035, .12, .30);
      vec3 washed = mix(paper, mix(pmid, pdeep, smoothstep(.25, 1., d)), smoothstep(0., .5, d));

      float front = uWash * 1.3 - .15 + (noise(vec2(uv.x * 5., uTime * .5)) - .5) * .09;
      float w = smoothstep(front, front - .06, uv.y);
      vec3 col = mix(unwashed, washed, w);
      float sheen = smoothstep(.05, 0., abs(uv.y - front + .03)) * step(.001, uWash) * step(uWash, .999);
      col += sheen * .07;

      col = mix(paper, col, coat);
      col *= .984 + .032 * hash(floor(px));
      vec2 lp = (uv - uLight) * uRes / min(uRes.x, uRes.y);
      col += vec3(1., .92, .7) * exp(-dot(lp, lp) / .01) * uLightOn * (1. - w) * .2;
      gl_FragColor = vec4(col, 1.);
    }`;

  function shader(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  let prog;
  try {
    prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  } catch (err) { statusEl.textContent = ''; return; }
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
  const U = {};
  ['uMask', 'uCoat', 'uExp', 'uAmb', 'uWash', 'uTime', 'uLightOn', 'uRes', 'uLight'].forEach((n) => { U[n] = gl.getUniformLocation(prog, n); });

  function texture(unit) {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  const tex = { mask: texture(0), coat: texture(1), exp: texture(2) };
  gl.uniform1i(U.uMask, 0); gl.uniform1i(U.uCoat, 1); gl.uniform1i(U.uExp, 2);
  function upload(unit, t, source) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }

  /* ---------- seeded randomness, so a print can be rebuilt on resize ---------- */
  let seed = (Math.random() * 2 ** 31) | 0;
  function mulberry(a) {
    return () => {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  let W = 0, H = 0, dpr = 1;
  const maskC = document.createElement('canvas');
  const coatC = document.createElement('canvas');
  const expC = document.createElement('canvas');
  const expG = expC.getContext('2d');

  /* Barnsley's fern: four affine maps chosen at random. Small changes to the
     coefficients change how the frond curls and how wide the leaflets sit. */
  function fern(g, rnd, ox, oy, height, angle, curl, n) {
    const c = 0.04 + curl;
    const maps = [
      [0.01, 0, 0, 0, 0.16, 0, 0],
      [0.85, 0.85, c, -c, 0.85, 0, 1.6],
      [0.07, 0.2, -0.26, 0.23, 0.22, 0, 1.6],
      [0.07, -0.15, 0.28, 0.26, 0.24, 0, 0.44],
    ];
    const k = height / 10, ca = Math.cos(angle), sa = Math.sin(angle);
    const dot = Math.max(1, 1.15 * dpr);
    let x = 0, y = 0;
    for (let i = 0; i < n; i++) {
      const r = rnd();
      const f = r < 0.01 ? maps[0] : r < 0.86 ? maps[1] : r < 0.93 ? maps[2] : maps[3];
      const nx = f[1] * x + f[2] * y + f[5];
      y = f[3] * x + f[4] * y + f[6];
      x = nx;
      if (i < 20) continue;
      const px = ox + (x * ca - y * sa) * k, py = oy - (x * sa + y * ca) * k;
      g.fillRect(px, py, dot, dot);
    }
  }

  function buildMask() {
    const rnd = mulberry(seed);
    maskC.width = Math.round(W * dpr); maskC.height = Math.round(H * dpr);
    const g = maskC.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, maskC.width, maskC.height);
    g.save(); g.scale(dpr, dpr);
    g.fillStyle = '#fff';
    const portrait = W < H * 0.9;
    const pts = Math.round(Math.min(260000, W * H * 0.32));

    // a large frond on the right, a smaller one crossing it
    if (portrait) {
      fern(g, rnd, W * (0.56 + rnd() * 0.06), H * 0.74, H * 0.66, 0.12 - rnd() * 0.2, (rnd() - 0.4) * 0.05, pts);
      fern(g, rnd, W * 0.8, H * 0.76, H * 0.3, -0.5 - rnd() * 0.3, (rnd() - 0.5) * 0.05, pts * 0.3);
    } else {
      fern(g, rnd, W * (0.7 + rnd() * 0.06), H * 1.02, H * 1.0, 0.18 - rnd() * 0.32, (rnd() - 0.4) * 0.05, pts);
      fern(g, rnd, W * (0.8 + rnd() * 0.05), H * 1.0, H * 0.5, 0.55 + rnd() * 0.25, (rnd() - 0.5) * 0.05, pts * 0.4);
    }

    // the name and the line under it
    const size = Math.min(W * (portrait ? 0.17 : 0.112), H * 0.21, 168);
    const x = W * 0.07, base = H * (portrait ? 0.8 : 0.85);
    g.textBaseline = 'alphabetic';
    g.font = `400 ${size}px "Libre Caslon Display", Georgia, serif`;
    g.fillText('Hans Wang', x, base);
    const sub = Math.max(14, size * 0.13);
    g.font = `italic 400 ${sub}px "Libre Caslon Text", Georgia, serif`;
    if (portrait) {
      g.fillText('Statistics and machine learning', x + size * 0.03, base + sub * 2.1);
      g.fillText('Carnegie Mellon University', x + size * 0.03, base + sub * 3.5);
    } else {
      g.fillText('Statistics and machine learning, Carnegie Mellon University', x + size * 0.03, base + sub * 2.1);
    }
    g.restore();
    upload(0, tex.mask, maskC);
  }

  /* The sensitizer is brushed on by hand, so the coated area has ragged, streaky edges. */
  function buildCoat() {
    const rnd = mulberry(seed ^ 0x9e3779b9);
    const w = Math.max(2, Math.round(W * COAT_SCALE)), h = Math.max(2, Math.round(H * COAT_SCALE));
    coatC.width = w; coatC.height = h;
    const g = coatC.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    const x0 = w * 0.025, x1 = w * 0.975, y0 = h * 0.03, y1 = h * 0.97;
    const strokes = Math.max(4, Math.round((y1 - y0) / (h > w ? 70 : 55)));
    const sh = (y1 - y0) / strokes;
    // one smooth random walk per side, so the bristle ends wander like a real brush edge
    const walk = (n) => { const a = []; let v = 0.5; for (let i = 0; i < n; i++) { v += (rnd() - 0.5) * 0.18; v = Math.min(1, Math.max(0, v)); a.push(v); } return a; };
    const rows = Math.ceil(y1 - y0) + 8;
    const wl = walk(rows), wr = walk(rows);
    const inL = x0 + w * 0.035, inR = x1 - w * 0.035;
    g.fillStyle = '#fff'; g.strokeStyle = '#fff'; g.lineCap = 'round';
    g.globalAlpha = 1;
    g.fillRect(inL + w * 0.02, y0, inR - inL - w * 0.04, y1 - y0);
    // three passes of bristles: where they overlap the coat is dense, at the tips it thins out
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < rows; i++) {
        const y = y0 - 4 + i;
        const outer = y < y0 + 6 || y > y1 - 6;
        if (outer && rnd() < 0.5) continue;
        g.globalAlpha = 0.45 + rnd() * 0.25;
        g.lineWidth = 0.7 + rnd() * 1.1;
        const k = 0.45 + pass * 0.35;
        const l = inL - w * 0.032 * k * (0.3 + wl[i] * 1.1) * (0.75 + rnd() * 0.5) * (rnd() < 0.06 ? 1.6 : 1);
        const r = inR + w * 0.032 * k * (0.3 + wr[i] * 1.1) * (0.75 + rnd() * 0.5) * (rnd() < 0.06 ? 1.6 : 1);
        g.beginPath(); g.moveTo(l, y); g.lineTo(inL + w * 0.03, y); g.stroke();
        g.beginPath(); g.moveTo(inR - w * 0.03, y); g.lineTo(r, y); g.stroke();
        if (outer) { g.beginPath(); g.moveTo(inL, y); g.lineTo(inR, y); g.stroke(); }
      }
    }
    // soften: the coat soaks into the paper a little
    const tmp = document.createElement('canvas'); tmp.width = w; tmp.height = h;
    const tg = tmp.getContext('2d'); tg.filter = 'blur(0.8px)'; tg.drawImage(coatC, 0, 0);
    g.globalAlpha = 1; g.filter = 'none'; g.clearRect(0, 0, w, h); g.drawImage(tmp, 0, 0);
    g.globalAlpha = 1;
    upload(1, tex.coat, coatC);
  }

  function clearExposure() {
    expC.width = Math.max(2, Math.round(W * EXP_SCALE)); expC.height = Math.max(2, Math.round(H * EXP_SCALE));
    expG.fillStyle = '#000'; expG.fillRect(0, 0, expC.width, expC.height);
    upload(2, tex.exp, expC);
  }

  function expose(x, y, strength) {
    const r = Math.min(W, H) * 0.11 * EXP_SCALE;
    const cx = x * EXP_SCALE, cy = y * EXP_SCALE;
    const grad = expG.createRadialGradient(cx, cy, 0, cx, cy, r);
    grad.addColorStop(0, `rgba(255,255,255,${strength})`);
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    expG.globalCompositeOperation = 'lighter';
    expG.fillStyle = grad;
    expG.fillRect(cx - r, cy - r, r * 2, r * 2);
    expG.globalCompositeOperation = 'source-over';
    expDirty = true;
  }

  /* ---------- state ---------- */
  const AMB_TARGET = 0.6;
  let phase = 'exposing', amb = 0, wash = 0, t0 = 0, lastInput = 0, expDirty = false;
  let light = { x: 0.5, y: 0.5, on: 0, target: 0, down: false };

  const copy = {
    exposing: coarse ? 'Drag a finger across the paper to expose it.' : 'Move the light across the paper to expose it.',
    washing: 'Washing the print.',
    done: 'Done. Every print gets a different fern.',
  };

  function setPhase(p) {
    phase = p;
    statusEl.textContent = copy[p];
    if (p === 'exposing') { actionBtn.textContent = 'Wash the print'; actionBtn.hidden = true; }
    if (p === 'washing') actionBtn.hidden = true;
    if (p === 'done') { actionBtn.textContent = 'Make another print'; actionBtn.hidden = false; }
  }

  function draw(now) {
    gl.viewport(0, 0, canvas.width, canvas.height);
    if (expDirty) { upload(2, tex.exp, expC); expDirty = false; }
    gl.uniform1f(U.uAmb, amb);
    gl.uniform1f(U.uWash, wash);
    gl.uniform1f(U.uTime, now / 1000);
    gl.uniform1f(U.uLightOn, light.on);
    gl.uniform2f(U.uRes, W, H);
    gl.uniform2f(U.uLight, light.x, light.y);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  let raf = 0, last = 0;
  function loop(now) {
    const dt = Math.min(50, now - (last || now)); last = now;
    if (!t0) t0 = now;
    light.on += (light.target - light.on) * Math.min(1, dt / 120);

    if (phase === 'exposing') {
      amb = Math.min(AMB_TARGET, amb + (dt / 1000) * (AMB_TARGET / 5.5));
      if (light.target > 0 && (light.down || !coarse)) expose(light.x * W, light.y * H, 0.05 * dt / 16);
      const elapsed = now - t0;
      if (elapsed > 1600 && actionBtn.hidden) actionBtn.hidden = false;
      if (elapsed > 7500 && now - lastInput > 4500) startWash();
    } else if (phase === 'washing') {
      wash = Math.min(1, wash + dt / 2600);
      if (wash >= 1) { setPhase('done'); light.target = 0; }
    }
    draw(now);
    const settling = phase === 'done' && light.on > 0.01;
    raf = (phase !== 'done' || settling) && !document.hidden ? requestAnimationFrame(loop) : 0;
  }
  function wake() { if (!raf && !reduce) { last = 0; raf = requestAnimationFrame(loop); } }

  function startWash() { if (phase === 'exposing') { setPhase('washing'); wash = 0; wake(); } }

  function newPrint() {
    seed = (Math.random() * 2 ** 31) | 0;
    buildMask(); buildCoat(); clearExposure();
    wash = 0; amb = 0; t0 = 0;
    if (reduce) { amb = AMB_TARGET; wash = 1; setPhase('done'); draw(0); return; }
    setPhase('exposing'); wake();
  }

  actionBtn.addEventListener('click', () => { if (phase === 'exposing') startWash(); else if (phase === 'done') newPrint(); });

  /* ---------- the light follows the pointer or a finger ---------- */
  function point(e) {
    const r = canvas.getBoundingClientRect();
    light.x = (e.clientX - r.left) / r.width; light.y = (e.clientY - r.top) / r.height;
  }
  canvas.addEventListener('pointermove', (e) => {
    if (phase !== 'exposing') return;
    point(e); lastInput = performance.now();
    if (e.pointerType === 'mouse' || light.down) light.target = 1;
  });
  canvas.addEventListener('pointerdown', (e) => {
    if (phase !== 'exposing') return;
    point(e); light.down = true; light.target = 1; lastInput = performance.now();
    if (e.pointerType !== 'mouse') expose(light.x * W, light.y * H, 0.5);
  });
  const lift = (e) => { light.down = false; if (e.pointerType !== 'mouse') light.target = 0; };
  canvas.addEventListener('pointerup', lift);
  canvas.addEventListener('pointercancel', lift);
  canvas.addEventListener('pointerleave', () => { light.target = 0; light.down = false; });

  /* ---------- size ---------- */
  function measure() {
    const r = canvas.getBoundingClientRect();
    W = Math.max(1, r.width); H = Math.max(1, r.height);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    buildMask(); buildCoat(); clearExposure();
  }

  const fontsReady = Promise.race([
    Promise.all([
      document.fonts.load('400 100px "Libre Caslon Display"'),
      document.fonts.load('italic 400 20px "Libre Caslon Text"'),
    ]),
    new Promise((res) => setTimeout(res, 2500)),
  ]);

  fontsReady.then(() => {
    sheet.classList.add('is-live');
    measure();
    if (reduce) { amb = AMB_TARGET; wash = 1; setPhase('done'); draw(0); }
    else { setPhase('exposing'); wake(); }

    let lastW = W, rt = 0;
    window.addEventListener('resize', () => {
      clearTimeout(rt);
      rt = setTimeout(() => {
        const r = canvas.getBoundingClientRect();
        if (Math.abs(r.width - lastW) < 2 && Math.abs(r.height - H) < 80) return; // ignore mobile URL-bar jitter
        lastW = r.width;
        measure();
        if (phase === 'done' || reduce) draw(0); else wake();
      }, 150);
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && phase !== 'done') wake(); });
  });
})();
