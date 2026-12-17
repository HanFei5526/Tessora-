# Tessora Render Engine · APP-007

Windows x64 内测便携包。双击 Tessora.cmd，在本机浏览器使用 http://127.0.0.1:5628/ 。同一用户请只运行一个宿主。保留命令窗口直到作业结束。项目仍由浏览器按来源保存在 IndexedDB。不同端口、浏览器和用户的项目库不通用，可用原有导出和导入功能转移项目，切勿直接清空站点数据。

进入空间色彩选取房间、镜头和材质，待载入后进入渲染出图。当前相机显示实时画面。输出保持垂直视场，改变比例会改变左右取景。建议初次使用草稿，可手填分辨率、采样和设备。对焦距离为 0 时关闭景深。JPEG 不支持透明背景。历史缩略图按项目归档，“重新渲染快照”使用原参数，“开始渲染”读取当前设计和新参数。删除任务也会删除其本地输出和输入，已另存的文件不受影响。

## 构建与运维

开发目录使用锁文件执行 npm ci。若缺少 Git 忽略的资产，在仓库根目录运行以下命令。正式打包会逐项校验 642 个文件。需要 Windows 自带 tar、curl，打包时需联网取对应 Node 许可证。

```powershell
python scripts/install-local-assets.py Tessora_COLOR_003_80_Materials.zip Tessora_72_Furniture_GLB.zip
node tre/smoke.mjs
node tre/hardware.mjs
npm run build
node tre/package.mjs
```

dist/Tessora-TRE 携带 Node、前端产物、网关、Worker、许可证和官方完整便携包。包内 Node 直接执行 tre/host.mjs，无需系统 Python、npm 或 Blender。Vite 开发和预览也挂接同一服务。纯静态部署不支持 TRE。默认目录为 %LOCALAPPDATA%/Tessora/TRE。首次作业检查运行环境，读取内置 ZIP 或经 HTTPS 下载官方固定版本，验证 SHA-256 后解压至临时目录，对照安装清单哈希再替换版本目录。每次启动检查所有文件，清理生成的 Python 字节码。若运行组件缺失或被改写，自动从校验过的压缩包恢复。压缩包本身损坏时应重新取得完整应用包。

