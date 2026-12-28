import { getStroke } from 'perfect-freehand';
import type { InkPoint, InputKind, Tool } from '../model/types';
import { grain, LEVELS } from './grain';

export interface Bounds { x0: number; y0: number; x1: number; y1: number }

export interface Brush {
  tool: Tool;
  color: string;
  size: number;
  brushVersion: number;
}
type Look = Pick<Brush, 'tool' | 'size' | 'brushVersion'>;

/** Saved on each stroke, so tuning a pen later never changes ink already on the page. */
export const BRUSH_VERSION = 2;

/** The shape of a stroke: one outline, or several of different darkness for pencils. */
export interface Outline { path: Path2D; level: number | null }

const FAST = 4; // page units a millisecond
const SPAN = 3; // points looked at on each side
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const unit = (n: number) => Math.min(1, Math.max(0, n));

/** 0 is still, 1 is as fast as it counts. */
function speedAt(points: readonly InkPoint[], i: number): number {
  const from = Math.max(0, i - SPAN), to = Math.min(points.length - 1, i + SPAN);
  let length = 0;
  for (let k = from + 1; k <= to; k++) {
    length += Math.hypot(points[k]!.x - points[k - 1]!.x, points[k]!.y - points[k - 1]!.y);
  }
  const time = points[to]!.t - points[from]!.t;
  return time <= 0 ? 0.5 : unit(length / time / FAST);
}

/** How flat the pen lies: 0 is upright or ordinary writing, 1 is on its side. */
const flatness = (p: InkPoint) => unit((Math.max(Math.abs(p.tiltX), Math.abs(p.tiltY)) - 35) / 25);

/**
 * Width at one point, as a multiple of the pen's size. Each uses only nearby points, so
 * rubbing out one end of a line leaves the other end exactly as it was.
 */
function widthAt(points: readonly InkPoint[], i: number, tool: Tool, input: InputKind): number {
  const p = points[i]!;
  // A finger has no pressure or tilt. They sit in the middle, except where speed can stand in.
  const pressure = input === 'touch' ? 0.5 : p.pressure;
  switch (tool) {
    case 'ballpoint': return 0.6 + 0.8 * (input === 'touch' ? 0.8 - 0.6 * speedAt(points, i) : pressure);
    case 'marker': return 0.9 + 0.25 * pressure - 0.15 * speedAt(points, i);
    case 'pencil': return (0.7 + 0.6 * pressure) * (input === 'pen' ? 1 + 3 * flatness(p) : 1);
    case 'mechanical': return 0.85 + 0.3 * pressure;
    case 'brush': {
      const push = input === 'pen' ? pressure ** 1.3 : 0.75 - 0.6 * speedAt(points, i);
      // Thin where it lands and where it lifts.
      return (0.1 + 1.8 * push) * unit(0.15 + p.t / 70) * unit(0.15 + (points.at(-1)!.t - p.t) / 50);
    }
    case 'calligraphy': {
      const a = points[Math.max(0, i - 2)]!, b = points[Math.min(points.length - 1, i + 2)]!;
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      // A flat nib held at 45°: widest across the nib, a hairline along it.
      return a === b ? 0.6 : 0.18 + 0.9 * Math.abs(Math.sin(angle + Math.PI / 4));
    }
    default: return 1;
  }
}

/** How dark a pencil is at one point, 0 to LEVELS - 1. */
function levelAt(p: InkPoint, tool: Tool, input: InputKind): number {
  const pressure = input === 'touch' ? 0.5 : p.pressure;
  const dark = tool === 'mechanical' ? 0.6 + 0.4 * pressure
    : mix(0.25 + 0.75 * pressure, 0.1 + 0.4 * pressure, input === 'pen' ? flatness(p) : 0);
  return Math.round(unit(dark) * (LEVELS - 1));
}

