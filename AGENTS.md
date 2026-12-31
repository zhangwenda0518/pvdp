# AGENTS.md — PVDP 项目级 Agent 规则

本文件是 PVDP（Plant Virus Database Platform）仓库对 AI coding agent 的项目级约定，与具体 harness 无关
（ZCode / Claude Code / Codex CLI / Cursor 等均以本文件为准）。用户当轮的明确指令优先于本文件；
本文件只记录项目事实、硬性契约与常用命令，不重复 README 的面向用户内容。

## 1. 项目概览

- PVDP：植物病毒数据库平台（站点 <https://plantvirusdb.top/>）。五层结构：
  `src/db_builder/`（数据库构建）、`src/knowledge/`（知识库/RAG/文献）、`src/tools/`（分析工具）、
  `src/web/`（静态站 + API 网关 + 站点后端 + 部署）、`data/`（数据层，唯一数据根）。
- 共享入口：`config.py`（`PROJECT_ROOT` 锚定仓库根）、`virus_names.py`（病毒名解析）。
- 目录与模块对照：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)、[docs/MODULE_MAP.md](docs/MODULE_MAP.md)（52 个原编号模块 → 新路径）。
- Agent 运行时与质量契约：
  [docs/AGENT_EVALUATION_PROTOCOL.md](docs/AGENT_EVALUATION_PROTOCOL.md)、
  [docs/AGENT_FAILURE_ANALYSIS.md](docs/AGENT_FAILURE_ANALYSIS.md)、
  [docs/AGENT_THREAT_MODEL.md](docs/AGENT_THREAT_MODEL.md)、
  [docs/AGENT_HARNESS_UPGRADES.md](docs/AGENT_HARNESS_UPGRADES.md)、
  [docs/AGENT_DEPLOYMENT_MAPPING.md](docs/AGENT_DEPLOYMENT_MAPPING.md)。
- 帮助页契约：[docs/HELP_DOCS_CONTRACT.md](docs/HELP_DOCS_CONTRACT.md)（SSOT 登记 + 例外登记 + 文案规范）。
- 技能包：`skills/`（`SKILL.md` + Skill Contract v2：`contract_version: pvdp-skill-contract/2`、`scope`、
  `evidence_policy`、`citation_policy`、`mutation_policy`）；安装脚本 `skills/install.py`；改动前跑 `python scripts/lint_skills.py`。
- AI-DLC 参考模板（未启用 CLI）：[docs/aidlc-reference/README.md](docs/aidlc-reference/README.md)。

### 分层边界（硬规则）

| 层 | 位置 | 放什么 | 不放什么 |
| :--- | :--- | :--- | :--- |
| 1 数据库构建 | `src/db_builder/` | 清洗、聚类、宿主分类、注释、提交包脚本 | 数据文件、运行输出 |
| 2 知识库构建 | `src/knowledge/` | RAG、文献追踪/补缺、病害/检疫/症状构建脚本与小型 Web 服务 | 语料、向量库、PDF、导出 JSON |
| 3 分析工具 | `src/tools/` | 各分析工具/可视化模块源码与模板 | 结构文件、图库、模型权重、缓存 |
| 4 网站搭建 | `src/web/` | 静态站页面/JS/CSS、API 网关、探索枢纽、站点后端服务、部署配置 | 站点数据（`data/site/`） |
| 5 数据层 | `data/` | 参考序列/元数据、站点 JSON、结构、注释、语料、各模块数据集 | 可执行源码（历史快照中的脚本除外） |
| 文档 | `docs/` | 架构、模块索引、迁移、技术报告、运维记录 | 站点 HTML |

1. `src/` 不放数据；`data/` 不放可执行源码（历史快照除外）；新增数据集放 `data/` 下对应类别目录。
2. `data/` 是唯一数据根：站点数据 `data/site/`，模块数据 `data/modules/<name>/`。
   `src/web/site/data` → `data/site` 的符号链接；Linux 干净检出先执行
   `ln -s ../../../data/site src/web/site/data`（CI 已在每个相关 workflow 里显式创建）。
3. `docs/` 只放说明/报告/运维记录；站点 HTML 不放 `docs/`。
4. 不提交 secrets。`.githooks/pre-commit` 调用 `scripts/check_secrets.py` 扫描 staged diff，命中即拒绝提交
   （仓库已设 `core.hooksPath=.githooks`）。
5. 只改任务指定的模块，不夹带无关改动或无关生成物（见 `CONTRIBUTING.md`）。

## 2. 命令速查（对应 CI 闸门）

