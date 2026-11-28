# 历史研究集成与有效性说明

以 CTRL-001 的 main 基线 b7e5a70966514ceec56973463ea6956f1a59af2a 建立独立分支，按以下固定提交一次合并四条历史线。共 19 份研究及评审文件均保留原始 Git blob。负责人验收的是文档研究；以下原件内的“当前”“待确认”及任务状态均按其提交时点阅读。实施依据见[产品 v0.2](../product/product-v0.2.md)和[正式决策](../decisions/README.md)。

| 输入 | 继续使用 | 已替代或未验证 |
| --- | --- | --- |
| PROD | 用户意图确认、缺失入口、候选对照、旧响应处理及 A1–A8 场景 | 单矩形工作台范围已扩大。自动保存、恢复、完整项目导入导出已必需。真实用户验证仍待开展。 |
| GEO | A01–A05、R01/R02 及开源证据可作矩形、错缝及拓扑回归 | 单矩形内核无法承担完整范围。固定精度与上游生产适用性未获批。 |
| DES | 五候选算例、Pareto 目标集敏感性、区域覆盖证据及缺失语义 | 正铺整跨缝公式限于原条件，不规则空间和整户感知尚待验证。 |
| CTRL-002 | 独立复核、补充切片案例、证据引用、快照及版本隔离 | 原 D01–D07 推荐由正式 ADR 取代；轻量矩形自研为主、API/存储待定等旧建议以新决策为准。 |


### PROD-001 · `e627cde8fbed18cfe5ccdcfabf1377ba49a37369`

- [docs/product/phase-1-requirements.md](../../docs/product/phase-1-requirements.md)
- [docs/ux/phase-1-workbench.md](../../docs/ux/phase-1-workbench.md)
- [tasks/PROD-001.md](../../tasks/PROD-001.md)

### GEO-001 · `18a1179ef4c9a8b62d1b915a9f4c367090cb4db4`

- [core/contracts/geo-001-geometry-requirements.md](../../core/contracts/geo-001-geometry-requirements.md)
- [docs/research/geo-001-options.md](../../docs/research/geo-001-options.md)
- [docs/research/geo-001-research.md](../../docs/research/geo-001-research.md)
- [tasks/GEO-001.md](../../tasks/GEO-001.md)
- [tests/fixtures/geo-001-manual-cases.md](../../tests/fixtures/geo-001-manual-cases.md)

### DES-001 · `3f451792d81e96d8ab858d0af6886c03fe70c186`

- [docs/research/des-001-metrics-and-geometry.md](../../docs/research/des-001-metrics-and-geometry.md)
- [docs/research/des-001-tradeoffs.md](../../docs/research/des-001-tradeoffs.md)
- [docs/research/des-001-visual-order.md](../../docs/research/des-001-visual-order.md)
- [tasks/DES-001.md](../../tasks/DES-001.md)

### CTRL-002 · `a85f815061589c2738e648f5eba1d3f7c782dd69`

- [docs/architecture/data-contract-draft.md](../../docs/architecture/data-contract-draft.md)
- [docs/architecture/module-interfaces-draft.md](../../docs/architecture/module-interfaces-draft.md)
- [docs/architecture/research-review.md](../../docs/architecture/research-review.md)
- [docs/architecture/technical-options.md](../../docs/architecture/technical-options.md)
- [docs/decisions/ctrl-002-decision-list.md](../../docs/decisions/ctrl-002-decision-list.md)
- [docs/roadmap/phase-1-implementation-plan.md](../../docs/roadmap/phase-1-implementation-plan.md)
- [tasks/CTRL-002.md](../../tasks/CTRL-002.md)
