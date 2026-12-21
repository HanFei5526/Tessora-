import type { Point, Ring, Polygon, FloorPlan, Room } from '@tessora/contracts';
import { inside, level, axis, holes, type Details } from './building';
import {
  doorLeaves,
  cameraBlocks,
  footprint,
  dimensions,
  overview,
  valid,
  horizontal,
  type Item,
  type Lens,
} from './lens';

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const move = (a: Point, b: Point, t: number): Point => [a[0] + b[0] * t, a[1] + b[1] * t];
const cross = (a: Point, b: Point) => a[0] * b[1] - a[1] * b[0];
const unit = (a: number): Point => [Math.cos(a), Math.sin(a)];

function segments(ring: Ring) {
  return ring
    .map((a, i) => {
      const v = sub(ring[(i + 1) % ring.length], a),
        length = Math.hypot(...v);
      return { a, v, length, angle: Math.atan2(v[1], v[0]) };
    })
    .filter((e) => e.length > 0.001);
}
const edges = (p: Polygon) => [p.outer, ...p.holes].flatMap(segments);
type Edge = ReturnType<typeof segments>[number];

function hit(q: Point, dir: Point, list: Edge[]) {
  let depth = Infinity,
    wall: Edge | undefined;
  for (const e of list) {
    const det = cross(dir, e.v);
    if (Math.abs(det) < 1e-7) continue;
    const u = sub(e.a, q),
      t = cross(u, e.v) / det,
      s = cross(u, dir) / det;
    if (t > 1e-4 && s >= -1e-6 && s <= 1.000001 && t < depth) {
      depth = t;
      wall = e;
    }
  }
  return { depth, wall };
}

export function verticalFov(horizontalDegrees: number, aspect: number) {
  return (Math.atan(Math.tan((horizontalDegrees * Math.PI) / 360) / aspect) * 360) / Math.PI;
}

export function sightline(r: Room, l: Lens, aspect: number) {
  const dir = unit(l.yaw),
    origin: Point = [l.x, l.y],
    walls = edges(r.boundary);
  const forward = hit(origin, dir, walls),
    back = hit(origin, unit(l.yaw + Math.PI), walls);
  const half = horizontal(l.fov, aspect) / 2;
  const rays = Array.from({ length: 41 }, (_, i) => {
    const ray = unit(l.yaw + Math.atan((i / 20 - 1) * Math.tan(half)));
    const depth = hit(origin, ray, walls).depth;
    return move(origin, ray, Number.isFinite(depth) ? depth : 0);
  });
  return { depth: forward.depth, back: back.depth, rays };
}

export type FurnitureTier = 'hero' | 'major' | 'minor';
export type ItemFramingStatus = 'complete' | 'tight' | 'vertical-trim' | 'cropped' | 'outside' | 'hidden';
export type ItemFraming = {
  id: string;
  asset: string;
  tier: FurnitureTier;
  status: ItemFramingStatus;
  horizIntact: boolean;
  insideRatio: number;
  severity: number;
  margin: number;
  depth: number;
};

type ItemKind = 'sofa' | 'bed' | 'table' | 'desk' | 'coffee' | 'tvunit' | 'club' | 'storage' | 'minor';

function itemKind(asset: string): ItemKind {
  const id = asset.toLowerCase();
  if (id.startsWith('sofa') || id.startsWith('chaise')) return 'sofa';
  if (id.startsWith('bed')) return 'bed';
  if (id.startsWith('table_side')) return 'minor';
  if (id.startsWith('table')) return 'table';
  if (id.startsWith('desk')) return 'desk';
  if (id.startsWith('coffee')) return 'coffee';
  if (id.startsWith('tvunit')) return 'tvunit';
  if (id.startsWith('club')) return 'club';
  if (
    id === 'case' ||
    id.startsWith('wardrobe') ||
    id.startsWith('cabinet') ||
    id.startsWith('dresser') ||
    id.startsWith('vanity') ||
    id.startsWith('shelf') ||
    id.startsWith('console') ||
    id.startsWith('bench') ||
    id.startsWith('screen')
  )
    return 'storage';
  return 'minor';
}

function itemTier(kind: ItemKind): FurnitureTier {
  if (kind === 'sofa' || kind === 'bed' || kind === 'table' || kind === 'desk') return 'hero';
  if (kind === 'coffee' || kind === 'tvunit' || kind === 'club' || kind === 'storage') return 'major';
  return 'minor';
}

type PreparedItem = {
  item: Item;
  kind: ItemKind;
  tier: FurnitureTier;
  corners: Point[];
  z0: number;
  z1: number;
};

function prepareItem(item: Item): PreparedItem {
  const kind = itemKind(item.asset);
  const z0 = item.elevation ?? 0;
  return {
    item,
    kind,
    tier: itemTier(kind),
    corners: footprint(item).outer,
    z0,
    z1: z0 + dimensions(item).h,
  };
}

const BOX_EDGES: readonly [number, number][] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 0],
  [4, 5],
  [5, 6],
  [6, 7],
  [7, 4],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
];

