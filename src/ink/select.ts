import type { InkPoint } from '../model/types';
import type { Drawn } from './drawn';

interface Spot { x: number; y: number }

export function inside(p: Spot, loop: readonly Spot[]): boolean {
  let is = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i]!, b = loop[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) is = !is;
  }
  return is;
}

/** Ink counts as circled when more than half of it is inside the loop. */
export function circled(ink: Iterable<Drawn>, loop: readonly Spot[]): Drawn[] {
  return [...ink].filter((d) => d.points.filter((p) => inside(p, loop)).length > d.points.length / 2);
}

/** Resize and turn about a middle point, then move. */
export interface Change { cx: number; cy: number; scale: number; angle: number; dx: number; dy: number }

export function moved(points: readonly InkPoint[], c: Change): InkPoint[] {
  const cos = Math.cos(c.angle) * c.scale, sin = Math.sin(c.angle) * c.scale;
  return points.map((p) => {
    const x = p.x - c.cx, y = p.y - c.cy;
    return { ...p, x: c.cx + x * cos - y * sin + c.dx, y: c.cy + x * sin + y * cos + c.dy };
  });
}
