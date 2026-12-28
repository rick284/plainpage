import type { InkPoint } from '../model/types';

interface Spot { x: number; y: number }

export function distance(x: number, y: number, a: Spot, b: Spot): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const k = length2 === 0 ? 0 : Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / length2));
  return Math.hypot(a.x + k * dx - x, a.y + k * dy - y);
}

const mix = (a: number, b: number, k: number) => a + (b - a) * k;

function pointAt(p: InkPoint, q: InkPoint, k: number): InkPoint {
  return {
    x: mix(p.x, q.x, k), y: mix(p.y, q.y, k), pressure: mix(p.pressure, q.pressure, k),
    tiltX: mix(p.tiltX, q.tiltX, k), tiltY: mix(p.tiltY, q.tiltY, k), t: mix(p.t, q.t, k),
  };
}

/** The part of p→q within `reach` of the eraser's path, as fractions, or null. */
function covered(p: InkPoint, q: InkPoint, from: Spot, to: Spot, reach: number): [number, number] | null {
  if (
    Math.min(p.x, q.x) > Math.max(from.x, to.x) + reach || Math.max(p.x, q.x) < Math.min(from.x, to.x) - reach ||
    Math.min(p.y, q.y) > Math.max(from.y, to.y) + reach || Math.max(p.y, q.y) < Math.min(from.y, to.y) - reach
  ) return null;
  const gap = (k: number) => distance(mix(p.x, q.x, k), mix(p.y, q.y, k), from, to) - reach;
  // Distance to a straight path only falls and then rises, so the covered part is one stretch.
  let low = 0, high = 1;
  for (let i = 0; i < 32; i++) {
    const a = low + (high - low) / 3, b = high - (high - low) / 3;
    if (gap(a) < gap(b)) high = b; else low = a;
  }
  const nearest = [0, 1, (low + high) / 2].reduce((a, b) => (gap(b) < gap(a) ? b : a));
  if (gap(nearest) >= 0) return null;
  const edge = (outside: number) => {
    if (gap(outside) < 0) return outside;
    let inside = nearest;
    for (let i = 0; i < 24; i++) {
      const middle = (inside + outside) / 2;
      if (gap(middle) < 0) inside = middle; else outside = middle;
    }
    return outside;
  };
  return [edge(0), edge(1)];
}

const SHORTEST = 1; // page units; anything less left over is a speck, not ink

/**
 * What is left of a line after the eraser moves from one spot to another.
 * Null when it missed; an empty list when nothing is left.
 */
export function eraseFrom(points: readonly InkPoint[], from: Spot, to: Spot, reach: number): InkPoint[][] | null {
  const first = points[0];
  if (!first) return null;
  if (points.length === 1) return distance(first.x, first.y, from, to) < reach ? [] : null;

  const parts: InkPoint[][] = [];
  let part: InkPoint[] = [first];
  let hit = false;
  const close = () => {
    let length = 0;
    for (let i = 1; i < part.length; i++) length += Math.hypot(part[i]!.x - part[i - 1]!.x, part[i]!.y - part[i - 1]!.y);
    if (length >= SHORTEST) parts.push(part);
    part = [];
  };
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1]!, q = points[i]!;
    const gone = covered(p, q, from, to, reach);
    if (!gone) {
      part.push(q);
      continue;
    }
    hit = true;
    if (gone[0] > 0) part.push(pointAt(p, q, gone[0]));
    close();
    // q can sit exactly on the eraser's edge. It is still ink, and the next stretch starts from it.
    if (gone[1] < 1) part = [pointAt(p, q, gone[1]), q];
    else if (distance(q.x, q.y, from, to) >= reach) part = [q];
  }
  if (!hit) return null;
  close();
  return parts;
}
