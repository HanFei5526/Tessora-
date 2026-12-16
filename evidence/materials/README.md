# COLOR-002 材质库接入

沿用 68e4194 和同一项目。运行 npm run dev -- --port 5612，打开[常规入口](http://localhost:5612/)或[实验入口](http://localhost:5612/?lab)，导入[住宅样例](../color002/review.tessora.json)后进入空间色彩。选中表面，在右侧的快捷、材质库及色卡之间切换。预览只在确认后写入当前方案。

[木纹实拍](wood.png) · [织物调色](color.png) · [重开项目](restored.png) · [录屏](workflow.webm) · [原快捷操作回归](regression/normal.webm)

## 资产与绑定

- [材质目录](../../apps/web/src/material-catalog.ts)收录 24 项。其中 21 项为 ambientCG 的 1K 材质，另有三种通用参数材质。查看[原始资产和校验清单](../../apps/web/public/lab/sources.json)与[许可](https://docs.ambientcg.com/license/)。原有 HDR 来自 [Poly Haven](https://polyhaven.com/a/studio_small_09)。不提供品牌或实测商品色保证。
- 纹理资源为 67 张 JPG。Color 按 sRGB 解码，粗糙度、OpenGL 法线、金属度和 AO 按数据纹理读取。使用 python scripts/lab-assets.py 核对哈希。在开发服务器运行时执行 python scripts/material-previews.py，可用同一 Three.js 材质工厂、固定灯光、曝光和镜头重新生成 24 张 WebP 预览。
- 右侧搜索、分类、项目已用和收藏用于浏览材质。收藏存于本机浏览器。完整纹理在选用时按资产加载，同一视口共享缓存，退出后释放。没做长期运行显存压力测试。
- 旧绑定使用 0 至 7 的数字，新绑定按表面保存 asset、baseColor、scale、rotation 弧度及 offset。项目校验拒绝未知 ID。纹理幅宽有来源或估计标识。模型使用原 UV 和包围盒尺度近似。项目基础色与贴图在线性空间相乘，选择白色保留贴图原色。数字色卡支持 HEX、RGB 和 OKLCH 滑块。
- 一般编辑仅为绑定区域添加物理材质，白模可恢复。B 至 D 实验档继续为未绑定区域使用实验预设。命中已铺砖地面时禁止确认覆盖原铺贴的纹理，换砖需返回铺贴设计。素色外观不影响原产品和核算。
- 当前范围未包含专业品牌色卡、独立命名的方案缩略图、跨设备收藏或完整的家具资产升级。现有方案可复制并保留各自绑定。

## 验证

[自动化结果](tests.txt)覆盖目录唯一性、旧值兼容、错误数据及毫米 UV 变换。npm run build 通过，仍有大文件分块提醒。执行 python tests/e2e/materials.py --lab 验证失败资源禁止确认、取消、连续换材、木纹旋转、织物调色、撤销重做、恢复及地面保护。执行 python tests/e2e/picking.py --lab 验证快捷样本、原项目及 D 档取消。
