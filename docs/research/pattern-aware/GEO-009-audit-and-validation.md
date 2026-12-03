# GEO-009 花纹核心审计、接口与验证

状态：可运行核心待产品集成验收；2026-12-03新任务授权花纹能力，不以原Phase边界阻止本轮明确授权。输入固定APP004 `48c837d92d2f0303793492938bfbe84187241c24`，此前研究原型仅作历史，不直接导入生产。读取AGENTS、任务规范、D02和实际材料/覆盖实现。

## 当前生产审计

已有core/geometry/materials.ts支持真实Polygon/MultiPolygon包含、切缝偏移、逐代差集余料、限定放置搜索、不同顺序与小集合beam，以及独立回放verify和基于坐标量化推导的面积误差边界。它不是旧矩形原型。Allocation.rotation/translation明确把“安装构件世界形状减包围盒最小坐标”的需求形状变到原砖局部；MaterialEntity rootId保持原砖根。没有已有纹理资源、图像特征、砖面来源或花纹约束入口。本轮扩展该实际求解器，未重复建材料引擎。

已有coverage.ts提供真实直角铺贴、多组件裁切、tile.localOrigin为旋转后世界原点。原砖mm宽高来自TileSpec，图片像素只供图像采样。未建设数据库，类型扩展均独立可选。

## 已实现与来源边界

- `analyzePatternPixels`：RGBA像素校验、中心梯度、全局结构张量、主轴方向/相干性、梯度能量、未校准证据强度、32点RGB边缘样本、四直角归一化图像相似度。无需DOM/语言模型/新依赖。
- 方向为pixel X右/Y下轴角，`patternDirectionInMaterial`依据像素/物理长宽换算到原砖X右/Y上；不把像素数当mm。
- 结构张量方向来源于[OpenCV官方方法介绍](https://docs.opencv.org/4.13.0/d4/d70/tutorial_anisotropic_image_segmentation_by_a_gst.html)，为本项目独立实现，不引OpenCV依赖或复制代码。coherence≥0.15及梯度能量>1e-10为当前算法可靠性门限，不是物理施工阈值；confidence为算法证据强度，非经数据集标定概率。
- 比较实际RGB边缘及旋转图像，不声称SSIM、FFT或Gabor已实现；未识别材料类别，也不据此自动锁定旋转。RGB样本范围0..1，top/bottom左→右、left/right上→下。
- image-inferred、user-confirmed、manufacturer来源与confirmed分离。图像推断/未确认属性不能作为硬约束。单图continuity恒unknown，高RGB边缘相似也不证明厂家连纹。
- 原砖资源及MaterialPatternContext由应用序列化/Worker传递；新增独立contracts/pattern.ts且导出，不重构旧DB。

## 真实纹理映射

`textureMappingForTile(tile,spec,component?)`以localOrigin和原砖方向构造刚体变换，校验nominal物理坐标，支持不规则面及孔的UV剪裁。不能将完整图拉伸到组件边界。

`textureMappingForAllocation(allocation,installedShape,spec)`逆转实际材料分配变换，并恢复安装世界最小坐标；piece始终处于root原砖坐标，不随二次裁切重新归一化，faceId/rootId保留。返回sourceRegion/sourceUV/sourceToWorld/imageToWorld。原砖局部X右/Y上、UV图像u右/v下；imageToWorld供宽高为实际砖规格的完整image元素使用，应用再翻转worldY至SVG坐标。sourceToWorld行列式恒+1，不隐式镜像；imageToWorld的Y翻转只处理图像原点。独立验证实际piece与安装形状对应，不接受错误来源。

## 材料约束接入

MaterialInput新增可选pattern；旧输入路径、面积守恒与verify仍在。原砖/子余料/分配带faceId，不能把另一个砖面的余料假作目标砖面。confirmed face/rotation/direction/source-region硬规则在每次放置和独立回放均校核。rotation是安装世界原砖方向（材料placement.rotation的相反数）；direction以用户/厂家确认的原砖主轴+世界旋转校验。未确认分析方向不能直接代替declaredDirection。source-region用真实多边形包含判断。

soft规则不阻止复用，但记录具体违反constraintId，交03处理取舍，不偷偷转为硬规则或默认总分。continuous-pair硬规则由于本材料分配器尚未实现跨片联合连纹证明，明确拒绝，不伪造可行；软连续性保持unknown/违反待验证。没有改变基本材料批次模型；同规格/faceId兼容不等于已核实实际库存、厂家批次或无限可购买砖面。

## P01–P12证据与边界

|场景|本线实际证据|未覆盖/协作验收|
|---|---|---|
|P01|合成纯色无方向、无梯度、confidence0；空pattern约束材料原砖数与旧输入一致|全产品候选顺序由03/APP回归|
|P02|合成条纹方向0/90；公开Wood092实际扫描图方向提取、旋转轴误差检查|不是木纹砖实物或厂家方向认证|
|P03|合成方向图四旋转像素差异；公开Tiles138实际图测量|完整石纹砖语料、感知优劣未标定|
|P04|计算旋转相似与真实边样本，四直角UV刚体测试|几何图案语义及拼图单元尚无实物验证|
|P05|单图unknown；无可验证证据的连续拼接hard拒绝|实际厂家编号图/联合排样尚未实现，03负责已确认关系评价|
|P06|三角裁切UV保留、不拉伸、名义规格核查|产品SVG像素QA由APP|
|P07|同原砖二裁切件共享root/face但sourceRegion/UV不同|产品跨会话纹理保存由APP|
|P08|原几何可1砖复用，限制旋转0后需2砖；硬规则进入实际placement+verify|实际加工验证仍非本轮范围|
|P09|同scope各实例世界方向硬规则执行|跨房连续纹理体验由APP/03|
|P10|推断/未确认hard拒绝，单图不产厂家关系|真实厂家确认UI由APP|
|P11|材料约束改变真实原砖结果（1→2），soft保留复用且记取舍|整体推荐排序由03联调|
|P12|保留无统一权重的独立soft违反记录与材料数量|Pareto策略与完整冲突算例由03|

## 公开图像对照（并非用户实际砖图）

原始文件、来源/CC0、SHA256、实际Chrome数值在tests/fixtures/pattern-images。Tiles138与Wood092官方标记Surface Photogrammetry，属于公开扫描材质，不是自己生成像素夹具；也不能冒充用户瓷砖、单砖厂家规格或编号连纹系列。未从其官方材质覆盖尺寸推导产品砖尺寸。

Chrome158实际256×256采样：Tiles138相干性0.07437→主方向null；Wood092相干性0.64227、主轴90.7495°，旋转对照误差约2.84e-14°。两者continuity均unknown。边缘RGB相似度约0.97仍未宣称连纹，证明保守语义。详细receipt包含完整实际值，不用美观分数替代证据。

## 可复现验证

```powershell
npm test
npm run typecheck
npm run lint
npx vite --host 127.0.0.1 --port 5409
# 第二个终端
node tests/e2e/pattern-core-probe.mjs
```

16项花纹专项、全162项自动化测试通过；严格类型/模块边界通过。首次checkpoint为8edcd4057c674224c63ef8396ef6c66d5a708d8c，后续增量补充图像、来源校验及本报告。未改main、apps/web或其他任务Worktree。

## 尚待验收

实际用户完整砖面、透视/反光校正、厂家编号连续关系、纹理重复周期、实际语义分类、非直角方向及复杂花纹位置联合搜索未完成；没有声称“所有花纹验收已通过”。此核心不依赖多模态模型，AI负责提议而不能篡改数值或确认来源。应用、设计层在独立任务中完成产品集成，合main仍待负责人确认。
