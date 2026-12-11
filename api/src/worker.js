// Backend for hanswxyz.github.io: anonymous notes, visitor countries, and a daily heart-rate figure.
// Runs as a Cloudflare Worker with one D1 database bound as DB. See ../SETUP.md.

import { adminPage } from './admin.js';

const MAX_BODY = 500;              // characters
const MAX_DRAWING = 200 * 1024;    // bytes of PNG
const NOTES_PER_HOUR = 5;          // per sender
const MIN_FILL_MS = 3000;          // faster than this looks like a bot
const BOT_UA = /bot|crawl|spider|slurp|preview|fetch|monitor|headless|lighthouse|python|curl|wget|httpclient/i;
const SPAM_WORDS = /\b(viagra|cialis|casino|betting|porn|escort|backlinks?|seo services|crypto ?(signals|pump)|forex|loan offer|whatsapp me)\b/i;
const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|ru|cn|xyz|top|io|co|info|biz)\b)/i;

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const cors = corsHeaders(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    try {
      return await route(req, env, ctx, url, cors);
    } catch (err) {
      console.error(err);
      return json({ error: 'Server error. Try again in a minute.' }, 500, cors);
    }
  },

  // Daily cleanup (cron in wrangler.toml).
  async scheduled(_event, env) {
    const keepFrom = dayKey(Date.now() - 2 * 864e5, env);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM visit_seen WHERE day < ?').bind(keepFrom),
      env.DB.prepare('DELETE FROM note_rate WHERE at < ?').bind(Date.now() - 864e5),
    ]);
  },
};

async function route(req, env, ctx, url, cors) {
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const m = req.method;

  if (p === '/' && m === 'GET') return new Response('ok\n', { headers: { 'content-type': 'text/plain' } });
  if (p === '/admin' && m === 'GET') {
    return new Response(adminPage, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'self'; img-src 'self' blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'",
      },
    });
  }

  // ---- public ----
  if (p === '/api/visit' && m === 'POST') return recordVisit(req, env, cors);
  if (p === '/api/visitors' && m === 'GET') return visitors(env, cors);
  if (p === '/api/notes' && m === 'POST') return createNote(req, env, cors);
  if (p === '/api/notes' && m === 'GET') return publicNotes(env, cors);
  let mm = p.match(/^\/api\/notes\/(\d+)\/drawing$/);
  if (mm && m === 'GET') return drawing(env, +mm[1], false);
  if (p === '/api/posts' && m === 'GET') return posts(env, ctx, cors);
  if (p === '/api/heart' && m === 'GET') return heartPublic(env, cors);
  if (p === '/api/heart' && m === 'POST') {
    if (!(await authorized(req, env.HEART_TOKEN))) return json({ error: 'Missing or wrong token.' }, 401, cors);
    return heartIngest(req, env, cors);
  }

  // ---- admin (same origin as /admin, bearer token) ----
  if (p.startsWith('/api/admin/')) {
    if (!(await authorized(req, env.ADMIN_TOKEN))) return json({ error: 'Missing or wrong admin token.' }, 401);
    if (p === '/api/admin/notes' && m === 'GET') return adminNotes(env, url.searchParams.get('status') || 'pending');
    mm = p.match(/^\/api\/admin\/notes\/(\d+)\/drawing$/);
    if (mm && m === 'GET') return drawing(env, +mm[1], true);
    mm = p.match(/^\/api\/admin\/notes\/(\d+)$/);
    if (mm && m === 'POST') return adminNoteAction(req, env, +mm[1]);
    if (p === '/api/admin/overview' && m === 'GET') return adminOverview(env);
    if (p === '/api/admin/settings' && m === 'POST') return adminSettings(req, env);
  }

  return json({ error: 'Not found.' }, 404, cors);
}

/* ------------------------------------------------------------------ helpers */

function corsHeaders(req, env) {
  const origin = req.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });
}

