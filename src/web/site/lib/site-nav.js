/* ============================================================
 * Plant Virus DB — shared site navigation core (site-nav v5.0)
 * ============================================================
 * Core only: nav data + rendering + dropdown/mobile interactions + lazy
 * module loaders. Feature code lives in /lib/site-nav-*.js and
 * /lib/autofill-guard.js, loaded on demand (idle / interaction / route).
 * Styles live in /lib/site-nav.css (cached across pages).
 * Full change history: CHANGELOG.md.
 * ============================================================ */
(function () {
  'use strict';
  if (window.PVDB_nav) return;

  // 同步执行期一次性抓取 <script> 标签（DOMContentLoaded 之后 currentScript 为 null，
  // data-active / data-badge / data-footer 会静默失效 —— v3 修复）
  var ME = (typeof document.currentScript === 'object' && document.currentScript) || null;

  /* 管理员入口默认由 .admin-only 隐藏，身份确认后由 mode.js 显示。 */

  var VER = '20261230b';
  var LOADED = {};
  var CSS_CRITICAL = 'html:not([data-pvdb-admin="1"]) .admin-only{display:none!important}'
    /* Pre-stylesheet guards: site-nav.css arrives right after this style.
       Without them a cold-cache first paint stretches the width-less nav
       SVGs (Home / Agent) across the viewport and stacks every dropdown
       inline.  These rules are less specific than site-nav.css, so the
       real styles win as soon as the sheet parses. */
    + '#pvdb-nav svg{width:18px;height:18px;flex:none}'
    + '#pvdb-nav>.pvdp-nav-art{display:none}'
    + '#pvdb-nav .grp>.menu,#pvdb-nav .sub{display:none}'
    + 'html:is([data-pvdp-view="terms"],[data-pvdp-view="license"],[data-pvdp-view="privacy"],[data-pvdp-view="about"],[data-pvdp-view="numbers"],[data-pvdp-view="i"],[data-pvdp-view="virus"]) body>main{box-sizing:border-box;max-width:1000px;padding:clamp(22px,3.2vw,48px);margin:30px auto 40px;background:#fff;line-height:1.7;border:1px solid #dce7ef;border-radius:14px}'
    + '@media screen and (min-width:1100px){html:is([data-pvdp-view="terms"],[data-pvdp-view="license"],[data-pvdp-view="privacy"],[data-pvdp-view="about"]) body>main{margin-inline:auto;max-width:1000px;display:grid;align-items:start;grid-template-columns:210px minmax(0,1fr);column-gap:28px;padding:36px 42px 40px}html:is([data-pvdp-view="terms"],[data-pvdp-view="license"],[data-pvdp-view="privacy"],[data-pvdp-view="about"]) body>main>*{grid-column:1/-1;min-width:0}html:is([data-pvdp-view="terms"],[data-pvdp-view="license"],[data-pvdp-view="privacy"],[data-pvdp-view="about"]) body>main>h2{grid-column:1;border:0;padding:0;font-size:19px;line-height:1.42;margin:18px 0}html:is([data-pvdp-view="terms"],[data-pvdp-view="license"],[data-pvdp-view="privacy"],[data-pvdp-view="about"]) body>main>h2~:not(h2){grid-column:2;margin-block:6px 12px;max-width:76ch}html:is([data-pvdp-view="terms"],[data-pvdp-view="license"],[data-pvdp-view="privacy"],[data-pvdp-view="about"]) body>main>h2+:not(h2){margin-top:18px}}'
    + '@media screen and (max-width:720px){html:is([data-pvdp-view="terms"],[data-pvdp-view="license"],[data-pvdp-view="privacy"],[data-pvdp-view="about"]) body>main{margin:0 auto;border:none;border-bottom:1px solid #dce7ef;border-radius:0;padding:24px max(18px,env(safe-area-inset-left)) 32px;overflow-wrap:anywhere}}'
    + ':root[data-pvdp-view]{--pv-title:clamp(29px,2.36vw,36px);--pv-text:clamp(15px,1vw,17px);--pv-gutter:clamp(16px,2vw,48px);--pv-bar:76px}'
    + '@media (min-width:1600px){:root[data-pvdp-view]{--pv-bar:82px}}@media (max-width:1199px){:root[data-pvdp-view]{--pv-bar:58px}}'
    + 'html[data-pvdp-view] #pvdb-nav{min-height:var(--pv-bar);height:var(--pv-bar);box-sizing:border-box;padding-inline:var(--pv-gutter);gap:clamp(8px,1.15vw,26px);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei",sans-serif;line-height:1.4;text-align:left}'
    + 'html[data-pvdp-view] #pvdb-nav:not(.mopen){height:var(--pv-bar)}'
    + 'html[data-pvdp-view] #pvdb-nav>a.brand:first-of-type{display:inline-flex;align-items:center;gap:9px;margin-right:auto;padding:0;font:800 clamp(31px,2.25vw,38px)/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei",sans-serif;letter-spacing:-.045em;white-space:nowrap;color:#123960}'
    + 'html[data-pvdp-view] #pvdb-nav .grp:not(.admin-grp)>.grp-btn{font-size:clamp(15px,1.02vw,18px);font-weight:550;line-height:1.35;padding:11px clamp(8px,.68vw,14px);gap:7px;border-radius:8px;background:transparent;color:#28455e}'
    + 'html[data-pvdp-view] #pvdb-nav>a.pv-main{font-size:clamp(15px,1.02vw,18px);padding:8px 10px;color:#28455e}'
    + 'html:is([data-pvdp-view="terms"],[data-pvdp-view="license"],[data-pvdp-view="privacy"],[data-pvdp-view="about"],[data-pvdp-view="numbers"],[data-pvdp-view="i"],[data-pvdp-view="virus"],[data-pvdp-view="methods"],[data-pvdp-view="citation"]) main>h1{font:710 var(--pv-title)/1.2 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei",sans-serif;letter-spacing:-.025em;color:#123960;margin-top:0;overflow-wrap:anywhere}'
    + 'html:is([data-pvdp-view="terms"],[data-pvdp-view="license"],[data-pvdp-view="privacy"],[data-pvdp-view="about"],[data-pvdp-view="numbers"],[data-pvdp-view="i"],[data-pvdp-view="virus"],[data-pvdp-view="methods"],[data-pvdp-view="citation"]) main :is(p,li){font-size:var(--pv-text);line-height:1.7;overflow-wrap:anywhere}'
    + 'html:is([data-pvdp-view="terms"],[data-pvdp-view="license"],[data-pvdp-view="privacy"],[data-pvdp-view="about"],[data-pvdp-view="numbers"],[data-pvdp-view="methods"],[data-pvdp-view="citation"],[data-pvdp-view="i"],[data-pvdp-view="virus"]) main :is(h2,h3){color:#123960;letter-spacing:-.012em}';

  function loadScript(src, opts) {
    var s = document.createElement('script');
    s.src = src;
    if (opts && opts.async) s.async = true;
    if (opts && opts.defer) s.defer = true;
    (document.head || document.documentElement).appendChild(s);
    return s;
  }
  function ensureModule(name, file) {
    if (LOADED[name]) return;
    LOADED[name] = true;
    loadScript(file + (file.indexOf('?') >= 0 ? '&' : '?') + 'v=' + VER, { async: true });
  }
  function onIdle(fn, timeout) {
    if (window.requestIdleCallback) {
      window.requestIdleCallback(fn, { timeout: timeout || 2000 });
    } else {
      setTimeout(fn, Math.min(timeout || 2000, 600));
    }
  }
  function ensureNavCss() {
    if (document.getElementById('pvdb-nav-css')) return;
    var lk = document.createElement('link');
    lk.id = 'pvdb-nav-css';
    lk.rel = 'stylesheet';
    lk.href = '/lib/site-nav.css?v=' + VER;
    document.head.appendChild(lk);
  }
  function ensureRum() {
    if (window.__pvdbRumRequested) return;
    window.__pvdbRumRequested = true;
    loadScript('/lib/rum.js?v=' + VER, { async: true });
  }
  ensureRum();

  /* v4.1 分组：与首页四大分区同名同口径；sub = 三级飞出（URL 均为线上实际路由） */
  /* v4.41 分组：与首页 5 个卡片分区一一对应（2026-12-11 首页口径）
     组名 / 条目名 / 顺序 = /index.html 的 <h2 class="sec"> 与卡片 <h3>；
     不在首页卡片上的二级页面收进对应卡片的 sub（Reference / Taxonomy /
     Phylogeny / Literature / Annotation / Help 等），不再单开一级分组。 */
  var GROUPS = [
    { t: 'Sequences & Structures', i: 'Sequences & Structures|序列与结构', items: [
      { t: 'Reference Database', h: '/reference/', i: 'Reference Database|参考数据库', sub: [
        { t: 'Dashboard', h: '/reference/', i: 'Dashboard|概览', exact: true },
        { t: 'Sequences', h: '/reference/sequences.html', i: 'Sequences|序列浏览' },
        { t: 'Proteins', h: '/reference/protein/', i: 'Proteins|蛋白质' },
        { t: 'Protein Annotation DB', h: '/protein_annotation/', i: 'Protein Annotation DB|蛋白注释库' },
        { t: 'Structures', h: '/structures3d/', i: 'Structures|结构' },
        { t: 'Globe', h: '/reference/globe/', i: 'Globe|全球分布' },
        { t: 'Phylogeny', h: '/reference/phylo/', i: 'Phylogeny|系统发育' }
      ]},
      { t: 'Full Database', h: '/full/', i: 'Full Database|完整数据库', sub: [
        { t: 'Dashboard', h: '/full/', i: 'Dashboard|概览', exact: true },
        { t: 'Sequences', h: '/full/sequences.html', i: 'Sequences|序列浏览' },
        { t: 'Time', h: '/full/time.html', i: 'Time|时间分布' },
        { t: 'Geography', h: '/explore/countries/', i: 'Geography|国家与地区' },
        { t: 'Distribution', h: '/full/geography.html', i: 'Distribution|地理分布' },
        { t: 'Host', h: '/full/host.html', i: 'Host|宿主' }
      ]},
      { t: 'Reference Proteins', h: '/reference/protein/', i: 'Reference Proteins|参考蛋白' },
      { t: 'RNA Structures', h: '/features/', i: 'RNA Structures|RNA 结构' },
      { t: 'Protein Structures', h: '/structures3d/', i: 'Protein Structures|蛋白结构' },
      { t: 'Primer Database', h: '/primers/', i: 'Primer Database|引物数据库' },
    ]},
    { t: 'Viruses & Knowledge', i: 'Viruses & Knowledge|病毒与知识', items: [
      { t: 'Virus Profile', h: '/viruspage/', i: 'Virus Profile|病毒全档' },
      { t: 'Virus Taxonomy', h: '/taxa/', i: 'Virus Taxonomy|病毒分类（科·属·种）' },
      { t: 'Virus Explorer', h: '/explore/', i: 'Virus Explorer|病毒浏览器' },
      { t: 'Literature Tracker', h: '/literature/', i: 'Literature Tracker|文献追踪', sub: [
        { t: 'Literature Tracker', h: '/literature/', i: 'Literature Tracker|文献追踪' },
        { t: 'Evidence Records', h: '/evidence/', i: 'Evidence Records|证据记录' },
        { t: 'Literature Evidence', h: '/litmin/', i: 'Literature Evidence|文献证据' }
      ]},
      { t: 'Knowledge RAG', h: '/knowledge/', i: 'Knowledge RAG|知识库问答' },
    ]},
    { t: 'Diseases & Control', i: 'Diseases & Control|病害与防控', items: [
      { t: 'Diseases & Symptoms', h: '/diseases/', i: 'Diseases & Symptoms|病害与症状', sub: [
        { t: 'Viral Diseases', h: '/diseases/', i: 'Viral Diseases|病毒病害' },
        { t: 'Symptom Photos', h: '/photos/', i: 'Symptom Photos|症状照片' },
        { t: 'Symptom Differential', h: '/explore/symptoms/#differential', i: 'Symptom Differential|症状鉴别' }
      ]},
      { t: 'Hosts & Transmission', h: '/relations/', i: 'Hosts & Transmission|宿主与传播', sub: [
        { t: 'Hosts', h: '/relations/?tab=host', i: 'Hosts|宿主' },
        { t: 'Vectors', h: '/relations/?tab=vector', i: 'Vectors|媒介' },
        { t: 'Transmission modes', h: '/relations/?tab=mode', i: 'Transmission modes|传播方式' },
        { t: 'All triplets', h: '/relations/?tab=triplet', i: 'All triplets|全部三元组' }
      ]},
      { t: 'Outbreaks & Control', h: '/alerts/', i: 'Outbreaks & Control|疫情与防控', sub: [
        { t: 'Outbreak Events', h: '/alerts/', i: 'Outbreak Events|疫情事件' },
        { t: 'Quarantine Status', h: '/regulatory/', i: 'Quarantine Status|检疫状态' },
        { t: 'Control Measures', h: '/control/', i: 'Control Measures|防控措施' }
      ]},
      { t: 'Resistance & Antivirals', h: '/genes/', i: 'Resistance & Antivirals|抗性与抗病毒化合物', sub: [
        { t: 'Dashboard', h: '/genes/', i: 'Dashboard|仪表盘', exact: true },
        { t: 'NLR', h: '/genes/gene_browser.html#nlr', i: 'NLR|NLR' },
        { t: 'sRNA', h: '/genes/gene_browser.html#srna', i: 'sRNA|sRNA' },
        { t: 'UPS', h: '/genes/gene_browser.html#ups', i: 'UPS|UPS' },
        { t: 'miRNA', h: '/genes/gene_browser.html#mirna', i: 'miRNA|miRNA' },
        { t: 'Antiviral Chemistry', h: '/genes/chem/', i: 'Antiviral Chemistry|抗病毒化合物' },
        { t: 'Downloads', h: '/genes/gene_browser.html#downloads', i: 'Downloads|下载' }
      ]},
    ]},
    { t: 'Identification & Analysis', i: 'Identification & Analysis|鉴定与分析', items: [
      { t: 'Analysis Workbench', h: '/analyze/', i: 'Analysis Workbench|分析工作台' },
      { sec: true, t: 'Extraction & Assembly', i: 'Extraction & Assembly|提取与组装' },
      { t: 'Virus-Extract', h: '/tools/virus-extract/', i: 'Virus-Extract|病毒序列提取' },
      { t: 'Virus Assembly', h: '/tools/virus-assembly/', i: 'Virus Assembly|病毒组装' },
      { t: 'Virus Consensus', h: '/tools/wasm-consensus/', i: 'Virus Consensus|病毒共识' },
      { sec: true, t: 'Identification & Annotation', i: 'Identification & Annotation|鉴定与注释' },
      { t: 'Virus-Identify', h: '/identify/', i: 'Virus-Identify|病毒鉴定' },
      { t: 'Virus Classified', h: '/taxablast/', i: 'Virus Classified|序列分类（TaxaBLAST）' },
      { t: 'Virus Annotation', h: '/orfann/', i: 'Virus Annotation|病毒注释' },
      { t: 'Virus-Submission', h: '/ncbisub/', i: 'Virus-Submission|病毒提交' },
      { sec: true, t: 'Structure & Interactions', i: 'Structure & Interactions|结构与互作' },
      { t: 'Virus Structure', h: '/virus-structure/', i: 'Virus Structure|病毒结构预测', sub: [
        { t: 'RNA Secondary Structure (ScanFold)', h: '/virus-structure/#rna', i: 'RNA Secondary Structure (ScanFold)|RNA 二级结构（ScanFold）' },
        { t: 'Protein Homology Modeling', h: '/virus-structure/#protein', i: 'Protein Homology Modeling|蛋白同源建模' }
      ]},
      { t: 'Virus-Docking', h: '/docking/', i: 'Virus-Docking|病毒-化合物对接', sub: [
        { t: 'Docking Workbench', h: '/docking/', i: 'Docking Workbench|分子对接工作台' },
        { t: 'Research Tools', h: '/docking/tools/', i: 'Research Tools|研究工具' },
        { t: 'Browser Docking (WASM)', h: '/docking/wasm/', i: 'Browser Docking (WASM)|浏览器对接' }
      ]},
      { t: 'Virus-miRNA', h: '/pamirdb/', i: 'Virus-miRNA|病毒 miRNA 预测', sub: [
        { t: 'Prediction Workspace', h: '/pamirdb/', i: 'Prediction Workspace|预测工作台' },
        { t: 'miRNA–Protein Network', h: '/pamirdb/network.html', i: 'miRNA–Protein Network|miRNA-蛋白互作网络' }
      ]},
      { t: 'Virus-Primer', h: '/primers/design', i: 'Virus-Primer|病毒引物设计', showSub: true, sub: [
        { t: 'PCR Detection', h: '/primers/design', i: 'PCR Detection|PCR 检测' },
        { t: 'qPCR Real-time', h: '/primers/design?mode=qPCR', i: 'qPCR Real-time|qPCR 实时定量' },
        { t: 'Consensus', h: '/primers/vhir', i: 'Consensus|共识引物（VHIRPrimerLab）' },
        { t: 'LAMP Design', h: '/primers/design?mode=LAMP', i: 'LAMP Design|LAMP 设计' }
      ]},
      { sec: true, t: 'Comparison & Evolution', i: 'Comparison & Evolution|比较与进化' },
      { t: 'Virus SDT', h: '/tools/sdt/', i: 'Virus SDT|病毒 SDT' },
      { t: 'Virus Tree', h: '/tools/phylo/', i: 'Virus Tree|病毒树', sub: [
        { t: 'Whole-genome Phylogeny & Synteny', h: '/tools/phylo/', i: 'Whole-genome Phylogeny & Synteny|全基因组系统发育与同线性' },
        { t: 'Marker-Gene Phylogeny', h: '/tools/phylo-marker/', i: 'Marker-Gene Phylogeny|Marker 基因系统发育' }
      ]},
      { t: 'Virus-Evolution', h: '/tools/evolution/', i: 'Virus-Evolution|病毒进化' },
      { t: 'Virus-Genetics', h: '/tools/walrus/app/index.html', i: 'Virus-Genetics|病毒遗传学', sub: [
        { t: 'HyPhy / WALRUS (WASM)', h: '/tools/walrus/app/index.html', i: 'HyPhy / WALRUS (WASM)|HyPhy 本地分析' },
        { t: 'Cross-species Gene Catalog', h: '/tools/walrus/genes/', i: 'PlantVirusDB Gene Catalog|PlantVirusDB 基因目录' },
        { t: 'Intraspecific Species Cohorts', h: '/tools/walrus/species/', i: 'Species Cohorts (intraspecific)|种内 cohort' },
        { t: 'Genome → CDS (cawlign Extract)', h: '/tools/walrus/extract/', i: 'cawlign Extract (genome→CDS)|cawlign 参考提取 CDS' }
      ]},
    ]},
    { t: 'Data & Support', i: 'Data & Support|数据与支持', items: [
      { t: 'Statistics', h: '/statistics/', i: 'Statistics|数据统计', directLink: true, sub: [
        { t: 'Platform statistics', h: '/statistics/', i: 'Platform statistics|平台统计' },
        { t: 'Coverage matrix', h: '/statistics/coverage/', i: 'Coverage matrix|覆盖矩阵' },
        { t: 'Coverage charts', h: '/statistics/charts/', i: 'Coverage charts|覆盖统计图' },
        { t: 'Dataset overview', h: '/statistics/overview/', i: 'Dataset overview|数据概况' },
        { t: 'Data atlas', h: '/statistics/atlas/', i: 'Data atlas|数据全景' }
      ]},
      { t: 'Download Data', h: '/download.html', i: 'Download Data|数据下载' },
      { t: 'Submit Data', h: '/submit.html', i: 'Submit Data|数据提交' },
      { t: 'Other Resources', h: '/resources.html', i: 'Other Resources|其他资源' },
      { t: 'Help & Documentation', h: '/help/', i: 'Help & Documentation|帮助文档', sub: [
        { t: 'Help Center', h: '/help/', i: 'Help Center|帮助中心' },
        { t: 'Examples', h: '/help/#examples', i: 'Examples|使用示例' },
        { t: 'API / MCP / Skills', h: '/help/api.html', i: 'API / MCP / Skills|API / MCP / 智能体技能' },
        { t: 'Methods', h: '/help/#methods', i: 'Methods|建库与方法' },
        { t: 'Cite PVDP', h: '/citation.html', i: 'Cite PVDP|引用 PVDP' },
        { t: 'Implementation & Architecture', h: '/help/implementation.html', i: 'Implementation & Architecture|实现与架构', paletteOnly: true },
        { t: 'Saved catalogue check', h: '/help/saved-result.html', i: 'Saved catalogue check|已保存的清单核查结果', paletteOnly: true },
        { t: 'Parameter Wiki', h: '/help/parameter-wiki.html', i: 'Parameter Wiki|参数 Wiki', paletteOnly: true },
        { t: 'Output Formats', h: '/help/output-formats.html', i: 'Output Formats|输出格式', paletteOnly: true },
        { t: 'Tool API Reference', h: '/help/api-tools.html', i: 'Tool API Reference|工具 API 参考', paletteOnly: true },
        { t: 'Workflow & Methods', h: '/workflow/', i: 'Workflow & Methods|分析流程与方法', paletteOnly: true },
        { t: 'Virus Profiles Guide', h: '/help/virus-profile.html', i: 'Virus Profiles Guide|病毒档案指南', paletteOnly: true },
        { t: 'Reference Guide', h: '/help/reference.html', i: 'Reference Guide|参考库指南', paletteOnly: true },
        { t: 'Detection Primers Guide', h: '/help/primers.html', i: 'Detection Primers Guide|检测引物指南', paletteOnly: true },
        { t: 'Structures Guide', h: '/help/uniprot3d.html', i: 'Structures Guide|蛋白结构指南', paletteOnly: true },
        { t: 'Fold Web Guide', h: '/help/fold.html', i: 'Fold Web Guide|自折叠服务指南', paletteOnly: true },
        { t: 'Virus Structure Guide', h: '/help/virus-structure.html', i: 'Virus Structure Guide|病毒结构预测指南', paletteOnly: true },
        { t: 'Relations Guide', h: '/help/relations.html', i: 'Relations Guide|关系库指南', paletteOnly: true },
        { t: 'Vector Guide', h: '/help/vector.html', i: 'Vector Guide|媒介数据指南', paletteOnly: true },
        { t: 'Photos Guide', h: '/help/photos.html', i: 'Photos Guide|症状照片指南', paletteOnly: true },
        { t: 'EVE Guide', h: '/help/eve.html', i: 'EVE Guide|EVE 全景指南', paletteOnly: true },
        { t: 'Genes Guide', h: '/help/genes.html', i: 'Genes Guide|抗性基因指南', paletteOnly: true },
        { t: '1KP Guide', h: '/help/onekp.html', i: '1KP Guide|1KP 病毒组指南', admin: true, paletteOnly: true },
        { t: 'SRA STAT Guide', h: '/sra/methods', i: 'SRA STAT Guide|SRA 监测方法与口径', admin: true, paletteOnly: true },
        { t: 'Phylogeny Guide', h: '/help/phylo.html', i: 'Phylogeny Guide|进化树指南', paletteOnly: true },
        { t: 'Virus-Identify Guide', h: '/help/identify.html', i: 'Virus-Identify Guide|病毒鉴定指南', paletteOnly: true },
        { t: 'Virus Classified Guide', h: '/help/taxablast.html', i: 'Virus Classified Guide|序列分类指南', paletteOnly: true },
        { t: 'Virus-miRNA Guide', h: '/help/pamirdb.html', i: 'Virus-miRNA Guide|病毒 miRNA 指南', paletteOnly: true },
        { t: 'Literature Guide', h: '/help/literature.html', i: 'Literature Guide|文献追踪指南', paletteOnly: true },
        { t: 'Knowledge Guide', h: '/help/knowledge.html', i: 'Knowledge Guide|知识库指南', paletteOnly: true },
        { t: 'Resources Guide', h: '/help/resources.html', i: 'Resources Guide|资源页指南', paletteOnly: true },
        { t: 'Virus Annotation Guide', h: '/help/orfann.html', i: 'Virus Annotation Guide|病毒注释指南', paletteOnly: true },
        { t: 'Tutorial', h: '/help/tutorial-zh.html', i: 'Tutorial|入门教程', paletteOnly: true }
      ]},
      { t: 'Privacy Policy', h: '/privacy.html', i: 'Privacy Policy|隐私政策', paletteOnly: true },
      { t: 'Terms of Use', h: '/terms.html', i: 'Terms of Use|使用条款', paletteOnly: true },
    ]},
  ];

  /* 不入组的直链（2026-12-06: Methods 已并入 /help/#methods，从导航栏移除） */
  var FLAT = [];

  /* 管理员分组：仅管理员账号可见（.admin-only 兜底）；顶栏渲染为独立 Admin 组，非管理员由
     mode.js 移除。不并入 GROUPS，避免命令面板 / 站点地图在用户模式下暴露内部入口。 */
  var ADMIN_GROUP = {
    t: 'Admin', i: 'Admin|管理', admin: true, items: [
      { t: 'Admin Console (sign-in required)', h: '/dev/', i: 'Admin Console (sign-in required)|管理控制台（需登录）' },
      { t: 'Task Center', h: '/task-center/', i: 'Task Center|任务中心' },
      { t: 'Admin Task Center', h: '/identify/?tab=tasks', i: 'Admin Task Center|管理任务中心' },
      { t: 'Service Health', h: '/dev/#health', i: 'Service Health|服务健康' },
      { t: 'API Catalog', h: '/api/v1', i: 'API Catalog|API 目录' },
      { t: 'Numbers Ledger', h: '/numbers.html', i: 'Numbers Ledger|数字口径' },
      { t: 'TE & EVE Database', h: '/te/', i: 'TE & EVE Database|TE 与 EVE 数据库' },
      { t: 'SRA STAT', h: '/sra/', i: 'SRA STAT|SRA STAT 监测', sub: [
        { t: 'Surveillance Overview', h: '/sra/', i: 'Surveillance Overview|监测概览' },
        { t: 'Virus–Host Detections', h: '/sra/virus', i: 'Virus–Host Detections|病毒 → 宿主域' },
        { t: '1KP Virome', h: '/onekp/', i: '1KP Virome|1KP 病毒组' }
      ]},
      { t: 'Serratus Discovery', h: '/serratus/', i: 'Serratus Discovery|Serratus 病毒发现' }
    ]
  };

  function esc(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* 2026-12-06: 导航自建控件（账号菜单、登录入口、跳转链接）不再写死
     「English｜中文」，统一按当前语言只显示单语；i18n.js 未就绪时
     直接读 localStorage，保证首屏也不混排。 */
  function tr(en, zh) {
    var L = null;
    try { L = window.PVDB_i18n && PVDB_i18n.lang && PVDB_i18n.lang(); } catch (e) {}
    if (!L) { try { L = localStorage.getItem('pvdb_lang'); } catch (e) {} }
    return (L === 'zh' && zh) ? zh : en;
  }

  // 与 docs/i18n.js 的 markActive 同口径：整串精确匹配，再前缀匹配
  // Hash links (e.g. /help/#methods, /dev/#health) match on their path
  // portion, and highlight only when the current hash matches too.
  function isActive(href) {
    if (!href) return false;
    var hashAt = href.indexOf('#');
    var targetPath = hashAt >= 0 ? href.slice(0, hashAt) : href;
    var targetHash = hashAt >= 0 ? href.slice(hashAt) : '';
    var queryAt = targetPath.indexOf('?');
    var targetQuery = queryAt >= 0 ? targetPath.slice(queryAt) : '';
    if (queryAt >= 0) targetPath = targetPath.slice(0, queryAt);
    var path = location.pathname;
    if (targetPath === '/') return path === '/' && (!targetHash || location.hash === targetHash);
    /* Query-qualified primer tabs represent distinct modes on /primers/design. */
    if (targetQuery && location.search !== targetQuery) return false;
    if (targetPath === '/primers/' && /^\/primers\/(?:design|vhir|consensus|lamp|browse|api)(?:\/|$)/.test(path)) return false;
    var pathMatch = path === targetPath || path.indexOf(targetPath) === 0;
    if (!pathMatch) return false;
    if (!targetHash) return true;
    return location.hash === targetHash;
  }

  function linkHtml(it, activeOverride, withSub) {
    var on = it.exact ? (location.pathname === it.h || location.pathname === it.h + 'index.html') : (activeOverride ? it.h === activeOverride : isActive(it.h));
    var classes = [];
    if (on) classes.push(withSub ? 'mi-sub-link on' : 'on');
    else if (withSub) classes.push('mi-sub-link');
    if (it.admin) classes.push('admin-only');
    var cls = classes.length
      ? ' class="' + classes.join(' ') + '"' + (on ? ' aria-current="page"' : '')
      : '';
    return '<a href="' + it.h + '"' + cls +
      (it.i ? ' data-i18n="' + esc(it.i) + '"' : '') + '>' + esc(it.t) + '</a>';
  }

  function itemHtml(it, activeOverride) {
    if (it.sec) {
      return '<div class="menu-sec' + (it.admin ? ' admin-only' : '') + '"' +
        (it.i ? ' data-i18n="' + esc(it.i) + '"' : '') + '>' + esc(it.t) + '</div>';
    }
    if (it.sub && it.sub.length) {
      var subs = [];
      for (var k = 0; k < it.sub.length; k++) {
        if (!it.sub[k].paletteOnly) subs.push(linkHtml(it.sub[k], activeOverride));
      }
      return '<div class="has-sub' + (it.admin ? ' admin-only' : '') + '">' + linkHtml(it, activeOverride, true) +
        '<button type="button" class="nav-expand" aria-expanded="false" data-i18n-aria="'+esc(it.i||it.t)+'" aria-label="'+esc(it.t)+'"></button>'+
        '<div class="sub">' + subs.join('') + '</div></div>';
    }
    return linkHtml(it, activeOverride);
  }

  // Use the original section markers so the command palette keeps its flat links.
  function analysisMenu(items, active) {
    var sections = [], extras = [], current;
    items.forEach(function (item) {
      if (item.sec) {
        current = {label:item, links:[]};
        sections.push(current);
      } else if (current) {
        current.links.push(item);
      } else {
        extras.push(item);
      }
    });
    var selected = sections.findIndex(function (section) {
      return section.links.some(function (item) {
        return [item].concat(item.sub || []).some(function (x) {
          return active ? x.h === active : isActive(x.h);
        });
      });
    });
    // Keep identification tools visible when entering from outside Analysis.
    if (selected < 0) selected = sections.findIndex(function (section) { return section.label.sec; });
    if (selected < 0) selected = 0;
    function tool(item, id) {
      var link = linkHtml(item,active);
      if (!item.sub) return link;
      var name = item.i.split('|');
      var prompt = 'More: '+name[0]+'|更多：'+name[1];
      return '<div class="am-tool'+(item.admin?' admin-only':'')+'"><div class="am-row">'+link+
        '<button type="button" class="am-more" aria-expanded="false" aria-controls="'+id+'" data-i18n-aria="'+esc(prompt)+'" aria-label="'+esc(tr('More: '+name[0],'更多：'+name[1]))+'"><span aria-hidden="true">›</span></button></div>'+
        '<div class="am-children" id="'+id+'" hidden>'+item.sub.map(function (sub){return linkHtml(sub,active);}).join('')+'</div></div>';
    }
    /* Standalone links placed before the first section (e.g. Analysis Workbench)
       render as a public direct-link header row; admin items hide themselves
       via linkHtml/tool. */
    var header=extras.length ? '<div class="am-head">'+extras.map(function (x,i){return tool(x,'pv-am-extra-'+i);}).join('')+'</div>' : '';
    return header+'<div class="am-grid" style="--am-count:'+sections.length+'">'+sections.map(function (section,i) {
      var id='pv-am-'+i, label=section.label;
      var first=section.links[0], name=label.i.split('|');
      var hint='Show tools: '+name[0]+'|显示工具：'+name[1];
      return '<div class="am-choice" style="--row:'+(i+1)+'">'+
        '<a class="am-destination" href="'+esc(first.h)+'" data-i18n="'+esc(label.i)+'" data-i18n-title="'+esc(first.i)+'" title="'+esc(first.t)+'">'+esc(label.t)+'</a>'+
        '<button class="am-category" type="button" id="'+id+'-btn" aria-controls="'+id+'" aria-expanded="'+(selected===i)+'" data-i18n-aria="'+esc(hint)+'" aria-label="'+esc(tr.apply(null,hint.split('|')))+'"><span aria-hidden="true">›</span></button></div>'+
        '<div class="am-panel" role="group" aria-labelledby="'+id+'-btn" id="'+id+'"'+(selected===i?'':' hidden')+'>'+section.links.map(function (x,j){return tool(x,id+'-'+j);}).join('')+'</div>';
    }).join('')+'</div>';
  }

  function bindAnalysis(menu) {
    var cats = Array.from(menu.querySelectorAll('.am-category'));
    var hoverTimer, toolTimer, expanded, preview;
    function showTool(btn, hover) {
      clearTimeout(toolTimer);
      if (expanded && expanded !== btn) {
        expanded.setAttribute('aria-expanded','false');
        expanded.parentElement.nextElementSibling.hidden = true;
      }
      expanded = btn;
      preview = hover;
      if (btn) {
        btn.setAttribute('aria-expanded','true');
        btn.parentElement.nextElementSibling.hidden = false;
      }
    }
    function reset() {
      clearTimeout(hoverTimer);
      showTool(null);
    }
    function select(btn) {
      reset();
      cats.forEach(function (other) {
        other.setAttribute('aria-expanded', String(other===btn));
        other.parentElement.nextElementSibling.hidden = other!==btn;
      });
    }
    cats.forEach(function (btn,i) {
      btn.parentElement.addEventListener('pointerenter',function(e){
        if (e.pointerType!=='mouse' || innerWidth<1200 || menu.querySelector('.am-panel :focus-visible')) return;
        clearTimeout(hoverTimer);
        hoverTimer=setTimeout(function(){select(btn);},110);
      });
      btn.parentElement.addEventListener('pointerleave',function(){clearTimeout(hoverTimer);});
      btn.addEventListener('click',function(){select(btn);});
      btn.parentElement.addEventListener('keydown',function(e){
        if (['ArrowUp','ArrowDown','ArrowRight','Home','End'].indexOf(e.key)<0) return;
        e.preventDefault();
        if(e.key==='ArrowRight'){select(btn);btn.parentElement.nextElementSibling.querySelector('a').focus();return;}
        var next = e.key==='Home'?0:e.key==='End'?cats.length-1:(i+(e.key==='ArrowDown'?1:-1)+cats.length)%cats.length;
        select(cats[next]);cats[next].focus();
      });
    });
    // A short delay lets the pointer cross adjacent rows on its way to column 3.
    menu.querySelectorAll('.am-panel > a, .am-panel .am-row').forEach(function(row){
      var btn = row.querySelector('.am-more');
      row.addEventListener('pointerenter',function(e){
        if (e.pointerType!=='mouse' || innerWidth<1200 || menu.querySelector('.am-children :focus-visible')) return;
        clearTimeout(toolTimer);
        if (expanded !== btn) toolTimer=setTimeout(function(){showTool(btn,true);},110);
      });
      row.addEventListener('pointerleave',function(){clearTimeout(toolTimer);});
    });
    menu.querySelectorAll('.am-more').forEach(function(btn){
      btn.addEventListener('click',function(e){
        // The first pointer click confirms a hover preview instead of closing it.
        showTool(expanded===btn && !(preview && e.detail) ? null : btn);
      });
    });
    menu.addEventListener('keydown',function(e){
      var row=e.target.closest('.am-row');
      if(e.key==='ArrowRight' && row){
        e.preventDefault();showTool(row.querySelector('.am-more'));
        row.nextElementSibling.querySelector('a').focus();return;
      }
      var children=e.target.closest('.am-children');
      if(e.key==='ArrowLeft' && children){
        e.preventDefault();children.previousElementSibling.querySelector('a').focus();showTool(null);return;
      }
      if(e.key==='ArrowDown' && e.target.closest('.am-head') && !e.target.closest('.am-children')){
        e.preventDefault();menu.querySelector('.am-category[aria-expanded=true]').focus();return;
      }
      var panel=e.target.closest('.am-panel');
      if(!panel)return;
      if(e.key==='ArrowLeft'){e.preventDefault();showTool(null);panel.previousElementSibling.querySelector('.am-category').focus();return;}
      if(e.key!=='ArrowDown' && e.key!=='ArrowUp')return;
      if(!children) showTool(null);
      var links=Array.from((children || panel).querySelectorAll('a')).filter(function(a){return a.offsetWidth;});
      var index=links.indexOf(e.target);if(index<0)return;
      e.preventDefault();links[(index+(e.key==='ArrowDown'?1:-1)+links.length)%links.length].focus();
    });
    return reset;
  }

  var overviewSlugs = {
    'Sequences & Structures':'sequences', 'Viruses & Knowledge':'knowledge',
    'Diseases & Control':'diseases'
  };
  function groupHtml(grp, activeOverride) {
    var slug = overviewSlugs[grp.t];
    var href = slug ? '/overview/' + slug + '/' : '';
    var here = href && location.pathname.replace(/index[.]html$/, '') === href;
    var overview = href ? '<a class="pv-overview" href="'+href+'"'+(here?' aria-current="page"':'')+'>' +
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"/></svg>' +
      '<span data-i18n="Overview|概览">Overview</span></a>' : '';
    var analysis = grp.items.some(function(it){return it.sec;}) && grp.t === 'Identification & Analysis';
    var grpOn = !!here, links = [];
    for (var k = 0; k < grp.items.length; k++) {
      // Keep secondary destinations in the search catalogue, not the dropdown.
      var item = grp.items[k];
      if (item.paletteOnly) continue;
      var a = item.directLink ? linkHtml(item, activeOverride) : itemHtml(item, activeOverride);
      if (a.indexOf('class="on"') !== -1 || a.indexOf('mi-sub-link on') !== -1) grpOn = true;
      links.push(a);
    }
    var cls = 'grp' + (grpOn ? ' on' : '') + (grp.admin ? ' admin-grp admin-only' : '');
    var dot = grp.admin ? '<span class="admin-dot" aria-hidden="true"></span>' : '';
    // 可翻译文案放在内层 span：i18n.js 直接覆写 textContent，不能吃掉箭头
    return '<div class="' + cls + '">' +
      '<button type="button" class="grp-btn" aria-haspopup="true" aria-expanded="false">' +
      dot + '<span' + (grp.i ? ' data-i18n="' + esc(grp.i) + '"' : '') + '>' + esc(grp.t) + '</span>' +
      '<span class="car" aria-hidden="true">&#9662;</span></button>' +
      '<div class="menu' + (analysis ? ' am-menu' : '') + '">' + overview + (analysis ? analysisMenu(grp.items,activeOverride) : links.join('')) + '</div></div>';
  }

  /* 2026-12-22: README banner 同款网络插画（书 = 知识、数据库 = 核心库、柱图 = 分析），
     仅作宽屏顶栏右侧留白的装饰；隐藏于窄屏，避免挤压导航。 */
  var NAV_ART = '<svg class="pvdp-nav-art" aria-hidden="true" focusable="false" viewBox="0 0 164 64">' +
    '<g fill="none" stroke="#69b3b0" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M4 30 36 18 28 52 4 30M36 18 84 28 28 52M84 28 116 8 132 40 84 28M100 60 132 40 158 20"/>' +
    '</g>' +
    '<g fill="#fff" stroke="#4ea3a5" stroke-width="1.5">' +
      '<circle cx="4" cy="30" r="2.4"/><circle cx="28" cy="52" r="2.8"/><circle cx="116" cy="8" r="2.8"/>' +
      '<circle cx="100" cy="60" r="2.4"/><circle cx="158" cy="20" r="2"/>' +
    '</g>' +
    '<circle cx="84" cy="28" r="24" fill="#00857a" opacity=".1"/>' +
    '<circle cx="84" cy="28" r="19" fill="#007d76"/>' +
    '<circle cx="36" cy="18" r="13" fill="#fff" stroke="#d3e9e6" stroke-width="1.2"/>' +
    '<circle cx="132" cy="40" r="13" fill="#fff" stroke="#d3e9e6" stroke-width="1.2"/>' +
    '<g fill="none" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
      '<g stroke="#fff">' +
        '<ellipse cx="84" cy="23.5" rx="7.5" ry="2.6"/>' +
        '<path d="M76.5 23.5V32.5C76.5 36 91.5 36 91.5 32.5V23.5M76.5 28C76.5 31.5 91.5 31.5 91.5 28"/>' +
      '</g>' +
      '<g stroke="#16516c">' +
        '<path d="M36 13Q33 11 29.5 12.2V22.5Q33 21.3 36 23Q39 21.3 42.5 22.5V12.2Q39 11 36 13V23"/>' +
        '<path d="M125 35V45H140M129.5 45V40.5M134 45V36M138.5 45V38.5"/>' +
      '</g>' +
    '</g>' +
  '</svg>';

  function buildHtml(activeOverride) {
    var out = ['<nav id="pvdb-nav" aria-label="Primary"><a class="brand" href="/" title="Plant Virus Database Platform"><img class="pvdp-mark" width="40" height="40" src="/pvdp-08d.svg" alt=""><span class="pvdp-word" translate="no">PVDP<small>Plant Virus Database Platform</small></span></a>'];
    out.push('<a class="pv-main pv-home" href="/"'+ (['/', '/index.html'].includes(location.pathname)?' aria-current="page"':'') +'><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 11 12 3l9 8v10h-6v-7H9v7H3Z"/></svg><span data-i18n="Home|首页">Home</span></a>');
    for (var g = 0; g < GROUPS.length; g++) {
      out.push(groupHtml(GROUPS[g], activeOverride));
    }
    /* 管理员专属顶栏组：CSS 默认隐藏，mode.js 确认管理员后显示（非管理员直接移除 DOM）。 */
    out.push(groupHtml(ADMIN_GROUP, activeOverride));
    out.push('<a class="pv-main pv-agent" href="/agent/"'+ (location.pathname.startsWith('/agent/')?' aria-current="page"':'') +'><svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"><path d="M10 2Q10 12 0 12Q10 12 10 23Q10 12 21 12Q10 12 10 2M19 0Q19 5 14 5Q19 5 19 10Q19 5 24 5Q19 5 19 0"/></svg><span data-i18n="Agent|智能体">Agent</span></a>');
    for (var f = 0; f < FLAT.length; f++) {
      out.push(linkHtml(FLAT[f], activeOverride));
    }
    /* v4.22 search pill (Ctrl+K) */
    var isMac = /Mac/i.test(navigator.platform || '');
    out.push('<button type="button" id="pvdb-search-trigger" class="pvdb-search" aria-label="Search (Ctrl+K)">' +
      '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M16.5 16.5 21 21"/></svg>' +
      '<span data-i18n="Search|搜索">Search</span>' +
      '<kbd>' + (isMac ? '⌘K' : 'Ctrl+K') + '</kbd></button>');
    out.push('<span class="spacer"></span>');
    out.push('<span id="pvdb-account-slot" class="pvdb-account-slot"></span>');
    out.push('<span id="pvdb-mode-slot"></span>');
    out.push('<span id="pvdb-lang-slot"></span>');
    out.push(NAV_ART);
    out.push('<span class="badge" id="pvdb-nav-badge" style="display:none"></span>');
    out.push('</nav>');
    return out.join('');
  }

  function allItems() {
    var list = [];
    for (var g = 0; g < GROUPS.length; g++) {
      var items = GROUPS[g].items;
      for (var k = 0; k < items.length; k++) {
        if (items[k].sec) continue;
        list.push(items[k]);
        if (items[k].sub) list = list.concat(items[k].sub);
      }
    }
    return list.concat(FLAT);
  }

  function detectActive() {
    var path = location.pathname, items = allItems(), exact = null;
    for (var k = 0; k < items.length; k++) {
      if (items[k].h !== '/' && path === items[k].h) { exact = items[k].h; break; }
    }
    return exact; // null → 无精确项时按前缀在 linkHtml 里逐项判断
  }

  /* v4.2 下拉交互：hover 能力用 matchMedia('(hover: none)') 判定 ——
   * 触屏笔电（maxTouchPoints>0）仍有 hover，必须按桌面路径绑定，
   * 否则三级面板不经 placeSub 定位就会盖住二级菜单（v4.1 线上 bug）。
   * 真无 hover 设备（手机/平板）：点击开合、三级首次点展开再点进入。
   * 三级面板显隐只由 JS 的 .sub-open 控制：先定位、后显示。
   * Esc / 点击页面空白处全部收起；菜单超右缘翻右侧（.flip）。 */
  function bindMenus(nav) {
    var analysis = nav.querySelector('.am-menu');
    var resetAnalysis = analysis && bindAnalysis(analysis);
    var grps = nav.querySelectorAll('.grp');
    var noHover = !!(window.matchMedia && window.matchMedia('(hover: none)').matches);

    function closeAll(except) {
      for (var i = 0; i < grps.length; i++) {
        if (grps[i] === except) continue;
        grps[i].classList.remove('open');
        grps[i].classList.remove('flip');
        clearSubs(grps[i]);
        var b = grps[i].querySelector('.grp-btn');
        if (b) b.setAttribute('aria-expanded', 'false');
      }
    }

    function place(grp) {
      grp.classList.remove('flip');
      var m = grp.querySelector('.menu');
      if (!m) return;
      if (m === analysis && innerWidth >= 1200) {
        // Reserve room before hovering so the first two columns never move.
        var x = grp.getBoundingClientRect().left;
        m.style.setProperty('--am-left', Math.min(0, document.documentElement.clientWidth - x - 918) + 'px');
        return;
      }
      var r = m.getBoundingClientRect(); // 调用处菜单已展开，可量测
      if (r.right > window.innerWidth - 8) grp.classList.add('flip');
    }

    function openGrp(grp) {
      closeAll(grp);
      grp.classList.add('open');
      var b = grp.querySelector('.grp-btn');
      if (b) b.setAttribute('aria-expanded', 'true');
      place(grp);
    }

    /* v4.1 三级子菜单 fixed 定位：贴父项右侧，超出右缘翻左侧；
     * fixed 元素不被 .menu 的 overflow 裁剪；窄屏走手风琴不定位。 */
    function placeSub(holder) {
      if (window.innerWidth < 1200) return;
      var link = holder.querySelector('a.mi-sub-link');
      var sub = holder.querySelector('.sub');
      if (!link || !sub) return;
      var r = link.getBoundingClientRect();
      var sw = sub.offsetWidth, sh = sub.offsetHeight;
      var helpMenu = link.getAttribute('href') === '/help/';
      var anchorTop = helpMenu ? holder.parentElement.getBoundingClientRect().top : r.top - 10;
      var top = Math.min(Math.max(8, anchorTop), window.innerHeight - sh - 12);
      var left = r.right + 8;
      if (left + sw > window.innerWidth - 8) left = r.left - sw - 8;
      if (left < 8) left = 8;
      holder.classList.toggle('opens-left', left < r.left);
      sub.style.top = top + 'px';
      sub.style.left = left + 'px';
    }

    function collapseSub(holder) {
      holder.classList.remove('sub-open');
      holder.querySelector('.nav-expand').setAttribute('aria-expanded','false');
    }
    function clearSubs(grp) {
      if (analysis && grp === analysis.parentElement) resetAnalysis();
      var subs = grp.querySelectorAll('.has-sub.sub-open');
      for (var j = 0; j < subs.length; j++) collapseSub(subs[j]);
    }

    if (analysis) window.addEventListener('resize', function(){
      if (analysis.parentElement.classList.contains('open')) place(analysis.parentElement);
    });
    for (var i = 0; i < grps.length; i++) {
      (function (grp) {
        var btn = grp.querySelector('.grp-btn');
        var t = null, hoveredOnly = false;
        if (!noHover) {
          grp.addEventListener('mouseenter', function () {
            if (t) { clearTimeout(t); t = null; }
            if (!nav.classList.contains('mopen') && !grp.classList.contains('open')) { hoveredOnly = true; openGrp(grp); }
          });
          grp.addEventListener('mouseleave', function () {
            if (nav.classList.contains('mopen')) return;
            t = setTimeout(function () {
              if (grp.contains(document.activeElement)) return;
              grp.classList.remove('open');
              clearSubs(grp);
              btn.setAttribute('aria-expanded', 'false');
            }, 140);
          });
        }
        grp.addEventListener('focusout', function (e) {
          if (e.relatedTarget && !grp.contains(e.relatedTarget) && grp.classList.contains('open')) closeAll();
        });
        btn.addEventListener('keydown', function (e) {
          if (e.key !== 'ArrowDown') return;
          e.preventDefault();
          openGrp(grp);
          var first = Array.from(grp.querySelectorAll('.menu a')).find(function(a){ return a.offsetWidth; });
          if (first) first.focus();
        });
        btn.addEventListener('click', function (e) {
          var overview = grp.querySelector('.pv-overview, .am-menu .am-head > a[href="/analyze/"], .am-menu .am-choice > a[href="/analyze/"]');
          // Desktop label opens the hub; arrow, touch and keyboard toggle the menu.
          if (overview && e.detail && !noHover && innerWidth >= 1200 && !e.target.closest('.car') && e.clientX < btn.getBoundingClientRect().right - 26) {
            if (e.ctrlKey || e.metaKey) window.open(overview.href,'_blank','noopener');
            else location.assign(overview.href);
            return;
          }
          var willOpen = !grp.classList.contains('open') || (hoveredOnly && !!e.detail && !nav.classList.contains('mopen'));
          hoveredOnly = false;
          closeAll();
          grp.classList.toggle('open', willOpen);
          btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
          if (willOpen) place(grp);
        });
        // 三级子菜单：hover 设备 mouseenter 先显示再定位（160ms 延迟收，桥接空隙）；
        // 键盘 focus 同路径；无 hover 设备首次点父项展开、再点才跳转
        var holders = grp.querySelectorAll('.has-sub');
        for (var s = 0; s < holders.length; s++) {
          (function (holder) {
            var link = holder.querySelector('a.mi-sub-link');
            var toggle = holder.querySelector('.nav-expand');
            toggle.addEventListener('click', function(e) {
              e.preventDefault();
              if (holder.classList.contains('sub-open') && nav.classList.contains('mopen')) collapseSub(holder);
              else showSub();
            });
            var tt = null;
            function showSub() {
              if (tt) { clearTimeout(tt); tt = null; }
              if (!holder.classList.contains('sub-open')) clearSubs(grp);
              toggle.setAttribute('aria-expanded','true');
              holder.classList.add('sub-open'); // 先显示（可量测）
              placeSub(holder);                 // 再定位
            }
            function hideSub() {
              tt = setTimeout(function () { collapseSub(holder); }, 160);
            }
            if (!noHover) {
              holder.addEventListener('mouseenter', function(){if (!nav.classList.contains('mopen')) showSub();});
              holder.addEventListener('mouseleave', function(){if (!nav.classList.contains('mopen')) hideSub();});
              link.addEventListener('focus', function(){if (!nav.classList.contains('mopen')) showSub();});
              holder.addEventListener('focusout', function (e) {
                if (!holder.contains(e.relatedTarget)) hideSub();
              });
            }
            link.addEventListener('click', function (e) {
              if (!noHover && !nav.classList.contains('mopen')) { showSub(); return; } // 有 hover：父项点击直接进入
              if (!holder.classList.contains('sub-open')) {
                e.preventDefault();
                clearSubs(grp);
                showSub();
              }
            });
          })(holders[s]);
        }
      })(grps[i]);
    }

    document.addEventListener('click', function (e) {
      var node = e.target;
      while (node && node !== document) {
        if (node.classList && node.classList.contains('grp')) return;
        node = node.parentNode;
      }
      closeAll();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      var active = nav.querySelector('.grp.open:focus-within > .grp-btn');
      closeAll();
      if (active) active.focus();
    });
  }

  /* 2026-11-29: 移动端汉堡抽屉 —— <1200px 单行 56px 导航，点击展开全屏菜单 */
  function installMobileToggle(nav) {
    var tg = document.createElement('button');
    tg.className = 'nav-toggle';
    tg.type = 'button';
    tg.setAttribute('aria-label', tr('Open menu', '打开菜单'));
    tg.setAttribute('aria-expanded', 'false');
    tg.innerHTML = '<span aria-hidden="true">☰</span>';
    nav.appendChild(tg);
    // Small-screen shortcuts belong in the drawer, not over forms and tables.
    // Reuse the real launchers, which can load asynchronously after the nav.
    var tools = document.createElement('div');
    tools.className = 'pv-page-tools';
    tools.hidden = true;
    var shortcuts = [
      ['pv-rail-open', 'Tools sidebar', '工具侧栏'],
      ['pvai-btn', 'Ask about this page', '询问当前页面']
    ].map(function (entry) {
      var button = document.createElement('button');
      button.type = 'button';
      button.dataset.launcher = entry[0];
      button.setAttribute('data-i18n', entry[1] + '|' + entry[2]);
      button.textContent = tr(entry[1], entry[2]);
      button.addEventListener('click', function () {
        setOpen(false);
        tg.focus({preventScroll:true});
        var original = document.getElementById(entry[0]);
        if (original && original.getAttribute('aria-expanded') !== 'true') original.click();
      });
      tools.appendChild(button);
      return button;
    });
    (nav.querySelector('a.pv-agent') || tg).after(tools);
    // Mobile drawer search entry (the header .pvdb-search is hidden <=1199px).
    var mobileSearch = document.createElement('button');
    mobileSearch.type = 'button';
    mobileSearch.className = 'pv-mobile-search';
    mobileSearch.setAttribute('data-i18n', 'Search|搜索');
    mobileSearch.textContent = tr('Search', '搜索');
    mobileSearch.addEventListener('click', function () {
      setOpen(false);
      ensurePalette().then(function (p) { if (p && typeof p.open === 'function') p.open(); });
    });
    var brandEl = nav.querySelector('.brand');
    if (brandEl && brandEl.parentNode) brandEl.after(mobileSearch);
    else nav.appendChild(mobileSearch);
    var openerFocus = null;
    var inertNodes = [];
    function inertBackground(on) {
      if (on) {
        inertNodes = [];
        var parent = nav.parentNode;
        if (!parent) return;
        Array.prototype.forEach.call(parent.children, function (child) {
          if (child === nav) return;
          var tag = child.tagName;
          if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK' || tag === 'TEMPLATE') return;
          if (!child.inert) {
            try { child.inert = true; inertNodes.push(child); } catch (e) {}
          }
        });
      } else {
        inertNodes.forEach(function (node) { try { node.inert = false; } catch (e) {} });
        inertNodes = [];
      }
    }
    function setOpen(open, restoreFocus) {
      var wasOpen = nav.classList.contains('mopen');
      if (open && !wasOpen) {
        openerFocus = document.activeElement && document.activeElement !== document.body ? document.activeElement : tg;
        nav.setAttribute('role', 'dialog');
        nav.setAttribute('aria-modal', 'true');
        inertBackground(true);
      } else if (!open && wasOpen) {
        nav.removeAttribute('role');
        nav.removeAttribute('aria-modal');
        inertBackground(false);
        if (restoreFocus) {
          var target = openerFocus && document.contains(openerFocus) ? openerFocus : tg;
          try { target.focus({ preventScroll: true }); } catch (e) { try { target.focus(); } catch (_) {} }
        }
      }
      shortcuts.forEach(function (button) {
        button.hidden = !open || !document.getElementById(button.dataset.launcher);
      });
      tools.hidden = !open || shortcuts.every(function (button) { return button.hidden; });
      nav.classList.toggle('mopen', open);
      tg.setAttribute('aria-expanded', open ? 'true' : 'false');
      tg.setAttribute('aria-label', open ? tr('Close menu', '关闭菜单') : tr('Open menu', '打开菜单'));
      tg.innerHTML = '<span aria-hidden="true">' + (open ? '✕' : '☰') + '</span>';
      document.body.classList.toggle('pvdb-nav-open', open);
    }
    tg.addEventListener('click', function (e) {
      var opening = !nav.classList.contains('mopen');
      setOpen(opening);
      if (!opening) { try { tg.focus({ preventScroll: true }); } catch (_) {} }
      else if (!e.detail) nav.querySelector('.grp-btn').focus();
    });
    document.addEventListener('pvdb:langchange', function () {
      tg.setAttribute('aria-label', nav.classList.contains('mopen') ? tr('Close menu', '关闭菜单') : tr('Open menu', '打开菜单'));
      mobileSearch.textContent = tr('Search', '搜索');
    });
    window.addEventListener('resize', function () {
      if (innerWidth >= 1200 && nav.classList.contains('mopen')) setOpen(false);
    });
    nav.addEventListener('click', function (e) {
      var a = e.target.closest ? e.target.closest('a') : null;
      if (a && !e.defaultPrevented && nav.classList.contains('mopen')) setOpen(false);
    });
    document.addEventListener('keydown', function (e) {
      if (!nav.classList.contains('mopen')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false, true);
        return;
      }
      if (e.key !== 'Tab') return;
      var list = [];
      Array.prototype.forEach.call(nav.querySelectorAll(
        'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
      ), function (el) {
        if (el.hidden || el.disabled) return;
        if (!el.getClientRects || !el.getClientRects().length) return;
        list.push(el);
      });
      if (!list.length) return;
      var first = list[0], last = list[list.length - 1];
      var active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || !nav.contains(active)) { e.preventDefault(); last.focus(); }
      } else if (active === last || !nav.contains(active)) {
        e.preventDefault(); first.focus();
      }
    });
  }

  // Select the outer frame once, before styles load. Width belongs to a task,
  // not a generic .wrap (which can also be a dialog, embedded tool or table).
  function layoutFor(area, path) {
    if (/^(about|license|privacy|terms|citation|submit|i|virus|404)$/.test(area) || path === '/numbers.html') return 'reading';
    if (area === 'help') {
      if (path === '/help/resources.html') return 'overview';
      if (/\/(api|api-tools|parameter-wiki|output-formats|implementation)\.html$/.test(path)) return 'guide';
      return /^\/help\/?(index\.html)?$/.test(path) ? 'directory' : 'reading';
    }
    if (/^(methods|examples|history|country|evidence)$/.test(area) || path === '/compare/databases.html' ||
        /^\/relations\/(mode|host|vector)\//.test(path) || path === '/diseases/dossier.html') return 'guide';
    if (/^(globe|agent|tools|viewer|vgv-viewer|compare|taxa|relations|sequences|distribution|network|phylo|docking|variants|diseases|numbers|pamirdb|eve|viralzone|analyze)$/.test(area)) return 'workspace';
    if (area === 'structures3d' && !/^\/structures3d\/(atlas\/)?(index\.html)?$/.test(path)) return 'workspace';
    if (area === 'sra' && /\/(virus|host|runs|samples)\b/.test(path)) return 'workspace';
    if (/^\/(full|reference|explore)\/(?!index\.html$).+/.test(path)) return 'workspace';
    return 'overview';
  }

  // The portal and inner pages share one wordmark, navigation and breakpoints.
  // Keep the original GROUPS (full names, links and access flags) for the palette.
  function presentSite(nav) {
    var area = location.pathname.split('/')[1].replace(/\.html$/, '') || 'page';
    // The public /reference/ mount serves several distinct views whose
    // source files also work at their short paths in local previews.
    if (document.body.classList.contains('home')) area = 'home';
    if (area === 'reference') {
      var view = location.pathname.split('/')[2] || '';
      if (view === 'phylo' || view === 'globe') area = view;
      if (view === 'sequences.html') area = 'sequences';
    }
    document.documentElement.setAttribute('data-pvdp-view', area);
    document.documentElement.setAttribute('data-pvdp-layout', layoutFor(area, location.pathname));
    if (!document.getElementById('pvdp-interior')) {
      var sheet = document.createElement('link');
      sheet.id = 'pvdp-interior';
      sheet.rel = 'stylesheet';
      sheet.href = '/lib/pvdp-interior.css?v=fb6b5fed4652';
      document.head.appendChild(sheet);
    }

    var logo = nav.querySelector('a.brand');
    logo.setAttribute('aria-label', 'PVDP');
    logo.setAttribute('data-i18n-title', 'Plant Virus Database Platform|植物病毒数据库平台');
    var labels = {
      'Sequences & Structures': ['Sequences', 'M3 6a9 3 0 1 0 18 0a9 3 0 1 0-18 0M3 6v12a9 3 0 0 0 18 0V6M3 12a9 3 0 0 0 18 0'],
      'Viruses & Knowledge': ['Knowledge', 'M12 6Q7 3 2 5v14q5-2 10 1q5-3 10-1V5q-5-2-10 1V20'],
      'Diseases & Control': ['Diseases', 'M12 22Q3 18 3 10V5l9-3 9 3v5q0 8-9 12M8 12l3 3 5-6'],
      'Identification & Analysis': ['Analysis', 'M3 3v18h18M8 16v-5m5 5V5m5 11V8'],
      'Data & Support': ['Resources', 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M9 9a3 3 0 1 1 4 3l-1 1v1m0 3v.2']
    };
    nav.querySelectorAll('.grp:not(.admin-grp) > .grp-btn').forEach(function (btn) {
      var text = btn.querySelector('[data-i18n]');
      if (!text) return;
      var pair = text.getAttribute('data-i18n').split('|');
      var label = labels[pair[0]];
      if (!label) return;
      btn.setAttribute('data-i18n-title', pair.join('|'));
      btn.title = tr(pair[0], pair[1]);
      text.setAttribute('data-i18n', label[0] + '|' + pair[1]);
      text.textContent = tr(label[0], pair[1]);
      btn.insertAdjacentHTML('afterbegin', '<svg aria-hidden="true" class="pvdp-symbol" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' + label[1] + '"/></svg>');
    });
    // With both scripts in the head, a deferred i18n script can run before
    // DOMContentLoaded. Move its real button rather than creating a second one.
    var language = document.getElementById('pvdb-lang-btn');
    var slot = nav.querySelector('#pvdb-lang-slot');
    if (language && slot && !nav.contains(language)) {
      language.removeAttribute('style');
      language.classList.add('pvdb-lang-inline');
      slot.appendChild(language);
    }
    nav.setAttribute('data-i18n-aria', 'Primary navigation|主导航');
    nav.setAttribute('aria-label', tr('Primary navigation', '主导航'));

    // Cross-listed guides and route aliases need one active group. No menu
    // links, permission classes or account actions are added or removed here.
    var groups = nav.querySelectorAll('.grp:not(.admin-grp)');
    var sectionMap = {
      'reference_index': 'Sequences', 'sequences': 'Sequences',
      'virus': 'Knowledge', 'virus360': 'Knowledge', 'phylo': 'Knowledge', 'globe': 'Knowledge',
      'network': 'Diseases',
      'photos': 'Diseases', 'vector': 'Diseases', 'country': 'Diseases',
      'tools': 'Analysis', 'local-workbench': 'Analysis',
      'help': 'Resources', 'about': 'Resources', 'license': 'Resources',
      'compare': 'Resources', 'methods': 'Resources', 'history': 'Resources',
      'api-demo': 'Resources', 'examples': 'Resources'
    };
    var preferred = sectionMap[area];
    var selected = preferred && Array.prototype.find.call(groups, function (group) {
      var label = group.querySelector('.grp-btn [data-i18n]');
      return label && label.getAttribute('data-i18n').split('|')[0] === preferred;
    });
    if (!selected) selected = nav.querySelector('.grp.on:not(.admin-grp)');
    if (selected) groups.forEach(function (group) {
      group.classList.toggle('on', group === selected);
    });
    if(area==='agent') groups.forEach(function(g){g.classList.remove('on');});
    var search = nav.querySelector('#pvdb-search-trigger');
    if (!search) return;
    search.setAttribute('data-i18n-aria', 'Search (Ctrl+K)|搜索 (Ctrl+K)');
    search.setAttribute('data-i18n-title', 'Search (Ctrl+K)|搜索 (Ctrl+K)');
    search.title = tr('Search (Ctrl+K)', '搜索 (Ctrl+K)');
  }

  // Consolidate old PNG, inline and app-specific icons on shared-nav pages.
  function installBrandIcons() {
    function setIcon(rel, href, type, sizes) {
      var links = document.head.querySelectorAll('link[rel~="' + rel + '"]');
      var link = links[0] || document.createElement('link');
      for (var i = 1; i < links.length; i++) links[i].remove();
      link.rel = rel;
      link.type = type;
      link.setAttribute('sizes', sizes);
      link.removeAttribute('media');
      if (link.getAttribute('href') !== href) link.href = href;
      if (!link.parentNode) document.head.appendChild(link);
    }
    setIcon('icon', '/favicon.svg?v=08d1', 'image/svg+xml', 'any');
    setIcon('apple-touch-icon', '/apple-touch-icon.png?v=08d1', 'image/png', '180x180');
  }
  installBrandIcons();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installBrandIcons, { once: true });

  /* Browser-local tool registry: /data/browser_tools.json is the single source
     of truth (generated from data/site/tool_registry.json). Existing nav entries
     stay intact; any new manifest tool not yet in GROUPS is added at runtime. */
  function syncManifestTools(nav) {
    if (!nav || typeof window.fetch !== 'function') return;
    if (nav.getAttribute('data-tool-manifest') === 'pending' || nav.getAttribute('data-tool-manifest') === 'done') return;
    nav.setAttribute('data-tool-manifest', 'pending');
    window.fetch('/data/browser_tools.json', { headers: { 'Accept': 'application/json' } })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (doc) {
        nav.setAttribute('data-tool-manifest', 'done');
        if (!doc || !Array.isArray(doc.tools)) return;
        var links = nav.querySelectorAll('a[href]');
        var present = Object.create(null);
        for (var i = 0; i < links.length; i++) {
          var href = String(links[i].getAttribute('href') || '').split('#')[0].split('?')[0];
          if (href) present[href] = true;
        }
        var lang = 'en';
        try { lang = localStorage.getItem('pvdb_lang') || (document.documentElement.lang || 'en'); } catch (e) {}
        function alreadyPresent(tool, cfg) {
          var candidates = [tool.launch_url, tool.tool_path, cfg && cfg.href];
          for (var j = 0; j < candidates.length; j++) {
            if (candidates[j] && present[String(candidates[j])]) return true;
          }
          return false;
        }
        doc.tools.forEach(function (tool) {
          if (!tool || !tool.launch_url) return;
          var cfg = tool.nav || {};
          if (alreadyPresent(tool, cfg)) return;
          var href = cfg.href || tool.tool_path || tool.launch_url;
          var a = document.createElement('a');
          a.className = 'pv-main';
          a.href = href;
          a.setAttribute('data-tool-id', tool.id || '');
          if (cfg.label && cfg.label_zh) a.setAttribute('data-i18n', cfg.label + '|' + cfg.label_zh);
          a.textContent = (String(lang).toLowerCase().indexOf('zh') === 0 && cfg.label_zh) ? cfg.label_zh : (cfg.label || tool.name || tool.id);
          nav.appendChild(a);
        });
      })
      .catch(function () { nav.setAttribute('data-tool-manifest', 'failed'); });
  }

  function inject() {
    if (document.getElementById('pvdb-nav')) return;
    var override = ME && ME.getAttribute('data-active');
    var badgeTxt = ME && ME.getAttribute('data-badge');

    if (!document.getElementById('pvdb-tokens')) {
      var lk = document.createElement('link');
      lk.id = 'pvdb-tokens'; lk.rel = 'stylesheet';
      lk.href = '/lib/design-tokens.css?v=20261130';
      document.head.appendChild(lk);
    }
    ensureNavCss();
    if (!document.getElementById('pvdb-nav-style')) {
      var style = document.createElement('style');
      style.id = 'pvdb-nav-style';
      style.textContent = CSS_CRITICAL;
      document.head.appendChild(style);
    }

    var holder = document.createElement('div');
    holder.innerHTML = buildHtml(override || detectActive());
    var nav = holder.firstChild;
    presentSite(nav);
    document.body.insertBefore(nav, document.body.firstChild);
    syncManifestTools(nav);
    bindMenus(nav);
    installMobileToggle(nav);
    bindPalette();
    ensureMode();
    if (badgeTxt) setBadge(badgeTxt);
    initNavigationModules();
  }

  function onAnalysisPage() {
    var group = null;
    for (var i = 0; i < GROUPS.length; i++) {
      if (GROUPS[i].t === 'Identification & Analysis') { group = GROUPS[i]; break; }
    }
    if (!group) return false;
    var path = location.pathname;
    function hit(href) {
      if (!href) return false;
      var h = href.split('#')[0].split('?')[0].replace(/\/index\.html$/, '');
      if (!h || h === '/') return false;
      return path === h || path.indexOf(h.replace(/\/$/, '/')) === 0 || path.indexOf(h) === 0;
    }
    return group.items.some(function (it) {
      if (it.sec) return false;
      if (it.h && hit(it.h)) return true;
      return !!(it.sub && it.sub.some(function (s) { return hit(s.h); }));
    });
  }

  /* Functional modules are split out of the core payload. Autofill guard,
     account menu, accessibility enhancements and the public-page Agent SDK
     bridge start right after navigation (so iframe linkage messages are never
     missed); footer and toast companions wait for idle. */
  function initNavigationModules() {
    ensureModule('guard', '/lib/autofill-guard.js');
    ensureModule('account', '/lib/site-nav-account.js');
    ensureModule('enhancements', '/lib/site-nav-enhancements.js');
    ensureModule('integrations', '/lib/site-nav-integrations.js');
    ensureModule('presence', '/lib/online-presence.js');
    if (onAnalysisPage()) ensureModule('rail', '/lib/site-nav-rail.js');
    onIdle(function () {
      ensureModule('footer', '/lib/site-nav-footer.js');
      ensureToast();
    }, 1600);
    scheduleRuntime();
  }

  function scheduleRuntime() {
    var started = false;
    function start() {
      if (started) return;
      started = true;
      ensureAssistant();
      ensureTasks();
    }
    var mobile = false;
    try {
      var c = navigator.connection || {};
      mobile = !!(c.saveData || window.matchMedia('(max-width: 768px)').matches);
    } catch (e) {}
    if (mobile) {
      // Phones / data-saver: wait for an interaction or a longer grace period
      // so the 140 KB AI client and task polling stay off the critical path.
      setTimeout(start, 6000);
    } else if (document.readyState === 'complete') {
      onIdle(start, 300);
    } else {
      window.addEventListener('load', function () { onIdle(start, 300); }, { once: true });
    }
    ['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) {
      window.addEventListener(ev, function () {
        ensureAssistant();
        ensureTasks();
      }, { once: true, passive: true });
    });
  }

  function installAutofillGuard() { ensureModule('guard', '/lib/autofill-guard.js'); }

  /* v4.22: stacked toasts site-wide (lazy script tag, non-blocking) */
  function ensureToast() {
    if (window.PVDB && window.PVDB.toast) return;
    var s = document.createElement('script');
    s.src = '/lib/toast.js';
    document.head.appendChild(s);
  }

  function setBadge(txt) {
    var b = document.getElementById('pvdb-nav-badge');
    if (!b) return;
    if (!txt) { b.style.display = 'none'; return; }
    b.textContent = txt;
    b.title = txt;
    b.style.display = '';
  }

  /* ---- Shared tool handoff + Analysis Workbench context bar ----------------
     Tool -> Analysis uses pvdb_analyze_handoff_v1 (consumed by /analyze/).
     Analysis -> Tool uses pvdb_tool_handoff_v1 (consumed by a matching tool
     page). Keeping the keys separate prevents an older handoff from being
     mistaken for a request aimed at the wrong direction. */
  var HANDOFF_TOOL_KEY = 'pvdb_tool_handoff_v1';
  var HANDOFF_ANALYZE_KEY = 'pvdb_analyze_handoff_v1';
  var HANDOFF_MAX_AGE = 15 * 60 * 1000;
  var HANDOFF_TOOL_PAGES = {
    sdt: { targets: ['/tools/sdt'] },
    phylo: { targets: ['/tools/phylo'] },
    phylo_marker: { targets: ['/tools/phylo-marker'] },
    consensus: { targets: ['/tools/wasm-consensus'] },
    walrus: { targets: ['/tools/walrus', '/tools/walrus/app'] },
    evolution: { targets: ['/tools/evolution/app'] }
  };

  function handoffPath(value) {
    var s = String(value || '');
    if (!s) return '';
    try { s = new URL(s, window.location.href).pathname; } catch (e) {}
    s = s.replace(/\/index\.html$/i, '');
    if (s.length > 1) s = s.replace(/\/+$/, '');
    return s || '/';
  }

  function handoffRead(key) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return null;
      var rec = JSON.parse(raw);
      if (!rec || rec.v !== 1 || !rec.fasta || !String(rec.fasta).trim()) return null;
      var age = Date.now() - Number(rec.ts || 0);
      if (!isFinite(age) || age < -60000 || age > HANDOFF_MAX_AGE) return null;
      return rec;
    } catch (e) { return null; }
  }

  function handoffTargetAllowed(rec, targets) {
    if (!targets || !targets.length) return true;
    var target = handoffPath(rec && rec.target);
    for (var i = 0; i < targets.length; i++) {
      if (target === handoffPath(targets[i])) return true;
    }
    return false;
  }

  function stageToolHandoff(opts) {
    opts = opts || {};
    var toolId = String(opts.tool || '').toLowerCase();
    var page = HANDOFF_TOOL_PAGES[toolId];
    if (!page || !opts.fasta || !String(opts.fasta).trim()) return false;
    var target = handoffPath(opts.target || page.targets[0]);
    if (!handoffTargetAllowed({ target: target }, page.targets)) return false;
    try {
      localStorage.setItem(HANDOFF_TOOL_KEY, JSON.stringify({
        v: 1,
        source: opts.source || 'analysis_workbench',
        tool: toolId,
        target: target,
        fasta: String(opts.fasta),
        ts: Date.now()
      }));
      return true;
    } catch (e) { return false; }
  }

  function consumeToolHandoff(toolId, targets) {
    var keyId = String(toolId || '').toLowerCase();
    var rec = handoffRead(HANDOFF_TOOL_KEY);
    if (!rec || String(rec.tool || '').toLowerCase() !== keyId) return null;
    var allowed = targets || (HANDOFF_TOOL_PAGES[keyId] && HANDOFF_TOOL_PAGES[keyId].targets);
    if (!handoffTargetAllowed(rec, allowed)) return null;
    try { localStorage.removeItem(HANDOFF_TOOL_KEY); } catch (e) {}
    return rec;
  }

  function stageAnalyzeHandoff(opts) {
    opts = opts || {};
    if (!opts.fasta || !String(opts.fasta).trim()) return false;
    try {
      localStorage.setItem(HANDOFF_ANALYZE_KEY, JSON.stringify({
        v: 1,
        source: opts.source || 'tool_page',
        tool: opts.tool || '',
        target: '/analyze/',
        fasta: String(opts.fasta),
        ts: Date.now()
      }));
      return true;
    } catch (e) { return false; }
  }

  function analysisWorkbenchUrl(toolId) {
    var id = String(toolId || '').trim();
    return '/analyze/' + (id ? ('?tool=' + encodeURIComponent(id)) : '') + '#step-1';
  }

  function sendToAnalysisWorkbench(opts) {
    opts = opts || {};
    var saved = stageAnalyzeHandoff(opts);
    window.location.href = analysisWorkbenchUrl(opts.tool);
    return saved;
  }

  window.PVDB_handoff = {
    toolKey: HANDOFF_TOOL_KEY,
    analyzeKey: HANDOFF_ANALYZE_KEY,
    path: handoffPath,
    read: handoffRead,
    stageTool: stageToolHandoff,
    consumeTool: consumeToolHandoff,
    stageAnalyze: stageAnalyzeHandoff,
    analysisUrl: analysisWorkbenchUrl,
    sendToAnalysis: sendToAnalysisWorkbench
  };

  function ensureToolFlowStyle() {
    if (document.getElementById('pvdb-tool-flow-style')) return;
    var st = document.createElement('style');
    st.id = 'pvdb-tool-flow-style';
    st.textContent = ''
      + '#pvdb-tool-flow{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:9px clamp(14px,2.2vw,28px);background:#f4f8fb;border-bottom:1px solid #d6e3ed;color:#173a56;font:13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;position:relative;z-index:45}'
      + '#pvdb-tool-flow .pv-tf-home{font-weight:700;color:#0f5e91;text-decoration:none;white-space:nowrap}'
      + '#pvdb-tool-flow .pv-tf-home:hover{text-decoration:underline}'
      + '#pvdb-tool-flow .pv-tf-name{font-weight:700;color:#183b58;white-space:nowrap}'
      + '#pvdb-tool-flow .pv-tf-spacer{flex:1 1 18px;min-width:4px}'
      + '#pvdb-tool-flow label{display:inline-flex;align-items:center;gap:6px;color:#405d76;white-space:nowrap}'
      + '#pvdb-tool-flow select{max-width:230px;padding:5px 8px;border:1px solid #bfd2e2;border-radius:7px;background:#fff;color:#173a56;font:inherit}'
      + '#pvdb-tool-flow button{padding:6px 11px;border:1px solid #1b6b9e;border-radius:7px;background:#1b6b9e;color:#fff;font:600 12.5px/1.2 inherit;cursor:pointer;white-space:nowrap}'
      + '#pvdb-tool-flow button:hover{background:#145781}'
      + '#pvdb-tool-flow button:disabled{opacity:.55;cursor:wait}'
      + '#pvdb-tool-flow .pv-tf-msg{flex:1 1 220px;color:#526d82;font-size:12px;min-width:120px}'
      + '#pvdb-tool-flow .pv-tf-msg.is-error{color:#a23b2a}'
      + '@media(max-width:720px){#pvdb-tool-flow{gap:7px;padding:8px 12px}#pvdb-tool-flow .pv-tf-spacer{display:none}#pvdb-tool-flow label{width:100%}#pvdb-tool-flow select{flex:1;max-width:none}}';
    document.head.appendChild(st);
  }

  function toolFlowMessage(text, isError) {
    var el = document.getElementById('pvdb-tool-flow-msg');
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('is-error', !!isError);
  }

  function fieldFasta(selector) {
    var el = document.querySelector(selector);
    return el && typeof el.value === 'string' ? el.value : '';
  }

  function applyFieldHandoff(selector, fasta, statusSelector) {
    var el = document.querySelector(selector);
    if (!el) return false;
    el.value = String(fasta || '');
    try { el.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {}
    try { el.dispatchEvent(new Event('change', { bubbles: true })); } catch (e) {}
    var st = statusSelector && document.querySelector(statusSelector);
    if (st) st.textContent = 'FASTA loaded from Analysis Workbench.';
    try { el.focus(); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
    return true;
  }

  function waitForElement(selector, timeoutMs) {
    return new Promise(function (resolve) {
      var found = document.querySelector(selector);
      if (found) return resolve(found);
      var done = false;
      var obs = window.MutationObserver ? new MutationObserver(function () {
        var el = document.querySelector(selector);
        if (el && !done) { done = true; if (obs) obs.disconnect(); resolve(el); }
      }) : null;
      if (obs) obs.observe(document.documentElement, { childList: true, subtree: true });
      setTimeout(function () {
        if (done) return;
        done = true;
        if (obs) obs.disconnect();
        resolve(document.querySelector(selector));
      }, timeoutMs || 30000);
    });
  }

  function waitMs(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  async function applyConsensusHandoff(fasta) {
    var mode = await waitForElement('#mode-contigs', 30000);
    var input = await waitForElement('#input-files', 30000);
    if (!mode || !input) return false;
    if (!mode.checked) mode.click();
    await waitMs(350);
    input = document.querySelector('#input-files');
    if (!input) return false;
    try {
      var dt = new DataTransfer();
      dt.items.add(new File([String(fasta)], 'analysis_handoff.fasta', { type: 'text/plain' }));
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await waitMs(150);
      return true;
    } catch (e) { return false; }
  }

  async function captureConsensusFasta() {
    var buttons = Array.prototype.slice.call(document.querySelectorAll('button'));
    var btn = buttons.filter(function (b) {
      return !b.disabled && /Combined Consensus FASTA/i.test(b.textContent || '');
    })[0];
    if (!btn) return '';
    var origCreate = URL.createObjectURL;
    var origClick = HTMLAnchorElement.prototype.click;
    var captured = null;
    URL.createObjectURL = function (obj) {
      if (obj && typeof Blob !== 'undefined' && obj instanceof Blob) captured = obj;
      return origCreate.call(URL, obj);
    };
    HTMLAnchorElement.prototype.click = function () {
      if (captured) return;
      return origClick.apply(this, arguments);
    };
    try {
      btn.click();
      for (var i = 0; i < 60 && !captured; i++) await waitMs(100);
      if (!captured) return '';
      var text = await captured.text();
      return /^>/.test(String(text || '').trim()) ? text : '';
    } catch (e) {
      return '';
    } finally {
      URL.createObjectURL = origCreate;
      HTMLAnchorElement.prototype.click = origClick;
    }
  }

  function currentWalrusFasta() {
    try {
      if (typeof currentRawSeq !== 'undefined' && currentRawSeq) return currentRawSeq;
    } catch (e) {}
    return fieldFasta('#pasteSeqTextarea');
  }

  var TOOL_FLOW_OPTIONS = [
    ['identify', 'Virus-Identify'],
    ['consensus', 'Consensus Genome'],
    ['orfann', 'ORF & Protein Annotation'],
    ['taxablast', 'Virus Classified (TaxaBLAST)'],
    ['primers', 'Detection Primers'],
    ['sdt', 'Virus SDT'],
    ['phylo', 'Virus Tree'],
    ['evolution', 'Virus-Evolution'],
    ['walrus', 'Virus-Genetics']
  ];

  var TOOL_FLOW_CONFIGS = {
    sdt: {
      match: '/tools/sdt/', source: 'sdt', name: 'Virus SDT',
      defaultTarget: 'phylo', getFasta: function () { return fieldFasta('#input'); },
      apply: function (fasta) { return applyFieldHandoff('#input', fasta, '#status'); }
    },
    phylo: {
      match: '/tools/phylo/', source: 'phylo', name: 'Virus Tree',
      defaultTarget: 'identify', getFasta: function () { return fieldFasta('#seqInput'); },
      apply: function (fasta) { return applyFieldHandoff('#seqInput', fasta, '#buildStatus'); }
    },
    phylo_marker: {
      match: '/tools/phylo-marker/', source: 'phylo_marker', name: 'Marker-Gene Phylogeny',
      defaultTarget: 'identify', getFasta: function () { return fieldFasta('#seqInput'); },
      apply: function (fasta) { return applyFieldHandoff('#seqInput', fasta, ''); }
    },
    consensus: {
      match: '/tools/wasm-consensus/', source: 'consensus', name: 'Consensus Genome',
      defaultTarget: 'orfann', getFasta: captureConsensusFasta,
      apply: applyConsensusHandoff
    },
    walrus: {
      match: '/tools/walrus/app/', source: 'walrus', name: 'Virus-Genetics',
      defaultTarget: 'phylo', getFasta: currentWalrusFasta,
      apply: null
    },
    evolution: {
      match: '/tools/evolution/app/', source: 'evolution', name: 'Virus-Evolution',
      defaultTarget: 'walrus', getFasta: function () { return fieldFasta('#upFasta'); },
      apply: function (fasta) { return applyFieldHandoff('#upFasta', fasta, ''); }
    }
  };

  var TOOL_FLOW_INFO_ONLY = {
    '/tools/walrus/extract/': 'Genome → CDS (cawlign Extract)',
    '/tools/walrus/genes/': 'Cross-Species Gene Catalog',
    '/tools/walrus/species/': 'Intraspecific Species Cohorts',
    '/tools/walrus/catalog/': 'Virus-Genetics Data Catalog',
    '/tools/evolution/': 'Virus-Evolution',
    '/tools/evolution/database.html': 'Virus-Evolution · Database'
  };

  function toolFlowConfigForPath(path) {
    var p = String(path || '').replace(/\/index\.html$/i, '/');
    if (p === '/tools/walrus/app' || p === '/tools/walrus/app/') return TOOL_FLOW_CONFIGS.walrus;
    if (p === '/tools/evolution/app' || p === '/tools/evolution/app/') return TOOL_FLOW_CONFIGS.evolution;
    if (p === '/tools/sdt/' || p === '/tools/sdt') return TOOL_FLOW_CONFIGS.sdt;
    if (p === '/tools/phylo/' || p === '/tools/phylo') return TOOL_FLOW_CONFIGS.phylo;
    if (p === '/tools/phylo-marker/' || p === '/tools/phylo-marker') return TOOL_FLOW_CONFIGS.phylo_marker;
    if (p === '/tools/wasm-consensus/' || p === '/tools/wasm-consensus') return TOOL_FLOW_CONFIGS.consensus;
    if (Object.prototype.hasOwnProperty.call(TOOL_FLOW_INFO_ONLY, p)) {
      return { source: '', name: TOOL_FLOW_INFO_ONLY[p], getFasta: null, apply: null };
    }
    return null;
  }

  function installToolFlowBar() {
    if (document.getElementById('pvdb-tool-flow')) return;
    var cfg = toolFlowConfigForPath(window.location.pathname);
    if (!cfg) return;
    var nav = document.getElementById('pvdb-nav');
    if (!nav || !nav.parentNode) return;
    ensureToolFlowStyle();

    var bar = document.createElement('div');
    bar.id = 'pvdb-tool-flow';
    bar.setAttribute('role', 'navigation');
    bar.setAttribute('aria-label', 'Analysis Workbench tool navigation');

    var home = document.createElement('a');
    home.className = 'pv-tf-home';
    home.href = '/analyze/';
    home.setAttribute('data-i18n', '← Analysis Workbench|← 分析工作台');
    home.textContent = '← Analysis Workbench';
    bar.appendChild(home);

    var name = document.createElement('span');
    name.className = 'pv-tf-name';
    name.textContent = cfg.name;
    bar.appendChild(name);

    var spacer = document.createElement('span');
    spacer.className = 'pv-tf-spacer';
    bar.appendChild(spacer);

    var select = null;
    if (cfg.getFasta && cfg.apply !== null) {
      var label = document.createElement('label');
      var labelTxt = document.createElement('span');
      labelTxt.setAttribute('data-i18n', 'Continue in Analysis Workbench|继续到分析工作台');
      labelTxt.textContent = 'Continue in Analysis Workbench';
      label.appendChild(labelTxt);
      select = document.createElement('select');
      select.id = 'pvdb-tool-flow-target';
      select.setAttribute('aria-label', 'Analysis Workbench destination tool');
      var first = null;
      TOOL_FLOW_OPTIONS.forEach(function (entry) {
        if (entry[0] === cfg.source) return;
        var opt = document.createElement('option');
        opt.value = entry[0];
        opt.textContent = entry[1];
        if (!first) first = opt.value;
        select.appendChild(opt);
      });
      if (cfg.defaultTarget && cfg.defaultTarget !== cfg.source) select.value = cfg.defaultTarget;
      if (!select.value && first) select.value = first;
      label.appendChild(select);
      bar.appendChild(label);

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'pvdb-tool-flow-send';
      btn.setAttribute('data-i18n', 'Send FASTA →|发送 FASTA →');
      btn.textContent = 'Send FASTA →';
      bar.appendChild(btn);
    }

    var msg = document.createElement('span');
    msg.id = 'pvdb-tool-flow-msg';
    msg.className = 'pv-tf-msg';
    msg.setAttribute('aria-live', 'polite');
    bar.appendChild(msg);
    nav.parentNode.insertBefore(bar, nav.nextSibling);

    if (select) {
      document.getElementById('pvdb-tool-flow-send').addEventListener('click', async function () {
        var sendBtn = this;
        sendBtn.disabled = true;
        toolFlowMessage('Collecting FASTA…', false);
        var text = '';
        try { text = await cfg.getFasta(); } catch (e) { text = ''; }
        text = String(text || '');
        if (!text.trim()) {
          toolFlowMessage(cfg.source === 'consensus'
            ? 'Run Consensus Genome first, keep combined consensus FASTA uncompressed, then send it.'
            : 'No FASTA is available on this page yet.', true);
          sendBtn.disabled = false;
          return;
        }
        var saved = stageAnalyzeHandoff({
          source: cfg.source,
          tool: select.value,
          fasta: text
        });
        if (!saved && navigator.clipboard && navigator.clipboard.writeText) {
          try { await navigator.clipboard.writeText(text); } catch (e) {}
        }
        window.location.href = analysisWorkbenchUrl(select.value);
      });
    }

    if (cfg.apply) {
      var rec = consumeToolHandoff(cfg.source, HANDOFF_TOOL_PAGES[cfg.source].targets);
      if (rec) {
        Promise.resolve(cfg.apply(rec.fasta)).then(function (ok) {
          toolFlowMessage(ok
            ? 'FASTA received from Analysis Workbench.'
            : 'Could not prefill this tool automatically; use the copied FASTA.', !ok);
        });
      }
    }
  }

  window.PVDB_nav = {
    setBadge: setBadge, GROUPS: GROUPS, FLAT: FLAT, ADMIN_GROUP: ADMIN_GROUP,
    esc: esc, tr: tr, footerOff: !!(ME && ME.getAttribute('data-footer') === 'off'),
    version: VER, loadModule: ensureModule, syncManifestTools: syncManifestTools
  };

  /* v4.32: 加载管理员角色控制器（页面已自带则直接复用） */
  function ensureMode() {
    if (window.PVDB_mode) return;
    var s = document.createElement('script');
    s.src = '/lib/mode.js?v=6';
    s.async = true;
    document.head.appendChild(s);
  }

  /* ---- v4.22: command palette loader (lazy, one script tag) ---- */
  function ensurePalette() {
    if (window.PVDB_palette) return Promise.resolve(window.PVDB_palette);
    return new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = '/lib/command-palette.js?v=20261218pc';
      s.onload = function () { resolve(window.PVDB_palette); };
      s.onerror = function () { resolve(null); };
      document.head.appendChild(s);
    });
  }

  function bindPalette() {
    var btn = document.getElementById('pvdb-search-trigger');
    if (btn) btn.addEventListener('click', function () {
      ensurePalette().then(function (p) { if (p) p.open(); });
    });
    document.addEventListener('keydown', function (e) {
      if (!e.defaultPrevented && !e.repeat && !e.isComposing && (e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        /* palette.js has its own listener once loaded; avoid double-toggle */
        if (!window.PVDB_palette) {
          e.preventDefault();
          ensurePalette().then(function (p) { if (p) p.open(); });
        }
      }
    });
  }

  // i18n 缺位时自动补载：导航双语 + 全站中英浮钮
  function ensureI18n() {
    if (window.PVDB_i18n) return;
    var s = document.createElement('script');
    s.src = '/i18n.js?v=11';
    s.onload = function () { if (window.PVDB_i18n && PVDB_i18n.init) PVDB_i18n.init(); };
    document.head.appendChild(s);
  }

  /* ---- 2026-12-06: 全站 AI 助手自动挂载 ----
     只要页面用了统一导航，就自动补全站悬浮助手（与页脚/i18n 同策略）。
     页面已显式引入 /lib/ai-assistant.js 时不重复；助手自身也有幂等守卫。
     iframe 内不挂，避免 /structures3d/ 一类内嵌页出现双层浮钮。 */
  function assistantContext() {
    var p = location.pathname;
    if (p.indexOf('/reference') === 0) return 'reference_db';
    if (p.indexOf('/explorer') === 0) return 'explorer';
    if (p.indexOf('/primers') === 0) return 'primers';
    if (p.indexOf('/knowledge') === 0) return 'knowledge';
    if (p.indexOf('/literature') === 0 || p.indexOf('/litmin') === 0) return 'literature';
    if (p.indexOf('/identify') === 0 || p.indexOf('/metabuli') === 0) return 'identify';
    if (p.indexOf('/relations') === 0 || p.indexOf('/network') === 0 || p.indexOf('/vector') === 0) return 'vector';
    if (p.indexOf('/onekp') === 0) return 'onekp';
    if (p.indexOf('/pamirdb') === 0 || p.indexOf('/mirna') === 0) return 'pamirdb';
    if (p.indexOf('/structures3d') === 0 || p.indexOf('/uniprot3d') === 0) return 'structures';
    if (p.indexOf('/fold') === 0) return 'fold';
    return 'hub';
  }

  function ensureAssistant() {
    if (window.__pvAssistantLoaded) return;
    try { if (window.self !== window.top) return; } catch (e) { return; }
    if (location.pathname.startsWith('/agent/')) return;
    if (document.querySelector('script[src*="/lib/ai-assistant"]')) return;
    var s = document.createElement('script');
    s.src = '/lib/ai-assistant.js?v=71d487672b79';
    s.defer = true;
    s.setAttribute('data-context', assistantContext());
    document.head.appendChild(s);
  }

  /* ---- 2026-12-18: site-wide task companion (resident tasks + toasts) ----
     Loaded on every non-iframe page; localStorage-backed, polls
     /task-center/api/jobs. Pages that already include /lib/tasks.js are
     detected so the script is never loaded twice. */
  function ensureTasks() {
    if (window.PVDB_tasks) return;
    try { if (window.self !== window.top) return; } catch (e) { return; }
    if (document.querySelector('script[src*="/lib/tasks.js"]')) return;
    var s = document.createElement('script');
    s.src = '/lib/tasks.js?v=562d02a46486';
    s.defer = true;
    document.head.appendChild(s);
  }

  function earlyInject() {
    if (!document.body || document.getElementById('pvdb-nav')) return;
    inject();
  }

  function boot() {
    inject();
    installToolFlowBar();
    ensureI18n();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
    if (document.body) {
      earlyInject();
    } else if (window.MutationObserver) {
      var bodyObs = new MutationObserver(function () {
        if (document.body) { bodyObs.disconnect(); earlyInject(); }
      });
      bodyObs.observe(document.documentElement, { childList: true });
      document.addEventListener('DOMContentLoaded', function () { bodyObs.disconnect(); }, { once: true });
    }
  } else {
    boot();
  }
})();
