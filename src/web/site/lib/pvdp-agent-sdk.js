/* PVDP Agent Component SDK v1 — unified component/state contract for the Agent OS. */
(function () {
  'use strict';
  if (window.PVDPAgent && window.PVDPAgent.version) return;
  var components = new Map();
  var pageContext = {
    path: location.pathname,
    title: document.title || '',
    view: '',
    language: (document.documentElement.lang || 'en').slice(0, 8),
    selected_entity: null,
    active_filters: {},
    open_views: [],
    last_action: '',
    data_version: '',
    active_component: ''
  };
  var selection = null;
  var lastReceipt = null;
  var CONTRACT_VERSION = 'pvdb-website-contract/2';
  var STATE_SCHEMA = 'pvdp-website-state/1';
  var SNAPSHOT_ALGORITHM = 'fnv1a64';
  var ACTION_MANIFESTS = {
    zoom_in: {id: 'zoom_in', params_schema: {type: 'object', properties: {factor: {type: 'number'}}}, requires_confirm: false, success_verifier: 'component_state_diff'},
    zoom_out: {id: 'zoom_out', params_schema: {type: 'object', properties: {factor: {type: 'number'}}}, requires_confirm: false, success_verifier: 'component_state_diff'},
    reset: {id: 'reset', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'component_state_diff'},
    expand: {id: 'expand', params_schema: {type: 'object', properties: {id: {type: 'string'}}}, requires_confirm: false, success_verifier: 'component_state_diff'},
    collapse: {id: 'collapse', params_schema: {type: 'object', properties: {id: {type: 'string'}}}, requires_confirm: false, success_verifier: 'component_state_diff'},
    expand_tree: {id: 'expand_tree', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'component_state_diff'},
    collapse_tree: {id: 'collapse_tree', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'component_state_diff'},
    switch_structure: {id: 'switch_structure', params_schema: {type: 'object', properties: {accession: {type: 'string'}, index: {type: 'integer'}}}, requires_confirm: false, success_verifier: 'component_state_diff'},
    next_structure: {id: 'next_structure', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'component_state_diff'},
    rotate: {id: 'rotate', params_schema: {type: 'object', properties: {dx: {type: 'number'}, dy: {type: 'number'}}}, requires_confirm: false, success_verifier: 'component_state_diff'},
    fullscreen: {id: 'fullscreen', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'dom_ack'},
    collapse_all: {id: 'collapse_all', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'component_state_diff'},
    switch_orientation: {id: 'switch_orientation', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'component_state_diff'},
    set_filter: {id: 'set_filter', params_schema: {type: 'object', properties: {key: {type: 'string'}, value: {}}}, requires_confirm: false, success_verifier: 'state_diff'},
    filter_text: {id: 'filter_text', params_schema: {type: 'object', properties: {key: {type: 'string'}, value: {}}}, requires_confirm: false, success_verifier: 'state_diff'},
    filter: {id: 'filter', params_schema: {type: 'object', properties: {key: {type: 'string'}, value: {}}}, requires_confirm: false, success_verifier: 'state_diff'},
    search: {id: 'search', params_schema: {type: 'object', properties: {query: {type: 'string'}, key: {type: 'string'}}}, requires_confirm: false, success_verifier: 'state_diff'},
    clear_filters: {id: 'clear_filters', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'state_diff'},
    set_control: {id: 'set_control', params_schema: {type: 'object', properties: {key: {type: 'string'}, value: {}}, required: ['key']}, requires_confirm: false, success_verifier: 'control_value_diff'},
    click_control: {id: 'click_control', params_schema: {type: 'object', properties: {key: {type: 'string'}, selector: {type: 'string'}}}, requires_confirm: false, success_verifier: 'control_ack'},
    toggle: {id: 'toggle', params_schema: {type: 'object', properties: {key: {type: 'string'}, value: {}}}, requires_confirm: false, success_verifier: 'control_value_diff'},
    select_entity: {id: 'select_entity', params_schema: {type: 'object', properties: {label: {type: 'string'}, value: {type: 'string'}, entity: {type: 'string'}}}, requires_confirm: false, success_verifier: 'selection_diff'},
    select_row: {id: 'select_row', params_schema: {type: 'object', properties: {index: {type: 'integer'}, label: {type: 'string'}}}, requires_confirm: false, success_verifier: 'selection_diff'},
    select_segment: {id: 'select_segment', params_schema: {type: 'object', properties: {label: {type: 'string'}, index: {type: 'integer'}}}, requires_confirm: false, success_verifier: 'state_diff'},
    sort: {id: 'sort', params_schema: {type: 'object', properties: {column: {type: 'string'}, order: {enum: ['asc', 'desc']}}}, requires_confirm: false, success_verifier: 'state_diff'},
    apply_linkage: {id: 'apply_linkage', params_schema: {type: 'object', properties: {selection: {type: 'object'}, tokens: {type: 'array'}}}, requires_confirm: false, success_verifier: 'linkage_ack'},
    clear_linkage: {id: 'clear_linkage', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'linkage_ack'},
    export: {id: 'export', params_schema: {type: 'object', properties: {format: {type: 'string'}}}, requires_confirm: false, success_verifier: 'download_ack'},
    export_csv: {id: 'export_csv', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'download_ack'},
    export_svg: {id: 'export_svg', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'download_ack'},
    export_png: {id: 'export_png', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'download_ack'},
    export_json: {id: 'export_json', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'download_ack'},
    export_tsv: {id: 'export_tsv', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'download_ack'},
    export_excel: {id: 'export_excel', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'download_ack'},
    download: {id: 'download', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'download_ack'},
    open_doi: {id: 'open_doi', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'navigation_ack'},
    open_pubmed: {id: 'open_pubmed', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'navigation_ack'},
    open: {id: 'open', params_schema: {type: 'object', properties: {index: {type: 'integer'}, url: {type: 'string'}}}, requires_confirm: false, success_verifier: 'state_diff'},
    next: {id: 'next', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'state_diff'},
    prev: {id: 'prev', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'state_diff'},
    page: {id: 'page', params_schema: {type: 'object', properties: {page: {type: 'integer'}, direction: {enum: ['next', 'prev']}}}, requires_confirm: false, success_verifier: 'state_diff'},
    close: {id: 'close', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'component_state_diff'},
    open_page: {id: 'open_page', params_schema: {type: 'object', properties: {url: {type: 'string'}, query: {type: 'string'}}}, requires_confirm: false, success_verifier: 'navigation_ack'},
    ask_agent: {id: 'ask_agent', params_schema: {type: 'object', properties: {question: {type: 'string'}}}, requires_confirm: false, success_verifier: 'handoff_ack'},
    refresh: {id: 'refresh', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'component_state_diff'},
    copy: {id: 'copy', params_schema: {type: 'object', properties: {}}, requires_confirm: false, success_verifier: 'clipboard_ack'},
    command_route: {id: 'command_route', params_schema: {type: 'object', properties: {command: {type: 'string'}}}, requires_confirm: false, success_verifier: 'receipt'}
  };
  // Kept in sync with data/site/website_capabilities.json command_routing.
  // Natural-language routing is a page-command concern; individual action
  // manifests remain the stable typed interface used by the Agent runtime.
  var COMMAND_ROUTING = {
    zoom_in: ['放大地图', '放大', 'zoom in', 'enlarge'],
    zoom_out: ['缩小地图', '缩小', 'zoom out'],
    reset: ['重置地图', '重置视图', 'reset map', 'reset view'],
    expand_tree: ['展开进化树', '展开系统发育树', 'expand tree', 'expand phylogeny'],
    collapse_tree: ['收起进化树', '收起系统发育树', 'collapse tree'],
    next_structure: ['切换蛋白结构', '下一个结构', '切换结构', 'next structure', 'switch protein'],
    export_table: ['导出表格', '把表格导出', '下载表格', 'export table', 'download table', '导出 csv'],
    export_chart: ['导出图表', '下载图表', 'export chart', 'download chart'],
    fullscreen: ['全屏', 'fullscreen', '放大面板'],
    open_gallery: ['打开图片', '查看大图', '看大图', 'open gallery', 'view image']
  };
  var COMMAND_ACTION = {
    export_table: {action: 'export_csv', params: {}},
    export_chart: {action: 'export_svg', params: {format: 'svg'}},
    open_gallery: {action: 'open', params: {}}
  };
  // Keep the runtime delivery contract aligned with
  // data/site/website_capabilities.json action_manifests.  The canonical
  // registry also carries bilingual labels; runtime execution only needs the
  // typed schema and effect/verification flags.
  var ACTION_READ_ONLY = {
    export: 1, export_csv: 1, export_svg: 1, export_png: 1, export_json: 1,
    export_tsv: 1, export_excel: 1, download: 1, open_doi: 1, open_pubmed: 1,
    open_page: 1, ask_agent: 1, copy: 1
  };
  var ACTION_REQUIRES_SELECTION = {
    select_entity: 1, select_row: 1, select_segment: 1
  };

  function clone(value, depth) {
    depth = depth == null ? 4 : depth;
    if (value == null || typeof value !== 'object') return value;
    if (depth <= 0) return '[truncated]';
    if (Array.isArray(value)) return value.slice(0, 200).map(function (x) { return clone(x, depth - 1); });
    var out = {};
    Object.keys(value).slice(0, 60).forEach(function (k) {
      out[k] = clone(value[k], depth - 1);
    });
    return out;
  }
  function safeCall(obj, fn, fallback) {
    try {
      var value = obj && typeof obj[fn] === 'function' ? obj[fn]() : fallback;
      return clone(value);
    } catch (e) { return fallback; }
  }
  function canonicalJson(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
    var keys = Object.keys(value).filter(function (k) { return value[k] !== undefined; }).sort();
    return '{' + keys.map(function (k) {
      return JSON.stringify(k) + ':' + canonicalJson(value[k]);
    }).join(',') + '}';
  }
  function fnv1a64(text) {
    var bytes = new TextEncoder().encode(String(text || ''));
    var hash = 0xcbf29ce484222325n;
    var prime = 0x100000001b3n;
    var mask = 0xffffffffffffffffn;
    for (var i = 0; i < bytes.length; i++) {
      hash ^= BigInt(bytes[i]);
      hash = (hash * prime) & mask;
    }
    return ('0000000000000000' + hash.toString(16)).slice(-16);
  }
  function snapshotVersion(state) {
    if (!state || typeof state !== 'object') return '';
    var canonical = {};
    Object.keys(state).forEach(function (k) {
      if (k !== 'generated_at' && k !== 'snapshot_version') canonical[k] = state[k];
    });
    return 'sv1-' + fnv1a64(canonicalJson(canonical));
  }
  function actionManifest(action) {
    var item = ACTION_MANIFESTS[String(action || '')];
    if (!item) return null;
    var out = clone(item);
    var id = String(item.id || action || '');
    out.mutates_dom = !ACTION_READ_ONLY[id];
    out.read_only = !!ACTION_READ_ONLY[id];
    out.requires_selection = !!ACTION_REQUIRES_SELECTION[id];
    out.requires_confirm = !!out.requires_confirm;
    out.version = String(out.version || '1');
    return out;
  }
  function validateAction(action, params) {
    var manifest = actionManifest(action);
    if (!manifest) return {ok: false, error: 'action_not_declared'};
    var schema = manifest.params_schema || {};
    var payload = params && typeof params === 'object' ? params : {};
    var errors = [];
    (schema.required || []).forEach(function (key) {
      if (payload[key] === undefined || payload[key] === null) errors.push('missing:' + key);
    });
    Object.keys(schema.properties || {}).forEach(function (key) {
      if (payload[key] === undefined || payload[key] === null) return;
      var spec = schema.properties[key] || {};
      var type = spec.type;
      if (type === 'string' && typeof payload[key] !== 'string') errors.push('type:' + key);
      if (type === 'number' && (typeof payload[key] !== 'number' || !isFinite(payload[key]))) errors.push('type:' + key);
      if (type === 'integer' && (typeof payload[key] !== 'number' || Math.floor(payload[key]) !== payload[key])) errors.push('type:' + key);
      if (type === 'boolean' && typeof payload[key] !== 'boolean') errors.push('type:' + key);
      if (type === 'array' && !Array.isArray(payload[key])) errors.push('type:' + key);
      if (type === 'object' && (!payload[key] || typeof payload[key] !== 'object' || Array.isArray(payload[key]))) errors.push('type:' + key);
      if (Array.isArray(spec.enum) && spec.enum.indexOf(payload[key]) < 0) errors.push('enum:' + key);
    });
    return errors.length ? {ok: false, error: 'invalid_action_params', details: errors} : {ok: true};
  }
  function routeCommand(text) {
    var raw = String(text || '').trim();
    if (!raw) return null;
    var low = raw.toLowerCase();
    var hits = [];
    Object.keys(COMMAND_ROUTING).forEach(function (intent) {
      COMMAND_ROUTING[intent].forEach(function (phrase, index) {
        if (low.indexOf(String(phrase).toLowerCase()) >= 0) {
          hits.push({intent: intent, phrase: phrase, weight: String(phrase).length,
                     order: index});
        }
      });
    });
    hits.sort(function (a, b) {
      return (b.weight - a.weight) || (a.order - b.order) || a.intent.localeCompare(b.intent);
    });
    if (!hits.length) return null;
    var intent = hits[0].intent;
    var target = COMMAND_ACTION[intent] || {action: intent, params: {}};
    return {intent: intent, action: target.action, params: clone(target.params || {}),
            matched_phrase: hits[0].phrase};
  }
  function actionManifestMap() {
    var out = {};
    Object.keys(ACTION_MANIFESTS).forEach(function (id) { out[id] = actionManifest(id); });
    return out;
  }
  function normalize(desc) {
    if (!desc || typeof desc !== 'object') throw new Error('component descriptor must be an object');
    var id = String(desc.id || '').trim();
    if (!id) throw new Error('component id is required');
    return {
      id: id,
      type: String(desc.type || 'component'),
      title: String(desc.title || id),
      page: String(desc.page || pageContext.path || ''),
      visible: desc.visible !== false,
      interactive: desc.interactive !== false,
      state: clone(desc.state || {}),
      getState: desc.getState,
      getVisibleData: desc.getVisibleData,
      getSelection: desc.getSelection,
      getAvailableActions: desc.getAvailableActions,
      executeAction: desc.executeAction,
      exportView: desc.exportView,
      restoreState: desc.restoreState,
      actionManifests: desc.actionManifests && typeof desc.actionManifests === 'object'
        ? clone(desc.actionManifests) : null,
      contractVersion: String(desc.contractVersion || CONTRACT_VERSION)
    };
  }
  function registerComponent(desc) {
    var c = normalize(desc);
    components.set(c.id, c);
    return c.id;
  }
  function unregisterComponent(id) {
    return components.delete(String(id || ''));
  }
  function listComponents(filter) {
    filter = filter || {};
    var out = [];
    components.forEach(function (c) {
      if (filter.type && c.type !== filter.type) return;
      if (filter.page && c.page !== filter.page) return;
      out.push(c);
    });
    return out;
  }
  function getComponent(id) {
    return components.get(String(id || '')) || null;
  }
  function componentState(c, includeData) {
    var actions = safeCall(c, 'getAvailableActions', []) || [];
    var st = {
      id: c.id, type: c.type, title: c.title, page: c.page,
      visible: c.visible, interactive: c.interactive,
      state: safeCall(c, 'getState', c.state || {}),
      selection: safeCall(c, 'getSelection', null),
      actions: actions,
      action_contracts: actions.map(function (action) {
        var declared = c.actionManifests && c.actionManifests[action];
        var manifest = declared || ACTION_MANIFESTS[action];
        return manifest ? clone(manifest) : {id: action, params_schema: {type: 'object', properties: {}}, undeclared: true};
      })
    };
    if (includeData) st.visible_data = safeCall(c, 'getVisibleData', null);
    return st;
  }
  function setPageContext(patch) {
    if (!patch || typeof patch !== 'object') return clone(pageContext);
    Object.keys(patch).slice(0, 30).forEach(function (k) {
      if (patch[k] !== undefined) pageContext[k] = clone(patch[k]);
    });
    return clone(pageContext);
  }
  function setActiveComponent(id) {
    pageContext.active_component = String(id || '');
    if (id && pageContext.open_views.indexOf(String(id)) < 0) {
      pageContext.open_views.push(String(id));
      if (pageContext.open_views.length > 20) pageContext.open_views.shift();
    }
    return pageContext.active_component;
  }
  function setSelection(value) {
    selection = value == null ? null : clone(value);
    if (selection && typeof selection === 'object') {
      pageContext.selected_entity = selection.label || selection.value || selection.url || null;
    } else {
      pageContext.selected_entity = null;
    }
    return selection;
  }
  function getSelection() {
    return clone(selection);
  }
  function setFilters(filters) {
    pageContext.active_filters = filters && typeof filters === 'object' ? clone(filters) : {};
    return clone(pageContext.active_filters);
  }
  function setView(view) {
    pageContext.view = String(view || '');
    return pageContext.view;
  }
  function getState(options) {
    options = options || {};
    var includeData = options.includeData !== false;
    var comps = listComponents(options.filter || {}).map(function (c) {
      return componentState(c, includeData && (!options.activeOnlyData || c.id === pageContext.active_component));
    });
    var active = null;
    if (pageContext.active_component) {
      active = comps.filter(function (c) { return c.id === pageContext.active_component; })[0] || null;
    }
    if (!active && comps.length) active = comps[0];
    var out = {
      schema: STATE_SCHEMA,
      contract_version: pageContext.contract_version || CONTRACT_VERSION,
      generated_at: new Date().toISOString(),
      page: {
        path: pageContext.path || location.pathname,
        title: pageContext.title || document.title || '',
        view: pageContext.view || '',
        language: pageContext.language || (document.documentElement.lang || 'en').slice(0, 8),
        url: location.pathname + location.search,
        entity_summary: pageContext.entity_summary || null
      },
      snapshot_contract: {
        schema: STATE_SCHEMA,
        contract_version: CONTRACT_VERSION,
        snapshot_field: 'snapshot_version',
        digest_algorithm: SNAPSHOT_ALGORITHM,
        untrusted_ui_state: true
      },
      active_component: active ? active.id : (pageContext.active_component || ''),
      selected_entity: selection || pageContext.selected_entity || null,
      active_filters: clone(pageContext.active_filters || {}),
      linkage: clone(linkageState),
      open_views: (pageContext.open_views || []).slice(0, 20),
      last_action: pageContext.last_action || '',
      data_version: pageContext.data_version || '',
      last_receipt: clone(lastReceipt),
      components: comps
    };
    out.snapshot_version = snapshotVersion(out);
    return out;
  }
  function deepDiff(before, after, path, out) {
    if (out.length >= 40) return out;
    if (before === after) return out;
    var bothObj = before && after && typeof before === 'object' && typeof after === 'object';
    if (!bothObj) {
      out.push({path: path, before: clone(before), after: clone(after)});
      return out;
    }
    var keys = {};
    Object.keys(before).forEach(function (k) { keys[k] = 1; });
    Object.keys(after).forEach(function (k) { keys[k] = 1; });
    Object.keys(keys).forEach(function (k) {
      if (k === 'last_action' || k === 'last_snapshot_version' || k === 'snapshot_version') return;
      deepDiff(before[k], after[k], path ? path + '.' + k : k, out);
    });
    return out;
  }
  function diff(before, after) {
    return deepDiff(before, after, '', []);
  }
  function executeAction(componentId, action, params) {
    var actionName = String(action || '');
    var c = getComponent(componentId);
    if (!c) return Promise.resolve({ok: false, error: 'unknown_component', verified: false, status: 'failed'});
    var available = safeCall(c, 'getAvailableActions', null);
    if (Array.isArray(available) && available.length && available.indexOf(actionName) < 0) {
      return Promise.resolve({ok: false, error: 'action_not_declared', action: actionName,
        component: c.id, verified: false, status: 'failed'});
    }
    var validation = validateAction(actionName, params || {});
    if (!validation.ok) {
      return Promise.resolve({ok: false, error: validation.error, details: validation.details || [],
        action: actionName, component: c.id, verified: false, status: 'failed'});
    }
    if (typeof c.executeAction !== 'function') {
      return Promise.resolve({ok: false, error: 'action_not_supported', verified: false, status: 'failed'});
    }
    var before = safeCall(c, 'getState', c.state || {});
    var result;
    try { result = c.executeAction(actionName, params || {}); }
    catch (e) { result = {ok: false, error: String(e && e.message || e)}; }
    return Promise.resolve(result).then(function (res) {
      var after = safeCall(c, 'getState', c.state || {});
      var changes = diff(before, after);
      var ok = res !== false && (!res || res.ok !== false);
      var changed = changes.length > 0;
      var verified = ok && (changed || (res && res.verified === true));
      var receipt = {
        schema: 'pvdp-action-receipt/1',
        contract_version: CONTRACT_VERSION,
        action: actionName, component: c.id, before: before, after: after,
        changed: changes, ok: ok, verified: verified,
        status: verified ? 'completed' : (ok ? 'unverified' : 'failed'),
        result: res == null ? null : clone(res), ts: Date.now(),
        snapshot_version: snapshotVersion(getState({includeData: false}))
      };
      lastReceipt = receipt;
      pageContext.last_action = actionName;
      pageContext.last_snapshot_version = receipt.snapshot_version;
      setActiveComponent(c.id);
      return receipt;
    });
  }
  function setLastReceipt(receipt) { lastReceipt = receipt == null ? null : clone(receipt); return lastReceipt; }
  function snapshot() { return getState({includeData: true}); }
  function restore(state, options) {
    options = options || {};
    var restored = [];
    var comps = state && Array.isArray(state.components) ? state.components : [];
    comps.forEach(function (item) {
      var c = getComponent(item && item.id);
      if (!c || typeof c.restoreState !== 'function') return;
      try {
        c.restoreState(clone(item.state || {}));
        restored.push(c.id);
      } catch (e) {}
    });
    if (state && state.active_filters) setFilters(state.active_filters);
    if (state && state.selected_entity) setSelection(state.selected_entity);
    return {restored: restored, count: restored.length};
  }

  // ---------------------------------------------------------- page linkage
  // Incoming messages from the Agent/Visual Desk (same-origin only):
  //   {type:'pvdb-linked-selection', tokens:[...], selection:{...}}
  //   {type:'pvdb-view-command', action:'zoom_in|set_control|...', params:{...}}
  var linkageState = {active: false, tokens: [], matched: 0, applied: 0, hidden: 0, selection: null};
  var linkageTouched = [];
  var LINKAGE_SELECTOR = 'tbody tr, .card, .gallery-item, .photo-card, .result-item, .virus-card, [data-virus], [data-species], [data-entity]';
  function normalizeTokens(tokens) {
    var out = [];
    (Array.isArray(tokens) ? tokens : []).slice(0, 16).forEach(function (raw) {
      var s = String(raw == null ? '' : raw).trim().toLowerCase();
      if (s.length < 2 || s.length > 160) return;
      if (/^[0-9.,% -]+$/.test(s)) return;
      if (out.indexOf(s) < 0) out.push(s);
    });
    return out.slice(0, 12);
  }
  function linkageBanner() {
    var old = document.getElementById('pvdb-linkage-banner');
    if (old) old.remove();
    var banner = document.createElement('div');
    banner.id = 'pvdb-linkage-banner';
    banner.className = 'pvdb-linkage-banner';
    banner.setAttribute('role', 'status');
    banner.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:9992;display:flex;align-items:center;gap:8px;max-width:min(460px,calc(100vw - 24px));padding:7px 10px;border-radius:9px;background:#123e52;color:#fff;font:600 12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.22)';
    var text = document.createElement('span');
    text.className = 'pvdb-linkage-text';
    banner.appendChild(text);
    var clear = document.createElement('button');
    clear.type = 'button';
    clear.textContent = 'Clear';
    clear.className = 'pvdb-linkage-clear';
    clear.style.cssText = 'border:0;border-radius:6px;padding:3px 8px;cursor:pointer;background:#fff;color:#123e52;font:inherit';
    clear.onclick = function () { clearLinkage(); };
    banner.appendChild(clear);
    document.body.appendChild(banner);
    return {banner: banner, text: text};
  }
  function clearLinkage() {
    linkageTouched.forEach(function (item) {
      try {
        item.el.classList.remove('pvdb-linkage-hit', 'pvdb-linkage-hide', 'pvdb-linkage-dim');
      } catch (e) {}
    });
    linkageTouched = [];
    var banner = document.getElementById('pvdb-linkage-banner');
    if (banner) banner.remove();
    linkageState = {active: false, tokens: [], matched: 0, applied: 0, hidden: 0, selection: null};
    pageContext.linkage = clone(linkageState);
    return clone(linkageState);
  }
  function applyLinkage(selection, tokens) {
    clearLinkage();
    var rawTokens = (Array.isArray(tokens) ? tokens : []).map(function (x) {
      return String(x == null ? '' : x).trim();
    }).filter(function (x) { return x && x.length >= 2 && x.length <= 160; });
    if (!rawTokens.length && selection && typeof selection === 'object' && selection.label) {
      rawTokens = String(selection.label).split(/[;；|,·]/).map(function (x) { return x.trim(); })
        .filter(function (x) { return x.length >= 2 && x.length <= 160; });
    }
    var clean = normalizeTokens(tokens);
    if (!clean.length && selection && typeof selection === 'object') {
      if (selection.label) clean = normalizeTokens(String(selection.label).split(/[;；|,·]/));
      if (selection.row && typeof selection.row === 'object') {
        Object.keys(selection.row).slice(0, 8).forEach(function (k) {
          clean = clean.concat(normalizeTokens(String(selection.row[k] == null ? '' : selection.row[k]).split(/[;；|,·]/)));
        });
      }
      clean = clean.slice(0, 12);
    }
    if (!clean.length) {
      try { document.dispatchEvent(new CustomEvent('pvdb:linkage-applied', {detail: clone(linkageState)})); } catch (e) {}
      return clone(linkageState);
    }
    var matched = 0, applied = 0, hidden = 0;
    var root = document.querySelector('main') || document.querySelector('[role=main]') || document.body;
    var candidates = Array.prototype.slice.call(root.querySelectorAll(LINKAGE_SELECTOR)).slice(0, 600);
    var hits = [];
    candidates.forEach(function (el) {
      try {
        if (el.closest && el.closest('nav, header, footer, #pvdb-nav, .pvdb-site-footer')) return;
      } catch (e) {}
      var hay = (String(el.textContent || '') + ' ' +
        String(el.getAttribute('data-virus') || '') + ' ' + String(el.getAttribute('data-species') || '') + ' ' +
        String(el.getAttribute('data-entity') || '') + ' ' + String(el.getAttribute('aria-label') || '')).toLowerCase();
      var hit = clean.some(function (tok) { return hay.indexOf(tok) >= 0; });
      if (hit) hits.push(el);
    });
    if (hits.length) {
      candidates.forEach(function (el) {
        var hit = hits.indexOf(el) >= 0;
        el.classList.toggle('pvdb-linkage-hit', hit);
        el.classList.toggle('pvdb-linkage-hide', !hit);
        if (!hit) hidden += 1;
        linkageTouched.push({el: el});
      });
      matched += hits.length;
    }
    // Apply the token to matching search inputs / selects (true page filter).
    Array.prototype.forEach.call(document.querySelectorAll('select'), function (el) {
      if (el.disabled) return;
      var hitValue = '';
      Array.prototype.forEach.call(el.options || [], function (opt) {
        if (hitValue) return;
        var val = String(opt.value || '').toLowerCase(), txt = String(opt.textContent || '').toLowerCase();
        if (clean.some(function (tok) { return val === tok || txt === tok || txt.indexOf(tok) >= 0; })) hitValue = opt.value;
      });
      if (hitValue && String(el.value) !== hitValue) {
        el.value = hitValue;
        try { el.dispatchEvent(new Event('change', {bubbles: true})); } catch (e) {}
        applied += 1;
        matched += 1;
      }
    });
    var inputs = document.querySelectorAll('main input[type=search], input[type=search], input[name=q], input#q, input#search, input#filter-q');
    Array.prototype.forEach.call(inputs, function (el, idx) {
      if (idx > 2 || el.disabled || el.type === 'password') return;
      var current = String(el.value || '').trim();
      if (current && clean.some(function (tok) { return current.toLowerCase().indexOf(tok) >= 0; })) return;
      el.value = rawTokens[0] || clean[0];
      try {
        el.dispatchEvent(new Event('input', {bubbles: true}));
        el.dispatchEvent(new Event('change', {bubbles: true}));
      } catch (e) {}
      applied += 1;
    });
    linkageState = {active: true, tokens: clean, matched: matched, applied: applied, hidden: hidden,
                    selection: clone(selection)};
    pageContext.linkage = clone(linkageState);
    var banner = linkageBanner();
    banner.text.textContent = 'Linked filter: ' + clean.join(' · ') + ' · ' + matched + ' match(es)' +
      (hidden ? ' · ' + hidden + ' hidden' : '');
    banner.banner.classList.toggle('pvdb-linkage-empty', matched === 0);
    try { document.dispatchEvent(new CustomEvent('pvdb:linkage-applied', {detail: clone(linkageState)})); } catch (e) {}
    return clone(linkageState);
  }
  function executePageCommand(action, params) {
    var act = String(action || '').toLowerCase();
    params = params && typeof params === 'object' ? params : {};
    if (act === 'command_route') {
      var routed = routeCommand(params.command || params.text || '');
      if (!routed) return {ok: false, verified: false, action: act,
                           error: 'unroutable_command'};
      var routedResult = executePageCommand(routed.action, routed.params);
      routedResult.route = routed;
      return routedResult;
    }
    function findControl(key) {
      if (!key) return null;
      var escKey = (window.CSS && CSS.escape) ? CSS.escape(String(key)) : String(key).replace(/"/g, '\\"');
      try {
        return document.getElementById(String(key)) ||
          document.querySelector('[name="' + escKey + '"]') ||
          document.querySelector('[data-control-key="' + escKey + '"]') ||
          document.querySelector('[data-control="' + escKey + '"]');
      } catch (e) { return document.getElementById(String(key)); }
    }
    if (act === 'set_control') {
      var el = findControl(params.key || params.id || params.name);
      if (!el) return {ok: false, verified: false, action: act, error: 'control_not_found'};
      var before = el.type === 'checkbox' ? !!el.checked : String(el.value == null ? '' : el.value);
      if (el.type === 'checkbox') el.checked = !!params.value;
      else el.value = String(params.value == null ? '' : params.value);
      try { el.dispatchEvent(new Event('input', {bubbles: true})); el.dispatchEvent(new Event('change', {bubbles: true})); } catch (e) {}
      var after = el.type === 'checkbox' ? !!el.checked : String(el.value == null ? '' : el.value);
      var controlChanged = before !== after;
      return {ok: true, verified: controlChanged, action: act,
        status: controlChanged ? 'completed' : 'unverified',
        before: before, after: after, key: params.key || params.id || params.name || ''};
    }
    if (act === 'click_control') {
      var target = findControl(params.key || params.id || params.target);
      if (!target && params.selector) { try { target = document.querySelector(String(params.selector)); } catch (e) {} }
      if (!target) return {ok: false, verified: false, action: act, error: 'control_not_found'};
      try {
        target.click();
        return {ok: true, verified: false, status: 'dispatched_unverified', action: act,
          key: params.key || params.id || params.selector || '',
          verifier: 'control_ack required from the owning component'};
      }
      catch (e) { return {ok: false, verified: false, action: act, error: String(e && e.message || e)}; }
    }
    if (act === 'clear_filters') {
      var changed = 0;
      Array.prototype.forEach.call(document.querySelectorAll('main input[type=search], main select, main input[type=text]'), function (el) {
        if (el.disabled || el.type === 'hidden') return;
        var before = String(el.value || '');
        if (before) {
          if (el.tagName === 'SELECT') el.selectedIndex = 0; else el.value = '';
          if (String(el.value || '') !== before) changed += 1;
          try { el.dispatchEvent(new Event('input', {bubbles: true})); el.dispatchEvent(new Event('change', {bubbles: true})); } catch (e) {}
        }
      });
      return {ok: true, verified: changed > 0,
        status: changed > 0 ? 'completed' : 'unverified', action: act, changed: changed};
    }
    if (act === 'open') {
      var gallery = Array.prototype.slice.call(document.querySelectorAll(
        'main img, main a[href], main .gallery-item, main .photo-card, main figure'));
      var picked = null;
      if (params.url) {
        var needle = String(params.url);
        picked = gallery.filter(function (node) {
          return String(node.getAttribute && node.getAttribute('href') || '')
            .indexOf(needle) >= 0 || String(node.currentSrc || node.src || '').indexOf(needle) >= 0;
        })[0] || null;
      }
      if (!picked && params.index != null) {
        picked = gallery[Math.max(0, Math.min(gallery.length - 1,
          Number(params.index) || 0))] || null;
      }
      if (!picked && gallery.length) picked = gallery[0];
      if (!picked) return {ok: false, verified: false, action: act,
                           error: 'gallery_item_not_found'};
      try {
        picked.click();
        return {ok: true, verified: false, status: 'dispatched_unverified', action: act};
      } catch (e) {
        return {ok: false, verified: false, action: act, error: 'open_click_failed'};
      }
    }
    if (act === 'export' || act === 'export_csv' || act === 'export_svg' || act === 'export_png' ||
        act === 'export_json' || act === 'export_tsv' || act === 'export_excel' || act === 'download') {
      var wanted = String(params.format || act.replace('export_', '')).toLowerCase();
      if (act === 'download') wanted = String(params.format || '').toLowerCase();
      var buttons = Array.prototype.slice.call(document.querySelectorAll('a[download], button, a.ag-viz-btn'));
      var hit = buttons.filter(function (b) {
        var txt = String(b.textContent || '').toLowerCase() + ' ' + String(b.getAttribute('download') || '').toLowerCase() +
          ' ' + String(b.getAttribute('href') || '').toLowerCase();
        if (!wanted) return !!b.getAttribute('download') || txt.indexOf('download') >= 0 || txt.indexOf('导出') >= 0;
        return txt.indexOf(wanted) >= 0 || (wanted === 'csv' && txt.indexOf('csv') >= 0);
      })[0];
      if (!hit) return {ok: false, verified: false, action: act, error: 'export_not_found'};
      try {
        hit.click();
        return {ok: true, verified: false, status: 'download_dispatched_unverified', action: act,
          target: String(hit.getAttribute('href') || hit.getAttribute('download') || '').slice(0, 300)};
      }
      catch (e) { return {ok: false, verified: false, action: act, error: String(e && e.message || e)}; }
    }
    if (act === 'zoom_in' || act === 'zoom_out' || act === 'reset' || act === 'expand' ||
        act === 'collapse' || act === 'expand_tree' || act === 'collapse_tree' ||
        act === 'switch_structure' || act === 'next_structure' || act === 'rotate' ||
        act === 'fullscreen' || act === 'collapse_all' || act === 'switch_orientation' ||
        act === 'open_doi' || act === 'open_pubmed' || act === 'apply_linkage' ||
        act === 'clear_linkage') {
      var detail = {action: act, params: params, handled: false};
      try {
        var ev = new CustomEvent('pvdb:page-command', {detail: detail, cancelable: true});
        document.dispatchEvent(ev);
        var handled = detail.handled === true && detail.verified !== false;
        return {ok: true, verified: handled, status: handled ? 'completed' : 'dispatched_unverified',
          action: act, handled: !!detail.handled};
      } catch (e) { return {ok: true, verified: false, action: act}; }
    }
    return {ok: false, verified: false, action: act, error: 'unsupported_action'};
  }
  // Conservative cross-route filter mapping (mirrors data_catalog.filter_semantics).
  var FILTER_RULES = [
    {semantic: 'virus', sources: ['virus', 'q', 'v', 'species', 'search', 'name'],
     routeFields: {'/viruspage/': 'q', '/viruspage/distribution.html': 'v', '/distribution/': 'v',
       '/photos/': 'q', '/diseases/': 'virus', '/control/': 'virus', '/primers/': 'q',
       '/primers/search': 'q', '/full/sequences.html': 'q', '/literature/': 'search',
       '/relations/': 'q', '/relations/hosts/': 'q', '/network/': 'virus',
       '/structures3d/': 'species'}},
    {semantic: 'country', sources: ['country', 'iso3', 'rcountry', 'jurisdiction'],
     routeFields: {'/country/': 'iso3', '/viruspage/distribution.html': 'country',
       '/distribution/': 'country', '/alerts/': 'country'}},
    {semantic: 'family', sources: ['family'],
     routeFields: {'/reference/phylo/': 'q', '/phylo/': 'q', '/structures3d/': 'family',
       '/primers/search': 'family', '/primers/': 'family'}},
    {semantic: 'genus', sources: ['genus'], routeFields: {'/reference/phylo/': 'q', '/phylo/': 'q'}},
    {semantic: 'year', sources: ['year'], routeFields: {'/literature/': 'year', '/alerts/': 'year'}}
  ];
  function normPath(path) {
    try {
      var u = new URL(String(path || '/'), location.origin);
      var p = u.pathname.replace(/index\.html$/, '');
      if (p.length > 1) p = p.replace(/\/+$/, '');
      return p || '/';
    } catch (e) { return String(path || '/').split('?')[0].replace(/\/+$/, '') || '/'; }
  }
  function translateFilters(sourcePath, targetPath, filters) {
    var target = normPath(targetPath);
    var allowed = {};
    FILTER_RULES.forEach(function (rule) {
      var field = '';
      Object.keys(rule.routeFields || {}).forEach(function (route) {
        if (!field && normPath(route) === target) field = rule.routeFields[route];
      });
      if (!field) return;
      rule.sources.forEach(function (s) { allowed[s.toLowerCase()] = field; });
    });
    var applied = {}, dropped = [], rejected = [];
    var blocked = {page: 1, page_size: 1, sort: 1, order: 1, embed: 1, lang: 1};
    if (filters && typeof filters === 'object') {
      Object.keys(filters).forEach(function (k) {
        var key = String(k || '').trim();
        if (!key) return;
        var low = key.toLowerCase();
        if (blocked[low] || /token|csrf|secret|password/i.test(low)) { rejected.push(key); return; }
        var val = String(filters[k] == null ? '' : filters[k]).trim();
        if (!val || val.length > 120 || !allowed[low]) { dropped.push(key); return; }
        applied[allowed[low]] = val;
      });
    }
    return {source_path: normPath(sourcePath), target_path: target, applied: applied,
            dropped: dropped, rejected: rejected, rules_version: 'pvdp-filter-semantics/1'};
  }
  function setLinkageStateForTest(state) { linkageState = clone(state || linkageState); return clone(linkageState); }
  // Listen for same-origin linkage/view messages from the Agent Visual Desk.
  if (!window.__pvdbLinkageListener) {
    window.__pvdbLinkageListener = true;
    window.addEventListener('message', function (ev) {
      if (ev.origin !== location.origin) return;
      var data = ev.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'pvdb-linked-selection') {
        var result = applyLinkage(data.selection || null, data.tokens || []);
        try {
          if (ev.source) ev.source.postMessage({
            type: 'pvdb-linkage-applied', ok: true, page: location.pathname + location.search,
            matched: result.matched, applied: result.applied, hidden: result.hidden,
            tokens: result.tokens, selection: data.selection || null, ts: Date.now()
          }, ev.origin);
        } catch (e) {}
      } else if (data.type === 'pvdb-view-command') {
        var res = executePageCommand(data.action, data.params || {});
        try {
          if (ev.source) ev.source.postMessage({
            type: 'pvdb-view-applied', ok: !!res.ok, verified: !!res.verified,
            action: data.action || '', detail: res, page: location.pathname + location.search, ts: Date.now()
          }, ev.origin);
        } catch (e) {}
      }
    });
    document.addEventListener('pvdb:page-command', function (ev) {
      var detail = ev && ev.detail;
      if (!detail || !detail.action) return;
      if (detail.action === 'apply_linkage') {
        applyLinkage(detail.params && detail.params.selection, detail.params && detail.params.tokens);
        detail.handled = true;
        detail.verified = true;
      } else if (detail.action === 'clear_linkage') {
        clearLinkage();
        detail.handled = true;
        detail.verified = true;
      }
    });
  }
  window.PVDPAgent = {
    version: '1.2',
    protocol: 'pvdp-component-action/1',
    contract_version: CONTRACT_VERSION,
    state_schema: STATE_SCHEMA,
    registerComponent: registerComponent,
    unregisterComponent: unregisterComponent,
    listComponents: listComponents,
    getComponent: getComponent,
    getState: getState,
    setPageContext: setPageContext,
    setActiveComponent: setActiveComponent,
    setSelection: setSelection,
    getSelection: getSelection,
    setFilters: setFilters,
    setView: setView,
    executeAction: executeAction,
    setLastReceipt: setLastReceipt,
    diff: diff,
    snapshot: snapshot,
    restore: restore,
    applyLinkage: applyLinkage,
    clearLinkage: clearLinkage,
    getLinkageState: function () { return clone(linkageState); },
    executePageCommand: executePageCommand,
    getActionManifest: actionManifest,
    getActionManifests: function () { return clone(actionManifestMap()); },
    validateAction: validateAction,
    routeCommand: routeCommand,
    snapshotVersion: snapshotVersion,
    getPageContract: function () {
      return clone({
        contract_version: CONTRACT_VERSION,
        state_schema: STATE_SCHEMA,
        snapshot_field: 'snapshot_version',
        digest_algorithm: SNAPSHOT_ALGORITHM,
        action_manifests: actionManifestMap(),
        components: listComponents().map(function (c) {
          return {id: c.id, type: c.type, page: c.page,
                  actions: safeCall(c, 'getAvailableActions', []) || []};
        })
      });
    },
    translateFilters: translateFilters,
    getFilterSemantics: function () { return clone({schema: 'pvdb-filter-semantics/1', rules: FILTER_RULES}); },
    setLinkageStateForTest: setLinkageStateForTest
  };
})();
