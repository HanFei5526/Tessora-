import type { FloorPlan, FloorPlanProposal, SpatialConceptId, Wall } from '@tessora/contracts';
import {
  archetypes,
  knowledgeCards,
  precedentCorpus,
  spatialConceptCatalog,
  netRoomAreaM2,
} from '@tessora/floorplan-gen';

export interface InjectionIds {
  precedentIds: string[];
  cardIds: string[];
}
type Summary = InjectionIds & {
  conceptId?: SpatialConceptId;
  archetypeId: string;
  strategy: 'open' | 'single-door' | 'through';
  metrics: { netAreaM2: number; corridorRatio: number; daylightRatio: number; normalizedGed?: number };
  audit: { passed: number; total: number };
};
type Conversion = InjectionIds & { type: 'precedent_conversion'; adopted: Summary | null };
export type FlywheelTelemetryEvent =
  | { type: 'preference_pair'; chosen: Summary; rejected: Summary[] }
  | Conversion
  | ReturnType<typeof computeFloorplanEditDiff>;

const known = (values: string[], catalog: readonly { id: string }[]) => [
  ...new Set(values.filter((id) => catalog.some((item) => item.id === id))),
];
function ids(value: InjectionIds) {
  return {
    precedentIds: known(value.precedentIds, precedentCorpus),
    cardIds: known(value.cardIds, knowledgeCards),
  };
}

export function confirmationEvents(
  q: FloorPlanProposal,
  siblings: readonly FloorPlanProposal[],
  injected: InjectionIds,
): FlywheelTelemetryEvent[] {
  const summarize = (p: FloorPlanProposal): Summary => {
    const checks = Object.values(p.audit.checks);
    const { netAreaM2, corridorRatio, daylightRatio } = p.metrics;
    const doors = p.plan.connections.filter((c) => c.rooms.includes('K')).length;
    return {
      ...ids(injected),
      conceptId: p.spatialConcept,
      archetypeId: p.archetype.id,
      strategy: doors === 0 ? 'open' : doors === 1 ? 'single-door' : 'through',
      metrics: { netAreaM2, corridorRatio, daylightRatio, normalizedGed: p.topologyGed?.normalizedGed },
      audit: { passed: checks.filter(Boolean).length, total: checks.length },
    };
  };
  const chosen = summarize(q);
  return [
    { type: 'preference_pair', chosen, rejected: siblings.filter((p) => p.plan.id !== q.plan.id).map(summarize) },
    { type: 'precedent_conversion', ...ids(injected), adopted: chosen },
  ];
}

const length = ({ axis: [a, b] }: Wall) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const openings = (p: FloorPlan) =>
  new Map([...p.openings, ...(p.windows ?? [])].map((o) => [o.id, o.spanMm[1] - o.spanMm[0]]));
const round = (n: number) => Math.round(n * 1000) / 1000;
export function computeFloorplanEditDiff(applied: FloorPlanProposal, current: FloorPlan | { plan: FloorPlan }) {
  const before = applied.plan,
    after = 'plan' in current ? current.plan : current;
  const walls = new Map(before.walls.map((w) => [w.id, w]));
  let axisChanges = 0,
    lengthChanges = 0;
  for (const w of after.walls) {
    const old = walls.get(w.id);
    if (!old) continue;
    if (JSON.stringify(old.axis) !== JSON.stringify(w.axis)) axisChanges++;
    if (length(w) !== length(old)) lengthChanges++;
  }
  const old = openings(before),
    next = openings(after);
  const hints = new Set<string>();
  let added = 0,
    removed = 0,
    resized = 0,
    widthDeltaMm = 0;
  for (const [id, width] of next) {
    const previous = old.get(id);
    if (previous === undefined) added++;
    else if (previous !== width) {
      resized++;
      widthDeltaMm += width - previous;
      const rooms = before.connections.find((c) => c.openingId === id)?.rooms;
      if (width > previous && rooms) {
        if (rooms.includes(null)) hints.add('entryDoorClearWidthMinMm');
        for (const room of rooms) {
          const role = applied.metrics.rooms.find((r) => r.id === room)?.role;
          if (role === 'bedroom') hints.add('bedroomDoorClearWidthMinMm');
          if (role === 'bathroom') hints.add('bathDoorClearWidthMinMm');
        }
      }
    }
  }
  for (const id of old.keys()) if (!next.has(id)) removed++;
  const rooms = new Map(before.rooms.map((r) => [r.id, netRoomAreaM2(r)]));
  const roomAreaDeltaM2 = after.rooms
    .map((r) => {
      const delta = netRoomAreaM2(r) - (rooms.get(r.id) ?? 0);
      rooms.delete(r.id);
      return round(delta);
    })
    .concat([...rooms.values()].map((v) => round(-v)));
  for (const r of after.rooms) {
    const prior = applied.metrics.rooms.find((m) => m.id === r.id);
    if (!prior || netRoomAreaM2(r) <= prior.areaM2 + 0.01) continue;
    if (prior.role === 'kitchen') hints.add('minKitchenAisleMm');
    if (prior.role === 'bedroom') hints.add('bedSideClearMinMm');
    if (prior.role === 'living') hints.add('minLivingWidthMm');
    if (prior.role === 'hall') hints.add('corridorClearWidthMinMm');
  }
  const total = (p: FloorPlan) => p.walls.reduce((sum, w) => sum + length(w), 0);
  return {
    type: 'edit_diff' as const,
    walls: {
      axisChanges,
      lengthChanges,
      countDelta: after.walls.length - before.walls.length,
      lengthDeltaMm: round(total(after) - total(before)),
    },
    openings: { added, removed, resized, widthDeltaMm },
    roomAreaDeltaM2,
    hints: [...hints],
  };
}

