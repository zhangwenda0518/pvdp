# Help docs contract（帮助文档契约）

本文件是 `src/web/site/help/` 的**单一事实源（SSOT）登记表 + 例外登记表 + 变更规则**。
任何 help 页面/生成器/契约测试的修改，都必须遵守本契约；自动闸门见 `scripts/check_help_docs.py` 与 CI `docs-contract`（`.github/workflows/help-docs-contract.yml`）。

## 1. 单一事实源（SSOT）登记表

> 原则：**页面里能由数据/注册表算出来的，不得手写常量**；只能手写的说明性文字，也要与该来源保持一致并被测试锚定。

| 页面事实 | 唯一来源（SSOT） | 渲染/同步方式 | 守护测试/闸门 |
|---|---|---|---|
| Analysis 工具的参数、默认值、范围、输出、端点、submit 模式 | `data/site/analysis_tools.json` | `scripts/build_analysis_docs.py` 生成 `parameter-wiki.html` / `output-formats.html` / `api-tools.html`；**禁止手改生成页** | `build_analysis_docs.py --check`；`tests/test_analysis_tools_schema.py` |
| 3 个生成页的 head / description / canonical / JSON-LD | `scripts/site_pages.py`（页面注册表）+ `scripts/build_site_meta.py`（注入器） | `python scripts/build_analysis_docs.py`（内部调用 meta 生成）；`python scripts/build_site_meta.py` | `build_site_meta.py --check`；`_check_doc_head` |
| Hosted MCP 工具数（101）与工具表 | `src/agent/agent_runtime/` 注册表 | `mcp.html` 的 `<!-- tools:begin -->…<!-- tools:end -->` 区块由注册表导出；**禁止手改区块** | `python src/agent/agent_runtime/check_docs.py`；`tests/test_pvdp_public_help.py` |
| 本地 stdio 客户端包（13 tools / 6 resources / 3 prompts） | `src/web/site/help/client-manifest.json`、`downloads/pvdp-mcp.zip`、`downloads/pvdp-agent-skills.zip` | `api.html` 的 `#mcp`、`#skills` 段必须与包声明一致 | `python scripts/test_public_metadata.py` |
| 参考库计数（records / species / MSL41 / canonical / taxids 等） | `data/site/NUMBERS.md`、`data/site/dashboard_stats.json` | 手写于 `reference.html`，测试逐值比对 | `tests/test_help_docs_facts.py::test_reference_help_matches_inventory_numbers` |
| 覆盖度 scope 计数（plant-scope virus entities） | `data/site/coverage_summary.json` | 手写于 `index.html`，测试比对 | `test_index_uses_current_coverage_scope_count` |
| REST API 数据集数量（78/82…） | `src/web/api_gateway/registry.py` 的 `DATASETS` | 手写于 `index.html` 的 `API datasets` 行，测试比对 | `test_index_api_dataset_count_matches_registry` |
| 文献计数（33,557 / 7,023 / 日期） | `/literature/data/stats.json` 快照 | 手写于 `index.html` + `literature.html` | `test_literature_pages_use_current_live_counts` |
| 照片库计数 | `data/site/unified_gallery.json` | 手写于 `photos.html` | `test_photos_help_matches_gallery_snapshot` |
| 示例序列 accession | `data/site/Plant_Virus_Ref.Info.tsv` | 手写于 `api.html` / `reference.html` | `test_sequence_example_exists_in_current_reference_snapshot` |
| 静态资产缓存版本（`?v=<sha12>`） | `src/web/site/manifest-static.json`（含各 JS/CSS 的 sha256） | `scripts/version_assets.py`；生成页的 `site-nav.js?v=` 由 `build_analysis_docs.py` 直接按 `site-nav.js` 内容哈希写入 | `tests/test_static_manifest.py`、`tests/test_analysis_tools_schema.py::_check_doc_head` |
| 站点文件清单 / 总字节 | 磁盘上的 `src/web/site/**` | `scripts/build_static_manifest.py` 重建 `manifest-static.json` | `build_static_manifest.py --check`、`tests/test_static_manifest.py` |
| 页面结构快照（可见文本/ids/i18n/链接/标题） | `data/contracts/help_pages_snapshot.json` | `python scripts/help_docs_snapshot.py --update` | `tests/test_help_docs_snapshot.py` |

## 2. 生成页 vs 手写页边界

