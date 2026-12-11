// Features that need the backend (api/ folder): visitor countries, heart rate light,
// Substack posts, and anonymous notes. With no api-base set, this file does nothing.
(() => {
  'use strict';
  const meta = (n) => (document.querySelector(`meta[name="${n}"]`) || {}).content || '';
  let API = meta('api-base').replace(/\/+$/, '');
  // For local testing only: index.html?api=http://localhost:8787 on localhost
  const override = new URLSearchParams(location.search).get('api');
  if (override && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) API = override.replace(/\/+$/, '');
  if (!API) return;

  const get = (path) => fetch(API + path, { credentials: 'omit' }).then((r) => (r.ok ? r.json() : Promise.reject(r.status)));
  const $ = (s) => document.querySelector(s);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- count this visit (country only; skipped if the browser asks not to be tracked) ---------- */
  if (!(navigator.globalPrivacyControl || navigator.doNotTrack === '1')) {
    try { navigator.sendBeacon(API + '/api/visit'); } catch (e) {}
  }

  /* ---------- "visitors from" note in the chart title ---------- */
  const THE = new Set(['US', 'GB', 'NL', 'AE', 'PH', 'DO', 'BS', 'GM', 'KY', 'MV', 'MH', 'SB', 'VA', 'CD', 'CG', 'CF', 'KM', 'CZ']);
  let names;
  try { names = new Intl.DisplayNames(['en'], { type: 'region' }); } catch (e) { names = null; }
  const country = (c) => {
    let n = c;
    try { n = names ? names.of(c) : c; } catch (e) {}
    if (c === 'CZ') return 'Czechia';
    return THE.has(c) ? 'the ' + n : n;
  };
  const list = (xs) => (xs.length < 3 ? xs.join(' and ') : xs.slice(0, -1).join(', ') + ', and ' + xs[xs.length - 1]);

  get('/api/visitors').then((d) => {
    const cs = d.countries || [];
    if (!cs.length) return;
    const el = $('[data-visitors]');
    el.textContent = cs.length <= 3
      ? `Visitors in the last ${d.days} days came from ${list(cs.map(country))}.`
      : `Visitors in the last ${d.days} days came from ${cs.length} countries, most often ${list(cs.slice(0, 3).map(country))}.`;
    el.hidden = false;
    window.dispatchEvent(new Event('chart:relayout'));
  }).catch(() => {});

  /* ---------- heart rate: a light that flashes at yesterday's average ---------- */
  get('/api/heart').then((d) => {
    if (!d.available) return;
    const period = 60 / d.avg;
    const light = $('[data-light]');
    $('[data-light-label]').textContent = `Fl ${period.toFixed(1)}s`;
    light.style.setProperty('--period', period.toFixed(3) + 's');

    const today = new Date();
    const y = new Date(today); y.setDate(today.getDate() - 1);
    const iso = (dt) => dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
    const when = d.day === iso(y) ? 'yesterday' : new Date(d.day + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long' });
    const note = $('[data-heart-note]');
    note.textContent = `The light flashes at my average heart rate from ${when}: ${d.avg} bpm.`;
    note.hidden = false;
    window.dispatchEvent(new Event('chart:relayout'));

    const place = (p) => {
      if (!p) return;
      light.style.left = p.x + 'px';
      light.style.top = p.y + 'px';
      // keep the label inside the chart frame
      light.classList.toggle('is-left', p.x > light.parentElement.clientWidth - 140);
      light.hidden = false;
      light.classList.toggle('is-still', reduce);
    };
    place(window.__chartPeak);
    window.addEventListener('chart:peak', (e) => place(e.detail));
  }).catch(() => {});

  /* ---------- Substack posts ---------- */
  get('/api/posts').then((d) => {
    const posts = d.posts || [];
    if (!posts.length) return;
    const ol = $('[data-posts]');
    for (const p of posts.slice(0, 8)) {
      const li = document.createElement('li');
      li.className = 'post';
      const time = document.createElement('time');
      time.className = 'post__date';
      if (p.date) {
        time.dateTime = p.date;
        time.textContent = new Date(p.date + 'T12:00:00').toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
      }
      const h = document.createElement('h3');
      const a = document.createElement('a');
      a.href = p.url; a.rel = 'noopener'; a.textContent = p.title;
      h.appendChild(a);
      li.append(time, h);
      if (p.excerpt) {
        const ex = document.createElement('p');
        ex.className = 'post__excerpt';
        ex.textContent = p.excerpt;
        li.appendChild(ex);
      }
      ol.appendChild(li);
    }
    try {
      const u = new URL(posts[0].url);
      $('[data-substack]').href = u.origin;
    } catch (e) {}
    $('#writing').hidden = false;
    $('[data-writing-link]').hidden = false;
  }).catch(() => {});

  /* ---------- approved notes from visitors ---------- */
  get('/api/notes').then((d) => {
    const notes = d.notes || [];
    if (!notes.length) return;
    const box = $('[data-notes]');
    for (const n of notes) {
      const fig = document.createElement('figure');
      fig.className = 'vnote';
      if (n.drawing) {
        const img = document.createElement('img');
        img.src = API + n.drawing;
        img.alt = n.body ? 'Drawing sent with the note below' : 'Drawing sent by a visitor';
        img.loading = 'lazy';
        img.width = 720; img.height = 420;
        fig.appendChild(img);
      }
      if (n.body) {
        const q = document.createElement('blockquote');
        q.textContent = n.body;
        fig.appendChild(q);
      }
      const cap = document.createElement('figcaption');
      cap.textContent = new Date(n.month + '-15T12:00:00').toLocaleDateString('en-US', { year: 'numeric', month: 'long' });
      fig.appendChild(cap);
      box.appendChild(fig);
    }
    $('#notes').hidden = false;
  }).catch(() => {});

  /* ---------- note form with drawing pad ---------- */
  const form = $('[data-note-form]');
  if (!form) return;
  form.hidden = false;
  const started = Date.now();
  const status = form.querySelector('[data-status]');
  const body = form.querySelector('textarea');
  const count = form.querySelector('[data-count]');
  body.addEventListener('input', () => { count.textContent = body.value.length; });

  const pad = form.querySelector('[data-pad]');
  const pctx = pad.getContext('2d');
  const PAPER = '#fbfcfb', INK = '#13324a';
  let inked = false, drawing = false, last = null, mid = null;
  function clearPad() {
    pctx.fillStyle = PAPER; pctx.fillRect(0, 0, pad.width, pad.height);
    inked = false;
  }
  clearPad();
  const pos = (e) => {
    const r = pad.getBoundingClientRect();
    return { x: (e.clientX - r.left) * pad.width / r.width, y: (e.clientY - r.top) * pad.height / r.height };
  };
  pad.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    pad.setPointerCapture(e.pointerId);
    drawing = true; last = mid = pos(e);
    pctx.fillStyle = INK; pctx.beginPath(); pctx.arc(last.x, last.y, 2, 0, Math.PI * 2); pctx.fill();
    inked = true;
  });
  pad.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    const p = pos(e);
    const m = { x: (last.x + p.x) / 2, y: (last.y + p.y) / 2 };
    pctx.strokeStyle = INK; pctx.lineWidth = 4; pctx.lineCap = 'round'; pctx.lineJoin = 'round';
    pctx.beginPath(); pctx.moveTo(mid.x, mid.y); pctx.quadraticCurveTo(last.x, last.y, m.x, m.y); pctx.stroke();
    last = p; mid = m;
  });
  const end = () => { drawing = false; };
  pad.addEventListener('pointerup', end);
  pad.addEventListener('pointercancel', end);
  form.querySelector('[data-clear]').addEventListener('click', clearPad);

  // Optional Turnstile widget
  let turnstileId = null;
  const siteKey = meta('turnstile-sitekey');
  if (siteKey) {
    window.onTurnstileLoad = () => { turnstileId = window.turnstile.render(form.querySelector('[data-turnstile]'), { sitekey: siteKey }); };
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstileLoad';
    s.async = true; document.head.appendChild(s);
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = body.value.trim();
    if (!text && !inked) { status.textContent = 'Write a message or draw something first.'; return; }
    const png = inked ? pad.toDataURL('image/png') : null;
    if (png && png.length > 270000) { status.textContent = 'The drawing is too detailed to send. Clear some of it and try again.'; return; }
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true; status.textContent = 'Sending…';
    try {
      const r = await fetch(API + '/api/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'omit',
        body: JSON.stringify({
          body: text,
          drawing: png,
          mayPublish: form.mayPublish.checked,
          website: form.website.value,
          elapsed: Date.now() - started,
          turnstile: turnstileId !== null && window.turnstile ? window.turnstile.getResponse(turnstileId) : undefined,
        }),
      });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(out.error || 'Could not send the note. Try again in a minute.');
      form.reset(); count.textContent = '0'; clearPad();
      if (turnstileId !== null && window.turnstile) window.turnstile.reset(turnstileId);
      status.textContent = 'Sent. Thanks for the note.';
    } catch (err) {
      status.textContent = err instanceof TypeError ? 'Could not send the note. Check your connection and try again.' : err.message;
    } finally {
      btn.disabled = false;
    }
  });
})();
