# ADR-0021 住宅知识分层、受控修复和离线评测

已实施草稿 / 待验收 · 2026-12-23 · 04 AI Interaction · [AI-014](../../tasks/AI-014.md)

## 背景与边界

沿用 [ADR-0020](ADR-0020-three-layer-spatial-intent.md) 的意象、真实约束和拓扑职责，以及 [ADR-0019](ADR-0019-residential-review.md) 的外墙与流线口径。目标是在无显卡、无新运行依赖的机器上评估检索、策划和人工选择。00 协调 02、04、05 评审，未批准上线自动替换或模型训练。

## 知识如何进入系统

1. 负责人提供的住宅知识包 v1.0.0 原样收录于 [尺度表](../../core/floorplan-gen/src/real-layer-directives.json)。普通档参照 GB 55038-2025，适老档参照 GB 55019-2021。多代同住与适老特征都切换适老档。表内包含规范来源与设计建议。未建模的层高、设备、消防等条件以及属地适用性仍须专业复核。
2. [知识运行时](../../core/floorplan-gen/src/knowledge-runtime.mjs) 仅使用 ESM 与 JSON。卡片按标题、关键词和可选权重排序，同分按原目录顺序。五种空间组织映射到现有母题，其中放射型对应 courtyard-pavilion，网格型对应 service-poche。网关仅发送前三张卡及四份先例，不传原文或尺度表。旧 RealLayerDirectives 字段保留，新增字段及审计实测缺口均可选。
3. [先例库](../../core/floorplan-gen/src/precedent-runtime.mjs) 保留原有 24 个 ID，通过 patternRefs 关联卡片。新增 [Villa Le Lac](https://www.fondationlecorbusier.fr/oeuvre-architecture/realisations-petite-villa-au-bord-du-lac-leman-corseaux-suisse-1923-1924/)、[Maison à Bordeaux](https://www.oma.com/projects/maison-a-bordeaux)、[Rosenbaum House](https://franklloydwright.org/site/rosenbaum-house/) 和 [Rietveld Schröder House](https://www.rietveldschroderhuis.nl/en)。原作信息限于 builtLogic。服务核心、路径、采光边界、私密过渡及离散网格为本项目的设计转译，尺寸与单层拓扑不代表测绘。

| 尺度（毫米） | 普通 | 适老 |
| --- | ---: | ---: |
| 走廊净宽 | 1050 | 1200 |
| 入户 / 卧室 / 卫浴扣框净宽 | 900 / 800 / 750 | 900 / 900 / 900 |
| 回转直径 | 不要求 | 1500 |
| 寻路扩边半径 | 250 | 400 |
| 单排厨房台面前净宽 | 950 | 1200 |
| 床侧净距 | 550 | 850 |

审计按相对墙面、扣框门宽与净多边形可容纳矩形计算。床侧检验采用主卧双人床与次卧单人床试放。厨房以连续操作墙和单排台面为前提。回转硬检查验证净空预留，家具后的入口和卫浴另用障碍物切点试放并提示复核。寻路仅到公区门前或家具接近点。开门时局部余宽与走廊静态净宽分别提示。以上结果不能作为无障碍工程验收。

## 修复和信任边界

- 网关同源回环、每分钟 10 次、并发 2，首次策划和一次结构修复共享 55 秒截止时间。无效字段先隔离，修复只带合法策划及白名单诊断。独立修复端点接受 1 或 2 轮编号，重建诊断，拒绝密钥、坐标、底图和工程标识。浏览器每次请求上限 60 秒。
- Agent 的 repair 可省略，深层重试默认一次，可设 0 至 2。拓扑、可行性和候选审计失败共享这份预算。每次重验版本、权限和策划约束，失败则本地合成或澄清。网关格式重试另计。模型仅可提供需求、意象、离散矩阵和拓扑，几何与命令留在本地。预览、显式确认和一次性应用保持原有语义。
- JSONL 仅记录白名单分类、统计量及差值。确认记录选择对和转化，预览后放弃记录未采用。转化率按各注入 ID 的确认次数除以曝光次数。编辑按内存中的方案快照追溯，刷新或重开文件后不跨会话关联。仅当前浏览器来源保留最近 200 条，存储不可用时仅留内存。抽屉导出由用户主动触发。无原文、坐标、项目标识、底图、密钥或上传。校准提示不自动改变任何尺度。

## 评测及准入

[固定清单和评分](../../scripts/agent-benchmark.mjs) 按 28 组旧比例、16 组硬外框、28 组多样化需求排列。锁定 22 个编号供 Test，另 50 个为 Dev。维护清单时不得重排或因结果改分组。

```text
netAreaPrecision = max(0, 1 - min(1, meanAbsNetAreaError / 0.10))
Score = 100 * (0.4 * hardAuditPassRate + 0.3 * sixRouteReachRate
              + 0.2 * (1 - normalizedGed) + 0.1 * netAreaPrecision)
```

硬审计按首选方案十项全过且实际拓扑通过的场景比例。六路径以全部适用路线为分母，无次卧不计夜行，单层或公寓不计上楼。GED 用独立全库同类匹配的归一化距离均值。净面积相对误差绝对值先平均再截断。fit 依旧以输入外框面积为参考，差值含墙体损耗，只影响该评分，不当作违反净面积承诺。无解按硬审计和路径均失败、GED 与误差各 1 计。最低五例按单例分数排序。

- `node scripts/eval-agent-score.mjs --split=dev --profile=privacy --json` 可切换 all、dev、test 以及 baseline、circulation、privacy、daylight。脚本只启动 Vite 模块加载器，不监听端口。
- `node scripts/optimize-agent-prompt.mjs --offline --out report.json` 默认离线。每个输入使用真实求解器和家具复核，同一策划可复用不可变结果。候选通过卡片母题匹配和召回先例的拓扑距离调整排序，计分公式不奖励检索命中。离线无法测量提示语对模型的影响。
- `--live` 需 DEEPSEEK_API_KEY，会产生外部请求及费用。仅将 Dev 最低五例和当前策划指令交给优化模型。三条经检查的补丁逐一真实策划评测，冻结场景需求。只在确定 Dev 第一名后比较基线和该候选的 Test，禁止以 Test 错题继续搜索。模型调用失败时停止，不用离线结果代替。
- Dev 得分不低于基线、Test 总分不低于基线且逐例硬审计和每条既有可达路线均不退化，才标记 PROMOTE_ELIGIBLE。其余为 HOLD。两种结果均不自动发布。实际在线直通率、平均延迟和修复质量待授权实测。
