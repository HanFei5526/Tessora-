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
  checkProgramFeasibility,
  generatePlanCandidates,
  parseResidentialProgram,
  traitLabels,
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
    Object.keys(p).some((k) => !['areaM2', 'bedrooms', 'bathrooms', 'traits', 'buildingType'].includes(k)) ||
    !['detached', 'apartment'].includes(p.buildingType) ||
    !Array.isArray(p.traits) ||
    new Set(p.traits).size !== p.traits.length ||
    !Array.from(p.traits).every((t) => typeof t === 'string' && Object.hasOwn(traitLabels, t))
  )
    return invalid('需求字段、生活习惯或住宅类型无效。');
  if (
    !Number.isFinite(p.areaM2) ||
    p.areaM2 < 50 || p.areaM2 > 260 ||
    !Number.isSafeInteger(p.bedrooms) ||
    !Number.isSafeInteger(p.bathrooms) ||
    p.bedrooms < 1 || p.bedrooms > 4 ||
    p.bathrooms < 1 || p.bathrooms > 3
  )
    return invalid('请提供 50–260 ㎡ 套内面积、1–4 间卧室和 1–3 间卫浴。');
  return {
    ok: true,
    value: {
      areaM2: p.areaM2,
      bedrooms: p.bedrooms,
      bathrooms: p.bathrooms,
      traits: [...p.traits],
      buildingType: p.buildingType,
    },
  };
}

interface Ports {
  readonly version: () => RequestVersion;
  readonly allowed: () => ReadonlySet<ToolPermission>;
}
export function createFloorPlanTools(ports: Ports) {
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
          return reject('solve', '无法满足当前轴网和房间要求。');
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
      generatePlanCandidates,
    ),
  };
}

export interface FloorPlanRun {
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
        audit: Array<FloorPlanRun['audit'][number]>;
      }
    | undefined;
  function cancel() {
    serial++;
    pending = undefined;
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
      const result = (state: FloorPlanRun['state'], message?: string): FloorPlanRun => ({
        state,
        message,
        version,
        audit,
        candidates: [],
      });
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
            if (raw && typeof raw === 'object' && 'status' in raw && raw.status === 'clarification') {
              audit.push({ tool: stage, state: 'completed', version });
              return result('clarification', '请补充面积、卧室数和卫生间数，或使用快捷参数。');
            }
          } else raw = parseResidentialProgram(text);
        }
        const valid = validateResidentialProgram(raw);
        audit.push({ tool: stage, state: valid.ok ? 'completed' : 'rejected', version });
        if (!valid.ok) return result('clarification', valid.issues[0].message);
        const program = valid.value;
        async function call<I, O>(tool: ToolDefinition<I, O>, value: I) {
          stage = tool.name;
          const response = await tool.invoke({ version, input: value });
          if (!response.result.ok || stale()) throw Error();
          audit.push({ tool: stage, state: 'completed', version });
          return response.result.value;
        }
        const feasibility = await call(tools.checkProgramFeasibility, program);
        if (!feasibility.feasible)
          return { ...result('clarification', feasibility.suggestions.join(' ')), program };
        const candidates = await call(tools.generatePlanCandidates, program);
        if (stale()) return result('cancelled');
        if (!candidates.length) return { ...result('clarification',
          '当前面积下无法同时满足房间数、采光和净空。请增加面积或减少独立房间。'), program };
        pending = { version: { ...version }, candidates: copy(candidates), seen: new Set(), audit };
        return { ...result('ready'), program, candidates };
      } catch {
        audit.push({ tool: stage, state: 'rejected', version });
        return stale()
          ? result('cancelled')
          : result(
              'failed',
              stage === 'gateway.program'
                ? '网关未配置或响应无效，请切换到离线模式。'
                : '工具不可用，请检查权限和需求后重试。',
            );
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
      const { audit } = pending;
      cancel();
      try {
        ports.apply(candidate);
        audit.push({ tool: 'user.apply', candidateId: id, state: 'completed', version: { ...version } });
        return true;
      } catch {
        audit.push({ tool: 'user.apply', candidateId: id, state: 'rejected', version: { ...version } });
        return false;
      }
    },
  };
}
