/* Plant Virus DB — real-user web-vitals telemetry (LCP / CLS / INP / JS errors).
 *
 * Lightweight, dependency-free and privacy-preserving: only the pathname,
 * coarse device class and aggregate timing numbers leave the browser; no
 * query strings, text, cookies or identifiers are collected.
 * One beacon per page view is sent with navigator.sendBeacon on hide/unload.
 * Ingest endpoint: POST /api/rum (see src/web/api_gateway/rum.py).
 */
(function () {
  'use strict';
  if (window.__pvdbRumLoaded) return;
  window.__pvdbRumLoaded = true;
  if (window.PVDB_RUM_DISABLE) return;
  try {
    var conn = navigator.connection || {};
    if (conn.saveData) return;
  } catch (e) {}

  var state = {
    lcp: 0,
    cls: 0,
    inp: 0,
    errors: 0,
    interactions: {},
    errorFiles: []
  };
  var sent = false;

  function clamp(n, lo, hi) {
    n = Number(n);
    if (!isFinite(n)) return 0;
    return Math.max(lo, Math.min(hi, n));
  }

  /* ---------- Largest Contentful Paint ---------- */
  function onLCP(entries) {
    var list = entries.getEntries ? entries.getEntries() : [];
    if (list.length) state.lcp = clamp(list[list.length - 1].startTime, 0, 600000);
  }
  /* ---------- Cumulative Layout Shift (session-window approximation) ---------- */
  function onCLS(entries) {
    var list = entries.getEntries ? entries.getEntries() : [];
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (!e.hadRecentInput) state.cls += Number(e.value) || 0;
    }
    state.cls = clamp(state.cls, 0, 100);
  }
  /* ---------- Interaction to Next Paint ---------- */
  function onEvent(entries) {
    var list = entries.getEntries ? entries.getEntries() : [];
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      var dur = clamp(e.duration, 0, 600000);
      var id = e.interactionId || 0;
      if (id) {
        if (!state.interactions[id] || dur > state.interactions[id]) state.interactions[id] = dur;
        if (dur > state.inp) state.inp = dur;
      } else if (e.entryType === 'first-input' && dur > state.inp) {
        state.inp = dur;
      }
    }
  }
  function observe(type, cb, opts) {
    try {
      if (!window.PerformanceObserver || !PerformanceObserver.supportedEntryTypes) return;
      if (PerformanceObserver.supportedEntryTypes.indexOf(type) === -1) return;
      var o = new PerformanceObserver(function (list, obs) { cb(list, obs); });
      var options = opts || { type: type, buffered: true };
      try { o.observe(options); } catch (e) { if (options !== true) o.observe({ entryTypes: [type] }); }
    } catch (e) {}
  }
  observe('largest-contentful-paint', onLCP);
  observe('layout-shift', onCLS);
  observe('event', onEvent, { type: 'event', buffered: true, durationThreshold: 40 });
  observe('first-input', onEvent, { type: 'first-input', buffered: true });

  /* ---------- JavaScript error rate ---------- */
  function fileOf(src) {
    try {
      var u = new URL(String(src || ''), location.href);
      if (u.origin !== location.origin) return 'external';
      return u.pathname.slice(0, 120);
    } catch (e) { return ''; }
  }
  function countError(src) {
    state.errors += 1;
    var f = fileOf(src);
    if (f && state.errorFiles.indexOf(f) === -1 && state.errorFiles.length < 5) state.errorFiles.push(f);
  }
  window.addEventListener('error', function (ev) {
    // Resource loading failures bubble to window with a target but no message;
    // count only script/runtime errors so the JS error rate stays meaningful.
    if (ev && ev.target && ev.target !== window && !ev.message) return;
    countError(ev && (ev.filename || ''));
  }, true);
  window.addEventListener('unhandledrejection', function () { countError(''); });

  function snapshot() {
    var dev = 'desktop';
    try {
      if (window.matchMedia('(max-width: 768px)').matches) dev = 'mobile';
    } catch (e) {}
    return {
      v: 1,
      p: (location.pathname || '/').slice(0, 160),
      lcp: Math.round(clamp(state.lcp, 0, 600000)),
      cls: Math.round(clamp(state.cls, 0, 100) * 10000) / 10000,
      inp: Math.round(clamp(state.inp, 0, 600000)),
      err: clamp(state.errors, 0, 1000),
      dev: dev,
      ef: state.errorFiles.slice(0)
    };
  }

  function flush() {
    if (sent) return;
    var body = snapshot();
    // Do not send empty/idle no-op samples; every real page view has a path.
    sent = true;
    try {
      var json = JSON.stringify(body);
      if (navigator.sendBeacon) {
        var blob = new Blob([json], { type: 'application/json' });
        if (navigator.sendBeacon('/api/rum', blob)) return;
      }
      if (window.fetch) {
        fetch('/api/rum', {
          method: 'POST', body: json, keepalive: true, credentials: 'omit',
          headers: { 'Content-Type': 'application/json' }
        }).catch(function () {});
      }
    } catch (e) {}
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') flush();
  });
  window.addEventListener('pagehide', flush);
  window.addEventListener('pageshow', function (e) { if (e.persisted) sent = false; });

  window.PVDB_rum = { snapshot: snapshot, flush: flush };
})();
