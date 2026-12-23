import { realLayerConfig } from './knowledge-runtime.mjs';
import type {
  ArchitecturalAudit,
  FloorPlan,
  FloorPlanProposal,
  PlanArchetype,
  Polygon,
  WingBox,
} from '@tessora/contracts';
import { pointInPolygon, polygonArea } from '@tessora/spatial';
import { mayCollide, onCorridorBoundary, sweep } from './compiler';

// Orthogonal net polygons. Grow a horizontal interval over consecutive
// strips only while all its cells remain inside, including at wall steps.
export function clearRectangles(polygon: Polygon) {
  const coords = (axis: number) =>
    [...new Set([polygon.outer, ...polygon.holes].flatMap((ring) => ring.map((p) => p[axis])))].sort((a, b) => a - b);
  const xs = coords(0),
    ys = coords(1);
  const rectangles = [];
  for (let j = 0; j < ys.length - 1; j++) {
    const clear = xs.slice(1).map(() => true);
    for (let k = j + 1; k < ys.length; k++) {
      let start = 0;
      for (let i = 0; i < xs.length; i++) {
        if (clear[i] && pointInPolygon([(xs[i] + xs[i + 1]) / 2, (ys[k - 1] + ys[k]) / 2], polygon)) continue;
        clear[i] = false;
        if (i > start) rectangles.push({ x: xs[start], y: ys[j], w: xs[i] - xs[start], h: ys[k] - ys[j] });
        start = i + 1;
      }
    }
  }
  return rectangles;
}

function circulation(plan: FloorPlan, a: PlanArchetype) {
  // Open living-dining-entry-corridor (L) flows seamlessly without stub walls;
  // EVERY bedroom, study and shared bathroom MUST open strictly onto the recessed corridor zone
  // (corridorBoxes boundary, or a hall room if present), NEVER onto the living/dining seating area.
  const halls = new Set(a.rooms.filter((r) => r.role === 'hall').map((r) => r.id));
  const publicRooms = new Set(a.rooms.filter((r) => r.role === 'living' || r.role === 'dining').map((r) => r.id));
  const corrBoxes = a.corridorBoxes ?? [];
  const entry = plan.connections.find((c) => c.rooms.includes(null))?.rooms.find((r) => r !== null) ?? 'L';
  const wallOf = (openingId: string) => {
    const o = plan.openings.find((v) => v.id === openingId);
    return o ? plan.walls.find((w) => w.id === o.wallId) : undefined;
  };
  const onCorr = (openingId: string) => {
    const wall = wallOf(openingId);
    return !!wall && !!corrBoxes.length && onCorridorBoundary(wall, corrBoxes);
  };
  function pathViaCorridor(end: string) {
    if (corrBoxes.length) {
      const conn = plan.connections.find(
        (c) => c.rooms.includes('L') && c.rooms.includes(end) && onCorr(c.openingId),
      );
      if (conn) return ['L', end];
      // Unified rectangular Master Suite (corridor → R dressing vestibule → portal → A master bedroom)
      if (end === 'A') {
        const toR = plan.connections.find(
          (c) => c.rooms.includes('L') && c.rooms.includes('R') && onCorr(c.openingId),
        );
        const rToA = plan.connections.find((c) => c.rooms.includes('R') && c.rooms.includes('A'));
        if (toR && rToA) return ['L', 'R', 'A'];
      }
      return [];
    }
    const allowed = new Set([entry, ...publicRooms, ...halls]);
    const queue = [[entry]],
      seen = new Set([entry]);
    for (const route of queue) {
      const node = route.at(-1)!;
      if (node === end) return route;
      const canTraverse = allowed.has(node) || (end === 'A' && node === 'R' && route.length >= 3 && halls.has(route[route.length - 2]));
      if (!canTraverse) continue;
      for (const { rooms } of plan.connections) {
        if (!rooms.includes(node)) continue;
        for (const next of rooms)
          if (next && !seen.has(next)) {
            seen.add(next);
            queue.push([...route, next]);
          }
      }
    }
    return [];
  }
  const hasKitchen = plan.rooms.some((r) => r.id === 'K');
  const kitchenHost = hasKitchen
    ? ['L', 'M'].find((id) => plan.connections.some((c) => c.rooms.includes(id) && c.rooms.includes('K')))
    : undefined;
  const domestic = hasKitchen && kitchenHost
    ? [kitchenHost, 'K']
    : !hasKitchen
      ? [entry]
      : [];
  const bedrooms = a.rooms.filter((r) => r.role === 'bedroom').map((r) => pathViaCorridor(r.id));
  const studies = a.rooms.filter((r) => r.role === 'study').map((r) => pathViaCorridor(r.id));
  const sharedBath = pathViaCorridor('S');
  const viaCorridor = (r: string[]) =>
    corrBoxes.length
      ? (r.length === 2 && r[0] === 'L') || (r.length === 3 && r[0] === 'L' && r[1] === 'R' && r[2] === 'A')
      : r.length >= 3 &&
        r.slice(1, -1).some((id) => halls.has(id)) &&
        r
          .slice(1, -1)
          .every(
            (id, idx, arr) =>
              halls.has(id) || publicRooms.has(id) || (r.at(-1) === 'A' && idx === arr.length - 1 && id === 'R'),
          );
  const connected =
    publicRooms.has(entry) &&
    domestic.length > 0 &&
    viaCorridor(sharedBath) &&
    bedrooms.every(viaCorridor) &&
    studies.every(viaCorridor);
  return {
    public: [...publicRooms],
    domestic,
    private: bedrooms,
    connected,
  };
}