function outline(points: readonly InkPoint[], widths: readonly number[], size: number): Path2D {
  const path = new Path2D();
  const edge = getStroke(points.map((p, i) => [p.x, p.y, widths[i]! / 2]), {
    size, thinning: 1, smoothing: 0.5, streamline: 0.25, simulatePressure: false,
    // The last point is drawn exactly where it was reported, so the tip never trails the pen.
    last: true,
  });
  return trace(path, edge);
}

function trace(path: Path2D, edge: number[][]): Path2D {
  const n = edge.length;
  if (n < 3) return path;
  const at = (i: number) => edge[i % n]!;
  path.moveTo((at(0)[0]! + at(1)[0]!) / 2, (at(0)[1]! + at(1)[1]!) / 2);
  for (let i = 1; i <= n; i++) {
    const a = at(i), b = at(i + 1);
    path.quadraticCurveTo(a[0]!, a[1]!, (a[0]! + b[0]!) / 2, (a[1]! + b[1]!) / 2);
  }
  path.closePath();
  return path;
}

export function outlinesOf(points: readonly InkPoint[], look: Look, input: InputKind): Outline[] {
  if (look.brushVersion === 1) {
    // Phase 0 test ink, drawn as it was.
    const edge = getStroke(points.map((p) => [p.x, p.y, p.pressure]), {
      size: look.size, thinning: input === 'mouse' ? 0 : 0.6, smoothing: 0.5, streamline: 0.25,
      simulatePressure: input === 'touch', last: true,
    });
    return [{ path: trace(new Path2D(), edge), level: null }];
  }
  const widths = points.map((_, i) => widthAt(points, i, look.tool, input));
  if (look.tool !== 'pencil' && look.tool !== 'mechanical') return [{ path: outline(points, widths, look.size), level: null }];

  // One outline for each run of the same darkness. Darker grain contains lighter grain, so
  // neighbours can overlap by a point without a darker seam.
  const outlines: Outline[] = [];
  let start = 0, level = levelAt(points[0]!, look.tool, input);
  for (let i = 1; i <= points.length; i++) {
    const next = i < points.length ? levelAt(points[i]!, look.tool, input) : -1;
    // Small wobbles do not start a new run.
    if (next >= 0 && (Math.abs(next - level) < 2 || i - start < 3)) continue;
    const to = Math.min(points.length, i + 1);
    outlines.push({ path: outline(points.slice(start, to), widths.slice(start, to), look.size), level });
    start = i;
    level = next;
  }
  return outlines;
}

/** Draws a stroke. The context must already be scaled to page units. */
export function paintOutlines(ctx: CanvasRenderingContext2D, outlines: readonly Outline[], brush: Pick<Brush, 'tool' | 'color'>): void {
  ctx.save();
  // Each stroke is one filled shape, so a line crossing itself does not darken.
  if (brush.tool === 'highlighter') { ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = 0.45; }
  if (brush.tool === 'shader') { ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = 0.12; }
  for (const { path, level } of outlines) {
    ctx.fillStyle = level === null ? brush.color : grain(ctx, brush.color, level);
    ctx.fill(path);
  }
  ctx.restore();
}

/** The furthest a line's edge can be from its points. */
export const reachOf = (look: Pick<Brush, 'tool' | 'size'>) => look.size * (look.tool === 'pencil' ? 2.7 : 1);

export function boundsOf(points: readonly { x: number; y: number }[], pad: number): Bounds {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of points) {
    if (p.x < b.x0) b.x0 = p.x;
    if (p.y < b.y0) b.y0 = p.y;
    if (p.x > b.x1) b.x1 = p.x;
    if (p.y > b.y1) b.y1 = p.y;
  }
  return { x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + pad, y1: b.y1 + pad };
}

export const union = (list: readonly Bounds[]): Bounds => ({
  x0: Math.min(...list.map((b) => b.x0)), y0: Math.min(...list.map((b) => b.y0)),
  x1: Math.max(...list.map((b) => b.x1)), y1: Math.max(...list.map((b) => b.y1)),
});

export const overlaps = (a: Bounds, b: Bounds) =>
  a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;
