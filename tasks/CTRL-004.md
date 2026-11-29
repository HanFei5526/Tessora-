# CTRL-004 首版研发工程基线初始化

状态为待验收。主责 00 Project Control。分支为 task/ctrl-004-engineering-baseline，Worktree 为仓库的 .worktrees/ctrl-004。输入基线为 0a07a5f57b10089949045d6256654a9fd9442f5c。

已验收 CTRL-003 曾按授权合入 main；四条固定研究来源的 19 个 Git blob 一致，v0.1 SHA-256 匹配初始化记录。主工作区另有两份未跟踪的既有笔记，本分支从提交创建，笔记保持在主工作区。v0.2 补明目标用户；领域契约补明有效域的空间版本、设计决策与计算政策。具体库与数值政策仍待验证。

交付包括 npm Workspace 与锁文件、契约初版、引擎接口、夹具、自动测试、边界检查及可启动 Web 工作台。验收命令和模块边界见[研发基线](../docs/architecture/engineering-baseline.md)，面积独立复算见[夹具说明](../tests/fixtures/README.md)。五项正式任务均待启动，由负责人确认集成后从同一 main SHA 创建隔离分支。

运行核验包括 npm ci、五项根命令、依赖树与许可证扫描、Chrome 实际夹具交互与截图，以及仓库差异和文档路径检查。几何拓扑、专业编辑与真实优化由后续任务验证。

最终锁定 Vite 7.3.8、Vitest 4.1.12、esbuild 0.28.2、React 与 React DOM 19.2.6、TypeScript 5.9.3。npm ci 与 npm audit 成功，报告零个已知漏洞。13 项 Vitest 测试通过，边界检查成功拒绝临时注入的核心 React 导入。147 处 Markdown 相对链接与锚点核验通过。Chrome 实测 F05 的夹具切换和测试替身调用，验证 375、768、812、1280 px，截图位于仓库外的 E:/Tessora_CTRL-004_Workbench.png。