固定版本 4.5.3 Windows x64，见 [官方校验清单](https://download.blender.org/release/Blender4.5/blender-4.5.3.sha256)。升级需在独立目录审查发行来源、依赖版本和许可证，更新 runtime.mjs 的版本、URL、包名、压缩包与展开清单哈希，重新验证两次全新展开、离线重启、探测、相机和材料回归，发布新版包。旧运行时按版本保留，可回滚应用。当前没有在线自动升级服务。

## 协议 v1

入口为 apps/web/src/tre-export.ts，消费端为 tre/worker.py。一次任务的 job.json 是只读派生数据，不参与项目反序列化。字段含义如下。

| 字段 | 约定 |
| --- | --- |
| version, unit, axis | 1、mm、Z_UP。Three 与 Blender 均为右手系 |
| project, sceneId, planId, revision | 项目 id/name、场景、户型及版本 |
| items, paint, tiles, lens | 家具实例、配色、分区规格与镜头参数。渲染以已求值网格为准 |
| meshes | 每个材质组一条。id/slot/instance/tile 定位对象、部件、资产和砖片。position 为 xyz 平铺数组，indices 每三项为三角形，normal、uv、uv1 按顶点排列。matrix 为列主序世界矩阵，顶点和矩阵平移乘 0.001，保留旋转及缩放。clip 为世界裁切平面 |
| material, images | 每组内含材质 id、线性颜色及参数，maps 按纹理角色引用 images 中的 Base64 PNG。source 仅供诊断，绝不读取所指路径 |
| camera | 世界及投影矩阵、相机类型。固定竖向传感器，透视焦距为传感器高度乘 P11 再除 2，正交高度为 0.002/P11 米。验证 Blender 返回的投影系数 |
| lights, sky | 类型、矩阵、目标、线性色、强度、衰减、尺寸及阴影。sky 为可选 512×256 线性浮点 RGBA 经纬图 |
| settings | engine 为 CYCLES 或 EEVEE，width/height 最大 8192，samples 1–1024 或 taa 1–256，device、format、tone、exposure、denoise、threshold、bounces、transparent、debug、focus、fstop、sensor、lighting、environment、rotation、kelvin |

复用 GLTFLoader 已解码的实例和 lab-tiles.installed 的切片、缝隙、面号、分配与 UV。实时选框和辅助假阴影不导出。Three 纹理矩阵先作用于 UV，再按 flipY 校正。Base Color 与 Emission 使用 sRGB，数据贴图使用 Non-Color。AO 取红通道乘底色，粗糙度取绿、金属度取蓝并乘标量。色卡模式以平均线性亮度归一保留纹理细节。Normal 按 XY 强度映射至切线空间。Alpha 使用底图透明度及 alphaMap 绿通道。Transmission、IOR、Coat、Sheen、Emission 接 Principled BSDF。高度与位移当前按毫米转凹凸，尚无真实细分位移。错误记录对象、材质、纹理来源和异常。WebGL 加载失败独立报告并阻止提交。

点光及聚光按 1 米参考距离用 4πI / 1000^decay 近似，太阳直接取强度，矩形面光用 π × 辐亮度 × 平方米面积。半球强度除以 π 作为世界背景系数，可叠加工作台生成的 HDR 天空。非平方衰减、环境反射和屏幕空间效果无法保证像素一致。色温 0 保留原色。全景、动画、批处理需新增协议版本和输出类型，v1 仅单帧。

## 本地 API

仅本机回环、同源，所有请求带 X-TRE 请求头且值为 1。客户端每 1.2 秒读取真实状态。进度只显示 Blender 日志中的样本与阶段。并发执行数为 1，最多 8 条活动任务，输入上限 256 MiB，单次渲染 4 小时超时。

| 请求 | 行为 |
| --- | --- |
| GET /tre/status，POST /tre/status | 读取上次设备报告，或校验运行时并逐个实际试渲染 |
| POST /tre/jobs，GET /tre/jobs | 提交 v1 JSON，或列出本机任务。工作台按 project.id 过滤 |
| GET /tre/{id} | 读取状态、设备、采样、提示、时间、配置、日志尾部 |
| POST /tre/{id}/cancel，POST /tre/{id}/retry | 取消，或复制旧输入产生新 ID |
| GET /tre/{id}/image、thumb、export | 分别返回 PNG 预览、缩略图、原始输出 |
| DELETE /tre/{id} | 删除终态任务。活动任务仅取消 |

CREATED → VALIDATING → QUEUED → PREPARING → RENDERING → POST_PROCESSING → COMPLETED。准备和校验 Runtime 放在出队后，避免并发修复。输入被拒返回 400，运行错误进入 FAILED，取消进入 CANCELLED。每个 jobs/UUID 写入 job.json、state.json、worker.log 和输出。未完成记录重启后转为失败，可重试。按需保留 scene.blend。缓存含完整设计和图像，存储未加密。采用固定脚本、禁用自动执行、独立临时目录和环境变量白名单。进程仍拥有当前用户的系统权限，未做操作系统级沙箱。禁止公网代理服务。

## 发行前检查

仅限内部验证。Blender 及内置 Python、Cycles、图像、几何和驱动相关库清单取自发行包 license/license.md、license/licenses.json、spdx、others 与 copyright.txt。打包时复制到 licenses/Blender 并保留原 ZIP。调用 bpy 的两个 Python 文件随包提供源码，标记 GPL-3.0-or-later，授权安排待负责人及法务确认。Node 及其依赖见 NODE-LICENSE。React、React DOM、scheduler、Three、three-gpu-pathtracer、three-mesh-bvh 版本和 MIT 文本见 licenses。clipper2-wasm 0.4.0 的 BSL-1.0 见 apps/web/dist/licenses/clipper2-wasm.txt。

发行负责人需对照 [Blender FAQ](https://www.blender.org/support/faq/) 和 [GPL 第 6 节](https://www.gnu.org/licenses/gpl-3.0.html#section6) 审查组合方式、第三方组件和商用资产权限，取得匹配二进制的完整对应源码、补丁和构建脚本，提供与发行渠道相符的源码获取方式并实际验证下载和重建。进程隔离和上述引用均不能代替履约。尚未提供对应源码包，未做签名和发行审查。
