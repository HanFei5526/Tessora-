# APP-007 真实渲染与回归报告

2026-12-17，本地 Windows x64，Node 25.8.1，Chrome + Playwright，Blender 4.5.3，RTX 2060。验证对象为仓库 [review 工程](../color002/review.tessora.json)，并非实测住宅。以下结论仅适用于本机样本。

## 分阶段证据

| 阶段 | 实际验证与结论 |
| --- | --- |
| 01 | React / Vite / Three r184、IndexedDB、GLTFLoader、毫米 Z-up、临时着色、UV 与打包审计完成。见 [ADR](../../docs/decisions/ADR-0016-tre.md) |
| 02 | where.exe blender 无结果，默认安装目录及所查卸载项未见 Blender。官方 ZIP 400100678 字节，SHA-256 6b657c8bdd3a7b65b07b9e1ae17eb4be7dd4aa23121da7f3d3354fc2551330a7。实际后台 CPU 立方体 4 样本。隔离目录改写 readme.html 后重新运行 smoke，原哈希恢复且重新出图 |
| 03 | 浏览器导入 → 327 网格、55170 三角形 → 后台 CPU → [首图](first.png) → 浏览器显示。早期首图尚未加入贴图和光照校正 |
| 04 | 14 个家具实例、墙体、门窗和房间的可见网格。[顶视](top.png) 采用 1050 mm 剖切。每网格首末顶点世界变换抽查阈值 0.1 mm，非全部顶点或逐门窗人工测量 |
| 05 | 在浏览器设置米白亚麻与白橡木，导出 6 张图、671 个网格含 344 个砖片。600×300 mm 样本按 UV 反算相邻索引顶点距离，最大差约 0.000009 mm。未穷举旋转拼花、跨区分配和所有材质。曾遇本地材质目录缺失导致 WebGL Event，补齐并通过 642 项资产锁定校验。未复现全部历史黑材质故障 |
| 06 | [设备报告](devices-4.5.3.json) 来自实际小场景渲染。CPU、OptiX、CUDA、Eevee 可用，HIP、Metal、oneAPI 在本机未通过。摄像机检查竖向投影、目标比例和偏移。对比 [实时预览](camera.png)、[Cycles CPU](cycles.png)、[OptiX](render.png)。颜色、光照、反射不同，未作逐像素或量测校准 |
| 07 | tre/test_jobs.py 最终 PASS。CPU 取消、后续排队、OptiX JPEG、HIP 不可用明确回退 CPU、透明 OpenEXR 文件头、[Eevee PNG](eevee.png)、越界索引失败与日志、重试和历史删除通过。未验证 EXR 的每个通道、显存耗尽或真实 4 小时超时 |
| 08 | [Cycles 工作区](studio.png) 与 [Eevee 工作区](studio-eevee.png)。960×540，分别为 16 和 8 样本。提交后仍能修改宽度输入，下载有效 PNG。未承诺超大场景无卡顿 |
| 09 | tre/test_bundle.py 在新建空 LOCALAPPDATA 中调用包内 node.exe，宿主 PATH 仅 System32，HTTPS 代理指向不可用端口。缺少请求头、外站 Origin 均返回 403。首次完成 OptiX 任务 50.076 秒，重启恢复历史、缩略图和重试 15.290 秒。下载与后台文件逐字节一致。耗时含准备，单次记录非基准值 |
| 10 | main 构建、40 个测试文件 234 项、103 文件模块边界通过。CTRL-013、UX-009、r1-tiling 通过，覆盖切换、加载、连续放门、全选房间、方向设置和空白画布恢复。旧 ctrl-009-browser.mjs 在过时按钮文本处中断。tre-recovery.py 按现行控件复验重算失败、原图形及 34/20/14 计数保留、撤销 600 和重做 1 通过。旧脚本其余流程未全量复跑 |

## 复现

按 [构建说明](../../tre/README.md) 准备锁定资产、运行环境和便携包。在仓库根目录依次执行。浏览器用例要求本机已有 Chrome 和 Playwright。设备检测后再执行 Eevee 用例。启动开发服务后在第二个终端执行浏览器及队列测试。

```powershell
npm test
npm run lint
npm run build
node tre/package.mjs
python tre/test_bundle.py
npm run dev -- --port 5627
```

```powershell
python tests/e2e/tre.py http://127.0.0.1:5627/
python tests/e2e/tre.py http://127.0.0.1:5627/ --eevee
python tre/test_jobs.py
python tests/e2e/tre-recovery.py http://127.0.0.1:5627/
python tests/e2e/r1-tiling.py http://127.0.0.1:5627/
python tests/e2e/ux009-simplicity.py http://127.0.0.1:5627/
python tests/e2e/ctrl013.py http://127.0.0.1:5627/
```

## 发行限制

- 本地 main 重建 ZIP 为 dist/Tessora-TRE-APP-007-win-x64.zip，556184765 字节，SHA-256 36ad33d2a9072993414f8f6d6b226230c4a79a9f1870b1d356bd9e810fd1d53b。ZIP CRC 检查通过。主线包 807 个文件逐项对照已测目录，6 个文本文件仅换行不同。包内宿主已测，未自动点击 Windows 启动器。
- 空缓存测试复用了同一操作系统和驱动，未在无开发工具的全新 Windows 镜像或物理断网条件验收。未验证其他系统和架构、8K、真实细分位移、全材质/色温/景深组合、多宿主并发和大项目极限。保留 Windows 同用户权限风险。Vite 提示大分块及 clipper2-wasm 的 module 外置，Chrome 有 PCFSoftShadowMap 弃用和着色器精度警告。
- Blender 自带版权及许可证、Node 和前端依赖清单随包保留。尚未完成全部对应源码供应、第三方资产商用许可、安装签名与法务审查。后续先做发行审查和隔离环境矩阵，再做材质与光照标定、性能和扩展协议，不能将本机通过外推为可商业发行。