- **生成页（禁止手改）**：`parameter-wiki.html`、`output-formats.html`、`api-tools.html` —— 只能改 `data/site/analysis_tools.json` / `scripts/build_analysis_docs.py` 后重新生成。
- **半生成区块**：`mcp.html` 的 `tools:begin/end` 表格（来自 `agent_runtime` 注册表）；其余段落可手改但需遵守第 4 节。
- **手写页**：其余 `help/*.html`。改动后必须同步契约测试，并在提交前跑闸门。
- 生成器是唯一入口：`python scripts/build_analysis_docs.py`；不要手写 `schema pvdb-analysis-tools/1.0`、`generated on`、生成命令或 "do not edit by hand" 一类开发信息到页面正文。

## 3. 例外登记表（允许出现在用户可见帮助内容中的“敏感词”）

全局泄漏扫描 `tests/test_help_docs_facts.py::test_help_pages_are_free_of_developer_and_debug_details` 会禁止仓库路径/端口/部署栈/内部库/开发措辞。以下为**逐条批准的例外**（新增例外必须同时改测试白名单并在本表登记，注明原因与复核日期）：

| 页面 | 允许的文本 | 类别 | 原因 | 生效位置 | 复核日期 |
|---|---|---|---|---|---|
| `mcp.html` | `SQLite FTS5`（工具行 `conversation_search` 的描述） | 内部数据库名 | 该行来自 agent_runtime 工具注册表原文，`check_docs.py` 要求 mcp.html 与注册表一致；属对用户解释检索能力的客观描述 | `_dev_detail_allowed`：窗口含 `FTS5` | 2026-12-30 |
| `resources.html` | `local SQLite` / `本地 SQLite`（第三方工具 NCBImeta） | 内部数据库名 | 描述的是外部公开工具的真实特性，不是平台内部实现 | `_dev_detail_allowed`：窗口含 `local SQLite` / `本地 SQLite` | 2026-12-30 |
| `api.html` | `python skills/plant-virus-db/scripts/pvdb.py stats`、`python skills/install.py --target project` | 命令 | 用户在本机下载的客户端包内的使用命令（客户端用法，不是仓库开发/构建命令） | `_dev_detail_allowed`：`build command` 且以 `python skills/` 开头 | 2026-12-30 |

未登记的新例外 = 违规（测试应失败）；过期例外由 CODEOWNERS 在复核时移除。

## 4. 文案规范（用户可见帮助页）

**禁止**
- 源码/仓库路径：`src/…`、`scripts/…`、`tests/…`、`data/site/…`、`src/web/…` 等
- 部署/运维栈：`systemd`、`gunicorn`、`uvicorn`、`nginx`、`journalctl`、`supervisor`、`rsync`、`sudo`、`root@`、`ssh -L`、端口/回环地址（`127.0.0.1`、`localhost`、`:50xx`）
- 内部库/环境：SQLite 路径、`WAL mode`、`PVDB_ROOT`、`PVDB_API_CACHE`、`FOLDWEB_*`、`PVDB_AGENT_ADMIN_KEY`、`/opt/`、`/var/lib/`、`/etc/`、`*.service`、`*.conf`
- 开发/过程措辞：`single source of truth`、`do not edit (by hand)`、`generated file`、`source tree`、`CI checks`、`check_docs`、`smoke test`、`unit test`、`TODO`、`FIXME`、`debug`、`internal catalog`、`admin-only`、`production hardware`、`analysis_tools.json`、`pvdb-analysis-tools`、`DATA_VERSION`
- 仓库构建/测试命令：`python scripts/…`、`pytest`、`npm run …`（客户端 `python skills/...` 例外，见第 3 节）

**允许 / 应保留**
- 公开 API 端点（`/api/v1/…`、`/task-center/api/…`）、公开页面路由、公开下载物（`/help/client-manifest.json`、`pvdp-mcp.zip` 等）
- 用户侧配置与凭据名（`PVDB_MCP_TOKEN`、`PVDB_API_URL`、`pvdb_ak_...`）与客户端安装命令
- 输出文件/字段名（`manifest.json`、`summary.tsv`、`data_version` 等）
- `data-i18n` 必须恰好 `en|zh` 两段且非空；双语同步修改
- 页面的可访问锚点/链接（测试依赖的链接不要删）

## 5. 变更流程（改 help 文档时按顺序执行）

