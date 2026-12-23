import type {
  FloorPlan,
  FloorPlanProposal,
  Opening,
  PlanArchetype,
  Point,
  Room,
  Wall,
  WallWindow,
  WingBox,
} from '@tessora/contracts';
import {
  deriveRoomBoundary,
  recomputeConnections,
  validateNetFloorPlan,
  recognizeWallRooms,
} from '@tessora/spatial';
import { exteriorMm, partitionMm } from './solver';

// A quarter disc is contained in both its axis-aligned box and its
// hinge-centred disc. Wide portals (>= 1600 mm) use symmetrical double leaves
// (radius = half - frame) instead of an oversized single leaf.
const frame = 45;
export const doubleLeafMinMm = 1600;
export function sweep(wall: Wall, center: number, half: number, flip: boolean, reverse: boolean) {
  const [[x, y], [u]] = wall.axis;
  const vertical = u === x;
  const sign = flip ? -1 : 1;
  const normal = (sign * wall.thickness) / 2;
  if (2 * half >= doubleLeafMinMm) {
    const radius = half - frame;
    const h1 = center - radius;
    const h2 = center + radius;
    const hx1 = x + (vertical ? -normal : h1);
    const hy1 = y + (vertical ? h1 : normal);
    const hx2 = x + (vertical ? -normal : h2);
    const hy2 = y + (vertical ? h2 : normal);
    const tipX = hx1 + (vertical ? -sign * radius : 0);
    const tipY = hy1 + (vertical ? 0 : sign * radius);
    return {
      hx: hx1,
      hy: hy1,
      hx2,
      hy2,
      radius,
      double: true as const,
      left: Math.min(hx1, hx2, tipX),
      right: Math.max(hx1, hx2, tipX),
      bottom: Math.min(hy1, hy2, tipY),
      top: Math.max(hy1, hy2, tipY),
    };
  }
  const radius = 2 * (half - frame);
  const hinge = center + ((reverse ? 1 : -1) * radius) / 2;
  const hx = x + (vertical ? -normal : hinge);
  const hy = y + (vertical ? hinge : normal);
  const along = reverse ? -radius : radius;
  const endX = hx + (vertical ? -sign * radius : along);
  const endY = hy + (vertical ? along : sign * radius);
  return {
    hx,
    hy,
    hx2: hx,
    hy2: hy,
    radius,
    double: false as const,
    left: Math.min(hx, endX),
    right: Math.max(hx, endX),
    bottom: Math.min(hy, endY),
    top: Math.max(hy, endY),
  };
}

export function mayCollide(a: ReturnType<typeof sweep>, b: ReturnType<typeof sweep>) {
  const left = Math.max(a.left, b.left),
    right = Math.min(a.right, b.right);
  const bottom = Math.max(a.bottom, b.bottom),
    top = Math.min(a.top, b.top);
  if (left >= right || bottom >= top) return false;
  const hits = (s: ReturnType<typeof sweep>) => {
    const dist = (hx: number, hy: number) =>
      Math.hypot(Math.max(left - hx, 0, hx - right), Math.max(bottom - hy, 0, hy - top)) < s.radius;
    return s.double ? dist(s.hx, s.hy) || dist(s.hx2, s.hy2) : dist(s.hx, s.hy);
  };
  return hits(a) && hits(b);
}

export function onCorridorBoundary(wall: Wall, boxes: readonly WingBox[]) {
  const [[x0, y0], [x1, y1]] = wall.axis;
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  const vertical = x0 === x1;
  return boxes.some(([bx, by, bu, bv]) =>
    vertical
      ? (x0 === bx || x0 === bu) && my > by && my < bv
      : (y0 === by || y0 === bv) && mx > bx && mx < bu,
  );
}

