# 材料生命周期与模块草案

草案仅供评审，不修改core/contracts。02负责真实材料几何、余料树和加工约束验证；03消费冻结设计及材料计划进行评价；05负责将来调度与持久化；01仅研究呈现；AI代码不变且不启动。

|对象|必须区分的字段与关系|
|---|---|
|OriginalTile|独立物料ID、规格/厚度/批次/表面变体、原砖局部坐标、可用面、初始原厂边|
|RequiredPiece|layoutId+componentId唯一需求键、空间/zone/安装位置、冻结shape、纹理方向与容许旋转；不能把nominal格位当原砖库存|
|CuttingOperation|opId、已消费sourceId/version、产出piece及offcut IDs、真实切缝shape、工具/顺序/方向、几何/理论/加工状态|
|InstalledPiece|独立实体ID、requirementId、rootOriginalId、从原砖局部坐标到安装世界坐标的刚体变换、实际占用shape|
|Offcut|rootOriginalId+parentMaterialId+operationId、真实Polygon/MultiPolygon、在原砖中的坐标和原厂边分段、available/reserved/consumed/waste状态|
|ReusableOffcut|满足当前材料与加工策略的Offcut视图，不是所有面积大于零的剩余|
|Waste|kerf与不可用实体分开；报废原因、真实形状和面积；未匹配可用余料不自动报废|
|CuttingPlan|冻结designDigest、layoutIds、materialPolicy/constraint/engine版本，完整分配、未满足项、物料来源树和统计及验证证据|

一次源材只能被一个已提交操作消费；其子余料保留独立版本和原砖根ID。多次裁切使用原砖局部坐标不反复量化。UV由original local坐标归一化并经安装变换映射；旋转不改变root纹理采样，镜像不可默认允许。patternId、repeatPeriod、variant/UV贴图资源键只预留，不实现Phase2/3。

建议接口：extractRequirements(frozenLayouts)->需求；planCuts(requirements,inventory,policy,budget)->理论计划；validatePlan(plan,frozenLayouts)->含面积/覆盖/重叠/来源/版本证明的结果。来源、设计、策略任一版本变动均使计划过期。Worker只传递可序列化面和证据，不持有DOM。应用不能自行由面积推导复用。

三类可行性必须独立：geometricFit、theoreticalCutSequence、manufacturingVerified。当前隔离原型所有结果始终theoretical-guillotine，不把工具存在当样件加工通过。kerf、最小尺寸、允许旋转/工厂边、批次兼容、工具形状能力均显式输入；原型无通用施工默认值。

统计按已消费原砖计数；完整安装/裁切组件/余料复用组件分别计数。原砖输入面积=安装面积+切缝面积+剩余可用面积+不可用实体面积（不包含未启用库存）；损耗与备用采购不能混合。原型baselineNoReuse仅“每个矩形需求单独一块”的对照，只有所有需求各自可由一块原料完成且无未满足项时可称有效；不代表现有真实采购或最优需求。

下一步门槛：先确认材料域边界、约束来源及理论标识；补完整原厂边方向映射/工具样件和库存并发；再跨需求排序/库存优先策略评测；通过后才设计正式契约和UI入口。设计品质保持一层门槛；材料优化不能修改已冻结RequiredPiece。