// Project an item's full 3D bounding box through the exact Three.js PerspectiveCamera +
// vertical shift frustum (`setViewOffset(w, h, 0, -h * shift, w, h)`) so partially cropped
// ("half in, half out") furniture is caught with mathematical precision.
function analyzePreparedItem(
  prep: PreparedItem,
  q: Point,
  cosY: number,
  sinY: number,
  eye: number,
  tanV: number,
  tanH: number,
  shift: number,
  walls: Edge[],
): ItemFraming {
  const { item, tier, corners, z0, z1 } = prep;
  // Wall occlusion check: if center and all 4 footprint corners sit behind a room wall,
  // the piece is around an L-corner and not visible in this view.
  let anyLineOfSight = false;
  for (const pt of [[item.x, item.y] as Point, ...corners]) {
    const v = sub(pt, q);
    const dist = Math.hypot(v[0], v[1]);
    if (dist < 1 || hit(q, [v[0] / dist, v[1] / dist], walls).depth >= dist - 2) {
      anyLineOfSight = true;
      break;
    }
  }
  if (!anyLineOfSight) {
    return {
      id: item.id,
      asset: item.asset,
      tier,
      status: 'hidden',
      horizIntact: false,
      insideRatio: 0,
      severity: 0,
      margin: 0,
      depth: 0,
    };
  }

  const nearClip = 140;
  const pts: [number, number, number][] = [];
  for (const z of [z0, z1]) {
    for (const [px, py] of corners) {
      const dx = px - q[0];
      const dy = py - q[1];
      const zFwd = dx * cosY + dy * sinY;
      const xRight = dx * sinY - dy * cosY;
      const yUp = z - eye;
      pts.push([xRight, yUp, zFwd]);
    }
  }

  let frontCount = 0;
  for (const p of pts) if (p[2] > nearClip) frontCount++;

  const centerDepth = (item.x - q[0]) * cosY + (item.y - q[1]) * sinY;
  if (frontCount === 0) {
    return {
      id: item.id,
      asset: item.asset,
      tier,
      status: 'outside',
      horizIntact: false,
      insideRatio: 0,
      severity: 0,
      margin: 0,
      depth: centerDepth,
    };
  }

  // Collect projected NDC points (clipping any edge crossing nearClip when straddling).
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  const project = (xR: number, yU: number, zF: number) => {
    const nx = xR / (zF * tanH);
    const ny = yU / (zF * tanV) - 2 * shift;
    if (nx < minX) minX = nx;
    if (nx > maxX) maxX = nx;
    if (ny < minY) minY = ny;
    if (ny > maxY) maxY = ny;
  };

  if (frontCount === 8) {
    for (const [xR, yU, zF] of pts) project(xR, yU, zF);
  } else {
    for (const [xR, yU, zF] of pts) if (zF > nearClip) project(xR, yU, zF);
    for (const [i, j] of BOX_EDGES) {
      const a = pts[i],
        b = pts[j];
      if ((a[2] > nearClip) !== (b[2] > nearClip)) {
        const t = (nearClip - a[2]) / (b[2] - a[2]);
        project(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, nearClip);
      }
    }
  }

  if (maxX <= -1.002 || minX >= 1.002 || maxY <= -1.002 || minY >= 1.002) {
    return {
      id: item.id,
      asset: item.asset,
      tier,
      status: 'outside',
      horizIntact: false,
      insideRatio: 0,
      severity: 0,
      margin: 0,
      depth: centerDepth,
    };
  }

  // Straddling the camera near plane while visible in frustum is the worst foreground slice.
  if (frontCount < 8) {
    return {
      id: item.id,
      asset: item.asset,
      tier,
      status: 'cropped',
      horizIntact: false,
      insideRatio: 0.5,
      severity: 1.25,
      margin: 0,
      depth: Math.max(nearClip, centerDepth),
    };
  }

  const boxW = Math.max(1e-4, maxX - minX);
  const boxH = Math.max(1e-4, maxY - minY);
  const ovW = Math.max(0, Math.min(1, maxX) - Math.max(-1, minX));
  const ovH = Math.max(0, Math.min(1, maxY) - Math.max(-1, minY));
  const insideRatio = clamp((ovW * ovH) / (boxW * boxH), 0, 1);
  const horizIntact = minX >= -1.0 && maxX <= 1.0;

  if (minX >= -0.96 && maxX <= 0.96 && minY >= -0.97 && maxY <= 0.96) {
    const margin = Math.min(1 - Math.abs(minX), 1 - Math.abs(maxX), 1 + minY, 1 - maxY);
    return {
      id: item.id,
      asset: item.asset,
      tier,
      status: 'complete',
      horizIntact: true,
      insideRatio: 1,
      severity: 0,
      margin: Math.max(0, margin),
      depth: centerDepth,
    };
  }

  if (horizIntact && minY >= -1.0 && maxY <= 1.0) {
    return {
      id: item.id,
      asset: item.asset,
      tier,
      status: 'tight',
      horizIntact: true,
      insideRatio: 1,
      severity: 0.08,
      margin: 0,
      depth: centerDepth,
    };
  }

  // Horizontally 100% intact vertical trim thresholds under strict 50/50 ceiling-floor symmetry
  // (`eye = H/2, shift = 0`):
  // - Hero pieces (sofa/bed/table/desk) require >= 76% vertical height (never half-cut!).
  // - Low foreground tables/ottomans (<= 500mm tall) whose full tabletop & width are inside allow >= 55%.
  // - Tall floor-to-ceiling wardrobes (>= 1750mm) in tight closets allow >= 65%.
  const vertTrimMin = z1 >= 1750 ? 0.65 : z1 <= 500 ? 0.55 : 0.68;
  if (horizIntact && maxY >= -0.78 && maxY <= 0.98 && insideRatio >= vertTrimMin) {
    return {
      id: item.id,
      asset: item.asset,
      tier,
      status: 'vertical-trim',
      horizIntact: true,
      insideRatio,
      severity: 0.28 + (1 - insideRatio) * 1.1,
      margin: Math.max(0, Math.min(1 - Math.abs(minX), 1 - Math.abs(maxX))),
      depth: centerDepth,
    };
  }

  // Partially cropped (sliced sideways or > 24% cut off vertically)!
  // Literal half-cuts (15%–72%) and stray edge slivers (< 15%) get maximum severity so the solver
  // NEVER prefers half a sofa/bed or a corner sliver over an intact or centered composition.
  const severity =
    insideRatio >= 0.15 && insideRatio <= 0.72
      ? 1.15
      : insideRatio < 0.15
        ? 1.05
        : 0.72 + (1 - insideRatio) * 1.4;
  return {
    id: item.id,
    asset: item.asset,
    tier,
    status: 'cropped',
    horizIntact,
    insideRatio,
    severity,
    margin: 0,
    depth: centerDepth,
  };
}