// For each supporting line, split at every box endpoint. An internal
// seam of a two-box room cancels. A change of owner preserves the T node.
export function compilePlan(a: PlanArchetype, wide: boolean) {
  type Segment = { lo: number; hi: number; id: string; left: boolean };
  const lines = new Map<string, Segment[]>();
  const boxes = a.rooms.flatMap((r) => r.boxes);
  for (const [i, [x, y, u, v]] of boxes.entries()) {
    if (
      x >= u ||
      y >= v ||
      boxes.slice(i + 1).some(([l, b, r, t]) => Math.max(x, l) < Math.min(u, r) && Math.max(y, b) < Math.min(v, t))
    )
      throw new RangeError('分翼矩形退化或重叠');
  }
  for (const { id, boxes } of a.rooms)
    for (const [x, y, u, v] of boxes) {
      const side = (key: string, lo: number, hi: number, left: boolean) => {
        if (!lines.has(key)) lines.set(key, []);
        lines.get(key)!.push({ lo, hi, id, left });
      };
      side('h' + y, x, u, true);
      side('h' + v, x, u, false);
      side('v' + x, y, v, false);
      side('v' + u, y, v, true);
    }
  const edges: { wall: Wall; left: string | null; right: string | null; length: number }[] = [];
  // Extend only runs with identical owners on both faces. Changes of
  // ownership retain every T-junction and thickness transition.
  function add(start: Point, end: Point, left: string | null, right: string | null) {
    if (left === right) return;
    const previous = edges.find(
      (e) =>
        e.left === left &&
        e.right === right &&
        e.wall.axis[1][0] === start[0] &&
        e.wall.axis[1][1] === start[1] &&
        (e.wall.axis[0][0] === start[0]) === (start[0] === end[0]),
    );
    if (previous) {
      previous.wall = { ...previous.wall, axis: [previous.wall.axis[0], end] };
      previous.length += end[0] - start[0] + end[1] - start[1];
      return;
    }
    const wall: Wall = {
      id: 'wall-' + edges.length,
      axis: [start, end],
      thickness: left && right ? partitionMm : exteriorMm,
    };
    edges.push({ wall, left, right, length: end[0] - start[0] + end[1] - start[1] });
  }
  for (const [key, segments] of lines) {
    const value = Number(key.slice(1));
    const point = (n: number): Point => (key[0] === 'h' ? [n, value] : [value, n]);
    const cuts = [...new Set(segments.flatMap((s) => [s.lo, s.hi]))].sort((a, b) => a - b);
    for (let i = 1; i < cuts.length; i++) {
      const lo = cuts[i - 1],
        hi = cuts[i];
      const owners = segments.filter((s) => s.lo <= lo && s.hi >= hi);
      add(point(lo), point(hi), owners.find((s) => s.left)?.id ?? null, owners.find((s) => !s.left)?.id ?? null);
    }
  }
  const walls = edges.map((e) => e.wall);
  const details: Record<string, FloorPlanProposal['details'][string]> = {};
  const rooms = a.rooms.map(({ id, name }) => {
    // Follow the directed edges with the interior on the left (CCW).
    const loop = new Map<string, { id: string; next: string }>();
    for (const { left, right, wall } of edges)
      if (left === id || right === id) {
        const i = left === id ? 0 : 1;
        loop.set(wall.axis[i].join(), { id: wall.id, next: wall.axis[1 - i].join() });
      }
    const first = loop.keys().next().value!;
    const wallIds: string[] = [];
    let node = first;
    do {
      const edge = loop.get(node);
      if (!edge) throw new RangeError('房间边界未闭合');
      wallIds.push(edge.id);
      loop.delete(node);
      node = edge.next;
    } while (node !== first);
    if (loop.size) throw new RangeError('房间边界不连续');
    const room: Room = {
      id,
      name,
      wallBoundary: { kind: 'wall-loop', wallIds },
      boundary: { outer: [], holes: [] },
    };
    const boundary = deriveRoomBoundary(room, walls);
    if (!boundary.ok) throw new RangeError(name + boundary.issues[0].message);
    details[id] = { height: 2800, base: 0 };
    return { ...room, boundary: boundary.value };
  });
  const occupied = new Set<string>();
  const sweeps: ReturnType<typeof sweep>[] = [];
  const openings: Opening[] = [];
  const width = wide ? 1000 : 900;
  const corner = new Set(
    a.rooms.filter((r) => ['bedroom', 'study', 'bathroom', 'kitchen'].includes(r.role)).map((r) => r.id),
  );
  const privateRoom = new Set(
    a.rooms.filter((r) => ['bedroom', 'study', 'bathroom', 'utility'].includes(r.role)).map((r) => r.id),
  );
  const hasCorridorKL =
    !!a.corridorBoxes?.length &&
    edges.some(
      (e) =>
        ((e.left === 'K' && e.right === 'L') || (e.left === 'L' && e.right === 'K')) &&
        onCorridorBoundary(e.wall, a.corridorBoxes!),
    );
  const corridorOnly = (id: string, from: string, to: string | null) =>
    !!a.corridorBoxes?.length &&
    ((id === 'door-KL' && hasCorridorKL) ||
      (from === 'L' && to !== null && privateRoom.has(to)) ||
      (to === 'L' && privateRoom.has(from)));
  const diningOnly = (id: string) =>
    (id === 'door-LK' && hasCorridorKL && a.openings.some((o) => o.id === 'door-KL')) ||
    (id === 'portal-LST' && !!a.corridorBoxes?.length && a.rooms.some((r) => r.id === 'ST' && r.boxes[0][1] === 0));
  const entryHost = (wall: Wall, right: string | null, from: string) => {
    const horizontal = wall.axis[0][1] === wall.axis[1][1];
    const face = horizontal ? (right === from ? 'north' : 'south') : (right === from ? 'west' : 'east');
    return face === (a.entryFacade ?? 'north');
  };
  for (const {
    id,
    between: [from, to],
  } of a.openings) {
    const portal = id.startsWith('portal-');
    const ringPortal = portal && ['L', 'M', 'H'].includes(from) && to !== null && ['L', 'M', 'H'].includes(to);
    const min = ringPortal ? (wide ? 1300 : 1150) : portal ? (wide ? 1400 : 1350) : to ? width + (corner.has(from) || corner.has(to) ? 950 : 400) : 1450;
    const needCorr = corridorOnly(id, from, to);
    const needDining = diningOnly(id);
    if (
      !edges.some(
        (e) =>
          e.length >= min && (to || entryHost(e.wall, e.right, from)) &&
          ((e.left === from && e.right === to) || (e.left === to && e.right === from)) &&
          (!needCorr || onCorridorBoundary(e.wall, a.corridorBoxes!)) &&
          (!needDining || !onCorridorBoundary(e.wall, a.corridorBoxes!)),
      )
    )
      throw new RangeError('门洞共墙不足 ' + id);
  }
  let deepest = 0;
  function place(index: number): boolean {
    deepest = Math.max(deepest, index);
    if (index === a.openings.length) return true;
    const {
      id,
      between: [from, to],
      anchor,
      alignAxisId,
    } = a.openings[index];
    const portal = id.startsWith('portal-');
    const needCorr = corridorOnly(id, from, to);
    const needDining = diningOnly(id);
    // Portals (e.g. master closet archways) have no swinging door leaf and keep >= 200 mm jambs on both sides.
    const widths = portal
      ? wide
        ? [1400, 1250, 1150, 1050, 1000]
        : [1400, 1200, 1100, 1000, 950]
      : id === 'door-ML'
        ? [2200, 2000, 1800, 1600, 1200]
        // Prefer a wider grocery entrance when both jambs and the swing remain clear.
        : id === 'door-KL' && !wide ? [950, width] : [to ? width : 1050];
    const clearance = portal ? 400 : to && (corner.has(to) || corner.has(from)) ? 950 : 400;
    const hosts = edges
      .filter(
        ({ left, right, wall, length }) =>
          !occupied.has(wall.id) &&
          length >= widths[widths.length - 1] + clearance &&
          ((left === from && right === to) || (right === from && left === to)) &&
          (!needCorr || onCorridorBoundary(wall, a.corridorBoxes!)) &&
          (!needDining || !onCorridorBoundary(wall, a.corridorBoxes!)) &&
          (to || entryHost(wall, right, from)),
      )
      .sort((l, r) => {
        // Place front entry door on the northmost, narrowest entry alcove, not the kitchen window wall.
        // A door swinging into the narrow cross-gallery can sever an entire wing.
        // Prefer a living-room host on the same requested facade when available.
        if(!to && a.corridorBoxes?.length) {
          const risk=(e:typeof l)=>Number(onCorridorBoundary(e.wall,a.corridorBoxes!));
          if(risk(l)!==risk(r))return risk(l)-risk(r);
        }
        if (!to) return r.wall.axis[0][1] - l.wall.axis[0][1] || l.length - r.length || l.wall.axis[0][0] - r.wall.axis[0][0];
        if (portal && id !== 'portal-LST') return l.length - r.length;
        return r.length - l.length;
      });
    if (portal) {
      // Prefer the corridor end wall before wider side walls; for longitudinal stairs (portal-LST)
      // on a long side wall, anchor at the entry-side 1F landing end instead of cutting mid-flight!
      const entrySouth = a.entryFacade === 'south';
      for (const edge of hosts)
        for (const openingWidth of widths) {
          if (edge.length < openingWidth + clearance) continue;
          const half = openingWidth / 2;
          const { wall, length } = edge;
          const verticalWall = wall.axis[0][0] === wall.axis[1][0];
          const preferSouthEnd = entrySouth && wall.axis[0][1] > 0;
          const portalCenters =
            id === 'portal-LST' && verticalWall && length >= openingWidth + 1400
              ? (preferSouthEnd ? [half + 250, length - half - 250, length / 2] : [length - half - 250, half + 250, length / 2])
              : [length / 2];
          for (const center of portalCenters) {
            occupied.add(wall.id);
            openings.push({ id, wallId: wall.id, spanMm: [center - half, center + half] });
            details[id] = { height: 2400, frame };
            if (place(index + 1)) return true;
            occupied.delete(wall.id);
            openings.pop();
          }
        }
      return false;
    }
    for (const openingWidth of widths) for (const edge of hosts) {
      if (edge.length < openingWidth + clearance) continue;
      const half = openingWidth / 2;
      const { wall, length } = edge;
      const margin = half + 200;
      const centers = [margin, length - margin];
      if (anchor === 'end') centers.splice(0, 1);
      if ((!to && anchor !== 'end') || (to && anchor === 'center' && !corner.has(to) && !corner.has(from))) centers.unshift(length / 2);
      // Resident Law 2: stagger Kitchen (K) and Guest Bath (S) doors so they never face each other across a corridor.
      const isK = from === 'K' || to === 'K';
      const isS = from === 'S' || to === 'S';
      if ((isK || isS) && centers.length > 1) {
        const rivalIds = isK ? ['door-LS', 'door-SL'] : ['door-LR', 'door-LA','door-KL', 'door-LK'];
        const rivalCoords = openings
          .filter((o) => rivalIds.includes(o.id))
          .map((o) => {
            const rw = walls.find((w) => w.id === o.wallId)!;
            const rm = (o.spanMm[0] + o.spanMm[1]) / 2;
            const rVert = rw.axis[0][0] === rw.axis[1][0];
            return { x: rVert ? rw.axis[0][0] : rw.axis[0][0] + rm, y: rVert ? rw.axis[0][1] + rm : rw.axis[0][1], vert: rVert };
          });
        if (rivalCoords.length) {
          const vert = wall.axis[0][0] === wall.axis[1][0];
          const minDist = (c: number) => {
            const cx = vert ? wall.axis[0][0] : wall.axis[0][0] + c;
            const cy = vert ? wall.axis[0][1] + c : wall.axis[0][1];
            return Math.min(...rivalCoords.map((rc) => Math.hypot(cx - rc.x, cy - rc.y)));
          };
          centers.sort((c1, c2) => minDist(c2) - minDist(c1));
        }
      }
      // Both kitchen doors should swing into the kitchen, including K → L.
      // Kitchen along the courtyard: reserve its opposite end for the worktop.
      if (id==='door-LK' && a.gardens.length && wall.axis[0][0]===wall.axis[1][0])
        centers.sort((a,b)=>b-a);
      // In shallow end kitchens keep the long back wall available for the counter.
      if (id==='door-KL' && length<2300 && wall.axis[0][0]===wall.axis[1][0])
        centers.sort((a,b)=>a-b);
      const preferred = edge.right === (isK ? 'K' : to ?? from);
      for (const center of alignAxisId ? [length / 2] : centers)
        for (const flip of to ? [preferred, !preferred] : [preferred])
          for (const reverse of [center > length / 2, center <= length / 2]) {
            const sector = sweep(wall, center, half, flip, reverse);
            if (sweeps.some((other) => mayCollide(other, sector))) continue;
            occupied.add(wall.id);
            sweeps.push(sector);
            openings.push({ id, wallId: wall.id, spanMm: [center - half, center + half] });
            details[id] = { height: 2100, frame, flip, reverse };
            if (place(index + 1)) return true;
            occupied.delete(wall.id);
            sweeps.pop();
            openings.pop();
          }
    }
    return false;
  }
  if (!place(0)) throw new RangeError('门洞净距或开启方向不可行 ' + a.openings[deepest].id);
  const windows: WallWindow[] = [];
  for (const room of rooms) {
    const role = a.rooms.find((r) => r.id === room.id)!.role;
    // A deep corner studio may have a longer side wall. Preserve the
    // north light of the work bay before ranking continuous lengths.
    const facadeRank = (edge: (typeof edges)[number]) => {
      const north = edge.right === room.id && edge.wall.axis[0][1] === edge.wall.axis[1][1];
      const south = edge.left === room.id && edge.wall.axis[0][1] === edge.wall.axis[1][1];
      if (role === 'study' && north) return 2;
      if (role === 'bedroom' && south) return 1;
      return 0;
    };
    const facades = edges
      .filter(
        (e) =>
          e.length >= 1300 &&
          e.wall.thickness === exteriorMm &&
          room.wallBoundary!.wallIds.includes(e.wall.id) &&
          !occupied.has(e.wall.id) &&
          (a.buildingType === 'detached' || e.wall.axis[0][1] === e.wall.axis[1][1]),
      )
      .sort((l, r) => facadeRank(r) - facadeRank(l) || r.length - l.length);
    const used = new Set<string>();
    for (const { wall, length, left } of facades) {
      const facing = (wall.axis[0][0] === wall.axis[1][0] ? 'v' : 'h') + Boolean(left);
      if (used.has(facing)) continue;
      used.add(facing);
      const living = role === 'living' || role === 'dining';
      const wet = role === 'bathroom' || role === 'utility';
      const half = Math.min(
        living ? 2100 : wet ? 450 : 1100,
        Math.min(length / 2 - 200, Math.floor(length * 0.36)),
      );
      windows.push({
        id: 'window-' + wall.id,
        wallId: wall.id,
        spanMm: [length / 2 - half, length / 2 + half],
        sillMm: living ? 300 : wet ? 1400 : 900,
        heightMm: living ? 2100 : wet ? 900 : 1400,
      });
      if (!living) break;
    }
  }
  const base: FloorPlan = {
    id: a.id,
    revision: 'generated-1',
    rooms,
    walls,
    windows,
    openings,
    elements: [],
    connections: [],
    frame: { unit: 'mm', origin: [0, 0], axes: 'x-right-y-up', angle: 'degrees-counterclockwise' },
  };
  const plan = { ...base, connections: recomputeConnections(base) };
  const validated = validateNetFloorPlan(plan);
  if (!validated.ok) throw Error(validated.issues[0].message);
  if (
    plan.connections.length !== openings.length ||
    plan.connections.some((c, i) => !c.rooms.every((r) => a.openings[i].between.includes(r)))
  )
    throw Error('门洞连接不匹配');
  const recognized = recognizeWallRooms(plan, plan.revision, () => {
    throw new RangeError('出现额外房间或墙段');
  });
  if (
    recognized.rooms.length !== rooms.length ||
    recognized.connections.length !== plan.connections.length ||
    rooms.some((r) => !recognized.rooms.some((v) => v.id === r.id))
  )
    throw new RangeError('房间重识别失败');
  return { plan, details };
}
