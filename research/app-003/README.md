# APP-003 可重复现状检查

这是应用侧审计夹具，不是材料求解器或正式业务代码。固定基线 `0f17685049b3c44681e17283aece8a11e660677c`。不修改/调用UI，不增加依赖；只使用仓库锁定的Vitest及Clipper2/WASM真实裁切。

## 执行

在本Worktree中使用现有锁文件环境（若缺环境，可执行 `npm ci --offline --ignore-scripts`，不更新锁文件）：

```powershell
npx vitest run research/app-003/current-material-audit.test.ts --silent=false --reporter=verbose
npx tsc -p research/app-003/tsconfig.json
npm test
npm run typecheck
npm run lint
```

## 已观察结果（2026-11-30）

专项5项通过。全量测试71项（66既有+5现状检查），不是专项17材料场景通过。

- 整格600×600：1整格/1片/360000 mm²安装。
- 两个300×600独立布局：2切格/2片/共360000 mm²安装；component.id相同而layout.id不同，不能推定两片来自同块实物原砖。
- 一个格位中的两个分离条：1切格/2片/120000 mm²安装。
- 600×600面扣200×200孔：320000 mm²安装。
- L形100 mm臂的凸包宽度大于100 mm，现有细窄提示不能直接用作加工/余料可用性判定。
- 应用同样的4000格位保护在4050格位请求时显式返回unsupported/coverage-limit。

Node v25.8.1一次可见输出：

```json
{"samples":[{"gridSlots":100,"installedComponents":100,"elapsedMs":8.06},{"gridSlots":1000,"installedComponents":1000,"elapsedMs":53.96},{"gridSlots":4000,"installedComponents":4000,"elapsedMs":152.12}],"rejectedGridSlots":4050,"environment":"Node; single warm-process samples; not browser or nesting benchmarks"}
```

时间是单机单样本，允许复跑变化，不用作断言。没有声称通过材料优化性能、加工可行性或真实采购数量验证。

未来接入计划见 [17场景专项计划](../../docs/research/material-application-validation-plan.md)，架构研究见 [材料应用集成审查](../../docs/architecture/material-application-integration-review.md)。
