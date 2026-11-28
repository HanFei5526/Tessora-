# CTRL-002 跨模块架构评审

| 项目 | 内容 |
| --- | --- |
| 状态 | 待验收，待项目负责人确认决策 |
| 主责 | 00 — Project Control |
| 阶段 | Phase 1，研究与契约草案 |
| 分支 | `task/ctrl-002-architecture-review` |
| Worktree | `E:\Tessora（序格）\.worktrees\ctrl-002` |
| 基线 | `main` · `b7e5a70966514ceec56973463ea6956f1a59af2a` |
| 研究输入 | PROD-001 `e627cde8fbed18cfe5ccdcfabf1377ba49a37369`；GEO-001 `18a1179ef4c9a8b62d1b915a9f4c367090cb4db4`；DES-001 `3f451792d81e96d8ab858d0af6886c03fe70c186` |
| 集成 | 本任务仅提交独立评审分支，待验收；三项研究保持独立 |

## 目标、范围与验收

- 在不切换研究 Worktree 的情况下，按固定提交读取全部研究成果及任务记录。对照产品定义，写明各专业研究的证据、局限、遗留与工程交接。
- 独立复核关键几何、指标及多目标算例。区分文档研究验收与产品功能验收。
- 交付四路线技术比较、数据和接口草案、完整 Phase 1 与首个闭环建议、六方向下一轮任务及独立决策清单。
- 改动范围为本任务记录、评审及契约草案、实施计划和待决策清单。技术和架构建议需负责人确认。

## 交付

| 文件 | 用途 |
| --- | --- |
| [研究评审](../docs/architecture/research-review.md) | 研究分支、12 份原件、验收结论及独立复算 |
| [技术路线评审](../docs/architecture/technical-options.md) | A–D 技术比较、运行位置、框架、画布和数据方案 |
| [数据契约草案](../docs/architecture/data-contract-draft.md) | 对象、几何、版本、精度及状态语义 |
| [模块接口草案](../docs/architecture/module-interfaces-draft.md) | 计算、评价、优化、AI 和应用编排及算法评审 |
| [实施计划建议](../docs/roadmap/phase-1-implementation-plan.md) | 产品范围、验收场景、下一轮依赖和编号方案 |
| [负责人决策清单](../docs/decisions/ctrl-002-decision-list.md) | 七项决策、选择理由、受影响方向及阻塞条件 |

## 验证与交接

- 对照 `git status --short --branch`、`git worktree list --porcelain`、分支 `git log` 及 `git diff --name-status main...<研究分支>` 核对研究快照。以 `git show <提交>:<路径>` 读取原件。工作区状态检查采用 `GIT_OPTIONAL_LOCKS=0`。
- 临时独立计算复核 GEO-A01–A05、R01/R02、DES A–E、Pareto 两组目标及补充重点区切片。计算方法、结果与限制记录在研究评审。抽样核查了固定上游源码、许可证和原始研究证据。
- 核对新增文件的本地相对链接及受限改动范围，执行 `git diff --cached --check`。产品功能、上游运行测试和性能基准未执行，本次交付为研究与架构文档。
- 负责人先审阅首版范围、几何与数值路线、契约发布以及评价与统计口径。既有路线及编号规范的正式修订、研究分支集成和下一轮开发均待确认。
