# PVDP PR review prompts（五个 lens）

从 [awslabs/aidlc-workflows](https://github.com/awslabs/aidlc-workflows) 的 `ai-pr-review-*` prompt 套件
（commit `b677a0aa14681e3273dbc1772420569aeb84fb96`，MIT-0）改造为 PVDP 语境，**适配仓库自身契约**
（[AGENTS.md](../../AGENTS.md)、[docs/HELP_DOCS_CONTRACT.md](../../docs/HELP_DOCS_CONTRACT.md)、
[docs/AGENT_THREAT_MODEL.md](../../docs/AGENT_THREAT_MODEL.md)），不保留上游 AI-DLC 特有的规则。

| 文件 | 对应上游 lens | 审查什么 |
| --- | --- | --- |
| [pvdp-pr-review-direction.md](pvdp-pr-review-direction.md) | `ai-pr-review-direction` | 改动是否匹配 PR 声称的目的，有无越界/半成品 |
| [pvdp-pr-review-scope.md](pvdp-pr-review-scope.md) | `ai-pr-review-scope` | 影响面与契约：分层边界、生成物、哈希、测试、双语文档 |
| [pvdp-pr-review-security.md](pvdp-pr-review-security.md) | `ai-pr-review-security` | 密钥、鉴权/IDOR、agent 工具与提示注入面、SSRF/路径、CSP |
| [pvdp-pr-review-ux.md](pvdp-pr-review-ux.md) | `ai-pr-review-user-experience` | 帮助页文案与 SSOT、双语、可访问性、性能预算、措辞诚实性 |
| [pvdp-pr-review-prompt-injection.md](pvdp-pr-review-prompt-injection.md) | `ai-pr-review-prompt-injection` | 模型消费的不可信内容注入、系统规则弱化、引用/弃答契约 |

## 用法

1. 取 PR diff（`git diff origin/main...HEAD`）、PR 描述与 commit 列表。
2. 把对应 lens 文件全文 + diff + 描述交给模型（一次一个 lens；五个 lens 独立跑，避免互相污染）。
3. 汇总各 lens 的 `[P0]–[P3]` findings；人工决定是否阻塞合并。

这些 prompt 是**辅助评审**，不替代 CI 闸门（仓库的 `help-docs-contract.yml`、`docs-drift-nightly.yml`、
`data-integrity.yml`、`python-package-conda.yml` 等仍是权威）。模型输出不得直接当作合并许可。
