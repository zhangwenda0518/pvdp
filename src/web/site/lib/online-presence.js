/* Plant Virus DB — anonymous "online now" presence counter.
 *
 * Each browser tab keeps one random token in sessionStorage (no cookies, no
 * IPs, no personal data) and posts it to /api/online/ping at most once every
 * 45 s while the tab is visible. GET /api/online returns how many distinct
 * tokens were active in the last 90 s (see src/web/api_gateway/online.py).
 * The footer number is any element with [data-pvdb-online]; when the API is
 * unavailable the value simply stays as the em dash.
 */
(function () {
  'use strict';
  if (window.__pvdbOnlinePresence) return;
  window.__pvdbOnlinePresence = true;
  try { if (window.self !== window.top) return; } catch (e) { return; }
  try {
    var conn = navigator.connection || {};
    if (conn.saveData) return;
  } catch (e) {}

  var KEY = 'pvdb_presence_id';
  var INTERVAL_MS = 45000; /* < server 90 s window so a visible tab never drops out */
  var TOKEN_RE = /^[A-Za-z0-9_-]{8,64}$/;

  function randomToken() {
    try {
      var a = new Uint8Array(12);
      (window.crypto || window.msCrypto).getRandomValues(a);
      var s = '';
      for (var i = 0; i < a.length; i++) s += ('0' + a[i].toString(16)).slice(-2);
      return s;
    } catch (e) {
      return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    }
  }

  var token = null;
  try {
    token = sessionStorage.getItem(KEY);
    if (!token || !TOKEN_RE.test(token)) {
      token = randomToken();
      sessionStorage.setItem(KEY, token);
    }
  } catch (e) {
    token = randomToken();
  }

  function render(n) {
    var els = document.querySelectorAll('[data-pvdb-online]');
    var text = (typeof n === 'number' && isFinite(n) && n >= 0) ? String(n) : '\u2014';
    for (var i = 0; i < els.length; i++) els[i].textContent = text;
  }

  function ping() {
    if (document.hidden || !token) return;
    try {
      var body = JSON.stringify({ id: token });
      if (navigator.sendBeacon) {
        var blob = new Blob([body], { type: 'application/json' });
        if (navigator.sendBeacon('/api/online/ping', blob)) return;
      }
      fetch('/api/online/ping', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: body,
        keepalive: true,
        cache: 'no-store'
      }).catch(function () {});
    } catch (e) {}
  }

  function refresh() {
    if (document.hidden) return;
    fetch('/api/online', { cache: 'no-store', headers: { 'Accept': 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (d && typeof d.online === 'number') render(d.online);
      })
      .catch(function () {});
  }

  function tick() { ping(); refresh(); }

  tick();
  setInterval(tick, INTERVAL_MS);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) tick();
  });
  window.addEventListener('pageshow', function (e) {
    if (e.persisted) tick();
  });
})();
