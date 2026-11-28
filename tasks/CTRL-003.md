# CTRL-003 产品基线升级与总体架构重建

**已完成，待项目负责人验收。** 2026-11-29，00 Project Control。分支 `task/ctrl-003-baseline-revision`，Worktree 为主仓库下的 `.worktrees/ctrl-003`。提交可通过 `git log --oneline task/ctrl-003-baseline-revision` 查询。

负责人正式任务输入 D01–D07 授权扩展产品范围并集成固定研究文档。已核对主仓库分支、历史提交、Worktree 与忽略规则，读取 AGENTS、v0.1、任务规范及[全部固定研究原件](../docs/research/integration-v02.md)。研究与基线相符，检查时各原工作区干净。

交付[产品 v0.2](../docs/product/product-v0.2.md)、[架构](../docs/architecture/overview.md)、[决策](../docs/decisions/README.md)、[领域契约](../core/contracts/domain-v02.md)、[接口](../docs/architecture/module-interfaces-v02.md)、[路线及下一轮五项任务草案](../docs/roadmap/phase-1.md)、[验证登记](../docs/roadmap/validation-v02.md)。同步更新工程入口及两处新模块职责说明。

验收范围为文档与工程组织。核验 Git 提交及研究原件 blob、所有 Markdown 相对路径、改动范围与空白差异，按提交文件生成仓库外 ZIP 并核对内容。产品运行、生产依赖和性能试验留给已定义的后续验证任务。