// YYYY-MM-DD in the configured time zone
function dayKey(ms, env) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: env.TIMEZONE || 'America/New_York',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(ms));
}

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

async function authorized(req, secret) {
  if (!secret) return false;
  const got = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  // compare hashes so the comparison takes the same time regardless of where they differ
  const [a, b] = await Promise.all([sha256('x' + got), sha256('x' + secret)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0 && got.length > 0;
}

async function readJson(req, limit) {
  const len = +(req.headers.get('content-length') || 0);
  if (len > limit) return null;
  const text = await req.text();
  if (text.length > limit) return null;
  try { return JSON.parse(text); } catch { return null; }
}

function ip(req) {
  return req.headers.get('CF-Connecting-IP') || '0.0.0.0';
}

async function getSetting(env, key, fallback) {
  const row = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first();
  return row ? row.value : fallback;
}

/* ------------------------------------------------------------------ visits */

async function recordVisit(req, env, cors) {
  const ua = req.headers.get('User-Agent') || '';
  if (!ua || BOT_UA.test(ua)) return new Response(null, { status: 204, headers: cors });
  let country = (req.cf && req.cf.country) || 'XX';
  if (!/^[A-Z]{2}$/.test(country) || country === 'T1') country = 'XX'; // T1 = Tor
  const day = dayKey(Date.now(), env);
  const hash = await sha256(`${env.HASH_SALT || ''}|${day}|${ip(req)}|${ua}`);
  const seen = await env.DB.prepare('INSERT OR IGNORE INTO visit_seen (day, hash) VALUES (?, ?)').bind(day, hash).run();
  if (seen.meta.changes === 1) {
    await env.DB.prepare(
      'INSERT INTO visits (day, country, n) VALUES (?, ?, 1) ON CONFLICT (day, country) DO UPDATE SET n = n + 1'
    ).bind(day, country).run();
  }
  return new Response(null, { status: 204, headers: cors });
}

async function visitors(env, cors) {
  const from = dayKey(Date.now() - 29 * 864e5, env);
  const { results } = await env.DB.prepare(
    "SELECT country, SUM(n) AS n FROM visits WHERE day >= ? AND country != 'XX' GROUP BY country ORDER BY n DESC"
  ).bind(from).all();
  const total = results.reduce((s, r) => s + r.n, 0);
  return json({ days: 30, total, countries: results.map((r) => r.country) }, 200, {
    ...cors, 'cache-control': 'public, max-age=1800',
  });
}

/* ------------------------------------------------------------------ notes */

function decodePng(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) return null;
  const b64 = dataUrl.slice('data:image/png;base64,'.length);
  if (b64.length > Math.ceil(MAX_DRAWING / 3) * 4) return null;
  let bin;
  try { bin = atob(b64); } catch { return null; }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 64 || sig.some((v, i) => bytes[i] !== v)) return null;
  return bytes;
}

