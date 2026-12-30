## 内容修订 / Content overlay

- Page slug:
- Language (`zh` / `en`):
- Overlay file: `content/overlays/<slug>.<lang>.json`
- Sections changed:
- Base version (`data_version`):
- Related ICTV / DPV / EPPO record:

## 依据 / Sources

- [ ] DOI / PMID / URL:
- [ ] DPV no.:
- [ ] EPPO code:
- [ ] ICTV report / MSL:

## 审核清单 / Review checklist

- [ ] 来源可访问，DOI/PMID 正确
- [ ] 不与 ICTV 分类冲突；如与 DPV/EPPO 冲突，已在 overlay 中并列说明
- [ ] 没有把 AI 推断、未验证的宏基因组记录写成事实
- [ ] 保留了原有引用；新增事实逐条有来源
- [ ] `base_version` 未过期
- [ ] 文本可按 CC BY-SA 4.0 使用；第三方图文许可已确认
- [ ] 审核后在 overlay 中填写 `reviewed_by`

## 备注 / Notes

<!-- 审核意见、需要作者补充的内容 -->


## Help / 文档规范化检查（改 src/web/site/help、生成器或契约测试时必填）

- [ ] 已运行 `python scripts/help_docs_snapshot.py --update`（如为有意的文案/结构修改）并提交 `data/contracts/help_pages_snapshot.json`
- [ ] 已运行 `python scripts/check_help_docs.py` 且全部通过（或注明仅因他人未提交改动导致的本地红项）
- [ ] 生成页（parameter-wiki / output-formats / api-tools）与 mcp.html 的 tools 区块未被手改；改动来自 SSOT + 生成器
- [ ] 没有把源码路径、端口、部署栈、内部 DB/环境变量、构建命令或开发/调试措辞写回用户可见帮助页（例外见 docs/HELP_DOCS_CONTRACT.md 第 3 节）
- [ ] 如涉及线上部署：已用 `scripts/deploy_help.sh` 备份+部署，并跑 `python scripts/verify_help_online.py` 得到 PASS
