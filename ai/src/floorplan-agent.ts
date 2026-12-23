import { confirmationEvents, type FlywheelTelemetryEvent, type InjectionIds } from './flywheel-telemetry';
import { isCurrentResponse } from '@tessora/contracts';
import type {
  FloorPlanProposal,
  RequestVersion,
  ResidentialProgram,
  ToolDefinition,
  ToolPermission,
  ValidationResult,
} from '@tessora/contracts';
import {
  archetypes,
  formatRepairDiagnostics,
  type FailedRule,
  validTopologyShape,
  selectRelevantKnowledgeCards,
  selectRelevantPrecedents,
  checkProgramFeasibility,
  generatePlanCandidates,
  parseResidentialProgram,
  traitLabels,
  validDesignGuidance,
  validFacade,
  validSpatialGrid,
  validSpatialIntent,
  validateTopologyGraph,
  synthesizeProgramTopology,
} from '@tessora/floorplan-gen';

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const invalid = (message: string): ValidationResult<never> => ({
  ok: false,
  issues: [{ code: 'invalid-program', path: 'program', message }],
});

export function validateResidentialProgram(value: unknown): ValidationResult<ResidentialProgram> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid('请提供住宅需求。');
  const p = value as ResidentialProgram;
  if (
    Object.keys(p).some(
      (k) =>
        ![
          'areaM2',
          'bedrooms',
          'bathrooms',
          'traits',
          'buildingType',
          'preferredStrategy',
          'designReasoning',
          'planShape',
          'footprintM',
          'entryFacade',
          'topologyGraph',
          'spatialGrid',
          'spatialIntent',
          'singleStorey',
          'footprintMode',
        ].includes(k),
    ) ||
    ('singleStorey' in p && typeof p.singleStorey !== 'boolean') ||
    ('footprintMode' in p && (!p.footprintM || !['fit', 'limit'].includes(p.footprintMode!))) ||
    !validDesignGuidance(p) ||
    ('entryFacade' in p && !validFacade(p.entryFacade)) ||
    ('spatialGrid' in p && !validSpatialGrid(p.spatialGrid)) ||
    ('spatialIntent' in p && !validSpatialIntent(p.spatialIntent)) ||
    !['detached', 'apartment'].includes(p.buildingType) ||
    !Array.isArray(p.traits) ||
    new Set(p.traits).size !== p.traits.length ||
    !Array.from(p.traits).every((t) => typeof t === 'string' && Object.hasOwn(traitLabels, t))
  )
    return invalid('需求字段、生活习惯或住宅类型无效。');
  if (
    !Number.isFinite(p.areaM2) ||
    p.areaM2 < 50 ||
    p.areaM2 > 240 ||
    !Number.isSafeInteger(p.bedrooms) ||
    !Number.isSafeInteger(p.bathrooms) ||
    p.bedrooms < 1 ||
    p.bedrooms > 4 ||
    p.bathrooms < 1 ||
    p.bathrooms > 3
  )
    return invalid('请提供 50–240 ㎡ 套内面积、1–4 间卧室和 1–3 间卫浴。');
  if ('topologyGraph' in p && (!p.topologyGraph || !validateTopologyGraph(p.topologyGraph, p).ok))
    return invalid('拓扑字段或连接关系不合法。');
  return {
    ok: true,
    value: {
      ...(p.singleStorey && { singleStorey: true }),
      ...(p.footprintMode && { footprintMode: p.footprintMode }),
      areaM2: p.areaM2,
      bedrooms: p.bedrooms,
      bathrooms: p.bathrooms,
      traits: [...p.traits],
      buildingType: p.buildingType,
      ...(p.entryFacade && { entryFacade: p.entryFacade }),
      ...(p.topologyGraph && { topologyGraph: copy(p.topologyGraph) }),
      ...(p.spatialGrid && { spatialGrid: copy(p.spatialGrid) }),
      ...(p.spatialIntent && { spatialIntent: copy(p.spatialIntent) }),
      ...(p.planShape && { planShape: p.planShape }),
      ...(p.footprintM && { footprintM: { ...p.footprintM } }),
      ...(p.preferredStrategy && { preferredStrategy: p.preferredStrategy }),
      ...(p.designReasoning && { designReasoning: copy(p.designReasoning) }),
    },
  };
}

