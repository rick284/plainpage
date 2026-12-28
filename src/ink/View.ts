import type { Id, Page } from '../model/types';
import type { TextLayout } from '../text/layout';
import { behind } from './behind';
import { overlaps, paintOutlines, type Bounds } from './brush';
import { inOrder, layerIndex, paintSheet, PAPER_COLOUR, thumbnail, type Drawn } from './drawn';

const TILE = 512;
const MOST_TILES = 96;
/** On a still page a browser may never say it is idle, so nothing waits for that longer than this. */
export const IDLE = { timeout: 1000 };

/** Pages kept drawn besides the one showing, and how many tiles each may hold. */
const KEPT_PAGES = 2;
const KEPT_TILES = 48;
const AROUND = '#EFEBDF';
/** Room under the page, in screen pixels, for the button that makes it longer. */
export const FOOT = 64;
/** Smaller still if that is what it takes to see the whole of a long page. */
export const LEAST_ZOOM = 0.25;
export const MOST_ZOOM = 5;

interface Kept { page: Page; text: TextLayout | null; scale: number; ordered: readonly Drawn[]; tiles: Map<string, HTMLCanvasElement> }

export interface Place { scale: number; x: number; y: number }

/**
 * Shows one page in a window that can move and zoom. Ink is drawn once into square tiles, and
 * moving the page only copies tiles, so a full page costs the pen nothing.
 */
