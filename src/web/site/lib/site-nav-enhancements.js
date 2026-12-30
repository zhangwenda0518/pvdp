/* Plant Virus DB — navigation accessibility / page polish module.
 * Adds skip link, resource directory roles, lazy images and back-to-top. */
(function () {
  'use strict';
  var N = window.PVDB_nav || {};
  var tr = N.tr || function (en) { return en; };
  if (window.__pvdbEnhanceModule) return;
  window.__pvdbEnhanceModule = true;
  function keepCurrentTabVisible() {
    var bar = document.querySelector('body > nav.pvdb-subnav');
    if (!bar) return;
    function reveal() {
      var item = bar.querySelector('[aria-current="page"],.active,.on');
      if (!item || bar.scrollWidth <= bar.clientWidth) return;
      var tab = item.getBoundingClientRect(), frame = bar.getBoundingClientRect();
      if (tab.left < frame.left || tab.right > frame.right) {
        bar.scrollLeft += (tab.left + tab.right - frame.left - frame.right) / 2;
      }
    }
    reveal();
    if (window.ResizeObserver) new ResizeObserver(reveal).observe(bar);
    document.addEventListener('pvdb:langchange', function() { requestAnimationFrame(reveal); });
  }

  // The two public directories share a responsive topic list and the same
  // column headers, including when phones show one table row at a time.
  function installResourceDirectory() {
    var topics = document.querySelector('.pv-resource-index details.toc');
    if (!topics) return;
    var narrow = matchMedia('(max-width: 960px)');
    function syncTopics() { topics.open = !narrow.matches; }
    narrow.addEventListener('change', syncTopics);
    syncTopics();
    topics.addEventListener('click', function (event) {
      if (narrow.matches && event.target.closest('a[href^="#"]')) topics.open = false;
    });
    // Preserve column labels when the table is read vertically on a phone.
    document.querySelectorAll('.pv-resource-index table').forEach(function (table) {
      var heads = table.querySelectorAll('tr:first-child th');
      if (!heads.length) return;
      table.classList.add('resource-list');
      table.setAttribute('role', 'table');
      table.querySelectorAll('tr').forEach(function (row) {
        row.setAttribute('role','row');
        Array.from(row.cells).forEach(function (cell, i) {
          if (cell.tagName === 'TH') { cell.scope = 'col'; cell.setAttribute('role','columnheader'); return; }
          cell.setAttribute('role','cell');
          if (i < 2 || !heads[i]) return;
          var names = (heads[i].dataset.i18n || heads[i].textContent).split('|');
          cell.dataset.en = names[0]; cell.dataset.zh = names[1] || names[0];
        });
      });
    });
  }

  function installSkipLink() {
    document.querySelectorAll('nav.pvdb-subnav a[href="/structures3d/atlas/"]').forEach(function(a){a.href='/structures3d/';});
    keepCurrentTabVisible();
    installResourceDirectory();
    // Some documents include a skip link after this script. Wait for the full DOM.
    var links = Array.prototype.slice.call(document.querySelectorAll(
      '.pvdb-skip, .pvdp-skip-link, a.skip[href^="#"], a.skip-link[href^="#"]'
    ));
    var sk = links.shift();
    var target = (sk && sk.hash && document.getElementById(sk.hash.slice(1))) ||
      document.querySelector('main,[role="main"]') || document.getElementById('main') ||
      document.querySelector('h1, #app');
    if (!target) return;
    if (!target.id) target.id = document.getElementById('main') ? 'pvdp-content' : 'main';
    target.setAttribute('data-pvdp-content', '');
    if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
    if (!sk) {
      sk = document.createElement('a');
    }
    sk.classList.remove('pvdp-skip-link', 'skip', 'skip-link');
    sk.classList.add('pvdb-skip');
    sk.setAttribute('data-i18n', 'Skip to content|跳到主内容');
    sk.textContent = tr('Skip to content', '跳到主内容');
    sk.href = '#' + target.id;
    links.forEach(function(extra){ extra.remove(); });
    document.body.insertBefore(sk, document.body.firstChild);
  }
// Lightweight global UX/performance layer. It is injected once by the shared navigation.
(function(){
  if (document.getElementById('pvdp-site-enhancements')) return;
  var link=document.createElement('link'); link.id='pvdp-site-enhancements'; link.rel='stylesheet';
  link.href='/lib/site-enhancements.css?v=20261230a'; document.head.appendChild(link);
  function init(){
    document.querySelectorAll('img:not([loading])').forEach(function(img){
      if(!img.closest('header,.page-head,.hero')) img.loading='lazy';
      img.decoding='async';
    });
    var top=document.createElement('button'); top.type='button'; top.className='pvdp-top'; top.setAttribute('aria-label','Back to top'); top.textContent='↑';
    document.body.appendChild(top);
    var ticking=false; function update(){ top.classList.toggle('is-visible',window.scrollY>520); ticking=false; }
    window.addEventListener('scroll',function(){ if(!ticking){ requestAnimationFrame(update); ticking=true; } },{passive:true}); update();
    top.addEventListener('click',function(){ window.scrollTo({top:0,behavior:'smooth'}); });
  }
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',init,{once:true}); else init();
})();
  function start() {
    try { installSkipLink(); } catch (e) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
