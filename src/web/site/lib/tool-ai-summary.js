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
 *     ignore:  ['#hover-readout'],               // optional: transient hover-only nodes
 *                                                // excluded from the result text/signature
 *     theme:   'vhir'                            // optional: page colour theme
 *   })
 * Known tool pages are auto-mounted from the AUTO table at the bottom.
 */
(function (global) {
  'use strict';
  if (global.PVDBToolSummary && global.PVDBToolSummary.version === '1.4.0') return;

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
      /* trigger pill shown next to the result-card title */
      '.pv-ai-summary-btn{display:inline-flex;align-items:center;gap:5px;padding:3px 11px 3px 8px;border:1px solid #b3d7c5;border-radius:999px;background:#f1faf5;color:#0f5a3e;font-family:inherit;font-weight:600;font-size:12px;line-height:1.5;letter-spacing:.01em;cursor:pointer;white-space:nowrap;box-shadow:inset 0 1px 0 rgba(255,255,255,.7);transition:background .16s,border-color .16s,box-shadow .16s,color .16s}',
      '.pv-ai-summary-btn:hover{background:#e3f4ea;border-color:#6fb597;color:#0b4a33;box-shadow:0 2px 6px rgba(18,98,68,.16)}',
      '.pv-ai-summary-btn:active{background:#d8efe2}',
      '.pv-ai-summary-btn:focus-visible{outline:2px solid #1a7f52;outline-offset:2px}',
      '.pv-ai-summary-btn[disabled]{opacity:.72;cursor:progress}',
      '.pv-ai-summary-btn svg{width:14px;height:14px;flex:none;fill:#17875c}',
      '.pv-ai-summary-btn[disabled] svg{animation:pv-ai-pulse 1.1s ease-in-out infinite}',
      /* summary card: soft mint wash fading to white, top accent bar */
      '.pv-ai-summary-panel{position:relative;margin:10px 0 16px;padding:15px 16px 13px;border:1px solid #cfe3d8;border-radius:14px;background-color:#fbfdfc;background-image:radial-gradient(440px 150px at 100% 0%,rgba(52,166,121,.10),rgba(52,166,121,0) 72%),linear-gradient(180deg,#f1f9f5 0%,#fbfdfc 112px);box-shadow:0 1px 2px rgba(16,64,44,.05),0 12px 28px -20px rgba(16,64,44,.42)}',
      '.pv-ai-summary-panel::before{content:"";position:absolute;left:0;right:0;top:0;height:3px;border-radius:14px 14px 0 0;background:linear-gradient(90deg,#0f6a49 0%,#1f9c6f 34%,#59c79c 68%,rgba(89,199,156,0) 100%);pointer-events:none}',
      /* header row: mark + title + status badge + ghost actions */
      '.pv-ai-summary-head{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;margin-bottom:12px}',
      '.pv-ai-summary-title{display:inline-flex;align-items:center;gap:7px;flex:none;white-space:nowrap;font-weight:700;font-size:14px;line-height:1.4;letter-spacing:.005em;color:#0f4d37}',
      '.pv-ai-summary-mark{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;flex:none;border-radius:7px;background:linear-gradient(135deg,#1c9167 0%,#0d5a40 100%);color:#fff;box-shadow:inset 0 1px 0 rgba(255,255,255,.25),0 1px 2px rgba(10,70,48,.3)}',
      '.pv-ai-summary-mark svg{width:13px;height:13px;display:block;fill:currentColor}',
      '.pv-ai-summary-badge{display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:500;line-height:1.5;letter-spacing:.01em;color:#2f5d4f;background:#edf6f1;border:1px solid #d5e8dd;border-radius:999px;padding:2px 10px 2px 8px;white-space:nowrap}',
      '.pv-ai-summary-badge::before{content:"";width:6px;height:6px;flex:none;border-radius:50%;background:#22a36d}',
      '.pv-ai-summary-badge-warn{color:#7a5a12;background:#fff6e0;border-color:#f0dcae}',
      '.pv-ai-summary-badge-warn::before{background:#d9981f}',
      '.pv-ai-summary-actions{margin-left:auto;display:inline-flex;align-items:center;gap:2px}',
      '.pv-ai-summary-mini{display:inline-flex;align-items:center;gap:4px;border:1px solid transparent;background:transparent;color:#2a5a49;border-radius:8px;font-family:inherit;font-weight:500;font-size:12px;line-height:1.5;padding:4px 8px;cursor:pointer;white-space:nowrap;transition:background .15s,color .15s,border-color .15s}',
      '.pv-ai-summary-mini:hover{background:#e9f4ee;color:#164c39}',
      '.pv-ai-summary-mini:active{background:#ddeee5}',
      '.pv-ai-summary-mini:focus-visible{outline:2px solid #1a7f52;outline-offset:1px}',
      '.pv-ai-summary-mini svg{width:13px;height:13px;flex:none;display:block;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}',
      '.pv-ai-summary-mini.is-copied{color:#0e6b4a;background:#e4f5ec}',
      '.pv-ai-summary-retry{margin-top:10px;padding:5px 13px;border-color:#125c42;background:#125c42;color:#fff;font-weight:600}',
      '.pv-ai-summary-mini.pv-ai-summary-retry:hover{background:#0d4c36;border-color:#0d4c36;color:#fff}',
      '.pv-ai-summary-mini.pv-ai-summary-retry:active{background:#0a3f2d;border-color:#0a3f2d}',
      /* five numbered sections: index chip + uppercase kicker + fading rule + body copy */
      '.pv-ai-summary-body{display:grid;gap:13px}',
      '.pv-ai-summary-section{min-width:0}',
      '.pv-ai-summary-sec-head{display:flex;align-items:center;gap:8px;margin:0 0 5px;min-width:0}',
      '.pv-ai-summary-index{display:inline-flex;align-items:center;justify-content:center;flex:none;min-width:24px;padding:2px 6px;border:1px solid #cfe6d9;border-radius:6px;background:#e6f3ec;color:#1b6a50;font-size:10px;font-weight:700;line-height:1.4;letter-spacing:.04em;font-variant-numeric:tabular-nums}',
      '.pv-ai-summary-label{margin:0;color:#174f3a;font-size:12px;font-weight:700;line-height:1.4;letter-spacing:.06em;text-transform:uppercase;white-space:nowrap}',
      '.pv-ai-summary-rule{flex:1 1 16px;min-width:12px;height:1px;border-radius:1px;background:linear-gradient(90deg,#d6e7de 0%,rgba(214,231,222,0) 100%)}',
      '.pv-ai-summary-text{color:#1f3d33;font-size:13.5px;line-height:1.7;letter-spacing:.002em;white-space:pre-wrap;overflow-wrap:anywhere}',
      /* footer note, fallback/error callout, loading row */
      '.pv-ai-summary-zh .pv-ai-summary-label{letter-spacing:.02em}',
      '.pv-ai-summary-zh .pv-ai-summary-text{line-height:1.78;letter-spacing:0}',
      '.pv-ai-summary-foot{display:flex;align-items:flex-start;gap:6px;margin-top:13px;padding-top:10px;border-top:1px solid #e1ede7;color:#4b675b;font-size:11px;line-height:1.55}',
      '.pv-ai-summary-foot svg{width:13px;height:13px;flex:none;margin-top:1px;fill:none;stroke:#5a7a6c;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}',
      '.pv-ai-summary-warn{color:#7a5200;background:#fff8e6;border:1px solid #f0dca8;border-left:3px solid #d9981f;border-radius:8px;padding:7px 11px;font-size:12px;line-height:1.55;overflow-wrap:anywhere}',
      '.pv-ai-summary-loading{display:flex;align-items:center;gap:10px;padding:2px 0;color:#16573f;font-size:13px;font-weight:500;line-height:1.5}',
      '.pv-ai-summary-spin{width:16px;height:16px;flex:none;box-sizing:border-box;border:2px solid #cfe6d9;border-top-color:#1f8a61;border-radius:50%;animation:pv-ai-spin .8s linear infinite}',
      '@keyframes pv-ai-spin{to{transform:rotate(360deg)}}',
      '@keyframes pv-ai-pulse{0%,100%{opacity:1}50%{opacity:.4}}',
      /* optional per-page theme: VHIR brand magenta (#a2018d / #7b0163) */
      '.pv-ai-summary-btn.pv-ai-summary-theme-vhir{border-color:#e2b9d8;background:#fdf4fa;color:#7b0163}',
      '.pv-ai-summary-btn.pv-ai-summary-theme-vhir svg{fill:#a2018d}',
      '.pv-ai-summary-btn.pv-ai-summary-theme-vhir:hover{background:#f9e6f4;border-color:#c78ab8;color:#66014f;box-shadow:0 2px 6px rgba(162,1,141,.18)}',
      '.pv-ai-summary-btn.pv-ai-summary-theme-vhir:active{background:#f4d7ec}',
      '.pv-ai-summary-btn.pv-ai-summary-theme-vhir:focus-visible{outline-color:#a2018d}',
      '.pv-ai-summary-panel.pv-ai-summary-theme-vhir{border-color:#ecd5e6;background-color:#fefcfe;background-image:radial-gradient(440px 150px at 100% 0%,rgba(190,40,168,.10),rgba(190,40,168,0) 72%),linear-gradient(180deg,#fbf2f9 0%,#fefcfe 112px);box-shadow:0 1px 2px rgba(70,10,60,.05),0 12px 28px -20px rgba(70,10,60,.42)}',
      '.pv-ai-summary-panel.pv-ai-summary-theme-vhir::before{background:linear-gradient(90deg,#7b0163 0%,#a2018d 34%,#d24fc0 68%,rgba(210,79,192,0) 100%)}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-title{color:#6b0259}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-mark{background:linear-gradient(135deg,#b81ea6 0%,#7b0163 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.25),0 1px 2px rgba(80,10,70,.3)}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-badge{color:#6f135e;background:#f9e7f5;border-color:#efd2e8}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-badge::before{background:#a2018d}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-badge-warn{color:#7a5a12;background:#fff6e0;border-color:#f0dcae}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-badge-warn::before{background:#d9981f}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-mini{color:#6e1b5f}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-mini:hover{background:#f9e7f5;color:#5b104e}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-mini:active{background:#f4d7ec}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-mini:focus-visible{outline-color:#a2018d}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-mini.is-copied{color:#8a1175;background:#f7e0f2}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-mini.pv-ai-summary-retry{background:#7b0163;border-color:#7b0163;color:#fff}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-mini.pv-ai-summary-retry:hover{background:#66014f;border-color:#66014f;color:#fff}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-mini.pv-ai-summary-retry:active{background:#580044;border-color:#580044}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-index{color:#8a1175;background:#f7e4f3;border-color:#ecd0e4}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-label{color:#6b0259}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-rule{background:linear-gradient(90deg,#ecd0e4 0%,rgba(236,208,228,0) 100%)}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-text{color:#2e252e}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-foot{border-top-color:#eee0ea;color:#5d4f5a}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-foot svg{stroke:#7b6b77}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-loading{color:#6b0259}',
      '.pv-ai-summary-theme-vhir .pv-ai-summary-spin{border-color:#f0d6ea;border-top-color:#a2018d}',
      '@media (prefers-reduced-motion:reduce){.pv-ai-summary-spin,.pv-ai-summary-btn[disabled] svg{animation:none}.pv-ai-summary-btn,.pv-ai-summary-mini{transition:none}}'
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

  // Stroke icons for the panel's inline actions and footer (no external assets).
  var ICON_PATHS = {
    copy: ['M9 9h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z', 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1'],
    refresh: ['M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8', 'M21 3v5h-5'],
    close: ['M6 6l12 12', 'M18 6L6 18'],
    info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 16.5V11', 'M12 8h.01']
  };
  function lineIcon(kind) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    (ICON_PATHS[kind] || []).forEach(function (d) {
      var path = document.createElementNS(ns, 'path');
      path.setAttribute('d', d);
      svg.appendChild(path);
    });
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
  function serializeResult(root, maxChars, ignore) {
    var out = [];
    var used = 0;
    var limit = maxChars || MAX_RESULT_CHARS;
    var skip = [];
    if (typeof ignore === 'string') skip = [ignore];
    else if (ignore && ignore.length) skip = ignore;
    function ignored(node) {
      if (!skip.length || !node.matches) return false;
      for (var k = 0; k < skip.length; k++) {
        try { if (node.matches(skip[k])) return true; } catch (e) { /* invalid selector */ }
      }
      return false;
    }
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
      if (node !== root && ignored(node)) return;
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
    var themeKey = String(cfg.theme || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
    var theme = themeKey ? 'pv-ai-summary-theme-' + themeKey : '';
    var slot = el('span', 'pv-ai-summary-slot');
    var btn = el('button', 'pv-ai-summary-btn' + (theme ? ' ' + theme : ''));
    btn.type = 'button';
    btn.title = t('buttonTitle');
    btn.setAttribute('aria-label', pick('AI Summary of this result', '对本结果生成 AI Summary'));
    btn.appendChild(sparkleSvg());
    btn.appendChild(el('span', '', t('button')));
    slot.appendChild(btn);
    heading.appendChild(slot);
    var state = { cfg: cfg, heading: heading, btn: btn, panel: null, sig: '', busy: false, data: null, theme: theme || null };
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
    var panel = el('div', 'pv-ai-summary-panel' + (state.theme ? ' ' + state.theme : ''));
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-live', 'polite');
    panel.setAttribute('aria-label', 'AI Summary');
    // The summary already follows the active UI language. Keep the site-wide
    // i18n text rewriter (i18n.js skips [translate="no"]) away from it: its
    // bilingual heuristics can otherwise truncate free-form AI prose.
    panel.setAttribute('translate', 'no');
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
    var retry = el('button', 'pv-ai-summary-mini pv-ai-summary-retry');
    retry.type = 'button';
    retry.appendChild(lineIcon('refresh'));
    retry.appendChild(el('span', '', t('retry')));
    retry.addEventListener('click', function () { runSummary(state, true); });
    panel.appendChild(retry);
  }

  function actionButton(label, kind) {
    var btn = el('button', 'pv-ai-summary-mini');
    btn.type = 'button';
    btn.appendChild(lineIcon(kind));
    btn.appendChild(el('span', '', label));
    return btn;
  }

  function markCopied(btn) {
    if (!btn) return;
    var label = btn.querySelector('span');
    if (!label) return;
    if (!btn._pvLabel) btn._pvLabel = label.textContent;
    label.textContent = t('copied');
    btn.classList.add('is-copied');
    if (btn._pvTimer) clearTimeout(btn._pvTimer);
    btn._pvTimer = setTimeout(function () {
      label.textContent = btn._pvLabel;
      btn.classList.remove('is-copied');
      btn._pvTimer = null;
    }, 1400);
  }

  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand && document.execCommand('copy');
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) { return false; }
  }

  function copyText(text, btn) {
    try {
      if (global.navigator && global.navigator.clipboard && global.navigator.clipboard.writeText) {
        global.navigator.clipboard.writeText(text).then(function () { markCopied(btn); }, function () {
          if (legacyCopy(text)) markCopied(btn);
        });
        return;
      }
    } catch (e) { /* ignore */ }
    if (legacyCopy(text)) markCopied(btn);
  }

  function renderSummary(state, summary) {
    var panel = buildPanel(state);
    if (lang() === 'zh') panel.classList.add('pv-ai-summary-zh');
    var fallback = !!(summary && summary.generated_by === 'deterministic_fallback');
    var head = el('div', 'pv-ai-summary-head');
    var title = el('span', 'pv-ai-summary-title');
    var mark = el('span', 'pv-ai-summary-mark');
    mark.appendChild(sparkleSvg());
    title.appendChild(mark);
    title.appendChild(el('span', 'pv-ai-summary-title-text', 'AI Summary'));
    head.appendChild(title);
    var badge = el('span', 'pv-ai-summary-badge' + (fallback ? ' pv-ai-summary-badge-warn' : ''),
      fallback ? pick('excerpt fallback', '摘录回退') : pick('generated for this result', '基于本次结果生成'));
    head.appendChild(badge);
    var actions = el('span', 'pv-ai-summary-actions');
    var copy = actionButton(t('copy'), 'copy');
    var regen = actionButton(t('regenerate'), 'refresh');
    var close = actionButton(t('close'), 'close');
    actions.appendChild(copy); actions.appendChild(regen); actions.appendChild(close);
    head.appendChild(actions);
    panel.appendChild(head);
    var body = el('div', 'pv-ai-summary-body');
    var fields = ['background', 'input', 'method', 'output', 'discussion'];
    var n = 0;
    fields.forEach(function (key) {
      var value = summary && summary[key];
      if (!value) return;
      n += 1;
      var sec = el('section', 'pv-ai-summary-section');
      var row = el('div', 'pv-ai-summary-sec-head');
      var idx = el('span', 'pv-ai-summary-index', '0' + n);
      idx.setAttribute('aria-hidden', 'true');
      row.appendChild(idx);
      row.appendChild(el('h4', 'pv-ai-summary-label', t(key)));
      var rule = el('span', 'pv-ai-summary-rule');
      rule.setAttribute('aria-hidden', 'true');
      row.appendChild(rule);
      sec.appendChild(row);
      sec.appendChild(el('div', 'pv-ai-summary-text', String(value)));
      body.appendChild(sec);
    });
    if (fallback) body.appendChild(el('div', 'pv-ai-summary-warn', t('fallback')));
    panel.appendChild(body);
    var plain = fields.map(function (k) { return summary && summary[k] ? t(k) + ': ' + summary[k] : ''; }).filter(Boolean).join('\n\n');
    copy.addEventListener('click', function () { copyText(plain, copy); });
    regen.addEventListener('click', function () { runSummary(state, true); });
    close.addEventListener('click', function () { closePanel(state); });
    var foot = el('div', 'pv-ai-summary-foot');
    foot.appendChild(lineIcon('info'));
    foot.appendChild(el('span', '', t('note')));
    panel.appendChild(foot);
  }

  function runSummary(state, force) {
    if (state.busy) return;
    var cfg = state.cfg;
    var root = resultContainer(state.heading, cfg.result);
    var text = serializeResult(root, null, cfg.ignore || null);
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
    var text = serializeResult(root, null, cfg.ignore || null);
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
      // #map-detail is a hover readout: pointing at an amplicon rewrites it, so it
      // must not take part in the cached-result signature.
      ignore: ['#map-detail'],
      theme: 'vhir',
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
            inputs: rule.inputs || null, method: rule.method || '', ignore: rule.ignore || null,
            theme: rule.theme || null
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
    version: '1.4.0',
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
