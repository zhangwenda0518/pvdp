# -*- coding: utf-8 -*-
"""站点单一事实源：页面注册表 + 站点级常量。

被两个脚本共用：
  scripts/build_site_meta.py   —— 按 registry 注入/更新全站 head 规范块、
                                  生成 sitemap.xml 与 lib/site-version.js
  scripts/check_site_quality.py—— 质量门（head 完整性、内链解析、sitemap 一致性…）

改站点结构（新增页面 / 换域名 / 改描述）只改这一个文件，然后重跑
`python scripts/build_site_meta.py`，最后 `python scripts/check_site_quality.py` 验收。
"""
import io
import json
import os
import re

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS_ROOT = os.path.join(REPO_ROOT, "src/web/site")

# 部署源（当前为服务器 IP；申请域名后只改这一行并重跑 build_site_meta.py）
SITE_BASE = "https://plantvirusdb.top"
SITE_NAME = "Plant Virus Database Platform"
SITE_NAME_ZH = "植物病毒数据库平台"
GITHUB_URL = "https://github.com/zhangwenda0518/plant_virus_db_pipeline"
THEME_COLOR = "#1a5276"
DATA_VERSION_FILE = os.path.join(DOCS_ROOT, "data", "DATA_VERSION")


def data_version():
    """从 data/site/DATA_VERSION 取 VERSION= 值（如 2026-10-03），失败返回 None。"""
    try:
        with open(DATA_VERSION_FILE, encoding="utf-8") as f:
            m = re.search(r"^VERSION=(\S+)", f.read(), re.M)
            return m.group(1) if m else None
    except OSError:
        return None


