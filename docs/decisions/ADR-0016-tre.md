# ADR-0016 TRE 双引擎（实施草案，待评审）
本次任务恢复 ADR-0015 暂停的离线方向，保留其 WebGL2、AgX 和浏览器路径追踪。主线没有 Blender 调用或桌面打包器。React 19 / Vite 7 由本机 Node 托管，纯静态站无进程能力。通过同源回环接口隔离进程。首个平台 Windows x64，独立缓存官方便携包，不依赖系统 Blender。
project-file 和 IndexedDB v2 继续管理工程。building.holes / shell 构建毫米空间，viewport 将 GLTFLoader 资产放大 1000，finishes 展开实例，lab-assets.mapped 和 lab-tiles.installed 写实际 UV。读取最终可见网格、世界矩阵、材质与当前镜头，禁止逆写工程。保留 COLOR-003 法线、反射和 GPU 上传修复。离线节点失败单独报错。正交及透视按画幅换算，半球、方向及点灯需要单独标定。共享边界为只读版本化快照，旧工程无需迁移。
官方 ZIP 含 Python、Cycles、图形与解码库，整体保留，GPL 及第三方声明、对应源码、脚本授权和再分发须逐项审查，进程隔离不构成合规结论。禁止以开发验证包直接发行。
