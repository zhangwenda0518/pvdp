# AI-DLC 参考模板（参考件，未启用 CLI）

本目录是从 [awslabs/aidlc-workflows](https://github.com/awslabs/aidlc-workflows)
(v2.12.0，commit `b677a0aa14681e3273dbc1772420569aeb84fb96`, MIT-0) 原样复制的 4 份模板，
仅作 PVDP 工作流的参考资料，**不安装 `aidlc` CLI、不引入其运行时/状态目录**。

| 文件 | 在 AI-DLC 中的角色 | 在 PVDP 的用法 |
| --- | --- | --- |
| [state-template.md](state-template.md) | `aidlc-state.md` 的 section/field 契约：项目信息、scope 配置、阶段进度、续跑点 | 写 `docs/operations/<date>-<slug>-state.md` 时对齐字段（Project/Type/Scope/Stages/Progress/Current Status/Resume Point） |
| [audit-format.md](audit-format.md) | 145 个审计事件的事件名、字段、触发时机（事件名必须逐字匹配） | 只取最小子集：`STAGE_STARTED`、`STAGE_COMPLETED`、`GATE_APPROVED`、`REVIEW_COMPLETED`、`SENSOR_PASSED`/`SENSOR_FAILED`、`VERIFICATION_COMMAND_RECORDED`、`DECISION_RECORDED`、`ARTIFACT_UPDATED` |
| [aidlc-bugfix.md](aidlc-bugfix.md) | `bugfix` scope 定义（Minimal depth，`existing_code: true`） | 小修/热修任务的流程参照：复现 → 最小改动 → 回归测试 → 部署核对 |
| [stage-protocol-learnings.md](stage-protocol-learnings.md) | Learnings 协议：每次人工纠正后在审批点把可复用的纠正沉淀为规则 | 把审核/评审批注转成 `docs/AGENT_FAILURE_ANALYSIS.md` 的新行，或 `AGENTS.md` 的硬规则 |

## 使用约定

- 这些是**参考资料**，不是可执行模板：其中的 `{{INVOKE}}`、`tools/aidlc-*.ts` 等占位符在 PVDP 不存在。
- PVDP 自身的工作流契约以仓库内文档为准：[AGENTS.md](../../AGENTS.md)、[docs/HELP_DOCS_CONTRACT.md](../HELP_DOCS_CONTRACT.md)、
  [docs/AGENT_DEPLOYMENT_MAPPING.md](../AGENT_DEPLOYMENT_MAPPING.md)、[docs/AGENT_FAILURE_ANALYSIS.md](../AGENT_FAILURE_ANALYSIS.md)、
  [docs/AGENT_EVALUATION_PROTOCOL.md](../AGENT_EVALUATION_PROTOCOL.md)。
- 第一个实例见 [walkthrough-20261231-ai-summary/](walkthrough-20261231-ai-summary/)（`state.md` + `audit.jsonl`）。
- walkthrough 只用于**高风险改动**（`state.md` 当模板）；`audit.jsonl` 记最小事件子集即可，不必逐条写满。
  检查器 `python scripts/check_aidlc_artifacts.py` 手动运行，不接 CI。

## 许可

上游为 MIT-0（无署名要求）；此处保留来源与 commit 以便溯源。若上游模板更新，按需重新取用并更新 commit 号。
