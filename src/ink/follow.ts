import type { InkPoint } from '../model/types';

/** A run of words printed on the page, in page units. */
export interface Printed { x: number; y: number; w: number; h: number }

/**
 * A highlighter line drawn roughly along printed words, made straight and as tall as they are.
 * Null when it was not along words: then it stays as it was drawn.
 */
export function followWords(points: readonly InkPoint[], words: readonly Printed[]): { points: InkPoint[]; size: number } | null {
  if (points.length < 2) return null;
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const middle = ys.reduce((a, b) => a + b, 0) / ys.length;
  // Words that run across the page, with this line passing through them.
  const level = words.filter((w) => w.w > 0 && w.h > 0 && w.x < x1 && w.x + w.w > x0);
  const nearest = level.toSorted((a, b) => Math.abs(a.y + a.h / 2 - middle) - Math.abs(b.y + b.h / 2 - middle))[0];
  if (!nearest) return null;
  const y = nearest.y + nearest.h / 2;
  if (Math.abs(y - middle) > nearest.h * 0.6 || y1 - y0 > nearest.h * 1.4 || x1 - x0 < nearest.h * 0.8) return null;
  const line = level.filter((w) => Math.abs(w.y + w.h / 2 - y) < nearest.h * 0.4);
  const from = Math.max(x0, Math.min(...line.map((w) => w.x))), to = Math.min(x1, Math.max(...line.map((w) => w.x + w.w)));
  const covered = line.reduce((sum, w) => sum + Math.max(0, Math.min(x1, w.x + w.w) - Math.max(x0, w.x)), 0);
  if (to - from < nearest.h * 0.5 || covered < (x1 - x0) * 0.5) return null;
  const size = Math.max(...line.map((w) => w.h)), first = points[0]!, last = points.at(-1)!, back = last.x < first.x;
  // The ends of a line are round and reach past its points by half its width.
  const inset = Math.min(size / 2, (to - from) / 2 - 0.5), steps = Math.max(2, Math.ceil((to - from) / 40));
  const a = back ? to - inset : from + inset, b = back ? from + inset : to - inset;
  return { size, points: Array.from({ length: steps + 1 }, (_, i) => ({ ...first, x: a + ((b - a) * i) / steps, y, pressure: 0.5, t: Math.round((last.t * i) / steps) })) };
}
