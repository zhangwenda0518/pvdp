/* ============================================================
 * Plant Virus DB — browser-local WASM tool bridge
 * ============================================================
 * Loaded by the six browser-local tool pages (SDT, Phylogeny & Synteny,
 * Consensus, Virus-Assembly, WALRUS, Docking).  When the Agent queues a local job via
 * PVDBLocalWorkbench.queueLocalJob(), the page opened with
 * ?pvdb_local_job=<id> consumes the job, pre-fills the tool UI, runs the
 * existing WebAssembly workflow, captures generated downloads into the OPFS
 * workspace outputs/ directory, and records the result as a local-browser
 * task.  Nothing is uploaded to the server Task Center.
 */
(function (global) {
  'use strict';

  var wb = global.PVDBLocalWorkbench;
  if (!wb) return;
  var RUNNER_URL = '/data/browser_tool_runners.json';
  var runnerConfig = null;
  // >>> GENERATED DEFAULT_RUNNERS
  var DEFAULT_RUNNERS = {
    "sdt": {
      "path": "/tools/sdt/",
      "adapter": "sdt",
      "adapter_script": "/lib/tool-adapters/sdt.js",
      "status": "#status",
      "run": "#run",
      "downloads": [
        "#dlTsv",
        "#dlMat",
        "#dlSdt",
        "#downloadAlignedFasta",
        "#dlPng",
        "#dlSvg",
        "#dlCol"
      ],
      "status_output": "sdt_status.txt"
    },
    "phylo": {
      "path": "/tools/phylo/",
      "adapter": "phylo",
      "adapter_script": "/lib/tool-adapters/phylo.js",
      "status": "#buildStatus",
      "run": "#buildTree",
      "outputs": [
        "tree.nwk",
        "alignment.trimmed.fa",
        "phylo_status.txt"
      ]
    },
    "consensus": {
      "path": "/tools/wasm-consensus/",
      "adapter": "consensus",
      "adapter_script": "/lib/tool-adapters/consensus.js",
      "status": "#output-text",
      "run": "button[data-testid=\"run\"]",
      "downloads": "#result button"
    },
    "virus_extract": {
      "path": "/tools/virus-extract/",
      "adapter": "virus_extract",
      "adapter_script": "/lib/tool-adapters/virus-assembly.js",
      "status": "#status",
      "run": "#run-btn",
      "downloads": "#downloads a[download]",
      "status_output": "virus_extract_status.txt"
    },
    "virus_assembly": {
      "path": "/tools/virus-assembly/",
      "adapter": "virus_assembly",
      "adapter_script": "/lib/tool-adapters/virus-assembly.js",
      "status": "#status",
      "run": "#run-btn",
      "downloads": "#downloads a[download]"
    },
    "walrus": {
      "path": "/tools/walrus/app/index.html",
      "adapter": "walrus",
      "adapter_script": "/lib/tool-adapters/walrus.js",
      "status": "#wasmStatusText",
      "ready": "#wasmStatusText"
    },
    "docking": {
      "path": "/docking/wasm/",
      "adapter": "docking",
      "adapter_script": "/lib/tool-adapters/docking.js",
      "status": "#statusBadge",
      "run": "#runBtn",
      "downloads": "#downloads a[download]"
    }
  };
  // <<< GENERATED DEFAULT_RUNNERS
  // >>> GENERATED TOOL ROUTES
  var DEFAULT_TOOL_ROUTES = [
    [
      "/tools/walrus/app/index.html",
      "walrus"
    ],
    [
      "/tools/wasm-consensus/",
      "consensus"
    ],
    [
      "/tools/virus-assembly/",
      "virus_assembly"
    ],
    [
      "/tools/virus-extract/",
      "virus_extract"
    ],
    [
      "/tools/walrus/",
      "walrus"
    ],
    [
      "/docking/wasm/",
      "docking"
    ],
    [
      "/tools/phylo/",
      "phylo"
    ],
    [
      "/tools/sdt/",
      "sdt"
    ]
  ];
  // <<< GENERATED TOOL ROUTES
  function runnerFor(toolId) {
    var configured = runnerConfig && runnerConfig.tools && runnerConfig.tools[toolId];
    return configured || DEFAULT_RUNNERS[toolId] || {};
  }
  function find(selectorOrId) {
    if (!selectorOrId) return null;
    var text = String(selectorOrId);
    return text.charAt(0) === '#' || text.indexOf('[') >= 0 || text.indexOf(' ') >= 0
      ? document.querySelector(text) : document.getElementById(text);
  }
  async function loadRunnerConfig() {
    try {
      var response = await global.fetch(RUNNER_URL, {headers: {'Accept': 'application/json'}});
      if (!response.ok) return null;
      var doc = await response.json();
      if (doc && doc.tools && typeof doc.tools === 'object') runnerConfig = doc;
    } catch (e) { /* defaults remain active */ }
    return runnerConfig;
  }

  function toolFromLocation() {
    var path = String(global.location.pathname || '');
    var configured = runnerConfig && runnerConfig.tools;
    if (configured) {
      for (var id in configured) {
        if (!Object.prototype.hasOwnProperty.call(configured, id)) continue;
        var p = configured[id] && configured[id].path;
        if (p && path.indexOf(p) === 0) return id;
      }
    }
    for (var i = 0; i < DEFAULT_TOOL_ROUTES.length; i++) {
      if (path.indexOf(DEFAULT_TOOL_ROUTES[i][0]) === 0) return DEFAULT_TOOL_ROUTES[i][1];
    }
    return '';
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function waitFor(predicate, timeoutMs, intervalMs, ctx) {
    return new Promise(function (resolve, reject) {
      var started = Date.now();
      function check() {
        if (ctx && ctx.cancelled) { reject(new Error('cancelled')); return; }
        try {
          if (ctx && ctx.alertMessage) throw new Error(ctx.alertMessage);
          var result = predicate();
          if (result) { resolve(result); return; }
        } catch (err) { reject(err); return; }
        if (Date.now() - started > timeoutMs) {
          reject(new Error('timeout after ' + Math.round(timeoutMs / 1000) + 's'));
          return;
        }
        setTimeout(check, intervalMs || 250);
      }
      setTimeout(check, Math.min(300, intervalMs || 250));
    });
  }

  function setValue(id, value, eventName) {
    var el = find(id);
    if (!el) return false;
    var str = String(value);
    if (el.tagName === 'SELECT') {
      var ok = false;
      for (var i = 0; i < el.options.length; i++) {
        if (el.options[i].value === str) { el.value = str; ok = true; break; }
      }
      if (!ok) return false;
    } else if (el.type === 'checkbox') {
      el.checked = str === 'true' || str === '1' || value === true;
    } else {
      el.value = str;
    }
    try { el.dispatchEvent(new Event(eventName || 'change', { bubbles: true })); } catch (e) {}
    return true;
  }

  function makeFile(name, content, mime) {
    var safe = String(name || 'input.txt').replace(/[\\/:*?"<>|]+/g, '_');
    return new File([content == null ? '' : content], safe, {
      type: mime || 'text/plain'
    });
  }

  function setFiles(input, files) {
    if (!input || !files || !files.length) return false;
    try {
      var dt = new DataTransfer();
      for (var i = 0; i < files.length; i++) dt.items.add(files[i]);
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    } catch (e) {
      return false;
    }
  }

  function extOf(name) {
    var low = String(name || '').toLowerCase();
    if (low.slice(-3) === '.gz') low = low.slice(0, -3);
    var idx = low.lastIndexOf('.');
    return idx >= 0 ? low.slice(idx) : '';
  }

  function banner() {
    var el = document.getElementById('pvdb-local-bridge-banner');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'pvdb-local-bridge-banner';
    el.setAttribute('role', 'status');
    el.style.cssText = 'position:fixed;z-index:2147483647;right:14px;bottom:14px;max-width:460px;' +
      'background:#123f5a;color:#fff;padding:10px 13px;border-radius:10px;font:12.5px/1.5 ' +
      '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;box-shadow:0 6px 22px rgba(0,0,0,.25);';
    document.body.appendChild(el);
    return el;
  }

  function showBanner(text, isError, extraHtml) {
    if (!document.body) return;
    var el = banner();
    el.style.background = isError ? '#7f1d1d' : '#123f5a';
    el.textContent = '';
    var span = document.createElement('div');
    span.textContent = text;
    el.appendChild(span);
    if (extraHtml) {
      var link = document.createElement('a');
      link.href = '/local-workbench.html';
      link.textContent = extraHtml;
      link.style.cssText = 'color:#a7e3ff;text-decoration:underline;display:inline-block;margin-top:4px;';
      el.appendChild(link);
    }
  }

  function installCapture(ctx, captureOutput) {
    var origCreate = URL.createObjectURL;
    var blobUrls = new Map();
    if (origCreate) {
      URL.createObjectURL = function (obj) {
        var url = origCreate.call(URL, obj);
        try { blobUrls.set(url, obj); } catch (e) {}
        return url;
      };
    }
    function onClick(ev) {
      if (!ctx.active) return;
      var target = ev.target;
      var a = target && target.closest ? target.closest('a[download]') : null;
      if (!a) return;
      var href = a.getAttribute('href') || a.href || '';
      var blob = blobUrls.get(a.href) || blobUrls.get(href);
      if (!blob) return;
      ev.preventDefault();
      ev.stopPropagation();
      var name = a.getAttribute('download') || ('output_' + Date.now() + '.bin');
      captureOutput(name, blob);
    }
    document.addEventListener('click', onClick, true);
    return function restore() {
      document.removeEventListener('click', onClick, true);
      if (origCreate) URL.createObjectURL = origCreate;
    };
  }

  function makeContext() {
    return {
      active: true,
      cancelled: false,
      alertMessage: '',
      status: function (text) {
        if (this.active) showBanner('PVDB local job: ' + text, false, 'Open workspace');
      }
    };
  }

  // ------------------------------------------------------------------ SDT
  // ---------------------------------------------------------- Phylogeny
  // ------------------------------------------------------------ Consensus
  // --------------------------------------------------------------- WALRUS
  // -------------------------------------------------------------- Docking

  // ------------------------------------------------------- Virus-Assembly
  function bridgeHelpers() {
    return {
      find: find, waitFor: waitFor, sleep: sleep, setValue: setValue,
      makeFile: makeFile, setFiles: setFiles, extOf: extOf,
      runnerFor: runnerFor, toolFromLocation: toolFromLocation
    };
  }

  var adapterScriptCache = Object.create(null);
  function loadScriptOnce(src) {
    if (adapterScriptCache[src]) return adapterScriptCache[src];
    adapterScriptCache[src] = new Promise(function (resolve, reject) {
      var el = document.createElement('script');
      el.src = src;
      el.async = true;
      el.onload = function () { resolve(); };
      el.onerror = function () { reject(new Error('adapter script failed to load: ' + src)); };
      document.head.appendChild(el);
    });
    return adapterScriptCache[src];
  }

  async function ensureAdapter(toolId, cfg) {
    var adapterName = (cfg && cfg.adapter) || toolId;
    var existing = global.PVDBToolAdapters && global.PVDBToolAdapters[adapterName];
    if (existing && typeof existing.run === 'function') return existing;
    var script = (cfg && cfg.adapter_script) ||
      ('/lib/tool-adapters/' + String(adapterName).replace(/_/g, '-') + '.js');
    await loadScriptOnce(script);
    var adapter = global.PVDBToolAdapters && global.PVDBToolAdapters[adapterName];
    if (!adapter || typeof adapter.run !== 'function') {
      throw new Error('adapter unavailable: ' + adapterName + ' (' + script + ')');
    }
    return adapter;
  }

  async function main() {
    var toolId = toolFromLocation();
    if (!toolId) return;
    var params = new URLSearchParams(global.location.search || '');
    var requestedId = params.get('pvdb_local_job');
    if (!requestedId) return;
    await loadRunnerConfig();
    var cfg = runnerFor(toolId);
    var adapter;
    try {
      adapter = await ensureAdapter(toolId, cfg);
    } catch (err) {
      showBanner('PVDB local job error: ' + String((err && err.message) || err), true, 'Open workspace');
      return;
    }
    await wb.init();
    var job = wb.consumeLocalJob(toolId, requestedId);
    if (!job) return;
    var ctx = makeContext();
    var task = wb.createTask(toolId, {
      id: job.id,
      title: job.title || toolId,
      params: job.params || {}
    });
    var outputs = [];
    var outputNames = {};
    var pending = [];
    var inputDescs = [];
    var restore = function () {};
    try {
      for (var i = 0; i < job.inputs.length; i++) {
        var inp = job.inputs[i];
        try {
          var d = await wb.writeFile('inputs', inp.name, inp.content, inp.mime || 'text/plain');
          inputDescs.push({ name: d.name, path: d.path, size: d.size, sha256: d.sha256 });
        } catch (e) { /* input workspace save is best-effort */ }
      }
      wb.updateTask(job.id, { inputs: inputDescs, stage: 'running', message: 'Running in browser' });
      showBanner('PVDB local job: ' + toolId + ' — ' + (job.title || 'running'), false, 'Open workspace');
      restore = installCapture(ctx, function (name, blob) {
        var clean = String(name || 'output.bin').replace(/[\\/:*?"<>|]+/g, '_');
        var p = wb.writeFile('outputs', clean, blob, blob.type || 'application/octet-stream').then(function (desc) {
          if (!outputNames[desc.name]) {
            outputNames[desc.name] = true;
            outputs.push({ name: desc.name, dir: desc.dir || 'outputs', path: desc.path, size: desc.size, sha256: desc.sha256, mime: desc.mime, updated: desc.updated });
            wb.updateTask(job.id, { outputs: outputs });
          }
          return desc;
        }).catch(function () {});
        pending.push(p);
        return p;
      });
      async function appendOutput(name, content, mime) {
        var blob = new Blob([content], { type: mime || 'text/plain' });
        return await new Promise(function (resolve) {
          var p = wb.writeFile('outputs', name, blob, mime || 'text/plain').then(function (desc) {
            if (!outputNames[desc.name]) {
              outputNames[desc.name] = true;
              outputs.push({ name: desc.name, dir: desc.dir || 'outputs', path: desc.path, size: desc.size, sha256: desc.sha256, mime: desc.mime, updated: desc.updated });
              wb.updateTask(job.id, { outputs: outputs });
            }
            resolve(desc);
          }).catch(function () { resolve(null); });
          pending.push(p);
        });
      }
      var origAlert = global.alert;
      var origConfirm = global.confirm;
      global.alert = function (msg) {
        ctx.alertMessage = String(msg == null ? '' : msg);
        showBanner('PVDB local job error: ' + ctx.alertMessage, true, 'Open workspace');
      };
      try { global.confirm = function () { return true; }; } catch (e) {}
      var started = Date.now();
      try {
        await adapter.run({ job: job, ctx: ctx, appendOutput: appendOutput, toolId: toolId, helpers: bridgeHelpers() });
      } finally {
        try { global.alert = origAlert; global.confirm = origConfirm; } catch (e) {}
      }
      await Promise.allSettled(pending);
      await sleep(350);
      // Snapshot any late captured downloads.
      await Promise.allSettled(pending);
      ctx.active = false;
      try { restore(); } catch (e) {}
      var elapsed = Date.now() - started;
      var done = wb.finishTask(job.id, {
        status: 'completed', outputs: outputs, message: 'Completed in browser', elapsed_ms: elapsed
      });
      wb.recordBridgeResult({ task_id: job.id, tool: toolId, status: 'completed', outputs: outputs });
      showBanner('PVDB local job completed: ' + outputs.length + ' output(s) saved to browser workspace.',
        false, 'Open workspace');
      try {
        if (global.history && global.history.replaceState) {
          var u = new URL(global.location.href);
          u.searchParams.delete('pvdb_local_job');
          global.history.replaceState({}, '', u.toString());
        }
      } catch (e) {}
      return done;
    } catch (err) {
      ctx.active = false;
      try { restore(); } catch (e) {}
      try { await Promise.allSettled(pending); } catch (e) {}
      var msg = String((err && err.message) || err || 'local tool failed');
      var failed = wb.finishTask(job.id, {
        status: 'failed', outputs: outputs, error: msg, message: 'Failed in browser'
      });
      wb.recordBridgeResult({ task_id: job.id, tool: toolId, status: 'failed', outputs: outputs, error: msg });
      showBanner('PVDB local job failed: ' + msg, true, 'Open workspace');
      return failed;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { main().catch(function () {}); });
  } else {
    main().catch(function () {});
  }
})(window);
