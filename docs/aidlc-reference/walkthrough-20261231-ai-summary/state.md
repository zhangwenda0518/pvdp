# AI-DLC State Tracking — PVDP bugfix 实例（commit c1b030c776）

> 按 [state-template.md](../state-template.md) 的字段契约手工填写，
> 是对 `c1b030c776`（fix(ai-summary): harden LLM token budget, dedupe ORFANN button, allow Vina WASM eval）
> 的**回溯走查**。事件流水见同目录 [audit.jsonl](audit.jsonl)；范围说明见 [README.md](README.md)。
> 不是 AI-DLC 引擎生成物，不含其运行时状态目录。

## Project Information
- **Project**: PVDP — Plant Virus Database Platform（Brownfield）
- **Project Type**: Brownfield
- **Scope**: bugfix
- **Start Date**: 2026-12-31T02:24:46+08:00（被测 commit 时间）；走查时间 2026-12-31T11:46:14+08:00
- **State Version**: 8（模板参考值）
- **Active Agent**: manual walkthrough
- **Worktree Path**: (none — 在主工作区复核)

## Scope Configuration
- **Stages to Execute**: initialization（3：workspace-detection, workspace-scaffold, state-init）；reverse-engineering；requirements-analysis；code-generation；build-and-test；deployment-pipeline；deployment-execution
- **Stages to Skip**: ideation 全部 7（intent-capture, market-research, feasibility, rough-mockups, scope-definition, team-formation, approval-handoff）；inception 其余 7（user-stories, units-generation, domain-design, contract-design, refined-mockups, practices-discovery, delivery-planning）；construction 其余 5（functional-design, nfr-requirements, nfr-design, infrastructure-design, ci-pipeline）；operation 其余 5（environment-provisioning, observability-setup, incident-response, performance-validation, feedback-optimization）
- **Depth**: Minimal
- **Test Strategy**: Minimal
- **Guard Policy**: off (from scope bugfix)
- **Sensors**: on (from scope bugfix)
- **Plan Approval**: on (from scope bugfix)
- **Learnings**: off (from scope bugfix)
- **Review Cap**: advisory (from scope bugfix)
- **Collaborators**: off (from scope bugfix)

## Requirements Contract（requirements-analysis 产出）

**缺陷（3 个症状）**

1. `src/tools/virus_primer/tool_ai_summary.py::generate_summary` 只调用一次 LLM；`max_tokens` 上限被夹到 2048（默认 1400）。
   Reasoning 模型先消耗隐藏推理 token，五段 JSON 在 `finish_reason=length` 时被截断 → `parse_summary` 返回 None → 回退
   `deterministic_fallback`（reason `invalid_llm_json`）。
2. ORFANN 结果页的 AI Summary 按钮重复：`tool-ai-summary.js` 的 ORFANN 配置用 `headings: ['#result-card h2']`，
   命中多个 h2（每个结果都长一个按钮）。
3. `/docking/wasm/` 使用 `snippets/pvdb_sec.conf`（无 `'unsafe-eval'`），Vina embind 无法注册类型。

**「已修复」的验收标准**

| # | 验收标准 | 证据 |
| --- | --- | --- |
| AC1 | 截断回复时以更大预算重试一次；仍失败才回退 `deterministic_fallback`。默认预算 2400（夹在 700–4096），重试 +900，上限 4096 | `tool_ai_summary.py:223-259`；`ui_copilot.py` 默认 3072、摘要上限 2600 |
| AC2 | ORFANN 只锚定 `#result-card > .inline-result-head h2`（每个结果一个按钮） | `src/web/site/lib/tool-ai-summary.js`（ORFANN 规则 `headings`） |
| AC3 | `/docking/wasm/` 改用 `snippets/pvdb_sec_eval.conf`（仅该 location 允许 `'unsafe-eval'`；其余 location 继续 `pvdb_sec.conf`） | `src/web/deploy/plant-virus.conf:102`；新增 `snippets/pvdb_sec_eval.conf` |
| AC4 | `tool-ai-summary.js` 内容哈希同步到全部引用页（`?v=e1ca020482a6`）并更新 `manifest-static.json` | `git grep e1ca020482a6 HEAD`（13 处）；manifest 条目 `sha256=e1ca0204…` |
| AC5 | 回归测试覆盖「截断后重试更大预算」 | `tests/test_tool_ai_summary.py::test_generate_summary_retries_truncated_reply_with_larger_budget` |

