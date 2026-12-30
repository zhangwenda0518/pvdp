/* Plant Virus DB — site-nav integrations module.
 * Public-page Agent handoff context and the inline page-to-Agent launcher. */
// Public-page handoff only: never copy table cells, query text, form data or job identifiers.
(function(){
  if(location.pathname.startsWith('/agent/'))return;
  document.addEventListener('click',function(e){
    var a=e.target.closest&&e.target.closest('a[href]');if(!a||a.origin!==location.origin||a.pathname!=='/agent/')return;
    try{
      var path=location.pathname.replace(/index\.html$/,'');
      if(path==='/tools/walrus/app/')path='/tools/walrus/';
      if(path.length>100)return;
      var meta={path:path,ts:Date.now(),filters:[],tables:[]},url=new URL(location.href);
      var modules={
        '/taxa/':['按分类版本和阶元统计，异名不能重复计算','rank namemode scope'],
        '/stats/':['先说明全库或参考库，分组和不一定等于总体','scope category'],
        '/reference/phylo/':['树上显示的节点不是平台物种总量','scope rank'],
        '/virus-structure/':['区分实验结构与预测模型，多个来源可能重合','source family'],
        '/primers/':['目录条目与独立物种的计数单位不同','family species type'],
        '/taxablast/':['匹配列表是当前报告的可见子集，并非分类目录','rank'],
        '/identify/':['区分候选条目和已核实记录','scope'],
        '/orfann/':['注释项是推断结果，不能代替实验证据','category'],
        '/tools/evolution/':['区分绘图分组与实际记录数','scope'],
        '/tools/phylo/':['树的展示分组不是总体分类计数','refFamily refGenus'],
        '/tools/sdt/':['说明矩阵指标和显示排序，颜色本身不是统计显著性','orderMode metricSelect colorScheme scaleMode'],
        '/tools/wasm-consensus/':['页面示例与当前生成结果分开说明',''],
        '/tools/walrus/':['区分示例视图与已完成的项目结果',''],
        '/docking/':['候选构象排序不是实验证据',''],
        '/ncbisub/':['区分预览、提交和正式收录状态',''],
        '/help/output-formats.html':['格式示例不是已完成任务的实际文件',''],
        '/help/api.html':['区分接口分页返回数量与目录记录总数',''],
        '/statistics/coverage/':['覆盖维度须区分缺失和不适用','hostsrc gap family'],
        '/alerts/':['报道条目不是独立事件','tier source stype member status etype country'],
        '/regulatory/':['辖区清单不代表实际分布','rstatus rcountry'],
        '/relations/':['关系边不是独立实体','fpers fmech fFam fGenus fGrp'],
        '/hosts/':['区分寄主名称与关联记录','fpers fmech fFam fGenus fGrp'],
        '/diseases/':['区分候选关联与已核实证据','evidence source confidence scope mFamily mGrade mReview'],
        '/taxa/':['同一分类版本和阶元下比较','rank namemode scope group'],
        '/literature/':['题录按文献标识去重，月份不是取样日期','monthYear ragMode'],
        '/control/':['排序不代表证据强度','sortControl'],
        '/evidence/':['区分证据条目与来源数','status dimension confidence'],
        '/eve/':['前N项不是完整分布','topn'],
        '/phylo/':['区分展示层级与完整数据范围','depth displayPreset msourceSel mfamSel mtreeSel'],
        '/pamirdb/':['预测条目不是实验验证','sel-mfam sel-mgen sel-sp sel-vf sel-vg f-tier'],
        '/photos/':['图片数不等于独立样本数','source'],
        '/genes/':['按来源中的基因标识符计数','family species'],
        '/features/':['注释条目不能等同实验验证','type'],
        '/reference/globe/':['地点记录只反映已有资料','country year'],
        '/viruspage/':['档案名称与物种名须分开','family genus'],
        '/statistics/':['核对全库与参考库统计范围','scope'],
        '/explore/':['区分当前分页和总记录数','family genus species'],
        '/knowledge/':['检索片段不能代表完整论文','source'],
        '/analyze/':['预期文件说明不表示任务已执行','type']
      };
      var cfg=modules[path];
      if(!cfg)return;
      if(cfg){
        meta.filters.push('口径：'+cfg[0]);
        cfg[1].split(' ').forEach(function(id){
          var x=document.getElementById(id);
          if(!x||x.tagName!=='SELECT'||!x.offsetWidth||!x.value)return;
          var value=x.selectedOptions[0].text.trim();
          if(/^[\p{L}\p{N} _.,()/:+-]{1,80}$/u.test(value))meta.filters.push(id+'='+value);
        });
      }
      ['year','family','genus','species','country','page','page_size','type','scope','category','rank','status'].forEach(function(k){
        var sel=document.querySelector('select[name="'+k+'"],select#'+k+',select#filter-'+k);
        var v=sel&&sel.offsetWidth?sel.value:url.searchParams.get(k);
        if(v&&/^[\p{L}\p{N} _.,()-]{1,65}$/u.test(v))meta.filters.push(k+'='+v);
      });
      Array.from(document.querySelectorAll('main table, table.dataTable, [role=main] table')).filter(function(x){return x.offsetWidth;}).slice(0,3).forEach(function(table){
        var cols=Array.from(table.querySelectorAll('thead th')).slice(0,10).map(function(x){return x.textContent.trim();}).filter(function(c){return /^[\p{L}\p{N} _()/.-]{1,36}$/u.test(c);});
        if(cols.length)meta.tables.push({cols:cols,rows:Array.from(table.querySelectorAll('tbody tr')).filter(function(r){return r.offsetHeight;}).length});
      });
      meta.filters=Array.from(new Set(meta.filters));
      sessionStorage.setItem('pvdp:public-view',JSON.stringify(meta));
    }catch(ignore){}
  },true);
})();

/* Inline page-to-Agent entry (only on public data pages; harmless elsewhere). */
(function(){
  if(location.pathname.indexOf('/agent/')===0)return;
  if(document.getElementById('pvdb-agent-inline-script'))return;
  if(!document.getElementById('pvdb-agent-sdk-script')){
    var k=document.createElement('script');
    k.id='pvdb-agent-sdk-script';
    k.src='/lib/pvdp-agent-sdk.js?v=20261230c';
    k.defer=true;
    (document.head||document.documentElement).appendChild(k);
  }
  var s=document.createElement('script');
  s.id='pvdb-agent-inline-script';
  s.src='/lib/agent-inline-entry.js?v=20261230d';
  s.defer=true;
  (document.head||document.documentElement).appendChild(s);
})();