1. **改前快照**（必做）：`python docs/operations/help-normalization-20261230/scripts/snapshot.py`（或在新的 process 目录内执行）
2. 改 SSOT / 生成器 / 手写页 / 测试（见第 1、2 节）
3. 重新生成：`python scripts/build_analysis_docs.py`；需要时 `python scripts/build_site_meta.py`、`python scripts/build_static_manifest.py`
4. 若为**有意的文案/结构修改**：`python scripts/help_docs_snapshot.py --update` 并提交 `data/contracts/help_pages_snapshot.json`（该路径命中 `.gitignore` 的 `/data/*`，暂存时用 `git add -f data/contracts/help_pages_snapshot.json`）
5. 跑总闸：`python scripts/check_help_docs.py`（必须全绿）
6. 提交：只暂存本任务文件（禁止 `git add -A`），生成物与源同提交；`git diff --cached --check`
7. 部署：`scripts/deploy_help.sh --label <label>`（自动备份→上传→哈希核对→远端重建 manifest→写 DEPLOY_MANIFEST）
8. 线上校验：`python scripts/verify_help_online.py --expected-dir docs/operations/<process>/after/src/web/site/help`（必须 PASS）
9. 归档：更新 `docs/operations/<process>/timeline.json`、重新生成该目录 `MANIFEST.sha256`，提交推送

## 6. 闸门与工作流索引

| 位置 | 作用 |
|---|---|
| `scripts/check_help_docs.py` | 本地/CI 统一总闸（生成器 --check、公开元数据、MCP 契约、站点质量、契约 pytest、快照测试）；`--list` 查看步骤。依赖部署期产物的步骤在裸源码检出上记 `SKIP`（不计失败）：`public-metadata` 需要 `downloads/pvdp-mcp.zip` 与 `pvdp-agent-skills.zip`（现已入库）；`site-quality` 需要部署数据快照 `src/web/site/data/Plant_Virus_Ref.nr.fasta` 与 `downloads/qpd_regulation_files.zip`（仅在完整工作区存在）。CI 在检出后把 `data/site` 挂载/链接为 `src/web/site/data` |
| `.github/workflows/help-docs-contract.yml` | CI `docs-contract` job（push / pull_request / workflow_dispatch，无路径过滤）；context 名即 `docs-contract`，已在 `main` 分支保护中设为 required status check |
| `.github/workflows/docs-drift-nightly.yml` | 每晚生成物漂移检测 + 线上帮助页/MCP/OpenAPI 巡检 |
| `scripts/verify_help_online.py` | 线上校验（manifest 哈希、泄漏扫描、可选 `--expected-dir`、MCP 401、OpenAPI 200） |
| `scripts/deploy_help.sh` | 带备份/哈希校验/远端 manifest 重建/回滚的生产部署脚本（Git Bash/Linux） |
| `scripts/help_docs_snapshot.py` | 帮助页结构快照（`--check` / `--update` / `--ref HEAD`） |
| `tests/test_help_docs_snapshot.py` | 快照测试（工作区 help 有未提交改动时跳过；CI 清洁检出始终执行） |
| `tests/test_help_docs_facts.py` | 帮助页事实/双语/旧路径/旧 host/dev 泄漏扫描 |
| `tests/test_help_implementation.py`、`tests/test_analysis_tools_schema.py`、`tests/test_pvdp_public_help.py`、`tests/test_static_manifest.py` | 页面结构/生成器/公开包/静态清单契约 |
| `docs/operations/` | 过程备份（before/after/timeline/scripts/evidence/MANIFEST），示例：`help-normalization-20261230` |

## 7. 已知注意点

- **并发/脏工作区**：`build_site_meta.py --check`、`build_analysis_docs.py --check` 依赖全站状态（`site-nav.js` 哈希等）。他人未提交的在途改动可能让总闸在本地暂时报红；CI 在干净检出上判定。不要为了让本地变绿而提交他人文件。
- **旧分支的 CI 会如实报红**：总闸检查的是该提交的**已提交树**。若分支落后于主干（生成页/清单/注册表只在别人未提交的工作区里才是新的），`docs-contract` 会在该分支上失败——这是闸门在报告真实漂移，不是脚本缺陷；把分支同步到一致的树（合并主干/合入在途改动）后重跑即可转绿。
- **CODEOWNERS**：`.github/CODEOWNERS` 目前指向 `@zhangwenda0518`；迁移到组织时替换为团队 handle，并在分支保护里开启 “Require review from Code Owners”。
- **Required check**：已在 `zhangwenda0518/pvdp` 的 `main` 分支保护里设置：`required_status_checks.contexts = ["docs-contract"]`、`strict = false`、`enforce_admins = false`、未强制 PR review。它只对**以 `main` 为基线的 PR**生效；`main` 是独立发布线，需先把 `help-docs-contract.yml` 合入 `main`（或在 PR 的 head 分支上保留该 workflow），`docs-contract` 才会有上报。其他分支（如 `fix/web-ai-db-connectivity`）不受 required 约束；新增/迁移组织后由管理员在 Settings → Branches/Rulesets 复核。
- **例外复核**：每次快照基线更新或季度审计时核对第 3 节例外是否仍需要。
