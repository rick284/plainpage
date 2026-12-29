import type { Id, Page } from '../model/types';
import type { TextLayout } from '../text/layout';
import { ready } from './pictures';
import { overlaps, paintOutlines, type Bounds } from './brush';
import { boxOnPage, boxOnScreen, squared, tidyAngle, toPage, toScreen, type Place } from './place';
import { night } from './dim';
import { inOrder, paintSheet, PAPER_COLOUR, thumbnail, type Drawn } from './drawn';
import { isTop } from './stack';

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

/** Let go this near to straight, to the usual size or to the middle, it goes there exactly. */
const NEAR_ANGLE = (5 * Math.PI) / 180;
const NEAR_ZOOM = 0.04;
const NEAR_MIDDLE = 40;

/**
 * Shows one page in a window that can move and zoom. Ink is drawn once into square tiles, and
 * moving the page only copies tiles, so a full page costs the pen nothing.
 */
export interface Held { page: Id | null; place: Place; free: boolean }

export class View {
  /** Screen pixels for each page unit, and where the page's corner sits in the window. */
  place: Place = { scale: 1, x: 0, y: 0, angle: 0 };
  /** Moved, sized or turned by hand, so it may lie anywhere. Otherwise it is kept in the middle and its top is never pulled down. */
  #free = false;
  /** Fingers are on the page. */
  #handling = false;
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
  /** False until the files on the page have been drawn at this size. */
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
  get isFree(): boolean { return this.#free; }
  get isWhole(): boolean { return !this.#free && Math.abs(this.zoom - this.whole) < 0.005; }

  /** Shows a page from its top, fitted to the window's width, or whole if the last one was. */
  show(page: Page, ink: ReadonlyMap<Id, Drawn>, text: TextLayout | null): void {
    const old = this.#page, whole = old !== null && this.whole < 0.995 && this.isWhole;
    if (old && this.#backed && this.#ordered && this.#hidden.size === 0 && this.#tileScale === this.#fitOf(old)) {
      this.#keep({ page: old, text: this.#text, scale: this.#tileScale, ordered: this.#ordered, tiles: this.#tiles });
    }
    this.#page = page;
    this.#backed = !page.background && ![...ink.values()].some((d) => d.picture);
    this.#text = text;
    this.#ink = ink;
    this.#hidden = new Set();
    this.#free = this.#handling = false;
    this.place = { scale: this.fit * (whole ? this.whole : 1), x: 0, y: 0, angle: 0 };
    this.#tiles = new Map();
    if (whole) this.#clamp();
    this.redraw(this.zoom === 1 ? this.#keptFor(page, ink, text) : null);
  }

  /** Takes new settings for the page being shown, such as its paper or layers, and its words. */
  update(page: Page, text: TextLayout | null): void {
    if (page === this.#page && text === this.#text) return;
    // Made wider or narrower, it still fills the screen as it did.
    const zoom = this.#page?.id === page.id && this.#page.width !== page.width && !this.#free ? this.zoom : 0;
    this.#page = page;
    this.#text = text;
    if (zoom > 0) this.place = { ...this.place, scale: this.fit * zoom };
    this.#clamp();
    this.redraw();
  }

  resize(width: number, height: number): void {
    if (width === this.#width && height === this.#height && devicePixelRatio === this.#dpr) return;
    const zoom = this.#width > 0 ? this.zoom : 1, whole = this.#width > 0 && this.whole < 0.995 && this.isWhole;
    const top = -this.place.y / this.place.scale, left = -this.place.x / this.place.scale;
    const middle = toPage(this.place, { x: this.#width / 2, y: this.#height / 2 });
    this.#width = width;
    this.#height = height;
    this.#dpr = devicePixelRatio;
    this.canvas.width = Math.round(width * this.#dpr);
    this.canvas.height = Math.round(height * this.#dpr);
    if (this.#free) {
      // Turning the device keeps what was in the middle there, at the size it was.
      this.place = { ...this.place, scale: this.#within(this.place.scale) };
      this.#pin(middle, { x: width / 2, y: height / 2 });
    } else {
      const scale = this.fit * (whole ? this.whole : zoom);
      this.place = { scale, x: -left * scale, y: -top * scale, angle: 0 };
    }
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

  /** From now until it is put back, the page can be moved past its edges. */
  loosen(): void { this.#free = true; }

  /** Where the page lies now, to be put back if what moves it next was not meant. */
  hold(): Held { return { page: this.#page?.id ?? null, place: this.place, free: this.#free }; }
  putBack({ page, place, free }: Held): void {
    if (page !== (this.#page?.id ?? null)) return;
    this.place = place;
    this.#free = free;
    this.#handling = true;
    this.settle();
  }

  /** Puts a spot on the page at a spot in the window. */
  #pin(on: { x: number; y: number }, at: { x: number; y: number }): void {
    const now = toScreen(this.place, on);
    this.place = { ...this.place, x: this.place.x + at.x - now.x, y: this.place.y + at.y - now.y };
  }

  #within(scale: number): number {
    return Math.min(MOST_ZOOM, Math.max(Math.min(LEAST_ZOOM, this.whole), scale / this.fit)) * this.fit;
  }

  canMove(dx: number): boolean {
    if (this.#free) return true;
    const { x } = this.place;
    const width = (this.#page?.width ?? 0) * this.place.scale;
    return width > this.#width + 1 && (dx > 0 ? x < -1 : x > this.#width - width + 1);
  }

  /** Zooms about a point in the window. Call `settle` when the fingers lift to sharpen the ink. */
  zoomBy(factor: number, cx: number, cy: number): void { this.#handle({ scale: this.#within(this.place.scale * factor) }, cx, cy); }

  /** Turns about a point in the window. */
  turnBy(angle: number, cx: number, cy: number): void { this.#handle({ angle: tidyAngle(this.place.angle + angle) }, cx, cy); }

  #handle(to: Partial<Place>, cx: number, cy: number): void {
    const on = toPage(this.place, { x: cx, y: cy });
    this.#overview ??= this.#page && thumbnail(this.#page, this.#ink.values(), 600, this.#text, night.on);
    this.#free = this.#handling = true;
    this.place = { ...this.place, ...to };
    this.#pin(on, { x: cx, y: cy });
    this.#clamp();
    this.#copy();
  }

  /** The fingers have lifted. */
  settle(): void {
    const page = this.#page;
    if (this.#free && page) {
      const angle = squared(this.place.angle, NEAR_ANGLE), near = Math.abs(this.zoom - 1) < NEAR_ZOOM, scale = near ? this.fit : this.place.scale;
      const middle = { x: this.#width / 2, y: this.#height / 2 }, on = toPage(this.place, middle);
      this.place = { ...this.place, angle, scale };
      this.#pin(on, middle);
      if (angle === 0 && near && Math.abs(this.place.x) < NEAR_MIDDLE) this.#free = false;
      this.#clamp();
    }
    const handled = this.#handling;
    this.#handling = false;
    if (this.#sized) this.redraw(); else if (handled) this.#copy();
  }

  /** The page is not the size its tiles were drawn at. */
  get #sized(): boolean { return Math.abs(this.#tileScale - this.place.scale * this.#dpr) > 1e-9; }

  /** As wide as the window and straight, still showing the same part. */
  resetZoom(): void { this.#straight(this.fit); }

  showWhole(): void { this.#straight(this.fit * this.whole); }

  /** Straight again. A page of the usual size goes back to the middle too. */
  straighten(): void {
    if (this.place.angle === 0) return;
    if (Math.abs(this.zoom - 1) < NEAR_ZOOM) { this.#straight(this.fit); return; }
    const middle = { x: this.#width / 2, y: this.#height / 2 };
    this.turnBy(-this.place.angle, middle.x, middle.y);
    this.place = { ...this.place, angle: 0 };
    this.settle();
  }

  #straight(scale: number): void {
    const middle = { x: this.#width / 2, y: this.#height / 2 }, on = toPage(this.place, middle);
    this.#free = this.#handling = false;
    this.place = { ...this.place, scale, angle: 0 };
    this.#pin(on, middle);
    this.#clamp();
    this.redraw();
  }

  /** Moves so that part of the page can be seen. */
  reveal(area: Bounds): void {
    const { x0: left, y0: top, x1: right, y1: bottom } = boxOnScreen(this.place, area);
    const pad = 24;
    this.moveBy(
      left < pad ? pad - left : right > this.#width - pad ? this.#width - pad - right : 0,
      top < pad ? pad - top : bottom > this.#height - pad ? this.#height - pad - bottom : 0,
    );
  }

  /** Puts a page position at the window's corner. Used by the writing strip. */
  lookAt(x: number, y: number, scale: number): void {
    this.place = { scale, x: -x * scale, y: -y * scale, angle: 0 };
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
    const onTop = added && !added.picture && added.stroke.tool !== 'highlighter' && isTop(page, this.#ink.values(), added);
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
  prepare(page: Page, ink: ReadonlyMap<Id, Drawn>, text: TextLayout | null, drawn = false): void {
    if (this.#width === 0 || page.id === this.#page?.id) return;
    const scale = this.#fitOf(page);
    if (!drawn && (page.background || [...ink.values()].some((d) => d.picture))) {
      const area = { x0: 0, y0: 0, x1: page.width, y1: Math.min(page.height, this.canvas.height / scale) };
      void ready(page, ink.values(), scale, area, false).then(() => { if (this.#width > 0) this.prepare(page, ink, text, true); }, () => {});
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
    const { scale, angle } = this.place;
    const width = this.#page.width * scale, height = this.#page.height * scale;
    if (this.#free) {
      // Anywhere, as long as a good piece of it can still be seen.
      const b = boxOnScreen(this.place, { x0: 0, y0: 0, x1: this.#page.width, y1: this.#page.height });
      const back = (low: number, high: number, room: number) => {
        const least = Math.min(room / 3, (high - low) / 2);
        return high < least ? least - high : low > room - least ? room - least - low : 0;
      };
      this.place = { ...this.place, x: this.place.x + back(b.x0, b.x1, this.#width), y: this.place.y + back(b.y0, b.y1, this.#height) };
    } else {
      const x = width <= this.#width + 1 ? (this.#width - width) / 2 : Math.min(0, Math.max(this.#width - width, this.place.x));
      const y = height + FOOT <= this.#height ? 0 : Math.min(0, Math.max(this.#height - height - FOOT, this.place.y));
      this.place = { scale, x, y, angle };
    }
    this.#round();
  }

  // Whole device pixels keep finished ink sharp and exactly where it was drawn.
  #round(): void {
    const { x, y } = this.place;
    this.place = { ...this.place, x: Math.round(x * this.#dpr) / this.#dpr, y: Math.round(y * this.#dpr) / this.#dpr };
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
    ctx.fillStyle = night.on ? night.around : AROUND;
    ctx.fillRect(0, 0, TILE, TILE);
    ctx.restore();
    paintSheet(ctx, page, ordered, this.#areaOf(key, scale), text, night.on);
  }

  /** Copies tiles to the screen, drawing any that are missing unless fingers are sizing or turning it. */
  #copy(): void {
    const page = this.#page, ctx = this.#ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = night.on ? night.around : AROUND;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    if (!page || this.canvas.width === 0) return;
    const k = this.place.scale * this.#dpr, x = this.place.x * this.#dpr, y = this.place.y * this.#dpr, { angle } = this.place;
    const sized = this.#sized, rough = sized || this.#handling, square = squared(angle, 1e-6) === angle && Math.abs(Math.sin(2 * angle)) < 1e-6;
    // What can be seen of the page, in page units.
    const seen = boxOnPage(this.place, { x0: 0, y0: 0, x1: this.#width, y1: this.#height });
    const area = { x0: Math.max(0, seen.x0), y0: Math.max(0, seen.y0), x1: Math.min(page.width, seen.x1), y1: Math.min(page.height, seen.y1) };
    ctx.save();
    // Quarter turns are exact, so that ink stays sharp.
    const cos = square ? Math.round(Math.cos(angle)) : Math.cos(angle), sin = square ? Math.round(Math.sin(angle)) : Math.sin(angle);
    ctx.setTransform(cos, sin, -sin, cos, x, y);
    ctx.fillStyle = night.on ? night.paper : PAPER_COLOUR;
    ctx.fillRect(0, 0, page.width * k, page.height * k);
    if (rough && this.#overview) ctx.drawImage(this.#overview, 0, 0, page.width * k, page.height * k);
    ctx.beginPath();
    ctx.rect(0, 0, page.width * k, page.height * k);
    ctx.clip();
    const size = (TILE * k) / this.#tileScale, across = size / k, lap = square ? 0 : 0.5;
    for (let ty = Math.floor(area.y0 / across); ty * across < area.y1; ty++) {
      for (let tx = Math.floor(area.x0 / across); tx * across < area.x1; tx++) {
        if (!square) {
          const b = boxOnScreen(this.place, { x0: tx * across, y0: ty * across, x1: (tx + 1) * across, y1: (ty + 1) * across });
          if (b.x1 < 0 || b.y1 < 0 || b.x0 > this.#width || b.y0 > this.#height) continue;
        }
        const key = `${tx},${ty}`;
        let tile = this.#tiles.get(key);
        if (!tile) {
          if (rough) continue;
          tile = this.#makeTile(key, this.#now);
        }
        // Most recently used last.
        this.#tiles.delete(key);
        this.#tiles.set(key, tile);
        // Turned tiles have soft edges, so they overlap a little to hide the joins.
        ctx.drawImage(tile, tx * size - lap, ty * size - lap, size + 2 * lap, size + 2 * lap);
      }
    }
    ctx.restore();
    for (const key of this.#tiles.keys()) {
      if (this.#tiles.size <= MOST_TILES) break;
      this.#tiles.delete(key);
    }
    if (rough) return;
    this.#lookAhead();
    if ((page.background || this.#now.ordered.some((d) => d.picture)) && area.x1 > area.x0 && area.y1 > area.y0) this.#back(page, k, area);
  }

  #asked = 0;
  /** Asks for the files on the page at this size. What is there already shows until it comes. */
  #back(page: Page, scale: number, area: Bounds): void {
    const asked = ++this.#asked;
    void ready(page, this.#now.ordered.filter((d) => d.picture), scale, area, true, () => asked === this.#asked).then((fresh) => {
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
      if (!page || this.#sized || this.place.angle !== 0) return;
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
