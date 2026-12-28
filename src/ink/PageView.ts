import { decodePoints } from '../model/codec';
import type { Id, InkPoint, Stroke } from '../model/types';
import { boundsOf, overlaps, strokePath, type Bounds } from './brush';

export interface Drawn { stroke: Stroke; points: InkPoint[]; path: Path2D; bounds: Bounds }

export function toDrawn(stroke: Stroke, points = decodePoints(stroke.points)): Drawn {
  return {
    stroke, points,
    path: strokePath(points, stroke, stroke.input),
    bounds: boundsOf(points, stroke.size),
  };
}

/** The finished ink: one canvas the size of the page, moved up and down to scroll. */
export class PageView {
  scale = 1;
  scrollY = 0;
  #dpr = 1;
  #size = { width: 1, height: 1 };
  #ink = new Map<Id, Drawn>();
  #room = 0;
  readonly #ctx: CanvasRenderingContext2D;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.#ctx = canvas.getContext('2d')!;
  }

  /** Shows a page. The view and its owner share one list of ink. */
  show(size: { width: number; height: number }, ink: Map<Id, Drawn>): void {
    this.#size = size;
    this.#ink = ink;
    this.canvas.width = 0;
    this.scrollY = 0;
  }

  /** Fits the page to a width. Returns the page's height in screen pixels. */
  layout(width: number, room: number): number {
    const topOfPage = this.scrollY / this.scale;
    this.#dpr = devicePixelRatio;
    this.scale = width / this.#size.width;
    const height = this.#size.height * this.scale;
    const w = Math.round(width * this.#dpr), h = Math.round(height * this.#dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.canvas.style.width = `${w / this.#dpr}px`;
      this.canvas.style.height = `${h / this.#dpr}px`;
      this.#paintAll();
    }
    this.#room = Math.min(room, height);
    this.scrollTo(topOfPage * this.scale);
    return height;
  }

  scrollTo(y: number): void {
    const most = Math.max(0, this.#size.height * this.scale - this.#room);
    // Whole device pixels keep finished ink sharp and exactly where it was drawn.
    this.scrollY = Math.round(Math.min(most, Math.max(0, y)) * this.#dpr) / this.#dpr;
    this.canvas.style.transform = `translateY(${-this.scrollY}px)`;
  }

  change(remove: readonly Drawn[], add: readonly Drawn[]): void {
    for (const d of remove) this.#ink.delete(d.stroke.id);
    for (const d of add) this.#ink.set(d.stroke.id, d);
    this.#prepare();
    if (remove.length === 0) {
      for (const d of add) this.#paint(d);
      return;
    }
    // Clear and repaint one box around everything, so no edge is painted twice and nothing is missed.
    const all = [...remove, ...add].map((d) => d.bounds);
    const x = Math.min(...all.map((b) => b.x0)) - 2, y = Math.min(...all.map((b) => b.y0)) - 2;
    const area = { x0: x, y0: y, x1: Math.max(...all.map((b) => b.x1)) + 2, y1: Math.max(...all.map((b) => b.y1)) + 2 };
    this.#ctx.save();
    this.#ctx.beginPath();
    this.#ctx.rect(x, y, area.x1 - x, area.y1 - y);
    this.#ctx.clip();
    this.#ctx.clearRect(x, y, area.x1 - x, area.y1 - y);
    for (const d of this.#ink.values()) if (overlaps(d.bounds, area)) this.#paint(d);
    this.#ctx.restore();
  }

  #paintAll(): void {
    this.#prepare();
    for (const d of this.#ink.values()) this.#paint(d);
  }

  #prepare(): void {
    const k = this.scale * this.#dpr;
    this.#ctx.setTransform(k, 0, 0, k, 0, 0);
  }

  #paint(d: Drawn): void {
    this.#ctx.fillStyle = d.stroke.color;
    this.#ctx.fill(d.path);
  }
}
