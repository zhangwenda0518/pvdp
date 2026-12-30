# 帮助文档规范化 · 过程备份（help-normalization-20261230）

> 目的：把 2026-12-30 的 “help 页面去除开发/调试/部署信息 + 工具数量契约同步” 这次清理的**触发时间点、改前/改后文件、命令、工作流与验证证据**集中留档，后续可**复盘、复现、回滚**。

| 项 | 值 |
|---|---|
| Process ID | `help-normalization-20261230` |
| 完成提交 | `8f1b09dee05b7f96edfb40e61dc0bb40067fa36d`（`docs(help): normalize user-facing help pages and drop dev/debug details`） |
| 分支 / 远端 | `fix/web-ai-db-connectivity` → `origin ssh://git@ssh.github.com:443/zhangwenda0518/pvdp.git` |
| 生产服务器 / 仓库 | `root@39.106.101.94` : `/opt/plant_virus_db/plant_virus_db_pipeline` |
| 线上旧文件备份 | `/opt/plant_virus_db/deploy_backups/20261230_2126_help_norm`（11 个 help 页 + `DEPLOY_MANIFEST.sha256`） |
| 改前本地临时备份 | `C:\Users\17711\AppData\Local\Temp\pvdb_help_norm_20261230_205949`（15 files，956,053 bytes；已固化进本目录 `before/`） |
| 触发时间基准 | 2026-12-30 20:59:49 +08:00（改前快照创建）→ 21:23:15 +08:00（线上 manifest 重建完成） |

## 这次清理做了什么

1. **生成器去开发信息**：`scripts/build_analysis_docs.py` 删除 `version_badge()`、`legend warn`（Generated file / do not edit / 生成命令）与内部路径措辞；`scripts/site_pages.py` 去掉 3 个页面 description 中的 `generated from analysis_tools.json` 等；`data/site/analysis_tools.json` 的 `version` / `interpretation` 文案改为面向用户。
2. **重新生成 3 个帮助页**：`parameter-wiki.html`、`output-formats.html`、`api-tools.html`（`python scripts/build_analysis_docs.py`）。
3. **重写/清理 8 个手写帮助页**：`implementation.html`（整页重写为面向用户的架构说明）、`api.html`（删除部署/内部目录/缓存说明）、`mcp.html`（删除 admin CLI、插件 manifest 路径、registry 措辞）、`fold.html`、`orfann.html`、`resources.html`、`index.html`、`explorer.html`。
4. **更新契约测试**：`tests/test_analysis_tools_schema.py`、`tests/test_help_implementation.py`（旧断言本身在校验被删的开发信息，改为正向断言新内容 + 负向禁止内部信息）；`tests/test_help_docs_facts.py` 新增全站 help 页 dev/debug 泄漏扫描 `test_help_pages_are_free_of_developer_and_debug_details`。
5. **部署与验证**：11 个帮助页 scp 到线上（改前先远端备份）→ 远端重建 `manifest-static.json` → 线上 36 个 help 页全量校验（200 / sha256 / 0 泄漏 / 0 旧计数）、111 条站内链接、MCP 401 契约与 OpenAPI 200。

## 目录结构

