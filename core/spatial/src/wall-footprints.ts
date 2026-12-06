import type { FloorPlan, Point, Polygon, Wall } from '@tessora/contracts';

export function wallPieces(wall: Wall, plan: FloorPlan): Polygon[] {
  const [start, end] = wall.axis;
  const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
  if (!(length > 0)) return [];
  const dx = (end[0] - start[0]) / length;
  const dy = (end[1] - start[1]) / length;
  const half = wall.thickness / 2;
  const openings = plan.openings.filter(opening => opening.wallId === wall.id)
    .map(opening => opening.spanMm).sort((a, b) => a[0] - b[0]);
  const pieces: Polygon[] = [];
  const point = (along: number, normal: number): Point =>
    [start[0] + along * dx - normal * dy, start[1] + along * dy + normal * dx];
  function append(from: number, to: number) {
    if (to > from) pieces.push({ outer: [point(from, -half), point(to, -half), point(to, half), point(from, half)], holes: [] });
  }
  let from = -half;
  for (const [openingStart, openingEnd] of openings) {
    append(from, openingStart);
    from = Math.max(from, openingEnd);
  }
  append(from, length + half);
  return pieces;
}