export function summarizePrecedentConversion(events: readonly FlywheelTelemetryEvent[]) {
  const counts = new Map<string, { hits: number; confirms: number; conversionRate: number }>();
  for (const e of events)
    if (e.type === 'precedent_conversion') {
      const clean = ids(e);
      for (const id of [...clean.precedentIds, ...clean.cardIds]) {
        const row = counts.get(id) ?? { hits: 0, confirms: 0, conversionRate: 0 };
        row.hits++;
        if (e.adopted) row.confirms++;
        row.conversionRate = row.confirms / row.hits;
        counts.set(id, row);
      }
    }
  return Object.fromEntries(counts);
}

// Rebuild from a closed schema, including on restore from untrusted local storage.
function sanitize(event: FlywheelTelemetryEvent): FlywheelTelemetryEvent {
  const number = (n: number) => {
    if (!Number.isFinite(n)) throw Error('invalid metric');
    return n;
  };
  function summary(s: Summary): Summary {
    if (
      !archetypes.some((a) => a.id === s.archetypeId) ||
      !['open', 'single-door', 'through'].includes(s.strategy) ||
      (s.conceptId !== undefined &&
        (typeof s.conceptId !== 'string' || !Object.hasOwn(spatialConceptCatalog, s.conceptId)))
    )
      throw Error('invalid category');
    const m = s.metrics;
    return {
      ...ids(s),
      conceptId: s.conceptId,
      archetypeId: s.archetypeId,
      strategy: s.strategy,
      metrics: {
        netAreaM2: number(m.netAreaM2),
        corridorRatio: number(m.corridorRatio),
        daylightRatio: number(m.daylightRatio),
        normalizedGed: m.normalizedGed === undefined ? undefined : number(m.normalizedGed),
      },
      audit: { passed: number(s.audit.passed), total: number(s.audit.total) },
    };
  }
  const type = event.type;
  if (type === 'preference_pair')
    return { type, chosen: summary(event.chosen), rejected: event.rejected.slice(0, 3).map(summary) };
  if (type === 'precedent_conversion')
    return { type, ...ids(event), adopted: event.adopted ? summary(event.adopted) : null };
  if (type !== 'edit_diff') throw Error('unknown event');
  const w = event.walls,
    o = event.openings;
  return {
    type,
    walls: {
      axisChanges: number(w.axisChanges),
      lengthChanges: number(w.lengthChanges),
      countDelta: number(w.countDelta),
      lengthDeltaMm: number(w.lengthDeltaMm),
    },
    openings: {
      added: number(o.added),
      removed: number(o.removed),
      resized: number(o.resized),
      widthDeltaMm: number(o.widthDeltaMm),
    },
    roomAreaDeltaM2: event.roomAreaDeltaM2.slice(0, 64).map(number),
    hints: event.hints.filter((k) =>
      [
        'entryDoorClearWidthMinMm',
        'bathDoorClearWidthMinMm',
        'bedroomDoorClearWidthMinMm',
        'minLivingWidthMm',
        'minKitchenAisleMm',
        'bedSideClearMinMm',
        'corridorClearWidthMinMm',
      ].includes(k),
    ),
  };
}

export function createFlywheelCollector(capacity = 500) {
  const events: FlywheelTelemetryEvent[] = [];
  return {
    record(event: FlywheelTelemetryEvent) {
      try {
        events.push(sanitize(event));
      } catch {
        return;
      }
      if (events.length > capacity) events.shift();
    },
    list: () => events.map(sanitize),
    toJsonl: () => events.map((e) => JSON.stringify(e)).join('\n'),
    clear: () => {
      events.length = 0;
    },
    summarize: () => summarizePrecedentConversion(events),
  };
}
