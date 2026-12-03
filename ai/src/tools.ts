import { isCurrentResponse } from '@tessora/contracts';
import type {
  CalculationRequest, CalculationResponse, DesignConstraint, DesignIntent, DesignObjective, DesignScope, DesignSnapshot,
  EvidenceRef, Id, RequestVersion, ToolDefinition, ToolPermission, ValidationResult,
} from '@tessora/contracts';
export interface DesignTools {
  readContext: ToolDefinition<{ snapshotId: Id }, DesignSnapshot>;
  analyze: ToolDefinition<DesignIntent, readonly EvidenceRef[]>;
  propose: ToolDefinition<DesignIntent, { readonly previewId: Id }>;
}

interface Context {
  readonly snapshot: DesignSnapshot;
  readonly scopes: readonly DesignScope[];
  readonly referenceIds: readonly Id[];
  readonly metricIds: readonly Id[];
}
export interface DesignToolPorts {
  readonly getContext: () => Context;
  readonly allowed: () => ReadonlySet<ToolPermission>;
  readonly analyze: (intent: DesignIntent, version: RequestVersion) => Promise<readonly EvidenceRef[]>;
  readonly preview: (intent: DesignIntent, version: RequestVersion) => Promise<{ readonly previewId: Id }>;
}

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const idList = (value: unknown): value is readonly Id[] => Array.isArray(value) && Array.from(value).every(nonempty);
function invalid(code: string, path: string, message: string): ValidationResult<never> {
  return { ok: false, issues: [{ code, path, message }] };
}
function scope(value: unknown): value is DesignScope {
  return record(value) && nonempty(value.id)
    && (value.kind === 'local' || value.kind === 'room' || value.kind === 'zone' || value.kind === 'plan');
}
function objective(value: unknown): value is DesignObjective {
  return record(value) && nonempty(value.metricId) && (value.direction === 'min' || value.direction === 'max');
}
function constraint(value: unknown): value is DesignConstraint {
  return record(value) && (value.kind === 'hard' || value.kind === 'preference') && nonempty(value.metricId)
    && (value.relation === 'at-most' || value.relation === 'at-least')
    && typeof value.value === 'number' && Number.isFinite(value.value) && nonempty(value.unit);
}

export function validateDesignIntent(value: unknown): ValidationResult<DesignIntent> {
  if (!record(value) || !nonempty(value.id) || !scope(value.scope)) {
    return invalid('invalid-intent', 'scope', 'A design intent requires an ID and a valid scope.');
  }
  if (!idList(value.referenceIds)) return invalid('invalid-intent', 'referenceIds', 'Expected reference IDs.');
  if (!Array.isArray(value.objectives) || !Array.from(value.objectives).every(objective)) {
    return invalid('invalid-intent', 'objectives', 'Expected design objectives with a metric and direction.');
  }
  if (!Array.isArray(value.constraints) || !Array.from(value.constraints).every(constraint)) {
    return invalid('invalid-intent', 'constraints', 'Expected finite metric constraints with units.');
  }
  return { ok: true, value: {
    id: value.id,
    scope: { kind: value.scope.kind, id: value.scope.id },
    referenceIds: [...value.referenceIds],
    objectives: value.objectives.map(({ metricId, direction }) => ({ metricId, direction })),
    constraints: value.constraints.map(({ kind, metricId, relation, value, unit }) => ({ kind, metricId, relation, value, unit })),
  } };
}

function checkIntent(intent: DesignIntent, context: Context) {
  return context.scopes.some(({ id, kind }) => id === intent.scope.id && kind === intent.scope.kind)
    && intent.referenceIds.every(id => context.referenceIds.includes(id))
    && [...intent.objectives, ...intent.constraints].every(({ metricId }) => context.metricIds.includes(metricId));
}

export function createDesignTools(ports: DesignToolPorts): DesignTools {
  function tool<I, O>(name: string, permission: ToolPermission,
    validate: (value: unknown) => ValidationResult<I>,
    withinContext: (input: I, context: Context) => boolean,
    execute: (input: I, context: Context, version: RequestVersion) => Promise<O>): ToolDefinition<I, O> {
    return {
      name, permission, validate,
      async invoke(request: CalculationRequest<I>): Promise<CalculationResponse<O>> {
        const version = { ...request.version };
        function error(code: string, message: string, kind: 'invalid' | 'failed' | 'cancelled' = 'invalid') {
          return { version, result: { ok: false as const, kind, issues: [{ code, path: '', message }] } };
        }
        function current(snapshot: DesignSnapshot) {
          return isCurrentResponse(version, {
            requestId: version.requestId, snapshotId: snapshot.id,
            spaceRevision: snapshot.spaceRevision, designRevision: snapshot.designRevision,
          });
        }
        try {
          if (!ports.allowed().has(permission)) return error('forbidden', 'The tool permission was not granted.');
          const context = ports.getContext();
          if (!current(context.snapshot)) return error('stale', 'The design snapshot has changed.', 'cancelled');
          const parsed = validate(request.input);
          if (!parsed.ok) return { version, result: { ok: false, kind: 'invalid', issues: parsed.issues } };
          if (!withinContext(parsed.value, context)) return error('out-of-context', 'The input refers to unapproved context.');
          const value = await execute(parsed.value, context, version);
          if (!ports.allowed().has(permission)) return error('forbidden', 'The tool permission was revoked.');
          if (!current(ports.getContext().snapshot)) return error('stale', 'The design snapshot has changed.', 'cancelled');
          return { version, result: { ok: true, value } };
        } catch {
          return error('tool-failed', 'The design tool could not complete.', 'failed');
        }
      },
    };
  }
  return {
    readContext: tool<{ snapshotId: Id }, DesignSnapshot>('design.readContext', 'L1-read',
      value => record(value) && nonempty(value.snapshotId)
        ? { ok: true, value: { snapshotId: value.snapshotId } }
        : invalid('invalid-context', 'snapshotId', 'Expected a snapshot ID.'),
      (input, context) => input.snapshotId === context.snapshot.id,
      async (_, context) => context.snapshot),
    analyze: tool('design.analyze', 'L2-analyze', validateDesignIntent, checkIntent,
      (intent, _, version) => ports.analyze(intent, version)),
    propose: tool('design.propose', 'L3-propose', validateDesignIntent, checkIntent,
      (intent, _, version) => ports.preview(intent, version)),
  };
}
