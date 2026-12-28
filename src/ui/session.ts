import { eraseFrom } from '../ink/erase';
import type { Brush } from '../ink/brush';
import { toDrawn, type Drawn } from '../ink/PageView';
import { encodePoints } from '../model/codec';
import { ulid } from '../model/id';
import { newPage } from '../model/make';
import type { StoredPage } from '../model/reduce';
import type { Id, InkPoint, InputKind, Page, Stroke } from '../model/types';
import type { NewOp, Store } from '../store/store';

const HISTORY = 200;
const ERASER_REACH = 10;

/** One piece of a step: ink added, or one line replaced by what the eraser left of it. */
interface Part { removed: Drawn | null; added: Drawn[] }
interface Step { page: Id; parts: Part[] }
type Show = (remove: readonly Drawn[], add: readonly Drawn[]) => void;
interface Spot { x: number; y: number }

/** One open document: its pages, their ink, and undo. Knows nothing about the screen. */
export class DocumentSession {
  /** Changes the ink on screen. Set by whoever is showing the current page. */
  show: Show = () => {};
  index = 0;
  readonly #ink = new Map<Id, Map<Id, Drawn>>();
  #past: Step[] = [];
  #future: Step[] = [];
  #erasing: { at: Spot; origin: Map<Id, Drawn>; left: Map<Id, Drawn[]> } | null = null;

  constructor(
    private readonly store: Store,
    private readonly save: (ops: NewOp[]) => void,
    readonly item: Id,
    readonly pages: Page[],
    private readonly size: { width: number; height: number },
  ) {}

  static async open(
    store: Store, save: (ops: NewOp[]) => void, item: Id, size: { width: number; height: number },
  ): Promise<DocumentSession> {
    const pages: StoredPage[] = await store.pages(item);
    const session = new DocumentSession(store, save, item, pages, size);
    if (pages.length === 0) session.addPage();
    return session;
  }

  get page(): Page { return this.pages[this.index]!; }
  get canUndo(): boolean { return this.#past.length > 0; }
  get canRedo(): boolean { return this.#future.length > 0; }

  /** Ink on a page. Read from storage once, then kept, so it always includes changes still being saved. */
  async ink(page: Page = this.page): Promise<Map<Id, Drawn>> {
    const known = this.#ink.get(page.id);
    if (known) return known;
    const ink = new Map<Id, Drawn>();
    for (const stroke of (await this.store.content(page.id)).strokes) ink.set(stroke.id, toDrawn(stroke));
    // Another reader may have finished first; everyone must share one list.
    const first = this.#ink.get(page.id);
    if (first) return first;
    this.#ink.set(page.id, ink);
    return ink;
  }

  /** Adds a page at the end. Showing it is up to the caller. */
  addPage(): void {
    const page = newPage(this.item, this.size, this.pages.at(-1) ?? null);
    this.#ink.set(page.id, new Map());
    this.pages.push(page);
    this.save([{ t: 'page.put', p: page }]);
  }

  addStroke(points: readonly InkPoint[], input: InputKind, brush: Brush): void {
    const page = this.page;
    const stroke: Stroke = {
      id: ulid(), page: page.id, layer: page.layers[0]!.id, input,
      tool: brush.tool, color: brush.color, size: brush.size, brushVersion: brush.brushVersion,
      seed: Math.floor(Math.random() * 2 ** 31), points: encodePoints(points),
    };
    // Saving comes before showing.
    this.save([{ t: 'stroke.add', s: stroke }]);
    const drawn = toDrawn(stroke);
    this.show([], [drawn]);
    this.#remember({ page: page.id, parts: [{ removed: null, added: [drawn] }] });
  }

  /** Nothing is saved until the eraser lifts, so a crash part way leaves the ink as it was. */
  erase(x: number, y: number, first: boolean): void {
    if (first || !this.#erasing) this.#erasing = { at: { x, y }, origin: new Map(), left: new Map() };
    const erasing = this.#erasing;
    const from = erasing.at, to = { x, y };
    erasing.at = to;
    const remove: Drawn[] = [], add: Drawn[] = [];
    for (const drawn of this.#ink.get(this.page.id)?.values() ?? []) {
      const left = eraseFrom(drawn.points, from, to, ERASER_REACH + drawn.stroke.size / 2);
      if (!left) continue;
      const origin = erasing.origin.get(drawn.stroke.id) ?? drawn;
      const parts = left.map((points) => toDrawn({ ...drawn.stroke, id: ulid(), points: encodePoints(points) }));
      for (const part of parts) erasing.origin.set(part.stroke.id, origin);
      const others = (erasing.left.get(origin.stroke.id) ?? []).filter((d) => d !== drawn);
      erasing.left.set(origin.stroke.id, [...others, ...parts]);
      erasing.origin.set(origin.stroke.id, origin);
      remove.push(drawn);
      add.push(...parts);
    }
    if (remove.length > 0) this.show(remove, add);
  }

  eraseEnd(): void {
    const erasing = this.#erasing;
    this.#erasing = null;
    if (!erasing || erasing.left.size === 0) return;
    const parts = [...erasing.left].map(([id, added]): Part => ({ removed: erasing.origin.get(id)!, added }));
    this.save(forward(parts));
    this.#remember({ page: this.page.id, parts });
  }

  /** The page the next undo or redo belongs to, so it can be shown first. */
  stepPage(direction: 'undo' | 'redo'): number {
    const step = (direction === 'undo' ? this.#past : this.#future).at(-1);
    return step ? this.pages.findIndex((p) => p.id === step.page) : -1;
  }

  undo(): void {
    if (this.#erasing) return;
    const step = this.#past.pop();
    if (!step) return;
    this.#future.push(step);
    this.save(backward(step.parts));
    this.show(step.parts.flatMap((p) => p.added), removedIn(step.parts));
  }

  redo(): void {
    if (this.#erasing) return;
    const step = this.#future.pop();
    if (!step) return;
    this.#past.push(step);
    this.save(forward(step.parts));
    this.show(removedIn(step.parts), step.parts.flatMap((p) => p.added));
  }

  #remember(step: Step): void {
    this.#past.push(step);
    if (this.#past.length > HISTORY) this.#past.shift();
    this.#future = [];
  }
}

const removedIn = (parts: readonly Part[]) => parts.flatMap((p) => (p.removed ? [p.removed] : []));

/** One operation for each line touched, so a clash over one line cannot undo work on another. */
function forward(parts: readonly Part[]): NewOp[] {
  return parts.flatMap(({ removed, added }): NewOp[] => {
    const add = added.map((d) => d.stroke);
    return removed ? [{ t: 'stroke.replace', remove: [removed.stroke.id], add }] : add.map((s) => ({ t: 'stroke.add', s }));
  });
}

/** Puts the original back under its own id, then takes away what stood in for it. */
function backward(parts: readonly Part[]): NewOp[] {
  return parts.flatMap(({ removed, added }): NewOp[] => [
    ...(removed ? [{ t: 'stroke.add' as const, s: removed.stroke }] : []),
    ...(added.length > 0 ? [{ t: 'stroke.replace' as const, remove: added.map((d) => d.stroke.id), add: [] }] : []),
  ]);
}