export class View {
  /** Screen pixels for each page unit, and where the page's corner sits in the window. */
  place: Place = { scale: 1, x: 0, y: 0 };
  #page: Page | null = null;
  #text: TextLayout | null = null;
  #ink: ReadonlyMap<Id, Drawn> = new Map();
  #hidden: ReadonlySet<Id> = new Set();
  /** Visible ink in drawing order. Worked out once after each change, not once for each tile. */
  #ordered: readonly Drawn[] | null = null;
  #tiles = new Map<string, HTMLCanvasElement>();
  /** Other pages, already drawn, so turning to one is only copying. */
  #kept = new Map<Id, Kept>();
  #ahead = 0;
  /** Device pixels for each page unit in the present tiles. Differs from the view only mid-pinch. */
  #tileScale = 1;
  #overview: HTMLCanvasElement | null = null;
  /** False until the file behind the page has been drawn at this size. */
  #backed = true;
  #dpr = 1;
  #width = 0;
  #height = 0;
  readonly #ctx: CanvasRenderingContext2D;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.#ctx = canvas.getContext('2d', { alpha: false })!;
  }

  get fit(): number { return this.#width / (this.#page?.width ?? 1); }
  get zoom(): number { return this.place.scale / this.fit; }
  get page(): Page | null { return this.#page; }
  /** The zoom that shows the whole page. Never more than the window's width. */
  get whole(): number { return this.#page && this.#height > 0 ? Math.min(1, this.#height / (this.#page.height * this.fit)) : 1; }
  get isWhole(): boolean { return Math.abs(this.zoom - this.whole) < 0.005; }

  /** Shows a page from its top, fitted to the window's width, or whole if the last one was. */
  show(page: Page, ink: ReadonlyMap<Id, Drawn>, text: TextLayout | null): void {
    const old = this.#page, whole = old !== null && this.whole < 0.995 && this.isWhole;
    if (old && this.#backed && this.#ordered && this.#hidden.size === 0 && this.#tileScale === this.#fitOf(old)) {
      this.#keep({ page: old, text: this.#text, scale: this.#tileScale, ordered: this.#ordered, tiles: this.#tiles });
    }
    this.#page = page;
    this.#backed = !page.background;
    this.#text = text;
    this.#ink = ink;
    this.#hidden = new Set();
    this.place = { scale: this.fit * (whole ? this.whole : 1), x: 0, y: 0 };
    this.#tiles = new Map();
    if (whole) this.#clamp();
    this.redraw(this.zoom === 1 ? this.#keptFor(page, ink, text) : null);
  }

  /** Takes new settings for the page being shown, such as its paper or layers, and its words. */
  update(page: Page, text: TextLayout | null): void {
    if (page === this.#page && text === this.#text) return;
    this.#page = page;
    this.#text = text;
    this.#clamp();
    this.redraw();
  }

  resize(width: number, height: number): void {
    if (width === this.#width && height === this.#height && devicePixelRatio === this.#dpr) return;
    const zoom = this.#width > 0 ? this.zoom : 1, whole = this.#width > 0 && this.whole < 0.995 && this.isWhole;
    const top = -this.place.y / this.place.scale, left = -this.place.x / this.place.scale;
    this.#width = width;
    this.#height = height;
    this.#dpr = devicePixelRatio;
    this.canvas.width = Math.round(width * this.#dpr);
    this.canvas.height = Math.round(height * this.#dpr);
    const scale = this.fit * (whole ? this.whole : zoom);
    this.place = { scale, x: -left * scale, y: -top * scale };
    this.#clamp();
    this.redraw();
  }

  /** Returns how far the page really moved. */
  moveBy(dx: number, dy: number): { x: number; y: number } {
    const { x, y } = this.place;
    this.place = { ...this.place, x: x + dx, y: y + dy };
    this.#clamp();
    this.#copy();
    return { x: this.place.x - x, y: this.place.y - y };
  }

  canMove(dx: number): boolean {
    const { x } = this.place;
    const width = (this.#page?.width ?? 0) * this.place.scale;
    return width > this.#width + 1 && (dx > 0 ? x < -1 : x > this.#width - width + 1);
  }

  /** Zooms about a point in the window. Call `settle` when the fingers lift to sharpen the ink. */
  zoomBy(factor: number, cx: number, cy: number): void {
    const { scale, x, y } = this.place;
    const next = Math.min(MOST_ZOOM, Math.max(Math.min(LEAST_ZOOM, this.whole), (scale * factor) / this.fit)) * this.fit;
    this.#overview ??= this.#page && thumbnail(this.#page, this.#ink.values(), 600, this.#text);
    this.place = { scale: next, x: cx - ((cx - x) * next) / scale, y: cy - ((cy - y) * next) / scale };
    this.#clamp();
    this.#copy();
  }

  settle(): void {
    if (Math.abs(this.#tileScale - this.place.scale * this.#dpr) > 1e-9) this.redraw();
  }

  resetZoom(): void {
    this.zoomBy(1 / this.zoom, this.#width / 2, 0);
    this.redraw();
  }

  showWhole(): void {
    this.zoomBy(this.whole / this.zoom, this.#width / 2, 0);
    this.redraw();
  }

  /** Moves so that part of the page can be seen. */
  reveal(area: Bounds): void {
    const { scale, x, y } = this.place;
    const top = area.y0 * scale + y, bottom = area.y1 * scale + y;
    const left = area.x0 * scale + x, right = area.x1 * scale + x;
    const pad = 24;
    this.moveBy(
      left < pad ? pad - left : right > this.#width - pad ? this.#width - pad - right : 0,
      top < pad ? pad - top : bottom > this.#height - pad ? this.#height - pad - bottom : 0,
    );
  }

  /** Puts a page position at the window's corner. Used by the writing strip. */
  lookAt(x: number, y: number, scale: number): void {
    this.place = { scale, x: -x * scale, y: -y * scale };
    this.#round();
    if (this.#tileScale !== scale * this.#dpr) this.redraw(); else this.#copy();
  }

  /** Redraws only the tiles that changed. The ink map has already been updated. */
  change(remove: readonly Drawn[], add: readonly Drawn[]): void {
    const page = this.#page;
    if (!page) return;
    this.#overview = this.#ordered = null;
    const added = add.length === 1 && remove.length === 0 ? add[0]! : null;
    // New ink usually goes on top of everything, and can simply be added to what is there.
    const onTop = added && added.stroke.tool !== 'highlighter'
      && layerIndex(page, added.stroke.layer) === page.layers.length - 1 && !added.stroke.id.includes('~');
    const areas = [...remove, ...add].map((d) => d.bounds);
    for (const [key, tile] of this.#tiles) {
      const area = this.#areaOf(key);
      if (!areas.some((b) => overlaps(b, area))) continue;
      if (onTop) {
        const ctx = this.#tileContext(key, tile);
        paintOutlines(ctx, added.outlines, added.stroke);
      } else {
        this.#paintTile(key, tile);
      }
    }
    this.#copy();
  }

  /** Leaves out some ink while it is being dragged. */
  hide(ids: ReadonlySet<Id>): void {
    const areas = [...this.#ink.values()].filter((d) => ids.has(d.stroke.id) !== this.#hidden.has(d.stroke.id)).map((d) => d.bounds);
    this.#hidden = ids;
    this.#ordered = null;
    for (const [key, tile] of this.#tiles) if (areas.some((b) => overlaps(b, this.#areaOf(key)))) this.#paintTile(key, tile);
    this.#copy();
  }

  /** Draws a page that is likely to be wanted next, a little at a time while nothing else is happening. */
  prepare(page: Page, ink: ReadonlyMap<Id, Drawn>, text: TextLayout | null, ready = false): void {
    if (this.#width === 0 || page.id === this.#page?.id) return;
    const scale = this.#fitOf(page);
    if (page.background && !ready) {
      const area = { x0: 0, y0: 0, x1: page.width, y1: Math.min(page.height, this.canvas.height / scale) };
      void behind.want(page, scale, area, false).then(() => { if (this.#width > 0) this.prepare(page, ink, text, true); }, () => {});
      return;
    }
    const kept = this.#keptFor(page, ink, text) ?? { page, text, scale, ordered: inOrder(page, ink.values()), tiles: new Map() };
    this.#keep(kept);
    const across = Math.ceil((page.width * scale) / TILE);
    const down = Math.ceil(Math.min(page.height * scale, this.canvas.height) / TILE);
    const next = (i: number) => {
      if (i >= Math.min(across * down, KEPT_TILES) || this.#kept.get(page.id) !== kept) return;
      const key = `${i % across},${Math.floor(i / across)}`;
      if (!kept.tiles.has(key)) kept.tiles.set(key, this.#makeTile(key, kept));
      requestIdleCallback(() => next(i + 1), IDLE);
    };
    requestIdleCallback(() => next(0), IDLE);
  }

  #fitOf(page: Page): number { return (this.#width / page.width) * this.#dpr; }

  #keep(kept: Kept): void {
    this.#kept.delete(kept.page.id);
    this.#kept.set(kept.page.id, kept);
    for (const key of kept.tiles.keys()) if (kept.tiles.size > KEPT_TILES) kept.tiles.delete(key);
    for (const id of this.#kept.keys()) if (this.#kept.size > KEPT_PAGES) this.#kept.delete(id);
  }

  /** A page drawn earlier, only if nothing on it has changed since. */
  #keptFor(page: Page, ink: ReadonlyMap<Id, Drawn>, text: TextLayout | null): Kept | null {
    const kept = this.#kept.get(page.id);
    if (!kept || kept.page !== page || kept.text !== text || kept.scale !== this.#fitOf(page)) return null;
    const now = inOrder(page, ink.values());
    return now.length === kept.ordered.length && now.every((d, i) => d === kept.ordered[i]) ? kept : null;
  }

  redraw(from: Kept | null = null): void {
    if (from) this.#kept.delete(from.page.id);
    this.#tiles = from?.tiles ?? new Map();
    this.#overview = null;
    this.#ordered = from?.ordered ?? null;
    this.#tileScale = this.place.scale * this.#dpr;
    this.#round();
    this.#copy();
  }

  #clamp(): void {
    if (!this.#page) return;
    const { scale } = this.place;
    const width = this.#page.width * scale, height = this.#page.height * scale;
    const x = width <= this.#width + 1 ? (this.#width - width) / 2 : Math.min(0, Math.max(this.#width - width, this.place.x));
    const y = height + FOOT <= this.#height ? 0 : Math.min(0, Math.max(this.#height - height - FOOT, this.place.y));
    this.place = { scale, x, y };
    this.#round();
  }

  // Whole device pixels keep finished ink sharp and exactly where it was drawn.
  #round(): void {
    const { scale, x, y } = this.place;
    this.place = { scale, x: Math.round(x * this.#dpr) / this.#dpr, y: Math.round(y * this.#dpr) / this.#dpr };
  }

  #areaOf(key: string, scale = this.#tileScale): Bounds {
    const [tx, ty] = key.split(',').map(Number) as [number, number];
    const size = TILE / scale;
    return { x0: tx * size, y0: ty * size, x1: (tx + 1) * size, y1: (ty + 1) * size };
  }

  #tileContext(key: string, tile: HTMLCanvasElement, scale = this.#tileScale): CanvasRenderingContext2D {
    const [tx, ty] = key.split(',').map(Number) as [number, number];
    const ctx = tile.getContext('2d', { alpha: false })!;
    ctx.setTransform(scale, 0, 0, scale, -tx * TILE, -ty * TILE);
    return ctx;
  }

  #makeTile(key: string, of: Omit<Kept, 'tiles'>): HTMLCanvasElement {
    const tile = document.createElement('canvas');
    tile.width = tile.height = TILE;
    this.#fill(key, tile, of);
    return tile;
  }

  get #now(): Omit<Kept, 'tiles'> {
    this.#ordered ??= inOrder(this.#page!, this.#ink.values(), this.#hidden);
    return { page: this.#page!, text: this.#text, scale: this.#tileScale, ordered: this.#ordered };
  }

  #paintTile(key: string, tile: HTMLCanvasElement): void { this.#fill(key, tile, this.#now); }

  #fill(key: string, tile: HTMLCanvasElement, { page, text, scale, ordered }: Omit<Kept, 'tiles'>): void {
    const ctx = this.#tileContext(key, tile, scale);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = AROUND;
    ctx.fillRect(0, 0, TILE, TILE);
    ctx.restore();
    paintSheet(ctx, page, ordered, this.#areaOf(key, scale), text);
  }

  /** Copies tiles to the screen, drawing any that are missing unless a pinch is under way. */
  #copy(): void {
    const page = this.#page, ctx = this.#ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = AROUND;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    if (!page || this.canvas.width === 0) return;
    const k = this.place.scale * this.#dpr, x = this.place.x * this.#dpr, y = this.place.y * this.#dpr;
    const pinching = Math.abs(k - this.#tileScale) > 1e-9;
    ctx.fillStyle = PAPER_COLOUR;
    ctx.fillRect(x, y, page.width * k, page.height * k);
    if (pinching && this.#overview) ctx.drawImage(this.#overview, x, y, page.width * k, page.height * k);

    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, page.width * k, page.height * k);
    ctx.clip();
    const size = (TILE * k) / this.#tileScale;
    const right = Math.min(this.canvas.width, x + page.width * k), bottom = Math.min(this.canvas.height, y + page.height * k);
    for (let ty = Math.max(0, Math.floor(-y / size)); y + ty * size < bottom; ty++) {
      for (let tx = Math.max(0, Math.floor(-x / size)); x + tx * size < right; tx++) {
        const key = `${tx},${ty}`;
        let tile = this.#tiles.get(key);
        if (!tile) {
          if (pinching) continue;
          tile = this.#makeTile(key, this.#now);
        }
        // Most recently used last.
        this.#tiles.delete(key);
        this.#tiles.set(key, tile);
        ctx.drawImage(tile, x + tx * size, y + ty * size, size, size);
      }
    }
    ctx.restore();
    for (const key of this.#tiles.keys()) {
      if (this.#tiles.size <= MOST_TILES) break;
      this.#tiles.delete(key);
    }
    if (pinching) return;
    this.#lookAhead();
    if (page.background) this.#back(page, k, { x0: Math.max(0, -x) / k, y0: Math.max(0, -y) / k, x1: Math.min(page.width, (this.canvas.width - x) / k), y1: Math.min(page.height, (this.canvas.height - y) / k) });
  }

  /** Asks for the file behind the page at this size. What is there already shows until it comes. */
  #back(page: Page, scale: number, area: Bounds): void {
    void behind.want(page, scale, area).then((fresh) => {
      if (this.#page?.id !== page.id || this.#page.background !== page.background || this.#stopped) return;
      this.#backed = true;
      if (!fresh || this.#tileScale !== scale) return;
      this.#overview = null;
      for (const [key, tile] of this.#tiles) if (overlaps(fresh, this.#areaOf(key))) this.#paintTile(key, tile);
      this.#copy();
    }, () => {});
  }

  /** Draws the tiles just above and below the window while idle, so scrolling finds them ready. */
  #lookAhead(): void {
    cancelIdleCallback(this.#ahead);
    this.#ahead = requestIdleCallback(() => {
      const page = this.#page;
      if (!page || Math.abs(this.place.scale * this.#dpr - this.#tileScale) > 1e-9) return;
      const x = this.place.x * this.#dpr, y = this.place.y * this.#dpr;
      const left = Math.max(0, Math.floor(-x / TILE)), right = Math.min(page.width * this.#tileScale, this.canvas.width - x) / TILE;
      const top = Math.floor(-y / TILE), bottom = Math.ceil((this.canvas.height - y) / TILE);
      for (const ty of [bottom, top - 1, bottom + 1]) {
        if (ty < 0 || ty * TILE >= page.height * this.#tileScale) continue;
        for (let tx = left; tx < right; tx++) {
          const key = `${tx},${ty}`;
          if (this.#tiles.has(key)) continue;
          this.#tiles.set(key, this.#makeTile(key, this.#now));
          this.#lookAhead();
          return;
        }
      }
    }, IDLE);
  }

  #stopped = false;
  stop(): void {
    this.#stopped = true;
    cancelIdleCallback(this.#ahead);
    this.#kept.clear();
  }
}
