# ADR-0017 · 无底图 AI 住宅户型生成 Agent（融合建筑逻辑与独栋/公寓参数化原型架构 · R2）

已确认 · 项目负责人 · 2026-12-20（R2 架构升级）· 关联任务 [AI-008](../../tasks/AI-008.md)。在独立任务分支 `codex/ai-008-floorplan-agent`（Worktree `.worktrees/ai-008`）实施；合入 `main` 前须经 00 审核与负责人确认。沿用 [ADR-0006](ADR-0006-D06.md)、[ADR-0009](ADR-0009-deepseek-copilot.md) 与 [ADR-0014](ADR-0014-color-001.md) 的架构边界。

## 1. 背景与 R2 纠偏决策

首轮原型按“中国/瑞士/德国流派”拆分且使用纯矩形字母拓扑拼图，导致出现双门穿堂卧室、玄关割裂客餐厅、碎片外窗等反建筑常识问题。经负责人审图与建筑先例深度调研，R2 确立以下正式决策：

1. **取消国家流派分类，全面融合经典大师与当代新兴建筑师的实建设计逻辑**：
   - 吸收瑞士（Olgiati *Villa Além*、Kerez *One Wall*、Buchner Bründler、Gus Wüstemann、Zumthor、Märkli、*Kalkbreite*、Lütjens Padmanabhan）、德国（Mies *Tugendhat/Haus Lange/Weissenhof*、AMUNT *JustK*、Summacumfemmer *San Riemo*、*R50*、*DIN 18011/18040*）、中国（张永和 *二分宅/坊宅*、张雷 *混凝土缝*、华黎、青山周平及当代盒子洄游改造）及国际神作（Aalto *Villa Mairea*、Harquitectes *House 1101*、OFFICE KGDVS、Pezo *Solo House*、MAIO *110 Rooms*、Lacaton & Vassal *Wintergarden*）的平面组织规律。
   - **重点优先支持独栋住宅（`buildingType: 'detached'`，覆盖 85–260 ㎡）**，同时支持集合公寓（`buildingType: 'apartment'`，覆盖 55–165 ㎡）。
2. **语义规划与确定性建筑求解分离**：
   - LLM/离线解析层提取结构化 `ResidentialProgram`（含 `buildingType`、`areaM2`、`bedrooms`、`bathrooms`、`traits`），不再包含 `family: CN/CH/DE`；
   - 新增结构化设计知识模块 `core/floorplan-gen/src/design-knowledge.ts`，沉淀 8 条可计算建筑设计公理（AX-1~AX-8）与真实先例逻辑，驱动方案匹配、硬性审计与可追溯建筑解释。
3. **8 条强制建筑设计公理（硬编码至编译器、求解器与单测）**：
   - **AX-1 真实建筑形体与场地虚实**：支持空网格单元格 `'.'`（非矩形轮廓）与庭院/花园/灰空间区域，独栋原生生成 **L 型、U 型双翼、三体块缝隙、内向中空庭院、自由亭台、紧凑方盒**；公寓默认仅南北采光（东西分户墙 0 假窗）。
   - **AX-2 服务核集中（Served vs. Servant）**：厨、卫、家政、玄关储藏紧凑集中，释放南向与庭院优质采光面给客餐厅与卧室。
   - **AX-3 三层动线隔离与零黑长廊**：清晰区分公区动线（入户→餐→客）、家务动线（入户/餐→厨）与私密动线（公区→微前厅→静区卧）；严禁割裂双过道。
   - **AX-4 常规卧室绝对单门与私密缓冲**：常规卧室外部进入门数**严格等于 1**（主卫门仅由主卧内部直通，不计作穿堂门）；卧室门严禁直接开在入户门旁，严禁为凑视线轴把卧室做成双门穿堂房。
   - **AX-5 门洞靠角留 650 mm 柜垛**：卧室、书房、厨卫门洞采用角部锚定（柜体侧留 `>= 650 mm` 嵌入式衣柜/橱柜垛位，门垛侧留 `180–240 mm`），保留最长完整实墙。
   - **AX-6 0 门扇碰撞与无障碍下限**：所有门洞 90° 扫掠多边形两两互不重叠；适老模式门宽 `>= 1000 mm`、关键前厅与无障碍卫浴净宽满足 `>= 1500 mm` 回转。
   - **AX-7 立面整窗与反碎窗**：同一房间沿同一外立面或庭院面的共线外墙段，统筹合并为**规整大窗/落地窗**，杜绝因内部轴网切分产生碎窗。
   - **AX-8 家具反推尺度与净面积收敛**：各房最小尺寸满足 DIN 18011 / 家具包络与通行净空，套内净面积（不含室外庭院）收敛于目标面积 `±3%` 内。

## 2. 10 套融合先例参数化原型（6 独栋 + 4 公寓）

- **独栋住宅（`detached`，85–260 ㎡，1~4 居，1~3 卫）**：
  1. `detached-l-courtyard`：L 型围合庭院宅（110–180 ㎡，Aalto *Villa Mairea* + Mies *Haus Lange*）
  2. `detached-pavilion-core`：服务核自由亭台宅（100–170 ㎡，Mies *Tugendhat* + Gus Wüstemann + Kerez）
  3. `detached-three-bar-slit`：三体块缝隙庭院宅（120–210 ㎡，Harquitectes *House 1101* + 张雷 *混凝土缝*）
  4. `detached-inward-atrium`：内向中庭环廊宅（130–240 ㎡，Olgiati *Villa Além* + Pezo *Solo House* + 张永和 *环宅*）
  5. `detached-split-wings`：双翼分合居办/多代宅（130–260 ㎡，张永和 *二分宅* + Zumthor *Haldenstein*）
  6. `detached-compact-rational`：紧凑理性独栋·适老居办（85–135 ㎡，AMUNT *JustK* + Märkli + *San Riemo* + *DIN 18040*）
- **集合公寓（`apartment`，55–165 ㎡，1~4 居，1~3 卫）**：
  7. `apt-compact-through`：紧凑高效通透宅（55–85 ㎡，*Existenzminimum* + 零过道中心起居）
  8. `apt-zoned-through`：动静分区贯通公区宅（85–118 ㎡，中式三开间南北通透 + 微型前厅 + 湿区共管井）
  9. `apt-wide-social`：宽幅横厅洄游社交宅（95–135 ㎡，宽幅大横厅 + *Wohnhalle* 岛台社交 + 双卧分置）
  10. `apt-dual-suite-grand`：多代同堂双套房大平层（125–165 ㎡，*Cluster* 双独立套房 + 独立北客卫）

## 3. 兼容与验收要求

- 既有 `FloorPlan` 几何字段、存储格式、模块边界（无 DOM、0 新增第三方运行时依赖）与现有交互基线（铺贴空白点击恢复面板、连续放门、方向设置、全选房间）全部保持不变。
- 全部 10 套原型通过 `validateNetFloorPlan`、`deriveRoomBoundary`、3D `section()`、0 门扇碰撞、常规卧室严格单门、公寓东西山墙 0 假窗、立面反碎窗及净面积 `±3%` 收敛校验；应用至画布后支持拖墙联动、撤销重做、直接铺贴与 3D 白模。