export function inspectFraming(
  r: Room,
  l: Lens,
  items: Item[],
  _d: Details,
  aspect = l.ratio || 1.5,
): ItemFraming[] {
  const walls = edges(r.boundary);
  const furniture = items.filter((i) => inside([i.x, i.y], r.boundary));
  const q: Point = [l.x, l.y];
  const cosY = Math.cos(l.yaw),
    sinY = Math.sin(l.yaw);
  const tanV = Math.tan((l.fov * Math.PI) / 360);
  const tanH = tanV * aspect;
  const shift = l.shift ?? 0;
  return furniture.map((item) => analyzePreparedItem(prepareItem(item), q, cosY, sinY, l.height, tanV, tanH, shift, walls));
}

export type Composition = {
  lens: Lens;
  score: number;
  front: number;
  sides: number;
  visible: number;
  blocked: number;
  depth: number;
  axis: number;
  wallWidth: number;
  wallHeight: number;
  rearGap: number;
  cropped: number;
  complete: number;
  heroComplete: number;
  fovHorizontal: number;
};

export type Recommendations = Map<string, Composition[]>;

export function compose(p: FloorPlan, r: Room, items: Item[], d: Details): Composition[] {
  const walls = edges(r.boundary),
    height = level(r, d).height;
  const xs = r.boundary.outer.map((pt) => pt[0]);
  const ys = r.boundary.outer.map((pt) => pt[1]);
  const roomSpanMin = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const furniture = items.filter((i) => inside([i.x, i.y], r.boundary));
  const prepared = furniture.map(prepareItem);
  const hasFurn = prepared.length > 0;
  const hasLivingPair =
    prepared.some((v) => v.kind === 'sofa') &&
    prepared.some((v) => v.kind === 'coffee' || v.kind === 'tvunit');
  const blocks = cameraBlocks(p, items, d);
  const obstacles = [
    ...doorLeaves(p, d).map((poly) => ({ edges: edges(poly), h: height })),
    ...p.elements
      .filter((e) => e.id !== 'studio-focus')
      .map((e) => ({ edges: edges(e.footprint), h: d[e.id]?.height ?? height })),
    ...furniture
      .filter((i) => !i.asset.toLowerCase().startsWith('lamp'))
      .map((i) => ({ edges: edges(footprint(i)), h: dimensions(i).h })),
  ];
  const openings = p.walls
    .filter((w) => r.wallBoundary?.wallIds.includes(w.id))
    .flatMap((w) =>
      holes(p, w, d).map((o) => ({ pane: o.pane, q: axis(w).point((o.spanMm[0] + o.spanMm[1]) / 2, 0) })),
    );
  const choices: Composition[] = [];
  // Classic 3:2 full-frame architectural DSLR ratio (matches editorial living/bedroom photography)
  // giving balanced vertical room for strict 50/50 ceiling-and-floor symmetry without letterbox squashing.
  const ratio = 1.5;

  // STRICT 50/50 CEILING === FLOOR SYMMETRY RULE (for EVERY room, living room or bedroom):
  // With pitch = 0 and shift = 0, setting eye = height / 2 guarantees that the top wall edge (+H/2)
  // and bottom wall edge (-H/2) project symmetrically across NDC y = 0, so ceiling area === floor area!
  const eye = clamp(height * 0.5, Math.min(980, height * 0.48), height - 100);

  // Identify the primary visual center hero: prefer long sofa in living rooms (preferring 3-seat over duo),
  // otherwise primary bed in bedrooms, otherwise dining table / desk.
  const sofas = prepared.filter((v) => v.kind === 'sofa').sort((a, b) => dimensions(b.item).w - dimensions(a.item).w);
  const beds = prepared.filter((v) => v.kind === 'bed').sort((a, b) => dimensions(b.item).w - dimensions(a.item).w);
  const tables = prepared.filter((v) => v.kind === 'table' || v.kind === 'desk');
  const focalHero = sofas[0] ?? beds[0] ?? tables[0];

  const visited = new Set<string>();

  function evaluate(q: Point, yaw: number, offset: number) {
    // Deduplicate nearly identical tripod positions/orientations to keep search fast & deterministic.
    const key = `${Math.round(q[0] / 35)},${Math.round(q[1] / 35)},${Math.round((((yaw % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) * 25)}`;
    if (visited.has(key)) return;
    visited.add(key);

    const view = unit(yaw),
      cosY = view[0],
      sinY = view[1],
      main = hit(q, view, walls),
      depth = main.depth,
      frontWall = main.wall;
    if (
      !frontWall ||
      depth < 360 ||
      obstacles.some((o) => o.h > eye + 140 && hit(q, view, o.edges).depth < depth * 0.55)
    )
      return;

    const baseLens: Lens = {
      ...overview(r),
      x: q[0],
      y: q[1],
      mode: '室内',
      height: Math.round(eye),
      yaw,
      pitch: 0,
      ratio,
      fov: verticalFov(68, ratio),
      shift: 0,
    };
    if (!valid(baseLens, p, items, d, blocks)) return;

    const alignment = Math.abs(cross(view, frontWall.v)) / frontWall.length;
    const rearGap = hit(q, unit(yaw + Math.PI), walls).depth;
    const leftGap = hit(q, unit(yaw + Math.PI / 2), walls).depth;
    const rightGap = hit(q, unit(yaw - Math.PI / 2), walls).depth;
    const lateralSpan = (Number.isFinite(leftGap) ? leftGap : 0) + (Number.isFinite(rightGap) ? rightGap : 0);
    const minSideGap = Math.min(
      Number.isFinite(leftGap) ? leftGap : 0,
      Number.isFinite(rightGap) ? rightGap : 0,
    );
    const lateralBalance = lateralSpan > 1 ? Math.min(1, (2 * minSideGap) / lateralSpan) : 0;
    const gap = Math.min(
      ...walls.map((e) =>
        Math.hypot(...sub(q, move(e.a, e.v, clamp(dot(sub(q, e.a), e.v) / e.length ** 2, 0, 1)))),
      ),
    );

    // Architectural focal-length candidates (24mm–36mm full-frame equivalent).
    // Empty rooms keep a single clean ~66°–78° architectural lens matching opposite-wall framing.
    const wallNeed =
      (360 / Math.PI) *
      Math.atan(Math.max((height * ratio) / (2 * 0.64), frontWall.length / (2 * 0.55)) / depth);
    let candidateHfovs: number[];
    let candidateShifts: number[];

    if (!hasFurn) {
      candidateHfovs = [clamp(wallNeed, 66, 78)];
      candidateShifts = [0];
    } else {
      // Architectural 3:2 full-frame focal lengths (~23mm–38mm): keep natural perspective while
      // allowing up to 78° when needed to enclose a full frontal long sofa + coffee table or bed
      // with strict 50/50 ceiling-and-floor symmetry (`eye = height / 2, shift = 0`).
      const maxHfov = depth >= 5000 ? 74 : depth >= 4400 ? 78 : 84;
      const fovs = new Set<number>([
        Math.round(clamp(wallNeed, 56, maxHfov)),
        54,
        58,
        62,
        66,
        70,
        74,
      ]);
      if (maxHfov >= 78) fovs.add(78);
      if (maxHfov >= 84) fovs.add(84);
      // Also add:
      // (a) the exact horizontal FOV needed to comfortably enclose foreground-ahead hero/major items;
      // (b) exact exclusion FOVs that cleanly push side-wall pieces (e.g. a bedroom wardrobe or vanity)
      //     completely outside the left/right border instead of leaving a 10% cropped sliver!
      let reqTanH = 0;
      for (const prep of prepared) {
        let allFront = true;
        let itemReq = 0;
        let itemMinAbsSlope = Infinity;
        let itemMaxAbsSlope = 0;
        let sameSideSign = 0;
        let strictlyOneSide = true;
        for (const [px, py] of prep.corners) {
          const zF = (px - q[0]) * cosY + (py - q[1]) * sinY;
          const xR = (px - q[0]) * sinY - (py - q[1]) * cosY;
          if (zF <= 200) {
            allFront = false;
            break;
          }
          const s = xR / zF;
          const absS = Math.abs(s);
          const sign = s >= 0 ? 1 : -1;
          if (sameSideSign === 0) sameSideSign = sign;
          else if (sameSideSign !== sign) strictlyOneSide = false;
          itemMinAbsSlope = Math.min(itemMinAbsSlope, absS);
          itemMaxAbsSlope = Math.max(itemMaxAbsSlope, absS);
          itemReq = Math.max(itemReq, absS / 0.94);
        }
        if (allFront) {
          if (prep.tier !== 'minor' && itemReq > 0 && itemReq < Math.tan((maxHfov * Math.PI) / 360)) {
            reqTanH = Math.max(reqTanH, itemReq);
          }
          if (strictlyOneSide && itemMinAbsSlope > 0.35 && itemMaxAbsSlope > Math.tan((54 * Math.PI) / 360)) {
            const exclTanH = itemMinAbsSlope / 1.03;
            const exclDeg = (Math.atan(exclTanH) * 360) / Math.PI;
            if (exclDeg >= 50 && exclDeg <= maxHfov) fovs.add(Math.round(exclDeg * 2) / 2);
          }
        }
      }
      if (reqTanH > 0) {
        const exactDeg = clamp((Math.atan(reqTanH) * 360) / Math.PI, 52, maxHfov);
        fovs.add(Math.round(exactDeg * 2) / 2);
      }
      candidateHfovs = [...fovs];
      // Strict shift = 0 guarantees mathematically identical ceiling and floor bands at eye = height / 2!
      candidateShifts = [0];
    }

    let bestForPose: Composition | undefined;

    for (const hfovDeg of candidateHfovs) {
      const fov = verticalFov(hfovDeg, ratio);
      const half = horizontal(fov, ratio) / 2;
      const tanH = Math.tan(half);
      const tanV = Math.tan((fov * Math.PI) / 360);

      let left = 0,
        right = 0,
        blocked = 0,
        front = 0;
      const seen = new Set<Edge>();
      const rayHits: { depth: number; wall: Edge }[] = [];
      let rayInvalid = false;
      for (let i = -10; i <= 10; i++) {
        const ray = unit(yaw + Math.atan((i * tanH) / 10)),
          h = hit(q, ray, walls);
        if (!h.wall) {
          rayInvalid = true;
          break;
        }
        rayHits.push({ depth: h.depth, wall: h.wall });
        const near = obstacles.some(
          (o) => o.h > eye + 140 && hit(q, ray, o.edges).depth < Math.min(1700, h.depth * 0.68),
        );
        if (near) {
          blocked++;
          continue;
        }
        seen.add(h.wall);
        if (h.wall === frontWall) front++;
        else if (i < 0) left++;
        else right++;
      }
      if (rayInvalid || blocked > 4 || front === 0) continue;

      // Detect protruding foreground partition wall corners blocking the left or right edge of the frame
      // (a sudden depth discontinuity where outer rays hit a close perpendicular wall < 1.8m away
      // while the next ray jumps > 1.65× deeper into the room — e.g. peeking past a kitchen corner!).
      let cornerBlockRays = 0;
      for (let k = 0; k < rayHits.length - 1; k++) {
        const a = rayHits[k],
          b = rayHits[k + 1];
        if (a.depth < Math.min(1850, depth * 0.45) && b.depth > a.depth * 1.65 && k < 10) {
          cornerBlockRays = Math.max(cornerBlockRays, k + 1);
        }
        if (b.depth < Math.min(1850, depth * 0.45) && a.depth > b.depth * 1.65 && k >= 10) {
          cornerBlockRays = Math.max(cornerBlockRays, rayHits.length - 1 - k);
        }
      }

      const frameHeight = 2 * depth * tanV;
      const wallWidth = frontWall.length / (frameHeight * ratio);
      const wallHeight = height / frameHeight;
      const fit = 1 - Math.min(1, Math.abs(wallHeight - 0.62) + Math.abs(wallWidth - 0.53));
      const sides = Math.min(left, right) / 10;
      const coverage = Math.min(1, ((front / 21) * 2 * depth * tanH) / frontWall.length);
      if (!Number.isFinite(coverage)) continue;

      const openingBonus = openings.reduce((n, o) => {
        const v = sub(o.q, q);
        const dist = Math.hypot(...v);
        return (
          n +
          (o.pane && dist > 1 && dot(view, v) > dist * Math.cos(half * 0.95)
            ? 0.25
            : !o.pane && dist < 750
              ? -0.5
              : 0)
        );
      }, 0);

      // Editorial focal length preference: reward natural 28mm–34mm (58°–70° H-FOV),
      // gently penalize ultrawide edge stretch (> 72°) or overly narrow tunnel (< 56°).
      const lensQuality =
        hfovDeg >= 58 && hfovDeg <= 70
          ? 1.35 - Math.abs(hfovDeg - 65) * 0.04
          : hfovDeg > 70
            ? 1.15 - (hfovDeg - 70) * 0.14
            : 1.15 - (58 - hfovDeg) * 0.12;

      for (const shift of candidateShifts) {
        let visible = 0;
        let complete = 0;
        let horizIntactCount = 0;
        let hiddenCount = 0;
        let hiddenHero = 0;
        let focalHeroVisible = false;
        let heroComplete = 0;
        let majorComplete = 0;
        let minorComplete = 0;
        let vertTrimCount = 0;
        let cropped = 0;
        let croppedHero = 0;
        let croppedMajor = 0;
        let croppedMinor = 0;
        let cropSeveritySum = 0;
        let marginSum = 0;
        let subject = 0;
        let sofaIntact = false;
        let livingCompanionIntact = false;

        for (const prep of prepared) {
          const fr = analyzePreparedItem(prep, q, cosY, sinY, eye, tanV, tanH, shift, walls);
          if (fr.status === 'hidden') {
            hiddenCount++;
            if (prep.tier === 'hero' || prep.kind === 'coffee' || prep.kind === 'tvunit') hiddenHero++;
            continue;
          }
          if (fr.status === 'complete' || fr.status === 'tight' || fr.status === 'vertical-trim') {
            visible++;
            horizIntactCount++;
            if (focalHero?.item.id === prep.item.id) focalHeroVisible = true;
            const full = fr.status === 'complete' || fr.status === 'tight';
            if (full) {
              complete++;
              marginSum += fr.margin;
              if (prep.tier === 'hero') heroComplete++;
              else if (prep.tier === 'major') majorComplete++;
              else minorComplete++;
            } else {
              vertTrimCount++;
              cropSeveritySum += fr.severity;
              if (prep.tier === 'hero') heroComplete += 0.65;
              else if (prep.tier === 'major') majorComplete += 0.55;
              else minorComplete += 0.4;
            }
            if (prep.kind === 'sofa') sofaIntact = true;
            if (prep.kind === 'coffee' || prep.kind === 'tvunit') livingCompanionIntact = true;

            if (fr.status === 'tight') cropSeveritySum += fr.severity;

            // Subject orientation, visual-center alignment & comfortable midground depth.
            const i = prep.item;
            const v = sub([i.x, i.y], q),
              dist = Math.hypot(...v);
            if (dist > 1) {
              const cos = dot(view, v) / dist;
              const facing = Math.cos(yaw - ((i.angle * Math.PI) / 180 + Math.PI / 2));
              const depthSweet =
                dist >= 1500 && dist <= 5400 ? 1 : dist < 1500 ? dist / 1500 : Math.max(0.35, 1 - (dist - 5400) / 5000);
              // Measure how closely this focal piece's midpoint sits on the frame's visual center (ndcX === 0).
              const zCenter = (i.x - q[0]) * cosY + (i.y - q[1]) * sinY;
              const xCenter = (i.x - q[0]) * sinY - (i.y - q[1]) * cosY;
              const centerNdcX = zCenter > 100 ? Math.abs(xCenter / (zCenter * tanH)) : 1;
              const centeredness = Math.max(0, 1 - centerNdcX / 0.35);

              if (prep.kind === 'bed') {
                subject += 2.8 * cos * depthSweet + 1.8 * facing;
                if (facing < -0.5) subject -= 16.0;
                if (focalHero?.item.id === i.id && facing > 0.85) subject += 6.5 * centeredness;
              } else if (prep.kind === 'sofa') {
                subject += 2.8 * cos * depthSweet + 2.2 * facing;
                // Never make the primary living room hero view stare over the back of the sofa!
                if (facing < -0.5) subject -= 16.0;
                // Editorial living-room hero rule: center the visual axis directly on the long sofa's midpoint
                // facing its front (like magazine living room hero shots!).
                if (focalHero?.item.id === i.id && facing > 0.85) subject += 9.5 * centeredness;
              } else if (prep.kind === 'table' || prep.kind === 'desk') {
                subject += 2.2 * cos * depthSweet;
                if (focalHero?.item.id === i.id) subject += 3.5 * centeredness;
              } else if (prep.kind === 'club') {
                subject += 0.9 * cos * depthSweet + 0.65 * facing;
              } else if (prep.kind === 'coffee' || prep.kind === 'tvunit') {
                subject += 0.9 * cos * depthSweet;
              }
            }
          } else if (fr.status === 'cropped') {
            visible++;
            cropped++;
            cropSeveritySum += fr.severity;
            // Sideways / near-plane half-cuts (!horizIntact) are strictly worse than vertical-only
            // bottom kisses on a horizontally intact piece in a compact room under 50/50 eye = H/2.
            const sideMult = fr.horizIntact ? 0.35 : prep.tier === 'hero' ? 2.0 : 1.25;
            if (fr.horizIntact && prep.tier === 'hero') horizIntactCount++;
            if (prep.tier === 'hero') {
              croppedHero += sideMult;
              if (fr.horizIntact) {
                heroComplete += 0.35;
                if (focalHero?.item.id === prep.item.id) focalHeroVisible = true;
                const i = prep.item;
                const facing = Math.cos(yaw - ((i.angle * Math.PI) / 180 + Math.PI / 2));
                if (facing < -0.5) subject -= 16.0;
                else if (focalHero?.item.id === i.id && facing > 0.85) subject += 5.5;
              }
            } else if (prep.tier === 'major') croppedMajor += sideMult;
            else croppedMinor += sideMult;
          }
        }

        const cropPenalty =
          croppedHero * 20.0 +
          croppedMajor * 12.0 +
          croppedMinor * 6.0 +
          vertTrimCount * 1.4 +
          cropSeveritySum * 5.5;
        const intactBonus =
          heroComplete * 4.4 +
          majorComplete * 2.0 +
          minorComplete * 0.75 +
          (hasLivingPair && sofaIntact && livingCompanionIntact ? 3.0 : 0) +
          (complete > 0 ? (marginSum / complete) * 3.5 : 0) +
          (hasFurn && horizIntactCount > 0 ? (horizIntactCount / prepared.length) * 2.2 : 0);

        const emptyPenalty = hasFurn && horizIntactCount === 0 ? -45.0 : 0;
        const noHeroPenalty = focalHero && !focalHeroVisible ? -28.0 : 0;
        // Discourage tucking the camera inside a narrow L-corridor arm where hero furniture is wall-occluded.
        const hiddenPenalty = hasFurn ? hiddenHero * 3.5 + (hiddenCount / prepared.length) * 6.0 : 0;
        // In furnished rooms, allow mid-room pullbacks past foreground zones (e.g. Dining → Living)
        // without forcing the camera strictly 150 mm off a rear wall when that would crop foreground pieces.
        const rearWeight = hasFurn ? 0.35 : 1.0;

        // True one-point perspective symmetry: keep tripod balanced between left & right side walls
        // in real rooms (lateralSpan >= 2400mm), and strongly discourage retreating into a narrow
        // corridor neck (< 2200mm wide) when the room itself has a spacious main living zone!
        const corridorNeckPenalty = hasFurn && roomSpanMin >= 3200 && lateralSpan < 2200 ? 35.0 : 0;
        const sideWallPenalty =
          hasFurn && lateralSpan > 2600 && minSideGap < 950
            ? (1 - minSideGap / 950) * 3.2
            : 0;
        const symmetryBonus = hasFurn && lateralSpan >= 2400 ? lateralBalance * 2.4 : 0;

        const score =
          intactBonus -
          cropPenalty +
          emptyPenalty +
          noHeroPenalty -
          hiddenPenalty -
          corridorNeckPenalty +
          symmetryBonus -
          sideWallPenalty +
          subject +
          lensQuality +
          alignment * 3.0 +
          coverage +
          fit * 1.6 +
          sides * 2.5 -
          Math.min(1, Math.abs(rearGap - 150) / 1200) * rearWeight -
          Math.max(0, wallHeight - 0.8) * 1.1 +
          seen.size * 0.08 +
          Math.min(depth / 4500, 1) * 1.15 +
          Math.min(gap / 150, 1) * 0.15 -
          Math.abs(left - right) * (hasFurn ? 0.12 : 0.045) -
          blocked * 0.28 -
          cornerBlockRays * 6.5 -
          offset * (hasFurn ? 0.5 : 0.9) -
          Math.abs(shift) * 1.4 +
          openingBonus;

        if (!bestForPose || score > bestForPose.score) {
          bestForPose = {
            lens: { ...baseLens, fov, shift },
            score,
            front: coverage,
            sides,
            visible,
            blocked,
            depth,
            wallWidth,
            wallHeight,
            rearGap,
            axis: alignment,
            cropped,
            complete,
            heroComplete,
            fovHorizontal: hfovDeg,
          };
        }
      }
    }

    if (bestForPose) choices.push(bestForPose);
  }

  // 1. Classic wall-backed & stepped-depth one-point perspective candidates along every room wall.
  const wallNormals: number[] = [];
  for (const e of walls) {
    const mid = move(e.a, e.v, 0.5);
    let yaw = e.angle + Math.PI / 2;
    if (!inside(move(mid, unit(yaw), 1), r.boundary)) yaw += Math.PI;
    if (e.length >= 900 && wallNormals.every((n) => Math.cos(n - yaw) < 0.985)) wallNormals.push(yaw);
    const normal = unit(yaw);
    const wallSamples = hasFurn ? [0.5, 0.42, 0.58, 0.34, 0.66, 0.23, 0.77, 0.14, 0.86] : [0.5, 0.37, 0.63, 0.23, 0.77, 0.12, 0.88];
    for (const u of wallSamples) {
      const origin = move(e.a, e.v, u);
      const far = hit(move(origin, normal, 1), normal, walls).depth;
      if (!Number.isFinite(far)) continue;
      const distances = hasFurn
        ? [150, Math.min(300, far * 0.22), far * 0.18, far * 0.28, far * 0.4, far * 0.52]
        : [150, Math.min(300, far * 0.22), far * 0.19, far * 0.25, far * 0.45];
      for (const distance of new Set(distances)) {
        if (distance >= far - 120) continue;
        const q = move(origin, normal, distance);
        if (!inside(q, r.boundary)) continue;
        evaluate(q, yaw, Math.abs(u - 0.5));
        const opposite = hit(q, normal, walls).wall;
        if (opposite) {
          const a = opposite.angle + Math.PI / 2;
          const alt = Math.cos(a - yaw) > 0 ? a : a + Math.PI;
          if (Math.abs(Math.sin(alt - yaw)) > 0.02) evaluate(q, alt, Math.abs(u - 0.5) + 0.1);
        }
      }
    }
  }

  // 2. Editorial furniture-group-aligned one-point perspective candidates (living hero cluster,
  // sofas, beds, dining tables, desks): aligns the tripod dead-center on the hero furniture axis
  // AND samples clean zone-boundary pullbacks (e.g. stepping just past a foreground dining set
  // in an open-plan living-dining room so ZERO foreground furniture is sliced in half!).
  if (hasFurn) {
    const anchors: Point[] = [];
    const livingGroup = prepared.filter((v) => v.kind === 'sofa' || v.kind === 'coffee' || v.kind === 'tvunit');
    if (livingGroup.length) {
      anchors.push([
        livingGroup.reduce((s, v) => s + v.item.x, 0) / livingGroup.length,
        livingGroup.reduce((s, v) => s + v.item.y, 0) / livingGroup.length,
      ]);
    }
    for (const prep of prepared) {
      if (prep.tier === 'hero') anchors.push([prep.item.x, prep.item.y]);
    }

    // Always add exact frontal-midpoint axis candidates for the primary focal hero (long sofa / bed)
    // so the camera can look dead-center at the sofa's midpoint with zero lateral drift!
    if (focalHero) {
      const fYaw = (focalHero.item.angle * Math.PI) / 180 + Math.PI / 2;
      const fView = unit(fYaw);
      const fBack: Point = [-fView[0], -fView[1]];
      const fAnchor: Point = [focalHero.item.x, focalHero.item.y];
      const fBackDist = hit(fAnchor, fBack, walls).depth;
      if (Number.isFinite(fBackDist) && fBackDist > 500) {
        const fPulls = new Set<number>([
          Math.max(150, fBackDist - 140),
          Math.max(150, fBackDist - 260),
          2200,
          2800,
          3400,
          4200,
        ]);
        for (const other of prepared) {
          if (other.item.id === focalHero.item.id) continue;
          const minBack = Math.min(...other.corners.map((c) => dot(sub(c, fAnchor), fBack)));
          if (minBack > 1200 && minBack - 180 < fBackDist - 135) fPulls.add(minBack - 180);
        }
        for (const dist of fPulls) {
          if (dist < 1100 || dist > fBackDist - 130) continue;
          const q = move(fAnchor, fBack, dist);
          if (inside(q, r.boundary)) evaluate(q, fYaw, 0);
        }
      }
    }

    for (const anchor of anchors) {
      for (const yaw of wallNormals) {
        const view = unit(yaw);
        const backDir: Point = [-view[0], -view[1]];
        const backDist = hit(anchor, backDir, walls).depth;
        if (!Number.isFinite(backDist) || backDist < 400) continue;

        const pullbacks = new Set<number>([
          Math.max(150, backDist - 150),
          Math.max(150, backDist - 320),
          2200,
          2800,
          3400,
          4100,
          4800,
        ]);

        // Also test standing right in front of any furniture piece behind the anchor (e.g. dining
        // table/chairs in an open-plan living-dining hall), cleanly putting that piece 100% behind
        // the camera while maximizing pullback depth for the hero in front!
        for (const other of prepared) {
          const minBack = Math.min(...other.corners.map((c) => dot(sub(c, anchor), backDir)));
          if (minBack > 1400 && minBack - 220 < backDist - 140) {
            pullbacks.add(minBack - 220);
          }
        }

        const tangent: Point = [-view[1], view[0]];
        for (const dist of pullbacks) {
          if (dist < 1100 || dist > backDist - 135) continue;
          const baseQ = move(anchor, backDir, dist);
          // Also evaluate the exact lateral centerline of the room at this depth so the tripod
          // stays symmetrically centered between left and right walls!
          const lDist = hit(baseQ, tangent, walls).depth;
          const rDist = hit(baseQ, [-tangent[0], -tangent[1]], walls).depth;
          const centerLat = Number.isFinite(lDist) && Number.isFinite(rDist) ? (lDist - rDist) / 2 : 0;
          const lats = new Set<number>([0, -320, 320]);
          if (Math.abs(centerLat) > 80 && Math.abs(centerLat) < 2200) lats.add(Math.round(centerLat));
          for (const lat of lats) {
            const q = move(baseQ, tangent, lat);
            if (!inside(q, r.boundary)) continue;
            evaluate(q, yaw, lat === Math.round(centerLat) ? 0.02 : lat === 0 ? 0.08 : 0.18);
          }
        }
      }
    }
  }

  const best: Composition[] = [];
  for (const c of choices.sort((a, b) => b.score - a.score)) {
    if (best.every((v) => Math.cos(v.lens.yaw - c.lens.yaw) < 0.78)) best.push(c);
    if (best.length >= 3) break;
  }
  return best;
}

export function recommend(p: FloorPlan, items: Item[], d: Details): Recommendations {
  return new Map(p.rooms.map((r) => [r.id, compose(p, r, items, d)]));
}
