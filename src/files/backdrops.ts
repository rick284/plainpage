import type { Bounds } from '../ink/brush';
import type { Behind } from '../ink/behind';
import { bareWidth } from '../model/make';
import type { Page } from '../model/types';
import { openPhoto, sized } from './photos';
import { Pdf, PdfProblem, type Area, type Words } from './pdfs';

type Sheet = Pick<Page, 'width' | 'height' | 'background' | 'space'>;
type Background = NonNullable<Page['background']>;
/** A file ready to be drawn: a PDF, or one picture. */
interface Source {
  /** Height over width, turned as asked. */
  shape(page: number, turn: Background['rotate']): Promise<number>;
  draw(page: number, turn: Background['rotate'], across: number, area: Area): Promise<HTMLCanvasElement>;
  words(page: number, turn: Background['rotate']): Promise<Words[]>;
  close(): void;
}
interface Picture { canvas: HTMLCanvasElement; across: number; area: Area }
interface Drawing { shape: number; base: Picture | null; /** The part being looked at closely. */ near: Picture | null }

const WHOLE: Area = { x: 0, y: 0, w: 1, h: 1 };
/** Pixels in one drawing. Larger pages are drawn whole at this size, and the part in view sharply. */
const MOST_PIXELS = 12e6;
const CLOSE_ENOUGH = 0.95;
const OPEN_FILES = 3;

/** Where the whole of a file's page falls on a page, in page units. Blank margins and cropping move it. */
export function spread(page: Sheet, shape: number): { x: number; y: number; w: number; h: number } {
  const { crop } = page.background!, { space } = page, w = bareWidth(page) / (crop?.w ?? 1), h = w * shape;
  return { x: (space?.left ?? 0) - (crop?.x ?? 0) * w, y: (space?.top ?? 0) - (crop?.y ?? 0) * h, w, h };
}

const keyOf = (b: Background) => `${b.file}/${b.page}/${b.rotate}`;
const pixels = (d: Drawing) => [d.base, d.near].reduce((sum, p) => sum + (p ? p.canvas.width * p.canvas.height : 0), 0);

/** Draws the files behind pages and keeps the pictures for a while. One thing is drawn at a time. */
export class Backdrops implements Behind {
  readonly #drawings = new Map<string, Drawing>();
  readonly #sources = new Map<string, Promise<Source>>();
  /** Files that could not be shown, and what to say on the page instead. */
  readonly #problems = new Map<string, string>();
  readonly #queue: { key: string; soon: boolean; run(): Promise<void>; drop(): void }[] = [];
  #busy = false;

  constructor(private readonly read: (sha: string) => Promise<Blob | null>, private readonly room: number) {}

