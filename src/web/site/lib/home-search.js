/* ── 门户全局检索：/data/global_search_index.json（核心）+
   /data/global_search_corpus.json（文献/基因分片）——build_global_index.py 产出。
   核心懒加载，分片在核心就绪后空闲拉取；纯前端打分，病毒类结果附计数芯片。 ── */
(function () {
  var input = document.getElementById('gsq'), box = document.getElementById('gsres');
  if (!input || !box) return;
  // 病毒名别名索引（~554 KB）：首次交互时再加载，不在页面打开时预取。
  var VS_REQUESTED = false, VS_PROMISE = null;
  function loadVirusSearch() {
    if (VS_PROMISE || !window.VirusSearch) return VS_PROMISE;
    VS_REQUESTED = true;
    try {
      VS_PROMISE = VirusSearch.load().then(function () {
        if (IDX && input.value.trim() && !AI_OPEN && !dismissed) run(input.value);
      });
    } catch (e) {}
    return VS_PROMISE;
  }
  var IDX = null, CORPUS = null, ALL = null, LOADING = false, CORPUS_LOADING = false;
  var IDX_FAILED_AT = 0, CORPUS_FAILED_AT = 0, RETRY_DELAY_MS = 30000;
  function slowNetwork() {
    try {
      var c = navigator.connection || {};
      return !!(c.saveData || /(^|-)2g$/.test(c.effectiveType || ''));
    } catch (e) { return false; }
  }
  var ITEMS = [], HL = -1, TIMER = null, META = null, AI_OPEN = false, COMPOSING = false;
  box.addEventListener('error', function (e) {
    if (e.target.matches && e.target.matches('img.gimg')) e.target.hidden = true;
  }, true);
  var renderedQuery = '', needsChoice = false, dismissed = false;
  var status = document.getElementById('gs-status');
  document.addEventListener('keydown', function (e) {
    if (e.defaultPrevented || e.isComposing || e.repeat || e.key !== '/' || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.target.isContentEditable || e.target.closest('input, textarea, select, [role="textbox"], [role="dialog"]') || document.body.classList.contains('pvdb-nav-open')) return;
    e.preventDefault(); switchMode(false); input.select(); input.scrollIntoView({block:'center',behavior:'instant'});
  });
  function dismiss() {
    dismissed = true;
    clearTimeout(TIMER);
    box.classList.remove('on'); box.style.maxHeight = '';
    AI_OPEN = false; document.body.classList.remove('ags-open');
    if (window.PVDB_AGENT && window.PVDB_AGENT.cancel) window.PVDB_AGENT.cancel();
    ITEMS = []; HL = -1; renderedQuery = ''; status.textContent = '';
  }
  var T = {
    virus:    ['Virus|病毒',        '#1f6fa9'],
    family:   ['Family|科',         '#8e44ad'],
    structure:['3D Structure|结构',  '#16a085'],
    gene:     ['Gene|基因',         '#e67e22'],
    paper:    ['Paper|文献',        '#7f8c8d'],
    compound: ['Compound|化合物',   '#c0392b'],
    host:     ['EVE Host|EVE宿主',  '#27ae60'],
    photo:    ['Photos|照片',       '#f39c12'],
    primer:   ['Primers|引物',      '#2980b9'],
    pamir:    ['PV-miRNA|PV-miRNA', '#d35400'],
    disease:  ['Disease|病害',      '#b03a5b'],
    outbreak: ['Outbreak|疫情',     '#c0392b'],
    regulation:['Quarantine|检疫',  '#8e6c1f'],
    module:   ['Module|模块',       '#34495e']
  };
  var BOOST = {virus:15, family:12, module:10, disease:9, outbreak:7, regulation:6, structure:8, host:6, compound:5, pamir:4, gene:3, photo:2, primer:2, paper:1};
  function zh() { try { return window.PVDB_i18n && window.PVDB_i18n.lang() === 'zh'; } catch (e) { return false; } }
  function bi(p) { var i = p.indexOf('|'); return zh() ? (i >= 0 ? p.slice(i + 1) : p) : (i >= 0 ? p.slice(0, i) : p); }
  function tt(t) { return bi((T[t] || T.module)[0]); }
  function tc(t) { return (T[t] || T.module)[1]; }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function fmt(n) { return Number(n).toLocaleString(); }

  function mapRec(r) {
    var pop = 0, k;
    for (k in (r.c || {})) if (typeof r.c[k] === 'number') pop += r.c[k];
    return {
      t: r.t, n: r.n, s: r.s || '', u: r.u, c: r.c || null, x: r.x || null, img: r.img || '',
      nl: r.n.toLowerCase(),
      A: (r.a || []).map(function (s) { return String(s).toLowerCase(); }),
      h: (r.n + ' ' + (r.a || []).join(' ') + ' ' + (r.s || '')).toLowerCase(),
      pop: Math.min(50, pop * 0.3)
    };
  }
  function indexUnavailable() {
    showInfo((zh() ? '索引加载失败，请稍后重试。' : 'Failed to load the search index. Please retry shortly. ') +
      '<a href="#" data-retry="index">' + (zh() ? '重试' : 'Retry') + '</a>');
  }
  function load(silent, force) {
    if (IDX || LOADING) return;
    if (!force && IDX_FAILED_AT && Date.now() - IDX_FAILED_AT < RETRY_DELAY_MS) {
      if (!silent) indexUnavailable();
      return;
    }
    LOADING = true;
    if (!silent) showInfo(zh() ? '检索索引加载中…' : 'Loading search index…');
    fetch('/data/global_search_index.json').then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).then(function (d) {
      META = d.meta || {};
      IDX = (d.records || []).map(mapRec);
      if (CORPUS) ALL = IDX.concat(CORPUS);
      LOADING = false;
      IDX_FAILED_AT = 0;
      if (!dismissed && !COMPOSING && !AI_OPEN) {
        var q = input.value.trim();
        if (q) run(q);
        else hint();
      }
      // 文献/基因分片不再后台自动拉取：仅在用户实际输入检索词时按需加载。
      // （省流量/2g 保护口径保持：空闲阶段不发起任何搜索索引请求。）
    }).catch(function () {
      LOADING = false;
      IDX_FAILED_AT = Date.now();
      if (!silent) indexUnavailable();
    });
  }
  function loadCorpus(silent, force) {
    if (CORPUS || CORPUS_LOADING) return;
    if (!force && CORPUS_FAILED_AT && Date.now() - CORPUS_FAILED_AT < RETRY_DELAY_MS) return;
    CORPUS_LOADING = true;
    fetch('/data/global_search_corpus.json').then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).then(function (d) {
      CORPUS = (d.records || []).map(mapRec);
      ALL = IDX ? IDX.concat(CORPUS) : CORPUS;
      var m = d.meta || {};
      if (m.total) META.corpus_total = m.total;
      CORPUS_LOADING = false;
      CORPUS_FAILED_AT = 0;
      // 用户已经输入时，用补全后的语料重跑一次
      if (!dismissed && !COMPOSING && !AI_OPEN && input.value.trim()) run(input.value.trim());
    }).catch(function () {
      CORPUS_LOADING = false;
      CORPUS_FAILED_AT = Date.now();
      if (!silent) showInfo((zh() ? '文献/基因索引加载失败' : 'Papers/genes index failed to load') +
        ' <a href="#" data-retry="corpus">' + (zh() ? '重试' : 'Retry') + '</a>');
    });
  }
  function showInfo(html) { if (dbBox.hidden) return; box.classList.add('on'); box.innerHTML = '<div class="gsinfo">' + html + '</div>'; }
  function hint() {
    ITEMS = []; HL = -1; renderedQuery = ''; status.textContent = '';
    var ex = ['TYLCV', 'ToBRFV', 'NLR', 'quarantine', 'Potyviridae'], h = '';
    for (var i = 0; i < ex.length; i++) h += '<a href="#" data-q="' + ex[i] + '">' + ex[i] + '</a>';
    showInfo((zh() ? '试试：' : 'Try: ') + h + '<div style="margin-top:6px;font-size:12px">' +
      fmt((META.total || 0) + (META.corpus_total || 0)) + (zh() ? ' 条可检索条目' : ' searchable entries') +
      (!CORPUS && META.corpus_total ? (zh() ? '（文献/基因索引后台加载中）' : ' (papers/genes loading in background)') : '') + '</div>' +
      '<div style="margin-top:5px;font-size:11px;color:#0f766e">' +
      (zh() ? '提问式检索：Ctrl+Enter 在工作区打开草稿' : 'Ask a question: Ctrl+Enter to draft in Agent') +
      '</div>');
  }

  function score(r, q) {
    var v = 0;
    if (r.nl === q) v = 1000;
    else if (r.nl.lastIndexOf(q, 0) === 0) v = 800;
    else if (r.A.indexOf(q) >= 0) v = 760;
    else if (r.A.some(function (a) { return a.lastIndexOf(q, 0) === 0; })) v = 700;
    else if (r.nl.indexOf(q) >= 0) v = 500;
    else if (r.h.indexOf(q) >= 0) v = 300;
    // 模糊兜底：拼写错误 / 词序不同 / 只有别名表覆盖的 ICTV↔NCBI 交叉写法
    if (!v && q.length >= 3 && window.VirusSearch && VirusSearch.isLoaded()) {
      var fs = VirusSearch.score(VirusSearch.resolve(q), r, function (x) {
        return [x.n].concat(x.A || []);
      });
      // Unified-entity canonical/alias matches outrank substring noise
      // (e.g. TaxID 12892 matching thousands of gene IDs).
      if (fs >= 680) v = 900 + fs * 0.1;
      else if (fs >= 300) v = 180 + fs * 0.25;
    }
    if (!v) return 0;
    // 模块名/别名精确命中时优先于同名前缀的病毒（如 quarantine / SRA）
    if (r.t === 'module' && (r.nl === q || r.A.indexOf(q) >= 0)) v += 120;
    // 基因类别词（NLR / UPS / sRNA / miRNA）只出现在 sublabel 里；不抬高会
    // 被论文标题淹没，用户搜 "NLR" 看不到基因记录。
    if (r.t === 'gene' && v <= 300) v = 620;
    return v + (BOOST[r.t] || 0) + r.pop;
  }
  function hl(n, q) {
    var i = n.toLowerCase().indexOf(q);
    if (i < 0) return esc(n);
    return esc(n.slice(0, i)) + '<em>' + esc(n.slice(i, i + q.length)) + '</em>' + esc(n.slice(i + q.length));
  }
  function chip(txt, href) {
    return '<a href="' + esc(href) + '" target="_blank" rel="noopener" onmousedown="event.stopPropagation()">' + txt + '</a>';
  }
  function row(r, q) {
    var h = '<div class="gsitem" data-u="' + esc(r.u) + '"><a class="gmain" href="' + esc(r.u) + '">';
    h += '<div class="gl">';
    if (r.img) h += '<img class="gimg" src="' + esc(r.img) + '" loading="lazy" alt="">';
    h += '<span class="gt" style="background:' + tc(r.t) + '">' + esc(tt(r.t)) + '</span>';
    h += '<b>' + hl(r.n, q) + '</b></div>';
    if (r.t === 'virus' && needsChoice) {
      var field = r.nl === q ? bi('Name|名称') : r.A.indexOf(q) !== -1 ? bi('Alias|别名') : bi('Related match|相关匹配');
      h += '<div class="gs-match">' + field + ' · ' + esc(q) + '</div>';
    }
    if (r.s) h += '<div class="gs">' + esc(r.s.length > 110 ? r.s.slice(0, 110) + '…' : r.s) + '</div>';
    h += '</a>';
    if (r.t === 'virus') {
      var x = '', nq = encodeURIComponent(r.n), c = r.c || {};
      if (c.full) x += chip(fmt(c.full) + ' seqs', r.u);
      if (c.primers) x += chip(fmt(c.primers) + ' primers', (r.x && r.x.primers) || '/primers/');
      if (r.n) x += chip('Protein records', '/structures3d/?species=' + nq + '#search');
      if (c.diseases) x += chip(fmt(c.diseases) + ' diseases', '/diseases/?virus=' + nq);
      if (c.regulations) x += chip(fmt(c.regulations) + ' quarantine', '/regulatory/?virus=' + nq);
      if (c.outbreaks) x += chip(fmt(c.outbreaks) + ' outbreak', '/alerts/?virus=' + nq);
      if (c.papers) x += chip(fmt(c.papers) + ' papers', '/literature/?search=' + nq);
      if (c.photos) x += chip(fmt(c.photos) + ' photos', '/photos/?q=' + nq);
      // 2026-12: pre-generated AI Summary + 10-dimension explorer + stable page
      x += chip('AI summary', '/viruspage/?name=' + nq);
      x += chip('explore', '/explore/');
      if (r.x && r.x.page) x += chip('static page', r.x.page);
      if (x) h += '<div class="gx">' + x + '</div>';
    }
    return h + '</div>';
  }

  function run(raw) {
    if (dbBox.hidden) return;
    AI_OPEN = false;
    document.body.classList.remove('ags-open');
    box.style.maxHeight = '';
    if (!IDX) return;
    var q = raw.trim().toLowerCase();
    if (!q) { hint(); return; }
    // 慢网/省流量下不预取分片，但用户真正开始检索时按需拉一次
    if (q.length >= 2 && !CORPUS && !CORPUS_LOADING) loadCorpus(true);
    var previous = renderedQuery === q ? ITEMS[HL] : null;
    renderedQuery = q;
    var pool = ALL || IDX, scored = [], i, r, v;
    var names = new Set(), exact = new Set(), profiles = new Set();
    for (i = 0; i < pool.length; i++) {
      v = score(pool[i], q);
      if (!v) continue;
      r = pool[i];
      if (r.t === 'virus') {
        profiles.add(r.u);
        if (r.nl === q) names.add(r.u);
        if (r.nl === q || r.A.indexOf(q) >= 0) exact.add(r.u);
      }
      scored.push([v, r]);
    }
    /* 文献（paper）恒定排在库记录之后：库命中满 14 条时留 12 库 + 2 文献，
       库不足时才用文献补满（此前纯按分数排，撞上论文标题的检索词会让文献霸屏） */
    scored.sort(function (a, b) {
      var pa = a[1].t === 'paper' ? 1 : 0, pb = b[1].t === 'paper' ? 1 : 0;
      return pa - pb || b[0] - a[0] || a[1].n.localeCompare(b[1].n);
    });
    var total = scored.length, db = [], lit = [];
    for (i = 0; i < scored.length; i++) (scored[i][1].t === 'paper' ? lit : db).push(scored[i]);
    // Keep the possible profiles together above other result types for short, ambiguous queries.
    needsChoice = exact.size > 1 || (names.size !== 1 && profiles.size > 1 && /^[a-z0-9][a-z0-9_-]{1,9}$/i.test(q) && db.length && db[0][1].t === 'virus');
    if (needsChoice) {
      var preferred = db.filter(function (p) { return p[1].t === 'virus'; }).slice(0, Math.max(exact.size, 3));
      var front = new Set(preferred);
      db = preferred.concat(db.filter(function (p) { return !front.has(p); }));
    }
    var picked = db.slice(0, 14), litMax = 14 - picked.length;
    if (lit.length && picked.length >= 14) { picked = db.slice(0, 12); litMax = 2; }
    ITEMS = picked.concat(lit.slice(0, litMax)).map(function (p) { return p[1]; });
    // Some short names only appear in the descriptive text, not in the alias list.
    // Never navigate on Enter until an explicit choice for a shared alias or ambiguous abbreviation.
    HL = previous ? ITEMS.indexOf(previous) : -1;
    if (HL < 0 && !needsChoice && ITEMS.length) HL = 0;
    status.textContent = '';
    if (!ITEMS.length) {
      var pending = (!CORPUS && META && META.corpus_total)
        ? '<div style="margin-top:6px;font-size:11px;color:#0f766e">' +
          (zh() ? '文献/基因索引仍在加载，稍后会自动刷新' : 'Papers/genes index is still loading; results will refresh') + '</div>'
        : '';
      showInfo((zh() ? '没有匹配「' + esc(raw) + '」的结果' : 'No results for "' + esc(raw) + '"') +
        pending +
        '<div style="margin-top:8px"><a href="/agent/' +
        '" data-ai="1">' + (zh() ? '&#10022; 智能体提问' : '&#10022; Ask Agent') + '</a></div>');
      return;
    }
    var message = needsChoice ? bi('Several profiles match. Choose a name below or use ↑ ↓ and Enter.|匹配多个档案。请点选全名，或用 ↑ ↓ 选中后回车。') : '';
    status.textContent = message || fmt(total) + bi(' matches| 条匹配');
    var h = message ? '<div class="gs-choice">' + message + '</div>' : '';
    for (i = 0; i < ITEMS.length; i++) h += row(ITEMS[i], q, i);
    h += '<div class="gsfoot"><span>' + fmt(Math.min(14, total)) + ' / ' + fmt(total) + (zh() ? ' 条匹配' : ' matches') +
      ' &middot; <a href="/agent/" data-ai="1">' + (zh() ? '&#10022; 智能体提问' : '&#10022; Ask Agent') + '</a>' +
      '</span><span>' + (zh() ? '↑↓ 选择 · Enter 打开 · Ctrl+Enter Agent · Esc 关闭' : '\u2191\u2193 select \u00b7 Enter open \u00b7 Ctrl+Enter Agent \u00b7 Esc close') + '</span></div>';
    box.classList.add('on');
    box.innerHTML = h;
    box.scrollTop = 0;
    paint(!!previous);
  }
  function paint(reveal) {
    var els = box.querySelectorAll('.gsitem');
    for (var i = 0; i < els.length; i++) els[i].classList.toggle('hl', i === HL);
    if (reveal && els[HL]) {
      els[HL].scrollIntoView({ block: 'nearest' });
      status.textContent = ITEMS[HL].n + ' · ' + (HL+1) + ' / ' + ITEMS.length;
    }
  }
  function open(i) {
    if (ITEMS[i]) window.location.href = ITEMS[i].u;
  }
  var askBox=document.getElementById('ask-box'),draft=document.getElementById('ask-text');
  var dbBox=document.getElementById('db-box'),dbMode=document.getElementById('mode-db'),agentMode=document.getElementById('mode-agent');
  function switchMode(agent) {
    dismiss();dbBox.hidden=agent;askBox.hidden=!agent;
    dbMode.setAttribute('aria-pressed',String(!agent));agentMode.setAttribute('aria-pressed',String(agent));
    if(agent && !draft.value)draft.value=input.value;
    (agent?draft:input).focus();
  }
  dbMode.onclick=function(){switchMode(false);};agentMode.onclick=function(){switchMode(true);};
  document.getElementById('db-go').onclick=function(){input.focus();input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));};
  function workspace(q) {
    q=q.trim();if(!q){location.assign('/agent/');return;}
    try {
      sessionStorage.setItem('pvdp.handoff',JSON.stringify({text:q,at:Date.now()}));
    } catch (_) {
      switchMode(true);draft.value=q;
      var note=document.getElementById('ask-note');note.removeAttribute('data-i18n');
      note.textContent=zh()?'浏览器存储不可用，请复制问题再打开工作区。':'Storage unavailable. Copy your draft and use the Agent link.';
      draft.select();return;
    }
    location.assign('/agent/#draft');
  }
  askBox.onsubmit=function(e){e.preventDefault();workspace(draft.value);};
  draft.onkeydown=function(e){if(e.isComposing)return;if(e.key==='Escape'){e.preventDefault();switchMode(false);}else if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();workspace(draft.value);}};
  function askAI(){workspace(input.value);}


  /* 聚焦即给示例：索引已就绪时直接展示「试试」，不再依赖静默预取是否走过 hint()
     （此前预取成功后 load() 因 IDX 已存在直接返回，示例永远不会出现） */
  function focusHint() {
    dismissed = false;
    loadVirusSearch();
    if (AI_OPEN || box.classList.contains('on')) return;
    if (IDX) { run(input.value); return; }
    // 省流量/2g 保护：不因一次聚焦就拉取 9MB 核心索引，等用户输入时再加载。
    if (slowNetwork()) {
      showInfo(zh() ? '输入关键词后加载检索索引（已启用省流量模式）。' : 'Type a query to load the search index (data-saver mode).');
      return;
    }
    load(false);
  }
  input.addEventListener('focus', focusHint);
  /* 已聚焦时再次点击（Esc 关闭、点空白关闭后）同样恢复示例 */
  input.addEventListener('click', focusHint);
  /* 搜索索引按需加载：不在页面空闲时预取 global_search_index.json（9.27MB），
     文献/基因分片 global_search_corpus.json（3.70MB）更不会自动拉取；
     两者只在用户聚焦/输入/打开搜索面板后触发。 */
  /* 输入法组合期（中文/日文未上屏）不检索：此时 value 是半成品，搜出来全是噪声。
     上屏（compositionend）后再跑一次，等价于「打完就搜」，不必靠敲空格上屏。 */
  input.addEventListener('compositionstart', function () { dismissed = false; COMPOSING = true; clearTimeout(TIMER); });
  input.addEventListener('compositionend', function () {
    COMPOSING = false;
    clearTimeout(TIMER);
    TIMER = setTimeout(function () {
      if (AI_OPEN) return;
      if (!IDX) { load(); return; }
      run(input.value);
    }, 0);
  });
  input.addEventListener('input', function (e) {
    dismissed = false;
    loadVirusSearch();
    if (COMPOSING || (e && e.isComposing)) return;
    if (input.value.trim().toLowerCase() !== renderedQuery) {
      ITEMS = []; HL = -1; box.classList.remove('on'); status.textContent = '';
    }
    AI_OPEN = false;
    document.body.classList.remove('ags-open');
    box.style.maxHeight = '';
    if (window.PVDB_AGENT && window.PVDB_AGENT.cancel) window.PVDB_AGENT.cancel();
    clearTimeout(TIMER);
    TIMER = setTimeout(function () {
      if (AI_OPEN) return;
      if (!IDX) { load(); return; }
      run(input.value);
    }, 120);
  });
  input.addEventListener('keydown', function (e) {
    if (COMPOSING || e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); dismiss(); return; }
    if (e.key === 'Enter') {
      // Ctrl/Cmd+Enter：始终 = 智能体提问（显式触发，不受有无结果影响）
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); askAI(); return; }
      e.preventDefault();
      if (AI_OPEN) return;
      var qv = input.value.trim();
      if (!qv) return;
      dismissed = false;
      clearTimeout(TIMER);
      if (box.classList.contains('on') && renderedQuery === qv.toLowerCase() && HL >= 0 && ITEMS[HL]) { open(HL); return; }
      if (!IDX) { load(); return; }
      run(qv);
      if (ITEMS.length) { if (!needsChoice) open(0); }
      else status.textContent = zh() ? '未找到结果；可使用 Ctrl+Enter 提问。' : 'No results. Use Ctrl+Enter to ask AI.';
      return;
    }
    if (AI_OPEN || !box.classList.contains('on') || !ITEMS.length) return;
    if (e.key === 'PageDown' || e.key === 'PageUp') {
      e.preventDefault();
      var first = box.querySelector('.gsitem');
      var step = Math.max(1, Math.floor(box.clientHeight / (first ? first.offsetHeight : 54)) - 1);
      HL = Math.max(0, Math.min(ITEMS.length-1, Math.max(0,HL) + (e.key === 'PageDown' ? step : -step)));
      paint(true); return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); HL = (HL + 1) % ITEMS.length; paint(true); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); HL = HL <= 0 ? ITEMS.length - 1 : HL - 1; paint(true); }
  });
  box.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { input.focus(); dismiss(); }
  });
  document.addEventListener('focusin', function (e) {
    if (box.classList.contains('on') && !box.contains(e.target) && e.target !== input) dismiss();
  });
  document.addEventListener('pvdb:langchange', function () {
    if (!AI_OPEN && IDX && document.activeElement === input && box.classList.contains('on')) run(input.value);
  });
  box.addEventListener('mousedown', function (e) {
    if (e.metaKey || e.ctrlKey || e.button === 1) return; // 新标签打开走浏览器默认行为
    var it = e.target.closest ? e.target.closest('.gsitem') : null;
    if (it && !e.target.closest('.gx')) { e.preventDefault(); window.location.href = it.getAttribute('data-u'); }
  });
  document.addEventListener('click', function (e) {
    /* 点击「试试」示例时，上面的 box click 处理器会先 run() 重写 box.innerHTML，
       被点的 <a> 在事件继续冒泡到 document 前就已脱离文档；此时 box.contains(e.target)
       必然为 false，不能据此判定为「点了外部」——否则刚渲染的结果面板会被立刻关掉，
       表现为输入框有词、下拉区空白，直到再敲一个字符走 input 事件才重新出现。 */
    if (e.target && e.target.isConnected === false) return;
    if (!box.contains(e.target) && e.target !== input && !dismissed) dismiss();
  });
  box.addEventListener('click', function (e) {
    var ai = e.target.closest ? e.target.closest('[data-ai]') : null;
    if (ai) { e.preventDefault(); e.stopPropagation(); askAI(); return; }
    var retry = e.target.closest ? e.target.closest('[data-retry]') : null;
    if (retry) {
      e.preventDefault(); e.stopPropagation();
      if (retry.getAttribute('data-retry') === 'index') { IDX_FAILED_AT = 0; load(false, true); }
      else { CORPUS_FAILED_AT = 0; loadCorpus(false, true); }
      return;
    }
    var ex = e.target.closest ? e.target.closest('[data-q]') : null;
    if (ex) { e.preventDefault(); input.value = ex.getAttribute('data-q'); run(input.value); input.focus(); }
  });
})();
