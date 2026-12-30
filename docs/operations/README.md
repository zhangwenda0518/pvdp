# docs/operations — 过程备份索引

本目录集中存放“文档/站点清理与规范化”的过程备份：每次流程一个子目录，包含改前/改后快照、触发时间线、命令脚本、工作流文件、验证证据与校验清单，用于后续复盘、复用和回滚。

| Process ID | 日期 | 主题 | 提交 | 入口 |
|---|---|---|---|---|
| `help-normalization-20261230` | 2026-12-30 | help 页面去除开发/调试/部署信息 + 工具数量契约同步 + 新增加固测试 | `8f1b09dee0` | [README](help-normalization-20261230/README.md) · [SOP](help-normalization-20261230/WORKFLOW.md) · [时间线](help-normalization-20261230/timeline.json) |

## 约定

- 目录：`docs/operations/<area>-<YYYYMMDD>/`（同日多次加 `b/c` 后缀）
- 必备文件：`README.md`、`WORKFLOW.md`、`timeline.json`、`MANIFEST.sha256`、`before/`、`after/`、`scripts/`、`workflows/`、`evidence/`
- 改前先跑 `scripts/snapshot.py`，改后跑 `scripts/check_help_docs.py`，部署后跑 `scripts/verify_online.py`
- 校验：进入某个流程目录后 `sha256sum -c MANIFEST.sha256`（清单不含自身）
