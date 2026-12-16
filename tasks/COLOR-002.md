# COLOR-002 二维布局、雪白预览与自动构图
待验收。05 主责，01、02、03 涉及交互、空间、构图。codex/color-002 在 C:/Users/30548/.codex/worktrees/color-002/tessora 从 main 951085a 快进至预览 5604 对应的 49b5288。沿用统一 Draft、资产、项目库与铺贴计算。验收覆盖二维家具事务、只读预览、同镜头对照、真实尺度不同拓扑房间的推荐及失效、原业务回归。

## 待负责人验收

[工作台](http://127.0.0.1:5605/) 在本工作树运行 npm run dev -- --port 5605。主提交 70d351e、1950d7c。未合入 main。未新增依赖。

导入[原始布局样例](../evidence/home.tessora.json)，在空间建模中进入家具布局。可按毫米设置中心、宽、深、高，Shift 多选，Alt 拖动暂缓贴墙。另存布局后可随时切换。点空间色彩预览，点客厅缩略图。展开高级相机设置可调水平视角、距后墙、位置、眼高、方向、画幅、偏移和近裁面。返回二维后保留家具选择。[往返测试文件](../evidence/color002/review.tessora.json) 另含修改尺寸的茶几、布局副本和第五个手动视角。

## 透视纵深

[调整前](../evidence/color002/depth-before.png) · [水平 75° 实拍](../evidence/color002/depth75.png) · [推荐机位](../evidence/color002/living.png) · [九房间数据](../evidence/color002/composition.json)

以客厅为例，净宽 4815 mm，后墙到镜头 150 mm，正前方净深 4565 mm。正对整幅墙面时，其理论宽度占比为净宽 / (2 × 净深 × tan(水平视角 / 2))。75° 约占 68.7%，88° 约占 54.6%。后者在相同 16∶9 画幅下正面墙高度约占 56.5%。调整机位会改变近远物体的相对比例，调视角改变取景范围。保持水平视线、默认零偏移，消失点居中。现场门洞、家具遮挡会影响可见部分。没有拉伸房间、隐藏室内墙体或越墙取景。

composition.ts 依净边线方向取法线，优先近墙中央，按深度与前墙尺寸在水平 75° 至 88° 间选取，传入 Three.js 前换算成垂直视角。平面示意由实际画幅和射线裁至边界。硬性检查机位在净轮廓内，距边界、家具、门扇和固定构件至少 120 mm，眼高低于天花板。用 21 条水平射线采样正墙、两侧、近景遮挡，结合可见家具、主物朝向、正交程度、位置、前墙占幅和镜头范围排序，按角度去重。阈值为产品试验值。推荐在二维提交后派生，拖动预览不触发全套求解。手动视角独立存储，失效会标注并提供重新定位操作。

[餐厅](../evidence/color002/dining.png) · [卧室](../evidence/color002/bedroom.png) · [斜角走廊](../evidence/color002/narrow.png) · [L 形](../evidence/color002/ell.png) · [斜墙书房](../evidence/color002/angled.png) · [旋转卧室](../evidence/color002/rotated.png) · [狭长走廊](../evidence/color002/corridor.png) · [紧凑卧室](../evidence/color002/dense.png)

九个真实尺度测试空间全部取得水平、正交、合法主视角。旋转卧室取景随墙轴旋转 36.87°。斜角走廊改从另一端取景以避开近景门扇。狭长走廊前墙约占画宽 13%，紧凑卧室前墙高约占 87%，床尾会被裁切。L 形无法从单机位看全转角。采样法不保证覆盖任意狭缝或非凸空间，若无合法候选则反馈并显示整户。数据中的 front 为采样估计，wallWidth、wallHeight 为正面墙理论投影占比。无实测住宅或用户审美验收结论。

## 白模实拍对照

沿用同一保存的客厅视角、场景、画幅及砖缝显示。旧版灰白背景、暖灰材料、默认无色调映射、半球光 1.86、方向光 1.38、点光约 71000，全强度阴影，无独立 AO 或后处理链。新版采用纯白背景、sRGB 输出、NeutralToneMapping、曝光 1.08，室内半球光随窗调整，主光 1.48，阴影强度 0.68，增加窗侧补光和家具下的柔和接触阴影。保留资产 UV 与原材质，沿用裁切组件生成浅灰砖缝。接触阴影基于占地近似，未做光线追踪。

| 同镜头浏览器截图 | 灰度均值 / 255 | 灰度标准差 |
|---|---:|---:|
| [原版](../evidence/color002/before.png) | 213.3 | 30.0 |
| [第一轮增亮](../evidence/color002/trial.png) | 241.4 | 7.9 |
| [最终版](../evidence/color002/after.png) | 230.1 | 17.9 |

第一轮细节偏淡，回调后保留更多明暗变化。指标仅描述此画面。[整户轴测](../evidence/color002/axon.png) · [顶视](../evidence/color002/top.png) · [二维布局](../evidence/color002/layout.png) · [尺寸控制](../evidence/color002/size.png)

## 数据和回归

SceneData 继续使用原项目资产实例和历史。可选 factors 按本地宽深高叠加旧 scale，缺省全为 1。镜头新增可选 shift、near。保存版本不变，老客户端不能完整表达这些扩展。原测试文件从 Playwright 读回时把 undefined 转成 null，修复脚本与样例以符合真实 JSON 序列化行为，未改动铺贴引擎或放宽校验。

- npm run build、npm run lint、npm test 通过。37 文件 225 项。Vite 提示异步白模包超过 500 kB。
- node scripts/color002-probe.mjs 生成五类额外测试项目与九房间构图数据。
- python -X utf8 tests/e2e/color002.py 在 5604 原版和 5605 新版运行通过。核验旧项目、真实浏览器前后对照、二维精确编辑、拖动、吸附模式下放置、Shift 多选、复制删除、撤销重做、布局切换、预览只读、保存与重导入、原视角与铺贴快照不变、连续放门、全选房间、45° 方向、空白恢复面板。
- python -X utf8 tests/e2e/ux009-simplicity.py http://127.0.0.1:5605/ 通过。未连接外部 AI 服务做在线回归。历史 COLOR-001 旧版三维拖家具用例仅适用于 5604。

## COLOR-002 补充 · 材质交互基础验证

进行中。05 主责，基线 main e9c7d57，分支 codex/color-002-pick，未合入。未新增依赖。原只读白模改为可点选，常用操作集中在右侧。使用 npm run dev -- --port 5612，另行执行 python tests/e2e/picking.py。使用 Chrome 和已有 Playwright 环境。

[真实录屏](../evidence/picking/workflow.webm) · [预览](../evidence/picking/preview.png) · [应用](../evidence/picking/result.png) · [纯净画面](../evidence/picking/clean.png) · [测试](../evidence/picking/tests.txt) · [资产](../evidence/picking/assets.json)

npm run typecheck 通过。npm test 38 文件、227 项通过。浏览器脚本通过，验证地面、天花板、墙、沙发软垫、休闲椅软垫选择，墙漆取消与确认、显示切换、撤销重做、框架与其他家具隔离、项目库保存及刷新恢复。核对 appliedPlans、tile、layout、zoneDesigns 不变。正交与透视、隐藏、透明穿透、裁切、实例变换、同墙两侧分组另有单测。

项目文件内 scene.finishes 按方案存储绑定，键由对象 ID 与区域构成。墙面通过合并体三角形法向、轴线距离、房间采样归属，左、右分开。家具引用资产与原始材质索引。10 个 GLB 共 81 个网格，各一个 primitive，均有 UV0，无需合并组拆分。实例按静态节点路径和实例序号展开。8 个同步样本索引须保持兼容。Shift 多选，Alt 穿透透明面。批量以确认按钮显示的数量为准。

待验证或决策：共线墙段、交接与洞口变化可能导致三角形归属偏差，尚无跨拓扑自动迁移。失效键保留并提示。资产重排需要迁移。正式材质实例契约、异步 PBR 资源及专业分区命名待完善。现有反馈为轻量自发光，未实现轮廓。多选批量、开洞后继承、真实双房换色、触屏及各设备缩放仍需浏览器专项验收。

## COLOR-002 第二阶段研发 · Rendering & Material Lab

第一阶段待负责人视觉审查。输入 56833c9，沿用 codex/color-002-pick 工作树，未合并。详见[审计与实验报告](../evidence/lab/README.md)、[同镜头对照](../evidence/lab/index.html)及[运行录屏](../evidence/lab/workflow.webm)。执行 npm run dev -- --port 5612 后打开 http://localhost:5612/?lab 。构建与 230 项测试通过。生产材质库及后续业务阶段待视觉审查。

## COLOR-002 修复实验入口缺失材质编辑

基线 1e9c6e1。实验入口原先以对照面板替换编辑区并强制空绑定。现共用编辑区和项目命令，实验室对照移到右侧下方。B–D 优先显示已选材质，铺贴只变更外观色。标准样本可返回空间编辑。实验光照和样本不写入项目。

npm run typecheck、npm test 230 项通过。python tests/e2e/picking.py --lab 从白模完成墙和沙发编辑、撤销重做、刷新恢复及铺贴核对，D 档预览画面变化且取消后画布截图一致。[实拍](../evidence/lab/editing/lab.png) · [录屏](../evidence/lab/editing/workflow.webm)。未合入 main。

## COLOR-002 首批材质库与色卡接入

输入 68e4194。沿用同一分支，保留右侧操作与快捷样本，新增 24 项材质、按需加载、颜色及纹理调整、项目材质实例与兼容校验。构建与 233 项测试通过，普通入口和实验入口均有浏览器验证。详见[交接说明、真实录屏和遗留](../evidence/materials/README.md)。未合入 main。
