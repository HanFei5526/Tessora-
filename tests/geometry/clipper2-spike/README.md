# GEO-002 Clipper2/WASM 技术验证

这是隔离的候选实验。生产 Workspace 仅增加内部 Geometry Adapter 类型依赖。实验使用 clipper2-wasm 0.4.0，锁定 BSL-1.0 WASM 包和 MIT 的 @types/emscripten 1.41.6。npm tarball 未附单独的许可证文件，实际分发前需核对上游许可正文和署名，核实封装器与内核对应提交。[WASM 封装器及许可](https://github.com/ErikSom/Clipper2-WASM) · [Clipper2 上游](https://github.com/AngusJohnson/Clipper2)

## 复现

从仓库根执行：

```powershell
npm ci
npm run typecheck
npm run lint
npm test
npm ci --prefix tests/geometry/clipper2-spike --ignore-scripts
npm --prefix tests/geometry/clipper2-spike run typecheck
npm --prefix tests/geometry/clipper2-spike test
npx --no-install vite --host 127.0.0.1 --port 5188 --strictPort
```

在浏览器打开 `http://127.0.0.1:5188/tests/geometry/clipper2-spike/browser-probe.html`。探针使用同一 WASM 适配器、共享 F03 与实际覆盖引擎，输出测量值与通过状态。

## 本批观察

- 2026-11-29 使用 Node 25.8.1、npm 11.11.0 与 Chrome Headless 验证。浏览器探针中的斜墙夹具 F03 使用 600 × 300 mm 正铺、零缝和 `(-75,125)` mm 偏移。生成 72 个格位，参考面积 10,500,000 mm²，实际面积 10,499,999.94506836 mm²。单次 WASM 初始化约 22.3 ms，构域与覆盖约 14.2 ms。此为开发机单次开发服务器采样，后续用样本分布建立性能基准。
- F01、F02、F04 的零缝布局对照独立面积。GEO-A01–A03 的格位数与面积复算。实验也核对了柱孔归属、重叠排除并集、越界排除裁切、分离组件、正缝留空、相切无面积及候选偏移行为。
- 使用 ClipperD 精度参数 4、输入坐标范围 ±10,000,000 mm 作为试验政策。精度参数与实际二进制量化有关。约 0.000001 mm 的交叠被消去，0.01 mm 的交叠可见。F03 的面积偏差约 0.054932 mm²，实验验收上限为 0.1 mm²。该上限仅用于本次探针，正式数值政策仍待数据验证。
- 用 `PolyPathD` 保留孔与岛屿层级。依靠 WASM 做布尔运算和偏移，TypeScript 保留格位枚举、室内域构建与输入验证。当前拓扑校验采用浮点方向计算并拒绝自交、贴边孔及相交孔。生产版应补强谓词、退化与资源限制测试。
- 后续实证需覆盖大体量输入、内存增长、独立 Shapely/备选实现、生产打包与 WASM 分发。有效缝段和稳定证据引用由 00 协调，覆盖 API 目前不输出缝段。
