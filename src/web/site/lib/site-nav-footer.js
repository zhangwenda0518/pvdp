/* Plant Virus DB — site-nav footer, cookie notice & print styles module.
 * Loaded by site-nav.js after first paint (idle) so it stays off the critical path. */
(function () {
  'use strict';
  var N = window.PVDB_nav; if (!N) return;
  var esc = N.esc;
  if (window.__pvdbFooterModule) return;
  window.__pvdbFooterModule = true;
  /* ---- v3 学术页脚：页面没有自己的页脚时，自动补一条全站统一页脚 ----
     内容：平台名 · 数据版本（来自 /lib/site-version.js，build_site_meta.py 生成）
           · MIT 许可 · GitHub · 推荐引用格式（含访问日期）
     关闭方式：<script src="/lib/site-nav.js" data-footer="off">                 */
  /* ---- 2026-11-29: 全站打印样式（审稿人/论文截图场景）---- */
  function injectPrintCSS() {
    if (document.getElementById('pvdb-print-css')) return;
    var st = document.createElement('style');
    st.id = 'pvdb-print-css';
    st.textContent = '@media print{' +
      'body{background:#fff!important;color:#000!important;font-size:11pt}' +
      'nav,.site-nav,#site-nav,.mrail,.mrail-fab,.actions,.cta,.cta2,' +
      'button,.act-btn,.no-print,.pvdb-site-footer,footer{display:none!important}' +
      'main,.mshell,.mmain{max-width:100%!important;width:100%!important;margin:0!important;padding:0!important;display:block!important}' +
      'a{color:#000!important;text-decoration:none}' +
      'table{border-collapse:collapse!important;width:100%!important;font-size:9.5pt!important}' +
      'th,td{border:1px solid #999!important;padding:3px 6px!important}' +
      'h1{font-size:16pt!important}h2{font-size:13pt!important}h3{font-size:11.5pt!important}' +
      '.card,.panel,.box{box-shadow:none!important;border:1px solid #ccc!important}' +
      '.hero,.topbar,.page-head,.subtitle{background:none!important;color:#000!important}' +
      'td button{display:inline!important}' +
      'table{min-width:0!important}' +
      '}';
    document.head.appendChild(st);
  }

  var ICP_NO = '豫ICP备2026067463号';
  var ICP_URL = 'https://beian.miit.gov.cn/';
  var ICP_LINK = '<a href="' + ICP_URL + '" target="_blank" rel="noopener" translate="no">' + ICP_NO + '</a>';

  function appendLegalToExistingFooter(f) {
    // 已有自定义页脚的页面（help/工具页等）补上 Privacy / Terms 与 ICP 备案号，不重复注入整条页脚
    if (!f) return;
    try {
      if (!f.querySelector('a[href="/privacy.html"]')) {
        var s = document.createElement('span');
        s.className = 'pvdb-footer-legal';
        s.style.cssText = 'display:inline-block;margin-left:8px;font-size:11px;opacity:.85;white-space:nowrap';
        s.innerHTML = ' · <a href="/privacy.html" data-i18n="Privacy|隐私政策">Privacy</a>'
          + ' · <a href="/terms.html" data-i18n="Terms|使用条款">Terms</a>';
        f.appendChild(s);
      }
      if (!f.querySelector('a[href^="https://beian.miit.gov.cn"]')) {
        var icp = document.createElement('span');
        icp.className = 'pvdb-footer-icp';
        icp.style.cssText = 'display:inline-block;margin-left:8px;font-size:11px;opacity:.85;white-space:nowrap';
        icp.innerHTML = ' · ' + ICP_LINK;
        f.appendChild(icp);
      }
    } catch (e) {}
  }

  var COOKIE_NOTICE_KEY = 'pvdb_cookie_notice_v1';
  function injectCookieNotice() {
    try {
      if (window.self !== window.top) return;
      if (document.getElementById('pvdb-cookie-notice')) return;
      try { if (localStorage.getItem(COOKIE_NOTICE_KEY) === '1') return; } catch (e) {}
      var note = document.createElement('div');
      note.id = 'pvdb-cookie-notice';
      note.setAttribute('role', 'region');
      note.setAttribute('aria-label', 'Cookie notice');
      note.setAttribute('data-i18n-aria', 'Cookie notice|Cookie 提示');
      note.innerHTML =
        '<span class="pvdb-cookie-text" data-i18n="PVDP uses only a strictly necessary first-party session cookie (pvdb_guest) to keep guest tasks and Task Center history in this browser; no advertising or analytics cookies are set.|PVDP 仅使用严格必要的第一方会话 Cookie（pvdb_guest）来在此浏览器中保存访客任务与任务中心历史；不设置广告或分析类 Cookie。">' +
        'PVDP uses only a strictly necessary first-party session cookie (pvdb_guest) to keep guest tasks and Task Center history in this browser; no advertising or analytics cookies are set.</span>' +
        '<a href="/privacy.html#cookies" data-i18n="Cookie details|Cookie 说明">Cookie details</a>' +
        '<button type="button" data-i18n="Accept necessary cookies|接受必要 Cookie">Accept necessary cookies</button>';
      var btn = note.querySelector('button');
      if (btn) btn.addEventListener('click', function () {
        try { localStorage.setItem(COOKIE_NOTICE_KEY, '1'); } catch (e) {}
        note.remove();
      });
      var before = document.body.firstElementChild;
      while (before && (before.classList.contains('pvdb-skip') || before.classList.contains('pvdp-skip-link'))) {
        before = before.nextElementSibling;
      }
      document.body.insertBefore(note, before || null);
      try {
        if (window.PVDB_i18n && window.PVDB_i18n.localize) window.PVDB_i18n.localize(note);
      } catch (e) {}
    } catch (e) {}
  }

  function injectFooter() {
    if (document.querySelector('.pvdb-site-footer')) return;
    // 页面任何层级已有自己的页脚（<footer> / .footer）则不重复注入，只补法务链接
    var existing = document.querySelector('footer, .footer');
    if (existing) { appendLegalToExistingFooter(existing); return; }
    ensureSiteVersion(function () { buildFooter(); });
  }

  function buildFooter() {
    if (document.querySelector('.pvdb-site-footer, footer, .footer')) return;
    var site = window.PVDB_SITE || {};
    var v = site.version ? String(site.version) : '';
    var base = site.base || '';
    var today = new Date().toISOString().slice(0, 10);
    var f = document.createElement('footer');
    f.className = 'pvdb-site-footer';
    var l1 = 'PVDP'
      + (v ? ' · <span data-i18n="Pipeline build|构建日期">Pipeline build</span> ' + esc(v) : '')
      + ' · <a href="/license.html" data-i18n="Licenses by source|各来源许可">Licenses by source</a>'
      + ' · <a href="/help/api.html" data-i18n="API / MCP / Skills|API / MCP / 智能体技能">API / MCP / Skills</a>'
      + ' · <a href="/compare/databases.html" data-i18n="Comparison|对比">Comparison</a>'
      + ' · <a href="/citation.html" data-i18n="Cite|引用">Cite</a>'
      + ' · <a href="/about.html" data-i18n="About|关于">About</a>'
      + ' · <a href="/privacy.html" data-i18n="Privacy|隐私政策">Privacy</a>'
      + ' · <a href="/terms.html" data-i18n="Terms|使用条款">Terms</a>'
      + ' · ' + ICP_LINK
      + ' · <a href="https://github.com/zhangwenda0518/pvdp" target="_blank" rel="noopener">GitHub</a>';
    var cite = '<span data-i18n="Cite website|引用网站">Cite website</span>: Plant Virus Database Platform (PVDP)'
      + (base ? ', ' + esc(base) + '/' : '')
      + ' · <span data-i18n="Accessed|访问日期">Accessed</span> ' + today + '.';
    f.innerHTML = '<div>' + l1 + '</div><div class="cite">' + cite + '</div>';
    document.body.appendChild(f);
  }

  function ensureSiteVersion(cb) {
    if (window.PVDB_SITE) { cb(); return; }
    var s = document.createElement('script');
    s.src = '/lib/site-version.js';
    s.onload = function () { cb(); };
    s.onerror = function () { cb(); }; // 拿不到版本也照常出页脚（缺版本段）
    document.head.appendChild(s);
  }
  // Rewrite the footer-off check to the value captured synchronously by the core.
  function start() {
    try { injectPrintCSS(); } catch (e) {}
    try { injectCookieNotice(); } catch (e) {}
    if (!N.footerOff) { try { injectFooter(); } catch (e) {} }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