async function createNote(req, env, cors) {
  const data = await readJson(req, 300 * 1024);
  if (!data) return json({ error: 'That note is too large or not valid.' }, 400, cors);

  // Honeypot: a hidden field people never see. Pretend it worked.
  if (data.website) return json({ ok: true }, 200, cors);

  const body = typeof data.body === 'string' ? data.body.trim().slice(0, MAX_BODY + 1) : '';
  if (body.length > MAX_BODY) return json({ error: `Keep the message under ${MAX_BODY} characters.` }, 400, cors);
  const png = data.drawing ? decodePng(data.drawing) : null;
  if (data.drawing && !png) return json({ error: 'The drawing could not be read. Clear it and try again.' }, 400, cors);
  if (!body && !png) return json({ error: 'Write a message or draw something first.' }, 400, cors);

  // Optional Turnstile check, only when a secret is configured
  if (env.TURNSTILE_SECRET) {
    const form = new FormData();
    form.append('secret', env.TURNSTILE_SECRET);
    form.append('response', String(data.turnstile || ''));
    form.append('remoteip', ip(req));
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
    const out = await r.json().catch(() => ({}));
    if (!out.success) return json({ error: 'The spam check failed. Reload the page and try again.' }, 400, cors);
  }

  // Rate limit per sender
  const now = Date.now();
  const key = await sha256(`${env.HASH_SALT || ''}|rate|${ip(req)}`);
  const recent = await env.DB.prepare('SELECT COUNT(*) AS c FROM note_rate WHERE key = ? AND at > ?').bind(key, now - 3600e3).first();
  if (recent.c >= NOTES_PER_HOUR) {
    return json({ error: 'Too many notes from your connection in the last hour. Try again later.' }, 429, cors);
  }

  // Spam heuristics. Flagged notes are kept under "spam" in the admin page, never shown publicly.
  let status = 'pending', reason = null;
  const ua = req.headers.get('User-Agent') || '';
  if (!ua || BOT_UA.test(ua)) { status = 'spam'; reason = 'automated client'; }
  else if (typeof data.elapsed !== 'number' || data.elapsed < MIN_FILL_MS) { status = 'spam'; reason = 'sent too fast'; }
  else if (LINK.test(body)) { status = 'spam'; reason = 'contains a link'; }
  else if (SPAM_WORDS.test(body)) { status = 'spam'; reason = 'spam keywords'; }
  else if (/(.)\1{14,}/.test(body)) { status = 'spam'; reason = 'repeated characters'; }

  const country = (req.cf && req.cf.country) || null;
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO notes (created_at, body, drawing, status, may_publish, country, spam_reason) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(now, body || null, png, status, data.mayPublish ? 1 : 0, country, reason),
    env.DB.prepare('INSERT INTO note_rate (key, at) VALUES (?, ?)').bind(key, now),
  ]);
  return json({ ok: true }, 200, cors);
}

async function publicNotes(env, cors) {
  const { results } = await env.DB.prepare(
    "SELECT id, created_at, body, drawing IS NOT NULL AS has_drawing FROM notes WHERE status = 'approved' AND may_publish = 1 ORDER BY created_at DESC LIMIT 40"
  ).all();
  const notes = results.map((r) => ({
    id: r.id,
    month: dayKey(r.created_at, env).slice(0, 7), // month only
    body: r.body,
    drawing: r.has_drawing ? `/api/notes/${r.id}/drawing` : null,
  }));
  return json({ notes }, 200, { ...cors, 'cache-control': 'public, max-age=300' });
}

async function drawing(env, id, admin) {
  const row = await env.DB.prepare('SELECT drawing, status, may_publish FROM notes WHERE id = ?').bind(id).first();
  if (!row || !row.drawing || (!admin && !(row.status === 'approved' && row.may_publish === 1))) {
    return new Response('Not found', { status: 404 });
  }
  return new Response(new Uint8Array(row.drawing), {
    headers: {
      'content-type': 'image/png',
      'cache-control': admin ? 'private, no-store' : 'public, max-age=86400',
      'x-content-type-options': 'nosniff',
      'access-control-allow-origin': '*',
    },
  });
}

async function adminNotes(env, status) {
  if (!['pending', 'approved', 'rejected', 'spam'].includes(status)) return json({ error: 'Unknown status.' }, 400);
  const { results } = await env.DB.prepare(
    'SELECT id, created_at, body, drawing IS NOT NULL AS has_drawing, status, may_publish, country, spam_reason FROM notes WHERE status = ? ORDER BY created_at DESC LIMIT 200'
  ).bind(status).all();
  return json({ notes: results });
}

async function adminNoteAction(req, env, id) {
  const data = await readJson(req, 1024);
  const action = data && data.action;
  if (action === 'delete') {
    await env.DB.prepare('DELETE FROM notes WHERE id = ?').bind(id).run();
    return json({ ok: true });
  }
  const to = { approve: 'approved', reject: 'rejected', pending: 'pending', spam: 'spam' }[action];
  if (!to) return json({ error: 'Unknown action.' }, 400);
  await env.DB.prepare('UPDATE notes SET status = ? WHERE id = ?').bind(to, id).run();
  return json({ ok: true });
}

