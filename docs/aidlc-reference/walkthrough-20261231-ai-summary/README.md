# P1 走查：bugfix scope 实测（2026-12-31）

把 `awslabs/aidlc-workflows` 的 `bugfix` scope 手工套在 PVDP 的真实修复
`c1b030c776`（fix(ai-summary): harden LLM token budget, dedupe ORFANN button, allow Vina WASM eval）上，
验证「需求契约 → 改动 → 测试 → 部署」这条流程与 PVDP 现有工作流（pytest + CI `--check` + `CHANGELOG` 部署记录 + 部署映射文档）的差异。

## 文件

| 文件 | 内容 |
| --- | --- |
| [state.md](state.md) | 按 [state-template.md](../state-template.md) 字段手工填写的状态：Scope 配置、AC1–AC5、Stage Progress、Verification、Findings |
| [audit.jsonl](audit.jsonl) | 最小审计事件子集（事件名沿用 [audit-format.md](../audit-format.md)：`WORKFLOW_STARTED` / `STAGE_STARTED` / `STAGE_COMPLETED` / `SENSOR_PASSED` / `SENSOR_FAILED` / `STAGE_AWAITING_APPROVAL` / `STAGE_SKIPPED` / `RULE_LEARNED` / `WORKFLOW_COMPLETED`） |

## 结论（一句话）

- 流程本身值得保留：**commit 级自洽**（13 处 `?v=e1ca020482a6` + manifest sha256 一致；`tests/test_tool_ai_summary.py` 5 passed）。
- 走查真实抓出一个 gate 级问题：**工作区未验证** —— 未提交编辑改动了 `tool-ai-summary.js`（48349 B，sha `bd4ac286676b…`），
  `manifest-static.json` 仍停留在 `e1ca020482a6…`（47605 B），`python scripts/build_static_manifest.py --check` **8 项 FAIL**。
- 部署证据缺失：该 commit 没有 `CHANGELOG.md` 部署记录，`deploy/nginx/` 是旧副本且 `/docking/wasm/` 未引用 `pvdb_sec_eval.conf`；
  生产核对命令见 `state.md`「待人工核对」。
- **后续（2026-12-31 11:50）**：走查发现的工作区编辑已提交为 `e43141b900`（同步 `?v=bd4ac286676b` 与 manifest）；
  HEAD 上 `manifest-static.json` 与文件一致。PR 级检查已落到 `.github/workflows/site-docs-check.yml`。

## 对比：AI-DLC 要求 vs PVDP 现状

| AI-DLC bugfix scope | PVDP 已有 | 需要补的 |
| --- | --- | --- |
| requirements-analysis 产出落盘的验收契约 | commit message / PR 描述 | 把 AC 写入 `state.md`（本目录即模板） |
| build-and-test 的 sensor 结果 | pytest + `--check` 脚本 | PR 级跑三条 `--check`：已新增 `.github/workflows/site-docs-check.yml` |
| deployment-pipeline/execution 的人工 gate | 部署映射文档 + `CHANGELOG.md` | 每次热修在 `CHANGELOG.md` 记部署条目（备份目录 / 重启服务 / 验证命令） |
| learnings | `docs/AGENT_FAILURE_ANALYSIS.md` | 把 `RULE_LEARNED`（改 `src/web/site/lib/*.js` 必须重生成 manifest）写入根 [AGENTS.md](../../../AGENTS.md) §3 |