| 目的 | 本地命令 | CI workflow |
| :--- | :--- | :--- |
| 单元测试（全量） | `python -m pytest tests/ -q` 或 `pixi run -e dev test` | `python-package-conda.yml` |
| 单元测试（并行） | `python -m pytest tests/ -q -n 8 --dist loadfile`（需 `pytest-xdist`） | — |
| 帮助文档契约 | `python scripts/check_help_docs.py` | `help-docs-contract.yml`（required check: `docs-contract`） |
| 派生帮助页漂移 | `python scripts/build_analysis_docs.py --check` · `python scripts/build_site_meta.py --check` · `python scripts/build_static_manifest.py --check` | `docs-drift-nightly.yml`（每日）· `site-docs-check.yml`（PR） |
| 文档链接 | `python scripts/check_doc_links.py --rev HEAD --base origin/main` | `document-links.yml` |
| 实体索引一致 | `python scripts/check_entity_indexes.py`；`node --check src/web/site/table.js src/web/site/lib/entity-card.js src/web/site/lib/site-nav.js` | `entity-index-check.yml` |
| 双语页面审计 | 本地起 `python -m http.server 8000 --directory src/web/site` 后 `python src/web/tools/i18n_check.py --base http://127.0.0.1:8000 --quick --json i18n-report.json`（需 Playwright） | `i18n-check.yml` |
| 数据完整性 | `python -m pytest tests/test_no_silent_truncation.py -q` | `data-integrity.yml` |
| 站点性能预算 | `lhci autorun --config=.lighthouserc.json` | `lighthouse-ci.yml` |
| 报告包 | `python scripts/package_reporting.py dist` 后 `sha256sum -c SHA256SUMS.txt` | `reporting-package.yml` |
| Skills 契约 | `python scripts/lint_skills.py` | `tests/test_agent_skills_lint.py` |
| AI-DLC 走查记录 | `python scripts/check_aidlc_artifacts.py`（必需章节 / 证据引用 / 审计事件 / AC 追踪 / commit 存在性） | 手动（不接 CI） |
| flake8 硬闸门 | `python -m flake8 . --count --select=E9,F63,F7,F82 --show-source --statistics` | `python-package-conda.yml` |

Agent 离线流水线（CI `offline-safety` 必跑，本地可复现）：

```bash
python scripts/build_agent_data_manifest.py --verify \
  --out data/eval/agent_data_manifest_v1.json \
  --public-key "$(cat data/eval/agent_data_manifest_v1.pub)"
python scripts/eval_agent_benchmark.py --no-live --out .cache/agent_offline/benchmark
python scripts/eval_retrieval.py --no-live
python scripts/build_website_docs.py --verify
python scripts/check_website_rag_consistency.py --out .cache/agent_offline/website_rag_consistency.json
python scripts/run_agent_regression.py --offline-only --out .cache/agent_offline/regression/summary.json
python scripts/check_agent_release_gates.py --offline-only
```

## 3. 生成物（禁止手改）

以下文件由脚本从 SSOT 生成，**不要手工编辑**；改了源就重跑生成器并把生成物一并提交，
用 `--check` 确认无漂移（SSOT 登记与例外见 [docs/HELP_DOCS_CONTRACT.md](docs/HELP_DOCS_CONTRACT.md)）：

- `src/web/site/help/parameter-wiki.html`、`output-formats.html`、`api-tools.html`
  ← `scripts/build_analysis_docs.py`（源：`data/site/analysis_tools.json` 等）。
- `src/web/site/help/mcp.html` 的 `<!-- tools:begin -->…<!-- tools:end -->` 区块
  ← `src/agent/agent_runtime/` 注册表；门禁 `python src/agent/agent_runtime/check_docs.py`。
- 页面 head/meta/JSON-LD、`src/web/site/manifest-static.json`、帮助页快照
  ← `scripts/build_site_meta.py`、`scripts/build_static_manifest.py`。
- 静态资产引用带内容哈希 `?v=<sha256[:12]>`（如 `src/web/site/agent/index.html` 的
  `agent.css?v=…` / `agent.js?v=…`）；改资产后同步哈希，`tests/test_agent_layout_wide.py`、
  `tests/test_agent_project_selfheal.py` 会断言。
- 改 `src/web/site/**` 任何资产（含 `lib/*.js`）后必须重跑 `python scripts/build_static_manifest.py`
  并确认 `--check` 通过；否则 `manifest-static.json` 过期（size/sha256 mismatch，见
  [walkthrough-20261231-ai-summary](docs/aidlc-reference/walkthrough-20261231-ai-summary/state.md) Findings #2）。

## 4. 测试与回归

- 测试布局：`tests/`（200+ 文件）；`pyproject.toml` 固定 `testpaths=["tests"]`（bare `pytest` 永远跑 `tests/`）。
- 依赖：`requirements.txt` + CI 额外安装 `flask brotli pyyaml biopython polars matplotlib primer3-py mcp uvicorn httpx`
  和 `pytest>=8,<9 flake8>=7,<8`；跨平台环境定义见 `pixi.toml`（linux-64 / win-64，Python 3.10–3.12）。
