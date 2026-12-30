# 文档清理 / 规范化标准作业流程（SOP）

本 SOP 由 `help-normalization-20261230` 这次实际执行过程抽象而来。目标是：**每次文档清理都有触发时间点、有改前备份、有自动闸门、可回滚、可复盘。**

## 0. 命名与触发点规范

| 对象 | 规则 | 示例 |
|---|---|---|
| Process ID | `<area>-<YYYYMMDD>`，同日多次加 `b/c` | `help-normalization-20261230` |
| 集中目录 | `docs/operations/<process-id>/` | 本目录 |
| 改前快照触发点 | **首次编辑任何文件之前**运行 `scripts/snapshot.py`；`snapshot_log.jsonl` 的 `recorded_at` 即正式触发时间 | `2026-12-30T20:59:49+08:00` |
| 时间格式 | ISO-8601 带时区（本机 `+08:00`）；无精确值时记 `window` 并标 `precision` | `timeline.json` |
| 提交信息 | `docs(help): <动作>` | `docs(help): normalize user-facing help pages and drop dev/debug details` |
| 远端备份目录 | `/opt/plant_virus_db/deploy_backups/<YYYYMMDD>_<HHMM>_<label>/` | `20261230_2126_help_norm` |
| 证据目录 | `evidence/`（哈希、测试记录、线上报告、环境） | 见 README |

## 1. 步骤（S0–S10）

### S0 改前快照（触发点）

```powershell
# 在本目录内执行；默认写入 ./before 并追加 snapshot_log.jsonl
python scripts/snapshot.py
```

- 纳入清单：`files.txt`（源数据 / 生成器 / help 页面 / 契约测试）。
- 如果没有使用脚本而手工备份（本次流程的历史做法），固化时把备份文件放入 `before/` 并生成 `before/MANIFEST.sha256`。

### S1 修改单一事实源与生成器

- 生成类帮助页：改 `data/site/analysis_tools.json`（文案/字段）、`scripts/build_analysis_docs.py`（模板/生成逻辑）、`scripts/site_pages.py`（head description）。
- 规则：**页面里能由数据算出的数字/名单不手写**（101 tools、13/6/3、78 datasets、参考库计数等只来自数据/注册表）。

### S2 重新生成并自检

```powershell
python scripts/build_analysis_docs.py            # 重新生成 3 页
python scripts/build_analysis_docs.py --check    # 必须 OK
```

改了 head 元数据/描述时：`python scripts/build_site_meta.py`（如全站被并发改动影响，至少确认本任务页面的 diff 只包含预期属性）。

### S3 清理手写帮助页

- 删除：源码路径（`src/...` `scripts/...` `data/...`）、端口/回环地址、部署栈（systemd/gunicorn/uvicorn/nginx）、内部库/环境变量（SQLite 路径、`PVDB_ROOT`、`DATA_VERSION`、`FOLDWEB_*`、`PVDB_AGENT_ADMIN_KEY`）、构建/测试命令、生成器警告条（Generated file / do not edit）、内部字段/registry 措辞。
- 保留：用户可执行的客户端命令（`python skills/...`、`pip install`）、公开 API/端点、工具目录行（注册表原文）、公开数据文件链接。
- 语言：`data-i18n` 必须恰好 `en|zh` 两段非空；新增/改文案两端同步。

### S4 更新契约测试

- 改了页面文案 → 同步改断言（旧断言若在校验“将被删除的开发信息”，改为正向断言新内容 + 负向禁止旧内部信息）。
- 新增/修改文案后确认 `tests/test_help_docs_facts.py::test_help_pages_are_free_of_developer_and_debug_details` 仍通过；确实属于用户内容的个别词，按“原因+对应测试+复核日期”加入测试白名单，不得放开整类规则。

### S5 质量闸门（必须全绿）

