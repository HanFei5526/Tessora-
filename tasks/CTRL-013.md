# CTRL-013 正式产品集成

主线输入 951085a。提取 98d96fe 的空间与 Web 基础，按顺序以 cherry-pick -x 迁入 COLOR-001、002 的十次提交，原始分支保留。决策索引仅加入 ADR-0014。排除参考图接口、两项相关测试、原型与外部图片。沿用 Web 的 Three.js 许可范围。无铺贴引擎和 AI 服务改动。

首页读取未删除项目，按更新时间继续最近设计。当前项目直接恢复以避免写入后读回旧版本。空间建模、铺贴设计、空间色彩共享工作台。空间色彩为基础预览。

## 回归

npm run lint、npm run build、npm test 通过，37 个文件 223 项。构建提示 clipper2-wasm 浏览器兼容处理及三维异步包约 643 kB。AI 为离线网关及协同测试，未请求在线模型。

运行 npm run dev -- --port 5606 后，python tests/e2e/ctrl013.py http://127.0.0.1:5606/ 与 ux009-simplicity.py 同地址通过。COLOR-002 浏览器脚本使用 5606、独立输出目录及原始测试户型，跳过旧版光照对照，通过家具尺寸与多选、旧工程及铺贴往返、视角保存恢复、连续门洞、全选与方向、空白恢复及异形房推荐。截图取自测试住宅，非实测工程。

[首次首页](../evidence/ctrl013/first.png) · [最近项目](../evidence/ctrl013/home.png) · [建模](../evidence/ctrl013/plan.png) · [铺贴](../evidence/ctrl013/tiles.png) · [预览](../evidence/ctrl013/preview.png) · [后续计划](../docs/roadmap/phase-1.md)
