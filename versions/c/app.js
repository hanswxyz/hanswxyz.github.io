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

  /* ---------- the scan ---------- */
  const page = document.querySelector('[data-page]');
  const print = document.querySelector('[data-print]');
  const layer = document.querySelector('[data-ocr-layer]');
  const out = document.querySelector('[data-out]');
  const bar = page && page.querySelector('.scanbar');
  if (!page || !print || !layer || !out) return;
  const stat = {
    words: document.querySelector('[data-stat-words]'),
    flagged: document.querySelector('[data-stat-flagged]'),
    acc: document.querySelector('[data-stat-acc]'),
  };
  const rescanBtn = document.querySelector('[data-rescan]');
  const toggleBtn = document.querySelector('[data-toggle]');
  const hint = document.querySelector('[data-hint]');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coarse = matchMedia('(pointer: coarse)').matches;
  if (coarse) hint.textContent = 'Tap a word to see what the OCR engine read.';

  const blocks = [...print.querySelectorAll('[data-block]')];

  // split every text node in the page into word spans; misread words are already wrapped
  for (const blk of blocks) {
    for (const n of [...blk.childNodes]) {
      if (n.nodeType === 3) {
        const frag = document.createDocumentFragment();
        for (const part of n.textContent.split(/(\s+)/)) {
          if (!part) continue;
          if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(part)); continue; }
          const s = document.createElement('span');
          s.className = 'w'; s.textContent = part;
          frag.appendChild(s);
        }
        n.replaceWith(frag);
      } else if (n.nodeType === 1 && n.dataset.ocr) n.classList.add('w');
    }
  }

  const hash = (str) => { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; };
  // common OCR confusions, used to invent a plausible runner-up reading for each word
  const CONFUSIONS = [['rn', 'm'], ['cl', 'd'], ['m', 'rn'], ['e', 'c'], ['i', 'l'], ['l', 'I'], ['o', 'c'], ['h', 'b'], ['u', 'n'], ['a', 'o'], ['s', 'e'], ['n', 'h'], ['t', 'f']];
  function runnerUp(word) {
    const start = Math.floor(hash(word + '#') * CONFUSIONS.length);
    for (let j = 0; j < CONFUSIONS.length; j++) {
      const [a, b] = CONFUSIONS[(start + j) % CONFUSIONS.length];
      const i = word.indexOf(a);
      if (i >= 0) return word.slice(0, i) + b + word.slice(i + a.length);
    }
    return word + '.';
  }

  const words = [...print.querySelectorAll('.w')].map((el, i) => {
    const truth = el.textContent;
    const misread = el.dataset.ocr;
    let conf, cands;
    if (misread) {
      conf = +el.dataset.conf;
      const second = Math.max(8, 100 - conf - 6 - Math.floor(hash(truth) * 6));
      cands = [[misread, conf], [truth, second], [runnerUp(truth), Math.max(1, 100 - conf - second)]];
    } else {
      conf = truth.length < 3 ? 99 : 90 + Math.floor(hash(truth + i) * 10);
      cands = [[truth, conf], [runnerUp(truth), Math.max(1, 100 - conf - 1)]];
    }
    return { el, truth, read: misread || truth, conf, cands, flagged: !!misread, block: blocks.findIndex((b) => b.contains(el)) };
  });

  /* ---------- overlay elements ---------- */
  const blockEls = blocks.map(() => { const d = document.createElement('div'); d.className = 'ocr__block'; layer.appendChild(d); return d; });
  for (const w of words) {
    const box = document.createElement('div');
    box.className = 'ocr__box';
    if (w.flagged) {
      const lab = document.createElement('span');
      lab.className = 'ocr__label';
      box.appendChild(lab);
      w.label = lab;
    }
    layer.appendChild(box);
    w.box = box;
  }
  const pop = document.createElement('div');
  pop.className = 'pop'; pop.hidden = true;
  layer.appendChild(pop);

  // recognized-text panel: one span per word, blocks on their own lines
  let lastBlock = 0;
  for (const w of words) {
    if (w.block !== lastBlock) { out.appendChild(document.createElement('br')); out.appendChild(document.createElement('br')); lastBlock = w.block; }
    else if (out.childNodes.length) out.appendChild(document.createTextNode(' '));
    const s = document.createElement('span');
    s.className = 'o'; s.textContent = w.read; s.hidden = true;
    out.appendChild(s);
    w.out = s;
  }
  const caret = document.createElement('span');
  caret.className = 'caret';

  // offsets relative to the page (the ink filter makes the print its own offsetParent)
  function offsetIn(el) {
    let x = 0, y = 0;
    while (el && el !== page) { x += el.offsetLeft; y += el.offsetTop; el = el.offsetParent; }
    return { x, y };
  }
  function layout() {
    const pad = 2;
    words.forEach((w) => {
      const e = w.el, o = offsetIn(e);
      Object.assign(w.box.style, {
        left: o.x - pad + 'px', top: o.y - 1 + 'px',
        width: e.offsetWidth + pad * 2 + 'px', height: e.offsetHeight + 2 + 'px',
      });
    });
    blocks.forEach((b, i) => {
      const o = offsetIn(b);
      Object.assign(blockEls[i].style, {
        left: o.x - 8 + 'px', top: o.y - 6 + 'px',
        width: b.offsetWidth + 16 + 'px', height: b.offsetHeight + 12 + 'px',
      });
    });
  }

  /* ---------- stats ---------- */
  let shown = 0, flagged = 0, fixed = 0;
  function renderStats() {
    stat.words.textContent = shown ? shown : '–';
    stat.flagged.textContent = shown ? flagged : '–';
    stat.acc.textContent = shown ? ((100 * (shown - flagged + fixed)) / shown).toFixed(1) + '%' : '–';
  }

  /* ---------- the pass ---------- */
  let runId = 0;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function tween(ms, fn) {
    return new Promise((res) => {
      const t0 = performance.now();
      const tick = (now) => {
        const t = Math.min(1, (now - t0) / ms);
        fn(t);
        if (t < 1) requestAnimationFrame(tick); else res();
      };
      requestAnimationFrame(tick);
    });
  }

  function reset() {
    shown = flagged = fixed = 0;
    layer.classList.remove('is-settled', 'is-done');
    blockEls.forEach((b) => { b.style.opacity = 0; });
    for (const w of words) {
      w.box.classList.remove('is-in', 'is-flag', 'is-fixed', 'is-hot');
      if (w.label) w.label.textContent = '';
      w.out.hidden = true; w.out.className = 'o'; w.out.textContent = w.read;
    }
    caret.remove();
    pop.hidden = true;
    renderStats();
  }

  function showWord(w) {
    w.box.classList.add('is-in');
    w.out.hidden = false;
    w.out.after(caret);
    shown++;
    if (w.flagged) {
      flagged++;
      w.box.classList.add('is-flag');
      w.label.textContent = `${w.read} ${w.conf}`;
      w.out.classList.add('is-flag');
    }
  }
  function fixWord(w) {
    w.box.classList.remove('is-hot');
    w.box.classList.add('is-fixed');
    w.label.textContent = w.truth;
    w.out.textContent = w.truth;
    w.out.classList.remove('is-flag');
    w.out.classList.add('is-fixed');
    fixed++;
  }

  async function run() {
    const id = ++runId;
    const alive = () => id === runId;
    reset();
    page.classList.add('is-ready');
    if (reduce) {
      blockEls.forEach((b) => { b.style.opacity = 1; });
      words.forEach(showWord);
      layer.classList.add('is-settled');
      words.filter((w) => w.flagged).forEach(fixWord);
      layer.classList.add('is-done');
      caret.remove(); renderStats();
      return;
    }
    rescanBtn.disabled = true;
    bar.style.opacity = 1;
    await tween(1500, (t) => {
      const e = 1 - Math.pow(1 - t, 2);
      page.style.clipPath = `inset(0 0 ${(100 - e * 100).toFixed(2)}% 0)`;
      bar.style.top = `calc(${(e * 100).toFixed(2)}% - 11px)`;
    });
    page.style.clipPath = 'none';
    bar.style.opacity = 0;
    if (!alive()) return;

    for (const b of blockEls) { b.style.opacity = 1; await sleep(160); }
    await sleep(250);
    for (const w of words) {
      if (!alive()) return;
      showWord(w); renderStats();
      await sleep(w.flagged ? 140 : 34);
    }
    caret.remove();
    await sleep(650);
    if (!alive()) return;
    layer.classList.add('is-settled');
    blockEls.forEach((b) => { b.style.opacity = 0; });
    await sleep(400);
    for (const w of words.filter((x) => x.flagged)) {
      if (!alive()) return;
      w.box.classList.add('is-hot');
      await sleep(260);
      fixWord(w); renderStats();
      await sleep(320);
    }
    await sleep(900);
    if (alive()) layer.classList.add('is-done');
    rescanBtn.disabled = false;
  }

  /* ---------- inspecting a word ---------- */
  function esc(s) { return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
  let popFor = null;
  function showPop(w) {
    if (popFor) popFor.box.classList.remove('is-open');
    popFor = w; w.box.classList.add('is-open');
    const rows = w.cands.map(([t, c]) => `<tr><td>${esc(t)}</td><td>${c}</td></tr>`).join('');
    const note = w.flagged
      ? (w.box.classList.contains('is-fixed') ? `Not in the dictionary. Corrected to “${esc(w.truth)}”.` : 'Not in the dictionary.')
      : 'Matches the dictionary.';
    pop.innerHTML = `<table>${rows}</table><p>${note}</p>`;
    pop.hidden = false;
    const bx = w.box.offsetLeft, by = w.box.offsetTop + w.box.offsetHeight + 8;
    const maxX = layer.clientWidth - pop.offsetWidth - 4;
    pop.style.left = Math.max(4, Math.min(bx, maxX)) + 'px';
    pop.style.top = (by + pop.offsetHeight > layer.clientHeight + 40 ? w.box.offsetTop - pop.offsetHeight - 8 : by) + 'px';
  }
  function hidePop() { if (popFor) popFor.box.classList.remove('is-open'); pop.hidden = true; popFor = null; }
  for (const w of words) {
    w.box.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') showPop(w); });
    w.box.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hidePop(); });
    w.box.addEventListener('click', () => { if (popFor === w) hidePop(); else showPop(w); });
  }
  document.addEventListener('pointerdown', (e) => { if (popFor && !e.target.closest('.ocr__box')) hidePop(); });

  rescanBtn.addEventListener('click', () => { page.style.clipPath = 'inset(0 0 100% 0)'; run(); });
  toggleBtn.addEventListener('click', () => {
    const off = layer.classList.toggle('is-off');
    toggleBtn.textContent = off ? 'Show boxes' : 'Hide boxes';
    toggleBtn.setAttribute('aria-pressed', String(!off));
    if (off) hidePop();
  });

  let rt = 0;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(layout, 100); });

  const ready = Promise.race([document.fonts ? document.fonts.ready : Promise.resolve(), sleep(2000)]);
  ready.then(() => { layout(); run(); });
})();
