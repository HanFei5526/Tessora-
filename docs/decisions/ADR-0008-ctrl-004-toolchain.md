# ADR-0008 · Alpha 工程工具链

采用 · CTRL-004 授权范围 · 2026-11-29。正式共享基线随任务集成授权生效。

npm 11.11.0 与 Node 25.8.1 用于本轮验证。npm Workspaces 使用一个锁文件和原生本地包链接，仓库可用 npm ci 重建。选择单一 Vite 构建链和 Vitest 测试链，TypeScript 严格类型检查。React 与 React DOM 用于 Web。边界检查复用 TypeScript 的语法解析器。项目记录受支持的 Node 范围，本轮只实测以上版本。

直接依赖锁定于 package.json 和 package-lock.json。React、React DOM、Vite、Vitest 与 React 类型声明采用 MIT，TypeScript 采用 Apache-2.0。安装树许可证通过 npm query 检查，分发前应按实际产物保留相关许可及声明。正式几何库与服务依赖仍按 [D02](ADR-0002-D02.md) 与现有验证流程处理。

替代方案包括独立构建并发布各模块或新增 monorepo 编排器。当前私有 Workspace 以源代码包入口协作，共用构建与测试命令即可。
