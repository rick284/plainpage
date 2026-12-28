import type { InkPoint } from '../model/types';

interface Spot { x: number; y: number }
export type ShapeName = 'line' | 'circle' | 'rectangle' | 'triangle';

const SMALLEST = 60; // page units: below this it is handwriting
const gap = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y);

function offLine(p: Spot, a: Spot, b: Spot): number {
  const length = gap(a, b);
  return length === 0 ? gap(p, a) : Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / length;
}

/** Keeps only the points needed to stay within `slack` of the line (Ramer-Douglas-Peucker). */
function simplify(points: readonly Spot[], slack: number): Spot[] {
  if (points.length < 3) return [...points];
  const a = points[0]!, b = points.at(-1)!;
  let worst = 0, at = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const off = offLine(points[i]!, a, b);
    if (off > worst) [worst, at] = [off, i];
  }
  if (worst <= slack) return [a, b];
  return [...simplify(points.slice(0, at + 1), slack).slice(0, -1), ...simplify(points.slice(at), slack)];
}

/** The corners of a closed outline. */
function cornersOf(points: readonly Spot[], size: number): Spot[] {
  // Start from the point furthest from the middle, which is always a corner if there are any.
  const middle = { x: points.reduce((s, p) => s + p.x, 0) / points.length, y: points.reduce((s, p) => s + p.y, 0) / points.length };
  const start = points.reduce((best, p, i) => (gap(p, middle) > gap(points[best]!, middle) ? i : best), 0);
  const loop = [...points.slice(start), ...points.slice(0, start + 1)];
  const far = loop.reduce((best, p, i) => (gap(p, loop[0]!) > gap(loop[best]!, loop[0]!) ? i : best), 0);
  const corners = [
    ...simplify(loop.slice(0, far + 1), size * 0.09).slice(0, -1),
    ...simplify(loop.slice(far), size * 0.09).slice(0, -1),
  ];
  // Two corners close together are one rounded corner.
  return corners.filter((p, i) => gap(p, corners[(i + corners.length - 1) % corners.length]!) > size * 0.12);
}

const turn = (a: Spot, b: Spot, c: Spot) => {
  const angle = Math.abs(Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(a.y - b.y, a.x - b.x)) * (180 / Math.PI);
  return angle > 180 ? 360 - angle : angle;
};

/** The tidy version of four rough corners: square corners, and level if it was nearly level. */
function squareUp(corners: readonly Spot[]): Spot[] | null {
  const [a, b, c, d] = corners as [Spot, Spot, Spot, Spot];
  if ([turn(d, a, b), turn(a, b, c), turn(b, c, d), turn(c, d, a)].some((t) => t < 60 || t > 120)) return null;
  // Average the two pairs of sides to find the lean.
  const lean = Math.atan2((b.y - a.y) + (c.y - d.y), (b.x - a.x) + (c.x - d.x));
  const quarter = Math.PI / 2;
  const nearest = Math.round(lean / quarter) * quarter;
  const angle = Math.abs(lean - nearest) < (12 * Math.PI) / 180 ? nearest : lean;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const middle = { x: (a.x + b.x + c.x + d.x) / 4, y: (a.y + b.y + c.y + d.y) / 4 };
  const along = (gap(a, b) + gap(c, d)) / 4, across = (gap(b, c) + gap(d, a)) / 4;
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => ({
    x: middle.x + u! * along * cos - v! * across * sin, y: middle.y + u! * along * sin + v! * across * cos,
  }));
}

/** Evenly spaced points along straight sides, so corners stay sharp when drawn. */
function walk(spots: readonly Spot[]): InkPoint[] {
  const out: InkPoint[] = [];
  let t = 0;
  const push = (x: number, y: number) => { out.push({ x, y, pressure: 0.5, tiltX: 0, tiltY: 0, t }); t += 8; };
  for (let i = 1; i < spots.length; i++) {
    const a = spots[i - 1]!, b = spots[i]!, steps = Math.max(1, Math.ceil(gap(a, b) / 8));
    for (let k = i === 1 ? 0 : 1; k <= steps; k++) push(a.x + ((b.x - a.x) * k) / steps, a.y + ((b.y - a.y) * k) / steps);
  }
  return out;
}

/** The shape a rough drawing was meant to be, or null if it is not clearly one. */
export function recognise(points: readonly InkPoint[]): { name: ShapeName; points: InkPoint[] } | null {
  if (points.length < 2) return null;
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const size = Math.hypot(x1 - x0, y1 - y0);
  if (size < SMALLEST) return null;
  const first = points[0]!, last = points.at(-1)!;

  if (gap(first, last) > size * 0.8) {
    if (points.some((p) => offLine(p, first, last) > size * 0.07)) return null;
    const end = { x: last.x, y: last.y };
    // Nearly level or upright becomes exactly so.
    if (Math.abs(last.y - first.y) < size * 0.05) end.y = first.y;
    if (Math.abs(last.x - first.x) < size * 0.05) end.x = first.x;
    return { name: 'line', points: walk([first, end]) };
  }
  if (gap(first, last) > size * 0.3) return null;

  const w = (x1 - x0) / 2, h = (y1 - y0) / 2, middle = { x: x0 + w, y: y0 + h };
  const corners = cornersOf(points, size);
  if (corners.length === 3) return { name: 'triangle', points: walk([...corners, corners[0]!]) };
  // How far each point is from an oval filling the same box: 1 is exactly on it.
  const off = points.map((p) => Math.abs(Math.hypot((p.x - middle.x) / w, (p.y - middle.y) / h) - 1));
  const round = off.reduce((a, b) => a + b, 0) / off.length;
  const square = corners.length === 4 ? squareUp(corners) : null;
  if (square && round > 0.07) return { name: 'rectangle', points: walk([...square, square[0]!]) };
  if (round < 0.14 && w > 0 && h > 0) {
    // Nearly round becomes a true circle.
    const [rw, rh] = Math.max(w, h) / Math.min(w, h) < 1.25 ? [(w + h) / 2, (w + h) / 2] : [w, h];
    const spots = Array.from({ length: 73 }, (_, i) => {
      const angle = (i / 72) * 2 * Math.PI - Math.PI / 2;
      return { x: middle.x + rw * Math.cos(angle), y: middle.y + rh * Math.sin(angle) };
    });
    return { name: 'circle', points: walk(spots) };
  }
  return square ? { name: 'rectangle', points: walk([...square, square[0]!]) } : null;
}
