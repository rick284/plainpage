import type { InkPoint } from '../model/types';
import { overlaps } from './brush';
import { isInk, type Drawn } from './drawn';
import { distance } from './erase';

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

/** How far a spot is from the middle of a line. */
function away(p: Spot, d: Drawn): number {
  const [first] = d.points;
  if (!first) return Infinity;
  let least = Math.hypot(p.x - first.x, p.y - first.y);
  for (let i = 1; i < d.points.length; i++) least = Math.min(least, distance(p.x, p.y, d.points[i - 1]!, d.points[i]!));
  return least;
}

/** The line at a spot, or the nearest within reach of it. */
export function lineAt(ink: Iterable<Drawn>, at: Spot, reach: number): Drawn | null {
  let best: Drawn | null = null, least = reach;
  for (const d of ink) {
    const b = d.bounds;
    if (!isInk(d) || at.x < b.x0 - reach || at.x > b.x1 + reach || at.y < b.y0 - reach || at.y > b.y1 + reach) continue;
    const gap = Math.max(0, away(at, d) - d.stroke.size / 2);
    // Of two just as near, the one on top.
    if (gap <= least) { best = d; least = gap; }
  }
  return best;
}

const LEAST_GAP = 8, MOST_GAP = 30;

/**
 * The word a line belongs to: whatever is close enough to it, and to those, to be written as one.
 * A line much longer than the letters, such as an arrow or an underline, does not lead on to others.
 */
export function wordAround(ink: Iterable<Drawn>, seed: Drawn): Drawn[] {
  const all = [...ink].filter((d) => isInk(d) && (d.stroke.tool === 'highlighter') === (seed.stroke.tool === 'highlighter'));
  const size = (d: Drawn) => Math.max(d.bounds.x1 - d.bounds.x0, d.bounds.y1 - d.bounds.y0);
  const wide = 1000, near = all.filter((d) => Math.abs(d.bounds.x0 - seed.bounds.x0) < wide && Math.abs(d.bounds.y0 - seed.bounds.y0) < wide).map(size).sort((a, b) => a - b);
  const usual = near[near.length >> 1] ?? size(seed), gap = Math.min(MOST_GAP, Math.max(LEAST_GAP, usual / 4));
  const word = new Set([seed]);
  for (const d of word) {
    if (d !== seed && size(d) > usual * 4) continue;
    const b = { x0: d.bounds.x0 - gap, y0: d.bounds.y0 - gap, x1: d.bounds.x1 + gap, y1: d.bounds.y1 + gap };
    for (const o of all) {
      if (word.has(o) || !overlaps(b, o.bounds)) continue;
      if (d.points.some((p) => away(p, o) < gap) || o.points.some((p) => away(p, d) < gap)) word.add(o);
    }
  }
  // A long line that was only touched by the word is not part of it.
  return [...word].filter((d) => d === seed || size(d) <= usual * 4);
}

/** Resize and turn about a middle point, then move. `stretch` is across and down the page, before turning. */
export interface Change { cx: number; cy: number; scale: number; angle: number; dx: number; dy: number; stretch?: { x: number; y: number } }

export function moved(points: readonly InkPoint[], c: Change): InkPoint[] {
  const cos = Math.cos(c.angle) * c.scale, sin = Math.sin(c.angle) * c.scale;
  return points.map((p) => {
    const x = (p.x - c.cx) * (c.stretch?.x ?? 1), y = (p.y - c.cy) * (c.stretch?.y ?? 1);
    return { ...p, x: c.cx + x * cos - y * sin + c.dx, y: c.cy + x * sin + y * cos + c.dy };
  });
}
