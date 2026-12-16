# COLOR-003 本地资产集成验收

本轮以 9773ed8 为主线基线，包含 d7123a0 已验证的白模逐件搭配修正。负责人授权本地资产及验证后的接入合入 main，后续明确暂停 Blender。没有新增 Blender UI、服务或执行器。

- 80 个可见本地候选材质，每类 10 项。60 个低分辨率 AI 源图加工材质，20 个金属/玻璃参数预设。原 24 项兼容记录仍可解析，但从消费者列表移出。
- 72 个新增 GLB，加原 10 项为 82 个家具选项。保留实际槽名，增加中文区域名称。72 项均由 Three.js 实际加载，包围尺寸与清单误差不超过 2 mm，并检查 GLB 的 UV 和材质槽清单。
- 沙发、床、窗帘、书架、落地灯、吊灯和餐盘通过二维入口放置，记录墙面、房间或桌面宿主及标高。台面物体随宿主的编辑更新位置和高度。墙面安装采用最近墙轴，尚未完成窗帘与窗洞宽度自动匹配、建筑几何更新后宿主重定位的完整验收。
- 新模型平面以实际包围尺寸绘制矩形占地，不等同完整网格正投影。模型仍是程序化候选，UV 物理尺度及玻璃/灯具写实性没有逐项校准。未把灯具 emitter 几何自动视为真实光源。
- Three.js 真实客厅通过白橡木、米白亚麻替换，逐件搭配保留其余白模，撤销重做、切换显示、刷新恢复通过。此前源包 9 项 Python 测试需 Python -X utf8，已通过。
- npm run lint、npm test、npm run build 通过，234 项测试。首页/三入口、UX009、材料核算 34/20/14、连续门洞、全选、方向与空白恢复面板通过。未请求在线 AI。
- Blender 暂停，未提交 Cycles 结果或同场景对照。首次加载耗时和分块提示仍存在。

## 安装与资源

根目录执行以下命令，然后执行 npm run dev。资源安装到 apps/web/public/local，生产构建会复制到 dist。该目录和原压缩包均不进入普通 Git 历史。完整 SHA-256 锁定见 scripts/local-assets-lock.json。

    python -X utf8 scripts/install-local-assets.py "E:/Tessora（序格）/Tessora_COLOR_003_80_Materials.zip" "E:/Tessora（序格）/Tessora_72_Furniture_GLB.zip"

资源源自负责人提供的两个包，保留源清单中的来源与质量声明。包内没有独立开源许可证文件，本轮按负责人授权在本项目中接入，没有声称获得第三方转授权或品牌官方身份。对外独立分发资产前需补充明确的许可范围。

实际证据见 evidence/local-assets 的 layout.png、studio.png、model-bounds.json。测试入口为 tests/e2e/furniture-local.py、local-assets.py。本轮使用 5617 端口。
