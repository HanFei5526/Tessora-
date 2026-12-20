# ADR-0017 · 无底图 AI 住宅户型生成 Agent（中/德/瑞参数化原型库与轴网求解架构）

已确认 · 项目负责人 · 2026-12-20 · 关联任务 [AI-008](../../tasks/AI-008.md)。依据负责人确认对 [product-v0.2.md](../product/product-v0.2.md) 范围进行正式扩展，在独立任务分支 `codex/ai-008-floorplan-agent`（Worktree `.worktrees/ai-008`）实施；合入 `main` 前须经审核与负责人确认。沿用 [ADR-0006](ADR-0006-D06.md)、[ADR-0009](ADR-0009-deepseek-copilot.md) 与 [ADR-0014](ADR-0014-color-001.md) 的架构边界。

## 1. 背景与定位

围绕全屋设计前期建模门槛高的问题，首期实现**无底图 AI 住宅户型生成 Agent**：根据家庭成员、生活习惯、面积与空间需求，生成 2–3 套跨建筑谱系（中国 / 瑞士 / 德国）、真正可编辑、共墙联动的 `FloorPlan` 候选方案，为后续家具动线自动布局与空间色彩渲染奠定统一空间模型基础。

## 2. 核心架构决策

1. **语义规划与几何求解分离**：LLM 仅负责自然语言意图提取（输出强 Schema 校验的 `ResidentialProgram`）、缺项澄清与基于确定性指标的方案对比解释；**禁止 LLM 直接生成墙体坐标或绕过校验写入工程**。
2. **采用「中/德/瑞参数化轴网原型库 + 确定性约束求解」路线**：
   - 不训练重型端到端神经网络（无自托管 GPU 运维负担，且避免 RPLAN 非商用授权风险）。
   - 瑞士原型参考经典集合住宅类型学（*Wohnhalle*、*Durchwohnen*、*Enfilade*、*Schaltzimmer*），离线比例校验可参考 `CC BY 4.0` 的 SwissDwellings/MSD（运行时不分发原始数据）；德国原型基于包豪斯理性网格与 *DIN 18011/18040* 人体工学尺度原创建模；中国原型基于成熟南北通透与大横厅 LDK 类型原创建模。
3. **新增无 DOM 核心包 `@tessora/floorplan-gen`（`core/floorplan-gen`）**：
   - 仅依赖 `@tessora/contracts` 与 `@tessora/spatial`，严禁 DOM 依赖与循环引用，纳入 `scripts/check-boundaries.mjs` 与 `tsconfig.core.json` 检查。
   - 保持现有 `FloorPlan` 几何字段零破坏性变更；新增契约只读扩展置于 `core/contracts/src/floorplan-gen.ts`。
4. **共墙编译不变量**：
   - 网格节点处切分共享 `Wall`（外墙 200mm、内隔墙 120mm），每间房以 `wall-loop` 引用闭合墙段，经 `deriveRoomBoundary` 生成净面并 100% 通过 `validateNetFloorPlan`。
   - 门洞/窗洞保留角部安全墙垛、彼此零重叠、ID 互斥、满足 3D `section()` 门框与层高要求；瑞士 *Enfilade* 声明 `alignAxisId` 时保证共轴门洞世界坐标偏差 `< 1mm`。
   - 同步输出推荐 `Details`（层高与门扇开启 `flip`/`reverse`）及合法 `SpatialConnection`（含 `threshold` 多边形）。
5. **受控工具与回退**：
   - 工具分级：`L1-read`（`space.listArchetypes`）、`L2-analyze`（`space.checkProgramFeasibility`）、`L3-propose`（`space.generatePlanCandidates`）；`L4-apply` 仅由前端用户明确点击确认触发，经版本检查写入命令栈并支持 `Undo/Redo`。
   - AI 网关（`apps/api/copilot-gateway.mjs`）仅外发用户自然语言需求解析 `ResidentialProgram`，不外发工程 ID、底图或几何数据；AI 离线时前端确定性参数模式可独立工作。

## 3. 首批 6 套种子原型（80–125㎡）

1. `cn-vertical-3bay`：中国经典 · 南北通透三开间竖厅（85–110㎡）
2. `cn-ldk-wide`：中国现代 · 宽幅大横厅 LDK + 洄游动线（95–125㎡）
3. `ch-wohnhalle-switch`：瑞士经典 · *Wohnhalle* 中心起居厅 + *Schaltzimmer* 双门弹性房（85–115㎡）
4. `ch-durchwohnen-enfilade`：瑞士经典 · *Durchwohnen* 南北贯通厅 + *Enfilade* 共轴串联套间（90–120㎡）
5. `de-bauhaus-grid`：德国经典 · 包豪斯理性模数三居（80–105㎡，300mm 模数与南北日照分层）
6. `de-din-work-live`：德国规范 · *DIN 18011/18040* 高效居办一体/适老宅（85–115㎡，宽净空与 1500mm 回转节点）

## 4. 验收要求

- 模块边界（`npm run lint`）、类型检查（`npm run typecheck`）、全部单元与集成测试（`npm test`）及生产构建（`npm run build`）全部通过。
- 6 套原型在面积下界/中值/上界与多种生活习惯组合下 100% 通过 `validateNetFloorPlan`、`deriveRoomBoundary` 与 3D 剖面/门窗合法性校验，重复求解完全确定性。
- 应用方案后支持拖墙联动、撤销重做、直接进入铺贴与 3D 白模，且不破坏既有交互基线（空白点击恢复铺贴面板、连续放门、方向设置、全选房间）。