- **每个 bug 修复必须带回归测试**；agent 运行时/回答质量问题按
  [docs/AGENT_FAILURE_ANALYSIS.md](docs/AGENT_FAILURE_ANALYSIS.md) 的
  「失败模式 → 检测 → 根因 → 修复 → 回归测试」表追加一行。
- 不得把「可选依赖缺失 / 可选产物缺失」改成静默截断或静默丢弃（`tests/test_no_silent_truncation.py` 守护）。
- 测试需在 `data/site` 挂载存在时运行；缺失时本地补 `ln -s ../../../data/site src/web/site/data`。

## 5. 部署契约（生产）

仓库是唯一事实源，生产只是部署目标：本地产物 → `/opt/plant_virus_db/plant_virus_db_pipeline/…` 的逐文件映射、
重启单位与验证命令见 [docs/AGENT_DEPLOYMENT_MAPPING.md](docs/AGENT_DEPLOYMENT_MAPPING.md)。不变量摘要：

1. **覆盖前备份**：`/opt/plant_virus_db/deploy_backups/<date>_<change>/`（操作记录常用 `/opt/backups/pvdb_<slug>_<ts>/`）。
2. **原子替换**：目标目录写临时文件 → `python -m py_compile` → `mv` 覆盖。
3. **资源哈希一致**：`src/web/site/agent/index.html` 的 `?v=<sha256[:12]>` 与文件哈希一致（见 §3）。
4. **版本握手**：`/api/agent/metrics` 返回 `observability.snapshot()`；`/api/agent/eval/corpus-coverage`
   返回 `data/eval/rag_corpus_coverage_v1.json`。
5. **RAG 溯源**：`knowledge-rag` 的 `/stats` 暴露 `index_build_time`、`corpus_version`。
6. **无 secrets**：审计/快照文件只含哈希与计数。

服务与端口：`primer-web` :5000（gunicorn，`systemctl reload primer-web` 优雅 HUP）、`pvdb-agent` :5020、
`pvdb-shim-web` :5030、`knowledge-rag` :5002、`api-gateway`；`pvdb-mcp` 已禁用。
unit 文件在 `deploy/systemd/`，nginx 配置在 `deploy/nginx/`。`/api/agent/` 代理超时 300 s。
生产改动后运行：`python scripts/check_agent_prod_smoke.py --base <URL>`、`python scripts/check_agent_slo.py --url <URL>`、
`python scripts/check_agent_release_gates.py --offline-only`；运维记录追加到 `CHANGELOG.md`（含备份目录与重启服务）。

## 6. 文档与提交

- 对外文档双语：`README.md` / `README.zh-CN.md`、`CONTRIBUTING.md` / `CONTRIBUTING.zh-CN.md`、
  `docs/MAINTENANCE.md` / `docs/MAINTENANCE.zh-CN.md`；改一处同步另一处。仓库内引用用相对链接。
- 用户可见帮助页不得出现开发/调试内部词（全局泄漏扫描
  `tests/test_help_docs_facts.py::test_help_pages_are_free_of_developer_and_debug_details`）；
  必须出现的例外要登记在 `docs/HELP_DOCS_CONTRACT.md` 第 3 节。
- 提交保持聚焦：分支从 main（或当前工作分支）切出；PR 描述写 scope / checks / limitations；
  历史版本资产不改，更正写在 release notes 并注明修正版；新第三方资产注明归属与许可。
- `CHANGELOG.md`：新条目加在文件顶部，格式 `### YYYY-MM-DD — 标题`，写清改动、测试与生产部署（备份目录/重启服务）。
- 截图不含个人信息；历史数字标注日期。

## 7. AI-DLC 参考流程（轻量借用）

- 模板：[docs/aidlc-reference/](docs/aidlc-reference/README.md)（state 模板、audit 事件表、`bugfix` scope、learnings 协议）。
- 非平凡改动先在任务目录（如 `docs/aidlc-reference/walkthrough-<date>-<slug>/state.md`）写目标/范围/验收/风险/回滚，再动手；
  过程事件按 `audit.jsonl` 最小子集记录（事件名见 `docs/aidlc-reference/audit-format.md`）。
- 小修按 `bugfix` scope：复现 → 需求契约 → 最小改动 → 回归测试 → 部署/验证核对，不展开设计阶段。
- 人工纠正沉淀（learnings）：审核/评审批注 → `docs/AGENT_FAILURE_ANALYSIS.md` 新行或本文件硬规则。
- 实例：[docs/aidlc-reference/walkthrough-20261231-ai-summary/](docs/aidlc-reference/walkthrough-20261231-ai-summary/state.md)；
  检查器 `scripts/check_aidlc_artifacts.py`（手动运行，不接 CI；walkthrough 只用于高风险改动，`audit.jsonl` 保持最小事件子集）。
- PR 辅助评审：`.github/prompts/` 的五个 lens（direction / scope / security / ux / prompt-injection），
  用法见 [.github/prompts/README.md](.github/prompts/README.md)；不替代 CI 闸门。
