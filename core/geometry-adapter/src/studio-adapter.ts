/// <reference path="./wasm.d.ts" />
import createClipper from 'clipper2-wasm';
import type { MainModule, PathsD, PolyPathD } from 'clipper2-wasm/dist/clipper2z';
import type { GeometryAdapter } from './port';
import type { EngineResult, MultiPolygon, Polygon, Ring } from '@tessora/contracts';

export const spikePolicy = 'geo-002-clipper2-decimal-4';
const precision = 4;

function winding(ring: Ring): number {
  const [ox, oy] = ring[0];
  return ring.reduce((sum, [x, y], i) => {
    const [nextX, nextY] = ring[(i + 1) % ring.length];
    return sum + (x - ox) * (nextY - oy) - (y - oy) * (nextX - ox);
  }, 0);
}

function buildPaths(clipper: MainModule, surface: MultiPolygon): PathsD {
  const paths = new clipper.PathsD();
  try {
    for (const polygon of surface) {
      for (const [i, ring] of [polygon.outer, ...polygon.holes].entries()) {
        if (ring.length < 3 || ring.some(point => point.some(value => !Number.isFinite(value) || Math.abs(value) > 10000000))) {
          throw new RangeError('Spike requires finite geometry within ±10,000,000 mm.');
        }
        const oriented = (winding(ring) > 0) === (i === 0) ? ring : [...ring].reverse();
        const path = clipper.MakePathD(oriented.flat());
        try {
          paths.push_back(path);
        } finally {
          path.delete();
        }
      }
    }
    return paths;
  } catch (error) {
    paths.delete();
    throw error;
  }
}

function fromTree(root: PolyPathD): MultiPolygon {
  const polygons: Polygon[] = [];
  const toRing = (node: PolyPathD): Ring => {
    const path = node.polygon();
    try {
      return Array.from({ length: path.size() }, (_, i) => {
        const point = path.get(i);
        try {
          return [point.x, point.y] as const;
        } finally {
          point.delete();
        }
      });
    } finally {
      path.delete();
    }
  };

  function visitOuter(node: PolyPathD) {
    const holes: Ring[] = [];
    for (let i = 0; i < node.count(); i++) holes.push(toRing(node.child(i)));
    polygons.push({ outer: toRing(node), holes });
    for (let i = 0; i < node.count(); i++) {
      const hole = node.child(i);
      for (let j = 0; j < hole.count(); j++) visitOuter(hole.child(j));
    }
  }

  // The binding exposes child nodes as borrowed handles owned by the root.
  for (let i = 0; i < root.count(); i++) visitOuter(root.child(i));
  return polygons;
}

function unsupported(): EngineResult<never> {
  return { ok: false, kind: 'unsupported', issues: [{
    code: 'spike-policy', path: 'policyId', message: 'Select the isolated GEO-002 spike policy.',
  }] };
}

function failure(error: unknown): EngineResult<never> {
  return { ok: false, kind: error instanceof RangeError ? 'invalid' : 'failed', issues: [{
    code: 'spike-clipper', path: 'surface', message: error instanceof Error ? error.message : String(error),
  }] };
}

export async function createSpikeAdapter(wasmUrl?: string, wasmBinary?: ArrayBuffer): Promise<GeometryAdapter> {
  const clipper = await createClipper({
    ...(wasmUrl ? { locateFile: () => wasmUrl } : {}),
    ...(wasmBinary ? { wasmBinary } : {}),
  });
  const operations = {
    intersection: clipper.ClipType.Intersection,
    union: clipper.ClipType.Union,
    difference: clipper.ClipType.Difference,
  };
  return {
    boolean(input) {
      if (input.policyId !== spikePolicy) return unsupported();
      let subject: PathsD | undefined;
      let clip: PathsD | undefined;
      const tree = new clipper.PolyPathD();
      const engine = new clipper.ClipperD(precision);
      try {
        subject = buildPaths(clipper, input.subject);
        clip = buildPaths(clipper, input.clip);
        engine.AddSubject(subject);
        engine.AddClip(clip);
        if (!engine.ExecutePoly(operations[input.operation], clipper.FillRule.NonZero, tree)) {
          throw new Error('Clipper2 returned a failed operation.');
        }
        return { ok: true, value: fromTree(tree) };
      } catch (error) {
        return failure(error);
      } finally {
        engine.delete();
        tree.delete();
        clip?.delete();
        subject?.delete();
      }
    },
    offset(input) {
      if (input.policyId !== spikePolicy) return unsupported();
      let paths: PathsD | undefined;
      let expanded: PathsD | undefined;
      const tree = new clipper.PolyPathD();
      const engine = new clipper.ClipperD(precision);
      try {
        paths = buildPaths(clipper, input.surface);
        expanded = clipper.InflatePathsD(paths, input.distanceMm, clipper.JoinType.Miter, clipper.EndType.Polygon, 2, precision, 0);
        engine.AddSubject(expanded);
        if (!engine.ExecutePoly(clipper.ClipType.Union, clipper.FillRule.NonZero, tree)) {
          throw new Error('Clipper2 returned a failed offset.');
        }
        return { ok: true, value: fromTree(tree) };
      } catch (error) {
        return failure(error);
      } finally {
        engine.delete();
        tree.delete();
        expanded?.delete();
        paths?.delete();
      }
    },
  };
}
