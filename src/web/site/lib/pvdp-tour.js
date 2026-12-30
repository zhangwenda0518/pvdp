/*!
 * pvdp-tour.js — PVDP page-guide layer (driver.js 1.x, MIT).
 *
 * One shared engine + a registry of per-tool tours for the analysis tools.
 * Pages only need:
 *   <link rel="stylesheet" href="/lib/vendor/driver/driver.css?v=...">
 *   <link rel="stylesheet" href="/lib/pvdp-tour.css?v=...">
 *   <script src="/lib/vendor/driver/driver.js.iife.js?v=..." defer></script>
 *   <script src="/lib/pvdp-tour.js?v=..." defer></script>
 *
 * Behaviour
 *   - Picks the tour whose `route` matches location.pathname.
 *   - First visit (no localStorage `pvdb_tour_v1:<id>`): auto-starts once the
 *     page anchors exist (polls up to READY_TIMEOUT_MS for SPA pages).
 *   - Completing a tour remembers that tool only. Skipping/closing a tour
 *     remembers a browser-wide opt-out, so the same user is not guided again
 *     on every other tool.
 *   - The always-on replay pill is intentionally gone; "Page guide settings"
 *     in the site footer can reset/re-enable guides and replay the current page.
 *   - Steps whose anchor is absent / hidden in the current page state are
 *     skipped, so a tour never points at an empty box.
 *   - Text is bilingual: English default, Chinese when the site language is zh
 *     (PVDB_i18n.lang() or localStorage pvdb_lang).
 *   - Never auto-starts inside iframes (embedded tabs).
 *
 * Public API: window.PVDPTour.{start, stop, reset, isDone, isActive, isOptedOut,
 *             openSettings, tours, lang}
 * Events:     pvdb:tour-start / pvdb:tour-end  (detail: { id, reason?, auto? })
 */