type Evidence = Pick<FloorPlanProposal, 'plan' | 'details' | 'archetype' | 'metrics' | 'axiomPlan' | 'courtyards'>;
export function auditArchitecturalPlan(input: Evidence): ArchitecturalAudit {
  const {
    plan,
    details,
    archetype: a,
    metrics: m,
    axiomPlan: { constraints: c, program: p },
  } = input;
  const wide = c.accessible;
  const mode = realLayerConfig.modes[wide ? 'accessible_aging_in_place' : 'standard'];
  const limits = mode.circulation;
  const clearanceFailures: NonNullable<ArchitecturalAudit['clearanceFailures']>[number][] = [];
  function deficient(rule:string,room:string,actual_mm:number,required_mm:number) {
    if (actual_mm >= required_mm) return false;
    clearanceFailures.push({rule,room,actual_mm,required_mm});
    return true;
  }
  // Area bands refer to usable area. A fit brief only supplies outside dimensions.
  const usableArea = p.footprintMode === 'fit' ? m.netAreaM2 : p.areaM2;
  const host = (id: string) => plan.walls.find((w) => w.id === id)!;
  const role = (id: string | null) => a.rooms.find((r) => r.id === id)?.role;
  const bedroomDoors: Record<string, number> = {};
  const entries = plan.connections.filter((v) => v.rooms.includes(null));
  const entry = entries[0]?.rooms.find((r) => r !== null);
  const corrBoxes = a.corridorBoxes ?? [];
  const connOnCorridor = (openingId: string) => {
    const o = plan.openings.find((v) => v.id === openingId);
    if (!o || !corrBoxes.length) return false;
    const wall = host(o.wallId);
    return !!wall && onCorridorBoundary(wall, corrBoxes);
  };
  let entranceBuffered = entries.length === 1 && (entry === 'L' || entry === 'M');
  const hallIds = new Set(a.rooms.filter((r) => r.role === 'hall').map((r) => r.id));
  const suiteVestibuleR =
    a.rooms.some((r) => r.id === 'R') &&
    plan.connections.some((v) => v.rooms.includes('R') && v.rooms.some((id) => id === 'L' || (id !== null && hallIds.has(id)))) &&
    plan.connections.some((v) => v.rooms.includes('R') && v.rooms.includes('A'));
  for (const r of a.rooms.filter((r) => r.role === 'bedroom')) {
    const external = plan.connections.filter(
      (v) =>
        v.rooms.includes(r.id) &&
        !v.rooms.some(
          (id) =>
            ((r.id === 'A' && (id === 'D' || (id === 'R' && !suiteVestibuleR))) || (r.id === 'B' && id === 'T')) &&
            ['bathroom', 'utility'].includes(role(id) ?? ''),
        ),
    );
    bedroomDoors[r.id] = external.length;
    if (
      !entry ||
      external.some(
        (v) =>
          v.rooms.includes(null) ||
          (v.rooms.includes(entry) && (!corrBoxes.length || !connOnCorridor(v.openingId))),
      )
    )
      entranceBuffered = false;
  }
  let swingCollisions = 0,
    anchored = true,
    clearance = true;
  const sectors = plan.openings.flatMap((o) => {
    const w = host(o.wallId),
      [u, v] = w.axis,
      [l, r] = o.spanMm;
    const length = Math.hypot(v[0] - u[0], v[1] - u[1]);
    const d = details[o.id];
    if (wide && r - l < 1000) clearance = false;
    if (o.id.startsWith('portal-')) return [];
    const rooms = plan.connections.find((q) => q.openingId === o.id)!.rooms;
    const required = rooms.includes(null) ? limits.entryDoorClearWidthMinMm
      : rooms.some(id => role(id) === 'bathroom') ? limits.bathDoorClearWidthMinMm
      : rooms.some(id => role(id) === 'bedroom') ? limits.bedroomDoorClearWidthMinMm : 0;
    if (deficient('door_clearance',rooms.includes(null)?'玄关':rooms.some(id=>role(id)==='bathroom')?'卫生间':'卧室',
      r-l-2*(d.frame??45),required)) clearance=false;
    if (rooms.some((id) => ['bedroom', 'study', 'bathroom', 'kitchen'].includes(role(id) ?? ''))) {
      const near = Math.min(l, length - r);
      if (near < 180 || near > 240 || Math.max(l, length - r) < 750) anchored = false;
    }
    return [sweep(w, (l + r) / 2, (r - l) / 2, !!d.flip, !!d.reverse)];
  });
  for (const [i, sector] of sectors.entries())
    for (const other of sectors.slice(i + 1)) if (mayCollide(sector, other)) swingCollisions++;
  let fragmentedWindows = 0,
    realFacade = true,
    furnitureFeasible = true,
    daylight = true;
  let sleep = true,
    day = true,
    south = false,
    masterCornerLit = false,
    traffic = true;
  let showerReserve: WingBox | undefined;
  const diningAreaM2 = plan.rooms
    .filter((r) => role(r.id) === 'dining')
    .reduce((sum, r) => sum + polygonArea(r.boundary) / 1e6, 0);
  const hasDedicatedDining = diningAreaM2 > 0;
  let hallArea = 0,
    masterArea = 0,
    largestOther = 0,
    bathArea = 0;
  for (const room of plan.rooms) {
    const walls = plan.walls.filter((w) => room.wallBoundary?.wallIds.includes(w.id));
    const panes = (plan.windows ?? []).filter((o) => walls.some((w) => w.id === o.wallId));
    const facades = new Set<string>();
    for (const pane of panes) {
      const wall = host(pane.wallId),
        [u, v] = wall.axis;
      const vertical = u[0] === v[0];
      if ((vertical && a.buildingType === 'apartment') || wall.thickness !== 200) realFacade = false;
      const midpoint = (pane.spanMm[0] + pane.spanMm[1]) / 2;
      const insideLeft = pointInPolygon(
        vertical ? [u[0] - 110, u[1] + midpoint] : [u[0] + midpoint, u[1] + 110],
        room.boundary,
      );
      const line = (vertical ? 'x' : 'y') + Math.round(vertical ? u[0] : u[1]) + insideLeft;
      if (room.id === 'A' && !vertical && insideLeft && wall.thickness === 200) south = true;
      if (facades.has(line) || pane.spanMm[1] - pane.spanMm[0] < 800) fragmentedWindows++;
      facades.add(line);
    }
    if (room.id === 'A') {
      const exteriorWalls = new Set(
        walls.filter((w) => w.thickness === 200).map((w) => (w.axis[0][0] === w.axis[1][0] ? 'v' + w.axis[0][0] : 'h' + w.axis[0][1])),
      );
      masterCornerLit = panes.length >= 1 && exteriorWalls.size >= 2;
    }
    const kind = role(room.id);
    const rectangles = clearRectangles(room.boundary);
    const fits = (x: number, y: number) => rectangles.some((r) => r.w >= x && r.h >= y);
    const area = polygonArea(room.boundary) / 1e6;
    const box = rectangles.sort((a, b) => b.w * b.h - a.w * a.h)[0];
    const ratio = box ? Math.max(box.w / box.h, box.h / box.w) : Infinity;
    if (room.id === 'A') {
      masterArea = area;
      sleep &&= ratio <= 1.45 && area >= (usableArea < 90 ? 12.5 : 14);
    } else if (kind === 'bedroom' || kind === 'study') {
      if (kind === 'bedroom') largestOther = Math.max(largestOther, area);
      sleep &&= ratio <= 1.5 && (fits(2900, kind === 'study' ? 2600 : 3000) || (p.footprintMode === 'fit' && kind === 'bedroom' && fits(3000,2900)));
    }
    if (room.id === 'D' && kind === 'bathroom') bathArea = area;
    if (kind === 'living') {
      const min = usableArea < 85 ? 3400 : 4000;
      const minOpenArea = usableArea < 85 ? 21 : 27;
      const minLivingOnly = usableArea < 85 ? 14 : 17;
      const hasMainBay = rectangles.some((r) => r.w >= min && r.h >= min && Math.max(r.w / r.h, r.h / r.w) <= 2.6);
      day &&= (hasDedicatedDining ? area >= minLivingOnly && area + diningAreaM2 >= minOpenArea : area >= minOpenArea) && hasMainBay;
    }
    if (kind === 'dining') day &&= fits(3000, 3000);
    if (kind === 'hall') {
      hallArea += area;
      // Corridors stay crisp passageways (never bloated > 2.4 m wide dead rooms).
      traffic &&= rectangles.every((rect) => Math.min(rect.w, rect.h) <= 2400);
    }
    if (room.id === 'S' && a.id === 'detached-compact-villa' && box && !(p.singleStorey && p.bathrooms > 1)) {
      // Reserve an 850 mm flush shower strip along whichever side of the guest bath
      // clears the full 90-degree door sweep.
      const { x, y, w, h } = box;
      const strips: WingBox[] = [
        [x + w - 850, y, x + w, y + h],
        [x, y, x + 850, y + h],
        [x, y + h - 850, x + w, y + h],
        [x, y, x + w, y + 850],
      ];
      // A deep linear bathroom can reserve the full shower length at the far end.
      const linear = !wide && p.footprintMode === 'fit' && Math.max(w,h) >= 4500 && Math.min(w,h) >= 1300;
      if (linear) {
        if (h > w) strips.push([x,y,x+w,y+1500],[x,y+h-1500,x+w,y+h]);
        else strips.push([x,y,x+1500,y+h],[x+w-1500,y,x+w,y+h]);
      }
      const clearStrip = strips.find(
        ([sx, sy, su, sv]) =>
          su - sx >= 850 &&
          sv - sy >= 850 &&
          Math.max(su - sx, sv - sy) >= 1500 &&
          !sectors.some((s) => s.left < su && s.right > sx && s.bottom < sv && s.top > sy),
      );
      if (((w >= 1650 && h >= 1500) || linear) && clearStrip) showerReserve = clearStrip;
      else clearance = false;
    }
    if (kind === 'stair') {
      // Buildable double-flight staircase requires at least ~1.95 m × 3.0 m clear bay.
      traffic &&= fits(1900, 2900) || fits(2900, 1900);
    }
    if (kind === 'kitchen' && !panes.length) daylight = false;
    const turn = limits.wheelchairTurnDiameterMm;
    if (turn && (kind === 'hall' || kind === 'bathroom' || kind === 'living' || entry === room.id)) {
      const diameter = Math.max(0,...rectangles.map(r=>Math.min(r.w,r.h)));
      if (deficient('wheelchair_turn',kind==='bathroom'?'卫生间':kind==='hall'?'走廊':'客厅',diameter,turn)) clearance=false;
    }
    if (kind === 'hall' && box && Math.min(box.w, box.h) < limits.corridorClearWidthMinMm) traffic = false;
    if (kind === 'kitchen') {
      const span = mode.kitchen.counterDepthMm + mode.kitchen.singleRowAisleClearMinMm;
      const work = mode.kitchen.continuousWorkWallMinMm;
      const aisle = Math.max(0,...rectangles.filter(r=>Math.max(r.w,r.h)>=work)
        .map(r=>Math.min(r.w,r.h)-mode.kitchen.counterDepthMm));
      if (deficient('kitchen_clearance','厨房',aisle,span-mode.kitchen.counterDepthMm)) clearance=false;
    }
    if (kind === 'bedroom') {
      const bed = room.id === 'A' ? 1800 : 1200;
      const side = Math.max(0,...rectangles.flatMap(({w,h})=>[h>=2600?(w-bed)/2:0,w>=2600?(h-bed)/2:0]));
      if (deficient('bed_side_clearance',room.id==='A'?'主卧':'次卧',side,mode.bedrooms.bedSideClearMinMm)) furnitureFeasible=false;
    }
    if (kind === 'bedroom' || kind === 'study' || kind === 'living') {
      if (!panes.length) daylight = false;
      if (kind === 'bedroom' && !fits(2500, 2700)) furnitureFeasible = false;
      if (kind === 'study' && !fits(2400, 2400)) furnitureFeasible = false;
      if (kind === 'living' && !fits(3100, 3000)) furnitureFeasible = false;
      const solid = walls.some((w) => {
        const [u, v] = w.axis;
        const cuts = [...panes, ...plan.openings]
          .filter((o) => o.wallId === w.id)
          .sort((a, b) => a.spanMm[0] - b.spanMm[0]);
        let last = 100;
        for (const o of cuts) {
          if (o.spanMm[0] - last >= 1800) return true;
          last = o.spanMm[1];
        }
        return Math.hypot(v[0] - u[0], v[1] - u[1]) - 100 - last >= 1800;
      });
      if (!solid && kind !== 'living') furnitureFeasible = false;
    }
  }
  const circulationSummary = circulation(plan, a);
  const service = a.rooms.filter((r) => ['bathroom', 'kitchen', 'utility'].includes(r.role));
  const net = plan.rooms.reduce((sum, r) => sum + polygonArea(r.boundary), 0) / 1e6;
  if (corrBoxes.length) {
    hallArea =
      (corrBoxes.reduce((sum, [x, y, u, v]) => sum + (u - x) * (v - y), 0) / 1e6) * (net / m.grossAreaM2);
    traffic &&= corrBoxes.every(([x, y, u, v]) => Math.min(u - x, v - y) <= 2400);
    // Only wall-bounded strips constrain passage. Grid subdivisions at an open junction
    // are not physical obstructions. Measure between opposing wall faces.
    for (const [x,y,u,v] of corrBoxes) {
      const horizontal = u-x >= v-y;
      const faces = (offset:number) => plan.walls.filter(({axis:[a,b]}) => {
        const i = horizontal ? 1 : 0, j = 1-i;
        return a[i]===offset && b[i]===offset && Math.min(b[j],horizontal?u:v)>Math.max(a[j],horizontal?x:y);
      });
      for(const low of faces(horizontal?y:x)) for(const high of faces(horizontal?v:u)) {
        const j = horizontal ? 0 : 1;
        if (Math.min(low.axis[1][j],high.axis[1][j])<=Math.max(low.axis[0][j],high.axis[0][j])) continue;
        if (deficient('corridor_clearance','走廊',Math.min(u-x,v-y)-(low.thickness+high.thickness)/2,limits.corridorClearWidthMinMm))
          traffic=false;
      }
    }
    if (wide) clearance &&= corrBoxes.every(([x, y, u, v]) => Math.min(u - x, v - y) >= Math.max(limits.wheelchairTurnDiameterMm + 120, limits.corridorClearWidthMinMm + 200));
  }
  const outdoors = input.courtyards.reduce((sum, r) => sum + polygonArea(r.boundary), 0) / 1e6;
  const direct = (x: string, y: string) =>
    plan.connections.some((q) => q.rooms.includes(x) && q.rooms.includes(y));
  const neighborsOf = (id: string) =>
    plan.connections
      .filter((q) => q.rooms.includes(id))
      .map((q) => q.rooms.find((other) => other !== id) ?? null);
  // Open living-dining-entry-corridor (L) may connect to front entry (null), kitchen (K),
  // or private rooms ONLY along the recessed corridorBoxes boundary — NEVER on the main living/dining zone!
  const publicNotPrivateHub = plan.connections
    .filter((q) => q.rooms.includes('L'))
    .every((q) => {
      const other = q.rooms.find((id) => id !== 'L') ?? null;
      if (other === null || ['hall', 'kitchen', 'dining', 'stair'].includes(role(other) ?? '')) return true;
      return corrBoxes.length > 0 && connOnCorridor(q.openingId);
    });
  // Master Suite Integrity:
  // - Master Bath (D) MUST open exclusively inside the Master Suite (A ↔ D or A ↔ R ↔ D), NEVER onto corridor or L!
  // - Master Closet (R / 1-bath D) either opens strictly inside A, OR acts as the Unified Rectangular Suite's
  //   private dressing vestibule (corridor → R → 1200mm portal → A) while A has 0 other exterior doors!
  const hasMasterCloset = a.rooms.some((r) => r.id === 'R' || (r.id === 'D' && r.role === 'utility'));
  const closetId = a.rooms.some((r) => r.id === 'R') ? 'R' : a.rooms.some((r) => r.id === 'D' && r.role === 'utility') ? 'D' : undefined;
  const masterClosetPrivate =
    !hasMasterCloset ||
    (direct('A', closetId!) &&
      (neighborsOf(closetId!).every((id) => id === 'A' || id === 'D') ||
        (suiteVestibuleR &&
          closetId === 'R' &&
          neighborsOf('R').every((id) => id === 'A' || id === 'D' || id === 'L' || (id !== null && hallIds.has(id))) &&
          !direct('A', 'L') &&
          ![...hallIds].some((hid) => direct('A', hid)))));
  const masterBathPrivate =
    p.bathrooms < 2 ||
    (bathArea >= 4.2 &&
      bathArea <= 7 &&
      neighborsOf('D').length === 1 &&
      neighborsOf('D').every((id) => id === 'A' || id === 'R') &&
      (direct('A', 'D') || (direct('A', 'R') && direct('R', 'D'))));
  // Flush rectangle check: rectangular prototypes (or explicit planShape === 'rectangular') MUST fill 100% of their bounding box!
  const maxX = Math.max(...plan.walls.flatMap((w) => w.axis.map(([x]) => x)));
  const maxY = Math.max(...plan.walls.flatMap((w) => w.axis.map(([, y]) => y)));
  const footprint = (maxX * maxY) / 1e6;
  const hasInteriorAtrium =
    a.gardens.length > 0 &&
    a.gardens.every((g) => g.outer.every(([x, y]) => x > 0 && x < maxX && y > 0 && y < maxY));
  const isRectangular = p.planShape === 'rectangular' || (!a.affinity.includes('courtyard') && !hasInteriorAtrium);
  const shapeValid =
    !isRectangular ||
    Math.abs(m.grossAreaM2 + (hasInteriorAtrium && p.planShape !== 'rectangular' ? m.courtyardAreaM2 : 0) - footprint) < 1e-4;
  // Intimacy gradient (#127): exterior entry door must never sit right beside a bedroom door.
  const openingMid = (openingId: string): [number, number] | undefined => {
    const o = plan.openings.find((v) => v.id === openingId);
    if (!o) return undefined;
    const [[x0, y0], [x1]] = host(o.wallId).axis;
    const mid = (o.spanMm[0] + o.spanMm[1]) / 2;
    return x0 === x1 ? [x0, y0 + mid] : [x0 + mid, y0];
  };
  const entryCenter = entries[0] ? openingMid(entries[0].openingId) : undefined;
  if (entryCenter) {
    for (const q of plan.connections) {
      if (!q.rooms.includes('A')) continue;
      const bedCenter = openingMid(q.openingId);
      if (bedCenter && Math.hypot(bedCenter[0] - entryCenter[0], bedCenter[1] - entryCenter[1]) < 1800) {
        entranceBuffered = false;
      }
    }
  }
  const masterBox = a.rooms.find((r) => r.id === 'A')?.boxes[0];
  const deadEntryTunnel = !a.affinity.includes('courtyard') && !!masterBox && corrBoxes.some(([x, y, u, v]) => {
    const minSide = Math.min(u - x, v - y), maxSide = Math.max(u - x, v - y);
    const flanksMaster = (u === masterBox[0] || x === masterBox[2]) && Math.min(v, masterBox[3]) - Math.max(y, masterBox[1]) > 2000;
    return flanksMaster && minSide < 1800 && maxSide > 4500 && entryCenter !== undefined
      && entryCenter[0] >= x - 50 && entryCenter[0] <= u + 50
      && entryCenter[1] >= y - 50 && entryCenter[1] <= v + 50;
  });
  if (deadEntryTunnel) entranceBuffered = false;
  // Zero-waste anti-chimney guard: reject narrow 1-sided blind pockets sticking off the living room
  // when they do not host the exterior entry door (e.g. a leftover north-entry chimney on a south-entry plan!).
  const allLBoxes = a.rooms.find((r) => r.id === 'L')?.boxes ?? [];
  const corrKeys = new Set(corrBoxes.map((b) => b.join()));
  const livingOnlyBoxes = allLBoxes.filter((b) => !corrKeys.has(b.join()));
  const hasDeadLivingChimney = !a.affinity.includes('courtyard') && livingOnlyBoxes.length > 1 && livingOnlyBoxes.some((box) => {
    const [x, y, u, v] = box;
    const minSide = Math.min(u - x, v - y), maxSide = Math.max(u - x, v - y);
    if (minSide >= 2500 || maxSide < 2400) return false;
    const hostsEntry = entryCenter !== undefined
      && entryCenter[0] >= x - 50 && entryCenter[0] <= u + 50
      && entryCenter[1] >= y - 50 && entryCenter[1] <= v + 50;
    if (hostsEntry) return false;
    // A full-width half of a wide >= 2.5m bay (sharing >= 2.5m seam with another L box) is NOT a narrow chimney!
    const sharesWideLivingSeam = allLBoxes
      .filter((o) => o !== box)
      .some(
        ([ox, oy, ou, ov]) =>
          ((ov === y || oy === v) && Math.min(u, ou) - Math.max(x, ox) >= 2500) ||
          ((ou === x || ox === u) && Math.min(v, ov) - Math.max(y, oy) >= 2500),
      );
    if (sharesWideLivingSeam) return false;
    // Count how many distinct sides of this box connect to other open public boxes (L, dining M, or open ring hall H).
    let sidesConnected = 0;
    const openHallBoxes = a.rooms.filter((r) => r.role === 'hall' || r.role === 'dining').flatMap((r) => r.boxes);
    const others = [...allLBoxes.filter((o) => o !== box), ...openHallBoxes];
    if (others.some(([ox, , ou, ov]) => ov === y && Math.min(u, ou) > Math.max(x, ox))) sidesConnected++;
    if (others.some(([ox, oy, ou]) => oy === v && Math.min(u, ou) > Math.max(x, ox))) sidesConnected++;
    if (others.some(([, oy, ou, ov]) => ou === x && Math.min(v, ov) > Math.max(y, oy))) sidesConnected++;
    if (others.some(([ox, oy, , ov]) => ox === u && Math.min(v, ov) > Math.max(y, oy))) sidesConnected++;
    return sidesConnected <= 1;
  });
  if (hasDeadLivingChimney) day = false;
  const livingAtSouth = a.rooms.find((r) => r.id === 'L')?.boxes.some(([, y]) => y === 0) ?? false;
  const masterLit = south || (a.entryFacade === 'south' && livingAtSouth && masterCornerLit);
  const checks = {
    site:
      (!p.footprintMode || (!!p.footprintM && plan.walls.every(w => w.axis.every(([x,y]) =>
        x <= p.footprintM!.widthM*1000 - 100 && y <= p.footprintM!.depthM*1000 - 100)))) &&
      (!p.singleStorey || !a.rooms.some(r => r.role === 'stair')) &&
      shapeValid &&
      a.rooms.length === plan.rooms.length &&
      a.rooms.every((r) => plan.rooms.some((v) => v.id === r.id)) &&
      Math.abs(outdoors - m.courtyardAreaM2) < 1e-6 &&
      (!c.courtyard || outdoors > 0) &&
      (a.buildingType !== 'apartment' || !input.courtyards.length),
    suite:
      masterLit &&
      masterArea >= largestOther &&
      service.filter((r) => r.role === 'bathroom').length === p.bathrooms &&
      masterClosetPrivate &&
      masterBathPrivate,
    sleep:
      sleep && furnitureFeasible && (!c.study || a.rooms.some((r) => r.role === 'study' && r.name === '工作室')),
    day:
      day &&
      publicNotPrivateHub &&
      (c.kitchen === 'open' ? !role('K') : direct('L', 'K') || direct('M', 'K')),
    traffic:
      traffic &&
      Math.abs(hallArea / net - m.corridorRatio) < 1e-6 &&
      hallArea / net <=
        (a.buildingType === 'apartment'
          ? wide ? 0.16 : 0.14
          : a.id === 'detached-u-courtyard'
            ? wide ? 0.22 : 0.2
            : wide ? 0.19 : 0.17),
    privacy:
      entranceBuffered &&
      Object.keys(bedroomDoors).length === p.bedrooms &&
      Object.values(bedroomDoors).every((n) => n === 1),
    doors: anchored && clearance && !swingCollisions,
    windows: realFacade && daylight && !fragmentedWindows,
    area: Math.abs(net - m.netAreaM2) < 1e-6 && (p.footprintMode === 'fit' || Math.abs(net / p.areaM2 - 1) <= 0.03),
    routes: circulationSummary.connected,
  };
  return {
    checks,
    ...(clearanceFailures.length && {clearanceFailures}),
    showerReserve,
    bedroomDoors,
    entranceBuffered,
    swingCollisions,
    fragmentedWindows,
    furnitureFeasible,
    circulationSummary,
  };
}
