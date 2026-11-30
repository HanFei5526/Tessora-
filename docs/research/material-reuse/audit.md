# GEO-005 当前几何与材料能力审计

2026-11-30；输入固定 0f17685049b3c44681e17283aece8a11e660677c（UX-005），不是 main；本轮没有把后续 GEO-004 方向能力提交混入输入。审计直接读取代码、运行测试；任务报告仅作索引。

|能力|代码证据|判断与缺口|
|---|---|---|
|墙体与混合空间|core/spatial/src/hybrid.ts、wall-network.ts|已实现闭合墙网派生净面、可变墙厚、交接拆分、门洞及连接；复杂退化/极小墙厚与真实住宅批量验证尚不足，不能宣称完整CAD|
|任意有效直边域、凹面、孔、多组件|core/geometry-adapter/src/studio-adapter.ts；core/geometry/src/coverage.ts|真实WASM求交/并/差/偏移，不是网格示意；覆盖每个nominal后保留components。既有真实差集门洞/排除回归通过|
|数值|studio-adapter.ts|当前研究策略decimal-4，限制±10000000mm；输入在适配器量化，尚不是正式生产数值规范；近共线与极小组件需独立对照|
|砖缝与边界间隙|coverage.ts|实体尺寸加jointMm构成节距；无独立perimeterGap参数。有效砖缝线对象没有生成，studio-engine.ts显式joints:[]，不能称完整对齐评价|
|方向与错缝|coverage.ts、contracts/model.ts|本基线真实覆盖只允许0°正铺，pattern仅straight；GEO004另有正交方向待验收，不属于本轮材料原型|
|原砖/裁切关系|TileInstance.nominal/components/grid/localOrigin/angleDegrees|保留名义格位与安装组件，但格位不等于采购原砖；没有物料库存及裁切余料树|
|手绘铺贴域|spatial/index.ts buildDomain|房间净面及邻接真实门洞面并集，再按boundary求交，扣confirmed-exclusion。手绘边界不等于允许铺实体墙体|
|材料统计|apps/web/src/tile-summary.ts|整/切格位、安装组件和安装面积已实现。切片宽度为凸包最小包络宽度，不能认定凹口局部可加工宽度；未计算余料、切缝和真实采购量|
|设计与几何|apps/web/src/studio-engine.ts、core/design|接口分离，但候选最多5偏移，以focus覆盖为当前入口目标，评价只接受zone尺度；不是全户材料与视觉联合优化|
|材料复用|无生产实现|尚无CuttingPlan/Offcut来源链、重复分配保护、加工约束及真实材料面积守恒|

研究原型新增内容仅在research/material-reuse，不改上述生产缺口，不修改UI、共享契约或AI。运行回归测试不能替代复杂住宅验收；本轮也不声称用户“首轮已完成”的陈述等于所有技术能力已经验证。
