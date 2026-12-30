/* Plant Virus DB — Analysis section sidebar rail module.
 * Loaded by site-nav.js only on pages inside the Identification & Analysis group. */
(function () {
  'use strict';
  var N = window.PVDB_nav; if (!N) return;
  var GROUPS = N.GROUPS, esc = N.esc, tr = N.tr;
  if (window.__pvdbRailModule) return;
  window.__pvdbRailModule = true;
  function installSectionRail(nav) {
    if (window.top !== window.self || document.getElementById('pv-analysis-rail')) return;
    var group=GROUPS.find(function(g){return g.t==='Identification & Analysis';});
    if (!group) return;
    var categories=[], selected, match;
    function path(href) {return href.split('#')[0].split('?')[0].replace(/index\.html$/, '').replace(/\/$/,'');}
    function hrefMatches(href) {
      var clean=href.split('#')[0], qi=clean.indexOf('?');
      if (qi >= 0 && location.search !== clean.slice(qi)) return false;
      return path(clean)===current;
    }
    var current=path(location.pathname);
    group.items.forEach(function(item){
      if(item.sec){categories.push({label:item,items:[]});return;}
      if(!categories.length || item.admin)return;
      var category=categories[categories.length-1];category.items.push(item);
      [item].concat(item.sub||[]).forEach(function(child){
        if(!child.admin && hrefMatches(child.h) && (!match || (location.hash && child.h===location.pathname+location.hash))){
          match=child;selected=category;
        }
      });
    });
    var workbench=group.items.find(function(item){return item.h==='/analyze/';});
    if(workbench && current===path(workbench.h)) match=workbench;
    if(!match)return;
    var root=document.documentElement, body=document.body;
    var rail=document.createElement('aside'), trigger=document.createElement('button');
    rail.id='pv-analysis-rail';rail.setAttribute('aria-labelledby','pv-rail-title');
    trigger.id='pv-rail-open';trigger.type='button';trigger.setAttribute('aria-controls',rail.id);
    function label(pair){var a=pair.split('|');return '<span data-i18n="'+esc(pair)+'">'+esc(tr(a[0],a[1]))+'</span>';}
    function link(it){return '<a href="'+esc(it.h)+'"'+(match===it?' aria-current="page"':'')+'>'+label(it.i)+'</a>';}
    trigger.innerHTML='<span aria-hidden="true">☰</span>'+label('Tools|工具');
    rail.innerHTML='<div class="pa-heading"><strong id="pv-rail-title">'+label('Analysis|分析工具')+'</strong><button type="button" aria-label="Close sidebar" data-i18n-aria="Close sidebar|收起侧栏">‹</button></div>'+
      (workbench?'<div class="pa-base">'+link(workbench)+'</div>':'')+categories.map(function(cat){
      return '<details'+(cat===selected?' open':'')+'><summary>'+label(cat.label.i)+'</summary>'+cat.items.map(function(item){
        var children=(item.sub||[]).filter(function(sub){return !sub.admin && (item.showSub || sub.h!==item.h);});
        var subOpen=children.indexOf(match)!==-1 || (item.showSub && match===item);
        var sub=children.length?'<details class="pa-more"'+(subOpen?' open':'')+'><summary aria-label="'+esc(item.t)+'" data-i18n-aria="'+esc(item.i)+'"><span aria-hidden="true">›</span></summary>'+children.map(link).join('')+'</details>':'';
        return '<div class="pa-item'+(sub?' pa-parent':'')+'">'+link(item)+sub+'</div>';
      }).join('')+'</details>';
    }).join('');
    body.classList.add('pv-with-analysis');
    nav.after(trigger,rail);
    var wide=matchMedia(match===workbench?'(min-width: 1200px)':'(min-width: 1366px)'), close=rail.querySelector('button');
    function setVisible(open,focus){
      rail.hidden=!open;trigger.hidden=open;
      trigger.setAttribute('aria-expanded',String(open));
      body.classList.toggle('pv-rail-space',open && wide.matches);
      if(focus)(open?close:trigger.offsetWidth?trigger:nav.querySelector('.nav-toggle')).focus({preventScroll:true});
    }
    function reset(){
      var collapsed=false;
      try{collapsed=localStorage.getItem('pvdp.sidebar')==='closed';}catch(_){}
      setVisible(wide.matches && !collapsed,false);
    }
    function toggle(open){
      if(wide.matches)try{localStorage.setItem('pvdp.sidebar',open?'open':'closed');}catch(_){}
      setVisible(open,true);
    }
    function size(){if(!nav.classList.contains('mopen'))root.style.setProperty('--pv-rail-top',Math.ceil(nav.getBoundingClientRect().height)+'px');}
    close.onclick=function(){toggle(false);};trigger.onclick=function(){toggle(true);};
    document.addEventListener('keydown',function(e){
      if(e.key==='Escape' && !rail.hidden && (rail.contains(e.target)|| !wide.matches))toggle(false);
    });
    document.addEventListener('pointerdown',function(e){
      if(!wide.matches && !rail.hidden && !rail.contains(e.target) && !trigger.contains(e.target))setVisible(false,false);
    });
    if(window.ResizeObserver)new ResizeObserver(size).observe(nav);
    wide.addEventListener('change',reset);size();reset();
  }
  function start() {
    var nav = document.getElementById('pvdb-nav');
    if (nav) { try { installSectionRail(nav); } catch (e) {} }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
