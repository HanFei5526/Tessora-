const goals = ['material-count', 'full-tile', 'edge', 'direction'] as const;
const strategies = ['material', 'visual', 'balanced'] as const;

const clarification = {
  'missing-goal': '请说明最想改善的是原砖用量、整砖覆盖、边砖宽度，还是铺贴方向。',
  'missing-limit': '请给出具体限制，例如最多 30 块原砖、整砖覆盖至少 70%，或最窄边砖至少 60 mm。',
  scope: '请先把要分析的房间或局部范围设为当前铺贴区，再发送要求。',
  reference: '当前助手无法验证参考轴、对称或砖缝对齐要求。请在画布复核这些条件后再确定方案。',
  pattern: '此入口可比较铺贴几何和材料用量。花纹方向或连纹要求需要单独核对砖面证据。',
  'locked-input': '请先在铺设设置或空间建模中确认要改变的条件，然后重新生成建议。',
  'out-of-scope': '请把要求收窄为当前铺贴区可验证的方案比较。',
} as const;

type Goal = typeof goals[number];
type Strategy = typeof strategies[number];
type Reason = keyof typeof clarification;

type ModelDecision = {
  readonly status: 'ready';
  readonly strategy: Strategy;
  readonly goals: readonly Goal[];
  readonly angleDegrees: number | null;
  readonly maxStockCount: number | null;
  readonly minFullTileCoverage: number | null;
  readonly minEdgeWidthMm: number | null;
} | { readonly status: 'clarification'; readonly reason: Reason };

const readyKeys = [
  'status', 'strategy', 'goals', 'angleDegrees', 'maxStockCount', 'minFullTileCoverage', 'minEdgeWidthMm',
];

function bounded(value: unknown, min: number, max: number): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max);
}

export function validateModelDecision(value: unknown): ModelDecision | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const data = value as Record<string, unknown>;
  if (data.status === 'clarification' && Object.keys(data).length === 2
    && typeof data.reason === 'string' && Object.hasOwn(clarification, data.reason)) {
    return { status: 'clarification', reason: data.reason as Reason };
  }
  if (data.status !== 'ready' || Object.keys(data).length !== readyKeys.length
    || !readyKeys.every(key => Object.hasOwn(data, key))) return;
  const { strategy, goals: proposed, angleDegrees, maxStockCount, minFullTileCoverage, minEdgeWidthMm } = data;
  if (!strategies.includes(strategy as Strategy) || !Array.isArray(proposed) || proposed.length > goals.length
    || !proposed.every(item => goals.includes(item))
    || !bounded(angleDegrees, -360, 360) || !bounded(maxStockCount, 1, 100000)
    || (maxStockCount !== null && !Number.isSafeInteger(maxStockCount))
    || !bounded(minFullTileCoverage, 0, 1) || !bounded(minEdgeWidthMm, 0, 20000)) return;

  return {
    status: 'ready', strategy: strategy as Strategy, goals: [...new Set<Goal>(proposed)],
    angleDegrees, maxStockCount, minFullTileCoverage, minEdgeWidthMm,
  };
}

export function modelClarification(reason: Reason): string {
  return clarification[reason];
}