# url=None 且 noindex=True 的页面（重定向存根、404）不进 sitemap、不加 canonical/og
PAGES = [
    dict(file="index.html", url="/", kind="hub", priority="1.0", changefreq="weekly",
         title_en="Plant Virus Database Platform", title_zh="植物病毒数据库平台",
         desc_en="Plant Virus Database Platform: plant virus sequences, taxonomy, hosts, vectors, symptoms, "
                 "structures, literature and AI research tools, aligned to ICTV MSL41.",
         desc_zh="植物病毒数据库平台：植物病毒参考序列、分类、宿主、媒介、症状、结构与文献，以及 AI 研究工具，"
                 "对照 ICTV MSL41 校准。"),

    dict(file="reference_index.html", url="/reference/", kind="dataset", priority="0.9", changefreq="monthly",
         title_en="Plant Virus Reference Database", title_zh="植物病毒参考数据库",
         desc_en="Plant virus reference catalogue: file inventory, counts, identifiers and scope; browse "
                 "segmented and non-segmented records, submit or download.",
         desc_zh="植物病毒参考目录：文件清单、计数、标识符与统计口径；浏览分节段与非节段记录、提交或下载。"),

    dict(file="full/index.html", url="/full/", kind="dataset", priority="0.9", changefreq="monthly",
         title_en="Plant Virus Full Database", title_zh="植物病毒完整数据库",
         desc_en="Full plant-virus metadata organised "
                 "as Dashboard, Sequences, Time, Geography and Host sections.",
         desc_zh="植物病毒元数据档案，"
                 "按 Dashboard、Sequences、时间、地理、宿主五个分区呈现。"),

    dict(file="full/sequences.html", url="/full/sequences.html", kind="page", priority="0.7", changefreq="monthly",
         title_en="Full DB Sequences", title_zh="完整库序列浏览",
         desc_en="Full GenBank plant-virus sequence browser (server-side paginated), searchable by "
                 "accession, virus, host or family, with a taxonomy sidebar.",
         desc_zh="全量 GenBank 植物病毒序列浏览（服务端分页），可按登录号、病毒、宿主或科检索，附分类树侧栏。"),

    dict(file="sequences.html", url="/reference/sequences.html", kind="page", priority="0.6", changefreq="monthly",
         title_en="Plant Virus Sequences", title_zh="植物病毒序列浏览",
         desc_en="Browse plant virus sequences: segmented and non-segmented records in one table, with "
                 "family, genus, host and regulation filters and entity cards.",
         desc_zh="植物病毒序列浏览：分节段与非节段记录合并呈现，支持科/属/宿主/监管筛选与实体卡片。"),


    dict(file="full/time.html", url="/full/time.html", kind="page", priority="0.6", changefreq="monthly",
         title_en="Full DB · Time", title_zh="完整库 · 时间分布",
         desc_en="Record-level time distribution of the full GenBank plant-virus layer, embedded from the "
                 "Virus Explorer time dimension.",
         desc_zh="完整 GenBank 植物病毒记录层的时间分布，嵌入 Virus Explorer 时间维度。"),

    dict(file="full/geography.html", url="/full/geography.html", kind="page", priority="0.6", changefreq="monthly",
         title_en="Full DB · Geography", title_zh="完整库 · 地理分布",
         desc_en="Record-level country/region distribution of the full GenBank plant-virus layer, embedded "
                 "from the Virus Explorer country dimension.",
         desc_zh="完整 GenBank 植物病毒记录层的地理分布，嵌入 Virus Explorer 国家维度。"),

    dict(file="full/host.html", url="/full/host.html", kind="page", priority="0.6", changefreq="monthly",
         title_en="Full DB · Host", title_zh="完整库 · 宿主分布",
         desc_en="Host-plant distribution of the full GenBank plant-virus layer, embedded from the Virus "
                 "Explorer host dimension.",
         desc_zh="完整 GenBank 植物病毒记录层的宿主植物分布，嵌入 Virus Explorer 宿主维度。"),

    dict(file="full/genome.html", url="/full/genome.html", kind="page", priority="0.5", changefreq="monthly",
         title_en="Full DB · Molecular type", title_zh="完整库 · 分子类型",
         desc_en="Molecular-type distribution of the full GenBank plant-virus layer, embedded from the Virus "
                 "Explorer genome dimension.",
         desc_zh="完整 GenBank 植物病毒记录层的分子类型分布，嵌入 Virus Explorer 基因组维度。"),

    dict(file="full/structure.html", url="/full/structure.html", kind="page", priority="0.5", changefreq="monthly",
         title_en="Full DB · Genome structure", title_zh="完整库 · 基因组结构",
         desc_en="Genome-structure distribution of the full GenBank plant-virus layer, embedded from the "
                 "Virus Explorer structure dimension.",
         desc_zh="完整 GenBank 植物病毒记录层的基因组结构分布，嵌入 Virus Explorer 结构维度。"),

    dict(file="submit.html", url="/submit.html", kind="page", priority="0.6", changefreq="monthly",
         title_en="Submit Data — Plant Virus DB", title_zh="提交数据 — 植物病毒数据库",
         desc_en="Submit plant-virus sequences, symptom photos, protein structures and detection primers; "
                 "every submission is reviewed before publication.",
         desc_zh="植物病毒数据统一提交入口：序列、症状照片、蛋白结构与检测引物；每条提交经管理员审核后发布。"),

    dict(file="download.html", url="/download.html", kind="page", priority="0.7", changefreq="monthly",
         title_en="Download — Plant Virus DB", title_zh="下载 — 植物病毒库",
         desc_en="Download PVDP datasets: reference sequences, genomes, proteins, primers, structures, "
                 "site snapshots, API documentation and agent skills.",
         desc_zh="下载 PVDP 数据：参考序列、基因组、蛋白、引物、蛋白结构、站点快照、API 文档与智能体技能。"),

    dict(file="photos.html", url="/photos/", kind="dataset", priority="0.8", changefreq="monthly",
         title_en="Plant Virus Symptom Photos", title_zh="植物病毒症状照片库",
         desc_en="Curated plant virus symptom photo gallery: photos from EPPO, DPV, Bugwood, Plantwise and "
                 "literature, filterable by host, symptom and tissue.",
         desc_zh="植物病毒症状照片库：来自 EPPO、DPV、Bugwood、Plantwise 与文献的照片，可按宿主、症状与部位筛选。"),

    dict(file="relations/index.html", url="/relations/", kind="dataset", priority="0.8", changefreq="monthly",
         title_en="Virus-Vector-Host Relations", title_zh="病毒-媒介-宿主关系",
         desc_en="Virus-vector-host relations: literature-backed vector and host tables, network and Sankey "
                 "views, host-plant tree and layer-specific counts.",
         desc_zh="病毒-媒介-宿主关系：文献支持的媒介与宿主表、网络与桑基视图、宿主植物树与分层计数。"),

    dict(file="eve/index.html", url="/eve/", kind="dataset", priority="0.8", changefreq="monthly",
         title_en="Plant EVE Landscape", title_zh="植物 EVE 全景",
         desc_en="Endogenous viral elements across 1,527 plant genomes and 284 host families: 150,136 loci "
                 "explored through eight linked interactive views.",
         desc_zh="植物内源性病毒元件全景：覆盖 1,527 个植物基因组、284 个宿主科的 150,136 个位点，八联动视角交互探索。"),

    dict(file="genes/index.html", url="/genes/", kind="dataset", priority="0.8", changefreq="monthly",
         title_en="Plant Immune Gene Atlas", title_zh="植物免疫基因图谱",
         desc_en="Plant immune gene atlas: RefPlantNLR 415 NLRs, 11,780 sRNA genes, 3,996 "
                 "ubiquitin-proteasome system genes and 83,166 miRNAs in one integrated resource.",
         desc_zh="植物免疫基因图谱：RefPlantNLR 415 个 NLR、11,780 个 sRNA 基因、3,996 个泛素-蛋白酶体基因与 83,166 个 miRNA。"),

    dict(file="genes/gene_browser.html", url="/genes/gene_browser.html", kind="page", priority="0.7", changefreq="monthly",
         title_en="Plant Immune & sRNA Gene Browser", title_zh="植物免疫与 sRNA 基因浏览器",
         desc_en="Interactive plant immune and sRNA gene browser: NLR, sRNA, ubiquitin-proteasome, miRNA and "
                 "antiviral panels with search, filters and downloads.",
         desc_zh="植物免疫与 sRNA 基因交互浏览器：NLR、sRNA、泛素-蛋白酶体、miRNA 与抗病毒基因面板，支持检索、筛选与下载。"),

    dict(file="genes/data/index.html", url="/genes/data/", kind="page", priority="0.4", changefreq="monthly",
         title_en="Plant Immune Gene Atlas — Statistics", title_zh="植物免疫基因图谱 — 统计",
         desc_en="Statistics for the plant immune gene atlas: per-panel counts, source breakdowns and build "
                 "metadata.",
         desc_zh="植物免疫基因图谱统计：各面板数量、来源构成与构建元数据。"),

    dict(file="phylo/index.html", url="/reference/phylo/", kind="dataset", priority="0.8", changefreq="monthly",
         title_en="Virus Phylogeny", title_zh="病毒进化关系",
         desc_en="Plant virus phylogeny: ICTV MSL41 taxonomy tree and official maximum-likelihood molecular "
                 "trees with branch lengths and support values.",
         desc_zh="植物病毒系统发育：ICTV MSL41 分类树与官方最大似然分子树，含真实枝长与支持度。"),

    dict(file="phylo/molecular/families/index.html", url="/reference/phylo/molecular/families/", kind="dataset",
         priority="0.5", changefreq="monthly",
         title_en="ICTV Molecular Trees — Families", title_zh="ICTV 分子树 — 按科索引",
         desc_en="ICTV molecular trees by family: 25 family tree cards with coverage annotations and "
                 "data-quality flags.",
         desc_zh="ICTV 分子树按科索引：25 张科级树卡片，含覆盖口径标注与数据质量标记。"),

    # 重定向存根：noindex，不进 sitemap / canonical / og
    dict(file="phylo/molecular/index.html", url=None, kind="stub", priority=None, changefreq=None,
         noindex=True,
         title_en="Redirecting to Molecular Trees", title_zh="正在跳转至分子树",
         desc_en=None, desc_zh=None),

    dict(file="qpd/index.html", url="/qpd/", kind="dataset", priority="0.7", changefreq="monthly",
         title_en="QPD Benchmark — Quarantine Pest Database Comparison", title_zh="QPD 对照 — 检疫害虫数据库基准",
         desc_en="QPD-derived quarantine benchmark: virus and viroid taxa, country regulation files, source "
                 "index, QPD methodology and official-source links.",
         desc_zh="基于 QPD 的检疫基准：病毒与类病毒分类单元、国家法规文件、来源索引、QPD 方法与官方来源链接。"),

    dict(file="country/index.html", url="/country/", kind="dataset", priority="0.6", changefreq="monthly",
         title_en="Country View — Virus Regulations & Reports", title_zh="国家视图 — 病毒法规与报告",
         desc_en="Country-level quarantine status, reported viruses and recent outbreak-context reports for "
                 "one country, plus an all-country coverage matrix.",
         desc_zh="按国家查看官方植物病毒检疫状态、报告病毒与近期疫情背景报告，并附各国覆盖矩阵。"),

    dict(file="alerts/index.html", url="/alerts/", kind="dataset", priority="0.8", changefreq="daily",
         title_en="Outbreak Events — Reports, Alerts and SPS Notifications", title_zh="疫情事件 — 报告、警报与 SPS 通报",
         desc_en="Plant virus outbreak reports from IPPC, EPPO, EFSA, ProMED and official notifications, "
                 "linked to viruses, hosts and countries; reports, not risk scores.",
         desc_zh="来自 IPPC、EPPO、EFSA、ProMED 与官方通报的植物病毒疫情事件，关联病毒、宿主和国家；是官方报告而非风险评分。"),

    dict(file="regulatory/index.html", url="/regulatory/", kind="dataset", priority="0.8", changefreq="weekly",
         title_en="Quarantine Status — National Quarantine Lists by Jurisdiction", title_zh="检疫状态 — 各辖区检疫名录",
         desc_en="National plant-virus quarantine status curated from official legal texts and programme "
                 "documents, with jurisdiction sources and official-mirror links.",
         desc_zh="依据官方法律与项目文本整理的国家植物病毒检疫状态名录，附司法辖区来源与官方镜像链接。"),

    dict(file="compare/index.html", url="/compare/", kind="dataset", priority="0.7", changefreq="monthly",
         title_en="Coverage Comparison", title_zh="覆盖比较",
         desc_en="Compare coverage profiles of two virus groups: family-by-dimension heatmap, group A/B "
                 "table and ranked gap species linking to source records.",
         desc_zh="比较两个病毒组的覆盖概况：科级覆盖热图、A/B 对比表与可跳转到源记录的缺口物种排序。"),

    dict(file="statistics/coverage/index.html", url="/statistics/coverage/", kind="dataset", priority="0.8", changefreq="monthly",
         title_en="Data Coverage Matrix", title_zh="数据覆盖矩阵",
         desc_en="Per-species coverage matrix across sequence, complete genome, host, vector, primer, "
                 "structure, photo, symptom, DPV and literature dimensions, with gap counts.",
         desc_zh="逐物种覆盖矩阵：序列、完整基因组、宿主、媒介、引物、结构、照片、症状、DPV 与文献等维度，含缺口统计。"),

    dict(file="evidence/index.html", url="/evidence/", kind="dataset", priority="0.8", changefreq="weekly",
         title_en="Evidence Beta — Source-Linked Candidate Records", title_zh="证据库（测试版）— 来源可溯源的候选记录",
         desc_en="Evidence browser (beta): literature- and datasheet-extracted candidate records with quotes, "
                 "source links, consistency checks and audit flags.",
         desc_zh="证据浏览器（测试版）：从文献与数据表提取的候选证据，附原文引文、来源链接与自动一致性检查。"),

    dict(file="resources.html", url="/resources.html", kind="page", priority="0.6", changefreq="monthly",
         title_en="Supplementary Resources", title_zh="补充资源",
         desc_en="Curated 100+ public plant virology databases and tools: sequences, taxonomy, hosts, vectors, "
                 "metagenomics, primers, structures and literature.",
         desc_zh="精选 100+ 植物病毒学公开数据库与工具：序列、分类、宿主、媒介、宏基因组、引物、结构与文献。"),

    dict(file="help/index.html", url="/help/", kind="help", priority="0.6", changefreq="monthly",
         title_en="Help & Documentation", title_zh="帮助与文档",
         desc_en="PVDP help centre: quick-start tutorial, module guides, parameter wiki, output formats, "
                 "implementation, API, MCP and citation, plus the merged methods section.",
         desc_zh="PVDP 帮助中心：快速入门、模块指南、参数百科、输出格式、实现细节、API、MCP 与引用，以及方法说明。"),

    dict(file="help/reference.html", url="/help/reference.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="Reference DB Help", title_zh="参考数据库帮助",
         desc_en="Reference database help: dashboard, segmented and non-segmented browsers, search, submission "
                 "and download workflows.",
         desc_zh="参考数据库帮助：仪表盘、分节段/非分节段浏览、检索、提交与下载流程。"),

    dict(file="help/photos.html", url="/help/photos.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="Symptom Gallery Help", title_zh="症状图库帮助",
         desc_en="Symptom photo gallery help: gallery, dashboard and table views, filters and image provenance.",
         desc_zh="症状照片库帮助：画廊/仪表盘/表格三视图、筛选器与图片来源。"),

    dict(file="help/relations.html", url="/help/relations.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="Relations Help", title_zh="关系库帮助",
         desc_en="Virus-vector-host relations help: table evidence columns and network reading guide.",
         desc_zh="病毒-媒介-宿主关系帮助：证据列解读、桑基图与网络视图阅读指南。"),

    dict(file="help/eve.html", url="/help/eve.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="Plant EVE Landscape Help", title_zh="植物 EVE 全景帮助",
         desc_en="Plant EVE landscape help: the eight linked views and how loci were called.",
         desc_zh="植物 EVE 全景帮助：八个联动视角与位点鉴定方法。"),

    dict(file="help/genes.html", url="/help/genes.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="Immune Gene Atlas Help", title_zh="免疫基因图谱帮助",
         desc_en="Plant immune gene atlas help: NLR, sRNA, UPS, miRNA panels and data sources.",
         desc_zh="植物免疫基因图谱帮助：NLR、sRNA、泛素-蛋白酶体、miRNA 面板与数据来源。"),

    dict(file="help/explorer.html", url="/help/explorer.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="Virus Explorer Help", title_zh="病毒浏览器帮助",
         desc_en="Virus Explorer help: 5D linked filtering, timeline, map, genome viewer and virus profiles.",
         desc_zh="病毒浏览器帮助：5D 联动筛选、时间轴、地图、基因组查看器与病毒档案。"),

    dict(file="help/identify.html", url="/help/identify.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="Identify Help", title_zh="宏基因组分类帮助",
         desc_en="Identify help: contig upload, taxonomy assignment and validation outputs.",
         desc_zh="宏基因组分类帮助：contig 上传、物种注释与验证输出。"),

    dict(file="help/pamirdb.html", url="/help/pamirdb.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="PV-miRNA Help", title_zh="PV-miRNA 帮助",
         desc_en="PV-miRNA help: pre-computed virus miRNA target predictions and how to read the workbench.",
         desc_zh="PV-miRNA 帮助：预计算的病毒 miRNA 靶标预测与工作台读法。"),

    dict(file="help/phylo.html", url="/help/phylo.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="Virus Phylogeny Help", title_zh="病毒进化帮助",
         desc_en="Virus phylogeny help: taxonomy tree vs molecular trees, layouts and parameter meanings.",
         desc_zh="病毒进化帮助：分类树与分子树的差异、布局与参数含义。"),

    dict(file="help/primers.html", url="/help/primers.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="Detection Primers Help", title_zh="检测引物帮助",
         desc_en="Detection primers help: search, ratings, specificity fields and REST API usage.",
         desc_zh="检测引物帮助：检索、评级、特异性字段与 REST API 用法。"),

    dict(file="help/resources.html", url="/help/resources.html", kind="help", priority="0.3", changefreq="monthly",
         title_en="Supplementary Resources Help", title_zh="补充资源帮助",
         desc_en="Supplementary resources help: how the 100+ entries are organized and curated.",
         desc_zh="补充资源帮助：100+ 条目的组织方式与遴选标准。"),

    dict(file="help/knowledge.html", url="/help/knowledge.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="Knowledge RAG Help", title_zh="知识库问答帮助",
         desc_en="Knowledge RAG help: asking questions, source attribution and answer limitations.",
         desc_zh="知识库问答帮助：提问方式、来源引用与答案边界。"),

    dict(file="help/literature.html", url="/help/literature.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="Literature Tracker Help", title_zh="文献追踪帮助",
         desc_en="Literature tracker help: categories, AI summaries and weekly update mechanism.",
         desc_zh="文献追踪帮助：分类体系、AI 摘要与每周更新机制。"),

    dict(file="help/onekp.html", url="/help/onekp.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="1KP Virome Help", title_zh="1KP 病毒组帮助",
         desc_en="1KP virome help: sample browser, detection confidence tiers and analysis views.",
         desc_zh="1KP 病毒组帮助：样本浏览、检出置信分级与分析视图。"),

    dict(file="help/uniprot3d.html", url="/help/uniprot3d.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="UniProt Structure Atlas Help", title_zh="UniProt 结构图谱帮助",
         desc_en="UniProt structure atlas help: reconciliation dashboard, coverage and gap tiers.",
         desc_zh="UniProt 结构图谱帮助：对账仪表盘、覆盖与缺口分层。"),

    dict(file="help/vector.html", url="/help/vector.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="Vector-Host DB Help", title_zh="媒介-宿主库帮助",
         desc_en="Vector-host database help: vector groups, evidence and host range views.",
         desc_zh="媒介-宿主数据库帮助：媒介类群、证据与宿主范围视图。"),

    dict(file="help/fold.html", url="/help/fold.html", kind="help", priority="0.3", changefreq="monthly",
         title_en="Batch Folding Queue Help", title_zh="批量折叠队列帮助",
         desc_en="Batch folding queue help: submitting jobs and reading queue states.",
         desc_zh="批量折叠队列帮助：任务提交与队列状态解读。"),

    # ---- 2026-12-17: Analyze workbench / result lookup / examples / statistics / help four sections ----
    dict(file="analyze/index.html", url="/analyze/", kind="page", priority="0.9", changefreq="weekly",
         title_en="PVDP Analysis Workbench — Plant Virus Database Platform", title_zh="PVDP 分析工作台 — 植物病毒数据库平台",
         desc_en="Analysis workbench: enter FASTA sequences, choose a workflow or tool, set parameters and "
                 "submit; includes the plant-virus end-to-end workflow.",
         desc_zh="分析工作台：输入 FASTA 序列，选择流程或工具，设置参数并提交；包含植物病毒全流程分析。"),


    dict(file="examples/index.html", url="/examples/", kind="page", priority="0.7", changefreq="monthly",
         title_en="Worked Example — end_to_end Output — PVDP", title_zh="示例输出 — end_to_end — PVDP",
         desc_en="Worked end-to-end output for Tobacco mosaic virus (NC_001367.1): classification, ORF "
                 "annotation, hosts, vectors, symptoms, structures and downloadable files.",
         desc_zh="烟草花叶病毒（NC_001367.1）全流程示例输出：分类、ORF 注释、宿主、媒介、症状、结构及可下载文件。"),

    dict(file="statistics/index.html", url="/statistics/", kind="page", priority="0.6", changefreq="weekly",
         title_en="Statistics — PVDP", title_zh="统计 — 植物病毒数据库",
         desc_en="PVDP statistics: file and index counts, retained jobs, page views and estimated unique visitors. Each source has its own reporting period.",
         desc_zh="PVDP 统计：文件与索引规模、留存任务、页面浏览量和估算独立访客数。各来源的统计时间范围独立。"),

    dict(file="help/parameter-wiki.html", url="/help/parameter-wiki.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="Parameter Wiki — PVDP", title_zh="参数 Wiki — PVDP",
         desc_en="Parameter reference generated from analysis_tools.json: defaults, ranges, options, help "
                 "text and advanced flags for every analysis tool.",
         desc_zh="由 analysis_tools.json 生成的参数参考：每项分析工具的默认值、取值范围、选项、说明与高级参数。"),

    dict(file="help/output-formats.html", url="/help/output-formats.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="Output Formats — PVDP", title_zh="输出格式 — PVDP",
         desc_en="Output format reference for analysis tools and the end-to-end workflow: directories, "
                 "summary.tsv columns, manifest.json and uncertainty handling.",
         desc_zh="分析工具与全流程的输出格式参考：目录结构、summary.tsv 列、manifest.json 与不确定性处理。"),

    dict(file="help/api-tools.html", url="/help/api-tools.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="API & Tool Endpoints — PVDP", title_zh="API 与工具端点 — PVDP",
         desc_en="Generated reference and curl examples for analysis tool endpoints and submit modes, derived from data/site/analysis_tools.json.",
         desc_zh="由 data/site/analysis_tools.json 生成的分析工具端点与提交方式参考及 curl 示例。"),

    dict(file="help/implementation.html", url="/help/implementation.html", kind="help", priority="0.5", changefreq="monthly",
         title_en="Implementation & Architecture — PVDP", title_zh="实现与架构 — PVDP",
         desc_en="How PVDP works end to end: data pipeline, web architecture, nginx routing, API gateway, "
                 "job services, schemas and reproducibility notes.",
         desc_zh="PVDP 端到端实现：数据流水线、Web 架构、nginx 路由、API 网关、任务服务、数据模式与可复现性说明。"),

    # ---- 2026-12-20: Overview entry hubs / Virus Explorer / Agent / Virus Profile ----
    dict(file="overview/sequences/index.html", url="/overview/sequences/", kind="page", priority="0.6", changefreq="monthly",
         title_en="Sequences & Structures · Overview — PVDP", title_zh="序列与结构 · 概览 — PVDP",
         desc_en="Choose a reference set or explore the full archive, then browse proteins, 3D structures, RNA secondary structures and detection primers.",
         desc_zh="选择参考库或完整档案库，也可直接浏览参考蛋白、3D 结构、RNA 二级结构、检测引物与序列归档。"),
    dict(file="overview/knowledge/index.html", url="/overview/knowledge/", kind="page", priority="0.6", changefreq="monthly",
         title_en="Viruses & Knowledge · Overview — PVDP", title_zh="病毒与知识 · 概览 — PVDP",
         desc_en="Explore the virus catalogue, open a virus profile, follow taxonomy and phylogeny or look up the literature and evidence behind a finding.",
         desc_zh="从病毒目录、单个病毒档案、分类与系统发育，或文献与证据记录开始探索。"),
    dict(file="overview/diseases/index.html", url="/overview/diseases/", kind="page", priority="0.6", changefreq="monthly",
         title_en="Diseases & Control · Overview — PVDP", title_zh="病害与防控 · 概览 — PVDP",
         desc_en="Browse disease descriptions, symptom photographs, published outbreak reports, host-vector relations and quarantine or control references.",
         desc_zh="查阅病害描述、症状照片、公开疫情通报、宿主-媒介关系、检疫法规与防控参考资料。"),

    dict(file="explore/index.html", url="/explore/", kind="page", priority="0.8", changefreq="monthly",
         title_en="Virus Explorer · PVDP", title_zh="病毒浏览器 · PVDP",
         desc_en="Virus Explorer: browse plant viruses by taxonomy, genome structure, molecular type, time, "
                 "country, host, symptom, vector, transmission, control and quarantine.",
         desc_zh="病毒浏览器：按分类、基因组结构、分子类型、时间、国家、宿主、症状、媒介、传播、防控与检疫浏览植物病毒。"),
    dict(file="explore/control/index.html", url="/explore/control/", kind="page", priority="0.6", changefreq="monthly",
         title_en="Control & regulation · Virus Explorer · PVDP", title_zh="管控方式 · 病毒浏览器 · PVDP",
         desc_en="Curated control strategies and quarantine/regulatory status for plant viruses.",
         desc_zh="精选防控策略与检疫/监管状态。"),
    dict(file="explore/countries/index.html", url="/explore/countries/", kind="page", priority="0.6", changefreq="monthly",
         title_en="Country / region · Virus Explorer · PVDP", title_zh="国家 / 地区 · 病毒浏览器 · PVDP",
         desc_en="Number of unique viruses associated with each country in the database; drill down to national quarantine status and reported viruses.",
         desc_zh="每个国家/地区在库中关联的独立病毒数；可下钻到该国的检疫状态与报道病毒。"),
    dict(file="explore/genome/index.html", url="/explore/genome/", kind="page", priority="0.6", changefreq="monthly",
         title_en="Molecular type · Virus Explorer · PVDP", title_zh="分子类型 · 病毒浏览器 · PVDP",
         desc_en="Virus species grouped by genome molecule type (dsDNA, ssDNA, dsRNA, ssRNA(+/-), reverse-transcribing).",
         desc_zh="按基因组分子类型分组（dsDNA、ssDNA、dsRNA、ssRNA(+/-)、逆转录等）。"),
    dict(file="explore/hosts/index.html", url="/explore/hosts/", kind="page", priority="0.6", changefreq="monthly",
         title_en="Host plant · Virus Explorer · PVDP", title_zh="宿主植物 · 病毒浏览器 · PVDP",
         desc_en="Hosts recorded for at least one virus, ranked by associated viruses; switch between species, genus, family and order.",
         desc_zh="至少关联一种病毒的宿主，按关联病毒数排序；可切换物种 / 属 / 科 / 目。"),
    dict(file="explore/quarantine/index.html", url="/explore/quarantine/", kind="page", priority="0.6", changefreq="monthly",
         title_en="Quarantine viruses · Virus Explorer · PVDP", title_zh="检疫病毒 · 病毒浏览器 · PVDP",
         desc_en="Virus species listed under quarantine or official control measures, ranked by jurisdiction "
                 "count; each row links the statuses and source notices behind it.",
         desc_zh="列入检疫或官方控制措施的病毒物种，按司法辖区数量排序；每行链接到状态与来源通知。"),
    dict(file="explore/structure/index.html", url="/explore/structure/", kind="page", priority="0.6", changefreq="monthly",
         title_en="Genome structure · Virus Explorer · PVDP", title_zh="节段 / 非节段 · 病毒浏览器 · PVDP",
         desc_en="Segmented versus non-segmented genomes, based on GenBank segment annotations; records without a segment annotation are counted as non-segmented.",
         desc_zh="按 GenBank 节段注释区分节段/非节段基因组；缺少节段标注的记录按非节段计。"),
    dict(file="explore/symptoms/index.html", url="/explore/symptoms/", kind="page", priority="0.6", changefreq="monthly",
         title_en="Symptom · Virus Explorer · PVDP", title_zh="症状 · 病毒浏览器 · PVDP",
         desc_en="Field symptoms linked to candidate viruses from DPV / EPPO / literature and figure captions; the host + symptom differential is integrated on this page.",
         desc_zh="田间症状关联的候选病毒，证据来自 DPV / EPPO / 文献与图注；宿主 + 症状鉴别工具已整合在本页。"),
    dict(file="explore/taxonomy/index.html", url="/explore/taxonomy/", kind="page", priority="0.6", changefreq="monthly",
         title_en="Family & genus · Virus Explorer · PVDP", title_zh="病毒科 / 属 · 病毒浏览器 · PVDP",
         desc_en="ICTV plant-virus families and genera with species and GenBank record counts; link through to the /taxa/ knowledge pages.",
         desc_zh="ICTV 植物病毒科/属及其物种数与 GenBank 记录数；可进入 /taxa/ 知识页。"),
    dict(file="explore/time/index.html", url="/explore/time/", kind="page", priority="0.6", changefreq="monthly",
         title_en="Time period · Virus Explorer · PVDP", title_zh="时间段 · 病毒浏览器 · PVDP",
         desc_en="Records and first records of species by collection year, using the public release year when the collection year is missing.",
         desc_zh="按采集年份统计记录数和库内首次记录物种数。缺少采集年份时使用公开发布年份。"),
    dict(file="explore/transmission/index.html", url="/explore/transmission/", kind="page", priority="0.6", changefreq="monthly",
         title_en="Transmission mode · Virus Explorer · PVDP", title_zh="传播方式 · 病毒浏览器 · PVDP",
         desc_en="Biological vector transmission, seed/propagation material, mechanical and environmental routes.",
         desc_zh="生物媒介传播、种子/繁殖材料、机械与环境传播等途径。"),
    dict(file="explore/vectors/index.html", url="/explore/vectors/", kind="page", priority="0.6", changefreq="monthly",
         title_en="Vector · Virus Explorer · PVDP", title_zh="媒介 · 病毒浏览器 · PVDP",
         desc_en="Arthropod, nematode and fungal vectors with the number of viruses they transmit.",
         desc_zh="节肢动物、线虫与真菌媒介，以及各自传播的病毒数。"),

    dict(file="agent/index.html", url="/agent/", kind="page", priority="0.7", changefreq="monthly",
         title_en="Agent Workspace — PVDP", title_zh="智能体工作区 — PVDP",
         desc_en="Standalone PVDP Agent workspace: projects, recipes, conversations, per-user history, MCP skills, analysis tools and database research.",
         desc_zh="独立的 PVDP 智能体工作区：项目、配方、对话、按用户保存的历史记录、MCP 技能、分析工具与数据库检索。"),

    dict(file="viruspage/index.html", url="/viruspage/", kind="page", priority="0.8", changefreq="monthly",
         sitemap_exclude=True,
         title_en="Virus Profile — PVDP", title_zh="病毒全档 — PVDP",
         desc_en="Six modules per plant virus profile: overview, sequence, distribution, dossier, regulation and control.",
         desc_zh="每条植物病毒档案包含六个模块：总览、序列、地理分布、档案、监管与防治。"),
    dict(file="viruspage/sequence.html", url="/viruspage/sequence.html", kind="page", priority="0.6", changefreq="monthly",
         sitemap_exclude=True,
         title_en="Sequence — PVDP", title_zh="序列 — PVDP",
         desc_en="Reference sequences, GenBank CDS/PEP structure, RNA secondary structure, protein structures, GenBank distribution and variation for one plant virus.",
         desc_zh="单条植物病毒的参考序列、GenBank CDS/PEP 结构、RNA 二级结构、蛋白结构、GenBank 分布与变异。"),
    dict(file="viruspage/distribution.html", url="/viruspage/distribution.html", kind="page", priority="0.6", changefreq="monthly",
         sitemap_exclude=True,
         title_en="Distribution — PVDP", title_zh="地理分布 — PVDP",
         desc_en="Collection map, annual counts, country rankings and metadata coverage for a single virus profile.",
         desc_zh="单个病毒档案的采集地图、年度计数、国家排名与元数据覆盖率。"),
    dict(file="viruspage/dossier.html", url="/viruspage/dossier.html", kind="page", priority="0.6", changefreq="monthly",
         sitemap_exclude=True,
         title_en="Dossier — PVDP", title_zh="档案 — PVDP",
         desc_en="Diseases, transmission, vectors, hosts, symptoms and symptom photos for one plant virus.",
         desc_zh="单条植物病毒的病害、传播、媒介、宿主、症状与症状照片。"),
    dict(file="viruspage/regulation.html", url="/viruspage/regulation.html", kind="page", priority="0.6", changefreq="monthly",
         sitemap_exclude=True,
         title_en="Regulation — PVDP", title_zh="监管 — PVDP",
         desc_en="Country regulatory status, national regulation mentions, quarantine and outbreak reports for one plant virus.",
         desc_zh="单条植物病毒的国家监管状态、国家法规提及、检疫与疫情通报。"),
    dict(file="viruspage/control.html", url="/viruspage/control.html", kind="page", priority="0.6", changefreq="monthly",
         sitemap_exclude=True,
         title_en="Control — PVDP", title_zh="防治 — PVDP",
         desc_en="Control measures, host resistance and RNAi genes, antiviral compounds, inducers, primers and LAMP sets for one plant virus.",
         desc_zh="单条植物病毒的防治措施、宿主抗性与 RNAi 基因、抗病毒化合物、诱导剂、引物与 LAMP 组合。"),
    dict(file="viruspage/methods.html", url="/viruspage/methods.html", kind="page", priority="0.5", changefreq="monthly",
         sitemap_exclude=True,
         title_en="Methods, Data Provenance & Limits — Virus Profile | PVDP", title_zh="方法、数据来源与边界 — 病毒全档 | PVDP",
         desc_en="How Virus Profile pages are built: entity model, sequence and RNA layers, variation, "
                 "host/vector evidence, regulation, control, AI summaries and limitations.",
         desc_zh="病毒全档页面的构建方法：实体模型、序列与 RNA 层、变异、宿主/媒介证据、监管、防治、AI 摘要与局限。"),

    # ---- 2026-12-20: remaining Help pages ----
    dict(file="help/api.html", url="/help/api.html", kind="help", priority="0.5", changefreq="monthly",
         title_en="PVDP Developers · REST API, OpenAPI, MCP & Skills", title_zh="PVDP 开发者 · REST API、OpenAPI、MCP 与技能",
         desc_en="PVDP developer documentation for the REST API, OpenAPI schema, MCP connector and agent skills.",
         desc_zh="PVDP 开发者文档：REST API、OpenAPI 规范、MCP 连接器与智能体技能。"),
    dict(file="help/mcp.html", url="/help/mcp.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="Hosted MCP · PVDP Agent Access", title_zh="托管 MCP · PVDP 智能体接入",
         desc_en="Connect an AI agent to PVDP via the hosted Streamable-HTTP MCP server: personal tokens, "
                 "tool catalogue, error and quota contract, local analysis planning.",
         desc_zh="通过托管 Streamable-HTTP MCP 服务器将 AI 智能体连接到植物病毒数据库平台：个人令牌、工具目录、错误与配额约定、本地分析规划。"),
    dict(file="help/orfann.html", url="/help/orfann.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="ORF & Protein Annotation Help", title_zh="ORF 预测与蛋白注释帮助",
         desc_en="ORF prediction and protein annotation help: six-frame ORF calling, reference-library annotation, evidence tiers, job tokens and the HTTP API.",
         desc_zh="ORF 预测与蛋白功能注释帮助：六框 ORF 识别、参考库注释、证据分层、任务令牌与 HTTP API。"),
    dict(file="help/qa-study.html", url="/help/qa-study.html", kind="help", priority="0.3", changefreq="monthly",
         title_en="Paired evaluation of 594 answers · PVDP", title_zh="594 题问答配对评测 · PVDP",
         desc_en="Paired evaluation of 594 archived questions comparing answer full-credit rates and citation-anchor matches between two configurations, with exact McNemar tests.",
         desc_zh="对 594 道归档题目的配对评测，比较两种配置的满分率与引用锚点命中率，并给出精确 McNemar 检验结果。"),
    dict(file="help/releases.html", url="/help/releases.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="Updates and counting rules · PVDP", title_zh="更新历史与统计口径 · PVDP",
         desc_en="Maintenance history, counting rules, download fields and usage notes for Plant Virus Database Platform datasets and services.",
         desc_zh="植物病毒数据库平台的数据与服务维护记录、统计口径、下载字段与使用说明。"),
    dict(file="help/saved-result.html", url="/help/saved-result.html", kind="help", priority="0.3", changefreq="monthly",
         title_en="Download catalogue check · PVDP", title_zh="下载清单核查结果 · PVDP",
         desc_en="Saved metadata report for a completed check of 64 public resource cards and 84 file links in the download catalogue; no upload or account required.",
         desc_zh="已保存的下载清单核查元数据报告：覆盖 64 张公开资源卡与 84 个文件链接，无需上传或登录。"),
    dict(file="help/taxablast.html", url="/help/taxablast.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="Virus Classified (TaxaBLAST) — Help", title_zh="序列分类（TaxaBLAST）— 帮助",
         desc_en="TaxaBLAST help: FASTA input, search types, result interpretation, lineage and Task Center workflow.",
         desc_zh="TaxaBLAST 帮助：FASTA 输入、检索类型、结果解读、谱系与任务中心流程。"),
    dict(file="help/virus-profile.html", url="/help/virus-profile.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="Virus Profiles Help", title_zh="病毒档案帮助",
         desc_en="Virus Profiles help: six linked modules, stable entity URLs, counts, evidence boundaries and the query/filter workflow.",
         desc_zh="病毒档案帮助：六个联动模块、稳定的实体 URL、计数口径、证据边界与查询/筛选流程。"),
    dict(file="help/virus-structure.html", url="/help/virus-structure.html", kind="help", priority="0.4", changefreq="monthly",
         title_en="Virus Structure — Methods & Scope", title_zh="病毒结构预测 — 方法与边界",
         desc_en="Virus Structure methods and scope: ScanFold 2.0 RNA secondary-structure scanning, "
                 "RCSB/MODELLER homology modelling, DOPE assessment, parameters and limits.",
         desc_zh="病毒结构预测方法与范围：ScanFold 2.0 RNA 二级结构扫描、RCSB/MODELLER 蛋白同源建模、DOPE 评估、参数范围与局限。"),
    dict(file="help/agent-privacy.html", url="/help/agent-privacy.html", kind="help", priority="0.3", changefreq="monthly",
         title_en="AI and agent privacy · PVDP", title_zh="AI 与智能体隐私说明 · PVDP",
         desc_en="Scope of data handling for the PVDP assistant, API, local and hosted MCP services and agent skills, including what leaves the device and retention boundaries.",
         desc_zh="PVDP 助手、API、本地及托管 MCP 服务和智能体技能的数据处理范围，包括哪些信息离开设备与保留边界。"),
    dict(file="help/literature-check.html", url="/help/literature-check.html", kind="help", priority="0.3", changefreq="monthly",
         title_en="Publication year check · PVDP", title_zh="文献发表年份核对 · PVDP",
         desc_en="Compare catalogue, indexed, online and print years in 200 sampled literature records, or check a local TSV file in your browser.",
         desc_zh="对比 200 条抽样文献记录中的目录年、索引年、在线年与印刷年，或在浏览器中核对本地 TSV 文件。"),
    dict(file="help/review-example.html", url="/help/review-example.html", kind="help", priority="0.3", changefreq="monthly",
         title_en="Read a review flag · PVDP", title_zh="解读复核标记 · PVDP",
         desc_en="Interactive fictional example showing how extraction confidence and review flags differ in "
                 "the evidence browser; runs entirely in the page, no upload.",
         desc_zh="交互式虚构示例：演示证据浏览器中提取置信度与复核标记的区别；全部在页面内运行，不上传数据。"),


    # ---- 2026-12-26: editorial, legal and browser-local pages ----
    dict(file="about.html", url="/about.html", kind="page", priority="0.5", changefreq="yearly",
         title_en="About — PVDP", title_zh="关于 — PVDP",
         desc_en="Who runs PVDP, what it covers, data sources and versioning, funding and competing-interest "
                 "statements, license and maintenance commitments.",
         desc_zh="PVDP 的维护团队、覆盖范围、数据来源与版本、资助与利益冲突声明、许可与维护承诺。"),
    dict(file="citation.html", url="/citation.html", kind="page", priority="0.6", changefreq="yearly",
         title_en="How to Cite PVDP", title_zh="如何引用 PVDP",
         desc_en="How to cite PVDP: website, module and data-layer citations, APA, GB/T 7714, BibTeX and RIS "
                 "formats, plus versioning and reproducibility notes.",
         desc_zh="如何引用 PVDP：网站、模块与数据层引用格式，含 APA、GB/T 7714、BibTeX、RIS 及版本与可复现性说明。"),
    dict(file="license.html", url="/license.html", kind="page", priority="0.5", changefreq="yearly",
         title_en="License & Data Use — PVDP", title_zh="许可与数据使用 — PVDP",
         desc_en="PVDP license and data-use terms: MIT for original code, CC BY 4.0 for curated data, and "
                 "upstream terms for third-party records, images and structures.",
         desc_zh="PVDP 许可与数据使用条款：原创代码 MIT、整理数据 CC BY 4.0，第三方记录、图片与结构适用上游条款。"),
    dict(file="privacy.html", url="/privacy.html", kind="page", priority="0.4", changefreq="yearly",
         title_en="Privacy Policy — PVDP", title_zh="隐私政策 — PVDP",
         desc_en="PVDP privacy policy: what the platform stores for accounts, uploads and logs, retention, "
                 "cookies, third-party services and how to request deletion.",
         desc_zh="PVDP 隐私政策：账号、上传与日志存储内容、保留期限、Cookie、第三方服务及删除请求方式。"),
    dict(file="terms.html", url="/terms.html", kind="page", priority="0.4", changefreq="yearly",
         title_en="Terms of Use — PVDP", title_zh="使用条款 — PVDP",
         desc_en="Terms of use for the Plant Virus Database Platform: acceptable use, data disclaimers, "
                 "citation expectations, availability, liability and changes.",
         desc_zh="植物病毒数据库平台使用条款：合理使用、数据免责声明、引用要求、可用性、责任限制与条款变更。"),
    dict(file="numbers.html", url="/numbers.html", kind="page", priority="0.7", changefreq="monthly",
         title_en="Numbers & Versioning — PVDP", title_zh="数字与版本 — PVDP",
         desc_en="Headline counts and counting rules for PVDP data layers, data edition and versioning, with "
                 "definitions and links to download and citation.",
         desc_zh="PVDP 各数据层的头部计数与统计口径、数据版本与版本记录，附定义及下载与引用链接。"),
    dict(file="local-workbench.html", url="/local-workbench.html", kind="page", priority="0.6", changefreq="monthly",
         title_en="Browser-local Workbench — PVDP", title_zh="浏览器本地工作台 — PVDP",
         desc_en="Browser-local workbench: run sequence tools entirely in your browser without uploading data "
                 "— consensus, phylogeny, SDT demarcation, WALRUS and docking.",
         desc_zh="浏览器本地工作台：序列工具全部在浏览器内运行、不上传数据——共识序列、系统发育、SDT 分界、WALRUS 与对接。"),
    dict(file="compare/databases.html", url="/compare/databases.html", kind="page", priority="0.5", changefreq="monthly",
         title_en="Choosing a plant virus resource | PVDP", title_zh="如何选择植物病毒资源 | PVDP",
         desc_en="How PVDP compares with other plant virus databases and tools, and which resource to use for "
                 "sequences, taxonomy, symptoms, primers and structures.",
         desc_zh="PVDP 与其他植物病毒数据库和工具的对比，以及序列、分类、症状、引物和结构查询该用哪个资源。"),
    dict(file="help/tutorial-zh.html", url="/help/tutorial-zh.html", kind="help", priority="0.5", changefreq="monthly",
         title_en="中文教程 — PVDP", title_zh="中文教程 — PVDP",
         desc_en="Step-by-step PVDP tutorial in Chinese: search, virus profiles, sequence and structure "
                 "modules, analysis workbench and data download.",
         desc_zh="中文分步教程：检索、病毒全档、序列与结构模块、分析工作台与数据下载。"),

    # Redirect stubs: noindex, not in sitemap
    dict(file="overview/analysis/index.html", url=None, kind="stub", priority=None, changefreq=None,
         noindex=True,
         title_en="Analysis Workbench — Redirecting", title_zh="分析工作台 — 正在跳转",
         desc_en="Redirects to the PVDP Analysis Workbench at /analyze/.",
         desc_zh="正在跳转到 /analyze/ 的 PVDP 分析工作台。"),
    dict(file="distribution/index.html", url=None, kind="stub", priority=None, changefreq=None,
         noindex=True,
         title_en="Distribution — Redirecting", title_zh="地理分布 — 正在跳转",
         desc_en="Redirects to /full/geography.html for the full plant-virus distribution atlas or /viruspage/distribution.html for a single-virus profile.",
         desc_zh="正在跳转到 /full/geography.html 的完整分布图谱，或 /viruspage/distribution.html 的单病毒地理分布。"),

    # 404：noindex，不进 sitemap
    dict(file="404.html", url=None, kind="stub", priority=None, changefreq=None,
         noindex=True,
         title_en="404 — Page Not Found", title_zh="404 — 页面未找到",
         desc_en=None, desc_zh=None),
]