```powershell
python scripts/build_analysis_docs.py --check
python scripts/build_site_meta.py --check
python scripts/build_static_manifest.py --check
python scripts/test_public_metadata.py
python src/agent/agent_runtime/check_docs.py
python scripts/check_site_quality.py --quiet
python -m pytest -q -p no:cacheprovider tests/test_analysis_tools_schema.py tests/test_help_implementation.py tests/test_pvdp_public_help.py tests/test_help_docs_facts.py tests/test_static_manifest.py
```

或一次运行聚合闸门：`python scripts/check_help_docs.py`（工作流 `workflows/help-docs-contract.yml` 调用的就是它）。

闸门矩阵：

| 闸门 | 防什么 | 失败意味着 |
|---|---|---|
| `build_analysis_docs.py --check` | 生成页与 schema 漂移 | schema 改了没重新生成 |
| `build_site_meta.py --check` | head/OG/JSON-LD 与注册表不一致 | 手改 head 或改了 site_pages 没回写 |
| `build_static_manifest.py --check` | manifest 与磁盘文件不一致 | 改了站点文件没重建 manifest |
| `test_public_metadata.py` | client-manifest / 公开客户端包契约 | api.html 的 13/6/3 或包内容对不上 |
| `check_docs.py` | MCP 工具数/工具表与注册表不一致 | mcp.html 的 `tools:begin/end` 或 README 与注册表漂移 |
| `check_site_quality.py` | 死链、结构、页面质量 | 新增坏链接/结构损坏 |
| 契约 pytest | 计数、双语、id 唯一、泄漏规则 | 事实或规范回退 |

### S6 提交（只暂存本任务文件）

```powershell
git add -- <files.txt 里的 17 个路径，或实际改动清单>
git diff --cached --check     # 空白/行尾检查
git commit -m "docs(help): <动作>"
```

- **绝不** `git add -A`（工作区常有其他会话的大量未提交修改）。
- 生成页与源（schema/生成器）必须在同一个提交里。
- 如发现行尾被写成 CRLF：转 LF 后 `git commit --amend --no-edit` 再推。

### S7 推送

```powershell
git push origin HEAD:fix/web-ai-db-connectivity
git ls-remote origin refs/heads/fix/web-ai-db-connectivity   # 确认远端 hash == 本地
```

### S8 部署（静态帮助页）

```powershell
# 8a. 远端备份（改前！）
#     备份目录名：/opt/plant_virus_db/deploy_backups/<YYYYMMDD>_<HHMM>_help_norm
#     复制 11 个待覆盖页面到备份目录的相同相对路径
# 8b. 上传（本地 src/web/site/help/ → 远端同路径）
scp -q api-tools.html api.html explorer.html fold.html implementation.html index.html mcp.html orfann.html output-formats.html parameter-wiki.html resources.html root@39.106.101.94:/opt/plant_virus_db/plant_virus_db_pipeline/src/web/site/help/
# 8c. 逐文件比对本地/远端 sha256（必须全部一致）
# 8d. 远端重建静态清单并自检
ssh root@39.106.101.94 "cd /opt/plant_virus_db/plant_virus_db_pipeline && python3 scripts/build_static_manifest.py && python3 scripts/build_static_manifest.py --check"
# 8e. 把远端新文件的哈希写入备份目录 DEPLOY_MANIFEST.sha256（供审计/回滚比对）
```

> 并发提醒：多会话共享同一工作区/服务器时，**每次部署前后都重新核对线上哈希**，他人的在途部署可能重建 manifest。纯静态帮助页改动无需重启 nginx；未触及 Python 服务代码时 MCP 服务不动。

### S9 线上校验（部署后）

```powershell
python docs/operations/help-normalization-20261230/scripts/verify_online.py
# 生成/更新 evidence/live_verify.json；必须 RESULT: PASS
# 校验项：
#  - after/ 记录的 11 页：HTTP 200 且 sha256 与快照一致
#  - 线上 manifest 列出的全部 /help/*.html（36 页）：200 且与 manifest 哈希一致
#  - 36 页可见文本/属性：dev/debug 泄漏规则 0 命中
#  - POST /mcp 无 token → 401 且提及 /help/mcp.html；GET /mcp → 401；/api/v1/openapi.json → 200
```