  /** Try again: the file has arrived. */
  forget(sha: string): void { this.#problems.delete(sha); this.#sources.delete(sha); }

  draw(ctx: CanvasRenderingContext2D, page: Sheet, area: Bounds): void {
    const b = page.background!, drawing = this.#drawings.get(keyOf(b));
    if (!drawing?.base) {
      const problem = this.#problems.get(b.file);
      if (!problem) return;
      ctx.fillStyle = '#5F5C54';
      ctx.font = `${Math.max(24, page.width / 36)}px Inter, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(problem, page.width / 2, page.height / 6, page.width * 0.9);
      ctx.textAlign = 'start';
      return;
    }
    const at = spread(page, drawing.shape);
    for (const p of [drawing.base, drawing.near]) {
      if (!p) continue;
      const x = at.x + p.area.x * at.w, y = at.y + p.area.y * at.h, w = p.area.w * at.w, h = p.area.h * at.h;
      if (x < area.x1 && x + w > area.x0 && y < area.y1 && y + h > area.y0) ctx.drawImage(p.canvas, x, y, w, h);
    }
  }

  async want(page: Sheet, scale: number, area: Bounds | null, soon = true): Promise<Bounds | null> {
    const b = page.background;
    if (!b || this.#problems.has(b.file)) return null;
    const key = keyOf(b);
    let drawing = this.#drawings.get(key);
    if (drawing && this.#enough(page, drawing, scale, area)) { this.#fresh(key, drawing); return null; }
    let result: Bounds | null = null;
    await this.#inTurn(key, soon, async () => {
      try {
        const source = await this.#source(b.file);
        drawing = this.#drawings.get(key) ?? { shape: await source.shape(b.page, b.rotate), base: null, near: null };
        // Made ready for someone else in the meantime. It is still news to whoever asked for this.
        if (this.#enough(page, drawing, scale, area)) { result = { x0: 0, y0: 0, x1: page.width, y1: page.height }; return; }
        const at = spread(page, drawing.shape), across = at.w * scale, most = Math.sqrt(MOST_PIXELS / drawing.shape);
        const base = Math.min(across, most);
        if (!drawing.base || drawing.base.across < base * CLOSE_ENOUGH) {
          drawing.base = { canvas: await source.draw(b.page, b.rotate, base, WHOLE), across: base, area: WHOLE };
          drawing.near = null;
          result = { x0: at.x, y0: at.y, x1: at.x + at.w, y1: at.y + at.h };
        }
        if (area && across * CLOSE_ENOUGH > base) {
          // A little more than is in view, so small movements need nothing new.
          const padX = (area.x1 - area.x0) * 0.2, padY = (area.y1 - area.y0) * 0.2;
          const x = Math.max(0, (area.x0 - padX - at.x) / at.w), y = Math.max(0, (area.y0 - padY - at.y) / at.h);
          const near: Area = { x, y, w: Math.min(1, (area.x1 + padX - at.x) / at.w) - x, h: Math.min(1, (area.y1 + padY - at.y) / at.h) - y };
          if (near.w > 0 && near.h > 0) {
            const k = Math.min(across, Math.sqrt((2 * MOST_PIXELS) / (near.w * near.h * drawing.shape)));
            drawing.near = { canvas: await source.draw(b.page, b.rotate, k, near), across: k, area: near };
            result = { x0: at.x + near.x * at.w, y0: at.y + near.y * at.h, x1: at.x + (near.x + near.w) * at.w, y1: at.y + (near.y + near.h) * at.h };
          }
        }
        this.#fresh(key, drawing);
      } catch (error) {
        this.#problems.set(b.file, error instanceof PdfProblem ? 'This could not be shown. The file is safe.'
          : 'This file is not on this device yet. It comes when Google Drive can be reached.');
        result = { x0: 0, y0: 0, x1: page.width, y1: page.height };
      }
    });
    return result;
  }

  /** The words printed on a page, in page units. */
  async words(page: Sheet): Promise<Words[]> {
    const b = page.background;
    if (!b) return [];
    try {
      const source = await this.#source(b.file), at = spread(page, await source.shape(b.page, b.rotate));
      return (await source.words(b.page, b.rotate)).map((w) => ({ ...w, x: at.x + w.x * at.w, y: at.y + w.y * at.h, w: w.w * at.w, h: w.h * at.h }));
    } catch { return []; }
  }

  #enough(page: Sheet, { shape, base, near }: Drawing, scale: number, area: Bounds | null): boolean {
    if (!base) return false;
    const at = spread(page, shape), across = at.w * scale, most = Math.sqrt(MOST_PIXELS / shape);
    if (base.across < Math.min(across, most) * CLOSE_ENOUGH) return false;
    if (!area || base.across >= across * CLOSE_ENOUGH) return true;
    if (!near) return false;
    const inside = (low: number, high: number, from: number, size: number) => Math.max(0, low) >= from - 1e-3 && Math.min(1, high) <= from + size + 1e-3;
    const k = Math.min(across, Math.sqrt((2 * MOST_PIXELS) / (near.area.w * near.area.h * shape)));
    return near.across >= k * CLOSE_ENOUGH && near.across <= across * 1.6
      && inside((area.x0 - at.x) / at.w, (area.x1 - at.x) / at.w, near.area.x, near.area.w) && inside((area.y0 - at.y) / at.h, (area.y1 - at.y) / at.h, near.area.y, near.area.h);
  }

  #fresh(key: string, drawing: Drawing): void {
    this.#drawings.delete(key);
    this.#drawings.set(key, drawing);
    let total = [...this.#drawings.values()].reduce((sum, d) => sum + pixels(d), 0);
    for (const [old, d] of this.#drawings) {
      if (total <= this.room || old === key) break;
      total -= pixels(d);
      this.#drawings.delete(old);
    }
  }

  /** What is on screen goes before pages being made ready and small pictures. */
  #inTurn(key: string, soon: boolean, run: () => Promise<void>): Promise<void> {
    return new Promise((resolve) => {
      // Only the latest wish for the page on screen matters.
      if (soon) for (let i = this.#queue.length - 1; i >= 0; i--) { const q = this.#queue[i]!; if (q.soon && q.key === key) { this.#queue.splice(i, 1); q.drop(); } }
      const job = { key, soon, run: () => run().then(resolve, () => resolve()), drop: resolve };
      const at = soon ? this.#queue.findIndex((q) => !q.soon) : -1;
      if (at < 0) this.#queue.push(job); else this.#queue.splice(at, 0, job);
      void this.#work();
    });
  }

  async #work(): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    for (let next = this.#queue.shift(); next; next = this.#queue.shift()) await next.run();
    this.#busy = false;
  }

  #source(sha: string): Promise<Source> {
    let source = this.#sources.get(sha);
    if (source) this.#sources.delete(sha);
    else {
      source = this.read(sha).then((blob) => { if (!blob) throw new Error('Not here'); return openSource(blob); });
      source.catch(() => this.#sources.delete(sha));
    }
    this.#sources.set(sha, source);
    for (const [old, s] of this.#sources) {
      if (this.#sources.size <= OPEN_FILES) break;
      this.#sources.delete(old);
      void s.then((x) => x.close(), () => {});
    }
    return source;
  }
}

async function openSource(blob: Blob): Promise<Source> {
  if (blob.type.startsWith('image/')) {
    const photo = await openPhoto(blob).catch(() => { throw new PdfProblem('broken'); });
    return {
      shape: () => Promise.resolve(photo.height / photo.width),
      draw: (_page, _turn, across, area) => Promise.resolve(sized(photo, across, area)),
      words: () => Promise.resolve([]),
      close() {},
    };
  }
  const pdf = await Pdf.open(new Uint8Array(await blob.arrayBuffer()));
  return {
    async shape(page, turn) { const { width, height } = await pdf.size(page); return turn % 180 === 0 ? height / width : width / height; },
    draw: (page, turn, across, area) => pdf.draw(page, turn, across, area),
    words: (page, turn) => pdf.words(page, turn),
    close: () => pdf.close(),
  };
}