/* ------------------------------------------------------------------ heart rate */

// Accepts either a single reading {bpm, at?} or a day summary {day, avg, n?, min?, max?}.
// Only daily totals are stored; the time of each reading is discarded.
async function heartIngest(req, env, cors) {
  const data = await readJson(req, 4096);
  if (!data) return json({ error: 'Send JSON like {"bpm": 72}.' }, 400, cors);
  const now = Date.now();
  const okBpm = (v) => typeof v === 'number' && isFinite(v) && v >= 25 && v <= 230;

  if (data.day !== undefined) {
    const day = String(data.day);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !okBpm(+data.avg)) return json({ error: 'Send {"day": "YYYY-MM-DD", "avg": 68}.' }, 400, cors);
    const n = Math.max(1, Math.round(+data.n || 1)), avg = +data.avg;
    await env.DB.prepare(
      'INSERT INTO heart_daily (day, sum, n, min, max, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (day) DO UPDATE SET sum = excluded.sum, n = excluded.n, min = excluded.min, max = excluded.max, updated_at = excluded.updated_at'
    ).bind(day, avg * n, n, okBpm(+data.min) ? +data.min : null, okBpm(+data.max) ? +data.max : null, now).run();
    return json({ ok: true, day });
  }

  const bpm = typeof data.bpm === 'string' ? parseFloat(data.bpm) : data.bpm;
  if (!okBpm(bpm)) return json({ error: 'bpm must be a number between 25 and 230.' }, 400, cors);
  let at = now;
  if (data.at) {
    const t = typeof data.at === 'number' ? data.at : Date.parse(data.at);
    if (isFinite(t) && t <= now + 5 * 60e3 && t > now - 14 * 864e5) at = t;
  }
  const day = dayKey(at, env);
  await env.DB.prepare(
    'INSERT INTO heart_daily (day, sum, n, min, max, updated_at) VALUES (?, ?, 1, ?, ?, ?) ON CONFLICT (day) DO UPDATE SET sum = sum + excluded.sum, n = n + 1, min = MIN(COALESCE(min, excluded.min), excluded.min), max = MAX(COALESCE(max, excluded.max), excluded.max), updated_at = excluded.updated_at'
  ).bind(day, bpm, bpm, bpm, now).run();
  return json({ ok: true, day });
}

// Public: the most recent *finished* day only, so the site never reflects what's happening now.
async function heartPublic(env, cors) {
  const headers = { ...cors, 'cache-control': 'public, max-age=1800' };
  if ((await getSetting(env, 'heart_enabled', '1')) !== '1') return json({ available: false }, 200, headers);
  const today = dayKey(Date.now(), env);
  const oldest = dayKey(Date.now() - 7 * 864e5, env);
  const minReadings = +(env.HEART_MIN_READINGS || 3);
  const row = await env.DB.prepare(
    'SELECT day, sum, n FROM heart_daily WHERE day < ? AND day >= ? AND n >= ? ORDER BY day DESC LIMIT 1'
  ).bind(today, oldest, minReadings).first();
  if (!row) return json({ available: false }, 200, headers);
  return json({ available: true, day: row.day, avg: Math.round(row.sum / row.n) }, 200, headers);
}

/* ------------------------------------------------------------------ admin overview */