interface Ports {
  readonly version: () => RequestVersion;
  readonly allowed: () => ReadonlySet<ToolPermission>;
}
export function createFloorPlanTools(ports: Ports, rejected?: Map<string, FailedRule>) {
  function tool<I, O>(
    name: string,
    permission: ToolPermission,
    validate: (v: unknown) => ValidationResult<I>,
    execute: (v: I) => O,
  ): ToolDefinition<I, O> {
    return {
      name,
      permission,
      validate,
      async invoke(request) {
        const version = { ...request.version };
        function reject(code: string, message: string) {
          return {
            version,
            result: {
              ok: false as const,
              kind: code === 'stale' ? ('cancelled' as const) : ('invalid' as const),
              issues: [{ code, path: name, message }],
            },
          };
        }
        function guard() {
          if (!ports.allowed().has(permission)) return reject('forbidden', '没有使用该工具的权限。');
          if (!isCurrentResponse(version, ports.version())) return reject('stale', '工程已变化，请重新生成。');
        }
        const denied = guard();
        if (denied) return denied;
        const input = validate(request.input);
        if (!input.ok) return { version, result: { ok: false, kind: 'invalid', issues: input.issues } };
        try {
          const value = await execute(input.value);
          return guard() ?? { version, result: { ok: true, value } };
        } catch {
          return reject('solve', '无法满足分翼尺度和房间要求。');
        }
      },
    };
  }
  return {
    listArchetypes: tool(
      'space.listArchetypes',
      'L1-read',
      (v): ValidationResult<null> => (v === null ? { ok: true, value: null } : invalid('读取原型无需参数。')),
      () => copy(archetypes),
    ),
    checkProgramFeasibility: tool(
      'space.checkProgramFeasibility',
      'L2-analyze',
      validateResidentialProgram,
      checkProgramFeasibility,
    ),
    generatePlanCandidates: tool(
      'space.generatePlanCandidates',
      'L3-propose',
      validateResidentialProgram,
      (program) => generatePlanCandidates(program, rejected),
    ),
  };
}

const gatewayErrors = new Map([
  ['not-configured', '本地服务未配置 DeepSeek。'],
  ['provider-auth', 'DeepSeek 密钥无效或无权访问。'],
  ['provider-balance', 'DeepSeek 账户余额不足。'],
  ['timeout', 'DeepSeek 响应超时。'],
  ['rate-limited', 'DeepSeek 请求已限流，请稍后再试。'],
  ['invalid-response', 'DeepSeek 返回的需求格式无效。'],
  ['invalid-request', '请移除工程数据、坐标或密钥后再试。'],
]);

type InferredField = Exclude<
  keyof ResidentialProgram,
  | 'preferredStrategy'
  | 'designReasoning'
  | 'entryFacade'
  | 'topologyGraph'
  | 'spatialGrid'
  | 'spatialIntent'
  | 'singleStorey'
  | 'footprintMode'
