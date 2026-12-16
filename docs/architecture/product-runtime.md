# Tessora 产品架构与维护入口

CTRL-014 整合版 · 代码基线 2119c18。本文描述已运行的实现。决策状态以[正式 ADR 索引](../decisions/README.md)为准，[v0.2 总体架构](overview.md)保留原始设计背景。

## 产品与数据流

三个业务入口共用一个项目。空间建模维护建筑与家具布局，铺贴设计计算砖件、砖缝和材料用量，空间色彩读取同一空间并写入外观方案。切换入口时无需复制户型。

```mermaid
flowchart TD
  Home[首页与项目库] --> App[React 工作台]
  App <--> State[Workspace 与 Draft]
  State <--> Store[项目文件校验与 IndexedDB]
  App --> Plan[空间建模]
  App --> Tile[铺贴设计]
  App --> Color[空间色彩]
  Plan --> Spatial[空间域与几何适配]
  Tile --> Worker[计算 Worker]
  Worker --> Geometry[铺贴几何与设计评价]
  Tile --> AI[受控协同与服务网关]
  State --> Scene[建筑外壳、家具和视角]
  Geometry --> Layers[铺贴结果与材料核算]
  Layers --> View[Three.js 视口]
  Scene --> View
  Color --> View
  View --> Pick[业务对象与表面点选]
  Pick --> Edit[材质选择与加载]
  Edit --> State
```

## 代码定位

以下路径相对仓库根目录。Web 源文件位于 [apps/web/src](../../apps/web/src)。

| 职责 | 主要入口 | 维护边界 |
| --- | --- | --- |
| 首页、导航、命令 | product-pages.tsx、product-navigation.ts、main.tsx、workspace.ts | 页面状态与可撤销的项目编辑分开，三个入口使用同一份草稿 |
| 本地项目 | project-file.ts、project-repository.ts | 解析校验、修订号、导入导出和写入队列。IndexedDB 数据库 tessora-projects，项目表 library |
| 平面与家具 | drawing.tsx、building.ts、layout-editor.tsx、catalog.ts | 维护建筑事实、真实尺寸和二维位置。三维显示从这里派生 |
| 铺贴与方案 | studio-client.ts、studio-worker.ts、studio-engine.ts、pattern-studio.ts | 组织计算请求及结果。通用空间、裁切、评价分别位于 core/spatial、core/geometry、core/design，共享 core/contracts、core/geometry-adapter |
| 核算与砖面 | material-worker.ts、material-calculation.ts、material-cutting.ts、tile-surfaces.ts | 管理产品规格、裁切和原砖身份。三维外观编辑不能替代铺贴重算 |
| 三维与相机 | studio3d.tsx、viewport.ts、shell.ts、composition.ts、lens.ts | 共享相机、家具和建筑，白模与材质效果分别显示。视角推荐与合法性检查独立于材质 |
| 点选与选色 | finishes.ts、material-library.tsx、material-catalog.ts、swatch-map.ts | 将射线命中映射到业务对象及区域。色卡覆盖底色，保留贴图相对明暗和物理通道 |
| 实时显示 | render-lab.ts、lab-assets.ts、lab-tiles.ts、floor-reflection.ts | 负责纹理、光照、铺贴投影与反射。名称带 lab 的这些文件仍是产品运行依赖 |
| AI 协同 | design-copilot-panel.tsx、copilot-client.ts、ai/src、apps/api/copilot-gateway.mjs | 工具上下文与服务调用分层。供应商适配及凭据留在服务端 |

## 外观编辑的生命周期

1. 视口读取 Draft.scene 的 items、views 和 lens。finishes.active 指向当前方案，plans 按业务键保存材质绑定。运行时网格、GPU 对象、悬停和轮廓不写入项目。
2. 点选后展示对应区域。素材先加载，成功后单对象编辑进入工作区历史。批量操作单独确认。加载失败保留原设计，旧请求失效后不能提交。
3. 材质记录保留资产 ID、颜色、调色标记和纹理变换。旧项目仍支持数字样本。重新选择素材恢复初始配色。材质模式保留照明影响。
4. 浏览器自动保存当前项目。更换浏览器、主机名或端口会切换本地存储来源。迁移前使用项目导出，再到目标环境导入。Git 推送不会同步浏览器项目。

## 运行、资源与验证

- 根目录执行 npm ci 和 npm run dev。验证使用 npm run lint、npm test、npm run build。参见[工程基线](engineering-baseline.md)和[本轮回归](../../tasks/CTRL-014.md)。
- apps/web/public/studio 存放家具 GLB，apps/web/public/lab 存放材质通道、缩略图、环境图及 [来源清单](../../apps/web/public/lab/sources.json)。保留授权文件。
- tests 保存测试与夹具，evidence 保存历史操作证据及回归输入，research 保留研究记录。删除文件前还需检查脚本、动态资源路径和文档引用。
- 当前限制包括首次材质加载等待、三维分块体积和设备间性能差异。验收范围见[工作台测试](../../evidence/ux/README.md)。