补充人工/脚本项：抽查关键计数（`101 tools`、`13 tools / 6 resources / 3 prompts`）、旧计数列表 0 命中、站内同源链接 0 个 4xx/5xx。

### S10 过程归档

- 更新 `timeline.json`（新增事件：触发时间 + 证据）、`evidence/*`（哈希/测试/线上报告/部署 manifest）。
- 用 `git show <commit> --format=fuller > patch/<commit>.patch` 保存补丁。
- 重新生成根 `MANIFEST.sha256`（覆盖本目录除自身外全部文件）。
- 把本目录提交并推送（`docs(operations): archive help-normalization-20261230 process backup`）。

## 2. 回滚手册

| 场景 | 操作 |
|---|---|
| 只回滚部分本地文件 | `python scripts/restore.py --source before --files <p1> <p2> --apply`（先不带 `--apply` 预览） |
| 本地整体回到清理前 | `python scripts/restore.py --source before --apply`，然后 `git status --short` 审核 |
| 重新应用规范化版本 | `python scripts/restore.py --source after --apply` |
| git 历史回退 | `git revert --no-edit <commit>`（或 `git checkout <commit>~1 -- <paths>` 后新提交） |
| 线上回滚 | 从 `/opt/plant_virus_db/deploy_backups/<ts>_<label>/` 把旧页面 `cp -p` 回 `src/web/site/help/`，再跑 `python3 scripts/build_static_manifest.py && --check` |
| 回滚后确认 | 重跑 `python scripts/verify_online.py`（预期新内容标记消失；如需可临时改 `after/` 期望） |

回滚同样要遵守：先备份当前状态（避免二次丢失）、只暂存本任务文件、留一条回滚记录到本目录 `timeline.json`。

## 3. 守则（Do / Don't）

**Do**
- 改前先 `snapshot.py`；改后跑 `scripts/check_help_docs.py`；部署后跑 `scripts/verify_online.py`。
- 事实类文字只认 `data/site/analysis_tools.json`、`agent_runtime` 注册表、`NUMBERS.md`、`coverage_summary.json` 等单一事实源。
- 允许的例外写进测试注释与 README：`mcp.html` conversation_search 行（注册表原文）、`resources.html` 第三方 NCBImeta 的 local SQLite、`api.html` 客户端 `python skills/...`。
- 每次过程备份都保留 `before/`、`after/`、`timeline.json`、`MANIFEST.sha256`、`patch/`。

**Don't**
- 不手改生成页（`parameter-wiki.html`、`output-formats.html`、`api-tools.html`）或 `<!-- tools:begin -->…<!-- tools:end -->` 区块。
- 不在帮助页写源码路径、端口、systemd/gunicorn/uvicorn/nginx、内部 SQLite/环境变量、构建/测试命令、“Generated file / do not edit / single source of truth”。
- 不在脏工作区 `git add -A`；不把生成页与源拆成两个提交。
- 不静默部署：没有远端备份 + 哈希核对 + `verify_online.py PASS` 不算完成。

## 4. 工作流文件

- 参考工作流：`workflows/help-docs-contract.yml`
  - 触发：push / pull_request（路径过滤到 help 页面、生成器、schema、契约测试、`docs/operations/**`）+ `workflow_dispatch`
  - 作业：`docs-contract` → 安装依赖后运行 `python docs/operations/help-normalization-20261230/scripts/check_help_docs.py`
  - 启用：复制到 `.github/workflows/help-docs-contract.yml`，并在分支保护里把 `docs-contract` 设为 required check
- 也可把 `scripts/check_help_docs.py` 或其中的命令清单挂到本地 pre-push 钩子 / pre-commit，保证提交前即失败。
