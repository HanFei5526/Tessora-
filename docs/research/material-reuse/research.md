# 裁切、排样与余料复用研究

状态：研究建议，非架构决策。查询日期2026-11-30。没有下载第三方源码进入仓库，没有安装算法依赖。根许可证之外的绑定/可选求解器义务必须在生产选型时逐一核对。

## 第一手来源与固定版本

|候选|证据、许可证|适配判断与实际验证界限|
|---|---|---|
|Partsible（原Planqer）|[官方仓库](https://github.com/nordstad/partsible/tree/94fd9d225a9e7aeb5aeda37923eab9c5ce765ce6)、[MIT](https://raw.githubusercontent.com/nordstad/partsible/main/LICENSE)|文档区分铺贴网格与板材排样，有kerf、90°方向、余料复用入口、裁切模板。Lite浏览器版本存在；没有据此推断全后端算法均WASM。本轮未运行其求解器，不能把文档功能当Tessora复用验证|
|Clipper2 + clipper2-wasm|[内核BSL-1.0](https://github.com/AngusJohnson/Clipper2/blob/main/LICENSE)、[WASM包装BSL-1.0](https://github.com/ErikSom/Clipper2-WASM/blob/3c244f3edd0adae6c851460fc409c15f3d235395/LICENSE)|现有0.4.0已安装；本轮实际运行真实差集、孔与多组件，不做排样最优求解；优先继续隔离在GeometryAdapter|
|PackingSolver|[固定51ea17c173b9fe9e4ba810ede538c7cc885d05f2](https://github.com/fontanf/packingsolver/tree/51ea17c173b9fe9e4ba810ede538c7cc885d05f2)、[MIT](https://github.com/fontanf/packingsolver/blob/master/LICENSE)|矩形guillotine、普通矩形和不规则问题分开；[CMake](https://github.com/fontanf/packingsolver/blob/51ea17c173b9fe9e4ba810ede538c7cc885d05f2/CMakeLists.txt)明确BUILD_WASM/Emscripten、线程Worker、HiGHS和异常设置。[官网README](https://github.com/fontanf/packingsolver)确认本地浏览器求解。不能再写“无浏览器能力”；但本轮未编译或性能实测，COOP/COEP、传递许可及数据转接待验证|
|libnest2d|[固定663daa69e1d7478669f714218e27681edbc96640](https://github.com/tamasmeszaros/libnest2d/tree/663daa69e1d7478669f714218e27681edbc96640)、[LGPLv3](https://github.com/tamasmeszaros/libnest2d/blob/master/LICENSE.txt)|C++ NFP放置；官方README声明当前对矩形/凸多边形较成熟，孔和凹形不完整，依赖Boost/Clipper/NLopt。不建议作为Tessora任意凹余料直接方案；浏览器/WASM未本地验证，链接与再分发需要专项审查|

固定SHA经git ls-remote HEAD只读核对。GitHub REST API发生限流后改用ls-remote；没有保存访问凭据。动态main文档只作为当日查阅证据，未来实现应使用上表固定版本重核。Partsible旧Planqer链接有历史缓存，实际当前README已更名，不能混为两个独立项目。

[Partsible tile文档](https://github.com/nordstad/partsible/blob/94fd9d225a9e7aeb5aeda37923eab9c5ce765ce6/docs/guide/tile-layout.md)只对矩形surface描述，不足以证明任意住宅NFP复用；其“opening”是保留不铺的窗/插座等语义，不能复制为Tessora门槛永远不铺。[sheet文档](https://github.com/nordstad/partsible/blob/94fd9d225a9e7aeb5aeda37923eab9c5ce765ce6/docs/guide/sheet-cutting.md)明确矩形、90°旋转和启发式非最优。建议参考裁切模板及kerf/方向约束，不搬运应用架构或默认排序。

## 算法层次

1. Polygon Boolean提供安装面、余料和切缝真实几何，不负责最少原砖。余料=当前材料面减去保留构件与真实切缝的并集；允许多组件/孔，不能用面积差伪造矩形。
2. 2D cutting stock从规格/库存中选择原料，bin packing将固定需求放入原料；当前优先冻结铺贴结果做二级求解，原砖数量是启发式可行上界，不是已证最优下界。
3. Level1用明确guillotine顺序的矩形余料，低复杂度、易守恒；拒绝不能满足规格/批次/方向/原厂边的匹配。手工划线和实际锯机能力尚未验证。
4. Level2用bottom-left/best-fit等多构件排样；复杂余料需要真实包含与碰撞证明，孔不能当可用料。NFP通过配置空间描述禁放平移集合，可缓存重复形状旋转，但不是裁切路径或加工可行性的证明。
5. Level3在设计合格的多个候选间Pareto比较原砖用量、不可利用损耗、剩余价值、切割次数等；不偷偷改变设计，也不预设综合分数。需要时使用用户提供ε约束。

## 学术依据

[Bennell与Oliveira 2008, The geometry of nesting problems](https://doi.org/10.1016/j.ejor.2006.11.038)比较栅格、直接几何、NFP和phi函数；[大学作者记录：Bennell与Song 2008](https://researchportal.port.ac.uk/en/publications/a-comprehensive-and-robust-procedure-for-obtaining-the-nofit-poly/)讨论Minkowski构造NFP。其研究支撑方法选择，不证明瓷砖实际可加工。NFP接触允许、kerf间距及孔/凹组件拓扑须分别建模。

## 推荐与替代

建议保留现有适配器，先验收Level1隔离原型和真实加工样件，再评测PackingSolver的矩形guillotine与不规则模式；两者通过输入输出适配对接，不将求解器类型泄漏到空间/设计域。替代方案为Tessora自主矩形贪心+真实差集继续深化。暂不采用libnest2d来承诺通用凹余料；Partsible作研究对照，不作为生产依赖。以上建议均待负责人确认。