>;
export interface FloorPlanRepairRequest {
  text: string;
  previousProgram: ResidentialProgram;
  diagnostics: ReturnType<typeof formatRepairDiagnostics>;
  attempt: number;
}
export interface FloorPlanRun {
  readonly assumptions?: readonly InferredField[];
  readonly gatewayFailed?: boolean;
  readonly diagnostics?: readonly string[];
  readonly state: 'ready' | 'clarification' | 'failed' | 'cancelled';
  readonly version: RequestVersion;
  readonly candidates: readonly FloorPlanProposal[];
  readonly program?: ResidentialProgram;
  readonly message?: string;
  readonly audit: readonly {
    tool: string;
    candidateId?: string;
    state: 'completed' | 'rejected';
    version: RequestVersion;
  }[];
}
export function createFloorPlanAgent(
  ports: Ports & {
    repair?: (payload: FloorPlanRepairRequest) => Promise<unknown>;
    maxRepairRetries?: number;
    onTelemetry?: (event: FlywheelTelemetryEvent) => void;
    interpret?: (text: string) => Promise<unknown>;
    apply: (proposal: FloorPlanProposal) => void;
  },
) {
  const tools = createFloorPlanTools(ports);
  let serial = 0;
  let pending:
    | {
        version: RequestVersion;
        candidates: readonly FloorPlanProposal[];
        seen: Set<string>;
        injected: InjectionIds;
        audit: Array<FloorPlanRun['audit'][number]>;
      }
    | undefined;
  function cancel() {
    const discarded = pending;
    serial++;
    pending = undefined;
    if (discarded?.seen.size && discarded.injected.cardIds.length) {
      try {
        ports.onTelemetry?.({ type: 'precedent_conversion', ...discarded.injected, adopted: null });
      } catch {
        /* optional */
      }
    }
  }
  return {
    tools,
    cancel,
    async run(
      input: { text: string; gateway?: boolean } | { program: ResidentialProgram },
    ): Promise<FloorPlanRun> {
      cancel();
      const job = serial,
        version = { ...ports.version() };
      const audit: Array<FloorPlanRun['audit'][number]> = [];
      const stale = () => job !== serial || !isCurrentResponse(version, ports.version());
      const diagnostics: string[] = [];
      let assumptions: InferredField[] = [];
      const result = (state: FloorPlanRun['state'], message?: string): FloorPlanRun => ({
        state,
        assumptions,
        diagnostics,
        message,
        version,
        audit,
        candidates: [],
      });
      const rejected = new Map<string, FailedRule>();
      const runTools = createFloorPlanTools(ports, rejected);
      const gatewayText = 'text' in input && input.gateway ? input.text.trim() : '';
      let stage = 'local.program';
      try {
        let raw: unknown;
        if ('program' in input) raw = input.program;
        else {
          const text = input.text.trim();
          if (!text || text.length > 1800 || /\bsk-[a-z0-9_-]{16,}/i.test(text))
            return result('clarification', '请填写简短需求并移除密钥。');
          if (input.gateway) {
            stage = 'gateway.program';
            if (!ports.interpret) throw Error();
            raw = await ports.interpret(text);
            if (stale()) throw Error();
            if (raw && typeof raw === 'object' && 'shapeRepair' in raw && 'program' in raw) {
              const passed = raw.shapeRepair === 'passed';
              audit.push({ tool: 'gateway.shapeRepair', state: passed ? 'completed' : 'rejected', version });
              diagnostics.push(passed ? '网关格式修复通过' : '网关格式修复未通过，已移除无效字段');
              raw = raw.program;
            }
            if (
              raw &&
              typeof raw === 'object' &&
              'status' in raw &&
              raw.status === 'clarification' &&
              Object.keys(raw).length === 1
            ) {
              audit.push({ tool: stage, state: 'completed', version });
              return result('clarification', '请补充大致面积、家庭人数或居室需求，也可以使用快捷参数。');
            }
            if (raw && typeof raw === 'object' && 'assumptions' in raw) {
              const { assumptions: keys, ...fields } = raw;
              if (
                !Array.isArray(keys) ||
                new Set(keys).size !== keys.length ||
                !keys.every((k) => ['areaM2', 'bedrooms', 'bathrooms', 'buildingType', 'traits'].includes(k))
              )
                throw Error('invalid-response');
              assumptions = [...keys];
              raw = fields;
            }
            // Mark implicit quantities even if the provider omitted its annotations.
            const explicit = parseResidentialProgram(text);
            if (raw && typeof raw === 'object' && explicit.footprintMode === 'fit')
              raw = { ...raw, areaM2: explicit.areaM2 };
            for (const key of ['areaM2', 'bedrooms', 'bathrooms'] as const) {
              if (explicit[key] === undefined && !assumptions.includes(key)) assumptions.push(key);
              if (
                explicit[key] !== undefined &&
                raw &&
                typeof raw === 'object' &&
                key in raw &&
                (raw as Record<string, unknown>)[key] !== explicit[key]
              )
                throw Error('invalid-response');
            }
            if (
              !/独栋|别墅|自建房|院子|庭院|花园|公寓|平层|商品房|板楼|apartment|flat|condo|detached|villa/i.test(
                text,
              ) &&
              !assumptions.includes('buildingType')
            )
              assumptions.push('buildingType');
            // Preserve explicit user shape/envelope constraints even if the provider omitted them.
            if (raw && typeof raw === 'object') {
              const obj: Record<string, unknown> = { ...raw };
              raw = obj;
              if (
                Array.isArray(obj.traits) &&
                explicit.traits?.some((t) => t === 'elderly-accessible' || t === 'multi-generational')
              )
                obj.traits = [
                  ...new Set([
                    ...obj.traits,
                    ...explicit.traits.filter((t) => t === 'elderly-accessible' || t === 'multi-generational'),
                  ]),
                ];
              if (explicit.singleStorey) obj.singleStorey = true;
              if (explicit.footprintMode) obj.footprintMode = explicit.footprintMode;
              if (explicit.entryFacade) obj.entryFacade = explicit.entryFacade;
              if (explicit.planShape) obj.planShape = explicit.planShape;
              if (explicit.footprintM) obj.footprintM = explicit.footprintM;
              if (explicit.spatialIntent && !('spatialIntent' in obj)) obj.spatialIntent = explicit.spatialIntent;
            }
          } else raw = parseResidentialProgram(text);
        }
        async function call<I, O>(tool: ToolDefinition<I, O>, value: I) {
          stage = tool.name;
          const response = await tool.invoke({ version, input: value });
          if (!response.result.ok || stale()) throw Error();
          audit.push({ tool: stage, state: 'completed', version });
          return response.result.value;
        }
        const budget =
          ports.repair && gatewayText ? Math.min(2, Math.max(0, Math.trunc(ports.maxRepairRetries ?? 1) || 0)) : 0;
        let attempts = 0,
          local = false;
        const explicit = parseResidentialProgram(gatewayText);
        async function retry(previousProgram: ResidentialProgram, report: FloorPlanRepairRequest['diagnostics']) {
          while (ports.repair && attempts < budget && !stale() && ports.allowed().has('L3-propose')) {
            const tool = 'gateway.repair.' + ++attempts;
            try {
              const fixed = await ports.repair({
                text: gatewayText,
                previousProgram: copy(previousProgram),
                diagnostics: report,
                attempt: attempts,
              });
              if (stale()) throw Error();
              if (!fixed || typeof fixed !== 'object') throw Error();
              const next = { ...fixed } as Record<string, unknown>;
              delete next.assumptions;
              for (const key of [
                'areaM2',
                'bedrooms',
                'bathrooms',
                'buildingType',
                'entryFacade',
                'planShape',
                'footprintMode',
                'footprintM',
                'singleStorey',
              ] as const) {
                if (
                  previousProgram[key] !== undefined &&
                  (!assumptions.includes(key as InferredField) || explicit[key] !== undefined)
                )
                  next[key] = previousProgram[key];
              }
              if (!Array.isArray(next.traits)) throw Error();
              next.traits = [
                ...new Set([
                  ...next.traits,
                  ...(explicit.traits ?? []),
                  ...previousProgram.traits.filter(
                    (t) => t === 'elderly-accessible' || t === 'multi-generational',
                  ),
                ]),
              ];
              const { topologyGraph, spatialIntent, spatialGrid, ...base } = next;
              if (!validateResidentialProgram(base).ok) throw Error();
              raw = next;
              audit.push({ tool, state: 'completed', version });
              return true;
            } catch {
              audit.push({ tool, state: 'rejected', version });
              if (stale()) throw Error();
            }
          }
          return false;
        }
        for (;;) {
          if (stale()) return result('cancelled');
          if (gatewayText && !local && raw && typeof raw === 'object') {
            const { topologyGraph, spatialGrid, spatialIntent, ...fields } = raw as ResidentialProgram;
            const badGrid = spatialGrid !== undefined && !validSpatialGrid(spatialGrid);
            const badIntent = spatialIntent !== undefined && !validSpatialIntent(spatialIntent);
            const base = validateResidentialProgram({
              ...fields,
              ...(!badGrid && spatialGrid && { spatialGrid }),
              ...(!badIntent && spatialIntent && { spatialIntent }),
            });
            if (base.ok) {
              const topology = topologyGraph ? validateTopologyGraph(topologyGraph, base.value) : undefined;
              const bad = [
                !topology?.ok && 'topologyGraph',
                badGrid && 'spatialGrid',
                badIntent && 'spatialIntent',
              ].filter((rule): rule is string => !!rule);
              if (bad.length) {
                const safe = { ...base.value, ...(validTopologyShape(topologyGraph) && { topologyGraph }) };
                const conflicts = ports.allowed().has('L2-analyze')
                  ? checkProgramFeasibility(base.value)
                  : undefined;
                if (
                  await retry(
                    safe,
                    formatRepairDiagnostics({
                      topology,
                      feasibility: conflicts,
                      failed_rules: bad.map((rule) => ({ rule })),
                    }),
                  )
                )
                  continue;
                local = true;
                raw = {
                  ...base.value,
                  topologyGraph: topology?.ok
                    ? topologyGraph
                    : synthesizeProgramTopology(base.value, undefined, base.value.spatialIntent),
                };
                diagnostics.push(topology?.ok ? '已移除无效空间提示' : '拓扑校验未通过，已本地合成');
              }
            }
          }
          const valid = validateResidentialProgram(raw);
          audit.push({
            tool: gatewayText ? 'gateway.program' : 'local.program',
            state: valid.ok ? 'completed' : 'rejected',
            version,
          });
          if (!valid.ok) return result('clarification', valid.issues[0].message);
          const program = valid.value;
          const feasibility = await call(runTools.checkProgramFeasibility, program);
          rejected.clear();
          const candidates = feasibility.feasible ? await call(runTools.generatePlanCandidates, program) : [];
          if (stale()) return result('cancelled');
          if (!candidates.length) {
            const report = formatRepairDiagnostics({
              feasibility,
              failed_rules: feasibility.feasible ? [{ rule: 'hard_audit' }, ...rejected.values()] : [],
            });
            if (!local && (await retry(program, report))) continue;
            if (gatewayText && !local && feasibility.feasible) {
              local = true;
              const { topologyGraph, spatialGrid, ...base } = program;
              raw = { ...base, topologyGraph: synthesizeProgramTopology(base, undefined, base.spatialIntent) };
              diagnostics.push('候选未通过硬审计，已本地合成');
              continue;
            }
            diagnostics.push(...report.failed_rules.map((r) => r.rule));
            return {
              ...result(
                'clarification',
                !feasibility.feasible
                  ? feasibility.suggestions.join(' ')
                  : program.footprintMode
                    ? '在外墙宽深上限内未找到通过审计的方案。请检查净面积、层数和房间需求，未放宽边界。'
                    : '当前面积下无法同时满足房间数、采光和净空。请增加面积或减少独立房间。',
              ),
              program,
            };
          }
          if (gatewayText && !local)
            diagnostics.push(attempts ? '第 ' + attempts + ' 轮修复后通过' : '模型方案直接通过');
          if (local && ports.repair) audit.push({ tool: 'local.synthesis', state: 'completed', version });
          const injected = {
            precedentIds: gatewayText ? selectRelevantPrecedents(gatewayText).map((p) => p.id) : [],
            cardIds: gatewayText ? selectRelevantKnowledgeCards(gatewayText).map((c) => c.id) : [],
          };
          pending = { version: { ...version }, candidates: copy(candidates), seen: new Set(), audit, injected };
          return { ...result('ready'), program, candidates };
        }
      } catch (error) {
        audit.push({ tool: stage, state: 'rejected', version });
        if (stale()) return result('cancelled');
        if (stage === 'gateway.program') {
          const reason = error instanceof Error ? error.message : '';
          return {
            ...result('failed', gatewayErrors.get(reason) ?? '无法连接 DeepSeek 网关。'),
            gatewayFailed: true,
          };
        }
        return result('failed', '工具不可用，请检查权限和需求后重试。');
      }
    },
    preview(version: RequestVersion, id: string) {
      if (
        !pending ||
        !isCurrentResponse(version, pending.version) ||
        !isCurrentResponse(version, ports.version()) ||
        !pending.candidates.some((c) => c.plan.id === id)
      )
        return false;
      pending.seen.add(id);
      pending.audit.push({ tool: 'preview', candidateId: id, state: 'completed', version: { ...version } });
      return true;
    },
    confirm(version: RequestVersion, id: string, confirmed: boolean) {
      const candidate = pending?.candidates.find((c) => c.plan.id === id);
      if (
        confirmed !== true ||
        !candidate ||
        !pending?.seen.has(id) ||
        !ports.allowed().has('L3-propose') ||
        !isCurrentResponse(version, pending.version) ||
        !isCurrentResponse(version, ports.version())
      )
        return false;
      const { audit, candidates, injected } = pending;
      pending = undefined;
      cancel();
      try {
        ports.apply(candidate);
        audit.push({ tool: 'user.apply', candidateId: id, state: 'completed', version: { ...version } });
        if (ports.onTelemetry) {
          try {
            for (const event of confirmationEvents(candidate, candidates, injected)) {
              try {
                ports.onTelemetry(event);
              } catch {
                /* A sink cannot roll back application. */
              }
            }
          } catch {
            /* Keep confirmation atomic even if metrics are unavailable. */
          }
        }
        return true;
      } catch {
        audit.push({ tool: 'user.apply', candidateId: id, state: 'rejected', version: { ...version } });
        return false;
      }
    },
  };
}