(function () {
  'use strict';

  var W = window;
  if (W.PVDPTour) return;

  var DONE_PREFIX = 'pvdb_tour_v1:';
  var OPTOUT_KEY = DONE_PREFIX + '__optout__';
  var BTN_ID = 'pvdp-tour-btn';
  var SETTINGS_ID = 'pvdp-tour-settings';
  var AUTO_DELAY_MS = 900;
  var READY_TIMEOUT_MS = 12000;
  var POLL_MS = 120;
  var ACCOUNT_STATE_URL = '/account/tour-state';

  /* ------------------------------------------------------------------ *
   *  Tour registry
   *  step: { el?: selector | [selectors], side?, align?, title: [en, zh], body: [en, zh] }
   *  A step without `el` is a centred welcome / closing card.
   * ------------------------------------------------------------------ */
  var TOURS = {
    /* ---------------- Virus Classified (TaxaBLAST) ------------------- */
    taxablast: {
      route: /^\/taxablast\/?$/,
      ready: '#dropzone',
      steps: [
        {
          title: ['Virus Classified · TaxaBLAST', '序列分类 · TaxaBLAST'],
          body: [
            'Classify your sequences against the ICTV VMR MSL41 exemplar library. TaxaBLAST returns hits, sequence similarity and the full taxonomic lineage for every query. No sign-in needed.',
            '用 ICTV VMR MSL41 exemplar 参考库为你的序列做分类：每条序列都会返回命中、相似度以及完整的分类谱系。无需登录。'
          ]
        },
        {
          el: '#dropzone',
          side: 'bottom',
          title: ['1 · Add FASTA sequences', '1 · 放入 FASTA 序列'],
          body: [
            'Drag files onto this box or click to choose them. Accepted: .fa .fasta .fna .fas .seq .txt .faa — up to 100 sequences and 500 MB per job.',
            '把文件拖到这个框里，或点击选择文件。支持 .fa .fasta .fna .fas .seq .txt .faa —— 每个任务最多 100 条序列、总计 500 MB。'
          ]
        },
        {
          el: '.example-row',
          side: 'bottom',
          title: ['No file at hand?', '手边没有文件？'],
          body: [
            'Load example adds the Tobacco mosaic virus genome (NC_001367.1) to the upload list; the link next to it downloads the same FASTA.',
            '点“载入示例序列（TMV）”会把烟草花叶病毒基因组（NC_001367.1）加入待上传列表；旁边的链接可下载同一份 FASTA。'
          ]
        },
        {
          el: '.options',
          side: 'bottom',
          title: ['Choose the comparison type', '选择比对类型'],
          body: [
            'blastn compares nucleotide to nucleotide (the default); megablast is faster for closely related sequences, dc-megablast is for divergent ones, blastp compares proteins and blastx translates nucleotides in six frames. Max target sequences and HSPs are optional caps — the defaults are fine.',
            'blastn 是核酸对核酸（默认）；megablast 适合相近序列、更快；dc-megablast 适合远缘序列；blastp 比对蛋白；blastx 把核酸按六框翻译后比对。最多命中序列数与每条命中 HSP 数是上限设置，默认值即可。'
          ]
        },
        {
          el: '#submit-btn',
          side: 'top',
          title: ['Start the comparison', '开始比对'],
          body: [
            'The button stays disabled until a valid FASTA is loaded. Press it to submit — the job joins the serial queue and can run for up to 30 minutes, so keep this page open or come back with the job link.',
            '载入有效 FASTA 之前按钮保持禁用。点击提交后任务进入串行队列，单任务最长约 30 分钟；可以保持本页打开，或用任务链接随时回来查看。'
          ]
        },
        {
          el: '#job-center',
          side: 'bottom',
          title: ['2 · Job center', '2 · 任务中心'],
          body: [
            'Submitted jobs and their results live here: per-sequence hits, similarity and lineage, plus JSON / CSV / ZIP downloads and “Copy link” — a shareable ?job=<UID> URL that works for 3 days. The list itself is remembered in this browser only.',
            '提交后的任务与结果都在这里：每条序列的命中、相似度与谱系，可下载 JSON / CSV / ZIP，也可点“复制链接”得到 3 天内有效的 ?job=<UID> 分享地址。任务列表只保存在本浏览器。'
          ]
        }
      ]
    },

    /* ---------------------- Virus-Identify --------------------------- */
    identify: {
      route: /^\/identify\/?$/,
      ready: '#inputCard',
      steps: [
        {
          title: ['Virus Sequence Analysis', '病毒序列分析'],
          body: [
            'One input box feeds six workflows: Identify, Validation, TaxaBLAST, Primer design, ORF annotation and NCBI submission. This short tour shows how to move from a sequence to a result.',
            '同一个输入框驱动六种工作流：识别分类（Identify）、病毒验证（Validation）、TaxaBLAST、引物设计（Primer）、ORF 注释和 NCBI 提交。本引导带您从序列走到结果。'
          ]
        },
        {
          el: '.tab-nav',
          side: 'bottom',
          align: 'start',
          title: ['Pick a workflow tab', '选择工作流标签页'],
          body: [
            'Each tab swaps in its own parameters and result panel. Identify classifies assembled contigs; Validation runs CDD/HMM domain search plus BLASTN and BLASTX; TaxaBLAST queries ICTV; Primer designs primers; ORF Annotation and NCBI Submission open embedded tools.',
            '每个标签页会切换各自的参数与结果面板。Identify 对组装 contigs 做分类；Validation 运行 CDD/HMM 结构域 + BLASTN + BLASTX；TaxaBLAST 查询 ICTV；Primer 设计引物；ORF Annotation 与 NCBI Submission 打开内嵌工具。'
          ]
        },
        {
          el: '#inputCard',
          side: 'bottom',
          title: ['1 · Input sequence', '1 · 输入序列'],
          body: [
            'Paste FASTA below the file picker or choose a file — plain FASTA, or .gz / .bz2 / .xz / .zst compressed (decompressed automatically). Quick-fill buttons load TMV, PVY, CMV, PSTVd or a mixture; the line under the box confirms what is loaded.',
            '在文件选择器下方粘贴 FASTA，或选择文件——支持纯 FASTA 以及 .gz / .bz2 / .xz / .zst 压缩格式（自动解压）。快捷按钮可载入 TMV、PVY、CMV、PSTVd 或混合示例；输入框下方会显示当前载入情况。'
          ]
        },
        {
          el: '#submitCard',
          side: 'top',
          title: ['2 · Parameters and submit', '2 · 参数与提交'],
          body: [
            'This card adapts to the active tab. Identify (the default) runs with no extra settings; TaxaBLAST adds a BLAST task and hit limits, Validation adds CDD / BLASTN / BLASTX choices (plus the Local DB / NCBI online switch in the input card above), and Primer adds its own options. The green button stays disabled until the input passes validation — press it to submit, and progress or errors appear below.',
            '这张卡片会随当前标签页变化。默认的 Identify 无需额外设置；TaxaBLAST 会在这里显示比对类型与命中上限，Validation 会显示 CDD / BLASTN / BLASTX 选项（并在上方输入卡片中出现“本地库 / NCBI 在线”切换），Primer 则显示自己的参数。输入通过校验前绿色按钮保持禁用；点击提交后，进度或错误信息会显示在下方。'
          ]
        },
        {
          title: ['Where the results appear', '结果在哪里看'],
          body: [
            'Results render in a panel below the form: classification tables with Sankey / Krona charts, validation hit tables, or primer and annotation output depending on the tab. Every job gets a Job ID — reopening the page with ?job=<id> restores the same result.',
            '结果会渲染在表单下方的面板里：依标签页不同，显示分类表与桑基图 / Krona 图、验证命中表，或引物与注释输出。每个任务都有 Job ID——用 ?job=<id> 重新打开本页即可恢复同一份结果。'
          ]
        }
      ]
    },

    /* ------------------ ORF & Protein Annotation --------------------- */
    orfann: {
      route: /^\/orfann\/?$/,
      ready: '#submit',
      steps: [
        {
          title: ['Virus Annotation · ORF & proteins', '病毒注释 · ORF 与蛋白'],
          body: [
            'Predict open reading frames in six frames and annotate the proteins against local reference libraries (sequence search, HMM, CDD, BFVD), with evidence tiers E0–E7. Everything runs on the PVDP server.',
            '对序列做六框 ORF 预测，并用本地参考库（序列检索、HMM、CDD、BFVD）注释蛋白，给出 E0–E7 证据分级。计算在 PVDP 服务器上完成。'
          ]
        },
        {
          el: '.file-pick',
          side: 'right',
          title: ['1 · Upload a file', '1 · 上传文件'],
          body: [
            'Choose a FASTA file (.fa .fasta .fna .ffn .fas) or a GenBank file (.gb .gbk .gbff .genbank .txt). FASTA goes straight to six-frame ORF prediction; GenBank with CDS features is parsed as reference annotation. Limits: 25 sequences, 400 kb each, 8 MB total.',
            '选择 FASTA 文件（.fa .fasta .fna .ffn .fas）或 GenBank 文件（.gb .gbk .gbff .genbank .txt）。FASTA 直接做六框 ORF 预测；带 CDS 的 GenBank 按参考注释解析。上限：25 条序列、单条 400 kb、单次 8 MB。'
          ]
        },
        {
          el: 'textarea[name="fasta_text"]',
          side: 'bottom',
          title: ['…or paste a sequence', '……或粘贴序列'],
          body: [
            'No file? Paste FASTA (or GenBank text) into this box instead. The placeholder shows the expected layout: a header line starting with “>” followed by the sequence.',
            '没有文件？把 FASTA（或 GenBank 文本）粘贴到这个框里。占位提示给出了格式：以“>”开头的标题行，后面跟序列。'
          ]
        },
        {
          el: '#examples',
          side: 'top',
          title: ['Try an example genome', '用示例基因组试一试'],
          body: [
            'Click any example to fill the sequence box with a real plant virus genome — the quickest way to see what a run produces.',
            '点任意一个示例，就会把真实植物病毒基因组填入序列框——这是最快看到运行结果的方式。'
          ]
        },
        {
          el: '.orf-col-side .orf-checks',
          side: 'left',
          title: ['2 · Annotation layers', '2 · 注释层'],
          body: [
            'Choose which evidence layers to run. Sequence search is on by default; HMM, CDD and BFVD add optional domain-evidence layers, and enzyme-cleavage segmentation projects polyprotein cleavage sites.',
            '选择要运行的证据层。序列层默认开启；HMM、CDD、BFVD 是可选的结构域证据层；“酶切分段”按参考切点投影多聚蛋白成熟肽。'
          ]
        },
        {
          el: '.orf-col-side .orf-selects',
          side: 'left',
          title: ['3 · Protein filters', '3 · 蛋白过滤参数'],
          body: [
            'Minimum protein length defaults to 30 aa, the recommended threshold for plant viruses, and start codons default to ATG, GTG and TTG. Keep the defaults unless your sequences need a stricter protein-length or start-codon filter.',
            '最短蛋白长度默认是 30 aa，这是植物病毒的推荐阈值；起始密码子默认 ATG、GTG、TTG。除非序列确实需要更严格的长度或起始密码子过滤，否则保持默认即可。'
          ]
        },
        {
          el: '#submit-btn',
          side: 'top',
          title: ['Run annotation', '运行注释'],
          body: [
            'Press Run annotation once the input and layers are set. The spinner and status text next to the button show progress; validation problems appear right under it.',
            '输入和注释层就绪后点“运行注释”。按钮旁会出现进度提示与状态文字；输入有问题时错误信息就显示在下方。'
          ]
        },
        {
          title: ['Read the result inline', '结果就显示在本页'],
          body: [
            'When the job finishes, the annotation report opens in a panel below the form — ORF map, per-protein annotations and evidence tiers. “Open separately” gives it its own page and link, and earlier runs are listed under Recent jobs.',
            '任务完成后，注释报告会直接出现在表单下方的面板里——ORF 图谱、逐蛋白注释与证据等级。“单独打开”可获得独立页面与链接；历史运行列在“最近任务”中。'
          ]
        }
      ]
    },

    /* ------------------ Primer database home (/primers/) -------------- */
    primers: {
      route: /^\/primers\/?$/,
      ready: 'form[action="search"]',
      steps: [
        {
          title: ['Plant Virus Primer Database', '植物病毒引物数据库'],
          body: [
            'Browse PCR, qPCR, degenerate, tiled and LAMP primer sets designed for plant viruses, then jump to the online designer or download the whole table.',
            '这里收录为植物病毒设计的 PCR、qPCR、简并、平铺与 LAMP 引物组；也可以直接进入在线设计器，或下载整张表。'
          ]
        },
        {
          el: 'form[action="search"]',
          side: 'bottom',
          title: ['Search by virus', '按病毒搜索'],
          body: [
            'Type a virus name, genus or abbreviation (e.g. Tobacco mosaic virus, Potyvirus) and press Search Primers to see matching primer pairs with sequences, positions and scores.',
            '输入病毒名、属名或缩写（如 Tobacco mosaic virus、Potyvirus），点 Search Primers，即可看到匹配的引物对及其序列、位置与评分。'
          ]
        },
        {
          el: '#quick-types',
          side: 'bottom',
          title: ['Quick access by primer type', '按引物类型快速入口'],
          body: [
            'The “By Primer Type” column jumps straight to PCR detection, qPCR real-time, degenerate primers, tiled amplicons or LAMP six-primer sets.',
            '“按引物类型（By Primer Type）”这一栏可直接进入 PCR 检测、qPCR 实时荧光、简并引物、平铺扩增或 LAMP 六引物组。'
          ]
        },
        {
          el: '#quick-tools',
          side: 'bottom',
          title: ['Design & tools', '设计与工具入口'],
          body: [
            'The first link opens the Virus-Primer designer: paste or upload sequences and design PCR, qPCR (with probe), LAMP, degenerate, tiled or consensus primers. This column also links the consensus and LAMP design pages, Browse by species, and the REST API documentation.',
            '第一个链接会打开 Virus-Primer 引物设计器：粘贴或上传序列，可设计 PCR、qPCR（带探针）、LAMP、简并、平铺或共识引物。这一栏还提供共识引物与 LAMP 设计页面、按物种浏览，以及 REST API 文档。'
          ]
        },
        {
          el: '#quick-score',
          side: 'bottom',
          title: ['Filter by primer score', '按引物评分筛选'],
          body: [
            'Use these shortcuts to list only recommended primer sets (score ≥80), usable sets (60–79), or sets flagged not recommended.',
            '用这一栏可以只查看推荐引物组（评分 ≥80）、可用引物组（60–79），或被标记为不推荐的引物组。'
          ]
        },
        {
          el: '#quick-downloads',
          side: 'top',
          title: ['Bulk downloads', '批量下载'],
          body: [
            'Download Page collects every bulk export; the shortcuts in this column download all primers as CSV, or LAMP sets as CSV / FASTA directly.',
            '“下载页面（Download Page）”汇总全部批量导出；这一栏的快捷按钮可直接下载全部引物的 CSV，或 LAMP 引物组的 CSV / FASTA。'
          ]
        }
      ]
    },

    /* ------------------ Virus-Primer designer (/primers/design) ------- */
    primer_design: {
      route: /^\/primers\/design\/?$/,
      ready: '#fastaFileInput',
      steps: [
        {
          title: ['Virus-Primer · Primer design', '病毒引物设计'],
          body: [
            'Design PCR, qPCR (with probe), LAMP, degenerate, tiled or consensus primers for your own sequences, right here in the browser form.',
            '在浏览器表单里直接为自己的序列设计 PCR、qPCR（带探针）、LAMP、简并、平铺或共识引物。'
          ]
        },
        {
          el: '#primerUploadCard',
          side: 'bottom',
          title: ['1 · Upload FASTA', '1 · 上传 FASTA'],
          body: [
            'Choose a FASTA file (.fa .fasta .fna .txt) in this card, or press “Load TMV Example FASTA” for a quick trial. The next card lets you paste sequences instead.',
            '在这个卡片里选择 FASTA 文件（.fa .fasta .fna .txt），或点“Load TMV Example FASTA”快速试用。也可以在下一张卡片里直接粘贴序列。'
          ]
        },
        {
          el: '#primerPasteCard',
          side: 'bottom',
          title: ['…or paste sequences', '……或粘贴序列'],
          body: [
            'Paste FASTA (or a raw sequence) here. The counter under the box tracks bp and sequence count as you type; “Load TMV Example Sequence” fills a ready-made demo.',
            '把 FASTA（或纯序列）粘贴到这里。输入框下方的计数会实时显示 bp 和序列条数；点“Load TMV Example Sequence”可载入现成示例。'
          ]
        },
        {
          el: '#designModeSelect',
          side: 'bottom',
          title: ['2 · Pick a design mode', '2 · 选择设计模式'],
          body: [
            'Choose the chemistry: PCR detection, qPCR with probe, LAMP six-primer sets, degenerate primers (varVAMP), tiled amplicons (Olivar) or consensus primers (VHIRPrimerLab). The hint line under the parameters explains the active mode.',
            '选择设计类型：PCR 检测、qPCR（带探针）、LAMP 六引物组、简并引物（varVAMP）、平铺扩增（Olivar）或共识引物（VHIRPrimerLab）。参数下方的提示行会解释当前模式。'
          ]
        },
        {
          el: '#designBtn',
          side: 'top',
          title: ['3 · Set parameters and start', '3 · 设好参数并开始'],
          body: [
            'Species Name is optional, and Primer Pairs plus the product-size window (Prod Min / Max) are the numeric fields directly above this button. Press Start Design to submit the job — progress and results appear below the parameters card.',
            '物种名可选；引物对数和产物长度范围（Prod Min / Max）就是按钮上方的数字输入框。点“Start Design”提交任务——进度与结果会显示在参数卡片下方。'
          ]
        },
        {
          title: ['Read the designed primers', '查看设计出的引物'],
          body: [
            'When the job finishes, status and designed primer pairs appear below the form, with their sequences, positions and quality metrics ready to copy into the bench.',
            '任务完成后，进度与设计出的引物对会显示在表单下方，包含序列、位置与质量指标，可直接复制使用。'
          ]
        }
      ]
    },

    /* ------------------- Virus-Evolution workbench -------------------- */
    evolution: {
      route: /^\/tools\/evolution\/app\/(?:index\.html)?$/,
      ready: '#evoLayout',
      steps: [
        {
          title: ['Virus-Evolution workbench', '病毒进化工作台'],
          body: [
            'The evolution entry point for 210k+ plant virus sequences: browse a reference virus, slice strains by date, region, host and completeness, then run alignment, variation, recombination, phylodynamics and molecular-clock analyses.',
            '面向 21 万+ 条植物病毒序列的进化工作台：先看参考病毒概览，再按日期、地区、宿主和完整性切分毒株，然后运行比对、变异、重组、时空动态与分子钟分析。'
          ]
        },
        {
          el: '#evoSteps',
          side: 'bottom',
          align: 'start',
          title: ['A guided 8-step pipeline', '八步流水线'],
          body: [
            '00 Overview → 01 Timeline → 02 Select strains → 03 Run → 04 Variation → 05 Recombination → 06 Dynamics → 07 Clock audit. Later steps unlock as their inputs become available; “Database · all sequences” opens the full searchable table.',
            '00 概览 → 01 时间 → 02 选株 → 03 运行 → 04 变异 → 05 重组 → 06 动力学 → 07 分子钟。后续步骤会在所需输入就绪后解锁；“Database · all sequences”可打开全库序列表。'
          ]
        },
        {
          el: '#cards',
          side: 'bottom',
          title: ['Database overview', '全库总览'],
          body: [
            'These cards are database-wide totals: accessions, complete genomes, dated records, species with ≥3 complete dated genomes and the year range. They are summary statistics, not virus pickers — search a virus below or use the taxonomy tree to load its Step 00 overview.',
            '这些卡片显示的是全库合计：序列登录数、完整基因组、带日期记录、拥有 ≥3 条带日期完整基因组的物种数以及年份范围。它们是汇总统计，不能点击选病毒——请在下方搜索病毒，或用分类树载入某个病毒的第 00 步概览。'
          ]
        },
        {
          el: ['#taxSidebar', '#taxToggle'],
          side: 'right',
          title: ['Or browse the taxonomy', '或按分类树浏览'],
          body: [
            'Order → family → genus → species. On desktop it is the sidebar; on phones tap “☰ Taxonomy tree” to open it. Type in the filter box to narrow the tree, or tick “≥3 complete dated” to keep only species with enough dated complete genomes for TreeTime dating.',
            '按 目 → 科 → 属 → 种 浏览。桌面端位于侧栏；手机端点“☰ Taxonomy tree（分类树）”打开。顶部搜索框可过滤分类树；勾选“≥3 complete dated”只保留拥有 ≥3 条带日期完整基因组、可用于 TreeTime 定年的物种。'
          ]
        },
        {
          el: 'button[data-step="explore"]',
          side: 'bottom',
          title: ['Open Timeline to filter strains', '打开时间概览筛选毒株'],
          body: [
            'The 01 Timeline tab switches to the timeline view and reveals the filter panel: segment, completeness, grouping (region / host / completeness) and the year window. Those filters drive both the timeline and the strain list.',
            '点“01 Timeline（时间概览）”会切到时间轴视图，并显示筛选面板：片段、完整性、分组方式（地区 / 宿主 / 完整性）和年份窗口。这些筛选同时作用于时间轴与选株列表。'
          ]
        },
        {
          el: '.ov-hero',
          side: 'top',
          title: ['Step 00 · Reference virus overview', '第 00 步 · 参考病毒概览'],
          body: [
            'The reference-virus overview starts with this header: virus name, ICTV taxonomy, aliases and shortcuts such as Full profile, AI Summary, Primer library and 3D structure library. Statistics, genome maps, proteins, hosts, vectors and downloads continue below.',
            '参考病毒概览从这块标题区开始：病毒名、ICTV 分类、别名，以及 Full profile、AI Summary、引物库、3D 结构库等快捷入口。统计、基因组图谱、蛋白、宿主、传播介体与下载入口继续排在下方。'
          ]
        }
      ]
    },

    /* -------------------- Sequence Demarcation (SDT) ------------------ */
    sdt: {
      route: /^\/tools\/sdt\/(?:index\.html)?$/,
      ready: '#input',
      steps: [
        {
          title: ['Sequence Demarcation (SDT)', '序列分界（SDT）'],
          body: [
            'Compute pairwise sequence identity for your own sequences — alignment, matrix, clustering, distribution and export. Everything runs locally in your browser; nothing is uploaded.',
            '为自己的序列计算两两一致性（identity）——比对、矩阵、聚类、分布图和导出。全部在浏览器本地运行，不上传数据。'
          ]
        },
        {
          el: '.input-card .card-head',
          side: 'bottom',
          title: ['1 · Paste or load sequences', '1 · 贴入或载入序列'],
          body: [
            'This Input Sequences header holds Upload FASTA, Load Example and Clear; paste multi-FASTA into the box below. The status line above the Run button reports what is loaded.',
            '“Input Sequences”标题栏里有 Upload FASTA、Load Example 与 Clear；在下方输入框粘贴 multi-FASTA。Run 按钮上方的状态行会显示当前载入情况。'
          ]
        },
        {
          el: '#sdtControls',
          side: 'bottom',
          title: ['2 · Pick a mode', '2 · 选择模式'],
          body: [
            'SDT pairwise aligns every pair with MUSCLE (WASM) and computes identity; Pre-aligned skips alignment and scores the sequences as given; Codon-aligned expects codon-aligned CDS and adds nt / aa matrices. Matrix order only changes how rows and columns are ordered.',
            'SDT pairwise 用 MUSCLE（WASM）逐对做两两比对再算 identity；Pre-aligned 假定输入已比对、直接计算；Codon 模式要求已按密码子比对的 CDS，并额外输出 nt / aa 矩阵。Matrix order 只改变行列的显示顺序。'
          ]
        },
        {
          el: '#run',
          side: 'top',
          align: 'end',
          title: ['3 · Run SDT', '3 · 运行 SDT'],
          body: [
            'Press Run SDT. Alignment and identity calculations run in your browser; the thin progress bar under the card shows how far it has got.',
            '点 Run SDT。比对与 identity 计算都在浏览器内完成，卡片下方的细进度条会显示进度。'
          ]
        },
        {
          el: '.matrix-card .card-head',
          side: 'bottom',
          title: ['4 · Read the identity matrix', '4 · 看相似度矩阵'],
          body: [
            'Cells are pairwise identities on a colour scale — hover for the exact value and click to pin a pair (its selection appears in the right-hand column). Save PNG / SVG exports the matrix figure; “Fit width” rescales it to the window.',
            '格子是按色阶着色的两两 identity——悬停看精确值，点击可锁定一对（所选信息显示在右栏）。Save PNG / SVG 导出矩阵图；“Fit width”让矩阵适应窗口宽度。'
          ]
        },
        {
          el: '.display-card summary',
          side: 'bottom',
          title: ['5 · Tune the display', '5 · 调整显示'],
          body: [
            'Open or close this Display options panel to reach colour scheme, thresholds, clustering, labels and layout / tree. Reset display (at the bottom) restores defaults; Export config / Import config saves your look as a small file.',
            '展开或收起这个“Display options（显示选项）”面板，即可设置配色方案、阈值、聚类、标签以及布局 / 树形。面板底部的 Reset display 恢复默认；Export config / Import config 可以把外观存为文件或再导入。'
          ]
        },
        {
          el: '.right-stack .hist-card',
          side: 'bottom',
          title: ['6 · Read the identity distribution', '6 · 看 identity 分布直方图'],
          body: [
            'The Identity Distribution card plots how the pairwise identity values are distributed across your sequences. Use Save PNG, Save SVG or Save CSV in this card to export the chart or its underlying data.',
            '“Identity Distribution（identity 分布）”卡片展示各两两 identity 数值在你的序列中的分布。可用本卡片里的 Save PNG、Save SVG 或 Save CSV 导出图表或对应数据。'
          ]
        },
        {
          el: '.right-stack .export-card',
          side: 'bottom',
          title: ['7 · Export every result', '7 · 导出全部结果'],
          body: [
            'The export card collects the downloadable outputs in one place: the .sdt project, _mat.txt / _col.txt matrices, clusters.tsv, representatives, PNG / SVG figures, aligned FASTA and BioAider-compatible identity CSV. Buttons stay disabled until the matching result is available.',
            '导出卡片把全部可下载结果集中在一起：.sdt 工程、_mat.txt / _col.txt 矩阵、clusters.tsv、代表序列、PNG / SVG 图片、比对 FASTA 以及 BioAider 兼容的 identity CSV。对应结果可用之前，按钮会保持禁用。'
          ]
        },
        {
          el: '.alignment-card .card-head',
          side: 'bottom',
          title: ['8 · Inspect the alignment', '8 · 查看比对结果'],
          body: [
            'Inspect the pairwise alignment behind each identity here. Build all-seq MSA aligns all sequences together with MUSCLE; Toggle Wrap switches line wrapping.',
            '在这里查看每个 identity 对应的两两比对。Build all-seq MSA 用 MUSCLE 把所有序列一起比对；Toggle Wrap 切换是否换行显示。'
          ]
        }
      ]
    },

    /* ----------------------- Phylogeny & Synteny ---------------------- */
    phylo: {
      route: /^\/tools\/phylo\/(?:index\.html)?$/,
      ready: '#treeBox',
      steps: [
        {
          title: ['Phylogeny & Synteny', '进化树与共线性'],
          body: [
            'View a phylogenetic tree together with genome tracks, or build a tree from your own sequences — alignment, trimming and tree inference all run locally in the browser (WASM).',
            '把进化树与基因组轨道放在一起查看，或者用自己的序列建树——比对、修剪和建树全部在浏览器本地（WASM）完成。'
          ]
        },
        {
          el: '.toolbar',
          side: 'bottom',
          title: ['Load a tree or start from the demo', '载入树或从示例开始'],
          body: [
            'Load demo opens a bundled Tree with genome overlay. Upload Newick loads your own tree; Upload overlay JSON adds genome tracks, gene arrows and homology links; Clear resets the view.',
            'Load demo 打开自带的树与基因组叠加示例。Upload Newick 载入自己的树；Upload overlay JSON 追加基因组轨道、基因箭头与同源连线；Clear 清空视图。'
          ]
        },
        {
          el: '.build-head',
          side: 'top',
          title: ['Or build a tree from sequences', '或者从序列建树'],
          body: [
            '1 · Paste FASTA, 2 · choose a reference panel (family, genus, N references — sample random refs fills the selection) and 3 · pick Trim / Tree method, then press “Align, trim & build tree”. Max 60 sequences including references — all in the browser.',
            '1 · 粘贴 FASTA；2 · 选择参考面板（科、属、N 条参考——Sample random refs 随机抽取）；3 · 选择 Trim 与建树方法，再按“比对、修剪并建树”。含参考最多 60 条序列，全部在浏览器内完成。'
          ]
        },
        {
          el: '.viewer-head',
          side: 'top',
          title: ['Tree & genome overlay', '树与基因组叠加'],
          body: [
            'The viewer below draws the tree with gene arrows on genome tracks, genus bands and cross-genome homology links (protein identity 30 → 100%). Download Newick / overlay JSON export what is shown.',
            '下方的查看器绘制进化树，并在叶节点上叠加基因组轨道的基因箭头、属色带以及跨基因组的同源连线（蛋白同一性 30 → 100%）。Download Newick / overlay JSON 可导出当前内容。'
          ]
        },
        {
          el: '.control-card',
          side: 'bottom',
          title: ['Viewer controls', '查看器控制'],
          body: [
            'Once a tree is loaded, its display controls appear in this panel — colours, labels, overlay tracks and zoom.',
            '载入树之后，显示控制会出现在这个面板里——颜色、标签、叠加轨道和缩放。'
          ]
        }
      ]
    },

    /* ---------------------- Consensus Genome -------------------------- */
    consensus: {
      route: /^\/tools\/wasm-consensus\/(?:index\.html)?$/,
      ready: '#input',
      steps: [
        {
          title: ['Consensus Genome', '共识基因组'],
          body: [
            'Generate plant virus consensus genomes from sequencing reads or assembled contigs with minimap2 + ViralConsensus WebAssembly. Everything runs in your browser — nothing is uploaded.',
            '用 minimap2 + ViralConsensus WebAssembly，从测序 reads 或组装 contigs 生成植物病毒共识基因组。全部在浏览器内完成，不上传数据。'
          ]
        },
        {
          el: '#input-header',
          side: 'bottom',
          title: ['1 · Input mode and files', '1 · 输入模式与文件'],
          body: [
            'Use this Input panel to choose how the consensus is generated: “Sequencing reads → consensus sequence” or “Assembled contigs → consensus sequence”, then choose or drop the input files. Reads mode accepts FASTQ (single-end, paired-end R1 + R2, or BAM / SAM); contigs mode accepts FASTA or FASTA.gz.',
            '在这个“Input（输入）”面板中，先选择共识基因组的生成方式：“Sequencing reads → consensus sequence（测序 reads）”或“Assembled contigs → consensus sequence（组装 contigs）”，再选择或拖入输入文件。Reads 模式接受 FASTQ（单端、双端 R1 + R2 或 BAM / SAM）；Contigs 模式接受 FASTA 或 FASTA.gz。'
          ]
        },
        {
          el: '#ref-db-card',
          side: 'bottom',
          title: ['2 · Choose a reference', '2 · 选择参考序列'],
          body: [
            'Pick the reference used for alignment and consensus calling: search the built-in Plant reference database by species, alias, family, genus or accession, or upload / paste one or more of your own reference FASTA records in this Reference section. Multiple references each produce a consensus, and the best reference is chosen per segment.',
            '选择用于比对和共识判定的参考序列：可在内置“Plant reference database（植物参考数据库）”中按物种、别名、科、属或登录号搜索；也可以在这个 Reference 区域上传或粘贴一份或多份自己的参考 FASTA。选择多条参考时，每条参考各自生成共识，并按片段挑选最佳参考。'
          ]
        },
        {
          el: '#example-bar',
          side: 'top',
          title: ['No data? Load a demo', '没有数据？载入示例'],
          body: [
            'Two one-click demos — Tomato mosaic leaf curl virus (DNA-A + DNA-B) as sequencing reads or as assembled contigs. Loaded data is announced next to the buttons and the Run button becomes available.',
            '两个一键示例——番茄斑驳卷叶病毒的 DNA-A + DNA-B，可选测序 reads 或组装 contigs。载入结果会显示在按钮旁，同时 Run 按钮可用。'
          ]
        },
        {
          el: '#params-header',
          side: 'bottom',
          title: ['Parameters & Output', '参数与输出'],
          body: [
            'Defaults are fine to start: multi-mapped read handling, coverage depth thresholds, contig consensus options, optional fastp trimming and extra ViralConsensus arguments live in this panel.',
            '刚开始默认值即可：多比对 reads 的处理、覆盖深度阈值、contig 共识选项、可选的 fastp 修剪以及额外的 ViralConsensus 参数都在这个面板里。'
          ]
        },
        {
          el: '[data-testid="run"]',
          side: 'top',
          title: ['Run ViralWasm-Consensus', '运行 ViralWasm-Consensus'],
          body: [
            'Press the blue Run button to start. The job runs fully in your browser tab — the Console below shows the log, and results appear under Results when it finishes.',
            '点蓝色的 Run 按钮开始。任务完全在当前浏览器标签页中运行——下方 Console 显示日志，完成后结果显示在 Results。'
          ]
        },
        {
          el: '#output',
          side: 'top',
          title: ['Console and Results', '控制台与结果'],
          body: [
            'The Console streams the run log (expand or collapse it with the button on the right). After a run, Results lists the consensus FASTA, coverage summary, position and insertion counts, trimmed / aligned sequences, and per-reference coverage plots — each with its own download button.',
            'Console 实时显示运行日志（可用右侧按钮展开或收起）。运行结束后，Results 会列出共识序列 FASTA、覆盖度摘要、位置与插入计数、修剪 / 比对后的序列，以及逐条参考的覆盖度图——每一项都有独立的下载按钮。'
          ]
        }
      ]
    },

    /* --------------------- Virus-Genetics (WALRUS) -------------------- */
    /* ------------------------ Virus-Assembly -------------------------- */
    virus_assembly: {
      route: /^\/tools\/virus-assembly\/(?:index\.html)?$/,
      ready: '#run-btn',
      steps: [
        {
          title: ['Virus Assembly', '病毒组装'],
          body: [
            'Assemble viral reads (FASTA/FASTQ, single or paired-end) into contigs with MEGAHIT-fast or SPAdes WebAssembly — a standalone tool running entirely in your browser, nothing is uploaded.',
            '用 MEGAHIT-fast 或 SPAdes WebAssembly 将病毒 reads（FASTA/FASTQ，单端或双端）从头组装为 contigs；这是完全在浏览器本地运行的独立工具，不上传数据。'
          ]
        },
        {
          el: '#input-files',
          side: 'bottom',
          title: ['1 · Viral reads input', '1 · 病毒 reads 输入'],
          body: [
            'Select 1 (single-end) or 2 (paired R1 + R2) viral FASTA/FASTQ files, or click “Load example data” to fill step 1 directly with the built-in demo pair (no download). Viral reads exported by Virus-Extract are loaded automatically from your browser workspace; all inputs here are treated as viral reads.',
            '选择 1 个单端或 2 个双端（R1 + R2）病毒 FASTA/FASTQ 文件，也可点击“Load example data”一键把内置示例 pair 直接填入第 1 步（无需下载）。Virus-Extract 导出的病毒 reads 会自动从浏览器工作区载入；本页所有输入都按病毒 reads 处理。'
          ]
        },
        {
          el: '#assembler',
          side: 'bottom',
          title: ['2 · Assembler and parameters', '2 · 组装引擎与参数'],
          body: [
            'Choose the assembler (MEGAHIT-fast or SPAdes 4.2.0), speed preset, SPAdes mode (rnaviral default / rna / metaviral), threads, k-mer list, min count and min contig length. Advanced MEGAHIT and SPAdes parameters are available under Advanced parameters.',
            '选择组装引擎（MEGAHIT-fast 或 SPAdes 4.2.0）、速度预设、SPAdes 模式（rnaviral 默认 / rna / metaviral）、线程数、k-mer 列表、最小计数与最小 contig 长度。高级 MEGAHIT 与 Spades 参数在 Advanced parameters 中。'
          ]
        },
        {
          el: '#run-btn',
          side: 'bottom',
          title: ['3 · Assemble locally', '3 · 本地组装'],
          body: [
            'Press “Assemble viral reads”. Only de novo assembly runs — no read QC, classification or extraction. Progress and logs appear below.',
            '点击 “Assemble viral reads” 开始。这里只运行从头组装，不做 read QC、分类或提取。进度与日志显示在下方。'
          ]
        },
        {
          el: '#results-panel',
          side: 'top',
          title: ['4 · Results and downstream handoff', '4 · 结果与下游衔接'],
          body: [
            'Download assembly.fasta, assembly_graph.gfa (SPAdes), summary.json, run_summary.tsv and logs. Use the handoff buttons to open the contigs in Analysis Workbench with Virus-Identify, Virus Consensus, ORF & Protein Annotation or Virus Classified (TaxaBLAST) selected. To extract viral reads from raw data first, use Virus-Extract.',
            '可下载 assembly.fasta、assembly_graph.gfa（SPAdes）、summary.json、run_summary.tsv 与日志。使用交接按钮把 contigs 送入分析工作台，并预选 Virus-Identify、Virus Consensus、ORF & Protein Annotation 或 Virus Classified（TaxaBLAST）。如需先从原始数据提取病毒 reads，请使用 Virus-Extract。'
          ]
        }
      ]
    },

    /* --------------------- Virus-Extract --------------------- */
    virus_extract: {
      route: /^\/tools\/virus-extract\/(?:index\.html)?$/,
      ready: '#run-btn',
      steps: [
        {
          title: ['Virus-Extract', '病毒序列提取'],
          body: [
            'Classify raw sequencing reads with Kun-peng WebAssembly and extract viral reads (taxid 10239 subtree) as FASTA — with optional sampling, read QC/preprocessing, interactive sunburst/Sankey charts and statistical reports, and no assembly step. Everything runs in your browser; nothing is uploaded.',
            '用 Kun-peng WebAssembly 对原始测序 reads 做病毒分类并提取病毒 reads（taxid 10239 子树）为 FASTA，可选抽样与读段 QC/预处理，并提供旭日图、桑基图与统计报告，不含组装；全部在浏览器内完成，不上传数据。'
          ]
        },
        {
          el: '#input-files',
          side: 'bottom',
          title: ['1 · Input reads', '1 · 输入 reads'],
          body: [
            'Select one file for single-end reads or two files (R1 + R2) for paired-end, or click “Load example data” to fill step 1 directly with the built-in 2,000-pair GS-3 demo (no download). FASTQ and FASTA are accepted, optionally gzip compressed.',
            '单端选择 1 个文件，双端选择 2 个文件（R1 + R2），也可点击“Load example data”一键把内置 2,000 对 GS-3 示例直接填入第 1 步（无需下载）。接受 FASTQ 与 FASTA，可选 gzip 压缩。'
          ]
        },
        {
          el: '#sample-pct',
          side: 'bottom',
          title: ['2 · Sample sampling', '2 · 样本抽样'],
          body: [
            'Optionally subsample the input before Kun-peng classification. The Sample (%) preset offers the benchmark levels 30%, 50%, 70%, 90% and 100% (all reads, default), plus Custom… for any 1–100%; Max pairs/reads caps how many pairs or reads are kept (0 = all). R1 and R2 are always sampled together.',
            '可在 Kun-peng 分类前对输入进行抽样。Sample (%) 提供基准测试档位 30%、50%、70%、90% 与 100%（默认，全部 reads），以及 Custom… 自定义 1–100%；Max pairs/reads 限制保留的对数或 reads 数（0 = 全部）。双端 R1 与 R2 始终成对抽样。'
          ]
        },
        {
          el: '#preprocess',
          side: 'bottom',
          title: ['3 · Optional read QC / preprocessing', '3 · 可选读段 QC / 预处理'],
          body: [
            'Optionally run fastprep-rs-style read QC before classification: adapter trimming, quality trimming, minimum length, low-complexity filter and PCR duplicate removal; a qc.json is added to the results.',
            '可在分类前运行 fastprep-rs 风格的读段 QC：去接头、质量修剪、最短读长、低复杂度过滤与去 PCR 重复；结果中会额外输出 qc.json。'
          ]
        },
        {
          el: '#run-btn',
          side: 'bottom',
          title: ['4 · Classify & extract locally', '4 · 本地分类与提取'],
          body: [
            'Press Class & Extract. The first run downloads the ~65 MB Kun-peng database; the progress bar shows the current stage, and the summary and run log are under Results. Nothing is uploaded.',
            '点击 Class & Extract 开始。首次运行会下载约 65 MB 的 Kun-peng 数据库；进度条显示当前阶段，摘要与运行日志位于结果区。数据不上传。'
          ]
        },
        {
          el: '#results-panel',
          side: 'top',
          title: ['5 · Results and downstream handoff', '5 · 结果与下游衔接'],
          body: [
            'Inspect the zoomable Krona-style taxonomy sunburst, the rank-ordered taxonomic Sankey from root to species, and the statistical report tables; download viral_R1.fa / viral_R2.fa (or viral.fa), taxid_counts.tsv, classification_report.tsv, qc.json, summary.json, run_summary.tsv and log.txt. Use “Continue to Virus Assembly →” to assemble the extracted viral reads in the standalone Virus Assembly tool, or reuse the viral FASTA in the Analysis Workbench.',
            '可查看可下钻的 Krona 式分类层级旭日图、按分类等级排列的分类学桑基图与统计报告表；下载 viral_R1.fa / viral_R2.fa（或 viral.fa）、taxid_counts.tsv、classification_report.tsv、qc.json、summary.json、run_summary.tsv 与 log.txt；点击“Continue to Virus Assembly →”在独立的 Virus Assembly 工具中组装提取的病毒 reads，或把病毒 FASTA 交给分析工作台复用。'
          ]
        }
      ]
    },

    walrus: {
      route: /^\/tools\/walrus\/app\/(?:index\.html)?$/,
      ready: '#landingView',
      steps: [
        {
          title: ['Virus-Genetics (WALRUS)', '病毒遗传学（WALRUS）'],
          body: [
            'Gene-level selection and recombination analysis on plant virus coding sequences, running 100% locally with HyPhy 3 (WebAssembly). This tour introduces the launchpad; the built-in 🎓 Tour walks you through an actual analysis.',
            '面向植物病毒编码序列的基因级选择与重组分析，用 HyPhy 3（WebAssembly）在本地完整运行。本引导介绍启动页；真正跑一遍分析请用内置的 🎓 Tour。'
          ]
        },
        {
          el: '.stage-steps',
          side: 'bottom',
          align: 'start',
          title: ['The pipeline at a glance', '流水线一览'],
          body: [
            'Start → 0 QA → 1 Alignment → 2 Phylogeny → 3 Selection → 4 Dossier. Stage tabs unlock in order as each stage completes, so you always know where you are.',
            'Start 起始 → 0 QA 质控 → 1 Alignment 比对 → 2 Phylogeny 建树与重组筛查 → 3 Selection 选择分析 → 4 Dossier 完整报告。各阶段标签会在前一步完成后依次解锁，随时知道进行到哪一步。'
          ]
        },
        {
          el: '.mode-switch-bar',
          side: 'bottom',
          title: ['Choose how to launch', '选择启动方式'],
          body: [
            'Step-by-Step Workbench lets you curate Stage 0 (QA) first; ⚡ Full Auto (Browser) chains Stages 0 → 1 → 2 → 3 locally in WASM. If Cluster Offload is offered, it sends larger jobs to the cluster. Pick a mode before loading data.',
            'Step-by-Step Workbench 可先在 Stage 0（QA）筛选序列；⚡ Full Auto (Browser) 在浏览器 WASM 中本地依次跑完 Stage 0 → 1 → 2 → 3。若页面提供 Cluster Offload，可把更大任务提交到集群。载入数据前先选好模式。'
          ]
        },
        {
          el: '#landingDropzone',
          side: 'top',
          title: ['Drop, paste or stream sequences', '拖入、粘贴或流式载入序列'],
          body: [
            'Drop a FASTA, NEXUS, CDS or WALRUS JSON file here, or use the buttons inside to choose a file, paste FASTA / NEXUS, stream from GenBank or a URL, or check Cluster Jobs where offered. Local analysis never uploads your files.',
            '把 FASTA、NEXUS、CDS 或 WALRUS JSON 文件拖到这里；也可以用内部按钮选择文件、粘贴 FASTA / NEXUS、从 GenBank 或 URL 流式获取，或在提供该功能时查看 Cluster Jobs。本地分析不会上传你的文件。'
          ]
        },
        {
          el: '.pvdb-lanes .pvdb-lane',
          side: 'top',
          title: ['01 · Choose the scope', '01 · 选择分析范围'],
          body: [
            'The first per-gene lane is the scope decision. Cross-species analyses use one CDS per species to study a gene family across a genus (888 pre-built cohorts); intraspecific analyses use multiple isolates of one species to study variation within it (26 cohorts). Use the buttons here to browse the matching PlantVirusDB cohort libraries.',
            'PlantVirusDB 单基因流水线的第一栏决定分析范围。跨物种（Cross-species）分析使用每个物种一条 CDS，用于研究一个属内的基因家族（内置 888 个队列）；种内（Intraspecific）分析使用同一物种的多个毒株，用于研究种内变异（26 个队列）。点这里两个按钮可浏览对应的 PlantVirusDB 队列库。'
          ]
        },
        {
          el: '.pvdb-lane-mid',
          side: 'top',
          title: ['02 · Prepare CDS only if needed', '02 · 必要时先提取 CDS'],
          body: [
            'The middle lane is optional. For a new or unannotated genome, “Open cawlign extractor” maps it to a PlantVirusDB reference genome in nucleotide mode, projects the reference CDS coordinates and creates a CDS cohort. Already annotated PlantVirusDB cohorts skip this lane and go straight to analysis.',
            '中间一栏是可选项。对于新的或未注释的基因组，点“Open cawlign extractor”可用 cawlign 核酸模式将其比对到 PlantVirusDB 参考基因组、投影参考 CDS 坐标并生成 CDS 队列。已经注释好的 PlantVirusDB 队列可以跳过这一步，直接进入分析。'
          ]
        },
        {
          el: '.example-card-pvdb',
          side: 'top',
          title: ['Or start from a PVDB cohort', '或从 PVDB 队列开始'],
          body: [
            'Each PlantVirusDB card is a pre-loaded cross-species or intraspecific cohort. Press its Step-by-Step or ⚡ Auto button to load it as raw CDS — the fastest way to see the full pipeline work.',
            '每张 PlantVirusDB 卡片都是一个预载入的跨物种或种内队列。点卡片里的 Step-by-Step 或 ⚡ Auto 按钮，就会把它作为原始 CDS 载入——这是看到完整流水线运行的最快方式。'
          ]
        },
        {
          el: '#btnTopWalkthrough',
          side: 'bottom',
          align: 'end',
          title: ['Want a hands-on walkthrough?', '想跟着走一遍？'],
          body: [
            'The 🎓 Tour button runs an interactive 5-step walkthrough on demo data with contextual coaching at every stage. The “? Guide” button next to it explains how WALRUS works, the metric glossary and FAQ.',
            '🎓 Tour 按钮会用示例数据启动一个 5 步的交互式导览，并在每个阶段给出上下文提示。旁边的“? Guide”解释 WALRUS 的原理、指标词汇表与常见问题。'
          ]
        }
      ]
    },

    /* ---------------- Analysis Workbench (/analyze/) ------------------ */
    analyze: {
      route: /^\/analyze\/(?:index\.html)?$/,
      ready: '#tool-list .wb-tool-card',
      autoSkip: function () {
        try {
          var q = new URLSearchParams(W.location.search);
          return !!(q.get('jobID') || q.get('jobid') || q.get('example'));
        } catch (e) { return false; }
      },
      steps: [
        {
          title: ['Analysis Workbench · page guide', '分析工作台 · 页面引导'],
          body: [
            'This short tour points out where each part of the Analysis Workbench lives, from adding a sequence to reading the result. Close it at any time with Esc or × — the page keeps working normally.',
            '本引导会指出分析工作台各部分的位置，从放入序列一直到查看结果。随时可按 Esc 或 × 关闭，页面照常使用。'
          ]
        },
        {
          el: ['.wb-qs-head', '#wb-stepper'],
          side: 'bottom',
          align: 'start',
          title: ['The flow at a glance', '流程速览'],
          body: [
            'The four-step progress bar tracks where you are: Input → Program → Parameters → Submit. It updates automatically as you add a valid sequence and choose a program; each stage is a link you can use to jump straight to that section.',
            '四步进度条显示你当前所在的阶段：输入 → 程序 → 参数 → 提交。它会随着你放入有效序列、选择程序而自动更新；每个阶段都是可点击的链接，可直接跳到对应区域。'
          ]
        },
        {
          el: '#guide-next',
          side: 'bottom',
          align: 'start',
          title: ['“Next step” follows your progress', '“下一步”提示随进度变化'],
          body: [
            'This bar is always one step ahead: it tells you what is missing (a sequence, a program, a fix for a validation error) and offers the matching button — load the example, pick the recommended program, or jump to Step 4 when everything is ready.',
            '这条提示栏永远先行一步：告诉你还缺什么（序列、程序，或需要修正的校验错误），并给出对应按钮——载入示例、选择推荐程序，或全部就绪后直接跳到第 4 步。'
          ]
        },
        {
          el: '#fasta-input',
          side: 'bottom',
          align: 'start',
          title: ['Step 1 · Add your sequence', '第 1 步 · 放入序列'],
          body: [
            'Paste one or more FASTA records into this box. Every record starts with “>” and uses IUPAC nucleotide letters (ACGTUN); the input limit is 2 MB. The counters just below the box confirm record count and total nt as you type. To upload a file, load the built-in TMV example, or fetch a platform record by accession (e.g. NC_001367.1), use the controls below the box.',
            '在这个输入框中粘贴一条或多条 FASTA 记录。每条记录以“>”开头，使用 IUPAC 核苷酸字母（ACGTUN）；输入上限为 2 MB。输入框正下方的计数会实时确认记录数和总 nt。若要上传文件、载入内置 TMV 示例，或按登录号读取平台记录（如 NC_001367.1），请使用输入框下方的控件。'
          ]
        },
        {
          el: '.wb-tool-card',
          side: 'bottom',
          align: 'start',
          title: ['Step 2 · Pick exactly one program', '第 2 步 · 只选一个程序'],
          body: [
            'Only the selected card runs. For a first run with one sequence, keep the recommended End-to-End Workflow selected — it produces a one-pass summary. Use another program only when you need a focused tool; the common choices are listed in the next tip.',
            '只运行选中的卡片。第一次处理一条序列时，保持选中推荐的 End-to-End Workflow（全流程工作流）即可，它会生成一次性汇总。只有需要专门工具时才选其他程序；常见选择见下一条提示。'
          ]
        },
        {
          el: '.wb-more-tools',
          side: 'bottom',
          align: 'start',
          title: ['Step 2 · Need a different program?', '第 2 步 · 需要其他程序？'],
          body: [
            'Open “More tools” to see the other server jobs and browser-local tools. Quick mapping: assembled contigs → Virus-Identify; reads or contigs plus a reference → Consensus Genome; a strain set or CDS alignment → Virus-Evolution or SDT; whole-genome tree and synteny viewing → Phylogeny & Synteny. The chooser below the list also matches a program to your material.',
            '展开“更多工具（More tools）”可查看其他服务器任务和浏览器本地工具。快速对照：组装 contigs → 病毒鉴定；reads 或 contigs 加参考 → 共识基因组；毒株集合或 CDS 比对 → 病毒进化或 SDT；全基因组进化树与共线性查看 → 系统发育与共线性。列表下方的选择助手也会按你手里的材料推荐程序。'
          ]
        },
        {
          el: '#step-3 .wb-step-head',
          side: 'top',
          align: 'start',
          title: ['Step 3 · Parameters — defaults are fine', '第 3 步 · 参数——默认即可'],
          body: [
            'Most plant-virus queries work with the defaults. Each field shows its default and allowed range; the (i) button opens a plain-language explanation, and “Reset defaults” restores everything. Extra options sit in the collapsed Advanced section.',
            '大多数植物病毒查询用默认值即可。每个字段都标明默认值和允许范围；点 (i) 按钮查看通俗说明，“恢复默认”可一键还原。更多选项收在折叠的“高级参数”里。'
          ]
        },
        {
          el: '#step-4 .wb-step-head',
          side: 'top',
          align: 'start',
          title: ['Step 4 · Submit and read the result', '第 4 步 · 提交并查看结果'],
          body: [
            'The summary lists the program, record count, total length and run mode. Server jobs (End-to-End, TaxaBLAST, Virus-Identify, ORFANN, Primers, Virus-Evolution) create a Job ID and show results at the top of this page, plus Task Center. Browser-local tools (SDT, Phylogeny, Consensus Genome, WALRUS) open in a new tab with your FASTA handed off locally. Replay this tour any time with the “Quick tour” button at the top, or open “Page guide settings” in the footer to replay this page or reset and re-enable all guides.',
            '摘要会列出程序、记录数、总长度与运行模式。服务器任务（全流程、TaxaBLAST、病毒鉴定、ORFANN、检测引物、病毒进化）会生成任务 ID，结果显示在本页顶部和任务中心；浏览器本地工具（SDT、系统发育、共识基因组、WALRUS）会在新标签页打开并在本地接收 FASTA。之后可随时点页面顶部的“快速了解”，或在页脚打开“页面引导设置”重播本页引导，或重置并重新开启全部引导。'
          ]
        }
      ]
    }
  };

  /* ------------------------------------------------------------------ *
   *  Helpers
   * ------------------------------------------------------------------ */
  function lang() {
    try {
      if (W.PVDB_i18n && typeof W.PVDB_i18n.lang === 'function') return W.PVDB_i18n.lang() === 'zh' ? 'zh' : 'en';
    } catch (e) { /* ignore */ }
    try {
      var q = new URLSearchParams(W.location.search).get('lang');
      if (q) return /^zh/i.test(q) ? 'zh' : 'en';
    } catch (e) { /* ignore */ }
    try {
      return W.localStorage.getItem('pvdb_lang') === 'zh' ? 'zh' : 'en';
    } catch (e) { /* ignore */ }
    return 'en';
  }

  function t(en, zh) { return lang() === 'zh' ? zh : en; }

  /* [en, zh] pair, or plain string */
  function pick(pair) {
    if (pair == null) return '';
    if (typeof pair === 'string') return pair;
    if (Object.prototype.toString.call(pair) === '[object Array]') {
      return lang() === 'zh' ? (pair[1] || pair[0] || '') : (pair[0] || pair[1] || '');
    }
    return lang() === 'zh' ? (pair.zh || pair.en || '') : (pair.en || pair.zh || '');
  }

  function isTop() {
    try { return W.self === W.top; } catch (e) { return false; }
  }

  function prefersReducedMotion() {
    try { return !!(W.matchMedia && W.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
  }

  function doneKey(id) { return DONE_PREFIX + id; }

  function newTourState() {
    return { optout: false, done: {} };
  }

  function copyTourState(raw) {
    var out = newTourState();
    if (!raw) return out;
    out.optout = !!raw.optout;
    if (raw.done && typeof raw.done === 'object') {
      for (var k in raw.done) {
        if (Object.prototype.hasOwnProperty.call(raw.done, k) && raw.done[k]) {
          out.done[k] = String(raw.done[k]);
        }
      }
    }
    return out;
  }

  function setAccountSnapshot(data) {
    if (data && data.logged_in) {
      accountState.loggedIn = true;
      accountState.userId = String(data.user_id || '');
      accountState.state = copyTourState(data.tour);
      accountState.revision = Number(data.revision || 0);
    } else {
      accountState.loggedIn = false;
      accountState.userId = '';
      accountState.state = newTourState();
      accountState.revision = 0;
    }
    accountState.loaded = true;
  }

  function finishAccountLoad(data) {
    accountState.loading = false;
    setAccountSnapshot(data);
    var waiters = accountState.waiters.slice();
    accountState.waiters = [];
    for (var i = 0; i < waiters.length; i++) {
      try { waiters[i](); } catch (e) { /* ignore */ }
    }
    refreshSettingsLinks();
    refreshSettingsPanel();
  }

  function stopActiveForResync() {
    if (!active.obj) return;
    try {
      if (typeof active.obj.destroy === 'function') active.obj.destroy();
    } catch (e) { /* ignore */ }
    active.obj = null;
    active.id = null;
    try { document.body.classList.remove('pvdp-tour-running'); } catch (e) { /* ignore */ }
    syncButton();
  }

  function maybeAutoAfterResync() {
    if (!isTop() || !currentDef || active.obj) return;
    if (isSuppressed(currentDef.id)) return;
    if (typeof currentDef.autoSkip === 'function') {
      try { if (currentDef.autoSkip()) return; } catch (e) { /* fall through */ }
    }
    W.setTimeout(function () {
      if (!isTop() || active.obj || isSuppressed(currentDef.id)) return;
      if (document.visibilityState === 'hidden') return;
      startTour(currentDef.id, { auto: true });
    }, AUTO_DELAY_MS);
  }

  function applyInPlaceResync(data) {
    setAccountSnapshot(data);
    accountState.dirty = false;
    accountState.saving = false;
    accountState.retry = 0;
    accountState.resyncing = false;
    if (accountState.saveTimer) {
      try { clearTimeout(accountState.saveTimer); } catch (e) { /* ignore */ }
      accountState.saveTimer = null;
    }
    if (accountState.retryTimer) {
      try { clearTimeout(accountState.retryTimer); } catch (e) { /* ignore */ }
      accountState.retryTimer = null;
    }
    refreshSettingsLinks();
    refreshSettingsPanel();
    maybeAutoAfterResync();
  }

  function resyncAccountState(conflictData) {
    if (accountState.resyncing) return;
    accountState.resyncing = true;
    accountState.saving = false;
    accountState.dirty = false;
    accountState.retry = 0;
    if (accountState.retryTimer) {
      try { clearTimeout(accountState.retryTimer); } catch (e) { /* ignore */ }
      accountState.retryTimer = null;
    }
    stopActiveForResync();
    /* 409 responses carry the current account snapshot directly. For 401
       (or an unreadable body) fetch a fresh snapshot without reloading the
       page, so user-entered form data and uploaded files stay untouched. */
    if (conflictData && conflictData.logged_in === true && conflictData.tour) {
      applyInPlaceResync(conflictData);
      return;
    }
    if (typeof W.fetch !== 'function') {
      applyInPlaceResync(conflictData || { logged_in: false });
      return;
    }
    W.fetch(ACCOUNT_STATE_URL, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Accept': 'application/json' }
    }).then(function (r) {
      if (!r || !r.ok) throw new Error('tour state');
      return r.json();
    }).then(function (d) {
      applyInPlaceResync(d);
    }).catch(function () {
      applyInPlaceResync(conflictData || { logged_in: false });
    });
  }

  function loadAccountState(cb) {
    if (!isTop()) {
      if (cb) { try { cb(); } catch (e) { /* ignore */ } }
      return;
    }
    if (accountState.loaded) {
      if (cb) { try { cb(); } catch (e) { /* ignore */ } }
      return;
    }
    if (cb) accountState.waiters.push(cb);
    if (accountState.loading) return;
    accountState.loading = true;
    var settled = false;
    var timer = null;
    function done(data) {
      if (settled) return;
      settled = true;
      if (timer) { try { clearTimeout(timer); } catch (e) { /* ignore */ } }
      finishAccountLoad(data);
    }
    timer = W.setTimeout(function () { done(null); }, 3500);
    try {
      if (typeof W.fetch !== 'function') {
        W.setTimeout(function () { done(null); }, 0);
        return;
      }
      W.fetch(ACCOUNT_STATE_URL, {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Accept': 'application/json' }
      }).then(function (r) {
        if (!r || !r.ok) throw new Error('tour state');
        return r.json();
      }).then(function (d) {
        done(d);
      }).catch(function () {
        done(null);
      });
    } catch (e) {
      done(null);
    }
  }

  function queueAccountSave() {
    if (!accountState.loggedIn) return;
    accountState.dirty = true;
    if (accountState.saving || accountState.saveTimer || accountState.retryTimer) return;
    accountState.saveTimer = W.setTimeout(function () {
      accountState.saveTimer = null;
      flushAccountSave();
    }, 0);
  }

  function flushAccountSave() {
    if (!accountState.loggedIn || !accountState.dirty || accountState.saving) return;
    accountState.dirty = false;
    accountState.saving = true;
    var uid = accountState.userId;
    var expectedRevision = accountState.revision;
    var payload = copyTourState(accountState.state);
    payload.expected_user_id = uid;
    payload.expected_revision = expectedRevision;
    function finish(ok, data) {
      accountState.saving = false;
      if (!accountState.loggedIn || accountState.userId !== uid) return;
      if (ok) {
        accountState.retry = 0;
        if (data && typeof data.revision === 'number') {
          accountState.revision = data.revision;
        }
        /* A newer local mutation happened while this request was in flight:
           never let the older response overwrite it. */
        if (!accountState.dirty && data && data.logged_in && data.tour) {
          accountState.state = copyTourState(data.tour);
        }
        if (accountState.dirty) {
          flushAccountSave();
        } else {
          refreshSettingsPanel();
        }
      } else {
        accountState.dirty = true;
        if (accountState.retry < 2) {
          accountState.retry += 1;
          accountState.retryTimer = W.setTimeout(function () {
            accountState.retryTimer = null;
            flushAccountSave();
          }, 1200 * accountState.retry);
        }
        refreshSettingsPanel();
      }
    }
    try {
      if (typeof W.fetch !== 'function') {
        finish(false);
        return;
      }
      W.fetch(ACCOUNT_STATE_URL, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify(payload),
        keepalive: true
      }).then(function (r) {
        if (r && (r.status === 401 || r.status === 409)) {
          return r.json().catch(function () { return null; }).then(function (d) {
            resyncAccountState(d);
            return null;
          });
        }
        if (!r || !r.ok) throw new Error('tour state save');
        return r.json();
      }).then(function (d) {
        if (d === null) return;
        finish(true, d);
      }).catch(function () {
        finish(false);
      });
    } catch (e) {
      finish(false);
    }
  }

  function isDone(id) {
    if (accountState.loggedIn) {
      return !!(accountState.state && accountState.state.done && accountState.state.done[id]);
    }
    try { return !!W.localStorage.getItem(doneKey(id)); } catch (e) { return false; }
  }

  function markDone(id) {
    if (accountState.loggedIn) {
      accountState.state.done[id] = String(Date.now());
      queueAccountSave();
      return;
    }
    try { W.localStorage.setItem(doneKey(id), String(Date.now())); } catch (e) { /* ignore */ }
  }

  function clearDone(id) {
    if (accountState.loggedIn) {
      if (accountState.state.done) delete accountState.state.done[id];
      queueAccountSave();
      return;
    }
    try { W.localStorage.removeItem(doneKey(id)); } catch (e) { /* ignore */ }
  }

  function isOptedOut() {
    if (accountState.loggedIn) return !!(accountState.state && accountState.state.optout);
    try { return W.localStorage.getItem(OPTOUT_KEY) === '1'; } catch (e) { return false; }
  }

  function setOptedOut(on) {
    if (accountState.loggedIn) {
      accountState.state.optout = !!on;
      queueAccountSave();
      return;
    }
    try {
      if (on) W.localStorage.setItem(OPTOUT_KEY, '1');
      else W.localStorage.removeItem(OPTOUT_KEY);
    } catch (e) { /* ignore */ }
  }

  function clearAllDone() {
    if (accountState.loggedIn) {
      accountState.state = newTourState();
      queueAccountSave();
      return;
    }
    try {
      var keys = [];
      for (var i = 0; i < W.localStorage.length; i++) {
        var k = W.localStorage.key(i);
        if (k && k.indexOf(DONE_PREFIX) === 0) keys.push(k);
      }
      for (var j = 0; j < keys.length; j++) W.localStorage.removeItem(keys[j]);
    } catch (e) { /* ignore */ }
  }

  function isSuppressed(id) {
    return isOptedOut() || isDone(id);
  }

  function emit(name, detail) {
    try { document.dispatchEvent(new CustomEvent(name, { detail: detail })); } catch (e) { /* old browsers */ }
  }

  function isVisible(el) {
    if (!el || !el.getBoundingClientRect || !el.isConnected) return false;
    var r;
    try { r = el.getBoundingClientRect(); } catch (e) { return false; }
    if (r.width < 2 || r.height < 2) return false;
    /* Elements parked completely outside the horizontal viewport (for example
       an off-canvas tax sidebar on phones) are not usable tour anchors. Keep
       vertically-below elements eligible: driver.js scrolls them into view. */
    var vw = (document.documentElement && document.documentElement.clientWidth) || W.innerWidth || 0;
    if (vw && (r.right <= 0 || r.left >= vw)) return false;
    var cs;
    try { cs = W.getComputedStyle(el); } catch (e) { return true; }
    if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
    return true;
  }

  /* First selector (or first of a selector list) that resolves to a visible element. */
  function findTarget(sel) {
    if (!sel) return null;
    var list = Object.prototype.toString.call(sel) === '[object Array]' ? sel : [sel];
    for (var i = 0; i < list.length; i++) {
      var el = null;
      try { el = document.querySelector(list[i]); } catch (e) { el = null; }
      if (el && isVisible(el)) return el;
    }
    return null;
  }

  function driverFactory() {
    var d = W.driver && W.driver.js && W.driver.js.driver;
    return typeof d === 'function' ? d : null;
  }

  function tourForPath(pathname) {
    var keys = Object.keys(TOURS);
    for (var i = 0; i < keys.length; i++) {
      var def = TOURS[keys[i]];
      if (def.route && def.route.test(pathname || '')) {
        def.id = keys[i];
        return def;
      }
    }
    return null;
  }

  /* ------------------------------------------------------------------ *
   *  Step building
   * ------------------------------------------------------------------ */
  function buildSteps(def) {
    var out = [];
    var list = def.steps || [];
    var total = list.length;
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      var el = null;
      if (s.el) {
        el = findTarget(s.el);
        if (!el) continue; /* anchor absent or hidden in this page state */
      }
      var pop = {
        title: pick(s.title),
        description: pick(s.body),
        side: s.side || 'bottom',
        align: s.align || 'start',
        showButtons: ['next', 'previous', 'close'],
        showProgress: total > 1,
        progressText: t('{{current}} / {{total}}', '第 {{current}} / {{total}} 步'),
        nextBtnText: t('Next →', '下一步 →'),
        prevBtnText: t('← Back', '← 上一步'),
        doneBtnText: t('Done', '完成'),
        closeBtnLabel: t('Close guide', '关闭引导'),
        popoverClass: 'pvdp-tour-pop'
      };
      var step = { popover: pop };
      if (el) step.element = el;
      out.push(step);
    }
    return out;
  }

  /* ------------------------------------------------------------------ *
   *  Run state + replay button
   * ------------------------------------------------------------------ */
  var active = { id: null, obj: null };
  var currentDef = null;
  var accountState = {
    loaded: false,
    loading: false,
    loggedIn: false,
    userId: '',
    state: { optout: false, done: {} },
    revision: 0,
    waiters: [],
    dirty: false,
    saving: false,
    retry: 0,
    saveTimer: null,
    retryTimer: null,
    resyncing: false
  };

  function syncButton() {
    if (!isTop() || !document.body) return;
    var btn = document.getElementById(BTN_ID);
    /* The old always-on replay pill is deliberately removed from the page:
       replay/reset lives in "Page guide settings" in the footer instead. */
    if (btn && btn.parentNode) btn.parentNode.removeChild(btn);
  }

  /* Keep the replay pill clear of the fixed cookie notice (which is wider
     than the pill on phones and injected after the tour boots). */
  function positionReplayButton() {
    if (!document.body || typeof document.getElementById !== 'function') return;
    var btn = document.getElementById(BTN_ID);
    if (!btn) return;
    var vh = W.innerHeight || (document.documentElement && document.documentElement.clientHeight) || 0;
    var note = document.getElementById('pvdb-cookie-notice');
    if (!note || !vh) { btn.style.bottom = ''; return; }
    var r = null;
    try { r = note.getBoundingClientRect(); } catch (e) { r = null; }
    var cs = null;
    try { cs = W.getComputedStyle ? W.getComputedStyle(note) : null; } catch (e) { cs = null; }
    var hidden = cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0');
    if (!r || r.height < 2 || r.top >= vh || hidden) { btn.style.bottom = ''; return; }
    var base = 86;
    try { if (W.matchMedia && W.matchMedia('(max-width: 640px)').matches) base = 78; } catch (e) { /* keep desktop base */ }
    btn.style.bottom = Math.max(base, Math.ceil(vh - r.top + 10)) + 'px';
  }

  function startTour(id, opts) {
    opts = opts || {};
    var factory = driverFactory();
    var def = TOURS[id];
    if (!factory || !def) return false;

    /* Never stack two guides; drop the previous instance without marking it. */
    if (active.obj) {
      var prev = active.obj;
      active.obj = null;
      active.id = null;
      try { prev.destroy(); } catch (e) { /* ignore */ }
    }

    var steps = buildSteps(def);
    if (!steps.length) return false;

    var reduce = prefersReducedMotion();
    var obj = factory({
      steps: steps,
      animate: !reduce,
      smoothScroll: !reduce,
      allowClose: true,
      allowScroll: true,
      overlayColor: '#0f2a3d',
      overlayOpacity: 0.58,
      stagePadding: 6,
      stageRadius: 12,
      popoverOffset: 10,
      skipMissingElement: true,
      waitForElement: 1500,
      onPopoverRender: function (popover) {
        try {
          popover.wrapper.setAttribute('data-i18n-skip', '');
          popover.wrapper.setAttribute('role', 'dialog');
          popover.wrapper.setAttribute('aria-label', pick(def.title) || 'Page guide');
          /* driver.js 1.14 lets a per-step nextBtnText win on the last step.
             Keep the wording honest: the final action is Done / 完成. */
          var progress = popover.wrapper.querySelector('.driver-popover-progress-text');
          var m = /(\d+)\s*\/\s*(\d+)/.exec((progress && progress.textContent) || '');
          if (m && popover.nextButton) {
            var last = Number(m[1]) === Number(m[2]);
            popover.nextButton.textContent = last ? t('Done', '完成') : t('Next →', '下一步 →');
          }
        } catch (e) { /* ignore */ }
      },
      onDestroyed: function (element, step, o) {
        var reason = (o && o.reason) || 'done';
        if (active.obj === obj) { active.obj = null; active.id = null; }
        try { document.body.classList.remove('pvdp-tour-running'); } catch (e) { /* ignore */ }
        /* Mouse clicks on Next can hover an SVG target right before the tour
           closes. Clear any readout armed while the tour masked it, so it
           cannot reappear after the overlay is gone. */
        try {
          var tips = document.querySelectorAll('.aptx-tip');
          for (var ti = 0; ti < tips.length; ti++) tips[ti].style.opacity = '0';
        } catch (e) { /* ignore */ }
        if (reason !== 'api' && reason !== 'replaced') {
          markDone(id);
          /* Done means "remember this tool". Escape / X / overlay click means
             "stop guiding me" and opts this browser out of future auto tours. */
          if (reason !== 'done') setOptedOut(true);
        }
        syncButton();
        refreshSettingsPanel();
        emit('pvdb:tour-end', { id: id, reason: reason });
      }
    });

    active.obj = obj;
    active.id = id;
    try { document.body.classList.add('pvdp-tour-running'); } catch (e) { /* ignore */ }
    try { obj.drive(); } catch (e) {
      active.obj = null;
      active.id = null;
      return false;
    }
    emit('pvdb:tour-start', { id: id, auto: !!opts.auto });
    return true;
  }

  function stopTour() {
    if (!active.obj) return;
    try { active.obj.destroy(); } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------------------ *
   *  Guide settings panel (footer entry, never an always-on floating pill)
   * ------------------------------------------------------------------ */
  function settingsLinkLabel() {
    return t('Page guide settings', '页面引导设置');
  }

  function refreshSettingsLinks() {
    try {
      var links = document.querySelectorAll('[data-pvdp-tour-settings]');
      for (var i = 0; i < links.length; i++) links[i].textContent = settingsLinkLabel();
    } catch (e) { /* ignore */ }
  }

  function isRenderedSettingsTrigger(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var r;
    try { r = el.getBoundingClientRect(); } catch (e) { return false; }
    if (r.width < 1 || r.height < 1) return false;
    try {
      var cs = W.getComputedStyle(el);
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
    } catch (e) { /* keep the geometric check */ }
    return true;
  }

  function bindSettingsTrigger(el) {
    if (!el || el.__pvdpSettingsBound) return;
    el.__pvdpSettingsBound = true;
    el.addEventListener('click', function (e) {
      if (e && e.preventDefault) e.preventDefault();
      openSettings();
    });
  }

  function visibleSettingsTrigger() {
    var links = [];
    try { links = document.querySelectorAll('[data-pvdp-tour-settings]'); } catch (e) { return null; }
    for (var i = 0; i < links.length; i++) {
      bindSettingsTrigger(links[i]);
      if (isRenderedSettingsTrigger(links[i])) return links[i];
    }
    return null;
  }

  function ensureSettingsLink() {
    if (!currentDef || !isTop() || typeof document.querySelectorAll !== 'function') return;
    refreshSettingsLinks();
    /* A tool can provide its own always-visible entry (WALRUS puts one in
       its top bar because the bottom action footer is hidden on landing).
       Bind it, and never duplicate the entry into a hidden/special footer. */
    if (visibleSettingsTrigger()) return;
    var footers;
    try { footers = document.querySelectorAll('footer, .pvdb-site-footer'); } catch (e) { return; }
    for (var i = 0; i < footers.length; i++) {
      var f = footers[i];
      if (!isRenderedSettingsTrigger(f)) continue;
      if (!f || (f.querySelector && f.querySelector('[data-pvdp-tour-settings]'))) continue;
      try {
        var wrap = document.createElement('span');
        wrap.className = 'pvdb-tour-settings-wrap';
        wrap.appendChild(document.createTextNode(' · '));
        var link = document.createElement('button');
        link.type = 'button';
        link.className = 'pvdb-tour-settings-link';
        link.setAttribute('data-pvdp-tour-settings', '');
        link.textContent = settingsLinkLabel();
        bindSettingsTrigger(link);
        wrap.appendChild(link);
        f.appendChild(wrap);
        if (isRenderedSettingsTrigger(link)) return;
      } catch (e) { /* ignore */ }
    }
  }

  function closeSettings() {
    var panel = document.getElementById(SETTINGS_ID);
    if (!panel) return;
    panel.hidden = true;
    panel.setAttribute('aria-hidden', 'true');
  }

  function refreshSettingsPanel() {
    var panel = document.getElementById(SETTINGS_ID);
    if (!panel) return;
    var title = panel.querySelector('#pvdp-tour-settings-title');
    var hint = panel.querySelector('#pvdp-tour-settings-hint');
    var autoLabel = panel.querySelector('#pvdp-tour-settings-auto-label');
    var auto = panel.querySelector('#pvdp-tour-settings-auto');
    var reset = panel.querySelector('#pvdp-tour-settings-reset');
    var replay = panel.querySelector('#pvdp-tour-settings-replay');
    var close = panel.querySelector('.pvdp-tour-settings-close');
    if (title) title.textContent = t('Page guide settings', '页面引导设置');
    if (hint) {
      if (isOptedOut()) {
        hint.textContent = accountState.loggedIn
          ? t('Guides are off because a guide was skipped. This preference is saved to your account; turn auto-show back on to reset and re-enable guides on every device.',
              '你曾跳过引导，当前已关闭自动引导。此设置保存在你的账号中；重新开启会重置并恢复全部设备上的页面引导。')
          : t('Guides are off because a guide was skipped. Turn auto-show back on to reset and re-enable all guides.',
              '你曾跳过引导，当前已关闭自动引导。重新开启会自动重置并恢复全部页面引导。');
      } else {
        hint.textContent = accountState.loggedIn
          ? t('Guides show once per analysis tool. Your completed tools and skip preference are saved to your account and follow you across browsers and devices.',
              '每个分析工具首次访问时显示一次引导；已完成和跳过记录保存在你的账号中，可在不同浏览器和设备间同步。')
          : t('Guides show once per analysis tool. Completed tools stay remembered in this browser.',
              '每个分析工具首次访问时显示一次引导；已完成状态会保存在当前浏览器。');
      }
    }
    if (autoLabel) autoLabel.textContent = t('Auto-show page guides', '自动显示页面引导');
    if (auto) auto.checked = !isOptedOut();
    if (reset) {
      reset.textContent = t('Reset & re-enable all guides', '重置并重新开启全部引导');
      reset.disabled = false;
    }
    if (replay) {
      replay.textContent = t('Replay this page', '重播本页引导');
      replay.disabled = !currentDef;
    }
    if (close) close.setAttribute('aria-label', t('Close', '关闭'));
  }

  function buildSettingsPanel() {
    var panel = document.getElementById(SETTINGS_ID);
    if (panel) return panel;
    if (!document.body) return null;
    panel = document.createElement('div');
    panel.id = SETTINGS_ID;
    panel.className = 'pvdp-tour-settings-backdrop';
    panel.hidden = true;
    panel.setAttribute('aria-hidden', 'true');
    panel.innerHTML =
      '<div class="pvdp-tour-settings-card" role="dialog" aria-modal="true" aria-labelledby="pvdp-tour-settings-title">' +
        '<button type="button" class="pvdp-tour-settings-close" aria-label="Close">×</button>' +
        '<h2 id="pvdp-tour-settings-title"></h2>' +
        '<p id="pvdp-tour-settings-hint" class="pvdp-tour-settings-hint"></p>' +
        '<label class="pvdp-tour-settings-row">' +
          '<input type="checkbox" id="pvdp-tour-settings-auto" />' +
          '<span id="pvdp-tour-settings-auto-label"></span>' +
        '</label>' +
        '<div class="pvdp-tour-settings-actions">' +
          '<button type="button" id="pvdp-tour-settings-reset" class="primary"></button>' +
          '<button type="button" id="pvdp-tour-settings-replay"></button>' +
        '</div>' +
      '</div>';
    panel.addEventListener('click', function (e) {
      if (e.target === panel) closeSettings();
    });
    panel.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeSettings();
      }
    });
    var closeBtn = panel.querySelector('.pvdp-tour-settings-close');
    if (closeBtn) closeBtn.addEventListener('click', closeSettings);
    var auto = panel.querySelector('#pvdp-tour-settings-auto');
    if (auto) auto.addEventListener('change', function () {
      var on = !!auto.checked;
      setOptedOut(!on);
      if (on) clearAllDone();
      if (!on && active.obj) stopTour();
      syncButton();
      refreshSettingsPanel();
    });
    var reset = panel.querySelector('#pvdp-tour-settings-reset');
    if (reset) reset.addEventListener('click', function () {
      setOptedOut(false);
      clearAllDone();
      refreshSettingsPanel();
      closeSettings();
      if (currentDef) startTour(currentDef.id, { auto: false });
    });
    var replay = panel.querySelector('#pvdp-tour-settings-replay');
    if (replay) replay.addEventListener('click', function () {
      if (!currentDef) return;
      clearDone(currentDef.id);
      refreshSettingsPanel();
      closeSettings();
      startTour(currentDef.id, { auto: false });
    });
    document.body.appendChild(panel);
    return panel;
  }

  function openSettings() {
    var panel = buildSettingsPanel();
    if (!panel) return;
    refreshSettingsPanel();
    panel.hidden = false;
    panel.setAttribute('aria-hidden', 'false');
    var closeBtn = panel.querySelector('.pvdp-tour-settings-close');
    if (closeBtn) { try { closeBtn.focus(); } catch (e) { /* ignore */ } }
    loadAccountState(function () { refreshSettingsPanel(); });
  }

  /* ------------------------------------------------------------------ *
   *  Boot
   * ------------------------------------------------------------------ */
  function waitFor(check, timeoutMs, done) {
    var t0 = Date.now();
    (function loop() {
      var ok = false;
      try { ok = !!check(); } catch (e) { ok = false; }
      if (ok) { done(true); return; }
      if (Date.now() - t0 >= timeoutMs) { done(false); return; }
      W.setTimeout(loop, POLL_MS);
    })();
  }

  function readyFor(def) {
    if (!def.ready) return true;
    try { return !!document.querySelector(def.ready); } catch (e) { return true; }
  }

  function boot() {
    if (!document.body) return;
    var def = tourForPath(W.location.pathname || '');
    if (!def) return;
    currentDef = def;
    ensureSettingsLink();
    W.setTimeout(ensureSettingsLink, 600);
    W.setTimeout(ensureSettingsLink, 1800);
    if (isTop()) loadAccountState(function () { ensureSettingsLink(); });

    waitFor(function () { return readyFor(def); }, READY_TIMEOUT_MS, function (ok) {
      if (!ok) return;
      if (isTop()) { syncButton(); ensureSettingsLink(); }
      if (!isTop()) return;
      /* Resolve account vs guest state before deciding to auto-open, so a
         signed-in user's skip/completion from another device wins. */
      loadAccountState(function () {
        if (isTop()) { syncButton(); ensureSettingsLink(); }
        if (!isTop() || isSuppressed(def.id)) return;
        if (typeof def.autoSkip === 'function') {
          try { if (def.autoSkip()) return; } catch (e) { /* fall through to auto-start */ }
        }
        W.setTimeout(function () {
          if (active.obj) return;
          if (!isTop() || isSuppressed(def.id)) return;
          if (document.visibilityState === 'hidden') return;
          startTour(def.id, { auto: true });
        }, AUTO_DELAY_MS);
      });
    });
  }

  document.addEventListener('pvdb:langchange', function () {
    syncButton();
    positionReplayButton();
    refreshSettingsLinks();
    refreshSettingsPanel();
  });
  if (typeof W.addEventListener === 'function') W.addEventListener('resize', positionReplayButton);
  if (W.MutationObserver && document.body) {
    try {
      new W.MutationObserver(function () {
        positionReplayButton();
        ensureSettingsLink();
      }).observe(document.body, {
        childList: true, attributes: true, attributeFilter: ['class', 'style', 'hidden']
      });
    } catch (e) { /* ignore */ }
  }
  W.setTimeout(positionReplayButton, 500);
  W.setTimeout(ensureSettingsLink, 700);
  W.setTimeout(ensureSettingsLink, 2000);

  W.PVDPTour = {
    version: '1.0.0',
    lang: lang,
    tours: function () { return Object.keys(TOURS); },
    start: function (id, opts) {
      var target = id || (currentDef && currentDef.id);
      if (!target || !TOURS[target]) return false;
      return startTour(target, opts || { auto: false });
    },
    stop: stopTour,
    isActive: function () { return !!active.obj; },
    isDone: isDone,
    isOptedOut: isOptedOut,
    accountMode: function () {
      return !accountState.loaded ? 'loading' : (accountState.loggedIn ? 'account' : 'guest');
    },
    optOut: function (on) {
      setOptedOut(!!on);
      if (on && active.obj) stopTour();
      syncButton();
      refreshSettingsPanel();
    },
    openSettings: openSettings,
    reset: function (id) {
      if (id) { clearDone(id); }
      else { clearAllDone(); setOptedOut(false); }
      syncButton();
      refreshSettingsPanel();
    },
    _buildSteps: buildSteps,
    _tours: TOURS
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
