import type {Point,Polygon} from '@tessora/contracts'
export function toSvgPoint([x, y]: Point): Point {
  return [x, -y];
}

export function polygonPath(polygon: Polygon): string {
  return [polygon.outer, ...polygon.holes].map(ring =>
    'M ' + ring.map(point => toSvgPoint(point).join(' ')).join(' L ') + ' Z').join(' ');
}

