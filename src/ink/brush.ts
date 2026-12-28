import { getStroke } from 'perfect-freehand';
import type { InkPoint, InputKind } from '../model/types';

export interface Bounds { x0: number; y0: number; x1: number; y1: number }

/**
 * The outline of a ballpoint line. The last point is always drawn exactly where it was
 * reported, so smoothing never makes the tip trail behind the pen.
 */
export function strokePath(points: readonly InkPoint[], size: number, input: InputKind): Path2D {
  const path = new Path2D();
  const outline = getStroke(points.map((p) => [p.x, p.y, p.pressure]), {
    size,
    thinning: input === 'mouse' ? 0 : 0.6,
    smoothing: 0.5,
    streamline: 0.25,
    simulatePressure: input === 'touch',
    last: true,
  });
  const n = outline.length;
  if (n < 3) return path;
  const at = (i: number) => outline[i % n]!;
  path.moveTo((at(0)[0]! + at(1)[0]!) / 2, (at(0)[1]! + at(1)[1]!) / 2);
  for (let i = 1; i <= n; i++) {
    const a = at(i), b = at(i + 1);
    path.quadraticCurveTo(a[0]!, a[1]!, (a[0]! + b[0]!) / 2, (a[1]! + b[1]!) / 2);
  }
  path.closePath();
  return path;
}

export function boundsOf(points: readonly InkPoint[], pad: number): Bounds {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of points) {
    if (p.x < b.x0) b.x0 = p.x;
    if (p.y < b.y0) b.y0 = p.y;
    if (p.x > b.x1) b.x1 = p.x;
    if (p.y > b.y1) b.y1 = p.y;
  }
  return { x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + pad, y1: b.y1 + pad };
}

export const overlaps = (a: Bounds, b: Bounds) =>
  a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;

/** Whether a line passes within `reach` of a spot. */
export function touches(points: readonly InkPoint[], x: number, y: number, reach: number): boolean {
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!, b = points[i + 1] ?? a;
    const dx = b.x - a.x, dy = b.y - a.y;
    const length2 = dx * dx + dy * dy;
    const k = length2 === 0 ? 0 : Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / length2));
    if (Math.hypot(a.x + k * dx - x, a.y + k * dy - y) <= reach) return true;
  }
  return false;
}
