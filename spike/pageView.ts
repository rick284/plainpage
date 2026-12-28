import { boundsOf, overlaps, strokePath, touches, type Bounds } from '../src/ink/brush';
import { decodePoints } from '../src/model/codec';
import type { Id, InkPoint } from '../src/model/types';
import type { Stroke } from './store';

export interface Item {
  stroke: Stroke;
  points: InkPoint[];
  path: Path2D;
  bounds: Bounds;
  /** Sample strokes are for the speed test and are never saved. */
  sample: boolean;
}

export function toItem(stroke: Stroke, sample = false): Item {
  const points = decodePoints(stroke.points);
  return {
    stroke, points, sample,
    path: strokePath(points, stroke, stroke.input),
    bounds: boundsOf(points, stroke.size),
  };
}

/** The finished ink: one canvas the size of the page, moved up and down to scroll. */
export class PageView {
  readonly items = new Map<Id, Item>();
  scale = 1;
  scrollY = 0;
  #dpr = 1;
  readonly #ctx: CanvasRenderingContext2D;

  constructor(private readonly canvas: HTMLCanvasElement, readonly width: number, readonly height: number) {
    this.#ctx = canvas.getContext('2d')!;
  }

  layout(hostWidth: number, hostHeight: number): void {
    this.#dpr = devicePixelRatio;
    const topOfPage = this.scrollY / this.scale;
    this.scale = hostWidth / this.width;
    const w = Math.round(hostWidth * this.#dpr), h = Math.round(this.height * this.scale * this.#dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.canvas.style.width = `${w / this.#dpr}px`;
      this.canvas.style.height = `${h / this.#dpr}px`;
      this.redraw();
    }
    this.scrollTo(topOfPage * this.scale, hostHeight);
  }

  scrollTo(y: number, hostHeight: number): void {
    const most = Math.max(0, this.height * this.scale - hostHeight);
    // Whole device pixels keep finished ink sharp and exactly where it was drawn.
    this.scrollY = Math.round(Math.min(most, Math.max(0, y)) * this.#dpr) / this.#dpr;
    this.canvas.style.transform = `translateY(${-this.scrollY}px)`;
  }

  add(items: readonly Item[]): void {
    this.#prepare();
    for (const item of items) {
      this.items.set(item.stroke.id, item);
      this.#paint(item);
    }
  }

  remove(items: readonly Item[]): void {
    for (const item of items) this.items.delete(item.stroke.id);
    if (items.length > 20) {
      this.redraw();
      return;
    }
    for (const { bounds: b } of items) {
      const area = { x0: b.x0 - 2, y0: b.y0 - 2, x1: b.x1 + 2, y1: b.y1 + 2 };
      this.#prepare();
      this.#ctx.save();
      this.#ctx.beginPath();
      this.#ctx.rect(area.x0, area.y0, area.x1 - area.x0, area.y1 - area.y0);
      this.#ctx.clip();
      this.#ctx.clearRect(area.x0, area.y0, area.x1 - area.x0, area.y1 - area.y0);
      for (const item of this.items.values()) if (overlaps(item.bounds, area)) this.#paint(item);
      this.#ctx.restore();
    }
  }

  redraw(): void {
    this.#ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.#ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.#prepare();
    for (const item of this.items.values()) this.#paint(item);
  }

  at(x: number, y: number, reach: number): Item[] {
    const spot = { x0: x - reach, y0: y - reach, x1: x + reach, y1: y + reach };
    return [...this.items.values()].filter(
      (item) => overlaps(item.bounds, spot) && touches(item.points, x, y, reach),
    );
  }

  #prepare(): void {
    const k = this.scale * this.#dpr;
    this.#ctx.setTransform(k, 0, 0, k, 0, 0);
  }

  #paint(item: Item): void {
    this.#ctx.fillStyle = item.stroke.color;
    this.#ctx.fill(item.path);
  }
}