async function adminOverview(env) {
  const from = dayKey(Date.now() - 29 * 864e5, env);
  const [countries, daily, heart, counts, enabled] = await Promise.all([
    env.DB.prepare('SELECT country, SUM(n) AS n FROM visits WHERE day >= ? GROUP BY country ORDER BY n DESC').bind(from).all(),
    env.DB.prepare('SELECT day, SUM(n) AS n FROM visits WHERE day >= ? GROUP BY day ORDER BY day').bind(from).all(),
    env.DB.prepare('SELECT day, ROUND(sum / n) AS avg, n, min, max FROM heart_daily ORDER BY day DESC LIMIT 14').all(),
    env.DB.prepare('SELECT status, COUNT(*) AS c FROM notes GROUP BY status').all(),
    getSetting(env, 'heart_enabled', '1'),
  ]);
  return json({
    countries: countries.results,
    daily: daily.results,
    heart: heart.results,
    heartEnabled: enabled === '1',
    noteCounts: Object.fromEntries(counts.results.map((r) => [r.status, r.c])),
  });
}

async function adminSettings(req, env) {
  const data = await readJson(req, 1024);
  if (!data || typeof data.heartEnabled !== 'boolean') return json({ error: 'Send {"heartEnabled": true|false}.' }, 400);
  await env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
    .bind('heart_enabled', data.heartEnabled ? '1' : '0').run();
  return json({ ok: true });
}

/* ------------------------------------------------------------------ Substack posts */

// Substack feeds don't allow cross-origin reads, so the Worker fetches the RSS feed and
// caches the parsed list in D1 for an hour.
const POSTS_TTL = 3600e3;

async function posts(env, ctx, cors) {
  const headers = { ...cors, 'cache-control': 'public, max-age=900' };
  if (!env.SUBSTACK_FEED) return json({ posts: [] }, 200, headers);
  const cached = await env.DB.prepare("SELECT value FROM settings WHERE key = 'posts_cache'").first();
  let entry = null;
  try { entry = cached && JSON.parse(cached.value); } catch {}
  const fresh = entry && entry.feed === env.SUBSTACK_FEED && Date.now() - entry.at < POSTS_TTL;
  if (fresh) return json({ posts: entry.posts }, 200, headers);

  const refresh = refreshPosts(env).catch((err) => { console.error('feed', err); return null; });
  if (entry && entry.feed === env.SUBSTACK_FEED) {
    // serve the stale copy right away and refresh in the background
    ctx.waitUntil(refresh);
    return json({ posts: entry.posts }, 200, headers);
  }
  const list = await refresh;
  return json({ posts: list || [] }, 200, headers);
}

async function refreshPosts(env) {
  const r = await fetch(env.SUBSTACK_FEED, {
    headers: { 'User-Agent': 'hanswxyz-site/1.0 (+https://hanswxyz.github.io)', Accept: 'application/rss+xml, application/xml' },
    redirect: 'follow',
  });
  const text = r.ok ? await r.text() : '';
  // If the feed doesn't exist yet (Substack redirects to an HTML profile), cache an empty list.
  const list = text.includes('<rss') ? parseRss(text).slice(0, 20) : [];
  await env.DB.prepare(
    "INSERT INTO settings (key, value) VALUES ('posts_cache', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value"
  ).bind(JSON.stringify({ feed: env.SUBSTACK_FEED, at: Date.now(), posts: list })).run();
  return list;
}

function parseRss(xml) {
  const out = [];
  const items = xml.match(/<item[\s>][\s\S]*?<\/item>/g) || [];
  for (const it of items) {
    const title = clean(tag(it, 'title'));
    const link = clean(tag(it, 'link'));
    const date = Date.parse(clean(tag(it, 'pubDate')));
    let excerpt = clean(tag(it, 'description'));
    if (!excerpt) excerpt = clean(tag(it, 'content:encoded'));
    if (excerpt.length > 220) excerpt = excerpt.slice(0, 220).replace(/\s+\S*$/, '') + '…';
    if (!title || !/^https:\/\//.test(link)) continue;
    out.push({ title, url: link, date: isFinite(date) ? new Date(date).toISOString().slice(0, 10) : null, excerpt });
  }
  return out;
}

function tag(xml, name) {
  const m = xml.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>'));
  return m ? m[1] : '';
}

function clean(s) {
  return s
    .replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}
