# ADR-0014 统一平面与白模派生

状态为任务分支提案，待 00、01、02、05 及负责人评审。任务书指定 Three.js。应用内接入 Three.js 0.184.0，MIT，无运行时传递依赖。随 Web 分发保留 [许可全文](../../apps/web/public/THREE-LICENSE.txt)。GLTFLoader、GLTFExporter 与 RoundedBoxGeometry 均来自同包。类型开发依赖 @types/three 0.184.1，MIT。锁文件包含开发用 @types/stats.js 0.17.4、@types/webxr 0.5.24、fflate 0.8.4、meshoptimizer 1.1.1、@tweenjs/tween.js 23.1.3，均为 MIT，以及 @dimforge/rapier3d-compat 0.12.0，Apache-2.0。未把这些开发包作为独立运行时分发。若分发依赖原件应保留相应许可、版权与随附声明。

## 接口

FloorPlan 仍由空间域生产，保持毫米、右手 XY、逆时针角度及宿主引用。应用 Draft 新增可选 details，以对象 ID 补充层高、地面标高、门高、框宽、门扇方向和窗型。窗高及窗台仍读 FloorPlan。scene 记录场景与活动布局 ID、对象实例、其他布局、当前镜头及命名视角。旧版 v2 至 v4 沿用 parseProjectFile，无扩展时按缺省值派生，打开不回填估计值。保留现有 IndexedDB 与文件 v4。旧客户端重新编辑可能丢失扩展，需保留原件。导入校验见 project-file.ts 和 lens.ts。

空间模型和铺贴契约未增添渲染字段。Clipper2 既有适配器分别计算平面、各标高区间的实体并集，墙 ID 留在源记录。Three.js 世界坐标 Z 向上，家具 glTF 本地 Y 向上，米换算成毫米，绕 X 轴旋转 90°，再绕世界 Z 轴转动。视图对象仅缓存派生数据。移动家具和相机使用组件内拖动预览，释放提交 workspace 编辑。撤销与重做保持同一平面时复用当前铺贴结果。建筑修改后重开场景从 FloorPlan 重新派生，重检当前与已存机位。三维砖缝读取 currentZoneResults 已裁切组件，图案分配和砖面引用随图层传入。未增加白模专用排砖或贴图计算。

## 评审关注

首屏延迟载入三维模块。合并前核查 [任务报告](../../tasks/COLOR-001.md) 的图纸、GLB、投影及性能证据。待评审事项包括跨客户端版本策略、不同楼面共墙的标高归属、复杂节点连接、用户验收与分发。
