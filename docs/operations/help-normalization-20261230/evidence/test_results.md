# 测试与检查记录（2026-12-30）

所有命令均在仓库根目录执行（Windows PowerShell 7 / Python 3.12）。记录的是最终结论。

## 1. 生成器与元数据自检

| 命令 | 结果 |
|---|---|
| `python scripts/build_analysis_docs.py --check` | OK（3 个生成页 up to date） |
| `python scripts/build_site_meta.py --check` | 本任务 3 个生成页 = ok；全站其余页面当时因**另一并发会话在 `scripts/build_site_meta.py` 新增 `data-pvdp-*` 属性尚未全量回写**报 CHANGED（非本任务改动；本任务 7 个手改页逐页校验：除该待回写属性外与生成器输出一致） |
| `python scripts/build_static_manifest.py --check` | OK（工作区重建后 429 files 与本地磁盘一致；线上重建后 436 files） |
| `python scripts/test_public_metadata.py` | OK（4 tests） |
| `python src/agent/agent_runtime/check_docs.py` | `OK: 101 tools match .../README.md, .../mcp.html` |
| `python scripts/check_site_quality.py --quiet` | `PASS — 101 pages, 0 warnings`（232,767 file link hits，0 missing） |

## 2. 契约测试

```
python -m pytest -q -p no:cacheprovider tests/test_analysis_tools_schema.py tests/test_help_implementation.py tests/test_pvdp_public_help.py tests/test_help_docs_facts.py
# 52 passed, 1 skipped
```

补充批次（agent runtime / web review / pvdp tour / static manifest / ui copilot / agent interfaces / workbench browser 等）：

- 第一批：163 passed，1 failed（`test_repository_static_manifest_is_current`：页面改动后 manifest 未重建）；重建 `scripts/build_static_manifest.py` 后 `tests/test_static_manifest.py` → **6 passed**
- `tests/test_agent_workbench_browser.py` + `tests/test_agent_interfaces.py` → **13 passed**
- 文档/MCP/技能批次（`test_mcp_new_tools.py`、`test_agent_external_mcp.py`、`test_agent_skills_*`、`test_website_capabilities.py`、`test_static_parity.py`、`test_agent_website_rag_consistency.py` 等）→ **107 passed, 1 skipped**
- 全量 `pytest -q` 曾尝试一次，进程在约 47% 处异常终止且无 failure 摘要（并发会话资源竞争，环境问题）；未作为结论。

## 3. 新增的防回流测试

`tests/test_help_docs_facts.py::test_help_pages_are_free_of_developer_and_debug_details`

- 扫描全部 `src/web/site/help/*.html` 的可见文本与 `data-i18n* / title / aria-label / alt / placeholder`
- 禁止：仓库路径（`src/…` `scripts/…` `data/site/…` 等）、回环地址与端口（`127.0.0.1` `localhost` `:50xx` 等）、部署栈（`systemd` `gunicorn` `uvicorn` `nginx` `journalctl` `supervisor` `rsync` `sudo` `root@`）、内部库/路径（`SQLite` `WAL mode` `PVDB_ROOT` `PVDB_API_CACHE` `FOLDWEB_*` `PVDB_AGENT_ADMIN_KEY`、`/opt/` `/var/lib/` `/etc/` `*.service` `*.conf`）、开发措辞（`single source of truth` `do not edit` `generated file` `source tree` `check_docs` `smoke test` `unit test` `TODO` `FIXME` `debug` `internal catalog` `admin-only` `production hardware` `analysis_tools.json` `pvdb-analysis-tools` 等）、`DATA_VERSION`、构建/测试命令
- 仅三处白名单（测试内逐条注释）：`mcp.html` 的 `conversation_search` 工具行（注册表原文，`check_docs` 要求一致）、`resources.html` 第三方工具 NCBImeta 的 local SQLite 描述、`api.html` 客户端命令 `python skills/...`

## 4. 线上验证（部署后）

- 线上 `manifest-static.json` 拉取 / 逐页抓取（`scripts/verify_online.py`，见 `evidence/live_verify.json`）：
  - `after/` 快照中的 11 个页面：**11/11 HTTP 200 且 sha256 与快照一致**
  - 线上 manifest 列出的 `/help/*.html`：**36/36 HTTP 200 且与 manifest 哈希一致**
  - dev/debug 泄漏扫描：**36 页，0 命中**
  - MCP/REST：`POST /mcp` 无 token → 401 且响应提及 `/help/mcp.html`；`GET /mcp` → 401；`GET /api/v1/openapi.json` → 200（OpenAPI 3.0.3，247 paths）
- 11 个已部署页面的全部 111 条同源站内链接：**0 条 4xx/5xx**
- 线上旧计数扫描（`66-tool` `69 tools` `76 tools` `98 tools` `75 datasets` `21-tool` `31 tools` 等）：**0 命中**