```
docs/operations/help-normalization-20261230/
├─ README.md                    本文件
├─ WORKFLOW.md                  标准化 SOP（触发点、步骤、闸门、回滚、守则）
├─ timeline.json                结构化时间线（每个步骤的触发时间点/时间窗 + 证据）
├─ files.txt                    本次纳入备份的 17 个仓库相对路径
├─ MANIFEST.sha256              本目录所有文件 sha256（不含自身）
├─ before/                      改前快照（15 来自临时备份 + explorer 重建 + test_help_docs_facts 取自 git 8f1b09dee0~1）
│  └─ MANIFEST.sha256           before 文件逐项 sha256
├─ after/                       改后快照（= commit 8f1b09dee0 的版本，`git show 8f1b09dee0:<path>`）
│  └─ MANIFEST.sha256
├─ patch/8f1b09dee0.patch       完整 git 补丁（`git show --format=fuller`，710,845 bytes）
├─ scripts/
│  ├─ snapshot.py               标准化“改前快照”工具（任何文档清理前先跑）
│  ├─ restore.py                还原工具（before/after，默认 dry-run，--apply 才写）
│  ├─ verify_online.py          部署后线上校验（页面哈希 + manifest + 泄漏扫描 + MCP/REST）
│  └─ check_help_docs.py        文档总闸聚合脚本（生成器/元数据/质量/契约测试）
├─ workflows/
│  └─ help-docs-contract.yml    GitHub Actions 参考工作流（复制到 .github/workflows/ 即生效）
└─ evidence/
   ├─ hashes.json               17 个文件 before/after 的 sha256、字节数、是否变化
   ├─ deploy_manifest.sha256    远端 DEPLOY_MANIFEST.sha256 原文（部署后的 11 页 + manifest 哈希）
   ├─ live_verify.json          verify_online.py 本次实跑输出（11/11、36/36、0 hits、mcp/rest ok）
   ├─ test_results.md           测试与检查记录（含失败后修复与已知边界）
   └─ environment.json          环境快照（python/pytest/分支/commit/远端/服务器）
```

## 触发时间点（摘要，完整见 `timeline.json`）

| 时间（+08:00） | 步骤 | 证据 |
|---|---|---|
| 20:59:49 | T0 改前备份（15 files / 956 KB） | 备份目录创建时间 |
| 21:04:27 – 21:04:42 | T1 改 `analysis_tools.json` / `build_analysis_docs.py` / `site_pages.py` | 文件 mtime |
| 21:04:47（终版 21:13:41） | T2 重新生成 3 个 analysis 帮助页 | 文件 mtime |
| 21:06:55 – 21:18:40 | T3 清理 8 个手写帮助页 | 文件 mtime（各页终版） |
| 21:14:09 – 21:15:48 | T4 更新 3 个契约测试 | 文件 mtime |
| 21:18:41 – 21:19:45 | T5 闸门通过（52 passed, 1 skipped 等） | 测试输出，窗口=末次编辑→commit |
| 21:19:45（committer 21:20:14） | T6 提交 `8f1b09dee0`（含 CRLF→LF amend） | git author/committer date |
| 21:20:14 – 21:22:10 | T7 push 到 origin | `git ls-remote` |
| 21:22:10 – 21:23:15 | T8 远端备份 + 部署 11 页 + 重建线上 manifest（`202612300093`，436 files） | 远端备份目录、buildTime 13:23:15Z |
| 21:23:15 – 21:26:00 | T9 首次线上验证（11 页 200 + 哈希一致，MCP 401，OpenAPI 200） | 抓取结果 |
| 21:30 – 21:50（约） | T10 扩展复核：36/36 help 页、0 泄漏、0 旧计数、111 链接 OK、107 passed | 线上扫描与测试 |
| 21:59:51 | T11 过程备份固化（本目录） | `recorded_at` |

> 时间来源：文件 mtime、备份目录名/创建时间、git author/committer、线上 manifest `buildTime`；无精确值时记时间窗并在 `timeline.json` 标注 `precision`。

## 如何还原

### A. 只回滚部分或全部本地文件到“清理前”

```powershell
# 1) 预览（不写盘；默认 dry-run）
python docs/operations/help-normalization-20261230/scripts/restore.py --source before
# 2) 只回滚某几个文件
python docs/operations/help-normalization-20261230/scripts/restore.py --source before --files src/web/site/help/fold.html --apply
# 3) 全部回滚到清理前
python docs/operations/help-normalization-20261230/scripts/restore.py --source before --apply
```

还原脚本会先用 `before/MANIFEST.sha256` 校验快照文件自身哈希；还原后 `git status --short` 查看差异，再按流程重新生成/提交。  
（`--source after --apply` 可把文件重新置为已提交的规范化版本。）

