// The private admin page, served at /admin by the Worker.
// It asks for ADMIN_TOKEN once and keeps it in this browser tab's sessionStorage only.
// (Plain string, no template interpolation, so the inline script can't be affected by server data.)
export const adminPage = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Site admin</title>
<style>
  :root { --paper:#f6f8f7; --ink:#13324a; --soft:#4a6476; --rule:#d3dee3; --link:#1b5d8a; --magenta:#a8267c; --shoal:#e2edf1; color-scheme: light; }
  @media (prefers-color-scheme: dark) { :root { --paper:#0a1d2a; --ink:#d9e4ea; --soft:#93a9b6; --rule:#1d3a4d; --link:#8cc3e6; --magenta:#e389c6; --shoal:#0e2738; color-scheme: dark; } }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--paper); color: var(--ink); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 860px; margin: 0 auto; padding: 32px 20px 80px; }
  h1 { font: 400 28px/1.1 Georgia, serif; margin: 0 0 24px; }
  h2 { font: 400 20px/1.2 Georgia, serif; margin: 40px 0 12px; }
  button, select, input { font: inherit; color: inherit; }
  button { background: transparent; border: 1px solid var(--ink); padding: 6px 12px; cursor: pointer; }
  button:hover { background: var(--ink); color: var(--paper); }
  button.quiet { border-color: var(--rule); }
  input[type=password] { padding: 8px 10px; border: 1px solid var(--ink); background: transparent; width: min(360px, 100%); }
  .tabs { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 12px; }
  .tabs button[aria-pressed=true] { background: var(--ink); color: var(--paper); }
  .note { border-top: 1px solid var(--rule); padding: 16px 0; display: grid; gap: 10px; }
  .note:last-child { border-bottom: 1px solid var(--rule); }
  .meta { color: var(--soft); font-size: 13px; }
  .body { white-space: pre-wrap; font: 17px/1.5 Georgia, serif; }
  .note img { max-width: 360px; width: 100%; border: 1px solid var(--rule); background: #fbfcfb; }
  .actions { display: flex; gap: 6px; flex-wrap: wrap; }
  table { border-collapse: collapse; width: 100%; max-width: 480px; }
  td, th { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--rule); font-variant-numeric: tabular-nums; }
  th { font-weight: 500; color: var(--soft); }
  .bars { display: flex; align-items: flex-end; gap: 2px; height: 60px; max-width: 480px; }
  .bars span { flex: 1; background: var(--link); min-height: 1px; }
  .err { color: var(--magenta); }
  .empty { color: var(--soft); padding: 12px 0; }
</style>
</head>
<body>
<main>
  <h1>Site admin</h1>

  <form id="login" hidden>
    <p><label for="tok">Admin token</label></p>
    <p><input id="tok" type="password" autocomplete="current-password" required> <button>Sign in</button></p>
    <p class="err" id="login-err"></p>
  </form>

  <div id="app" hidden>
    <h2>Notes</h2>
    <div class="tabs" role="group" aria-label="Filter notes">
      <button data-status="pending" aria-pressed="true">Waiting</button>
      <button data-status="approved" aria-pressed="false">Approved</button>
      <button data-status="rejected" aria-pressed="false">Rejected</button>
      <button data-status="spam" aria-pressed="false">Spam</button>
    </div>
    <p class="meta">Approved notes appear on the site only if the sender allowed it.</p>
    <div id="notes"></div>

    <h2>Visitors, last 30 days</h2>
    <div class="bars" id="bars" aria-hidden="true"></div>
    <table><thead><tr><th>Country</th><th>Visitors</th></tr></thead><tbody id="countries"></tbody></table>

    <h2>Heart rate</h2>
    <p><label><input type="checkbox" id="heart-on"> Show yesterday's average on the site</label></p>
    <table><thead><tr><th>Day</th><th>Average</th><th>Readings</th><th>Range</th></tr></thead><tbody id="heart"></tbody></table>

    <p style="margin-top:40px"><button class="quiet" id="signout">Sign out</button></p>
  </div>
</main>
<script>
(function () {
  var token = sessionStorage.getItem('admin-token') || '';
  var status = 'pending';
  var regionName = (function () { try { var d = new Intl.DisplayNames(['en'], { type: 'region' }); return function (c) { try { return d.of(c); } catch (e) { return c; } }; } catch (e) { return function (c) { return c; }; } })();

  function api(path, opts) {
    opts = opts || {};
    opts.headers = Object.assign({ Authorization: 'Bearer ' + token }, opts.headers || {});
    return fetch(path, opts).then(function (r) {
      if (r.status === 401) { signOut('That token was not accepted.'); throw new Error('unauthorized'); }
      return r;
    });
  }
  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    return e;
  }
  function signOut(msg) {
    token = ''; sessionStorage.removeItem('admin-token');
    document.getElementById('app').hidden = true;
    document.getElementById('login').hidden = false;
    document.getElementById('login-err').textContent = msg || '';
  }

  function loadNotes() {
    var box = document.getElementById('notes');
    box.textContent = '';
    api('/api/admin/notes?status=' + status).then(function (r) { return r.json(); }).then(function (data) {
      if (!data.notes.length) { box.appendChild(el('p', { class: 'empty' }, 'No notes here.')); return; }
      data.notes.forEach(function (n) {
        var card = el('div', { class: 'note' });
        var when = new Date(n.created_at).toLocaleString();
        var meta = when + (n.country ? ', ' + regionName(n.country) : '') + (n.may_publish ? ', OK to post' : ', private only') + (n.spam_reason ? ', flagged: ' + n.spam_reason : '');
        card.appendChild(el('div', { class: 'meta' }, meta));
        if (n.body) card.appendChild(el('div', { class: 'body' }, n.body));
        if (n.has_drawing) {
          var img = el('img', { alt: 'Drawing' });
          api('/api/admin/notes/' + n.id + '/drawing').then(function (r) { return r.blob(); }).then(function (b) { img.src = URL.createObjectURL(b); });
          card.appendChild(img);
        }
        var actions = el('div', { class: 'actions' });
        var opts = { pending: ['approve', 'reject', 'spam'], approved: ['reject'], rejected: ['approve'], spam: ['pending'] }[status];
        var labels = { approve: 'Approve', reject: 'Reject', spam: 'Mark as spam', pending: 'Not spam' };
        opts.concat(['delete']).forEach(function (a) {
          var b = el('button', a === 'delete' ? { class: 'quiet' } : {}, a === 'delete' ? 'Delete' : labels[a]);
          b.onclick = function () {
            if (a === 'delete' && !confirm('Delete this note for good?')) return;
            api('/api/admin/notes/' + n.id, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: a }) }).then(loadNotes);
          };
          actions.appendChild(b);
        });
        card.appendChild(actions);
        box.appendChild(card);
      });
    });
  }

  function loadOverview() {
    api('/api/admin/overview').then(function (r) { return r.json(); }).then(function (d) {
      var tb = document.getElementById('countries'); tb.textContent = '';
      if (!d.countries.length) { var tr = el('tr'); tr.appendChild(el('td', { colspan: 2, class: 'empty' }, 'No visits recorded yet.')); tb.appendChild(tr); }
      d.countries.forEach(function (c) {
        var tr = el('tr');
        tr.appendChild(el('td', null, c.country === 'XX' ? 'Unknown' : regionName(c.country)));
        tr.appendChild(el('td', null, String(c.n)));
        tb.appendChild(tr);
      });
      var bars = document.getElementById('bars'); bars.textContent = '';
      var max = Math.max.apply(null, d.daily.map(function (x) { return x.n; }).concat([1]));
      d.daily.forEach(function (x) { var s = el('span', { title: x.day + ': ' + x.n }); s.style.height = (100 * x.n / max) + '%'; bars.appendChild(s); });

      document.getElementById('heart-on').checked = d.heartEnabled;
      var hb = document.getElementById('heart'); hb.textContent = '';
      if (!d.heart.length) { var tr2 = el('tr'); tr2.appendChild(el('td', { colspan: 4, class: 'empty' }, 'No readings yet.')); hb.appendChild(tr2); }
      d.heart.forEach(function (h) {
        var tr = el('tr');
        tr.appendChild(el('td', null, h.day));
        tr.appendChild(el('td', null, h.avg + ' bpm'));
        tr.appendChild(el('td', null, String(h.n)));
        tr.appendChild(el('td', null, h.min != null ? Math.round(h.min) + '–' + Math.round(h.max) : ''));
        hb.appendChild(tr);
      });
    });
  }

  document.getElementById('heart-on').onchange = function (e) {
    api('/api/admin/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ heartEnabled: e.target.checked }) });
  };
  document.querySelectorAll('[data-status]').forEach(function (b) {
    b.onclick = function () {
      status = b.getAttribute('data-status');
      document.querySelectorAll('[data-status]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
      loadNotes();
    };
  });
  document.getElementById('login').onsubmit = function (e) {
    e.preventDefault();
    token = document.getElementById('tok').value.trim();
    sessionStorage.setItem('admin-token', token);
    start();
  };
  document.getElementById('signout').onclick = function () { signOut(); };

  function start() {
    document.getElementById('login').hidden = true;
    document.getElementById('app').hidden = false;
    loadNotes(); loadOverview();
  }
  if (token) start(); else signOut();
})();
</script>
</body>
</html>`;
