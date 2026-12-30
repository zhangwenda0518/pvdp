/* Plant Virus DB — site-nav account menu module.
 * Loaded asynchronously by site-nav.js; mirrors only /account/whoami state. */
(function () {
  'use strict';
  var N = window.PVDB_nav; if (!N) return;
  var esc = N.esc, tr = N.tr, ADMIN_GROUP = N.ADMIN_GROUP;
  if (window.__pvdbAccountModule) return;
  window.__pvdbAccountModule = true;
  /* 2026-12-05: platform SSO — the account service signs the pvdb_sso cookie;
     this slot only reflects login state, it never blocks guest use.
     v2: one account menu (My jobs / password / admin console / sign out)
     instead of separate Sign in and mode pills. */
  function initAccount() {
    if (!document.getElementById('pvdb-account-slot')) return;
    var current = null;

    function guestHtml() {
      /* Return to the page the visitor was reading after signing in, instead
         of dumping everyone on the bare /account/ console. */
      var next = encodeURIComponent(location.pathname + location.search);
      return '<a href="/account/login?next=' + next +
        '" title="' + esc(tr('Some features require sign-in or administrator access.', '部分功能需登录或具备管理员权限。')) + '">' +
        esc(tr('Sign in', '登录')) + '<span class="acct-reg">' +
        esc(tr(' / Register', ' / 注册')) + '</span></a>';
    }

    function userHtml(d) {
      var email = esc(d.email || '');
      var admin = !!(d.is_admin || d.role === 'admin');
      var initial = admin ? 'A' : 'U';  // role avatar, not the email's first digit
      var prev = document.getElementById('pvdbAcct');
      var open = !!(prev && prev.open);
      return '<details class="pvdb-acct" id="pvdbAcct"' + (open ? ' open' : '') + '>' +
        '<summary title="' + esc(tr('Account menu', '账号菜单')) + '">' +
          '<span class="acct-avatar" aria-hidden="true">' + initial + '</span>' +
          '<span class="acct-mail">' + email + '</span>' +
          '<span class="acct-my">' + esc(tr('Account', '账号')) + '</span>' +
          '<span class="acct-caret" aria-hidden="true">▼</span>' +
        '</summary>' +
        '<div class="pvdb-acct-pop">' +
          '<div class="pvdb-acct-who"><b>' + email + '</b><span>' +
            esc(admin ? tr('Administrator', '管理员') : tr('User', '用户')) + '</span></div>' +
          '<a href="/account/">' + esc(tr('My jobs', '我的任务')) + '</a>' +
          '<a href="/task-center/">' + esc(tr('Task Center', '任务中心')) + '</a>' +
          '<a href="/account/password">' + esc(tr('Change password', '修改密码')) + '</a>' +
          (admin ? '<details class="pv-admin-menu"><summary>'+esc(tr('Administration','管理中心'))+'</summary>' +
            '<a href="/admin/">'+esc(tr('Admin console','管理后台'))+'</a>' +
            ADMIN_GROUP.items.filter(function(it){return it.h!=='/task-center/';}).map(function(it){
              var names=it.i.split('|');return '<a href="'+esc(it.h)+'">'+esc(tr(names[0],names[1]))+'</a>';
            }).join('')+'</details>' : '') +
          '<button type="button" id="pvdb-sso-logout" class="acct-danger">' +
            esc(tr('Sign out', '退出登录')) + '</button>' +
        '</div>' +
      '</details>';
    }

    function render() {
      var slot = document.getElementById('pvdb-account-slot');
      if (!slot) return;
      slot.innerHTML = current ? userHtml(current) : guestHtml();
    }

    document.addEventListener('keydown',function(e){
      var box=document.getElementById('pvdbAcct');
      if(e.key==='Escape' && box && box.open){
        box.open=false;box.querySelector('summary').focus();e.preventDefault();
      }
    });
    /* one delegated handler survives every re-render */
    document.addEventListener('click', function (e) {
      var box = document.getElementById('pvdbAcct');
      if (!box) return;
      var logout = e.target && e.target.closest ? e.target.closest('#pvdb-sso-logout') : null;
      if (logout && box.contains(logout)) {
        fetch('/account/logout', { method: 'POST', credentials: 'same-origin' })
          .then(function () { location.reload(); });
        return;
      }
      if (box.open && !box.contains(e.target)) box.removeAttribute('open');
    });

    /* 语言切换后重绘，菜单只保留当前语言 */
    document.addEventListener('pvdb:langchange', render);

    fetch('/account/whoami', { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error('no auth'); return r.json(); })
      .then(function (d) {
        current = d.logged_in ? d : null;
        render();
      })
      .catch(function () { current = null; render(); });
  }
  function start() { try { initAccount(); } catch (e) {} }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
