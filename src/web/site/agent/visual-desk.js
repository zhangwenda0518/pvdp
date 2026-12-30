/* Conversation-scoped views. Only the registry chooses URLs; no model HTML or selectors. */
(function () {
  'use strict';
  window.PVDPVisualDesk = function ({ trigger, messages, t, table, library, beforeOpen, connectView, locked }) {
    const labels = {
      table: ['Results', '结果表'], map: ['Map', '地图'], photos: ['Photos', '图片'],
      structure: ['3D structure', '三维结构'], tree: ['Trees', '进化树'], profile: ['Profile', '档案']
    };
    const label = key => t(...labels[key]);
    const descriptors = new WeakMap();
    const pdb = /^[1-9][A-Za-z0-9]{3}$/;
    const geoField = it => (it.columns || []).find(k => /^(country|country_name|country_en|nation|国家|国家名称)$/i.test(k));
    const clean = value => typeof value === 'string' ? value.trim().slice(0, 120) : '';
    const node = (tag, cls, text) => {
      const x = document.createElement(tag);
      if (cls) x.className = cls;
      if (text != null) x.textContent = text;
      return x;
    };
    function button(text, fn) {
      const x = node('button', 'ag-btn', text);
      x.type = 'button';
      x.onclick = fn;
      return x;
    }
    function link(text, url) {
      const a = node('a', '', text);
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      return a;
    }
    const dock = node('section', 'vd-dock');
    dock.id = 'ag-visual-desk';
    dock.setAttribute('aria-labelledby', 'vd-title');
    dock.hidden = true;
    const head = node('div', 'vd-head');
    const title = node('strong');
    title.id = 'vd-title';
    const tabs = node('div', 'vd-tabs');
    const body = node('div', 'vd-body');
    const expand = button('', () => size(!document.body.classList.contains('vd-split')));
    expand.classList.add('vd-expand');
    const done = button('', close);
    head.append(title, expand, done);
    dock.append(head, tabs, body);
    document.body.append(dock);
    let controls = new Map();
    let selectedTable = null, current = '', active = null, origin = null;
    function size(split) {
      document.body.classList.toggle('vd-split', split);
      expand.textContent = split ? t('Expand', '放大') : t('Split', '分屏');
    }
    function dispose() {
      controls.clear();
      selectedTable = null;
      if (active) active.abort();
      active = null;
      body.replaceChildren();
    }
    function close() {
      if (dock.hidden) return;
      dispose();
      tabs.replaceChildren();
      dock.hidden = true;
      current = '';
      document.body.classList.remove('vd-split');
      trigger.setAttribute('aria-expanded', 'false');
      if (origin && origin.isConnected) origin.focus({ preventScroll: true });
      origin = null;
    }
    dock.onkeydown = e => { if (e.key === 'Escape' && !e.defaultPrevented) close(); };
    trigger.hidden = false;
    trigger.onclick = () => dock.hidden ? open('table') : close();

    function note(text, error) {
      const p = node('div', 'vd-note', text);
      p.setAttribute('role', error ? 'alert' : 'status');
      body.append(p);
      return p;
    }
    function bar() {
      const x = node('div', 'vd-bar');
      body.append(x);
      return x;
    }
    function options(entries, selected, name, handler) {
      const menu = node('select');
      menu.setAttribute('aria-label', name);
      for (const [i, entry] of entries.entries()) {
        menu.add(new Option(entry[0], String(i), false, entry[1] === selected));
      }
      menu.onchange = () => handler(entries[menu.selectedIndex][1]);
      return menu;
    }
    function results() {
      return Array.from(messages.querySelectorAll('.vd-actions'), x => descriptors.get(x)).filter(Boolean).reverse();
    }
    function open(key, context) {
      if (locked() || !Object.hasOwn(labels, key)) return;
      if (dock.hidden) {
        origin = document.activeElement;
        beforeOpen();
        size(true);
        dock.hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
      }
      dispose();
      active = new AbortController();
      current = key;
      title.textContent = t('Visual workspace', '科研可视化工作台');
      done.textContent = t('Close', '关闭');
      tabs.replaceChildren();
      for (const name of Object.keys(labels)) {
        const tab = button(label(name), () => open(name));
        tab.setAttribute('aria-pressed', String(name === key));
        tabs.append(tab);
        if (name === key) tab.focus({ preventScroll: true });
      }
      const items = results();
      if (key === 'map' && clean(context)) {
        const name = clean(context);
        note(t('Distribution map for: ', '分布地图查询：') + name);
        drawNamedMap(name, active.signal);
      } else if (key === 'table' || key === 'map') {
        const entries = items.filter(it => it.type === 'table' && (key === 'table' || geoField(it)))
          .map((it, i) => [(i + 1) + ' · ' + (it.dataset || it.tool || label('table')) + ' · ' + it.rows.length, it]);
        if (key === 'map') entries.unshift([t('Site overview · all records', '全站概览 · 非当前查询'), null]);
        if (!entries.length) {
          note(t('Run a query returning a table first. Its preview will be available here.', '请先查询表格数据。对话中返回的结果预览将显示在这里。'));
          return;
        }
        const it = entries.some(e => e[1] === context) ? context : entries[0][1];
        bar().append(options(entries, it, t('Data source', '数据来源'), next => open(key, next)));
        if (key === 'table') {
          selectedTable = it;
          if (geoField(it)) bar().append(button(t('Map these rows', '将这些行映射到地图'), () => open('map', it)));
          showTable(it);
        } else if (it) drawMap(it, active.signal);
        else drawNamedMap('', active.signal);
      } else if (key === 'structure') {
        structure(context, items, active.signal);
      } else if (key === 'tree' && context && context.family && context.tree) {
        drawTree({family:clean(context.family), tree:clean(context.tree)}, active.signal);
      } else {
        const routes = {tree:'/reference/phylo/', photos:'/photos/', profile:'/viruspage/'};
        const q = clean(context);
        const form = node('form', 'vd-bar');
        const field = node('input');
        field.type = 'search';
        field.maxLength = 120;
        field.value = q;
        field.placeholder = key === 'tree' ? t('Find in taxonomy', '在分类树中查找') : t('Virus name', '病毒名称');
        field.setAttribute('aria-label', field.placeholder);
        field.required = key === 'profile';
        const go = node('button', 'ag-btn', t('View', '查看'));
        form.append(field, go);
        form.onsubmit = e => { e.preventDefault(); open(key, field.value); };
        body.append(form);
        if (key === 'tree') {
          bar().append(button(t('Molecular trees', '分子进化树'), () => {
            open('tree', { molecular: true });
          }));
          if (context && context.molecular) {
            drawTree({molecular:true}, active.signal);
            return;
          }
          if (context && context.query) drawTree({query: clean(context.query)}, active.signal);
          else if (q) drawTree({query: q}, active.signal);
          return;
        }
        if (key === 'profile' && !q) { field.focus(); return; }
        frame(routes[key], q ? { [key === 'profile' ? 'name' : 'q']: q } : {}, label(key));
      }
    }
    function svgEl(tag, attrs, text) {
      const x = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [k, v] of Object.entries(attrs || {})) x.setAttribute(k, v);
      if (text != null) x.textContent = text;
      return x;
    }
    async function drawNamedMap(name, signal) {
      const status = note(t('Loading native distribution map…', '原生分布地图加载中…'));
      const plot = node('div', 'vd-plot');
      body.append(plot);
      let chart;
      try {
        const [ec, geo, api] = await Promise.all([
          library('echarts', '/lib/echarts.min.js'),
          fetch('/explore/countries/world_countries.geojson', {signal}).then(r => {
            if (!r.ok) throw Error('map');
            return r.json();
          }),
          fetch('/api/v1/reference/refseqs?strict=1&match_rule=exact&page_size=500&q=' +
            encodeURIComponent(name) + '&fields=Country,Country_ISO3', {signal})
            .then(r => r.ok ? r.json() : Promise.reject(Error('api'))).catch(() => null)
        ]);
        if (signal.aborted) return;
        const names = new Map(geo.features.map(f => [String(f.properties.name || '').toLowerCase(), String(f.properties.name || '')]));
        const counts = new Map();
        const rows = api && api.data && Array.isArray(api.data) ? api.data : [];
        let unmatched = 0;
        rows.forEach(row => {
          const raw = String(row.Country || row.Country_ISO3 || '').trim();
          const feature = names.get(raw.toLowerCase());
          if (!feature) { unmatched += 1; return; }
          counts.set(feature, (counts.get(feature) || 0) + 1);
        });
        const points = [];
        counts.forEach((v, k) => points.push({name:k, value:v}));
        status.textContent = t('Native map · preview country counts from matched records. Unmatched: ',
          '原生地图 · 匹配记录的预览国家计数。未匹配：') + unmatched + ' / ' + rows.length;
        if (!ec.getMap('vdNativeCountries')) ec.registerMap('vdNativeCountries', geo);
        chart = ec.init(plot);
        const observer = new ResizeObserver(() => { if (!signal.aborted) chart.resize(); });
        signal.addEventListener('abort', () => { observer.disconnect(); chart.dispose(); }, {once:true});
        observer.observe(plot);
        chart.setOption({
          animation:false,
          tooltip:{trigger:'item', renderMode:'richText', formatter:p => p.name + ' · ' + (Number.isFinite(p.value) ? p.value : '—')},
          visualMap:{min:0, max:Math.max.apply(null, points.map(p => p.value).concat([1])), inRange:{color:['#dceff5','#116596']}, bottom:8, left:10, itemHeight:70},
          series:[{type:'map', map:'vdNativeCountries', roam:true, data:points, selectedMode:false,
            itemStyle:{areaColor:'#eff2f5'}}]
        });
        chart.on('click', p => {
          if (!p || !p.name) return;
          try { document.dispatchEvent(new CustomEvent('pvdp:panel-linkage', {
            detail:{selection:{type:'map', label:p.name, value:String(counts.get(p.name) || 0)}}})); } catch (e) {}
        });
      } catch (_) {
        if (signal.aborted) return;
        plot.remove();
        const empty = note(t('Native map data unavailable. Open the distribution page for full country records.',
          '原生地图数据不可用，可打开分布页面查看完整国家记录。'), true);
      }
    }
    async function drawTree(context, signal) {
      const status = note(t('Loading native phylogeny tree…', '原生系统发育树加载中…'));
      const plot = node('div', 'vd-plot');
      const molecular = !!(context && context.molecular) || !!(context && context.family);
      const url = molecular ? '/reference/phylo/molecular_trees.json' : '/reference/phylo/taxonomy_tree.json';
      try {
        const res = await fetch(url, {signal});
        if (!res.ok) throw Error('tree');
        const doc = await res.json();
        let root = null, requested = '', matched = true;
        if (molecular) {
          if (context && context.molecular && !context.family) {
            // Molecular tab without an explicit family: show the first available tree.
            const fam = (doc.families || [])[0];
            const tree = fam && (fam.trees || [])[0];
            root = tree && tree.tree; requested = fam && fam.family || '';
            matched = !!(root && root.ch);
          } else {
            const fam = (doc.families || []).find(x => x.family === context.family);
            const tree = fam && (fam.trees || []).find(x => x.id === context.tree || x.file === context.tree);
            root = tree && tree.tree; requested = context.family + ' · ' + context.tree;
            matched = !!(root && root.ch);
          }
        } else {
          root = doc.tree || null;
          requested = context && context.query || '';
          if (requested) {
            const find = (n) => {
              if (!n) return null;
              if (String(n.n || '').toLowerCase() === requested.toLowerCase()) return n;
              for (const c of (n.ch || [])) { const hit = find(c); if (hit) return hit; }
              return null;
            };
            const hit = find(root);
            if (hit) root = hit; else matched = false;
          }
        }
        if (!root || !matched) {
          status.setAttribute('role', 'alert');
          status.textContent = t('Selected tree unavailable. No substitute is shown.', '指定树不可用，未展示其他树。');
          return;
        }
        const leaves = [];
        const maxLeaves = 160;
        const walk = (n, depth, path) => {
          if (!n || leaves.length >= maxLeaves) return;
          const kids = Array.isArray(n.ch) ? n.ch : [];
          if (!kids.length || depth <= 0) { leaves.push({node:n, depth, path}); return; }
          kids.forEach(c => walk(c, depth - 1, path.concat([n])));
        };
        walk(root, 5, []);
        const rowH = 18, pad = 12;
        const width = Math.max(460, 120 + 6 * 108);
        const height = Math.max(200, leaves.length * rowH + pad * 2);
        const svg = svgEl('svg', {class:'vd-plot vd-native-tree', viewBox:'0 0 ' + width + ' ' + height,
          role:'img', 'aria-label': context.family || requested || 'Phylogeny tree'});
        svg.style.width = '100%'; svg.style.height = '100%';
        const pos = new Map();
        leaves.forEach((leaf, i) => pos.set(leaf.node, {x: pad + leaf.depth * 108, y: pad + i * rowH + rowH / 2}));
        const drawNode = (n, depth) => {
          if (pos.has(n)) return pos.get(n);
          const kids = Array.isArray(n.ch) ? n.ch : [];
          const pts = kids.map(c => drawNode(c, depth + 1)).filter(Boolean);
          if (!pts.length) return null;
          const p = {x: Math.min.apply(null, pts.map(x => x.x)) - 10,
            y: (Math.min.apply(null, pts.map(x => x.y)) + Math.max.apply(null, pts.map(x => x.y))) / 2};
          pos.set(n, p);
          kids.forEach(c => {
            const cp = pos.get(c);
            if (!cp) return;
            svg.appendChild(svgEl('path', {d:'M ' + p.x + ' ' + p.y + ' H ' + (p.x + 10) + ' V ' + cp.y + ' H ' + cp.x,
              fill:'none', stroke:'#a9bcc9', 'stroke-width':'1.2'}));
          });
          return p;
        };
        drawNode(root, 0);
        pos.forEach((p, n) => {
          if (!p) return;
          const t = svgEl('text', {x:p.x + 4, y:p.y + 3.5, 'font-size':'10', fill:'#243b4a', class:'vd-tree-node'}, String(n.n || '').slice(0, 38));
          t.appendChild(svgEl('title', {}, String(n.n || '')));
          svg.appendChild(t);
        });
        plot.replaceChildren(svg);
        body.append(plot);
        status.textContent = t('Native phylogeny tree · ', '原生系统发育树 · ') + (requested || 'root') +
          ' · ' + leaves.length + t(' visible leaves', ' 个可见叶节点');
      } catch (_) {
        if (signal.aborted) return;
        status.setAttribute('role', 'alert');
        status.textContent = t('Tree data unavailable. Open the phylogeny page.', '系统发育树数据不可用，请打开原页。');
      }
    }
    function frame(path, params, name) {
      const url = new URL(path, location.origin);
      for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
      const row = bar();
      row.append(node('span', '', name), link(t('Open original ↗', '打开原页 ↗'), url.href));
      if (path === '/reference/phylo/' || path === '/photos/' || path === '/viruspage/distribution.html') url.searchParams.set('embed', '1');
      const view = node('iframe');
      view.title = name;
      view.referrerPolicy = 'no-referrer';
      view.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-downloads');
      if (params.tree) {
        // The reference viewer otherwise defaults to the first tree for an unknown ID.
        view.style.visibility = 'hidden';
        const status = note(t('Checking tree selection…', '核对进化树编号…'));
        const fail = () => {
          view.remove();
          status.textContent = t('Selected tree unavailable. No substitute is shown.', '指定树不可用，未展示其他树。');
          status.setAttribute('role', 'alert');
        };
        const timeout = setTimeout(fail, 15000);
        let observer;
        active.signal.addEventListener('abort', () => {
          clearTimeout(timeout);
          if (observer) observer.disconnect();
        }, {once:true});
        view.addEventListener('load', () => {
          const doc = view.contentDocument;
          if (!doc) return;
          const family = doc.getElementById('mfamSel'), tree = doc.getElementById('mtreeSel');
          if (!family || !tree) { clearTimeout(timeout); fail(); return; }
          const check = () => {
            if (!tree.options.length) return;
            observer.disconnect();
            clearTimeout(timeout);
            if (family.value !== params.family || tree.value !== params.tree) { fail(); return; }
            view.style.visibility = '';
            status.remove();
            const update = () => {
              row.firstChild.textContent = family.value + ' · ' + tree.value;
              url.searchParams.set('family', family.value);
              url.searchParams.set('tree', tree.value);
              row.lastChild.href = url.href;
            };
            tree.addEventListener('change', update);
            family.addEventListener('change', update);
          };
          observer = new MutationObserver(check);
          observer.observe(tree, {childList:true});
          check();
        }, {once:true});
      }
      view.src = url.href;
      if (path === '/explore/countries/') {
        const switchMode = index => {
          const list = view.contentDocument?.querySelectorAll('#gvViewTabs > button.gv-sw-label');
          if (list && list[index]) list[index].click();
        };
        controls.set('切换到地球', () => switchMode(0));
        controls.set('切换到平面地图', () => switchMode(1));
      }
      if (connectView) {
        const lifetime = active.signal;
        const connect = button(t('Connect live view', '连接实时视图'), () => {
          const ok = connectView(view, lifetime);
          connect.textContent = ok ? t('Connected · see composer', '已连接 · 见输入框') :
            t('Unavailable · retry', '未就绪 · 重试');
        });
        connect.title = t('Share selected control state and visible counts with the Agent on demand.',
          '按需向智能体提供指定控件状态和可见元素计数。');
        row.insertBefore(connect, row.lastChild);
      }
      body.append(view);
    }
    function showTable(it) {
      const wrap = node('div', 'vd-table');
      wrap.append(table(it.columns, it.rows, null, it));
      body.append(wrap);
      return wrap;
    }
    async function drawMap(it, signal) {
      const field = geoField(it);
      const status = note(t('Matching country names…', '正在匹配国家名称…'));
      const plot = node('div', 'vd-plot');
      body.append(plot);
      let chart;
      try {
        const [ec, geo] = await Promise.all([
          library('echarts', '/lib/echarts.min.js'),
          fetch('/explore/countries/world_countries.geojson', {signal}).then(r => {
            if (!r.ok) throw Error('map');
            return r.json();
          })
        ]);
        if (signal.aborted) return;
        const names = new Map(geo.features.map(f => [f.properties.name.toLowerCase(), f.properties.name]));
        const groups = new Map();
        for (const row of it.rows) {
          const name = names.get(clean(row[field]).toLowerCase());
          if (!groups.has(name)) groups.set(name, []);
          groups.get(name).push(row);
        }
        const missing = (groups.get(undefined) || []).length;
        status.textContent = t('Preview row counts, not prevalence. Exact name matches only. Unmatched: ',
          '仅统计预览行数，不代表流行率。仅匹配底图国家名称，未匹配：') + missing + ' / ' + it.rows.length;
        const entries = [[t('All rows', '全部行'), it.rows]];
        const points = [];
        for (const [name, rows] of groups) {
          entries.push([(name || t('Unmatched', '未匹配')) + ' · ' + rows.length, rows]);
          if (name) points.push({name, value:rows.length});
        }
        const picker = options(entries, it.rows, t('Country', '国家'), filter);
        bar().append(picker);
        let grid = showTable(it);
        function filter(rows) {
          grid.remove();
          grid = showTable({...it, rows, preview_limited:true});
        }
        if (!points.length) { plot.remove(); return; }
        if (!ec.getMap('vdCountries')) ec.registerMap('vdCountries', geo);
        chart = ec.init(plot);
        const observer = new ResizeObserver(() => { if (!signal.aborted) chart.resize(); });
        signal.addEventListener('abort', () => { observer.disconnect(); chart.dispose(); }, {once:true});
        observer.observe(plot);
        chart.setOption({
          animation:false, tooltip:{trigger:'item', renderMode:'richText', formatter:p => p.name + ' · ' + (Number.isFinite(p.value) ? p.value : '—')},
          visualMap:{min:0, max:Math.max(...points.map(p => p.value)), inRange:{color:['#dceff5','#116596']}, bottom:8, left:10, itemHeight:80},
          series:[{type:'map', map:'vdCountries', roam:true, data:points, selectedMode:false, itemStyle:{areaColor:'#eff2f5'}}]
        });
        const zoom = factor => {
          const series = chart.getOption().series[0];
          chart.setOption({series:[{zoom:Math.min(10, Math.max(0.5, (series.zoom || 1)*factor))}]});
        };
        controls.set('放大地图', () => zoom(1.25));
        controls.set('缩小地图', () => zoom(0.8));
        controls.set('重置地图', () => chart.dispatchAction({type:'restore'}));
        picker.parentElement.append(button('+', controls.get('放大地图')), button('−', controls.get('缩小地图')),
          button(t('Reset', '复位'), controls.get('重置地图')));
        chart.on('click', p => {
          const index = entries.findIndex(entry => entry[1] === groups.get(p.name));
          if (index > 0) { picker.selectedIndex = index; filter(entries[index][1]); }
        });
      } catch (_) {
        if (signal.aborted) return;
        plot.remove();
        status.textContent = t('Map unavailable. Inspect the source rows below.', '底图不可用，请查看下方来源表。');
        if (!body.querySelector('.vd-table')) showTable(it);
      }
    }
    function ids(it) {
      const un = it.summary && it.summary.uniprot || {};
      const values = [un.pdb_ids, ...(Array.isArray(un.pdb_examples) ? un.pdb_examples.map(x => x && x.pdb_ids) : [])];
      return [...new Set(values.flat().filter(x => typeof x === 'string' && pdb.test(x)).map(x => x.toUpperCase()))];
    }
    function structure(context, items, signal) {
      const choices = [...new Set(items.filter(x => x.type === 'structure_summary').flatMap(ids))];
      const top = bar();
      const field = node('input');
      field.type = 'search';
      field.placeholder = 'PDB ID';
      field.setAttribute('aria-label', 'PDB ID');
      field.maxLength = 4;
      field.value = clean(context) || choices[0] || '';
      if (choices.length) {
        top.append(options(choices.map(id => [id, id]), field.value, t('From results', '对话编号'), id => { field.value = id; }));
      }
      top.append(field, button(t('Load from RCSB', '从 RCSB 加载'), () => {
        const id = field.value.trim().toUpperCase();
        if (!pdb.test(id)) { field.focus(); status.textContent = t('Check the PDB ID.', '请检查 PDB 编号。'); return; }
        render(id);
      }));
      const file = node('input');
      file.type = 'file';
      file.accept = '.pdb,.cif,.mmcif';
      file.setAttribute('aria-label', t('Local coordinates', '本地结构文件'));
      file.onchange = () => { if (file.files[0]) render('', file.files[0]); };
      bar().append(file);
      const status = note(t('Local files stay here. Loading from RCSB sends only the chosen PDB ID as the query.',
        '本地文件不上传。点击从 RCSB 加载时，查询参数仅包含所选 PDB 编号。'));
      const styles = bar();
      const plot = node('div', 'vd-plot');
      plot.hidden = true;
      body.append(plot);
      let request;
      signal.addEventListener('abort', () => { if (request) request.abort(); }, {once:true});
      async function render(id, local) {
        if (request) request.abort();
        controls.clear();
        request = new AbortController();
        const op = request.signal;
        const cap = 12 * 1024 * 1024;
        plot.replaceChildren();
        plot.hidden = true;
        styles.replaceChildren();
        status.textContent = t('Loading…', '加载中…');
        try {
          let blob = local;
          if (id) {
            styles.append(link('RCSB · ' + id, 'https://www.rcsb.org/structure/' + id));
            const r = await fetch('https://files.rcsb.org/download/' + id + '.cif',
              {signal:op, credentials:'omit', referrerPolicy:'no-referrer', redirect:'error'});
            if (!r.ok || Number(r.headers.get('Content-Length')) > cap) throw Error('source');
            blob = await r.blob();
          }
          if (!blob.size || blob.size > cap || (local && !/\.(pdb|mmcif|cif)$/i.test(local.name))) throw Error('file');
          const text = await blob.text();
          const fmt = local && /\.pdb$/i.test(local.name) ? 'pdb' : 'cif';
          if (!(fmt === 'pdb' ? /^(ATOM  |HETATM)/m : /_atom_site\.Cartn_x/i).test(text)) throw Error('coordinates');
          const mol = await library('$3Dmol', '/lib/3dmol/3Dmol-min.js');
          if (op.aborted) return;
          plot.hidden = false;
          const viewer = mol.createViewer(plot, {backgroundColor:'white'});
          const observer = new ResizeObserver(() => { if (!op.aborted) viewer.resize(); });
          op.addEventListener('abort', () => { observer.disconnect(); viewer.clear(); }, {once:true});
          observer.observe(plot);
          const model = viewer.addModel(text, fmt);
          const atoms = model.selectedAtoms({});
          if (!atoms.length) throw Error('empty');
          function style(spec) { viewer.setStyle({}, spec); viewer.render(); }
          const cartoon = {cartoon:{color:'spectrum'}};
          const sticks = {stick:{radius:0.15}};
          viewer.zoomTo();
          style(atoms.some(a => a.atom === 'CA') ? cartoon : sticks);
          controls.set('切换带状', () => style(cartoon));
          controls.set('切换棒状', () => style(sticks));
          controls.set('复位结构', () => { viewer.zoomTo(); viewer.render(); });
          controls.set('旋转结构', () => { viewer.rotate(30, 'y'); viewer.render(); });
          styles.append(button(t('Rotate', '旋转'), controls.get('旋转结构')),
            button(t('Cartoon', '带状'), () => style(cartoon)),
            button(t('Sticks', '棒状'), () => style(sticks)),
            button(t('Fit', '复位'), () => { viewer.zoomTo(); viewer.render(); }));
          status.textContent = (id || local.name) + ' · ' + atoms.length + t(' atoms · drag to rotate', ' 个原子 · 拖动旋转');
        } catch (_) {
          if (op.aborted) return;
          request.abort();
          plot.hidden = true;
          status.textContent = t('Cannot display. Check WebGL, network or coordinates (PDB/mmCIF ≤ 12 MiB).',
            '显示失败，请检查 WebGL、网络或坐标文件（PDB/mmCIF ≤ 12 MiB）。');
        }
      }
    }
    function attach(card, it) {
      const actions = node('div', 'vd-actions');
      const add = (key, context, title) => {
        const item = button(title || label(key), () => open(key, context));
        item.dataset.view = key;
        actions.append(item);
      };
      if (it.type === 'dashboard' && Array.isArray(it.panels)) {
        // Reuse dashboard data, not frame URLs or model-supplied markup.
        const name = clean(it.identity && it.identity.species);
        for (const panel of it.panels) {
          if (!panel || panel.type !== 'datatable' || !Array.isArray(panel.columns) || !Array.isArray(panel.rows)) continue;
          attach(card, {type:'table', dataset:panel.dataset, columns:panel.columns, rows:panel.rows,
            total:panel.total, source:panel.source, snapshot:it.snapshot, preview_limited:true});
        }
        if (name) {
          add('profile', name);
          add('map', name, t('Distribution', '分布地图'));
          add('photos', name);
        }
      } else if (it.type === 'table' && Array.isArray(it.rows) && it.rows.length && Array.isArray(it.columns) && it.columns.length) {
        add('table', it);
        if (geoField(it)) add('map', it);
        if (it.dataset === 'gallery.photos') add('photos', it.matched_label || it.rows[0].virus);
        if (it.dataset === 'phylo.molecular') {
          const trees = it.rows.filter(r => clean(r.family) && clean(r.id));
          if (trees.length) {
            let selected = trees[0];
            actions.append(options(trees.map(r => [r.family + ' · ' + r.id, r]), selected,
              t('Molecular tree', '分子进化树'), r => { selected = r; }));
            const tree = button(t('Molecular tree', '分子进化树'), () =>
              open('tree', {family:clean(selected.family), tree:clean(selected.id)}));
            tree.dataset.view = 'molecular';
            actions.append(tree);
          }
        }
      } else if (it.type === 'site_view') {
        const q = clean(it.query);
        if (it.view === 'molecular') add('tree', {molecular:true}, t('Molecular trees', '分子进化树'));
        else if (it.view === 'distribution' && q) add('map', q, t('Distribution', '分布地图') + ' · ' + q);
        else if (it.view === 'map') add('map', null, t('Site overview map', '全站概览地图'));
        else if (['photos','tree','profile','structure'].includes(it.view)) {
          const title = it.view === 'tree' ? t('Taxonomy', '分类树') : label(it.view);
          add(it.view, q, title + (q ? ' · ' + q : ''));
        }
      } else if (it.type === 'structure_summary') {
        const first = ids(it)[0];
        add('structure', first || '', label('structure') + (first ? ' · ' + first : ''));
      } else if (it.type === 'profile' && clean(it.name)) {
        add('profile', it.name);
        add('map', it.name, t('Distribution', '分布地图'));
        add('photos', it.name);
        add('tree', it.name, t('Find in taxonomy', '查分类树'));
      }
      if (actions.childElementCount) {
        descriptors.set(actions, it);
        card.append(actions);
      }
    }
    // Keep one entry point per view above the collapsed technical details.
    function shortcuts(box, cards) {
      const seen = new Set();
      const row = node('div', 'vd-actions vd-shortcuts');
      for (const action of cards.querySelectorAll('.vd-actions button[data-view]')) {
        if (seen.has(action.dataset.view)) continue;
        seen.add(action.dataset.view);
        row.append(button(action.textContent, () => action.click()));
      }
      if (row.childElementCount) box.append(row);
    }
    // Consume only exact local UI commands. Never divert a research question or attachment.
    function command(text) {
      if (locked()) return false;
      const cmd = text.trim().replace(/[。！!]$/, '');
      if (!dock.hidden && /^(?:关闭工作台|close workspace)$/i.test(cmd)) { close(); return true; }
      const hit = /^(?:打开|切换到|显示|展示|open\s+|show\s+)(?:一下)?\s*(工作台|结果表|表格|全球地图|地图|图片|图库|进化树|三维结构|蛋白结构|档案|workspace|table|map|photos|tree|structure|profile)$/i.exec(cmd);
      if (hit) {
        const word = hit[1].toLowerCase();
        const key = Object.keys(labels).find(k => k === word || labels[k][1] === word) ||
          ({'全球地图':'map','图库':'photos','蛋白结构':'structure'})[word] || 'table';
        open(key);
        return true;
      }
      if (/^(?:将当前表格显示在地图上|map (?:this|current) table)$/i.test(cmd)) {
        const it = current === 'table' && selectedTable ? selectedTable :
          results().find(item => item.type === 'table');
        if (!it || !geoField(it)) return false;
        open('map', it);
        return true;
      }
      const query = /^(?:打开|查看|展示|显示)\s*([\p{L}\p{N} ._-]{1,80})的(图片|症状照片|档案|分类树|分布地图|全球分布地图)$/u.exec(cmd);
      if (query) {
        open(({'档案':'profile','分类树':'tree','分布地图':'map','全球分布地图':'map'})[query[2]] || 'photos', query[1]);
        return true;
      }
      const id = /^(?:打开|展示|显示|show\s+|open\s+) *PDB\s*[:：]?\s*([1-9][a-z0-9]{3})$/i.exec(cmd);
      if (id) { open('structure', id[1].toUpperCase()); return true; }
      return false;
    }
    function handleView(text) {
      if (dock.hidden || locked()) return false;
      const cmd = text.trim().replace(/[。！!]$/, '');
      if (cmd === '关闭工作台') { close(); return true; }
      const fn = controls.get(cmd);
      if (!fn) return false;
      fn();
      return true;
    }
    return {attach, shortcuts, command, close, handleView};
  };
})();
