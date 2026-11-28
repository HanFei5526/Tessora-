# GEO-001｜技术方案比较

本页比较能力与引入成本。各选项均为**待决策**，人工核验以[算例](../../tests/fixtures/geo-001-manual-cases.md)中的明确参数为准。

## 排砖项目对照

| 来源 | 可核实的几何与搜索方式 | 复用代价和边界 |
| --- | --- | --- |
| Partsible（原 Planqer） | 正铺和斜向分别采用矩形求交、凸多边形逐边裁切。显式锚点和周期砖位生成与裁切可分。错缝按每行累加的实体宽度比例对步长取模。每方向 `24×24` 偏移采样；搜索、余料和评分耦合在求解器。 | MIT。几何模块仅用 Python 标准库，搭配本地 `bonds.py` 可单独分析。若复用源码，需适配坐标、数值策略、错缝语义、净几何和砖标识，并保留许可声明。直接接入整个服务会同时引入应用依赖与展示耦合。[取证报告](geo-001-research.md) |
| T3Lab Lite · `d06d53537e76455426d29a674abdd764b078a567` | 排砖核心用英尺浮点，网格步长为砖宽高加净缝，按房间包围盒中心处理局部旋转。二分、三分、四分错缝按实体宽度比例，通过行索引取模显式复位。轴对齐矩形走区间求交，其余走逐边裁切。候选采用角度、实体尺寸分数、贴角/中心锚点，估计超过 600 砖时减少采样。[周期相位及网格](https://github.com/thanhtranarch/T3LabLite/blob/d06d53537e76455426d29a674abdd764b078a567/lib/GUI/TileLayoutCore.py#L219-L293) · [裁切与分类](https://github.com/thanhtranarch/T3LabLite/blob/d06d53537e76455426d29a674abdd764b078a567/lib/GUI/TileLayoutCore.py#L486-L553) · [候选生成](https://github.com/thanhtranarch/T3LabLite/blob/d06d53537e76455426d29a674abdd764b078a567/lib/GUI/TileLayoutCore.py#L903-L1018) | 核心只有标准库导入，外层是 pyRevit、Revit API 和 WPF。单环结果缺少孔与独立组件表达；按面积比 `>0.9999` 将原始整砖放回结果，存在把已有微小裁切恢复为越界整砖的风险。根许可证 GPL v3。若将涵盖代码作为衍生作品分发，须按 GPLv3 核对许可及对应源码义务。此处研究其实现思路。[单位和阈值](https://github.com/thanhtranarch/T3LabLite/blob/d06d53537e76455426d29a674abdd764b078a567/lib/GUI/TileLayoutCore.py#L19-L38) · [宿主依赖](https://github.com/thanhtranarch/T3LabLite/blob/d06d53537e76455426d29a674abdd764b078a567/lib/GUI/TileLayoutDialog.py#L47-L112) · [许可证](https://github.com/thanhtranarch/T3LabLite/blob/d06d53537e76455426d29a674abdd764b078a567/LICENSE) |

两套项目都采用矩形快速路径，并在上层再组织候选。它们对错缝的不同定义构成实际对照。对 GEO-R01，T3Lab Lite 式周期内按砖宽的相位为 `0,150,0`，Partsible 式逐行累加为 `0,150,300`，按半网格步长固定周期则为 `0,155,0`。T3Lab Lite 与半步长周期方案的覆盖面积相同，第二行边砖尺寸仍不同。常见铺法名称可以用作界面标签，几何协议应携带明确位移基准与规则。不同产品的实际安装偏移限制需要单独输入和确认。[制造商铺法参考](https://digitalassets.daltile.com/content/dam/Marazzi/website/documents/content/MZ_tile_101_pattern_layouts_web.pdf)

## 裁切技术选择

| 技术 | 适用范围与正确性 | 开销及依赖 |
| --- | --- | --- |
| 轴对齐矩形区间求交 | 适用于首轮矩形、`0°/90°` 及轴对齐错缝。求两个轴的正长度交集即可判定是否有砖件，并保留精确宽高。扣除内部排除区会引入不同拓扑。 | 每砖常数工作，缩紧索引范围后主要随潜在砖位数增长。数学基线可独立复核，无必要的外部几何依赖。坐标、单位、字段及表示待评审。 |
| 凸窗口逐边裁切 | 适用于旋转凸砖与矩形或凸铺贴域。可得到真实顶点。固定四边的窗口与固定顶点数的砖使单砖工作量有固定上界。凹区域、孔与分离连通块需单独处理。 | 可以作为受限能力的局部实现。增加近共线、方向、交点与顶点规范化的验证成本。Partsible 和 T3Lab Lite 的实现方向不同，均需按输入约束解读。[Partsible 逐边裁切](https://github.com/nordstad/partsible/blob/eaee46019645962a0bae1f6573b25f8558bca696/backend/partsible/tile_layout/geometry.py#L317-L370) · [T3Lab Lite 逐边裁切](https://github.com/thanhtranarch/T3LabLite/blob/d06d53537e76455426d29a674abdd764b078a567/lib/GUI/TileLayoutCore.py#L156-L181) |
| Clipper2 `2.0.1` | 支持向量面布尔操作及几何偏移。两种坐标 API 均在内部使用整数坐标，缩放、填充规则和环方向需要统一。精度网格可能消去小特征。 | Boost Software License 1.0。评估 C++、C# 或 Delphi、绑定及重新分发时的声明义务。库作者的 GitHub 仓库已归档，后续维护与补丁来源需单独核实。官方精度说明和当前发布版本分别记录。[概览](https://www.angusj.com/clipper2/Docs/Overview.htm) · [精度](https://www.angusj.com/clipper2/Docs/Robustness.htm) · [归档及发布](https://github.com/AngusJohnson/Clipper2/releases/tag/Clipper2_2.0.1) · [许可证](https://github.com/AngusJohnson/Clipper2/blob/Clipper2_2.0.1/LICENSE) |
| Shapely `2.2.0` / GEOS | 提供几何交集、差集及多组件表达，可显式指定精度网格。相切结果可能是线或点，需要过滤。精度化可能折叠狭窄几何，并可能改变顶点顺序。 | Shapely 使用 BSD-3-Clause，运行依赖 NumPy，并以 GEOS 做几何计算。GEOS 使用 LGPL 2.1 体系。若将原生库随应用分发，评估实际打包及链接方式的义务。增加原生运行时和跨环境一致性验证。两库均需另建排砖网格和候选层。[交集](https://shapely.readthedocs.io/en/stable/reference/shapely.intersection.html) · [精度策略](https://shapely.readthedocs.io/en/stable/reference/shapely.set_precision.html) · [发布版依赖](https://github.com/shapely/shapely/blob/2.2.0/pyproject.toml) · [Shapely 许可证](https://github.com/shapely/shapely/blob/2.2.0/LICENSE.txt) · [GEOS 许可证](https://github.com/libgeos/geos/blob/main/COPYING) |

## 数值方案与验证口径

- **固定精度整数**可让轴向矩形长度、相位和边界比较在选定网格内精确。需要统一输入量化、舍入、负偏移和溢出范围。面积及中间运算的位宽另行核算。第三分相位可能无法整除所选单位，需明确有理数或按策略量化。
- **十进制或有理长度**可分别覆盖有限小数或整数比的精确比较，适合解释人工基准。序列化、跨环境一致性、分母增长与运行成本需要验证。任意角旋转的交点通常还需单独处理精度。
- **浮点加明确精度策略**适合几何库或一般旋转。量化和拓扑操作应有统一顺序。长度、面积和设计阈值分别建模。Shewchuk 的原始研究提供了自适应精确方向判定的依据，正确的方向谓词仍需与可控的交点构造和输出规则配合。[原始论文与作者资料](https://www.cs.cmu.edu/~quake/robust.html)

以无外部依赖的矩形求交作为可解释的结果基准。后续可用 A01–A05 核对精度、重复计算和无越界，再用 R02 检查孔或断开组件。性能验证需分别记录单布局与候选批次，按转向数、潜在砖位数、排除区数、输出组件数测量计算耗时、内存和序列化开销。交互延迟目标及大规模输入上限待定。本轮比较只根据源码、手工算例和公开技术文档，未测量吞吐量或跨平台分发结果。
