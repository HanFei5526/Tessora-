# v0.2 总体架构

模块化单体以 React、TypeScript、Vite 为首选应用栈。浏览器本地优先，核心仅接收语言中立的模型与请求，不访问 DOM。计算密集任务可调度至 Worker。单房间使用与完整住宅相同的 FloorPlan、Room、TilingZone 和空间版本。

| 模块 | 拥有的计算及依赖方向 |
| --- | --- |
| Spatial Modeling Engine | 02 维护墙体、房间、门洞、连接拓扑、权威几何与有效域构建。通过 Geometry Adapter 调用通用面运算。 |
| Tile Geometry Engine | 02 根据有效域、材料和单组网格参数生成名义砖位、裁切组件、真实缝及几何统计。通过同一 Adapter 裁切。 |
| Geometry Adapter | 封装求交、并、差、偏移、规范化与诊断。引擎只接收自有模型；候选库与精度待验证。 |
| Design Intelligence Engine | 03 生成规则和有限采样候选，调用铺贴引擎并独立评价，根据作用范围和连接约束协调区域。输出带证据的多目标取舍。 |
| 应用与画布 | Spatial Editor 和 Tile Design Studio 共享模型坐标、选择与分层画布。底图、建筑事实、设计区域、实际砖件和标注分别渲染。SVG 优先，Canvas 2D 由实测决定。命令、撤销重做、自动保存、恢复、项目导入导出及版本检查由应用管理。 |
| AI Design Copilot | 单协调器读取获准上下文，经工具接口调用三个引擎。应用确认后应用命令。独立 AI Service Gateway 通过 Model Adapter 管理供应商、凭据和最小授权数据。 |

数据流从绘制或描摹命令开始，经空间校验形成平面版本与有效域；设计快照绑定该版本，优化器按共享网格或独立区请求布局。评价、估算和证据随候选一起发布，画布仅渲染当前快照。首版无需独立几何服务器、账户及云协作。

## 待决策

几何库、拓扑退化、性能预算、图纸校准、文件迁移和 AI 数据权限详见[验证清单](../roadmap/validation-v02.md)。契约见[领域模型](../../core/contracts/domain-v02.md)与[模块接口](module-interfaces-v02.md)。
