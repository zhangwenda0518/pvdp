/* Plant Virus DB — homepage below-the-fold extras (visitor map + miRNA card stats).
 * Loaded lazily by /lib/home-client.js after first paint / approach to footer. */
(function () {
  'use strict';
/* 页脚访问数据 + 访客地图：visitor_map.json 提供国家 UV；世界轮廓用预生成的 visitor_world_paths.json */
(function () {
  function fmt(n) { return (typeof n === 'number' && isFinite(n)) ? Number(n).toLocaleString() : '\u2014'; }
  function set(id, v) { var e = document.getElementById(id); if (e) e.textContent = fmt(v); }
  var ALIAS = {
    'United States': 'United States', 'USA': 'United States', 'U.S.A.': 'United States',
    'Russia': 'Russia', 'Russian Federation': 'Russia',
    'United Kingdom': 'United Kingdom', 'UK': 'United Kingdom',
    'South Korea': 'Korea', 'Korea, Republic of': 'Korea', 'North Korea': 'Dem. Rep. Korea',
    'Czechia': 'Czech Rep.', 'Czech Republic': 'Czech Rep.',
    'Vietnam': 'Vietnam', 'Viet Nam': 'Vietnam',
    'Taiwan': 'Taiwan', 'Iran': 'Iran', 'Bolivia': 'Bolivia', 'Venezuela': 'Venezuela',
    'Tanzania': 'Tanzania', 'DR Congo': 'Dem. Rep. Congo', 'Laos': 'Lao PDR',
    'Brunei': 'Brunei', 'Cape Verde': 'Cape Verde', 'Eswatini': 'Swaziland',
    'North Macedonia': 'Macedonia', 'Micronesia': 'Micronesia', 'Moldova': 'Moldova',
    'Palestine': 'Palestine', "Côte d'Ivoire": "Côte d'Ivoire"
  };
  function _rgb(h) { h = h.replace('#', ''); return [parseInt(h.slice(0,2),16), parseInt(h.slice(2,4),16), parseInt(h.slice(4,6),16)]; }
  function _mix(a, b, t) {
    var A = _rgb(a), B = _rgb(b); t = Math.max(0, Math.min(1, t));
    return 'rgb(' + A.map(function (x, i) { return Math.round(x + (B[i] - x) * t); }).join(',') + ')';
  }
  function renderMap(d, paths) {
    var host = document.getElementById('sf-visitor-map');
    if (!host) return;
    if (!paths || !Object.keys(paths).length) { host.innerHTML = '<div class="sf-line">Visitor map unavailable</div>'; return; }
    var by = {};
    (d.data || []).forEach(function (x) {
      if (!x || !x.name) return;
      var name = ALIAS[x.name] || x.name;
      var v = Number(x.value) || 0;
      by[name] = Math.max(by[name] || 0, v);
    });
    var max = 1;
    Object.keys(by).forEach(function (k) { if (by[k] > max) max = by[k]; });
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 1000 500');
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    Object.keys(paths).forEach(function (name) {
      var v = by[name] || 0;
      var p = document.createElementNS(NS, 'path');
      p.setAttribute('d', paths[name]);
      p.setAttribute('fill', v ? _mix('#dcefe2', '#1f6b4a', Math.pow(v / max, 0.7)) : '#e8efeb');
      var t = document.createElementNS(NS, 'title');
      t.textContent = name + ': ' + v + ' unique visitor' + (v === 1 ? '' : 's');
      p.appendChild(t);
      svg.appendChild(p);
    });
    host.innerHTML = '';
    host.appendChild(svg);
    /* 路径数据不含南极（y≈21–344），写死 500 高会在下方留出约 1/3 空白；
       按实际内容收紧 viewBox，让地图撑满容器并紧贴说明文字 */
    try {
      var bb = svg.getBBox();
      if (bb && bb.width > 0 && bb.height > 0) {
        var pad = 4;
        svg.setAttribute('viewBox', (bb.x - pad) + ' ' + (bb.y - pad) + ' ' +
          (bb.width + pad * 2) + ' ' + (bb.height + pad * 2));
      }
    } catch (e) {}
  }
  fetch('/data/statistics.json', {cache:'no-store'}).then(function(r){
    if (!r.ok) throw Error('statistics');
    return r.json();
  }).then(function(d){
    if(d.schema === 'pvdp.public-statistics/1' && d.usage && d.usage.available && d.usage.totals) set('sf-jobs', d.usage.totals.all);
  }).catch(function(){});
  var pData = fetch('/data/visitor_map.json?ts=' + Date.now()).then(function (r) { return r.json(); });
  var pPaths = fetch('/data/visitor_world_paths.json').then(function (r) { return r.json(); }).catch(function () { return {}; });
  Promise.all([pData, pPaths]).then(function (res) {
    var d = res[0], paths = res[1];
    set('sf-total', d.total_views);
    set('sf-unique', d.unique_visitors);
    set('sf-today', d.today_views);
    renderMap(d, paths);
  }).catch(function () {});
})();

/* miRNA 卡片描述：读取轻量 stats 文件，避免首页拉取 90+ MB 的完整索引 */
(function () {
  fetch('/data/mirna_stats.json', {cache: 'no-store'}).then(function (r) {
    return r.ok ? r.json() : null;
  }).then(function (d) {
    if (!d || !d.stats) return;
    var n = function (v) { return (typeof v === 'number' && isFinite(v)) ? Number(v).toLocaleString('en-US') : null; };
    var parts = [];
    var core = n(d.stats.core_edges);
    var full = n(d.stats.edges);
    if (core != null) parts.push(core + ' core predictions');
    if (full != null && full !== core) parts.push(full + ' total');
    if (!parts.length) return;
    var en = parts.join(' \u00b7 ');
    var zh = parts.map(function (p) {
      return p.replace(' core predictions', ' 条核心高置信').replace(' total', ' 条全量');
    }).join(' \u00b7 ');
    var el = document.getElementById('mirna-card-desc');
    if (!el) return;
    el.setAttribute('data-i18n', en + '|' + zh);
    var lang = (window.PVDB_i18n && window.PVDB_i18n.lang) ? window.PVDB_i18n.lang() : 'en';
    el.textContent = (lang === 'zh') ? zh : en;
  }).catch(function () {});
})();
})();
