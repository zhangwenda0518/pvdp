/* PlantVirusDB — AI Summary for analysis-tool results (not the chat agent).
 *
 * Loaded on analysis tool pages.  It places a compact sparkle "AI Summary"
 * button right after a result card title.  Clicking it serializes the result
 * currently shown by that tool (tables, key-value blocks, chart labels,
 * download links) plus the visible input controls, posts them to
 * POST /api/tools/ai-summary, and renders the returned five sections:
 * Background / Input / Method / Output / Discussion (背景/输入/方法/输出/讨论结果)
 * inline below the title.
 *
 * Integration API (window.PVDBToolSummary):
 *   PVDBToolSummary.attach({
 *     tool: 'virus_extract', toolName: 'Virus-Extract', toolDescription: '...',
 *     heading: '#results-panel > .card-title',   // selector | element | function
 *     result:  '#results-panel',                 // selector | element | function
 *     ready:   function () { return true; },     // optional
 *     inputs:  function () { return {...}; }     // optional (defaults to page controls)
 *   })
 * Known tool pages are auto-mounted from the AUTO table at the bottom.
 */
(function (global) {
  'use strict';
  if (global.PVDBToolSummary && global.PVDBToolSummary.version === '1.2.1') return;

  var API = '/api/tools/ai-summary';
  var MAX_RESULT_CHARS = 14000;
  var MAX_INPUT_VALUE = 240;
  var STYLE_ID = 'pv-ai-summary-style';
  var mounted = [];
  var observer = null;
  var scanTimer = null;

  var TEXT = {
    en: {
      button: 'AI Summary', buttonTitle: 'Generate an AI summary of this result',
      loading: 'Reading this result and drafting the AI summary…',
      background: 'Background', input: 'Input', method: 'Method', output: 'Output', discussion: 'Discussion',
      regenerate: 'Regenerate', copy: 'Copy', copied: 'Copied', close: 'Close',
      note: 'AI-generated from this run\'s result — verify key numbers against the original outputs.',
      fallback: 'The AI service was unavailable; a deterministic excerpt is shown instead.',
      error: 'Could not generate the AI summary', retry: 'Retry', empty: 'The tool has not produced a readable result yet.'
    },
    zh: {
      button: 'AI Summary', buttonTitle: '读取本次结果并生成 AI 解读',
      loading: '正在读取本次结果并生成 AI 摘要…',
      background: '背景', input: '输入', method: '方法', output: '输出', discussion: '讨论结果',
      regenerate: '重新生成', copy: '复制', copied: '已复制', close: '收起',
      note: '内容由 AI 基于本次运行结果生成，关键数值请以原始表格、图表与下载文件为准。',
      fallback: 'AI 服务暂不可用，当前显示的是基于结果的确定性摘录。',
      error: 'AI 摘要生成失败', retry: '重试', empty: '该工具尚未产生可读取的结果。'
    }
  };

  function lang() {
    var value = '';
    try {
      if (global.PVDB_i18n && typeof global.PVDB_i18n.lang === 'function') value = global.PVDB_i18n.lang();
      if (!value) value = global.localStorage && global.localStorage.getItem('pvdb_lang');
    } catch (e) { /* ignore */ }
    if (!value && /[?&]lang=zh/i.test(String(global.location && global.location.search || ''))) value = 'zh';
    if (!value && global.document && global.document.documentElement) value = global.document.documentElement.getAttribute('lang') || '';
    return String(value || '').toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en';
  }
  function t(key, l) { return (TEXT[l || lang()] || TEXT.en)[key] || key; }
  function pick(en, zh) { return lang() === 'zh' ? zh : en; }

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var css = [
      '.pv-ai-summary-slot{display:inline-flex;align-items:center;vertical-align:middle;margin-left:8px}',
      '.pv-ai-summary-btn{display:inline-flex;align-items:center;gap:5px;padding:3px 10px 3px 7px;border:1px solid #b9d8c9;border-radius:999px;background:#f2faf6;color:#17603f;font-family:inherit;font-weight:600;font-size:12px;line-height:1.5;cursor:pointer;white-space:nowrap;transition:background .15s,border-color .15s,box-shadow .15s}',
      '.pv-ai-summary-btn:hover{background:#e3f4ea;border-color:#7cbd9d;box-shadow:0 1px 4px rgba(23,96,63,.16)}',
      '.pv-ai-summary-btn:focus-visible{outline:2px solid #1a7f52;outline-offset:2px}',
      '.pv-ai-summary-btn[disabled]{opacity:.72;cursor:progress}',
      '.pv-ai-summary-btn svg{width:14px;height:14px;flex:none}',
      '.pv-ai-summary-panel{margin:10px 0 14px;border:1px solid #cfe5d9;border-left:4px solid #1f7a55;border-radius:10px;background:#f7fcf9;padding:12px 14px;box-shadow:0 1px 4px rgba(20,60,45,.06)}',
      '.pv-ai-summary-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px}',
      '.pv-ai-summary-title{font-weight:700;color:#145c3d;font-size:13px;line-height:1.4;display:inline-flex;align-items:center;gap:5px;white-space:nowrap;flex:none}',
      '.pv-ai-summary-title svg{width:14px;height:14px;flex:none}',
      '.pv-ai-summary-badge{font-size:11px;color:#4d6d61;background:#e8f4ee;border-radius:999px;padding:1px 7px;white-space:nowrap}',
      '.pv-ai-summary-actions{margin-left:auto;display:inline-flex;gap:6px}',
      '.pv-ai-summary-mini{border:1px solid #cfe0d8;background:#fff;color:#215743;border-radius:6px;font-family:inherit;font-weight:500;font-size:11px;line-height:1.6;padding:2px 8px;cursor:pointer;white-space:nowrap}',
      '.pv-ai-summary-mini:hover{background:#eef7f2}',
      '.pv-ai-summary-body{display:grid;gap:8px}',
      '.pv-ai-summary-section{padding-top:7px;border-top:1px dashed #d6e8de}',
      '.pv-ai-summary-section:first-child{border-top:0;padding-top:0}',
      '.pv-ai-summary-label{margin:0 0 2px;color:#215743;font-size:12px;font-weight:700;letter-spacing:.01em}',
      '.pv-ai-summary-text{color:#173b30;font-size:13px;line-height:1.62;white-space:pre-wrap;overflow-wrap:anywhere}',
      '.pv-ai-summary-foot{margin-top:8px;color:#567267;font-size:11px;line-height:1.5}',
      '.pv-ai-summary-warn{color:#8a5a00;background:#fff8e6;border:1px solid #f0dcae;border-radius:6px;padding:4px 8px;font-size:12px}',
      '.pv-ai-summary-loading{display:inline-flex;align-items:center;gap:8px;color:#215743;font-size:13px}',
      '.pv-ai-summary-spin{width:14px;height:14px;border:2px solid #b9d8c9;border-top-color:#1f7a55;border-radius:50%;animation:pv-ai-spin .8s linear infinite}',
      '@keyframes pv-ai-spin{to{transform:rotate(360deg)}}',
      '@media (prefers-reduced-motion:reduce){.pv-ai-summary-spin{animation:none}}'
    ].join('\n');
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }

  function sparkleSvg() {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('fill', 'currentColor');
    var p1 = document.createElementNS(ns, 'path');
    p1.setAttribute('d', 'M11 2l1.9 5.6L18.5 9.5l-5.6 1.9L11 17l-1.9-5.6L3.5 9.5l5.6-1.9z');
    var p2 = document.createElementNS(ns, 'path');
    p2.setAttribute('d', 'M18.5 14l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9z');
    svg.appendChild(p1); svg.appendChild(p2);
    return svg;
  }

  function isHiddenNode(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.hidden) return true;
    if (node.getAttribute && node.getAttribute('aria-hidden') === 'true') return true;
    var st = node.style || {};
    if (st.display === 'none' || st.visibility === 'hidden') return true;
    try {
      var cs = global.getComputedStyle && global.getComputedStyle(node);
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return true;
    } catch (e) { /* ignore */ }
    return false;
  }
  function isVisible(node) {
    if (!node || node.nodeType !== 1) return false;
    for (var cur = node; cur && cur.nodeType === 1; cur = cur.parentElement) {
      if (isHiddenNode(cur)) return false;
    }
    if (typeof node.getClientRects === 'function') {
      try { if (!node.getClientRects().length) return false; } catch (e) { /* ignore */ }
    }
    return true;
  }
  function norm(text) { return String(text == null ? '' : text).replace(/\s+/g, ' ').trim(); }

  /* ---------- DOM to compact structured text ---------- */
  function serializeResult(root, maxChars) {
    var out = [];
    var used = 0;
    var limit = maxChars || MAX_RESULT_CHARS;
    function push(line) {
      line = String(line || '').replace(/[ \t]+/g, ' ').replace(/\s+$/, '');
      if (!line.trim()) return true;
      if (used + line.length + 1 > limit) { out.push('…[result excerpt truncated]'); return false; }
      out.push(line); used += line.length + 1; return true;
    }
    function cellText(node) { return norm(node && node.textContent || ''); }
    function ownText(node) {
      var parts = [];
      for (var i = 0; i < node.childNodes.length; i++) {
        var child = node.childNodes[i];
        if (child.nodeType === 1 && child.classList && (child.classList.contains('pv-ai-summary-slot') || child.classList.contains('pv-ai-summary-panel'))) continue;
        parts.push(child.textContent || '');
      }
      return norm(parts.join(' '));
    }
    function tableLines(table) {
      var rows = table.querySelectorAll('tr');
      var count = 0;
      for (var i = 0; i < rows.length && count < 80; i++) {
        if (isHiddenNode(rows[i])) continue;
        var cells = rows[i].querySelectorAll('th,td');
        if (!cells.length) continue;
        var vals = [];
        for (var c = 0; c < cells.length; c++) vals.push(cellText(cells[c]).slice(0, 180));
        if (!push('| ' + vals.join(' | ') + ' |')) return;
        count++;
      }
      if (rows.length > count) push('…(' + (rows.length - count) + ' more table rows)');
    }
    function walk(node) {
      if (used >= limit) return;
      if (node.nodeType === 3) {
        var txt = norm(node.nodeValue);
        if (txt) push(txt);
        return;
      }
      if (node.nodeType !== 1) return;
      var tag = String(node.tagName || '').toLowerCase();
      if (node !== root && isHiddenNode(node)) return;
      if (node !== root && node.classList && (node.classList.contains('pv-ai-summary-slot') || node.classList.contains('pv-ai-summary-panel'))) return;
      if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template') return;
      if (tag === 'table') { tableLines(node); return; }
      if (tag === 'svg' || tag === 'canvas') {
        var aria = node.getAttribute && (node.getAttribute('aria-label') || node.getAttribute('data-label'));
        if (aria) push('[chart/figure: ' + norm(aria) + ']');
        return;
      }
      if (tag === 'pre') {
        var pre = String(node.textContent || '').trim();
        if (pre) { push('```'); push(pre.slice(0, 1400)); push('```'); }
        return;
      }
      if (/^h[1-6]$/.test(tag)) { var h = ownText(node); if (h) push('## ' + h); return; }
      if (tag === 'li') { push('- ' + norm(node.textContent).slice(0, 600)); return; }
      if (tag === 'dt') { push(norm(node.textContent) + ':'); return; }
      if (tag === 'dd') { push('  ' + norm(node.textContent).slice(0, 600)); return; }
      if (tag === 'a') {
        var href = node.getAttribute('href') || '';
        var txt2 = norm(node.textContent);
        if (node.hasAttribute('download') || /\.(fa|fasta|fna|tsv|csv|json|txt|png|svg|zip|nwk|treefile|newick|gz|html?)(\?|$)/i.test(href)) {
          push('[download] ' + (txt2 || href.split('/').pop().split('?')[0]));
          return;
        }
        if (txt2) push(txt2);
        return;
      }
      if (tag === 'button' && node.closest && node.closest('.pv-ai-summary-panel')) return;
      var children = node.childNodes;
      for (var i = 0; i < children.length; i++) walk(children[i]);
      if (/^(p|div|section|tr|ul|ol|dl|details|summary|article)$/.test(tag) && out.length && out[out.length - 1] !== '') push('');
    }
    if (Array.isArray(root)) {
      for (var r = 0; r < root.length && used < limit; r++) {
        if (root[r]) walk(root[r]);
      }
    } else if (root) {
      walk(root);
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function controlLabel(el) {
    var label = el.getAttribute('aria-label') || '';
    if (!label && el.id) {
      var lab = document.querySelector('label[for="' + String(el.id).replace(/"/g, '\\"') + '"]');
      if (lab) label = norm(lab.textContent);
    }
    if (!label && el.closest) {
      var wrap = el.closest('label');
      if (wrap) label = norm(wrap.textContent);
    }
    return label || el.getAttribute('placeholder') || el.getAttribute('name') || el.id || el.getAttribute('type') || 'input';
  }
  function collectInputs() {
    var result = {};
    var controls;
    try { controls = document.querySelectorAll('input, select, textarea'); } catch (e) { return result; }
    var n = 0;
    for (var i = 0; i < controls.length && n < 32; i++) {
      var el = controls[i];
      if (isHiddenNode(el) || el.disabled) continue;
      var type = String(el.type || el.tagName || '').toLowerCase();
      if (/^(hidden|password|file|submit|button|reset|image)$/.test(type)) continue;
      if (el.closest && el.closest('header, nav, .site-nav, .pvdb-nav, .pv-ai-summary-panel')) continue;
      var value;
      if (type === 'checkbox' || type === 'radio') { if (!el.checked) continue; value = el.value || 'true'; }
      else if (el.tagName === 'SELECT') {
        var opt = el.options && el.options[el.selectedIndex];
        value = opt ? opt.textContent : el.value;
      } else value = el.value;
      value = norm(value);
      if (!value) continue;
      if (value.length > MAX_INPUT_VALUE) value = value.slice(0, 80) + ' …[+' + (value.length - 80) + ' chars]';
      var key = controlLabel(el).slice(0, 80);
      if (result[key] !== undefined) key = key + ' #' + (n + 1);
      result[key] = value; n++;
    }
    return result;
  }

  function resolve(value, fallback) {
    try {
      if (typeof value === 'function') return value();
      if (typeof value === 'string') return document.querySelector(value);
      if (Array.isArray(value)) return value.length ? value : null;
      if (value && value.nodeType === 1) return value;
    } catch (e) { /* ignore */ }
    return fallback || null;
  }
  function resultContainer(heading, explicit) {
    var el = resolve(explicit);
    if (el) return el;
    var cur = heading;
    while (cur && cur.parentElement && cur !== document.body) {
      var tag = String(cur.tagName || '').toLowerCase();
      var cls = String(cur.className || '');
      if (tag === 'section' || tag === 'article' || /\bcard\b|result|output|report/i.test(cls)) return cur;
      cur = cur.parentElement;
    }
    return heading.parentElement || heading;
  }
  function panelAfter(heading) {
    // Walk up through plain wrappers until we find the header row that owns the
    // title (e.g. `.reshead > div > h2`, `.pvdb-results-head > div > h5`,
    // `.wb-result-title-wrap`, `.card-head`, `.job-head`).  The panel must be
    // inserted after that whole row, never inside a flex title block or wrapper.
    var node = heading;
    for (var depth = 0; depth < 4; depth++) {
      var parent = node.parentElement;
      if (!parent || parent === document.body) break;
      var cls = String(parent.className || '');
      if (/head|title|toolbar/i.test(cls)) return parent;
      var tag = String(parent.tagName || '').toLowerCase();
      if (tag === 'section' || /\b(card|panel|result)\b/i.test(cls)) break;
      node = parent;
    }
    return heading;
  }
  function hashText(text) {
    var h = 5381;
    for (var i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
    return String(h >>> 0) + ':' + text.length;
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function attach(cfg) {
    if (!cfg || !cfg.tool) return null;
    var heading = resolve(cfg.heading);
    if (!heading || heading.getAttribute('data-pv-ai-summary') === '1') return null;
    if (cfg.titleText && norm(heading.textContent).indexOf(String(cfg.titleText)) < 0) return null;
    if (!isVisible(heading)) return null;
    if (typeof cfg.ready === 'function') {
      try { if (!cfg.ready(heading)) return null; } catch (e) { return null; }
    }
    injectStyle();
    heading.setAttribute('data-pv-ai-summary', '1');
    var slot = el('span', 'pv-ai-summary-slot');
    var btn = el('button', 'pv-ai-summary-btn');
    btn.type = 'button';
    btn.title = t('buttonTitle');
    btn.setAttribute('aria-label', pick('AI Summary of this result', '对本结果生成 AI Summary'));
    btn.appendChild(sparkleSvg());
    btn.appendChild(el('span', '', t('button')));
    slot.appendChild(btn);
    heading.appendChild(slot);
    var state = { cfg: cfg, heading: heading, btn: btn, panel: null, sig: '', busy: false, data: null };
    btn.addEventListener('click', function () { runSummary(state, false); });
    mounted.push(state);
    return state;
  }

  function closePanel(state) {
    if (state.panel && state.panel.parentNode) state.panel.parentNode.removeChild(state.panel);
    state.panel = null;
  }

  function buildPanel(state) {
    closePanel(state);
    var panel = el('div', 'pv-ai-summary-panel');
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-live', 'polite');
    panel.setAttribute('aria-label', 'AI Summary');
    var anchor = panelAfter(state.heading);
    anchor.parentNode.insertBefore(panel, anchor.nextSibling);
    state.panel = panel;
    return panel;
  }

  function renderLoading(state) {
    var panel = buildPanel(state);
    var row = el('div', 'pv-ai-summary-loading');
    row.appendChild(el('span', 'pv-ai-summary-spin'));
    row.appendChild(el('span', '', t('loading')));
    panel.appendChild(row);
  }

  function renderError(state, message) {
    var panel = buildPanel(state);
    panel.appendChild(el('div', 'pv-ai-summary-warn', t('error') + ': ' + String(message || '')));
    var retry = el('button', 'pv-ai-summary-mini', t('retry'));
    retry.type = 'button';
    retry.style.marginTop = '8px';
    retry.addEventListener('click', function () { runSummary(state, true); });
    panel.appendChild(retry);
  }

  function copyText(text, btn) {
    try {
      if (global.navigator && global.navigator.clipboard && global.navigator.clipboard.writeText) {
        global.navigator.clipboard.writeText(text).then(function () {
          var old = btn.textContent; btn.textContent = t('copied'); setTimeout(function () { btn.textContent = old; }, 1400);
        });
      }
    } catch (e) { /* ignore */ }
  }

  function renderSummary(state, summary) {
    var panel = buildPanel(state);
    var l = lang();
    var head = el('div', 'pv-ai-summary-head');
    var title = el('span', 'pv-ai-summary-title');
    title.appendChild(sparkleSvg());
    title.appendChild(el('span', '', 'AI Summary'));
    head.appendChild(title);
    var badge = summary && summary.generated_by === 'deterministic_fallback' ? pick('excerpt fallback', '摘录回退') : pick('generated for this result', '基于本次结果生成');
    head.appendChild(el('span', 'pv-ai-summary-badge', badge));
    var actions = el('span', 'pv-ai-summary-actions');
    var copy = el('button', 'pv-ai-summary-mini', t('copy'));
    copy.type = 'button';
    var regen = el('button', 'pv-ai-summary-mini', t('regenerate'));
    regen.type = 'button';
    var close = el('button', 'pv-ai-summary-mini', t('close'));
    close.type = 'button';
    actions.appendChild(copy); actions.appendChild(regen); actions.appendChild(close);
    head.appendChild(actions);
    panel.appendChild(head);
    var body = el('div', 'pv-ai-summary-body');
    var fields = ['background', 'input', 'method', 'output', 'discussion'];
    fields.forEach(function (key) {
      var value = summary && summary[key];
      if (!value) return;
      var sec = el('section', 'pv-ai-summary-section');
      sec.appendChild(el('h4', 'pv-ai-summary-label', t(key)));
      sec.appendChild(el('div', 'pv-ai-summary-text', String(value)));
      body.appendChild(sec);
    });
    panel.appendChild(body);
    if (summary && summary.generated_by === 'deterministic_fallback') {
      panel.appendChild(el('div', 'pv-ai-summary-warn', t('fallback')));
    }
    var plain = fields.map(function (k) { return summary && summary[k] ? t(k) + ': ' + summary[k] : ''; }).filter(Boolean).join('\n\n');
    copy.addEventListener('click', function () { copyText(plain, copy); });
    regen.addEventListener('click', function () { runSummary(state, true); });
    close.addEventListener('click', function () { closePanel(state); });
    panel.appendChild(el('div', 'pv-ai-summary-foot', t('note')));
  }

  function runSummary(state, force) {
    if (state.busy) return;
    var cfg = state.cfg;
    var root = resultContainer(state.heading, cfg.result);
    var text = serializeResult(root);
    if (!text) { renderError(state, t('empty')); return; }
    var sig = hashText(text);
    if (!force && state.sig === sig && state.data) { renderSummary(state, state.data); return; }
    var inputs = {};
    try { inputs = typeof cfg.inputs === 'function' ? cfg.inputs() : collectInputs(); } catch (e) { inputs = {}; }
    var payload = {
      tool: cfg.tool,
      tool_name: cfg.toolName || cfg.tool,
      tool_description: cfg.toolDescription || '',
      method: typeof cfg.method === 'function' ? cfg.method() : (cfg.method || ''),
      lang: lang(),
      inputs: inputs,
      result_text: text
    };
    state.busy = true; state.btn.disabled = true;
    renderLoading(state);
    fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      .then(function (resp) { return resp.json().catch(function () { return {}; }).then(function (data) { return { ok: resp.ok, status: resp.status, data: data }; }); })
      .then(function (res) {
        state.busy = false; state.btn.disabled = false;
        if (!res.ok || !res.data || !res.data.summary) {
          var msg = (res.data && res.data.error && (res.data.error.message || res.data.error)) || ('HTTP ' + res.status);
          renderError(state, msg);
          return;
        }
        state.sig = sig; state.data = res.data.summary;
        renderSummary(state, res.data.summary);
      })
      .catch(function (err) {
        state.busy = false; state.btn.disabled = false;
        renderError(state, err && err.message ? err.message : 'network error');
      });
  }

  function payloadForState(state) {
    if (!state || !state.cfg || !state.heading || !isVisible(state.heading)) return null;
    var cfg = state.cfg;
    var root = resultContainer(state.heading, cfg.result);
    var text = serializeResult(root);
    if (!text) return null;
    var inputs = {};
    try { inputs = typeof cfg.inputs === 'function' ? cfg.inputs() : collectInputs(); } catch (e) { inputs = {}; }
    return {
      tool: cfg.tool,
      tool_name: cfg.toolName || cfg.tool,
      tool_description: cfg.toolDescription || '',
      method: typeof cfg.method === 'function' ? cfg.method() : (cfg.method || ''),
      lang: lang(),
      inputs: inputs,
      result_text: text
    };
  }

  function latestPayload() {
    for (var i = mounted.length - 1; i >= 0; i--) {
      var payload = payloadForState(mounted[i]);
      if (payload) return payload;
    }
    return null;
  }

  function genericToolId(path) {
    var m = /^\/tools\/([a-z0-9][a-z0-9-]*)\/?$/i.exec(path);
    if (m) return m[1].toLowerCase().replace(/-/g, '_');
    if (/^\/analyze(\/|$)/.test(path)) return 'analyze';
    return '';
  }

  function looksLikeResult(node) {
    if (!node || !isVisible(node)) return false;
    if (node.querySelector('table, pre, svg, canvas, a[download], [class*="chart"], [class*="result"]')) return true;
    var label = String(node.id || '') + ' ' + String(node.className || '');
    return /result|output|summary|报告|结果/i.test(label) && norm(node.textContent).length >= 30;
  }

  function genericResultRoot() {
    var selectors = ['#results-panel', '#results', '#result-panel', '.results', '.result-card',
      '.result-panel', '.results-panel', '#extract-visuals', '[data-result-root]'];
    for (var s = 0; s < selectors.length; s++) {
      var nodes = [];
      try { nodes = document.querySelectorAll(selectors[s]); } catch (e) { continue; }
      for (var i = nodes.length - 1; i >= 0; i--) {
        if (isVisible(nodes[i]) && norm(nodes[i].textContent).length >= 12) return nodes[i];
      }
    }
    var cards = [];
    try { cards = document.querySelectorAll('main section.card, main section.panel, main .card'); } catch (e) {}
    for (var j = cards.length - 1; j >= 0; j--) {
      if (looksLikeResult(cards[j]) && norm(cards[j].textContent).length >= 30) return cards[j];
    }
    return null;
  }

  function collectCurrent() {
    var mountedPayload = latestPayload();
    if (mountedPayload) return mountedPayload;
    var path = String(global.location && global.location.pathname || '/');
    var tool = genericToolId(path);
    if (!tool) return null;
    var root = genericResultRoot();
    if (!root) return null;
    var text = serializeResult(root);
    if (!text) return null;
    var inputs = {};
    try { inputs = collectInputs(); } catch (e) { inputs = {}; }
    var title = String(document.title || '').split(/[|—]/)[0].trim();
    return {
      tool: tool,
      tool_name: title || tool,
      tool_description: '',
      method: '',
      lang: lang(),
      inputs: inputs,
      result_text: text
    };
  }

  function summarizePayload(payload) {
    if (!payload || !payload.tool || !payload.result_text) {
      return Promise.reject(new Error('no readable tool result'));
    }
    return fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(payload)
    }).then(function (resp) {
      return resp.json().catch(function () { return {}; }).then(function (data) {
        if (!resp.ok || !data || !data.summary) {
          var msg = (data && data.error && (data.error.message || data.error)) || ('HTTP ' + resp.status);
          throw new Error(msg);
        }
        return data.summary;
      });
    });
  }

  /* ---------- automatic mounting on known analysis-tool pages ---------- */
  var BROWSER_TOOL_DESC = {
    virus_extract: 'Browser-local Kun-peng WASM classification of FASTQ/FASTA reads against the plant-virus reference; optional subsampling and read QC/preprocessing; outputs viral reads/FASTA plus a taxonomic profile (top species, Sankey, sunburst) and statistical tables.',
    virus_assembly: 'Browser-local de novo assembly of extracted viral reads (assemblers run in WebAssembly in the browser); outputs assembled contigs/FASTA, assembly statistics and downstream hand-off files.'
  };
  function visibleNode(sel) {
    var n = null;
    try { n = document.querySelector(sel); } catch (e) { return null; }
    return n && isVisible(n) ? n : null;
  }
  function siblingResult(heading) {
    var out = [heading];
    var n = heading ? heading.nextElementSibling : null;
    while (n && !/^(script|style|template)$/i.test(String(n.tagName || ''))) {
      out.push(n);
      n = n.nextElementSibling;
    }
    return out;
  }
  var AUTO = [
    {
      test: /^\/tools\/virus-extract(\/|$)/, tool: 'virus_extract', toolName: 'Virus-Extract (Kun-peng WASM)',
      toolDescription: BROWSER_TOOL_DESC.virus_extract,
      method: 'Kun-peng k-mer classification of reads against the plant-virus reference (taxid 10239 subtree) WASM in the browser; optional subsampling before classification; viral reads are extracted to FASTA and summarised taxonomically.',
      headings: ['#results-panel > .card-title', '#extract-visuals > .card-title'],
      result: function (heading) { return heading && heading.closest ? heading.closest('section') : null; },
      ready: function (heading) { return isVisible(heading) && norm(heading.parentElement && heading.parentElement.textContent).length > 0; }
    },
    {
      test: /^\/tools\/virus-assembly(\/|$)/, tool: 'virus_assembly', toolName: 'Virus Assembly',
      toolDescription: BROWSER_TOOL_DESC.virus_assembly,
      method: 'Browser-local de novo assembly (WASM) of extracted viral reads; reports assembled contigs/FASTA, assembly statistics and downstream hand-off files.',
      headings: ['#results-panel > .card-title'],
      result: function (heading) { return heading && heading.closest ? heading.closest('section') : null; },
      ready: function (heading) { return isVisible(heading); }
    },
    {
      test: /^\/analyze(\/|$)/, tool: 'end_to_end', toolName: 'PVDP End-to-End Workflow',
      toolDescription: 'PVDP end-to-end analysis workbench (/analyze/): classifies input FASTA sequences against the plant-virus reference, then annotates ORFs/proteins, host/vector associations, symptoms, quarantine, primers and curated evidence; writes per-job result blocks, summary.tsv, blocks.json, manifest.json and a ZIP archive.',
      method: 'Plant-virus k-mer classification with containment/confidence thresholds; classified sequences are annotated against local reference datasets and curated knowledge layers. Each block carries an interpretation boundary; follow the status and confidence labels shown.',
      headings: ['#result-title'],
      result: function () {
        return ['#result-meta', '#result-summary', '#result-blocks', '#result-downloads']
          .map(function (s) { return document.querySelector(s); })
          .filter(function (n) { return n && isVisible(n) && norm(n.textContent).length > 0; });
      },
      ready: function (heading) {
        var panel = document.getElementById('result-panel');
        if (!panel || panel.hidden || !isVisible(heading)) return false;
        var badge = norm((document.getElementById('result-status-badge') || {}).textContent || '');
        if (!/(done|complete|saved|success)/i.test(badge)) return false;
        return ['#result-summary', '#result-blocks'].map(function (s) {
          var n = document.querySelector(s); return n ? norm(n.textContent) : '';
        }).join(' ').length > 40;
      }
    },
    {
      test: /^\/taxablast(\/|$)/, tool: 'taxablast', toolName: 'TaxaBLAST (ICTV classified)',
      toolDescription: 'ICTV TaxaBLAST taxonomic classification of plant-virus sequences against the VMR MSL41 exemplar reference panel; returns per-sequence best hits, lineage assignments and classification reports (JSON/TSV/CSV/SVG/ZIP).',
      method: 'ICTV TaxaBLAST (BLAST-based taxonomic assignment against the ICTV reference database); each query sequence is compared to exemplar sequences and assigned along the ICTV lineage shown in the summary.',
      headings: ['#jobs article.job .job-name'],
      result: function (heading) { return heading && heading.closest ? heading.closest('article.job') : null; },
      ready: function (heading) {
        var job = heading && heading.closest ? heading.closest('article.job') : null;
        return !!(job && isVisible(heading) && job.querySelector('.summary'));
      }
    },
    {
      test: /^\/identify(\/|$)/, tool: 'identify', toolName: 'Virus-Identify (Identify)',
      toolDescription: 'Virus-Identify: classifies assembled plant-virus contigs and runs optional validation (conserved domains/CDD-HMM, BLASTN, BLASTX), primer design and TaxaBLAST checks. Results are shown per tab in result cards.',
      method: 'Virus classification / validation of input contigs using the databases and search engines named in each result tab (classification classifier, CDD/HMM, BLASTN, BLASTX, primer design, TaxaBLAST).',
      headings: ['#resultCard > h3', '#validationResultCard > h3', '#primerResultCard > h3', '#taxablastResultCard > h3'],
      result: function (heading) { return heading && heading.parentElement; },
      ready: function (heading) {
        var card = heading && heading.parentElement;
        return !!(card && isVisible(heading) && norm(card.textContent).length > 60);
      }
    },
    {
      test: /^\/orfann(\/|$)/, tool: 'orfann', toolName: 'ORF & Protein Annotation (ORFANN)',
      toolDescription: 'Plant virus ORF prediction & protein annotation: six-frame ORF finding, local reference annotation (fast/full/plant PVDB protein reference) and evidence tiers E0-E7; results include ORF tables, genome maps and downloadable outputs.',
      method: 'Six-frame ORF prediction with the chosen genetic code, minimum ORF length and start codons, followed by local reference protein annotation (BLAST/DIAMOND-style similarity) and evidence-tier assignment.',
      headings: ['#result-card > .inline-result-head h2'],
      result: '#result-card',
      ready: function (heading) {
        var card = document.getElementById('result-card');
        var body = document.getElementById('result-body');
        return !!(card && body && !card.hidden && isVisible(heading) && norm(body.textContent).length > 60);
      }
    },
    {
      test: /^\/orfann\/genome(\/|$)|^\/genome(\/|$)/, tool: 'orfann', toolName: 'ORF & Protein Annotation (ORFANN) result',
      toolDescription: 'Plant virus ORF prediction & protein annotation result page: annotated ORFs/proteins, genome maps, evidence tiers and download links for one job or reference genome.',
      method: 'Six-frame ORF prediction plus local reference protein annotation with evidence tiers E0-E7; each ORF carries coordinates, strand, best-hit annotation and evidence.',
      headings: ['main.wrap .page-head h1'],
      result: function (heading) { return heading && heading.closest ? (heading.closest('main') || document.body) : null; },
      ready: function (heading) { return isVisible(heading) && norm(document.querySelector('main.wrap') && document.querySelector('main.wrap').textContent).length > 80; }
    },
    {
      test: /^\/(?:primers\/)?design(\/|$)/, tool: 'virus_primer', toolName: 'Virus-Primer (Primer Design)',
      toolDescription: 'Virus-Primer primer design for plant viruses: designs PCR/qPCR/LAMP primer sets (Primer3, Simple_Thermo, degenerate/IUPAC, varVAMP, Olivar, PrimerForge etc.) from a chosen viral sequence/species, with primer binding map, Tm/GC, product size, coverage and penalty scores.',
      method: 'Primer design engine selected by the user; candidate primer pairs/sets are scored for Tm, GC%, product size/coverage and penalties, and ranked in the results table/cards.',
      headings: ['#designResultsArea > .card > .card-header > strong'],
      result: function (heading) { return heading && heading.closest ? (heading.closest('.card') || document.getElementById('designResultsArea')) : null; },
      ready: function (heading) {
        var card = heading && heading.closest ? heading.closest('.card') : null;
        return !!(card && isVisible(heading) && norm(card.textContent).length > 80);
      }
    },
    {
      test: /^\/(?:primers\/)?search(\/|$)/, tool: 'primers', toolName: 'Detection Primers — search',
      toolDescription: 'Detection Primers database search: finds curated PCR/qPCR/degenerate/tiled/LAMP primer pairs by virus name, primer type, design tool or recommendation, with sequences, product size, overall score and recommendations.',
      method: 'Database lookup over the curated primer table with the filters shown in the search form; results list matching primer pairs and their scores/recommendations.',
      headings: ['.container .alert.alert-info'],
      result: function (heading) { return siblingResult(heading); },
      ready: function (heading) { return isVisible(heading); }
    },
    {
      test: /^\/(?:primers\/)?vhir(\/|$)/, tool: 'virus_primer', toolName: 'VHIR — tiled amplicon scheme',
      toolDescription: 'VHIR primer-scheme design: aligns viral sequences, finds conserved primer sites across strains and chooses a tiled set of amplicons (PCR/qPCR) maximising coverage of the input sequences; reports the scheme, map, table and downloads.',
      method: 'MAFFT alignment -> consensus/site search -> 3-prime rule primer check over all sequences (IUPAC rescue where possible) -> tiled amplicon selection maximising the weakest amplicon coverage.',
      headings: ['#resTitle'],
      result: '#resultsPanel',
      ready: function (heading) {
        var p = document.getElementById('resultsPanel');
        return !!(p && !p.hidden && isVisible(heading));
      }
    },
    {
      test: /^\/tools\/evolution(\/|$)/, tool: 'evolution', toolName: 'Virus-Evolution',
      toolDescription: 'Virus-Evolution: variation analysis (mutation landscape, hotspots, annotation, assets), recombination analysis (RhizAeon), evolutionary dynamics (time tree, TreeTime dating, phylogeography) and molecular-clock audit (ChronAeon) for a set of aligned viral sequences.',
      method: 'Server-side alignment/tree/date inference (MAFFT, FastTree/IQ-TREE-style pipeline, TreeTime) plus browser WASM analyses (RhizAeon recombination, ChronAeon clock audit, variation scans) depending on the panel shown.',
      headings: ['#evoResultTitle', '#recombPageTitle', '#treePageTitle', '#clockPageTitle'],
      result: function (heading) { return heading && heading.closest ? heading.closest('.panel') : null; },
      ready: function (heading) {
        if (!isVisible(heading)) return false;
        var map = { evoResultTitle: 'evoStages', recombPageTitle: 'recombJobNote',
          treePageTitle: 'treeJobNote', clockPageTitle: 'clockJobNote' };
        var id = map[heading.id];
        var el = id ? document.getElementById(id) : null;
        return !!(el && norm(el.textContent).length > 0);
      }
    },
    {
      test: /^\/tools\/sdt(\/|$)/, tool: 'sdt', toolName: 'Sequence Demarcation (SDT)',
      toolDescription: 'Sequence Demarcation Tool (SDT): computes pairwise sequence identity between aligned viral sequences (MUSCLE wasm, nt / codon nt+aa modes), draws the identity matrix/heatmap, identity distribution and pairwise alignment, and supports species/cluster demarcation thresholds with exports.',
      method: 'Pairwise identity = 1 - mismatches / (aligned columns - gap columns) on MUSCLE-aligned sequences (codon nt+aa mode follows the BioAider A/(A+B) convention); clustering uses the chosen identity threshold.',
      headings: ['section.card.matrix-card > .card-head > h2', 'section.card.hist-card > .card-head > h2', 'section.card.alignment-card > .card-head > h2'],
      result: function (heading) {
        var out = [];
        var card = heading && heading.closest ? heading.closest('section.card') : null;
        if (card) out.push(card);
        ['#status', '#histHint', '#selection', '#alignmentHint'].forEach(function (s) {
          var n = document.querySelector(s);
          if (n && (!card || !card.contains(n)) && isVisible(n)) out.push(n);
        });
        return out;
      },
      ready: function (heading) {
        var dl = document.getElementById('dlSdt');
        return !!(dl && !dl.disabled && isVisible(heading));
      }
    },
    {
      test: /^\/tools\/phylo(\/|$)/, tool: 'phylo', toolName: 'Phylogeny & Synteny',
      toolDescription: 'Phylogeny & Synteny: views a Newick tree together with genome/GFF/synteny overlay tracks and homology links, or builds a tree from sequences (MUSCLE wasm alignment, trimAl/gap trimming, FastTree GTR+Gamma wasm or NJ) with a random reference panel.',
      method: 'Tree/overlay viewer (D3/Archaeopteryx) and optional in-browser pipeline: MUSCLE alignment -> trimAl/gap filter -> FastTree (GTR+Gamma) or NJ; exported Newick and overlay JSON.',
      headings: ['.viewer-card .viewer-head h2'],
      result: function (heading) { return heading && heading.closest ? heading.closest('.viewer-card') : null; },
      ready: function (heading) {
        var dl = document.getElementById('downloadNewick');
        return !!(dl && !dl.disabled && isVisible(heading));
      }
    },
    {
      test: /^\/tools\/phylo-marker(\/|$)/, tool: 'phylo_marker', toolName: 'Marker-Gene Phylogeny',
      toolDescription: 'Marker-Gene Phylogeny: classifies query sequences against marker-gene reference panels for plant-virus families/genera (DIAMOND blastp), builds marker-aligned FastTree phylogenies and reports marker coverage, hits and reference statistics.',
      method: 'Six-frame translation of nucleotide queries, DIAMOND blastp against per-marker reference proteins, marker hit selection with coverage/identity thresholds, MAFFT --add alignment to cached marker panels, optional trimAl and FastTree LG phylogeny.',
      headings: ['.result-card .result-head h2'],
      result: function (heading) { return heading && heading.closest ? heading.closest('.result-card') : null; },
      ready: function (heading) {
        var body = document.getElementById('resultBody');
        return !!(body && isVisible(heading) && isVisible(body) && norm(body.textContent).length > 40);
      }
    },
    {
      test: /^\/tools\/wasm-consensus(\/|$)/, tool: 'consensus', toolName: 'Consensus Genome (WASM)',
      toolDescription: 'Consensus Genome: generates plant-virus consensus genomes from sequencing reads or assembled contigs in the browser using minimap2 + ViralConsensus WASM (with optional primer trimming), reporting consensus FASTA, per-reference coverage/consensus, low-coverage gaps and downloadable outputs.',
      method: 'Browser-local minimap2 alignment against the chosen reference followed by ViralConsensus consensus calling, coverage/gap statistics and optional primer trimming; nothing is uploaded.',
      headings: ['#results .pvdb-results-head h5'],
      result: '#results',
      ready: function (heading) {
        var r = document.getElementById('results');
        return !!(r && isVisible(heading) && norm(r.textContent).length > 60);
      }
    },
    {
      test: /^\/tools\/walrus(\/|$)/, tool: 'walrus', toolName: 'Virus-Genetics (WALRUS)',
      toolDescription: 'WALRUS virus-genetics workbench: Stage 0 QA & homology admission, Stage 1 codon alignment & indel/frameshift QC, Stage 2 phylogeny/rooting/recombination, Stage 3 selection & evolutionary forensics (BUSTED, MEME, FEL, Contrast-FEL, RELAX, aBSREL, PRIME, epistasis) in the browser.',
      method: 'Browser WASM evolutionary-genetics pipeline: coding-sequence QA/homology admission, codon-aware alignment, phylogenetic tree/rooting and recombination scans, then codon selection tests and lineage/regime models on the admitted sequences.',
      headings: ['#stage0View.active .hero-card .hero-topline', '#stage1View.active .hero-card .hero-topline', '#stage2View.active .hero-card .hero-topline', '#stage3View.active .hero-card .hero-topline'],
      result: function (heading) { return heading && heading.closest ? heading.closest('.stage-view') : null; },
      ready: function (heading) {
        if (!isVisible(heading)) return false;
        var view = heading.closest ? heading.closest('.stage-view') : null;
        if (!view) return false;
        var map = { stage0View: ['heroSummarySentence', 'Evaluating coding sequences'], stage1View: ['s1HeroSentence', 'Aligning admitted sequences'], stage2View: ['s2HeroSentence', 'Optimizing codon phylogeny'], stage3View: ['s3HeroSentence', 'Running unified'] };
        var spec = map[view.id];
        if (!spec) return false;
        var s = document.getElementById(spec[0]);
        return !!(s && norm(s.textContent).length > 20 && norm(s.textContent).indexOf(spec[1]) < 0);
      }
    },
    {
      test: /^\/docking\/wasm(\/|$)/, tool: 'docking', toolName: 'Molecular Docking (Vina WASM)',
      toolDescription: 'Browser-local molecular docking (AutoDock Vina WASM, 1.2.7 single/multi-thread or Webina 1.1.2) of a ligand against a receptor structure; reports ranked poses with binding affinities, RMSD values, docking box, engine and elapsed time plus downloads.',
      method: 'AutoDock Vina (WASM) docking in the browser within the server-computed docking box; poses are ranked by predicted binding affinity (kcal/mol); the engine version and threads are shown in the result.',
      headings: ['#resPanel > h2'],
      result: '#resPanel',
      ready: function (heading) {
        var p = document.getElementById('resPanel');
        return !!(p && !p.hidden && isVisible(heading) && document.querySelectorAll('#scoreRows tr').length > 0);
      }
    },
    {
      test: /^\/tools\/vhir-app(\/|$)/, tool: 'vhir_primer', toolName: 'VHIR — primer scheme design (WASM)',
      toolDescription: 'VHIR primer-scheme design app: designs tiled PCR/qPCR primer schemes covering chosen viral genes/regions from input sequences, using in-browser Pyodide + MAFFT/Primer3; reports the amplicon plan, genome map, pool layout and primer details.',
      method: 'In-browser Pyodide pipeline: MAFFT alignment, conserved region/primer-site search and Primer3 primer selection, tiled amplicon scheme optimization and coverage checks.',
      headings: ['#results-title'],
      result: '#results',
      ready: function (heading) {
        var v = document.getElementById('verdict');
        var rs = document.getElementById('results');
        if (!v || !rs || !isVisible(heading)) return false;
        // While Pyodide/MAFFT/Primer3 are still running, #verdict carries the "plan"
        // class and the "Working on it on your computer..." placeholder, with no
        // amplicon table rows yet. When the design finishes the class flips to
        // "verdict" and the amplicon table is populated; only then offer AI Summary.
        if (/Working on it on your computer/i.test(String(v.textContent || ''))) return false;
        return rs.querySelectorAll('table tr').length > 0;
      }
    }
  ];
  function scan() {
    var path = String(global.location && global.location.pathname || '/');
    AUTO.forEach(function (rule) {
      if (!rule.test.test(path)) return;
      (rule.headings || []).forEach(function (sel) {
        var nodes = [];
        try { nodes = document.querySelectorAll(sel); } catch (e) { return; }
        for (var i = 0; i < nodes.length; i++) {
          var node = nodes[i];
          if (node.getAttribute('data-pv-ai-summary') === '1') {
            var ownSlot = false;
            for (var k = 0; k < node.children.length; k++) {
              if (node.children[k].classList && node.children[k].classList.contains('pv-ai-summary-slot')) { ownSlot = true; break; }
            }
            if (ownSlot) continue;
            node.removeAttribute('data-pv-ai-summary');
          }
          var res = rule.result || null;
          if (typeof res === 'function') {
            try { res = res(node); } catch (e) { res = null; }
          }
          attach({
            tool: rule.tool, toolName: rule.toolName, toolDescription: rule.toolDescription,
            heading: node, result: res, ready: rule.ready || null,
            inputs: rule.inputs || null, method: rule.method || ''
          });
        }
      });
    });
  }
  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(function () { scanTimer = null; try { scan(); } catch (e) { /* ignore */ } }, 120);
  }
  function startAuto() {
    injectStyle();
    scan();
    if (observer || typeof MutationObserver !== 'function') return;
    observer = new MutationObserver(scheduleScan);
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class', 'style', 'open'] });
    setInterval(scan, 1500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startAuto);
  else startAuto();

  global.PVDBToolSummary = {
    version: '1.2.1',
    attach: attach,
    scan: scan,
    serializeResult: serializeResult,
    collectInputs: collectInputs,
    collectCurrent: collectCurrent,
    latestPayload: latestPayload,
    summarizePayload: summarizePayload,
    _mounted: mounted
  };
})(typeof window !== 'undefined' ? window : this);
