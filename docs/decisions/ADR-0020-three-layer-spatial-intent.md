# ADR-0020 三层住宅空间意象、真实前置约束与多母题拓扑求解

状态为已实施草稿，待 00、02、03、04、05 及负责人评审。承接 [ADR-0018](ADR-0018-topology-graph-abm-solver.md) 与 [ADR-0019](ADR-0019-residential-review.md)。验证见 [AI-013](../../tasks/AI-013.md)。

## 架构决策

将住宅平面生成从“单直廊拓扑 + 事后评审扣分”升级为**三层前置耦合管线**，零新增运行依赖，核心计算无 DOM 依赖：

1. **第一层：空间意象与体验层（`SpatialIntent`）**
   - 在 `ResidentialProgram` 与 `FloorPlanProposal` 中新增向后兼容的可选契约 `spatialIntent`、`spatialConcept`、`conceptLabel`、`realLayerDirectives`。
   - 定义 5 种具有鲜明建筑辨识度的空间母题：`island-core`（居中服务岛核·360°自由洄游）、`axial-gallery`（轴线画廊通厅·入口框景分翼）、`light-slit`（双端光缝切分·零共墙分寝静翼）、`service-poche`（单侧服务厚墙·满深无柱大通厅）、`courtyard-pavilion`（L/U型围院生活亭·观景与出院分流）。
   - 同时支持 DeepSeek 网关结构化输出与本地自然语言离线解析（`parseSpatialConceptHint`），严格通过 `validSpatialIntent` 校验边界。
2. **第二层：真实行为与物理前置约束层（`RealLayerDirectives`）**
   - 在拓扑与气泡网格求解**之前**推导出具体人体工程与声学约束：`minKitchenAisleMm`（≥ 950 mm / 适老 1200 mm）、`minLivingWidthMm`、`requireQuietBedroomFromStair`、`requireStaggeredKitchenBath` 等。
   - 直接注入 `synthesizeProgramTopology()` 与 `grid-solver.ts` 坐标下降目标函数及轴线最小宽度下限（含连续 2.0 m+ 厨台净墙宽、楼梯与卧室声学分离惩罚、主卧面积主导约束与客厅长宽比约束），从源头消除事后告警。
3. **第三层：多母题拓扑与零废角气泡网格竞争（`generateConceptBubbleGrids` + `expandAndSynthesizePlans`）**
   - 一次生成同时探索并审计多个不同空间母题，按用户意象优先级与物理评审综合择优，确保多候选输出真正代表**截然不同的空间组织体验**，而非同一平面的单双门微调或左右镜像。
   - 保留 `AI-012` 外墙边界、单层无楼梯、设备试排、6 路线住户寻路、L1–L4 权限及预览确认/撤销基线。