PAGES_BY_FILE = {p["file"]: p for p in PAGES}

# ---------------------------------------------------------------------------
# sitemap-only 页面：nginx 反代/alias 挂载的模块应用入口。
#
# 这些路由在线上是真实公开页面（plant-virus.conf 的 location 段），但 HTML 由
# 各模块目录独立部署，不在 src/web/site/ 下，因此：
#   · 不参与 build_site_meta.py 的 head 注入（没有可写的文件）；
#   · 不参与 check_site_quality.py 的 A 项页面体检（同理）。
# 它们只进 src/web/site/sitemap.xml。新增动态模块入口时在这里登记一条。
# lastmod 用登记日期（这些模块的发版节奏与 DATA_VERSION 不同步）。
# ---------------------------------------------------------------------------
SITEMAP_ONLY_PAGES = [
    dict(url="/explorer/", priority="0.9", changefreq="monthly", lastmod="2026-10-28"),
    dict(url="/primers/", priority="0.9", changefreq="monthly", lastmod="2026-10-28"),
    dict(url="/knowledge/", priority="0.8", changefreq="monthly", lastmod="2026-10-28"),
    dict(url="/knowledge/research", priority="0.6", changefreq="monthly", lastmod="2026-10-28"),
    dict(url="/literature/", priority="0.8", changefreq="monthly", lastmod="2026-10-28"),
    dict(url="/identify/", priority="0.8", changefreq="monthly", lastmod="2026-10-28"),
    dict(url="/onekp/", priority="0.8", changefreq="monthly", lastmod="2026-10-28"),
    dict(url="/structures3d/", priority="0.8", changefreq="monthly", lastmod="2026-10-28"),
    dict(url="/vector/", priority="0.8", changefreq="monthly", lastmod="2026-10-28"),
    dict(url="/workflow/", priority="0.7", changefreq="monthly", lastmod="2026-10-28"),
]


def sitemap_entries():
    """sitemap 全量条目 = 有 canonical url 的注册页面 + sitemap-only 动态入口
    + 每病毒静态实体页 /virus/<slug>/（2026-11-29 可发现性修复）。

    sitemap_exclude=True 的页面（/viruspage/ 七个模板页）由独立
    viruspage/sitemap.xml 列出，避免两个 sitemap 重复同一 URL。"""
    entries = [dict(p) for p in PAGES if p["url"] and not p.get("sitemap_exclude")]
    entries += [dict(p) for p in SITEMAP_ONLY_PAGES]
    try:
        import json as _json, os as _os
        idx = _os.path.join(DOCS_ROOT, "data", "virus_pages", "index.json")
        with io.open(idx, encoding="utf-8") as _fh:
            _ents = _json.load(_fh).get("entities") or []
        for _e in _ents:
            _slug = _e.get("s") or ""
            if _slug:
                entries.append({"url": "/virus/%s/" % _slug, "priority": "0.6",
                                "changefreq": "monthly", "sitemap_only": True})
    except Exception:
        pass
    return entries


def canonical_url(url_path):
    return SITE_BASE + url_path if url_path else None