### B. 用 git 整体回退提交

```powershell
git revert --no-edit 8f1b09dee0     # 生成反向提交；若工作区脏，先确保只暂存本任务 17 个文件
# 或仅取回旧版：git checkout 8f1b09dee0~1 -- <17 个路径>
```

### C. 线上回滚（恢复到部署前）

```bash
ssh root@39.106.101.94
BK=/opt/plant_virus_db/deploy_backups/20261230_2126_help_norm
cd /opt/plant_virus_db/plant_virus_db_pipeline
for f in api-tools.html api.html explorer.html fold.html implementation.html index.html mcp.html orfann.html output-formats.html parameter-wiki.html resources.html; do
  cp -p "$BK/src/web/site/help/$f" "src/web/site/help/$f"
done
python3 scripts/build_static_manifest.py && python3 scripts/build_static_manifest.py --check
```

回滚后可按 `WORKFLOW.md` 的 S9 重新跑线上校验（期望新内容标记消失）。注意：远端备份只含 11 个页面；`manifest-static.json` 由 `build_static_manifest.py` 重新生成即可恢复一致。

## 复用本套流程

- **改前**：编辑任何文档前先运行 `python scripts/snapshot.py`（在本目录内执行），它会把 `files.txt` 列出的文件复制进 `before/` 并在 `snapshot_log.jsonl` 记录触发时间与哈希。
- **改后**：`python scripts/check_help_docs.py`（聚合 6 类检查）；`python scripts/verify_online.py`（线上校验，输出 JSON 报告）。
- **工作流**：把 `workflows/help-docs-contract.yml` 复制到 `.github/workflows/help-docs-contract.yml` 并设为分支保护的 required check。
- 完整守则与命令清单见 `WORKFLOW.md`。

## 校验本备份自身

```powershell
cd docs/operations/help-normalization-20261230
python -c "import hashlib,pathlib;bad=[l for l in pathlib.Path('MANIFEST.sha256').read_text(encoding='utf-8').splitlines() if l.strip() and hashlib.sha256(pathlib.Path(l.split(None,1)[1]).read_bytes()).hexdigest()!=l.split()[0]];print('OK' if not bad else bad)"
```

Linux/Git Bash：`sha256sum -c MANIFEST.sha256`（清单不含 MANIFEST 自身）。

## 已知边界（如实记录）

1. **`after/` 是提交版本，不等于当前工作区**：本备份固化前，另一并发会话把 `src/web/site/help/index.html` 的 API datasets 从 78 改为 82（不属于本流程步骤）；`after/` 取 `git show 8f1b09dee0:<path>`，保证与提交/部署时一致。当前线上 11 页在本次 `verify_online.py` 实跑时仍与 `after/` 一致。
2. **`before/src/web/site/help/explorer.html` 的取法**：本地改前临时备份未含该页；其改前内容由生产备份 `/opt/.../20261230_2126_help_norm/.../explorer.html` 还原，并把 `site-nav.js?v=14` 规范回本地改前的 `?v=5a02d12ba383`（两者仅此 query 不同，且我们的改动仅 1 段 Overview 文字）。
3. **`before/tests/test_help_docs_facts.py`** 取 `git show 8f1b09dee0~1:...`（该文件改前未被本流程修改）。
4. `scripts/build_site_meta.py --check` 在全站范围当时受另一并发会话在途改动（`data-pvdp-*` 属性）影响；本任务 3 个生成页 `--check` OK、7 个手改页除该待回写属性外与生成器一致（详见 `evidence/test_results.md`）。
5. 本目录的 `workflows/help-docs-contract.yml` 是**参考工作流文件**，未放入 `.github/workflows/`，需显式复制启用。
6. `MANIFEST.sha256` 不包含自身；`snapshot_log.jsonl` 只记录后续新增快照，本次没有运行默认写入（`before/` 由原始备份固化而来）。