## Stage Progress
- [x] workspace-detection / workspace-scaffold / state-init — 走查前已有仓库与本文件（手工代替初始化 stage）
- [x] reverse-engineering — 修复前实现：`generate_summary` 单次调用（`budget=max(512, min(2048, ...))`）；ORFANN `headings: ['#result-card h2']`；nginx `/docking/wasm/` 引用 `snippets/pvdb_sec.conf`
- [x] requirements-analysis — AC1–AC5（见上）
- [x] code-generation — `git show --stat c1b030c776`：21 files changed, 88 insertions(+), 43 deletions(-)
- [x] build-and-test — 见「Verification」
- [?] deployment-pipeline — 仓库内无该 commit 的生产部署记录（`CHANGELOG.md` 顶部是另一改动）；`deploy/nginx/plant-virus.conf` 为旧副本（`?? deploy/nginx/`），其中 `/docking/wasm/` 块未引用 `pvdb_sec_eval.conf`
- [?] deployment-execution — 待人工核对生产是否已 reload nginx / 发布资产（见「待人工核对」）
- [x] learnings（off，但走查发现应沉淀 1 条规则 — 见 audit.jsonl `RULE_LEARNED`）

## Verification（2026-12-31 走查实测）

| 命令 | 结果 |
| --- | --- |
| `git show --stat c1b030c776` | 21 files, +88/−43 |
| `git grep -n e1ca020482a6 HEAD` | 13 处引用一致（含 manifest-static.json） |
| `python -m pytest tests/test_tool_ai_summary.py -q` | **5 passed in 0.15s**（测试文件相对 HEAD 未修改） |
| `python -m pytest tests/test_web_review_20261226.py -q` | **13 passed in 0.45s**（该测试文件在工作区为 untracked 新文件，含 `pvdb_sec_eval` 断言） |
| `python scripts/build_static_manifest.py --check` | **FAIL**：8 处 mismatch；含 `/lib/tool-ai-summary.js (manifest=47605 disk=48349)` |
| 工作区 `sha256(src/web/site/lib/tool-ai-summary.js)` | `bd4ac286676b…`（48349 B）≠ 已提交 `e1ca020482a6…`（47605 B） |

## Findings（gate 结论）

1. **commit 级自洽**：`c1b030c776` 内 13 处 `?v=e1ca020482a6` 与 manifest sha256 一致；回归测试覆盖 AC1/AC5。
2. **工作区级未验证（阻塞）**：走查时工作区有 1865 条 git 状态记录；`tool-ai-summary.js` 已被未提交改动
   （CSS 字体属性重写 + Primer 设计页 `#verdict` 可见性判断），使 `manifest-static.json` 过期，`build_static_manifest.py --check` 8 项 FAIL。
   按 `SENSOR_FAILED` 处理：需 `python scripts/build_static_manifest.py` 重生成并重跑 `--check`，或清理无关改动。
   **后续（2026-12-31 11:50）**：该批编辑已提交为 `e43141b900`（fix(ai-summary): polish panel typography and wait for VHIR design results），
   同步 `?v=bd4ac286676b` 与 `manifest-static.json`；复核 HEAD：`lib/tool-ai-summary.js` 的 sha256 与 manifest 条目一致。
   走查当时的失败状态保留为历史记录。
3. **部署证据缺失**：AC3/AC4 涉及 nginx 片段与静态资产哈希，仓库内无该 commit 的部署/复核记录，也未见
   `CHANGELOG.md` 部署条目（顶部是 `2026-12-31 Plan A` 条目）。

## 待人工核对（deployment-execution）

```bash
# 1) 生产 nginx 是否已加载 eval 片段（看 /docking/wasm/ 的 CSP 是否含 'unsafe-eval'）
curl -sI https://plantvirusdb.top/docking/wasm/ | grep -i content-security-policy
# 2) 线上资产版本与哈希（HEAD `e43141b900` 起期望 bd4ac286676b…；走查当时为 e1ca020482a6…）
curl -s https://plantvirusdb.top/lib/tool-ai-summary.js | sha256sum
# 3) nginx 配置语法（在服务器上）
sudo nginx -t && sudo systemctl reload nginx
```

## Current Status
- **Lifecycle Phase**: OPERATION
- **Resume Point**: deployment-pipeline（核对生产 nginx + 资产发布）
- **Blocking Sensor**: `static-manifest`（工作区；已由 `e43141b900` 关闭，HEAD 上 manifest 与文件一致）

## 与现有工作流的对比

| AI-DLC bugfix scope 要求 | PVDP 现状 | 走查暴露的差距 |
| --- | --- | --- |
| state 记录 + 续跑点 | 无统一 state；靠 commit message + `CHANGELOG.md` | commit message 不记录部署/验证状态，跨 session 需要重读 diff |
| 每 stage 的验收契约 | 有回归测试，但验收标准只散在 commit message | AC 未落盘，后续改动（如工作区的 CSS 编辑）不会对照 AC 检查 |
| sensors（static-manifest / claim-sources 等） | `docs-drift-nightly.yml` 只夜间跑 `--check` | 工作区/PR 级不跑 manifest `--check`，导致过期 manifest 未被立即拦住 |
| 部署 stage 的人工确认 | `CHANGELOG.md` 手工记录、部署映射文档 | 该 commit 没有部署记录，证据缺失 |
