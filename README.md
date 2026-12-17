# Tessora（序格）

Tessora 将空间建模、铺贴设计和空间色彩整合在同一个浏览器工作台中，支持单房间与完整住宅。

[产品架构与代码入口](docs/architecture/product-runtime.md) · [整合及回归记录](tasks/CTRL-014.md) · [空间色彩操作录屏](evidence/ux/after.webm)

从[产品定义 v0.2](docs/product/product-v0.2.md)、[总体架构](docs/architecture/overview.md)、[架构决策索引](docs/decisions/README.md)和[实施路线](docs/roadmap/phase-1.md)开始。开发线程遵循 [AGENTS](AGENTS.md)。历史原件按提交时点阅读，其适用范围见[研究集成记录](docs/research/integration-v02.md)。

CTRL-004 提供 v0.1.0-alpha 的研发工程入口。根目录运行 npm ci、npm run dev。开发验证命令、模块边界及任务协作见[研发工程基线](docs/architecture/engineering-baseline.md)。

## 目录导航

| 工作内容 | 入口 |
| --- | --- |
| 工作台与 AI 协同 | [网页应用](apps/web/) · [本地网关](apps/api/) · [AI 模块](ai/) |
| 空间、铺贴与设计评价 | [核心模块](core/) · [共享契约](core/contracts/) |
| 本地材质与渲染 | [安装与运行](tre/README.md) · [工具脚本](scripts/) |
| 产品与设计 | [产品定义](docs/product/) · [交互设计](docs/ux/) · [正式决策](docs/decisions/) |
| 研究与学习 | [研究原型](research/) · [工程笔记](docs/notes/) |
| 交接与验收 | [任务记录](tasks/) · [测试](tests/) · [验收证据](evidence/) |

本地参考原型、网图和导出笔记分别放入 `.local-only/ui/`、`.local-only/images/` 和 `.local-only/notes/`。材质和家具压缩包按渲染说明放在根目录。上述资料、解包资源、简历和本地密钥不提交。
