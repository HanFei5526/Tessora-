# 铺贴业务完整化输入审计

输入与范围见tasks/CTRL-008.md。基线48c837d，146项测试及边界检查通过。项目库现状包含浏览器端UI行为尚需实测的历史记录，因此不依据背景宣称完整验收。

## 算法与接口参考

OpenCV官方图像特征文档：https://legacy-docs.opencv.org/4.x/dd/d1a/group__imgproc__feature.html 。结构张量基于像素导数协方差的特征方向，推断不是厂家产品属性。是否采用库需依赖评审；本轮可直接实现可测试的小型像素特征，不因此引入整套OpenCV。

工具调用/结构化输出参考：https://developers.openai.com/api/docs/guides/function-calling ，https://developers.openai.com/api/docs/guides/structured-outputs 。模型只提工具请求；软件校验授权/版本并执行真实引擎。以上是可参考协议，不表示选定该供应商。实际供应商/密钥/预算仍待负责人确认，模拟模式必须可辨识。

## 集成边界

图像像素与实际mm独立；图像特征只提供证据与置信；用户或厂家确认后才形成硬约束。UI渲染是实际原砖到世界的局部变换再裁切，材料余料继承来源坐标。设计优化消费同一契约，不能另建几何事实。未知连续性明确未知。
