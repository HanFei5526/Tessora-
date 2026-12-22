import type { PlanArchetype, ResidentialProgram, WingBox } from '@tessora/contracts';
import { exteriorMm } from './solver';

// Transform common axes together. Dimensions refer to the outside faces, including both half walls.
export function fitEnvelope(a: PlanArchetype, p: ResidentialProgram): PlanArchetype {
  if (!p.footprintMode || !p.footprintM) return a;
  const boxes = a.rooms.flatMap((r) => r.boxes);
  function axis(i: 2 | 3, limitM: number) {
    const max = Math.max(...boxes.map((b) => b[i]));
    const cap = Math.floor((limitM * 1000 - exteriorMm) / 50) * 50;
    const scale = p.footprintMode === 'limit' ? Math.min(1, cap / max) : cap / max;
    return (x: number) => Math.round((x * scale) / 50) * 50;
  }
  const X = axis(2, p.footprintM.widthM),
    Y = axis(3, p.footprintM.depthM);
  const map = ([x, y, u, v]: WingBox): WingBox => [X(x), Y(y), X(u), Y(v)];
  return {
    ...a,
    rooms: a.rooms.map((r) => ({ ...r, boxes: r.boxes.map(map) })),
    corridorBoxes: a.corridorBoxes?.map(map),
    gardens: a.gardens.map((g) => ({ ...g, outer: g.outer.map(([x, y]) => [X(x), Y(y)] as const) })),
  };
}
