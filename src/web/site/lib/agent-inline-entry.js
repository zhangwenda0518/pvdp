/* Inline page-to-Agent entry: carries only public route/entity/filter context. */
(function () {
  'use strict';
  if (location.pathname.indexOf('/agent/') === 0) return;
  var routes = {
    '/viruspage/': ['Virus profile', '病毒档案'],
    '/reference/phylo/': ['Phylogeny', '系统发育'],
    '/phylo/': ['Phylogeny', '系统发育'],
    '/globe/': ['Virus Globe', '三维地球'],
    '/reference/globe/': ['Virus Globe', '三维地球'],
    '/structures3d/': ['Structure atlas', '蛋白质结构'],
    '/distribution/': ['Distribution', '地理分布'],
    '/viruspage/distribution.html': ['Distribution', '地理分布'],
    '/photos/': ['Symptom photos', '症状图片'],
    '/network/': ['Interaction network', '互作网络'],
    '/relations/': ['Relations network', '关系网络'],
    '/diseases/': ['Diseases', '病害与症状'],
    '/primers/': ['Primers', '检测引物'],
    '/primers/search': ['Primers', '检测引物'],
    '/literature/': ['Literature', '文献'],
    '/control/': ['Control measures', '防控措施'],
    '/alerts/': ['Alerts', '疫情预警'],
    '/country/': ['Country profiles', '国家/地区'],
    '/analyze/': ['Analysis workbench', '在线分析'],
    '/full/sequences.html': ['Sequence browser', '序列数据浏览'],
    '/relations/hosts/': ['Host relations', '寄主关系'],
    '/statistics/': ['Statistics', '数据统计'],
    '/statistics/coverage/': ['Data coverage', '数据覆盖'],
    '/explore/': ['Explore', '探索数据'],
    '/explore/countries/': ['Global distribution', '全球分布'],
    '/download.html': ['Downloads', '数据下载'],
    '/api-demo.html': ['API browser', 'API 浏览'],
    '/help/': ['Help center', '帮助中心'],
    '/local-workbench.html': ['Local workbench', '本地工作台']
  };

  // Per-page native SDK component map: each of the 26 public capability pages
  // exposes concrete component ids/types/actions (not only a generic page shell).
  var PAGE_COMPONENTS = {
    '/': [
      {id: 'home_kpis', type: 'dashboard', title: 'Home KPIs', selector: 'main', actions: ['refresh', 'open_page', 'apply_linkage']},
      {id: 'global_search', type: 'filter_bar', title: 'Global search', selector: 'main', actions: ['set_filter', 'search', 'clear_filters', 'apply_linkage']}
    ],
    '/viruspage/': [
      {id: 'identity', type: 'profile', title: 'Virus identity', selector: 'main', actions: ['select_entity', 'apply_linkage', 'open_page']},
      {id: 'profile_filters', type: 'filter_bar', title: 'Profile filters', selector: 'main', actions: ['set_filter', 'clear_filters', 'apply_linkage']},
      {id: 'profile_tables', type: 'datatable', title: 'Profile tables', selector: 'main', actions: ['select_row', 'export_csv', 'set_filter', 'apply_linkage']}
    ],
    '/relations/hosts/': [
      {id: 'host_filters', type: 'filter_bar', title: 'Host filters', selector: 'main', actions: ['set_filter', 'search', 'clear_filters', 'apply_linkage']},
      {id: 'hosts_table', type: 'datatable', title: 'Host range table', selector: 'main', actions: ['select_row', 'sort', 'export_csv', 'apply_linkage']}
    ],
    '/relations/': [
      {id: 'relation_filters', type: 'filter_bar', title: 'Relation filters', selector: 'main', actions: ['set_filter', 'clear_filters', 'apply_linkage']},
      {id: 'triplet_table', type: 'datatable', title: 'Transmission triplets', selector: 'main', actions: ['select_row', 'sort', 'export_csv', 'apply_linkage']},
      {id: 'relation_network', type: 'network_graph', title: 'Relation network', selector: '#chart, main', actions: ['zoom_in', 'zoom_out', 'reset', 'select_entity', 'apply_linkage']}
    ],
    '/network/': [
      {id: 'network_filters', type: 'filter_bar', title: 'Network filters', selector: 'main, #htree-q', actions: ['set_filter', 'search', 'clear_filters', 'apply_linkage']},
      {id: 'interaction_network', type: 'network_graph', title: 'Interaction network', selector: '#chart, main', actions: ['zoom_in', 'zoom_out', 'reset', 'select_entity', 'apply_linkage']}
    ],
    '/viruspage/distribution.html': [
      {id: 'country_map', type: 'geomap', title: 'Country distribution map', selector: '#map-view, main', actions: ['zoom_in', 'zoom_out', 'reset', 'apply_linkage']},
      {id: 'distribution_controls', type: 'filter_bar', title: 'Distribution filters', selector: 'main', actions: ['set_filter', 'clear_filters', 'apply_linkage']},
      {id: 'country_ranking', type: 'datatable', title: 'Country ranking', selector: '#countries, main', actions: ['select_row', 'export_csv', 'apply_linkage']}
    ],
    '/distribution/': [
      {id: 'country_map', type: 'geomap', title: 'Country distribution map', selector: '#map-view, main', actions: ['zoom_in', 'zoom_out', 'reset', 'apply_linkage']},
      {id: 'distribution_controls', type: 'filter_bar', title: 'Distribution filters', selector: 'main', actions: ['set_filter', 'clear_filters', 'apply_linkage']}
    ],
    '/globe/': [
      {id: 'virus_globe', type: 'virus_globe', title: 'Virus similarity globe', selector: 'canvas, main', actions: ['zoom_in', 'zoom_out', 'reset', 'select_entity', 'apply_linkage']},
      {id: 'globe_controls', type: 'filter_bar', title: 'Globe controls', selector: 'main', actions: ['set_filter', 'toggle', 'clear_filters', 'apply_linkage']}
    ],
    '/reference/globe/': [
      {id: 'virus_globe', type: 'virus_globe', title: 'Virus similarity globe', selector: 'canvas, main', actions: ['zoom_in', 'zoom_out', 'reset', 'select_entity', 'apply_linkage']}
    ],
    '/reference/phylo/': [
      {id: 'tree_controls', type: 'filter_bar', title: 'Tree controls', selector: 'main', actions: ['set_filter', 'toggle', 'clear_filters', 'apply_linkage']},
      {id: 'phylogeny', type: 'phylo_tree', title: 'Phylogeny tree', selector: 'svg, main', actions: ['zoom_in', 'zoom_out', 'reset', 'expand', 'collapse', 'export', 'apply_linkage']}
    ],
    '/phylo/': [
      {id: 'tree_controls', type: 'filter_bar', title: 'Tree controls', selector: 'main', actions: ['set_filter', 'toggle', 'clear_filters', 'apply_linkage']},
      {id: 'phylogeny', type: 'phylo_tree', title: 'Phylogeny tree', selector: 'svg, main', actions: ['zoom_in', 'zoom_out', 'reset', 'expand', 'collapse', 'export', 'apply_linkage']}
    ],
    '/structures3d/': [
      {id: 'structure_viewer', type: 'protein_viewer', title: 'Protein structure viewer', selector: '#viewer, main', actions: ['rotate', 'zoom_in', 'zoom_out', 'reset', 'select_entity', 'apply_linkage']},
      {id: 'protein_picker', type: 'filter_bar', title: 'Protein picker', selector: 'main, #search', actions: ['set_filter', 'search', 'clear_filters', 'apply_linkage']}
    ],
    '/photos/': [
      {id: 'photo_filters', type: 'filter_bar', title: 'Photo filters', selector: 'main', actions: ['set_filter', 'search', 'clear_filters', 'apply_linkage']},
      {id: 'photo_gallery', type: 'image_gallery', title: 'Symptom photo gallery', selector: 'main', actions: ['select_entity', 'open', 'next', 'prev', 'apply_linkage']}
    ],
    '/diseases/': [
      {id: 'disease_filters', type: 'filter_bar', title: 'Disease filters', selector: 'main', actions: ['set_filter', 'search', 'clear_filters', 'apply_linkage']},
      {id: 'disease_table', type: 'datatable', title: 'Disease entities', selector: 'main', actions: ['select_row', 'sort', 'export_csv', 'apply_linkage']}
    ],
    '/control/': [
      {id: 'control_filters', type: 'filter_bar', title: 'Control filters', selector: 'main', actions: ['set_filter', 'search', 'clear_filters', 'apply_linkage']},
      {id: 'control_table', type: 'datatable', title: 'Control measures', selector: 'main', actions: ['select_row', 'sort', 'export_csv', 'apply_linkage']}
    ],
    '/primers/': [
      {id: 'primer_filters', type: 'filter_bar', title: 'Primer filters', selector: 'main', actions: ['set_filter', 'search', 'clear_filters', 'apply_linkage']},
      {id: 'primer_table', type: 'datatable', title: 'Primer catalog', selector: 'main', actions: ['select_row', 'sort', 'export_csv', 'apply_linkage']}
    ],
    '/primers/search': [
      {id: 'primer_filters', type: 'filter_bar', title: 'Primer filters', selector: 'main', actions: ['set_filter', 'search', 'clear_filters', 'apply_linkage']},
      {id: 'primer_table', type: 'datatable', title: 'Primer catalog', selector: 'main', actions: ['select_row', 'sort', 'export_csv', 'apply_linkage']}
    ],
    '/full/sequences.html': [
      {id: 'sequence_filters', type: 'filter_bar', title: 'Sequence filters', selector: 'main', actions: ['set_filter', 'search', 'clear_filters', 'apply_linkage']},
      {id: 'sequence_table', type: 'datatable', title: 'Sequence metadata', selector: 'main', actions: ['select_row', 'sort', 'export_csv', 'copy', 'apply_linkage']},
      {id: 'genome_viewer', type: 'genome_viewer', title: 'Genome track', selector: 'main', actions: ['select_entity', 'export_svg', 'zoom_in', 'apply_linkage']}
    ],
    '/literature/': [
      {id: 'literature_filters', type: 'filter_bar', title: 'Literature filters', selector: 'main', actions: ['set_filter', 'search', 'clear_filters', 'apply_linkage']},
      {id: 'literature_results', type: 'literature', title: 'Literature results', selector: 'main', actions: ['select_row', 'open_doi', 'export_csv', 'apply_linkage']}
    ],
    '/knowledge/': [
      {id: 'knowledge_query', type: 'filter_bar', title: 'Knowledge query', selector: 'main, textarea, input[type=search]', actions: ['set_filter', 'search', 'clear_filters', 'apply_linkage']},
      {id: 'knowledge_results', type: 'document', title: 'Knowledge results', selector: 'main', actions: ['select_entity', 'copy', 'apply_linkage']}
    ],
    '/statistics/': [
      {id: 'statistics_scope', type: 'filter_bar', title: 'Statistics scope', selector: 'main', actions: ['set_filter', 'clear_filters', 'apply_linkage']},
      {id: 'statistics_dashboard', type: 'dashboard', title: 'Statistics overview', selector: 'main', actions: ['refresh', 'export_csv', 'apply_linkage']}
    ],
    '/statistics/coverage/': [
      {id: 'coverage_filters', type: 'filter_bar', title: 'Coverage filters', selector: 'main', actions: ['set_filter', 'search', 'clear_filters', 'apply_linkage']},
      {id: 'coverage_table', type: 'datatable', title: 'Coverage matrix', selector: 'main', actions: ['select_row', 'sort', 'export_csv', 'apply_linkage']}
    ],
    '/alerts/': [
      {id: 'alert_filters', type: 'filter_bar', title: 'Alert filters', selector: 'main', actions: ['set_filter', 'search', 'clear_filters', 'apply_linkage']},
      {id: 'alerts_table', type: 'datatable', title: 'Outbreak alerts', selector: 'main', actions: ['select_row', 'sort', 'export_csv', 'apply_linkage']}
    ],
    '/country/': [
      {id: 'country_filters', type: 'filter_bar', title: 'Country filters', selector: 'main', actions: ['set_filter', 'search', 'clear_filters', 'apply_linkage']},
      {id: 'country_profile', type: 'profile', title: 'Country profile', selector: 'main', actions: ['select_entity', 'export_csv', 'apply_linkage', 'open_page']}
    ],
    '/explore/': [
      {id: 'explore_filters', type: 'filter_bar', title: 'Explore filters', selector: 'main', actions: ['set_filter', 'search', 'clear_filters', 'apply_linkage']},
      {id: 'explore_table', type: 'datatable', title: 'Explorer results', selector: 'main', actions: ['select_row', 'sort', 'export_csv', 'apply_linkage']}
    ],
    '/explore/countries/': [
      {id: 'explore_map', type: 'geomap', title: 'Global distribution map', selector: 'main, canvas, svg', actions: ['zoom_in', 'zoom_out', 'reset', 'select_entity', 'apply_linkage']},
      {id: 'explore_table', type: 'datatable', title: 'Country table', selector: 'main', actions: ['select_row', 'sort', 'export_csv', 'apply_linkage']}
    ],
    '/analyze/': [
      {id: 'analyze_tools', type: 'filter_bar', title: 'Analysis tool picker', selector: 'main', actions: ['set_filter', 'select_entity', 'clear_filters', 'apply_linkage']},
      {id: 'analyze_catalog', type: 'datatable', title: 'Analysis catalog', selector: 'main', actions: ['select_row', 'export_csv', 'apply_linkage']}
    ],
    '/local-workbench.html': [
      {id: 'local_tool_picker', type: 'filter_bar', title: 'Local tool picker', selector: 'main', actions: ['set_filter', 'select_entity', 'clear_filters', 'apply_linkage']},
      {id: 'local_workspace', type: 'workspace', title: 'Local workspace', selector: 'main', actions: ['refresh', 'reset', 'apply_linkage']}
    ],
    '/download.html': [
      {id: 'download_filters', type: 'filter_bar', title: 'Download filters', selector: 'main', actions: ['set_filter', 'search', 'clear_filters', 'apply_linkage']},
      {id: 'download_manifest', type: 'datatable', title: 'Download manifest', selector: 'main', actions: ['select_row', 'export_csv', 'apply_linkage']}
    ],
    '/api-demo.html': [
      {id: 'api_endpoint_picker', type: 'filter_bar', title: 'API endpoint picker', selector: 'main', actions: ['set_filter', 'select_entity', 'clear_filters', 'apply_linkage']},
      {id: 'api_catalog', type: 'document', title: 'API documentation', selector: 'main', actions: ['copy', 'apply_linkage']}
    ],
    '/help/': [
      {id: 'help_search', type: 'filter_bar', title: 'Help search', selector: 'main', actions: ['set_filter', 'search', 'clear_filters', 'apply_linkage']},
      {id: 'help_guides', type: 'document', title: 'Help guides', selector: 'main', actions: ['select_entity', 'open_page', 'apply_linkage']}
    ]
  };
  var ROUTE_ALIAS_COMPONENTS = {
    '/viruspage/distribution.html': '/viruspage/distribution.html',
    '/distribution/': '/viruspage/distribution.html',
    '/globe/': '/globe/',
    '/reference/globe/': '/globe/',
    '/reference/phylo/': '/reference/phylo/',
    '/phylo/': '/reference/phylo/',
    '/primers/search': '/primers/',
    '/statistics/coverage/': '/statistics/coverage/',
    '/explore/countries/': '/explore/'
  };
  function info() {
    var path = location.pathname.replace(/index\.html$/, '');
    var hit = routes[path];
    if (!hit && /\/structures3d\//.test(path)) hit = routes['/structures3d/'];
    if (!hit) return null;
    var p = new URLSearchParams(location.search);
    var q = p.get('q') || p.get('name') || p.get('v') || p.get('virus') || p.get('species') || p.get('search') || p.get('iso3') || '';
    if (q && !/^[\p{L}\p{N} .()_/:+-]{1,80}$/u.test(q)) q = '';
    return { path: path, title: hit[0], titleZh: hit[1], query: q };
  }
  function lang() {
    try {
      return (localStorage.getItem('pvdb_lang') || document.documentElement.lang || 'en').toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en';
    } catch (e) { return 'en'; }
  }
  var NON_FILTER_KEYS = { page: 1, page_size: 1, sort: 1, order: 1, embed: 1, lang: 1 };
  function collectFilters() {
    var out = {};
    try {
      var p = new URLSearchParams(location.search);
      p.forEach(function (v, k) {
        var key = String(k || '').slice(0, 40);
        var val = String(v || '').trim();
        if (!key || NON_FILTER_KEYS[key] || !val || val.length > 120 || Object.keys(out).length >= 10) return;
        if (/token|csrf|secret|password|email/i.test(key)) return;
        out[key] = val;
      });
    } catch (e) {}
    try {
      var controls = document.querySelectorAll('main input[id], main select[id], main input[name], main select[name]');
      Array.prototype.forEach.call(controls, function (el) {
        if (Object.keys(out).length >= 12) return;
        var tag = String(el.tagName || '').toLowerCase();
        var type = String(el.type || '').toLowerCase();
        if (type === 'password' || type === 'hidden' || type === 'file' || type === 'email' ||
            type === 'submit' || type === 'button') return;
        var key = String(el.name || el.id || '').trim().slice(0, 40);
        if (!key || /token|csrf|secret|password|key/i.test(key)) return;
        if (type === 'checkbox' || type === 'radio') {
          if (el.checked && el.value && String(el.value).length <= 60) out[key] = String(el.value);
          return;
        }
        var val = String(el.value || '').trim();
        if (val && val.length <= 120) out[key] = val;
      });
    } catch (e) {}
    return out;
  }
  function collectTables() {
    var tables = [];
    var selected = 0;
    var visibleRows = 0;
    try {
      var nodes = document.querySelectorAll('main table, table.dataTable, [role=main] table');
      Array.prototype.forEach.call(nodes, function (t) {
        if (tables.length >= 3 || !t.offsetWidth) return;
        var cols = Array.prototype.slice.call(t.querySelectorAll('thead th')).slice(0, 12)
          .map(function (x) { return String(x.textContent || '').trim(); })
          .filter(Boolean);
        var rows = t.querySelectorAll('tbody tr').length;
        visibleRows += rows;
        var checks = t.querySelectorAll('tbody input[type=checkbox]:checked').length;
        selected += checks;
        tables.push({ columns: cols, rows: rows, selected: checks });
      });
    } catch (e) {}
    return { tables: tables, visible_rows: visibleRows, selected_count: selected };
  }
  function cssEscape(value) {
    var raw = String(value == null ? '' : value);
    return (window.CSS && CSS.escape) ? CSS.escape(raw) : raw.replace(/(["\\])/g, '\\$1');
  }
  function stableSelector(el) {
    if (!el) return '';
    var id = String(el.id || '').trim();
    if (id && id.length <= 80 && !/token|csrf|secret|password|email/i.test(id)) {
      return '#' + cssEscape(id);
    }
    var attrNames = ['data-control-key', 'data-control', 'data-pvdp-action', 'name'];
    for (var a = 0; a < attrNames.length; a++) {
      var attrVal = String(el.getAttribute(attrNames[a]) || '').trim();
      if (!attrVal || attrVal.length > 80 || /token|csrf|secret|password|email/i.test(attrVal)) continue;
      return '[' + attrNames[a] + '="' + cssEscape(attrVal) + '"]';
    }
    var parts = [];
    var cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body && parts.length < 7) {
      var tag = String(cur.tagName || '').toLowerCase();
      if (!tag) break;
      if (cur.id && String(cur.id).length <= 80 && !/token|csrf|secret|password|email/i.test(cur.id)) {
        parts.unshift('#' + cssEscape(cur.id));
        break;
      }
      var parent = cur.parentElement;
      if (!parent) { parts.unshift(tag); break; }
      var same = Array.prototype.filter.call(parent.children || [], function (c) {
        return c && c.tagName === cur.tagName;
      });
      var idx = same.indexOf(cur) + 1;
      parts.unshift(tag + ':nth-of-type(' + (idx > 0 ? idx : 1) + ')');
      cur = parent;
    }
    return parts.join(' > ').slice(0, 220);
  }
  function collectPageControls() {
    var controls = [];
    try {
      var nodes = document.querySelectorAll(
        'main input, main select, main textarea, main button, main a[download], main a[role="button"], main [data-pvdp-action]'
      );
      Array.prototype.forEach.call(nodes, function (el) {
        if (controls.length >= 40) return;
        var tag = String(el.tagName || '').toLowerCase();
        var type = String(el.type || '').toLowerCase();
        if (type === 'password' || type === 'hidden' || type === 'file' || type === 'email') return;
        var rawKey = String(
          el.getAttribute('data-control-key') || el.getAttribute('data-control') ||
          el.name || el.id || el.getAttribute('data-pvdp-action') || ''
        ).trim();
        if (/token|csrf|secret|password|email/i.test(rawKey)) return;
        var isButton = tag === 'button' || (tag === 'input' && (type === 'button' || type === 'submit' || type === 'reset')) ||
          tag === 'a' || !!el.getAttribute('data-pvdp-action');
        var role = isButton ? 'button' : tag;
        var visible = false;
        try {
          visible = !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
        } catch (e) {}
        var label = String(
          el.getAttribute('aria-label') || el.getAttribute('title') ||
          (el.labels && el.labels[0] && el.labels[0].textContent) ||
          el.textContent || el.getAttribute('placeholder') || ''
        ).replace(/\s+/g, ' ').trim().slice(0, 80);
        var item = {
          key: rawKey ? rawKey.slice(0, 60) : '',
          selector: stableSelector(el),
          role: role,
          type: type || (tag === 'select' ? 'select' : tag),
          label: label,
          visible: visible,
          disabled: !!el.disabled,
          actions: isButton ? ['click_control'] : (
            type === 'checkbox' || type === 'radio'
              ? ['toggle', 'set_control']
              : ['set_control', 'set_filter']
          )
        };
        if (el.required) item.required = true;
        if (type === 'checkbox' || type === 'radio') {
          item.checked = !!el.checked;
          if (el.value && String(el.value).length <= 60) item.value = String(el.value);
        } else if (tag === 'select') {
          item.value = String(el.value == null ? '' : el.value).slice(0, 120);
          item.options = Array.prototype.slice.call(el.options || []).slice(0, 12).map(function (opt) {
            return { value: String(opt.value || '').slice(0, 60), label: String(opt.textContent || '').trim().slice(0, 60) };
          });
          if ((el.options || []).length > 12) item.options_truncated = true;
        } else if (!isButton) {
          item.value = String(el.value == null ? '' : el.value).slice(0, 120);
        }
        if (el.form) {
          item.form = String(el.form.id || el.form.name || '').slice(0, 60);
        }
        controls.push(item);
      });
    } catch (e) {}
    return controls;
  }
  function collectPageForms(controls) {
    var forms = [];
    try {
      var nodes = document.querySelectorAll('main form');
      Array.prototype.forEach.call(nodes, function (form, idx) {
        if (forms.length >= 8) return;
        var formId = String(form.id || form.name || ('form_' + (idx + 1))).slice(0, 60);
        var members = [];
        controls.forEach(function (c) {
          if (c && c.form === formId && c.key && members.indexOf(c.key) < 0 && members.length < 20) {
            members.push(c.key);
          }
        });
        forms.push({
          id: formId,
          method: String(form.getAttribute('method') || 'get').toLowerCase().slice(0, 8),
          controls: members
        });
      });
    } catch (e) {}
    return forms;
  }
  function selectionOf(ctx, filters, tableInfo) {
    if (ctx.query) return { label: ctx.query, value: ctx.query, path: ctx.path };
    if (tableInfo.selected_count > 0) {
      return { label: String(tableInfo.selected_count) + (lang() === 'zh' ? ' 条已选记录' : ' selected rows'),
               value: String(tableInfo.selected_count), path: ctx.path };
    }
    return null;
  }
  function stateOf(ctx) {
    var filters = collectFilters();
    var tableInfo = collectTables();
    var controls = collectPageControls();
    var forms = collectPageForms(controls);
    var selection = selectionOf(ctx, filters, tableInfo);
    var app = ctx.path === '/viruspage/' && document.getElementById('app');
    var slug = app && !app.hidden && app.dataset.profileSlug;
    var source = slug ? '/viruspage/?v=' + encodeURIComponent(slug) + (location.hash === '#ai' ? '#ai' : '') : ctx.path;
    var entity = null;
    try {
      if (window.PVDB_PAGE_ENTITY && typeof window.PVDB_PAGE_ENTITY === 'object') {
        entity = JSON.parse(JSON.stringify(window.PVDB_PAGE_ENTITY));
      }
    } catch (e) {}
    var out = {
      path: ctx.path, title: ctx.title, language: lang() === 'zh' ? 'zh' : 'en',
      query: ctx.query, filters: filters,
      dataset: filters.dataset || '', data_scope: filters.data_scope || '',
      tables: tableInfo.tables, visible_rows: tableInfo.visible_rows,
      selected_count: tableInfo.selected_count, selection: selection,
      controls: controls, forms: forms,
      source_page: source,
      url: location.pathname + location.search, hasAskAgent: true,
      contract_version: (window.PVDPAgent && window.PVDPAgent.contract_version) || 'pvdb-website-contract/2',
      page_entity: entity
    };
    if (window.PVDPAgent && typeof window.PVDPAgent.snapshotVersion === 'function') {
      out.snapshot_version = window.PVDPAgent.snapshotVersion(out);
    }
    return out;
  }
  // Cross-page filter memory: persist non-sensitive filters per public route
  // in localStorage and restore them (URL + matching controls) when the user
  // returns without explicit query parameters. Explicit URLs always win.
  var FILTER_MEM_KEY = 'pvdp_filter_memory_v1';
  var FILTER_MEM_TTL_MS = 7 * 24 * 3600 * 1000;
  function cleanMemoryFilters(filters) {
    var clean = {};
    Object.keys(filters || {}).forEach(function (k) {
      if (Object.keys(clean).length >= 10) return;
      if (NON_FILTER_KEYS[k] || /token|csrf|secret|password|email/i.test(k)) return;
      var v = String(filters[k] == null ? '' : filters[k]).trim();
      if (k && v && v.length <= 120) clean[k] = v;
    });
    return clean;
  }
  function readFilterMemory() {
    try {
      var all = JSON.parse(localStorage.getItem(FILTER_MEM_KEY) || '{}');
      if (!all || typeof all !== 'object') return {};
      var now = Date.now(), changed = false;
      Object.keys(all).forEach(function (k) {
        var e = all[k];
        if (!e || typeof e !== 'object' || !e.filters || now - Number(e.at || 0) > FILTER_MEM_TTL_MS) {
          delete all[k]; changed = true;
        }
      });
      if (changed) try { localStorage.setItem(FILTER_MEM_KEY, JSON.stringify(all)); } catch (e) {}
      return all;
    } catch (e) { return {}; }
  }
  function writeFilterMemory(path, filters) {
    try {
      var all = readFilterMemory();
      var clean = cleanMemoryFilters(filters);
      if (Object.keys(clean).length) all[path] = { filters: clean, at: Date.now() };
      else delete all[path];
      localStorage.setItem(FILTER_MEM_KEY, JSON.stringify(all));
    } catch (e) {}
  }
  function rememberCurrentFilters(ctx) {
    try {
      // /analyze/ manages its own sessionStorage draft; generic URL/query
      // filter memory would rewrite the URL and overwrite the workbench state.
      if (ctx && ctx.path === '/analyze/') return;
      var st = stateOf(ctx);
      var fromState = st.filters && typeof st.filters === 'object' ? st.filters : {};
      writeFilterMemory(ctx.path, fromState);
    } catch (e) {}
  }
  function showRestoreNotice(ctx, keys) {
    try {
      var old = document.getElementById('pvdb-filter-restored');
      if (old && old.parentNode) old.parentNode.removeChild(old);
      var note = document.createElement('div');
      note.id = 'pvdb-filter-restored';
      note.setAttribute('role', 'status');
      note.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:9991;background:#0f4c5c;color:#fff;border-radius:10px;padding:8px 10px;font:600 12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.22);display:flex;align-items:center;gap:8px;max-width:min(420px,calc(100vw - 32px))';
      var text = document.createElement('span');
      text.textContent = (lang() === 'zh' ? '已恢复上次筛选：' : 'Restored last filters: ') + keys.join(', ');
      var clear = document.createElement('button');
      clear.type = 'button';
      clear.textContent = lang() === 'zh' ? '清除' : 'Clear';
      clear.style.cssText = 'border:0;border-radius:6px;padding:3px 8px;cursor:pointer;background:#ffffff;color:#0f4c5c;font:inherit';
      clear.onclick = function () {
        writeFilterMemory(ctx.path, {});
        try { history.replaceState(null, '', location.pathname); } catch (e) {}
        if (note.parentNode) note.parentNode.removeChild(note);
        location.reload();
      };
      var close = document.createElement('button');
      close.type = 'button';
      close.textContent = '×';
      close.setAttribute('aria-label', 'Dismiss');
      close.style.cssText = 'border:0;background:transparent;color:#fff;font-size:16px;cursor:pointer;line-height:1';
      close.onclick = function () { if (note.parentNode) note.parentNode.removeChild(note); };
      note.append(text, clear, close);
      document.body.appendChild(note);
    } catch (e) {}
  }
  function restoreFilterMemory(ctx) {
    if (ctx && ctx.path === '/analyze/') {
      writeFilterMemory(ctx.path, {});
      return;
    }
    var mem = readFilterMemory()[ctx.path];
    if (!mem || !mem.filters) return;
    var explicit = false;
    try {
      new URLSearchParams(location.search).forEach(function (v, k) {
        if (v && !NON_FILTER_KEYS[k]) explicit = true;
      });
    } catch (e) {}
    if (explicit) { rememberCurrentFilters(ctx); return; }
    var clean = cleanMemoryFilters(mem.filters);
    var keys = Object.keys(clean);
    if (!keys.length) { writeFilterMemory(ctx.path, {}); return; }
    try {
      var p = new URLSearchParams();
      keys.forEach(function (k) { p.set(k, clean[k]); });
      history.replaceState(null, '', location.pathname + '?' + p.toString() + (location.hash || ''));
    } catch (e) {}
    var settled = false;
    function tryApply() {
      if (settled) return true;
      var controls = document.querySelectorAll('main input, main select, main textarea, #q, #family, #search');
      var matched = 0, applied = 0;
      Array.prototype.forEach.call(controls, function (el) {
        var key = String(el.name || el.id || '').trim();
        if (!key) return;
        var val;
        if (Object.prototype.hasOwnProperty.call(clean, key)) val = clean[key];
        else if (key.indexOf('filter-') === 0 && Object.prototype.hasOwnProperty.call(clean, key.slice(7))) val = clean[key.slice(7)];
        else return;
        var type = String(el.type || '').toLowerCase();
        if (type === 'password' || type === 'hidden' || type === 'file') return;
        matched += 1;
        if (el.tagName === 'SELECT') {
          var has = Array.prototype.some.call(el.options || [], function (o) {
            return String(o.value) === val || String(o.textContent || '').trim() === val;
          });
          if (!has) return;
        }
        if (String(el.value || '') !== val) {
          el.value = val;
          try {
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          } catch (e) {}
        }
        applied += 1;
      });
      if (matched > 0 && applied > 0) { settled = true; return true; }
      return false;
    }
    if (!tryApply()) {
      var tries = 0;
      var timer = setInterval(function () {
        tries += 1;
        if (tryApply() || tries >= 20) clearInterval(timer);
      }, 150);
    }
    showRestoreNotice(ctx, keys);
  }

  // ------------------------------------------------------ native SDK components
  function pageSpecs(ctx) {
    if (PAGE_COMPONENTS[ctx.path]) return PAGE_COMPONENTS[ctx.path];
    if (ROUTE_ALIAS_COMPONENTS[ctx.path] && PAGE_COMPONENTS[ROUTE_ALIAS_COMPONENTS[ctx.path]]) {
      return PAGE_COMPONENTS[ROUTE_ALIAS_COMPONENTS[ctx.path]];
    }
    if (PAGE_COMPONENTS[ctx.path + '/']) return PAGE_COMPONENTS[ctx.path + '/'];
    return [{id: 'page_shell', type: 'page_context', title: ctx.title, selector: 'main', actions: ['set_filter', 'clear_filters', 'apply_linkage']}];
  }
  function compRoot(selector) {
    try {
      if (!selector) return document.querySelector('main') || document.body;
      var parts = String(selector).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      for (var i = 0; i < parts.length; i++) {
        var el = document.querySelector(parts[i]);
        if (el) return el;
      }
      return document.querySelector('main') || document.body;
    } catch (e) { return document.body; }
  }
  function findControl(key, root) {
    if (!key) return null;
    var k = String(key);
    var esc = (window.CSS && CSS.escape) ? CSS.escape(k) : k.replace(/"/g, '\\"');
    var scope = root || document;
    var selectors = ['#' + esc, '[name="' + esc + '"]', '[data-control-key="' + esc + '"]', '[data-control="' + esc + '"]'];
    for (var i = 0; i < selectors.length; i++) {
      try {
        var hit = scope.querySelector(selectors[i]);
        if (hit) return hit;
      } catch (e) {}
    }
    return null;
  }
  function componentFields(root) {
    var out = {};
    try {
      var nodes = (root || document).querySelectorAll('input, select, textarea');
      Array.prototype.forEach.call(nodes, function (el) {
        if (Object.keys(out).length >= 20) return;
        var key = String(el.name || el.id || el.getAttribute('data-control-key') || '').trim();
        if (!key || /token|csrf|secret|password/i.test(key)) return;
        var type = String(el.type || '').toLowerCase();
        if (type === 'password' || type === 'hidden' || type === 'file' || type === 'submit' || type === 'button') return;
        if (type === 'checkbox' || type === 'radio') { out[key] = el.checked ? (el.value || true) : false; return; }
        var val = String(el.value == null ? '' : el.value).trim();
        if (val.length <= 160) out[key] = val;
      });
    } catch (e) {}
    return out;
  }
  function componentTable(root) {
    var table = null;
    try { table = (root || document).querySelector('table'); } catch (e) {}
    if (!table) return {columns: [], rows: [], total: 0};
    var cols = Array.prototype.slice.call(table.querySelectorAll('thead th')).map(function (x) {
      return String(x.textContent || '').trim();
    }).filter(Boolean);
    var rows = Array.prototype.slice.call(table.querySelectorAll('tbody tr')).slice(0, 40).map(function (tr) {
      return Array.prototype.slice.call(tr.cells || []).map(function (td) { return String(td.textContent || '').trim().slice(0, 240); });
    });
    if (!cols.length && rows.length) {
      cols = rows[0].map(function (_, i) { return 'col' + (i + 1); });
    }
    return {columns: cols, rows: rows, total: table.querySelectorAll('tbody tr').length};
  }
  function setControl(el, value) {
    if (!el) return false;
    var before = el.type === 'checkbox' ? !!el.checked : String(el.value == null ? '' : el.value);
    if (el.type === 'checkbox') {
      el.checked = value === true || value === 'true' || value === '1' || value === 1;
    } else if (el.tagName === 'SELECT') {
      var match = false;
      Array.prototype.forEach.call(el.options || [], function (opt) {
        if (String(opt.value) === String(value) || String(opt.textContent || '').trim() === String(value)) {
          el.value = opt.value; match = true;
        }
      });
      if (!match) return false;
    } else {
      el.value = String(value == null ? '' : value);
    }
    try {
      el.dispatchEvent(new Event('input', {bubbles: true}));
      el.dispatchEvent(new Event('change', {bubbles: true}));
    } catch (e) {}
    var after = el.type === 'checkbox' ? !!el.checked : String(el.value == null ? '' : el.value);
    return before !== after;
  }
  function makePageComponent(ctx, spec, openWithHandoff, lastActions) {
    var id = 'page:' + ctx.path + ':' + spec.id;
    lastActions[spec.id] = lastActions[spec.id] || '';
    function root() { return compRoot(spec.selector); }
    function state() {
      var r = root();
      var fields = componentFields(r);
      var table = componentTable(r);
      var selection = null;
      try {
        if (window.PVDPAgent && window.PVDPAgent.getSelection) selection = window.PVDPAgent.getSelection();
      } catch (e) {}
      var tableSample = [];
      if (table.rows.length) {
        tableSample.push(table.rows[0]);
        if (table.rows.length > 1) tableSample.push(table.rows[table.rows.length - 1]);
      }
      var sortState = [];
      try {
        Array.prototype.forEach.call((r || document).querySelectorAll('table thead th[aria-sort]'), function (th) {
          if (sortState.length < 8) sortState.push(String(th.getAttribute('aria-sort') || ''));
        });
      } catch (e) {}
      var dialog = null;
      try {
        dialog = document.querySelector('[role=dialog], dialog[open], .modal.open, .lightbox.open, .pvdb-modal.open');
      } catch (e) {}
      var media = [];
      try {
        var pool = Array.prototype.slice.call((r || document).querySelectorAll('img')).slice(0, 4);
        if (dialog) pool = pool.concat(Array.prototype.slice.call(dialog.querySelectorAll('img')).slice(0, 2));
        media = pool.map(function (img) {
          return String(img.currentSrc || img.src || '').slice(0, 180) + '|' + String(img.alt || '').slice(0, 60);
        });
      } catch (e) {}
      var out = {
        path: ctx.path, component: spec.id, type: spec.type || 'component',
        selector_found: !!r, visible: true, fields: fields,
        filters: collectFilters(), rows: table.total, columns: table.columns.slice(0, 20),
        last_action: lastActions[spec.id] || '', query: ctx.query || '',
        selection: selection,
        table_sample: tableSample, table_sort: sortState,
        visible_dialog: dialog ? String(dialog.id || dialog.className || 'dialog').slice(0, 100) : '',
        visible_media: media
      };
      if (window.PVDPAgent && typeof window.PVDPAgent.snapshotVersion === 'function') {
        out.snapshot_version = window.PVDPAgent.snapshotVersion(out);
      }
      return out;
    }
    function run(action, params) {
      action = String(action || '').toLowerCase();
      params = params && typeof params === 'object' ? params : {};
      var rootEl = root();
      if (action === 'set_filter' || action === 'filter_text' || action === 'filter') {
        var key = params.key || params.name || params.field || params.id || '';
        var el = findControl(key, rootEl) || findControl(key, document);
        if (!el && !key) {
          el = rootEl.querySelector('input[type=search], input[type=text], select');
        }
        if (!el) return {ok: false, verified: false, error: 'control_not_found'};
        var changed = setControl(el, params.value == null ? '' : params.value);
        if (params.force_change !== true && !changed && String(el.value) !== String(params.value == null ? '' : params.value)) {
          return {ok: false, verified: false, error: 'value_not_applied'};
        }
        return {ok: true, verified: changed, status: changed ? 'completed' : 'unverified',
          key: key || el.name || el.id || '', value: String(el.value == null ? '' : el.value)};
      }
      if (action === 'clear_filters') {
        var changedCount = 0;
        Array.prototype.forEach.call((rootEl || document).querySelectorAll('input, select'), function (el) {
          var type = String(el.type || '').toLowerCase();
          if (type === 'hidden' || type === 'file' || type === 'submit' || type === 'button' || el.disabled) return;
          if (type === 'checkbox' || type === 'radio') return;
          if (el.tagName === 'SELECT') {
            if (el.selectedIndex > 0) { el.selectedIndex = 0; changedCount += 1; }
          } else if (String(el.value || '')) {
            el.value = ''; changedCount += 1;
          } else return;
          try { el.dispatchEvent(new Event('input', {bubbles: true})); el.dispatchEvent(new Event('change', {bubbles: true})); } catch (e) {}
        });
        return {ok: true, verified: changedCount > 0,
          status: changedCount > 0 ? 'completed' : 'unverified', changed: changedCount};
      }
      if (action === 'search') {
        var q = params.query != null ? params.query : (params.value != null ? params.value : (ctx.query || ''));
        var input = findControl(params.key || '', rootEl) || rootEl.querySelector('input[type=search], input[name=q], input#q, input#search');
        if (!input) return {ok: false, verified: false, error: 'search_input_not_found'};
        var changedQ = setControl(input, q);
        return {ok: true, verified: changedQ, status: changedQ ? 'completed' : 'unverified',
          query: String(q || ''), key: input.name || input.id || ''};
      }
      if (action === 'sort') {
        var wantedSort = String(params.column || params.key || '').trim().toLowerCase();
        if (!wantedSort) return {ok: false, verified: false, error: 'column_required'};
        var headers = Array.prototype.slice.call((rootEl || document).querySelectorAll('table th'));
        var th = headers.filter(function (node) {
          return String(node.textContent || '').trim().toLowerCase() === wantedSort;
        })[0];
        if (!th) return {ok: false, verified: false, error: 'column_not_found'};
        var order = String(params.order || 'asc').toLowerCase() === 'desc' ? 'desc' : 'asc';
        var currentSort = String(th.getAttribute('aria-sort') || '').toLowerCase();
        if ((order === 'asc' && currentSort === 'ascending') ||
            (order === 'desc' && currentSort === 'descending')) {
          return {ok: true, verified: false, status: 'already_sorted', column: wantedSort, order: order};
        }
        try { th.click(); } catch (e) { return {ok: false, verified: false, error: 'sort_click_failed'}; }
        return {ok: true, verified: false, status: 'dispatched_unverified',
          column: wantedSort, order: order, verifier: 'table state diff'};
      }
      if (action === 'select_row') {
        var rows = Array.prototype.slice.call(rootEl.querySelectorAll('tbody tr'));
        if (!rows.length) return {ok: false, verified: false, error: 'row_not_found'};
        var row = null;
        if (params.label) {
          var needle = String(params.label).toLowerCase();
          row = rows.filter(function (tr) { return String(tr.textContent || '').toLowerCase().indexOf(needle) >= 0; })[0] || null;
        } else {
          row = rows[Math.max(0, Math.min(rows.length - 1, Number(params.index || 0)))];
        }
        if (!row) return {ok: false, verified: false, error: 'row_not_found'};
        var cells = Array.prototype.slice.call(row.cells || []).map(function (c) { return String(c.textContent || '').trim(); });
        var label = cells.slice(0, 2).filter(Boolean).join(' · ');
        try { row.click(); } catch (e) {}
        if (window.PVDPAgent && window.PVDPAgent.setSelection) {
          window.PVDPAgent.setSelection({label: label, value: String(params.index || 0), component: id, path: ctx.path});
        }
        return {ok: true, verified: false, status: 'selection_updated', label: label, index: rows.indexOf(row)};
      }
      if (action === 'select_entity') {
        var labelE = String(params.label || params.value || params.entity || ctx.query || '').trim();
        if (!labelE) return {ok: false, verified: false, error: 'label_required'};
        var beforeSel = null;
        try { beforeSel = window.PVDPAgent && window.PVDPAgent.getSelection ? window.PVDPAgent.getSelection() : null; } catch (e) {}
        if (window.PVDPAgent && window.PVDPAgent.setSelection) {
          window.PVDPAgent.setSelection({label: labelE, path: ctx.path, component: id});
        }
        var afterSel = null;
        try { afterSel = window.PVDPAgent && window.PVDPAgent.getSelection ? window.PVDPAgent.getSelection() : null; } catch (e) {}
        return {ok: true, verified: JSON.stringify(beforeSel) !== JSON.stringify(afterSel),
          status: 'selection_updated', label: labelE};
      }
      if (action === 'select_segment') {
        var segs = Array.prototype.slice.call((rootEl || document).querySelectorAll('[data-segment], .segment, [data-track-segment]'));
        var seg = null;
        if (params.label) {
          var needleSeg = String(params.label).toLowerCase();
          seg = segs.filter(function (node) {
            return String(node.textContent || node.getAttribute('data-segment') || '').toLowerCase().indexOf(needleSeg) >= 0;
          })[0] || null;
        } else if (params.index != null) {
          seg = segs[Math.max(0, Math.min(segs.length - 1, Number(params.index) || 0))] || null;
        }
        if (!seg) return {ok: false, verified: false, error: 'segment_not_found'};
        var segLabel = String(params.label || seg.getAttribute('data-segment') || seg.textContent || '').trim().slice(0, 160);
        try { seg.click(); } catch (e) {}
        if (window.PVDPAgent && window.PVDPAgent.setSelection) {
          window.PVDPAgent.setSelection({label: segLabel, index: params.index, component: id, path: ctx.path});
        }
        return {ok: true, verified: false, status: 'selection_updated', label: segLabel};
      }
      if (action === 'page') {
        var pageDir = String(params.direction || '').toLowerCase();
        var pageControls = Array.prototype.slice.call((rootEl || document).querySelectorAll('button, a[role=button], [data-page]'));
        var pageNode = pageControls.filter(function (node) {
          var label = (String(node.textContent || '') + ' ' + String(node.getAttribute('aria-label') || '') + ' ' +
            String(node.getAttribute('title') || '')).trim().toLowerCase();
          if (params.page != null) {
            return String(node.getAttribute('data-page') || node.textContent || '').trim() === String(params.page);
          }
          if (pageDir === 'prev') return /prev|上一|‹|«|</.test(label);
          return /next|下一|›|»|>/.test(label);
        })[0];
        if (!pageNode || pageNode.disabled) return {ok: false, verified: false, error: 'page_control_not_found'};
        try { pageNode.click(); } catch (e) { return {ok: false, verified: false, error: 'page_click_failed'}; }
        return {ok: true, verified: false, status: 'dispatched_unverified',
          page: params.page != null ? params.page : pageDir || 'next', verifier: 'table state diff'};
      }
      if (action === 'open') {
        var items = Array.prototype.slice.call((rootEl || document).querySelectorAll('img, a[href], .gallery-item, .photo-card, figure'));
        var item = null;
        if (params.url) {
          var wantedUrl = String(params.url);
          item = items.filter(function (node) {
            return String(node.getAttribute && node.getAttribute('href') || node.currentSrc || node.src || '').indexOf(wantedUrl) >= 0;
          })[0] || null;
        }
        if (!item && params.index != null) item = items[Math.max(0, Math.min(items.length - 1, Number(params.index) || 0))] || null;
        if (!item) return {ok: false, verified: false, error: 'gallery_item_not_found'};
        var targetOpen = item.closest && item.closest('a, button') || item;
        var itemLabel = String((item.getAttribute && item.getAttribute('alt')) || item.textContent || '').trim().slice(0, 160);
        try { targetOpen.click(); } catch (e) { return {ok: false, verified: false, error: 'open_click_failed'}; }
        if (window.PVDPAgent && window.PVDPAgent.setSelection) {
          window.PVDPAgent.setSelection({label: itemLabel || String(params.index || 0), url: params.url || '', component: id, path: ctx.path});
        }
        return {ok: true, verified: false, status: 'dispatched_unverified', label: itemLabel};
      }
      if (action === 'next' || action === 'prev') {
        var navRegex = action === 'next' ? /next|下一|›|»/i : /prev|上一|‹|«/i;
        var navButtons = Array.prototype.slice.call(document.querySelectorAll('button, a[role=button], [aria-label]'));
        var navBtn = navButtons.filter(function (node) {
          var label = String(node.textContent || '') + ' ' + String(node.getAttribute('aria-label') || '') + ' ' + String(node.getAttribute('title') || '');
          return navRegex.test(label) && !node.disabled;
        })[0];
        if (!navBtn) return {ok: false, verified: false, error: action + '_control_not_found'};
        try { navBtn.click(); } catch (e) { return {ok: false, verified: false, error: action + '_click_failed'}; }
        return {ok: true, verified: false, status: 'dispatched_unverified', action: action};
      }
      if (action === 'close') {
        var activeBox = document.querySelector('[role=dialog], dialog[open], .modal.open, .lightbox.open, .pvdb-modal.open');
        if (!activeBox) return {ok: false, verified: false, error: 'dialog_not_open'};
        var closeBtn = activeBox.querySelector('[data-close], .close, [aria-label*="close" i], [aria-label*="关闭"], button');
        if (!closeBtn) return {ok: false, verified: false, error: 'close_control_not_found'};
        try { closeBtn.click(); } catch (e) { return {ok: false, verified: false, error: 'close_click_failed'}; }
        return {ok: true, verified: false, status: 'dispatched_unverified'};
      }
      if (action === 'copy') {
        var copyText = params.text != null ? String(params.text) : '';
        if (!copyText && window.PVDPAgent && window.PVDPAgent.getSelection) {
          var copySel = window.PVDPAgent.getSelection();
          copyText = copySel && (copySel.label || copySel.value) ? String(copySel.label || copySel.value) : '';
        }
        if (!copyText) {
          var firstRow = (rootEl || document).querySelector('tbody tr');
          copyText = String(firstRow && firstRow.textContent || '').trim();
        }
        if (!copyText || !navigator.clipboard || !navigator.clipboard.writeText) {
          return {ok: false, verified: false, error: 'clipboard_unavailable'};
        }
        return navigator.clipboard.writeText(copyText).then(function () {
          return {ok: true, verified: true, status: 'completed', chars: copyText.length};
        }).catch(function () {
          return {ok: false, verified: false, error: 'clipboard_denied'};
        });
      }
      if (action === 'toggle') {
        var box = findControl(params.key || '', rootEl) || rootEl.querySelector('input[type=checkbox]');
        if (!box) return {ok: false, verified: false, error: 'checkbox_not_found'};
        var changedToggle = setControl(box, box.type === 'checkbox' ? !box.checked : params.value);
        return {ok: true, verified: changedToggle,
          status: changedToggle ? 'completed' : 'unverified', checked: !!box.checked};
      }
      if (action === 'export' || action === 'export_csv' || action === 'export_svg' || action === 'export_png' ||
          action === 'export_json' || action === 'export_tsv' || action === 'export_excel' || action === 'download') {
        var fmt = String(params.format || action.replace('export_', '')).toLowerCase();
        if (action === 'download') fmt = String(params.format || '').toLowerCase();
        var buttons = Array.prototype.slice.call((rootEl || document).querySelectorAll('a[download], a[href*=".csv"], a[href*=".svg"], a[href*=".png"], button'));
        var hit = buttons.filter(function (b) {
          var txt = String(b.textContent || '').toLowerCase() + ' ' + String(b.getAttribute('download') || '').toLowerCase() + ' ' + String(b.getAttribute('href') || '').toLowerCase();
          if (!fmt) return !!b.getAttribute('download') || txt.indexOf('download') >= 0 || txt.indexOf('导出') >= 0;
          return txt.indexOf(fmt) >= 0;
        })[0];
        if (!hit) return {ok: false, verified: false, error: 'export_not_found'};
        try {
          hit.click();
          return {ok: true, verified: false, status: 'download_dispatched_unverified', format: fmt,
            target: String(hit.getAttribute('href') || hit.getAttribute('download') || '').slice(0, 300),
            verifier: 'download_ack required from the browser'};
        } catch (e) { return {ok: false, verified: false, status: 'failed', error: 'click_failed'}; }
      }
      if (action === 'apply_linkage') {
        if (!window.PVDPAgent || typeof window.PVDPAgent.applyLinkage !== 'function') {
          return {ok: false, verified: false, error: 'linkage_unavailable'};
        }
        var res = window.PVDPAgent.applyLinkage(params.selection || null, params.tokens || []);
        return {ok: true, verified: !!res.active, status: res.active ? 'completed' : 'unverified',
          matched: res.matched, applied: res.applied, hidden: res.hidden};
      }
      if (action === 'clear_linkage') {
        var beforeLinkage = '';
        var afterLinkage = '';
        try { beforeLinkage = JSON.stringify(window.PVDPAgent.getLinkageState()); } catch (e) {}
        if (!window.PVDPAgent || typeof window.PVDPAgent.clearLinkage !== 'function') {
          return {ok: false, verified: false, error: 'linkage_unavailable'};
        }
        window.PVDPAgent.clearLinkage();
        try { afterLinkage = JSON.stringify(window.PVDPAgent.getLinkageState()); } catch (e) {}
        return {ok: true, verified: beforeLinkage !== afterLinkage,
          status: beforeLinkage !== afterLinkage ? 'completed' : 'unverified'};
      }
      if (action === 'ask_agent') {
        openWithHandoff();
        return {ok: true, verified: false, status: 'handoff_dispatched_unverified'};
      }
      if (action === 'open_page') {
        var targetUrl = String(params.url || (ctx.path + (ctx.query ? '?q=' + encodeURIComponent(ctx.query) : '')));
        if (targetUrl.charAt(0) !== '/' || targetUrl.indexOf('//') === 0 || targetUrl.indexOf('..') >= 0) {
          return {ok: false, verified: false, error: 'invalid_navigation_target'};
        }
        return {ok: true, verified: false, status: 'navigation_prepared',
          requires_client_navigation: true,
          url: targetUrl};
      }
      if (action === 'refresh' || action === 'reset') {
        try { document.dispatchEvent(new CustomEvent('pvdb:page-refresh', {detail: {component: id, action: action}})); } catch (e) {}
        return {ok: true, verified: false, status: 'event_dispatched_unverified', action: action};
      }
      if (action === 'zoom_in' || action === 'zoom_out' || action === 'reset' || action === 'expand' || action === 'collapse' ||
          action === 'expand_tree' || action === 'collapse_tree' || action === 'switch_structure' ||
          action === 'next_structure' || action === 'rotate' || action === 'fullscreen' ||
          action === 'collapse_all' || action === 'switch_orientation' || action === 'open_doi' || action === 'open_pubmed') {
        var detail = {action: action, params: params, component: id, path: ctx.path, handled: false};
        try {
          document.dispatchEvent(new CustomEvent('pvdb:view-command', {detail: detail, cancelable: true}));
          document.dispatchEvent(new CustomEvent('pvdb:page-command', {detail: detail, cancelable: true}));
        } catch (e) {}
        var accepted = detail.handled === true && detail.verified !== false;
        return {ok: true, verified: accepted, status: accepted ? 'completed' : 'dispatched_unverified',
          action: action, dispatched: true, handled: !!detail.handled};
      }
      return {ok: false, verified: false, error: 'unsupported_action'};
    }
    return {
      id: id,
      type: spec.type || 'component',
      title: spec.title || ctx.title,
      page: ctx.path,
      interactive: true,
      getState: function () { return state(); },
      getVisibleData: function () {
        var snap = state();
        var table = componentTable(root());
        if (table.columns.length && table.rows.length) {
          return {kind: 'table', scope: 'visible_dom_preview', columns: table.columns.slice(0, 20),
            rows: table.rows.slice(0, 30), returned: Math.min(30, table.rows.length),
            total: table.total, truncated: table.total > 30, snapshot_version: snap.snapshot_version};
        }
        var imgs = Array.prototype.slice.call(root().querySelectorAll('img')).slice(0, 20).map(function (img) {
          return {src: img.currentSrc || img.src || '', alt: img.alt || ''};
        });
        if (imgs.length) return {kind: 'gallery', scope: 'visible_dom_preview', items: imgs,
          returned: imgs.length, total: imgs.length, truncated: false, snapshot_version: snap.snapshot_version};
        return {kind: spec.type || 'component', scope: 'visible_dom_preview',
          fields: componentFields(root()), query: ctx.query || '',
          snapshot_version: snap.snapshot_version};
      },
      getSelection: function () {
        try { return window.PVDPAgent.getSelection(); } catch (e) { return null; }
      },
      getAvailableActions: function () {
        return Array.isArray(spec.actions) && spec.actions.length ? spec.actions.slice() : ['set_filter', 'clear_filters', 'apply_linkage'];
      },
      executeAction: function (action, params) {
        var res = run(action, params);
        lastActions[spec.id] = String(action || '');
        try {
          document.dispatchEvent(new CustomEvent('pvdb:component-action', {
            detail: {component: id, action: String(action || ''), params: params || {}, result: res}
          }));
        } catch (e) {}
        return res;
      },
      exportView: function () {
        return {component: spec.id, type: spec.type, path: ctx.path, state: state(),
          data: {fields: componentFields(root()), table: componentTable(root())}};
      },
      restoreState: function (snap) {
        snap = snap && typeof snap === 'object' ? snap : {};
        var filters = snap.filters || snap.fields || {};
        var restored = 0;
        Object.keys(filters).forEach(function (key) {
          var el = findControl(key, root()) || findControl(key, document);
          if (el && setControl(el, filters[key])) restored += 1;
        });
        return {restored: restored};
      }
    };
  }

  function mount() {
    var ctx = info();
    if (!ctx) return;
    var zh = lang() === 'zh';
    var label = ctx.title + (ctx.query ? ' · ' + ctx.query : '');
    var prompt = zh
      ? '请结合当前页面 ' + label + ' 展示的数据，解释关键内容、可继续查看的模块和需要注意的数据口径。'
      : 'Explain the key content of ' + label + ', the related modules I can open, and important data caveats.';
    var href = '/agent/?context=' + encodeURIComponent(label + ' (' + ctx.path + ')') +
      '&ask=' + encodeURIComponent(prompt) + '&auto=0';
    // The page-to-Agent handoff is exposed through the PVDPAgent SDK action
    // (`ask_agent`) and the floating AI assistant; no separate fixed button.

    function syncPageContext() {
      var st = stateOf(ctx);
      if (!window.PVDPAgent) return st;
      try {
        if (window.PVDPAgent.setFilters) window.PVDPAgent.setFilters(st.filters);
        if (window.PVDPAgent.setPageContext) {
          window.PVDPAgent.setPageContext({
            path: ctx.path, title: ctx.title, view: ctx.path,
            language: st.language, active_filters: st.filters,
            selected_entity: st.selection || null,
            entity_summary: st.page_entity || null,
            contract_version: st.contract_version || '',
            snapshot_version: st.snapshot_version || ''
          });
        }
        if (st.selection && window.PVDPAgent.setSelection) window.PVDPAgent.setSelection(st.selection);
      } catch (e) {}
      return st;
    }
    function openWithHandoff() {
      var st = syncPageContext();
      var question = prompt;
      var payload = {
        text: question, question: question, source_page: st.source_page,
        selection: st.selection || {},
        workspace_state: window.PVDPAgent && window.PVDPAgent.getState
          ? window.PVDPAgent.getState({ includeData: true, activeOnlyData: true }) : null,
        query: { dataset: st.dataset, data_scope: st.data_scope, filters: st.filters,
                 selection: st.selection ? st.selection.label : '', visible_rows: st.visible_rows }
      };
      fetch('/api/agent/handoff', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload: payload })
      }).then(function (r) { return r.json(); }).then(function (d) {
        if (d && d.ok && d.id) window.open('/agent/?handoff=' + encodeURIComponent(d.id), '_blank', 'noopener');
        else window.open(href, '_blank', 'noopener');
      }).catch(function () { window.open(href, '_blank', 'noopener'); });
    }
    var registered = false;
    var lastActions = {};
    function registerWithSdk() {
      if (registered || !window.PVDPAgent || !window.PVDPAgent.registerComponent) return registered;
      try {
        var compId = 'page:' + ctx.path;
        syncPageContext();
        window.PVDPAgent.registerComponent({
          id: compId, type: 'page_context', title: ctx.title, page: ctx.path,
          getState: function () {
            var st = stateOf(ctx);
            return {
              path: st.path, query: st.query, language: st.language, title: st.title,
              filters: st.filters, dataset: st.dataset, data_scope: st.data_scope,
              tables: st.tables, visible_rows: st.visible_rows,
              selected_count: st.selected_count, controls: st.controls, forms: st.forms,
              source_page: st.source_page,
              page_entity: st.page_entity, snapshot_version: st.snapshot_version,
              contract_version: st.contract_version, hasAskAgent: true
            };
          },
          getVisibleData: function () {
            var st = stateOf(ctx);
            return { query: st.query, filters: st.filters, tables: st.tables,
                     controls: st.controls, forms: st.forms,
                     visible_rows: st.visible_rows, url: st.url,
                     page_entity: st.page_entity, snapshot_version: st.snapshot_version,
                     contract_version: st.contract_version, scope: 'visible_dom_preview' };
          },
          getSelection: function () { return stateOf(ctx).selection; },
          getAvailableActions: function () { return ['ask_agent']; },
          executeAction: function (action) {
            if (action === 'ask_agent') { openWithHandoff(); return { ok: true, verified: false }; }
            return { ok: false, error: 'unsupported' };
          },
          exportView: function () {
            var st = stateOf(ctx);
            return { path: ctx.path, query: st.query, filters: st.filters,
                     page_entity: st.page_entity, snapshot_version: st.snapshot_version };
          }
        });
        var specs = pageSpecs(ctx);
        var activeId = '';
        specs.forEach(function (spec) {
          try {
            var descriptor = makePageComponent(ctx, spec, openWithHandoff, lastActions);
            if (window.PVDPAgent.unregisterComponent) window.PVDPAgent.unregisterComponent(descriptor.id);
            window.PVDPAgent.registerComponent(descriptor);
            if (!activeId) activeId = descriptor.id;
          } catch (e) {}
        });
        if (activeId && window.PVDPAgent.setActiveComponent) {
          window.PVDPAgent.setActiveComponent(activeId);
        }
        try {
          window.PVDPAgent.setPageContext({
            path: ctx.path, title: ctx.title, view: ctx.path,
            components: specs.map(function (s) { return 'page:' + ctx.path + ':' + s.id; })
          });
        } catch (e) {}
        registered = true;
      } catch (e) {}
      return registered;
    }
    if (!registerWithSdk()) {
      var tries = 0;
      var timer = setInterval(function () {
        tries += 1;
        if (registerWithSdk() || tries >= 30) clearInterval(timer);
      }, 100);
    }
    var saveTimer = null;
    function scheduleRemember() {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(function () {
        saveTimer = null;
        rememberCurrentFilters(ctx);
        syncPageContext();
      }, 250);
    }
    try {
      window.addEventListener('popstate', function () { syncPageContext(); rememberCurrentFilters(ctx); });
      document.addEventListener('change', function () { setTimeout(syncPageContext, 0); scheduleRemember(); });
      document.addEventListener('input', function (ev) {
        if (ev && ev.target && ev.target.closest && ev.target.closest('main')) scheduleRemember();
      });
      window.addEventListener('pagehide', function () { rememberCurrentFilters(ctx); });
      if (typeof MutationObserver === 'function') {
        var main = document.querySelector('main') || document.body;
        var mutationTimer = null;
        var observer = new MutationObserver(function () {
          if (mutationTimer) clearTimeout(mutationTimer);
          mutationTimer = setTimeout(function () {
            mutationTimer = null;
            syncPageContext();
          }, 180);
        });
        observer.observe(main, {subtree: true, childList: true, attributes: true,
                                attributeFilter: ['class', 'disabled', 'hidden', 'aria-expanded', 'aria-pressed', 'data-state']});
      }
    } catch (e) {}
    restoreFilterMemory(ctx);
    rememberCurrentFilters(ctx);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, {once: true});
  else mount();
})();
