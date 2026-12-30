/* Opt-in, in-memory page handle owned by a single Agent workspace.
 * No site-wide listener, DOM serialization, background POST or model selectors. */
(function () {
  'use strict';
  const pages = new Map([
    ["/", {"title": ["Platform overview", "平台首页"]}],
    ["/viruspage/", {"title": ["Virus profile", "病毒档案"]}],
    ["/relations/hosts/", {"select": ["group", "cat", "fam"], "title": ["Host range", "宿主范围"]}],
    ["/relations/", {"click": ["btnReset"], "title": ["Vectors and transmission", "媒介与传播"]}],
    ["/full/geography.html", {"click":["plus","minus","home"],"select":["region"], "title": ["Geographic distribution", "地理分布"]}],
    ["/viruspage/distribution.html", {"title": ["Profile distribution", "档案分布地图"]}],
    ["/reference/globe/", {"click": ["legendToggle", "labelBtn", "scaleBtn"], "title": ["Virus Globe", "病毒三维地球"]}],
    ["/reference/phylo/", {"click": ["tabTax", "tabMol", "mOrtho", "mRadial", "btnReset"], "select": ["depth", "mfamSel", "mtreeSel"], "title": ["Virus phylogeny", "病毒系统发育"]}],
    ["/structures3d/", {"title": ["Protein structure atlas", "蛋白结构图谱"]}],
    ["/photos/", {"click": ["fClear", "fExpand", "fCollapse"], "title": ["Symptom photo gallery", "症状图片库"]}],
    ["/diseases/", {"select": ["evidence", "source", "confidence"], "click": ["reset"], "title": ["Diseases and symptoms", "病害与症状"]}],
    ["/control/", {"click": ["tab-control", "tab-detect"], "title": ["Control and detection", "防控与检测"]}],
    ["/primers/", {"title": ["Diagnostic primers", "检测引物"]}],
    ["/full/sequences.html", {"title": ["Sequences and genomes", "序列与基因组"]}],
    ["/literature/", {"title": ["Literature explorer", "文献库"]}],
    ["/knowledge/", {"title": ["Knowledge base", "知识库"]}],
    ["/statistics/", {"click": ["sc-prev", "sc-next"], "title": ["Statistics and coverage", "统计与覆盖"]}],
    ["/country/", {"select": ["iso3", "regstatus", "covfilter"], "title": ["Country profiles", "国家/地区视图"]}],
    ["/explore/", {"click": ["dimension-clear"], "title": ["Virus explorer", "病毒探索"]}],
    ["/download.html", {"click": ["dlclear", "dlreset"], "select": ["layer-select"], "title": ["Downloads", "数据下载"]}],
    ["/api-demo.html", {"select": ["family-select"], "title": ["API reference", "API 文档"]}],
    ["/explore/countries/", {"click":["gvGlobeMode","gvFlatMode"], "title": ["Geography", "地理概览"]}],
    ['/help/', { fill: ['help-filter'], click: ['guide-reset'], status: 'help-count' }],
    ['/statistics/coverage/', { fill: ['q'], select: ['family', 'hostsrc', 'gap'],
      click: ['reset', 'prev', 'next', 'f-vector', 'f-photo', 'f-symptom', 'f-dpv', 'f-evidence'], status: 'pginfo' }],
    ['/alerts/', { fill: ['q', 'pv', 'symbol'], select: ['tier', 'status', 'country', 'source'],
      click: ['reset', 'prev', 'next', 'official-only'], status: 'pginfo' }],
    ['/features/', { fill: ['q', 'tf'], submit: ['qbar'], click: ['home-btn'] }],
    ['/analyze/', { inspect: ['submit-btn'] }],
    ['/local-workbench.html', { click: ['btn-refresh-catalog'] }]
  ]);
  const text = (v, n = 120) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const visible = el => el && !el.closest('[hidden],[inert],[aria-hidden="true"]') &&
    el.getClientRects().length && el.ownerDocument.defaultView.getComputedStyle(el).visibility === 'visible';
  const disabled = el => el.matches(':disabled') || !!el.closest('[aria-disabled="true"]');

  function read(doc, page) {
    const spec = pages.get(page);
    const refs = new Map();
    const controls = [];
    for (const action of ['fill', 'select', 'click', 'submit', 'inspect']) {
      for (const id of spec[action] || []) {
        // Geography recreates its two labelled buttons on each state change.
        const mode = page === '/explore/countries/' && action === 'click';
        const el = mode ? doc.querySelectorAll('#gvViewTabs > button.gv-sw-label')[id === 'gvFlatMode' ? 1 : 0]
          : doc.getElementById(id);
        if (!visible(el)) continue;
        const tag = el.localName;
        const checkbox = tag === 'input' && el.type === 'checkbox';
        if (action === 'fill' && !(tag === 'input' && el.type === 'search')) continue;
        if (action === 'select' && tag !== 'select') continue;
        if (action === 'click' && !checkbox && !(tag === 'button' && !el.form)) continue;
        if (action === 'inspect' && tag !== 'button') continue;
        const button = action === 'submit' && el.querySelector('button[type=submit]');
        if (action === 'submit' && !(tag === 'form' && el.getAttribute('role') === 'search' &&
            visible(button) && button.form === el && el.method === 'get' && !el.hasAttribute('action'))) continue;
        const row = { id, tag, action, disabled: disabled(button || el),
          label: text(el.getAttribute('aria-label') || el.placeholder ||
            (button || tag === 'button' ? (button || el).innerText : id)) };
        if (checkbox) row.checked = el.checked;
        if (action === 'fill' || action === 'select') {
          row.focus_required = el.readOnly && el.dataset.pvdbAutofillLocked === '1';
          row.value = action === 'select' || (!row.focus_required && !(CSS.supports('selector(:autofill)') && el.matches(':autofill')) &&
            !el.value.includes('@')) ? text(el.value) : '';
          row.readonly = !!el.readOnly || el.getAttribute('aria-readonly') === 'true';
          row.required = el.required;
          row.invalid = !el.validity.valid;
        }
        if (action === 'select') row.options = Array.from(el.options)
          .filter(o => !disabled(o) && !o.hidden).slice(0, 12).map(o => text(o.value, 60));
        for (const key of ['pressed', 'expanded']) {
          if (el.hasAttribute('aria-' + key)) row[key] = el.getAttribute('aria-' + key) === 'true';
        }
        if (action === 'click' && el.classList.contains('on')) row.pressed = true;
        controls.push(row);
        refs.set(id, { el, button, row });
      }
    }
    const status = page === '/features/' ? doc.querySelector('#detail h2') :
      spec.status && doc.getElementById(spec.status);
    const root = doc.querySelector('main') || doc.body;
    const count = selector => Array.from(root.querySelectorAll(selector)).filter(visible).length;
    const view = {tables: count('table'), rows: count('tbody tr'), images: count('img'),
      charts: count('canvas,svg:not(button svg):not(a svg)'), buttons: count('button'),
      disabled: count('button:disabled,button[aria-disabled="true"]'),
      expanded: count('details[open],[aria-expanded="true"]'), links: count('a[href]')};
    return { refs, snapshot: { ok: true, page, controls, view, captured_at: new Date().toISOString(),
      status_text: visible(status) ? text(status.innerText, 360) : '' } };
  }

  function act(ref, command) {
    const { el, row, button } = ref;
    const { action, value } = command;
    if (row.disabled || action !== row.action) throw Error('Control unavailable');
    if (action === 'fill' && row.focus_required) el.focus();
    if (el.readOnly || el.getAttribute('aria-readonly') === 'true' || disabled(el) || !visible(el))
      throw Error('Read-only control');
    const win = el.ownerDocument.defaultView;
    if (action === 'fill' || action === 'select') {
      if (typeof value !== 'string' || value.length > 120) throw Error('Invalid field value');
      if (action === 'select') {
        const option = Array.from(el.options).find(o => o.value === value);
        if (!option || option.hidden || disabled(option)) throw Error('Option unavailable');
      }
      el.value = value;
      if (el.value !== value) throw Error('Field rejected value');
      for (const name of ['input', 'change']) el.dispatchEvent(new win.Event(name, { bubbles: true }));
    } else if (action === 'click') {
      el.click();
    } else if (action === 'submit') {
      const input = el.querySelector('input[type=search]#q');
      if (!visible(input) || disabled(input) || !input.value.trim() || !el.checkValidity())
        throw Error('Search form incomplete');
      // Only the page's in-place search handler may run; never navigate or send a native form.
      const guard = event => event.preventDefault();
      el.addEventListener('submit', guard, true);
      try { el.requestSubmit(button); } finally { el.removeEventListener('submit', guard, true); }
    } else throw Error('Unsupported page action');
  }

  window.PVDPPageBridge = function (post, translate, notify, scope) {
    const picker = document.getElementById('ag-page-picker');
    const chip = document.getElementById('ag-page-disconnect');
    const choice = picker.querySelector('select');
    for (const [path, spec] of pages) {
      if (spec.title) choice.add(new Option(translate(...spec.title), path));
    }
    let link = null;
    function allowed(tab) {
      if (!tab || tab.closed || tab.location.origin !== location.origin) return false;
      return pages.has(tab.location.pathname);
    }
    function disconnect() {
      if (link) clearInterval(link.timer);
      link = null;
      chip.hidden = true;
      chip.textContent = '';
    }
    function valid(c) {
      try {
        return c && c === link && c.scope === scope() && !c.tab.closed &&
          c.tab.location.origin === location.origin && c.tab.location.pathname === c.page &&
          c.tab.document === c.doc && c.doc.readyState !== 'loading';
      } catch (_) { return false; }
    }
    function update(c) {
      try {
        if (!c || c !== link || c.scope !== scope() || c.tab.closed) return false;
        const tab = c.tab;
        if (!allowed(tab)) return !c.doc && tab.location.href === 'about:blank' && Date.now() < c.deadline;
        if (tab.document.readyState === 'loading') return true;
        if (tab.document !== c.doc || tab.location.pathname !== c.page) {
          c.revision++;
          c.page = tab.location.pathname;
          c.doc = tab.document;
          // Query changes can be the result of a confirmed in-page filter.
          const entry = Array.from(choice.options).find(o => o.value === c.page);
          chip.textContent = (entry ? entry.text : c.page) + translate(' · Disconnect ×', ' · 断开连接 ×');
          choice.value = c.page;
        }
        return true;
      } catch (_) { return false; }
    }
    function connect(tab) {
      disconnect();
      const c = link = {tab, scope:scope(), deadline:Date.now()+15000, revision:0};
      chip.hidden = false;
      chip.textContent = translate('Connecting… · Cancel', '连接中… · 取消');
      c.timer = setInterval(() => {
        if (link !== c || update(c)) return;
        disconnect();
        notify(translate('Page disconnected.', '页面已断开连接。'));
      }, 350);
    }
    picker.querySelector('form').onsubmit = event => {
      event.preventDefault();
      const page = choice.value;
      if (!pages.has(page)) return;
      const tab = window.open('about:blank', '_blank');
      if (!tab) return notify(translate('Allow this page to open a tab.', '请允许打开新标签页。'), true);
      tab.opener = null;
      picker.close();
      connect(tab);
      tab.location.replace(page);
    };
    chip.onclick = disconnect;
    window.addEventListener('pagehide', disconnect);
    return {
      disconnect,
      connectFrame(frame, lifetime) {
        if (lifetime.aborted || !frame.isConnected || !allowed(frame.contentWindow)) return false;
        connect(frame.contentWindow);
        const c = link;
        lifetime.addEventListener('abort', () => { if (link === c) disconnect(); }, {once:true});
        return update(c) && valid(c);
      },
      active: () => !!link,
      turn(signal) {
        const c = link;
        if (!update(c) || !valid(c)) return null;
        // Pin the turn to one document. A new page is available only on the next turn.
        const doc = c.doc, page = c.page, revision = c.revision;
        const same = () => valid(c) && c.doc === doc && c.page === page && c.revision === revision;
        let prior = new Map();
        return {
          page: c.page,
          async respond(command) {
            if (!/^[0-9a-f]{32}$/.test(command.action_id) || signal.aborted) return;
            let receipt = { ok: false, page, error: 'Page or control changed; inspect again' };
            try {
              if (!same() || command.page !== page) throw Error('Disconnected');
              if (command.action !== 'snapshot') {
                // An old stream chunk may arrive after the tool has already timed out.
                const start = performance.now();
                await post('/api/agent/browser/actions/' + command.action_id + '/claim',
                  { method: 'POST', body: { page: c.page } });
                if (!same() || signal.aborted || performance.now() - start > 2000) throw Error('Expired');
                const old = prior.get(command.target);
                const latest = read(c.doc, c.page).refs;
                const fresh = latest.get(command.target);
                if (command.action === 'submit') {
                  const q = latest.get('q');
                  const previous = prior.get('q');
                  if (!q || !previous || !q.row.value || q.el !== previous.el ||
                      q.row.value !== previous.row.value || q.el.form !== fresh.el) throw Error('Stale search');
                }
                prior.clear();
                if (!old || !fresh || old.el !== fresh.el || old.button !== fresh.button ||
                    JSON.stringify(old.row) !== JSON.stringify(fresh.row)) throw Error('Stale state');
                act(fresh, command);
                await new Promise(resolve => setTimeout(resolve, 350));
              }
              if (!same() || signal.aborted) throw Error('Disconnected');
              const after = read(c.doc, c.page);
              if (command.action === 'select' || command.action === 'fill') {
                const changed = after.refs.get(command.target);
                if (!changed || changed.el.value !== command.value) throw Error('Value did not stick');
              }
              prior = after.refs;
              receipt = after.snapshot;
              receipt.view.revision = revision;
            } catch (_) {
              prior.clear();
            }
            if (!signal.aborted) await post('/api/agent/browser/actions/' + command.action_id + '/result',
              { method: 'POST', body: receipt });
          }
        };
      }
    };
  };
})();
