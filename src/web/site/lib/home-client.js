/* Plant Virus DB — homepage lightweight interaction helpers.
 * Externalised from index.html so the HTML stays markup-only and scripts defer. */
(function () {
  'use strict';
/* 首页 AI 面板的空会话示例（内嵌模式才渲染；首次发送后自动移除） */
window.PVAI_EXAMPLES = [
  {t: 'Profile + AI summary|档案与AI综述', q: 'What does the TYLCV profile page cover, including the AI summary and genome map?', qzh: 'TYLCV 的病毒档案包含什么？AI 综述和基因组图谱在哪里看？'},
  {t: 'Outbreak & quarantine|疫情与检疫', q: 'Which countries regulate TYLCV, and are there recent outbreak reports?', qzh: '哪些国家对 TYLCV 有检疫要求？最近有疫情报告吗？'},
  {t: 'Explore by dimension|按维度探索', q: 'How do I explore viruses by country, host or transmission mode?', qzh: '怎么按国家、宿主或传播方式探索病毒？'},
  {t: 'Disease & symptoms|病害与症状', q: 'What diseases and symptoms are linked to Cucumber mosaic virus?', qzh: '黄瓜花叶病毒关联哪些病害和症状？'},
  {t: 'Data updates|数据更新', q: 'Where can I check the update date and scope of each PVDP collection?', qzh: '在哪里查看 PVDP 各类数据的更新日期和统计范围？'}
];

(function () {
  /* Chrome 会忽略 autocomplete=off，把账号登录保存的邮箱自动填进首页
     第一个文本框；表单恢复也不一定带 :-webkit-autofill。检索框初始
     readonly 阻止 autofill，用户点击/聚焦后解锁；万一仍被填入（含裸邮箱
     形态），在 300/1500/3000/6000 ms 及聚焦时清除。 */
  var input = document.getElementById('gsq');
  if (!input) return;
  function clearAutofill() {
    try {
      var v = (input.value || '').trim();
      var looksEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v);
      if (input.matches(':-webkit-autofill') || (looksEmail && !input.dataset.typed)) {
        input.value = '';
      }
    } catch (e) {}
  }
  setTimeout(clearAutofill, 300);
  setTimeout(clearAutofill, 1500);
  setTimeout(clearAutofill, 3000);
  setTimeout(clearAutofill, 6000);
  ['focus', 'mousedown', 'keydown', 'touchstart'].forEach(function (ev) {
    input.addEventListener(ev, function () { input.removeAttribute('readonly'); }, { passive: true });
  });
  ['keydown', 'paste'].forEach(function (ev) {
    input.addEventListener(ev, function () { input.dataset.typed = '1'; }, { passive: true });
  });
  input.addEventListener('beforeinput', function () { input.dataset.typed = '1'; }, { passive: true });
  input.addEventListener('focus', clearAutofill);
})();

(function(){
 const track=document.getElementById('pv-stats'), pages=track.children;
 const [prev,status,next]=track.nextElementSibling.children;
 const step=()=>pages[1].offsetLeft-pages[0].offsetLeft;
 const current=()=>Math.max(0,Math.min(pages.length-1,Math.round(track.scrollLeft/step())));
 function update(){
   const index=current(), label=(index+1)+' / '+pages.length;
   if(status.textContent!==label)status.textContent=label;
   prev.disabled=index===0;next.disabled=index===pages.length-1;
 }
 function move(delta){
   const index=Math.max(0,Math.min(pages.length-1,current()+delta));
   track.scrollTo({left:index*step(),behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
 }
 prev.onclick=()=>move(-1);next.onclick=()=>move(1);
 // Leave touch and trackpad scrolling to the browser.
 let start=null;
 track.addEventListener('dragstart',e=>e.preventDefault());
 track.addEventListener('pointerdown',e=>{
   if(e.pointerType==='mouse' && e.button===0)start=e.clientX;
 });
 track.addEventListener('pointermove',e=>{
   if(start===null || e.pointerType!=='mouse')return;
   if(!e.buttons){start=null;return;}
   if(Math.abs(e.clientX-start)>8){
     track.setPointerCapture(e.pointerId);
     track.classList.add('dragging');
   }
 });
 track.addEventListener('pointerup',e=>{
   if(start!==null && Math.abs(e.clientX-start)>40)move(e.clientX<start?1:-1);
   start=null;track.classList.remove('dragging');
 });
 track.addEventListener('pointercancel',()=>{start=null;track.classList.remove('dragging')});
 track.addEventListener('scroll',update,{passive:true});
 track.addEventListener('keydown',e=>{
   if(e.key!=='ArrowRight' && e.key!=='ArrowLeft')return;
   e.preventDefault();track.focus({preventScroll:true});move(e.key==='ArrowRight'?1:-1);
 });
 new ResizeObserver(update).observe(track);update();
})();

/* 页脚数据版本号：build_site_meta.py 从 docs/data/DATA_VERSION 生成的 site-version.js 供给 */
(function () {
  var el = document.getElementById('hub-ver');
  if (el && window.PVDB_SITE && PVDB_SITE.version) el.textContent = 'v' + PVDB_SITE.version;
})();

/* 检索示例：点击填入检索框并立即检索（结果展开时示例由 CSS 自动隐藏） */
(function () {
  var box = document.getElementById('ai-examples');
  if (!box) return;
  box.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('.ex') : null;
    if (!b) return;
    var q = document.getElementById('gsq');
    if (!q) return;
    q.value = b.getAttribute('data-q') || '';
    q.dispatchEvent(new Event('input', { bubbles: true }));
    q.focus();
  });
})();

/* 卡片悬停浮层：首次悬停时把 .sum 完整描述克隆成 .ov（取当下语言文本，语言切换后按卡惰性更新） */
(function () {
  document.querySelectorAll('.home-left .card').forEach(function (card) {
    card.addEventListener('mouseenter', function () {
      var sum = card.querySelector('.sum');
      if (!sum) return;
      var ov = card.querySelector('.ov');
      if (!ov) {
        ov = document.createElement('div');
        ov.className = 'ov';
        ov.setAttribute('aria-hidden', 'true');
        card.appendChild(ov);
      }
      ov.textContent = sum.textContent;
    });
  });
})();

  /* Visitor map + miRNA stats are below the fold: fetch/run only when idle or
     when the footer approaches the viewport. */
  var extrasLoaded = false;
  function loadExtras() {
    if (extrasLoaded) return;
    extrasLoaded = true;
    var s = document.createElement('script');
    s.src = '/lib/home-extras.js?v=20261229a';
    s.defer = true;
    document.head.appendChild(s);
  }
  var foot = document.getElementById('sf-visitor-map') || document.querySelector('footer.site-foot');
  if ('IntersectionObserver' in window && foot) {
    var io = new IntersectionObserver(function (entries) {
      if (entries.some(function (e) { return e.isIntersecting; })) {
        io.disconnect(); loadExtras();
      }
    }, { rootMargin: '400px' });
    io.observe(foot);
  }
  function whenIdle() {
    if (window.requestIdleCallback) window.requestIdleCallback(loadExtras, { timeout: 2500 });
    else setTimeout(loadExtras, 1200);
  }
  if (document.readyState === 'complete') whenIdle();
  else window.addEventListener('load', whenIdle, { once: true });
})();
