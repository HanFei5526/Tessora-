# COLOR-002 第一阶段视觉审查

[实拍对照页](index.html) · [录屏](workflow.webm) · [工作台](workbench.png) · [客厅](D.png) · [卧室](bedroom.png) · [餐厅](dining.png) · [整户](overview.png)

在本工作树根目录运行 `npm run dev -- --port 5612`，打开 [实验室](http://localhost:5612/?lab)，导入 [review.tessora.json](../color002/review.tessora.json)，进入空间色彩并点客厅缩略图。在右侧切换 A–D。样本按钮进入标准观察，点 A–D 回到住宅。关闭实验参数可回到 [原工作台](http://localhost:5612/)。实验材质按规则分配，不写入项目。普通入口保留此前八种外观样本与持久化，尚未接入专业资产库。

## 基线审计

- main e9c7d57，独立分支 codex/color-002-pick 从已确认交互修正 56833c9 继续。复用产品 v0.2、ADR 目录、architecture 文档和 contracts/model、pattern 的毫米坐标约定。正式导航、白底界面与高频控件右置延续原产品。未改动建模、铺贴求解、核算及 AI 逻辑。
- [viewport](../../apps/web/src/viewport.ts) 原为 Three.js r184 WebGLRenderer、Neutral 1.08、sRGB、正交及透视、平行光阴影、天光、点光和接触投影。保留相机公式。r184 的透射缓存按 camera.id 分配，复用两种投影相机解决反复配置时的纹理增长。复测连续四种光照稳定在 35 个纹理。指标为 renderer.info 计数，未测显存字节。
- [shell](../../apps/web/src/shell.ts) 按实际房间和不同高度截面建模。[10 个家具 GLB](../picking/assets.json) 有 81 个网格，均有 UV0，每网格一个 primitive。脚本生成的简化几何、不同构件共享槽及曲面 UV 限制了真实感。按现有槽分配材质，保留位置、尺寸、朝向与净空。未导入新家具。
- [二维砖面](../../apps/web/src/tile-texture-layer.tsx) 使用 allocation、assignment 和原砖映射。原三维只画接缝。[实验层](../../apps/web/src/lab-tiles.ts) 直接三角化既有组件含洞轮廓，逆变换 sourceToWorld 得到原砖 UV，使用现有核算和砖面 ID。与砖缝共享 344 个安装组件。样例是 600 × 300 mm，未绑定照片，按素面陶瓷显示。Tiles074 仅用于标准样本，未在方案上叠加另一套砖缝。多砖面余料实景仍需专门验收。
- ProjectRepository、project-file、Draft.scene 仍为正式项目路径。场景按需加载实验模块，绘制后恢复原材质、几何与白模灯光。当前实验不包含第二至五阶段的正式资产编辑、命名方案、收藏及项目色卡。

## 实拍与性能

[各帧镜头和渲染指标](metrics.json) · [重复测量](perf.json) · [非受光读回](unlit.json)

Chrome，Intel UHD Graphics 0x9BC4，ANGLE D3D11。截图为 1340 × 754，客厅室内相机 x 2517.5、y 260、眼高 1316 mm，垂直视角 57.02°，零偏移。脚本断言四档镜头序列化相同。性能另用 DPR 1.25，1195 × 672，同档预热后重复点按 6 次，记录触发到下一帧并同步读回一个像素的中位耗时，包含浏览器调度。不能换算为连续帧率。metrics.ms 仅是渲染调用耗时，包含首次编译时的阻塞。

| 档位 | 实测中位数 | 观察 |
| --- | ---: | --- |
| [A](A.png) | 39.8 ms | 白模对照，墙面和家具接近白色 |
| [B](B.png) | 78.0 ms | 织物、石材及木纹可辨，缺乏环境反射的金属偏黑 |
| [C](C.png) | 90.8 ms | HDR 环境经 PMREM 预滤，窗洞矩形光与较低天光改善窗框反射及侧墙明暗。首个相邻窗近似，尚未逐窗计算遮挡 |
| [D](D.png) | 106.7 ms | 透视 GTAO、OutputPass、FXAA。墙角更明确，仍有轻微暗边和细节柔化。轴测禁用 GTAO |

D 档上限 0.75、1、2 倍分别测得 60.3、93.0、103.6 ms，末档受实际 DPR 限制。当前首轮材质和环境着色器编译可能阻塞数秒。D 适合审查静帧，当前设备交互速度不足。未进行跨设备或长期压力测试。

[关闭 GTAO](noAO.png) 与 [开启](AO.png) 单变量比较。[Neutral](neutral.png) 与 [ACES](ACES.png) 同曝光下，ACES 整体偏亮，画面 RGB 均值从约 165/155/142 升至 174/167/159，暂保留 Neutral。均值只表示画面变化。窗光和环境反射在 C 合并引入，未分解各自的耗时。[暖光](暖光.png)、[中性](中性.png)、[冷光](冷光.png) 使用灯光颜色，未使用全局滤镜。矩形光没有阴影，GTAO 不能代替全局光照。落地窗环境留白、软包过于规整、墙面重复纹理、玻璃透射以及柜门木纹方向仍需视觉审查。

## 资产与颜色

[资产清单及 SHA-256](../../apps/web/public/lab/sources.json) · [材质和尺度](../../apps/web/src/lab-assets.ts)

[ambientCG 许可](https://docs.ambientcg.com/license/) 和 [Poly Haven 许可](https://polyhaven.com/license) 的资产采用 CC0 1.0。仅使用公开资产文件，未分发站点内容和预览图。ambientCG v2 full_json 检索七个 ID 的来源和尺寸，下载 1K-JPG 原包。Poly Haven 直接取 studio_small_09_1k.hdr，不依赖其在线 API。可执行 `python scripts/lab-assets.py` 离线核验 24 个文件。未新增 npm 依赖。未使用品牌数据。Khronos Viewer 可作后续独立交叉检查，当前未进行像素级对标。

| 样本 | 来源与参数 |
| --- | --- |
| [墙漆](墙漆.png)、[玻璃](玻璃.png) | 通用参数，玻璃 IOR 1.51，透射 0.96 |
| [木材](木材.png)、[砖面](瓷砖.png) | Wood049、Tiles074，按来源尺寸 800、2100 mm |
| [灰泥](灰泥.png)、[皮革](皮革.png)、[石材](石材.png) | Plaster001、Leather001、Marble006，估值 1600、700、2400 mm |
| [织物](织物.png)、[金属](金属.png) | Fabric030、Metal032，估值 460、650 mm。分别使用 AO 与金属度图 |

来源元数据为程序制作或近似材质，不宣称实物扫描。各组用 Color、NormalGL 和 Roughness。样本平面与球共用材质，固定正交镜头、白光、同一环境与曝光。平面显示完整纹理，非实际尺寸。家具使用模型 UV 和变换后包围盒近似缩放。未对每一面做实物标定。

[颜色计算](../../apps/web/src/color-science.ts) 使用归一化 sRGB，HEX 六位。线性工作空间 Linear-sRGB，Color 贴图声明 sRGB，法线、AO、金属度和粗糙度无颜色空间。HDRLoader 导入线性 HDR。A–C 直接输出，D 用 OutputPass 执行一次色调映射和 sRGB 编码，最后 FXAA。依据 [Three.js 颜色管理](https://threejs.org/manual/en/color-management.html) 和 [OutputPass](https://threejs.org/docs/pages/OutputPass.html)。

依 [CSS Color 4](https://www.w3.org/TR/css-color-4/) 的传递函数和 OKLab 计算。OKLCH 出界时保留明度及色相，二分收缩彩度并返回 mapped。CIELAB 固定 D65，白点 0.95047/1/1.08883，不接收 D50 数据。ΔE00 权重均为 1，对 [Sharma 等 34 组 Lab 数据](https://hajim.rochester.edu/ece/sites/gsharma/ciede2000/) 逐对验证，与四位小数参考值最大绝对差 0.00004950。8 个非受光样本在关闭材质色调映射后读回逐通道一致。受光像素没有与原始 HEX 直接比较。未标定显示器，不能据此推断实体商品精度。

## 复测与边界

npm run build 通过，Vite 提示 studio3d 块超过 500 kB。[npm test](tests.txt) 全部通过。运行 tests/e2e 下的 lab.py、lab-performance.py、unlit.py 和 picking.py，使用本机 Chrome、Playwright 和 5612 端口。原工作台验证点选、换材、撤销重做、刷新恢复、铺贴数据保持，见 [录屏](regression/normal.webm)。控制台两次 404 已定位为 favicon.ico。未覆盖全部建模、AI 和正式业务端到端验收。

审查重点为房间自然光、家具质感、颜色判断及操作速度。未通过前先优化上述表现，保持 Three.js 路线，不合入 main。
