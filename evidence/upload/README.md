# COLOR-003 贴图传输故障复现与回归

输入 57018b4。常规 Chrome 实验未见普遍纯黑，见前次 control.json 与 scan.json。用户原浏览器缺少插件连接，无法确认其驱动错误。此次在同一客厅用测试脚本让浏览器 HTMLImageElement 的 texSubImage2D 抛错，其他渲染及实际素材保持不变。before 和 after 是同一注入条件的真实截图。

Three.js r184 的 src/renderers/webgl/WebGLState.js 中 texSubImage2D 捕获异常并记录，不能依靠图片加载 Promise 发现 GPU 上传异常。原 resources.ensure 在首次 GPU 上传之前就写入 ready。失败后槽位及历史仍记录成功，缓存纹理未得到像素，再点同款就不会重载。现用 RGBA 像素和 DataTexture 提前传输，检查错误后再缓存。图像解码新增 15 秒超时。贴图读回需要额外 CPU 内存，未验证长期大项目的峰值。生成脚本 build_library.py 已把粗糙度写入绿色通道，按 Three.js roughnessmap_fragment.glsl.js 的乘法语义，有图时系数改为 1。

对照采样为沙发 4/4/3 到 230/216/197，桌面 26/25/25 到 244/213/177。python -X utf8 tests/e2e/material-upload.py after 使用 5618 端口。法线图失败保留、重试、延迟请求、撤销重做、刷新恢复、墙漆、地面色卡、金属、透明玻璃、三种视图、WEBGL_lose_context 恢复均通过。npm run lint、npm test 234 项和 npm run build 通过。未调整曝光、自发光或 UI 操作步骤。
