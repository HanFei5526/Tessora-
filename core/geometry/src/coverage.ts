import { validateGeometryInput } from '@tessora/contracts';
import type { EngineResult, GeometryInput, LayoutResult, Point, Polygon, Ring, TileInstance } from '@tessora/contracts';
import type { GeometryAdapter } from '@tessora/geometry-adapter';

export type StraightCoverage = Omit<LayoutResult, 'joints'>;

export interface StraightCoverageEngine {
  calculateCoverage(input: GeometryInput): Promise<EngineResult<StraightCoverage>>;
}

function ringArea(ring: Ring): number {
  const [ox, oy] = ring[0];
  return Math.abs(ring.reduce((sum, [x, y], i) => {
    const [nextX, nextY] = ring[(i + 1) % ring.length];
    return sum + (x - ox) * (nextY - oy) - (y - oy) * (nextX - ox);
  }, 0)) / 2;
}

function polygonArea(polygon: Polygon) {
  return ringArea(polygon.outer) - polygon.holes.reduce((sum, hole) => sum + ringArea(hole), 0);
}

function rectangles(surface: GeometryInput['domain']['surface']) {
  return surface.map(({ outer }) => outer.reduce(
    ([left, bottom, right, top], [x, y]) => [
      Math.min(left, x), Math.min(bottom, y), Math.max(right, x), Math.max(top, y),
    ] as const,
    [Infinity, Infinity, -Infinity, -Infinity] as readonly [number, number, number, number],
  ));
}

function gridRange(min: number, max: number, origin: number, size: number, pitch: number) {
  return [Math.floor((min - origin - size) / pitch) + 1, Math.ceil((max - origin) / pitch)] as const;
}

function problem(kind: 'unsupported' | 'failed', code: string, path: string, message: string): EngineResult<never> {
  return { ok: false, kind, issues: [{ code, path, message }] };
}

export function createStraightCoverageEngine(adapter: GeometryAdapter, maxGridSlots = 100000): StraightCoverageEngine {
  if (!Number.isSafeInteger(maxGridSlots) || maxGridSlots < 1) {
    throw new RangeError('maxGridSlots must be a positive safe integer.');
  }

  return {
    async calculateCoverage(input) {
      const validation = validateGeometryInput(input);
      if (!validation.ok) return { ok: false, kind: 'invalid', issues: validation.issues };

      const { domain, tile, layout } = validation.value;
      if (layout.angleDegrees % 90 !== 0) {
        return problem('unsupported', 'coverage-angle', 'layout.angleDegrees', 'This coverage engine supports right-angle straight layout.');
      }


      const pitchX = tile.widthMm + layout.jointMm;
      const pitchY = tile.heightMm + layout.jointMm;
      const turn = ((layout.angleDegrees % 360) + 360) % 360;
      const rotate = ([x,y]: Point, inverse = false): Point => {
        const angle = inverse ? (360-turn)%360 : turn;
        return angle === 90 ? [-y,x] : angle === 180 ? [-x,-y] : angle === 270 ? [y,-x] : [x,y];
      };
      const [offsetX, offsetY] = rotate(layout.offsetMm, true);
      const localSurface = domain.surface.map(shape => ({outer:shape.outer.map(p=>rotate(p,true)),holes:shape.holes.map(ring=>ring.map(p=>rotate(p,true)))}));
      const boxes = rectangles(localSurface);
      const ranges = boxes.map(([left, bottom, right, top]) => ({
        x: gridRange(left, right, offsetX, tile.widthMm, pitchX),
        y: gridRange(bottom, top, offsetY, tile.heightMm, pitchY),
      }));
      const boxSlotCount = ranges.reduce((count, { x, y }) => count + (x[1] - x[0]) * (y[1] - y[0]), 0);
      if (![pitchX, pitchY].every(Number.isFinite) || !Number.isSafeInteger(boxSlotCount) || boxSlotCount > maxGridSlots
        || ranges.some(({ x, y }) => [...x, ...y].some(index => !Number.isSafeInteger(index)))) {
        return problem('unsupported', 'coverage-limit', 'domain.surface', 'Requested grid exceeds the safe coverage limits.');
      }

      const visited = new Set<string>();
      const tiles: TileInstance[] = [];
      let installedAreaMm2 = 0;
      for (const { x, y } of ranges) {
        for (let row = y[0]; row < y[1]; row++) {
          for (let column = x[0]; column < x[1]; column++) {
            const id = column + ':' + row;
            if (visited.has(id)) continue;
            visited.add(id);
            const localOrigin = [offsetX + column * pitchX, offsetY + row * pitchY] as const;
            const [left, bottom] = localOrigin;
            const right = left + tile.widthMm;
            const top = bottom + tile.heightMm;
            if (![left, bottom, right, top].every(Number.isFinite) || right <= left || top <= bottom) {
              return problem('unsupported', 'coverage-coordinate', 'layout', 'A grid cell exceeds coordinate precision.');
            }
            const outer: readonly Point[] = [[left, bottom], [right, bottom], [right, top], [left, top]];
            const nominal = { outer: outer.map(p=>rotate(p)), holes: [] };
            const clipped = adapter.boolean({
              policyId: domain.policyId, operation: 'intersection', subject: [nominal], clip: domain.surface,
            });
            if (!clipped.ok) return clipped;
            if (clipped.value.length === 0) continue;

            const components = clipped.value.map((shape, index) => ({ id: id + ':' + index, shape }));
            for (const { shape } of components) {
              const area = polygonArea(shape);
              if (!Number.isFinite(area) || area <= 0) {
                return problem('failed', 'coverage-component', 'tiles.' + id, 'The adapter returned a degenerate installed component.');
              }
              installedAreaMm2 += area;
            }
            tiles.push({ id, grid: [column, row], tileId: tile.id, localOrigin: rotate(localOrigin), angleDegrees: turn, nominal, components });
          }
        }
      }

      tiles.sort((a, b) => a.grid[1] - b.grid[1] || a.grid[0] - b.grid[0]);
      return { ok: true, value: {
        id: JSON.stringify([domain.planId, domain.spaceRevision, domain.designRevision, domain.zoneId, domain.policyId,
          tile.id, tile.widthMm, tile.heightMm, turn, offsetX, offsetY, layout.jointMm]),
        input: validation.value,
        engineVersion: 'geo-004-coverage.1',
        tiles,
        installedAreaMm2,
      } };
    },
  };
}
