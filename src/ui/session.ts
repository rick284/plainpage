import type { Brush } from '../ink/brush';
import { standIn, toDrawn, type Drawn } from '../ink/drawn';
import { eraseFrom } from '../ink/erase';
import { moved, type Change } from '../ink/select';
import { encodePoints } from '../model/codec';
import { ulid } from '../model/id';
import { newPage, sizeOf, type PageStyle } from '../model/make';
import { orderBetween } from '../model/order';
import type { Id, InkPoint, InputKind, Layer, Page, Stroke } from '../model/types';
import type { NewOp, Store } from '../store/store';

const HISTORY = 200;

/** One piece of a step: ink added, ink removed, or one line replaced by what stands in for it. */
interface Part { removed: Drawn | null; added: Drawn[] }
/** What happened to the list of pages, or to a page's settings. */
interface PagesChange { before: Page[]; after: Page[]; showBefore: Id; showAfter: Id }
interface Step { page: Id; parts: Part[]; pages: PagesChange | null; forward: NewOp[]; back: NewOp[] }
interface Spot { x: number; y: number }

export type EraseKind = 'part' | 'line';

export interface SessionEvents {
  /** Ink on the page being shown has changed. */
  ink(remove: readonly Drawn[], add: readonly Drawn[]): void;
  /** The pages, or a page's settings, have changed. */
  pages(): void;
}

/** One open document: its pages, their ink, and undo. Knows nothing about the screen. */
export class DocumentSession {
  events: SessionEvents = { ink() {}, pages() {} };
  index = 0;
  /** Made just now, so there is nothing in it to read. */
  isNew = false;
  readonly #ink = new Map<Id, Map<Id, Drawn>>();
  readonly #layer = new Map<Id, Id>();
  #past: Step[] = [];
  #future: Step[] = [];
  /** Goes up with every change made here, so a merge can tell that something moved under it. */
  #changes = 0;
  #merges = 0;
  #erasing: { at: Spot; origin: Map<Id, Drawn>; left: Map<Id, Drawn[]> } | null = null;

  constructor(
    private readonly store: Store,
    private readonly save: (ops: NewOp[]) => void,
    readonly item: Id,
    public pages: Page[],
    private readonly size: PageStyle,
  ) {}

  static async open(
    store: Store, save: (ops: NewOp[]) => void, item: Id, size: PageStyle,
  ): Promise<DocumentSession> {
    const session = new DocumentSession(store, save, item, await store.pages(item), size);
    if (session.pages.length === 0) {
      // A new document's first page is not a step: undoing it would leave nothing to write on.
      const page = newPage(item, size, null);
      session.#ink.set(page.id, new Map());
      session.pages = [page];
      session.isNew = true;
      save([{ t: 'page.put', p: page }]);
    }
    return session;
  }

  get page(): Page { return this.pages[this.index]!; }
  /** Another device has changed this document since it was opened. */
  get merged(): boolean { return this.#merges > 0; }
  get canUndo(): boolean { return this.#past.length > 0; }
  get canRedo(): boolean { return this.#future.length > 0; }
  indexOf(page: Id): number { return this.pages.findIndex((p) => p.id === page); }

  /** Ink on a page. Read from storage once, then kept, so it always includes changes still being saved. */
  async ink(page: Page = this.page): Promise<Map<Id, Drawn>> {
    const known = this.#ink.get(page.id);
    if (known) return known;
    let ink: Map<Id, Drawn>, merges: number;
    do {
      merges = this.#merges;
      ink = await this.#read(page);
    } while (merges !== this.#merges);
    // Another reader may have finished first; everyone must share one list.
    const first = this.#ink.get(page.id);
    if (first) return first;
    this.#ink.set(page.id, ink);
    return ink;
  }

  /** Ink for a thumbnail. Not kept, so looking through a long notebook does not fill the memory. */
  async glance(page: Page): Promise<Map<Id, Drawn>> {
    return this.#ink.get(page.id) ?? this.#read(page);
  }

  async #read(page: Page): Promise<Map<Id, Drawn>> {
    return new Map((await this.store.content(page.id)).strokes.map((s) => [s.id, toDrawn(s)]));
  }

  /**
   * Brings in what another device changed, read from storage. `touched` names pages, or '*' for all.
   * `saved` waits for this device's own changes to be stored. Returns false if it was not `free` to
   * change the screen, and must be asked again.
   */
  async merge(touched: ReadonlySet<Id>, saved: () => Promise<void>, free: () => boolean): Promise<boolean> {
    this.#merges++;
    for (;;) {
      await saved();
      const before = this.#changes;
      const pages = await this.store.pages(this.item);
      const inks = await Promise.all([...this.#ink.keys()].filter((id) => touched.has('*') || touched.has(id))
        .map(async (id) => [id, (await this.store.content(id)).strokes] as const));
      if (!free() || this.#erasing) return false;
      // Written on while this was reading. Read again, or the newest ink would vanish from view.
      if (before !== this.#changes) continue;
      this.#takeIn(pages, inks);
      return true;
    }
  }

  #takeIn(stored: Page[], inks: readonly (readonly [Id, Stroke[]])[]): void {
    const inkChanged = new Set<Id>();
    for (const [id, strokes] of inks) {
      const now = this.#ink.get(id)!, kept = new Set(strokes.map((s) => s.id));
      const remove = [...now.values()].filter((d) => !kept.has(d.stroke.id));
      const add = strokes.filter((s) => !now.has(s.id)).map((s) => toDrawn(s));
      if (remove.length + add.length === 0) continue;
      inkChanged.add(id);
      this.#swap(id, remove, add);
    }
    if (stored.length === 0) {
      // Each device deleted what the other left. There must be something to write on.
      const page = newPage(this.item, this.size, null);
      this.#ink.set(page.id, new Map());
      this.#changes++;
      this.save([{ t: 'page.put', p: page }]);
      stored = [page];
    }
    const old = new Map(this.pages.map((p) => [p.id, p]));
    // A page that has not changed keeps its object, and so its thumbnail.
    const pages = stored.map((p) => { const was = old.get(p.id); return was && !inkChanged.has(p.id) && samePage(was, p) ? was : p; });
    if (pages.length === this.pages.length && pages.every((p, i) => p === this.pages[i])) return;
    const show = this.pages.slice(0, this.index + 1).findLast((p) => pages.some((q) => q.id === p.id)) ?? pages[0]!;
    this.#show(pages, show.id);
  }

  // Layers

  /** The layer new ink goes on: the one chosen, or the top one. */
  get layer(): Layer {
    const { id, layers } = this.page;
    return layers.find((l) => l.id === this.#layer.get(id)) ?? layers.findLast((l) => l.visible) ?? layers.at(-1)!;
  }

  /** Choosing a hidden layer shows it, so writing never disappears as it is made. */
  chooseLayer(id: Id): void {
    this.#layer.set(this.page.id, id);
    if (this.layer.visible) this.events.pages();
    else this.setPage('layers', this.page.layers.map((l) => (l.id === id ? { ...l, visible: true } : l)));
  }

  addLayer(): void {
    const names = new Set(this.page.layers.map((l) => l.name));
    let n = this.page.layers.length + 1;
    while (names.has(`Layer ${n}`)) n++;
    const layer: Layer = { id: ulid(), name: `Layer ${n}`, visible: true };
    this.#layer.set(this.page.id, layer.id);
    this.setPage('layers', [...this.page.layers, layer]);
  }

  /** Hiding the layer being written on moves the pen to another. The last visible layer stays. */
  toggleLayer(id: Id): void {
    const layers = this.page.layers.map((l) => (l.id === id ? { ...l, visible: !l.visible } : l));
    if (!layers.some((l) => l.visible)) return;
    if (this.layer.id === id) this.#layer.delete(this.page.id);
    this.setPage('layers', layers);
  }

  /** Takes the layer and its ink away together, as one step. */
  removeLayer(id: Id): void {
    const { layers } = this.page;
    if (layers.length < 2) return;
    const lowest = layers[0]!.id === id;
    // Ink whose own layer is missing shows on the lowest layer, so it goes with that one.
    const gone = this.#onPage().filter((d) => d.stroke.layer === id || (lowest && !layers.some((l) => l.id === d.stroke.layer)));
    const left = layers.filter((l) => l.id !== id);
    if (!left.some((l) => l.visible)) left[left.length - 1] = { ...left.at(-1)!, visible: true };
    this.#layer.delete(this.page.id);
    this.#do(gone.map((removed) => ({ removed, added: [] })), this.#changed('layers', left));
  }

  // Pages

  setPage<K extends keyof Page>(field: K, value: Page[K]): void {
    this.#do([], this.#changed(field, value));
  }

  #changed<K extends keyof Page>(field: K, value: Page[K]) {
    const page = this.page, old = page[field];
    return {
      after: this.pages.map((p) => (p === page ? { ...p, [field]: value } : p)), show: page.id,
      forward: [{ t: 'page.set', id: page.id, field, value }] as NewOp[],
      back: [{ t: 'page.set', id: page.id, field, value: old }] as NewOp[],
    };
  }

  /** Adds a page at the end, in the same size and paper as the one before it. A lengthened page is not copied at its new length. */
  addPage(): void {
    const last = this.pages.at(-1)!;
    const { width, height, paper } = last;
    const page = newPage(this.item, { width, height: sizeOf(last)?.height ?? height, paper }, last);
    this.#ink.set(page.id, new Map());
    this.#do([], { after: [...this.pages, page], show: page.id, forward: [{ t: 'page.put', p: page }], back: [{ t: 'page.remove', id: page.id }] });
  }

  async duplicatePages(ids: ReadonlySet<Id>): Promise<void> {
    const after: Page[] = [], forward: NewOp[] = [], back: NewOp[] = [];
    let show = this.page.id;
    const copies = new Map<Id, Drawn[]>();
    for (const page of this.pages) if (ids.has(page.id)) copies.set(page.id, [...(await this.ink(page)).values()]);
    for (const [i, page] of this.pages.entries()) {
      after.push(page);
      const ink = copies.get(page.id);
      if (!ink) continue;
      const copy: Page = { ...page, id: ulid(), order: orderBetween(page.order, this.pages[i + 1]?.order ?? null) };
      const drawn = ink.sort((a, b) => (a.stroke.id < b.stroke.id ? -1 : 1)).map((d): Drawn => ({ ...d, stroke: { ...d.stroke, id: ulid(), page: copy.id } }));
      this.#ink.set(copy.id, byId(drawn));
      after.push(copy);
      show = copy.id;
      forward.push({ t: 'page.put', p: copy }, ...drawn.map((d): NewOp => ({ t: 'stroke.add', s: d.stroke })));
      back.push({ t: 'page.remove', id: copy.id });
    }
    this.#do([], { after, show, forward, back });
  }

  /** At least one page always stays. */
  removePages(ids: ReadonlySet<Id>): void {
    const gone = this.pages.filter((p) => ids.has(p.id));
    this.#take(gone, gone.map((p) => ({ t: 'page.remove', id: p.id })),
      // Saying the page exists again is news to the deletion, so it and all its ink come back.
      gone.map((p) => ({ t: 'page.put', p })));
  }

  async movePagesTo(item: Id, ids: ReadonlySet<Id>): Promise<void> {
    let order = (await this.store.pages(item)).at(-1)?.order ?? null;
    const gone = this.pages.filter((p) => ids.has(p.id));
    const forward = gone.flatMap((p): NewOp[] => {
      order = orderBetween(order, null);
      return [{ t: 'page.set', id: p.id, field: 'item', value: item }, { t: 'page.set', id: p.id, field: 'order', value: order }];
    });
    this.#take(gone, forward, gone.flatMap((p): NewOp[] => [
      { t: 'page.set', id: p.id, field: 'item', value: this.item }, { t: 'page.set', id: p.id, field: 'order', value: p.order },
    ]));
  }

  #take(gone: readonly Page[], forward: NewOp[], back: NewOp[]): void {
    const after = this.pages.filter((p) => !gone.includes(p));
    if (gone.length === 0 || after.length === 0) return;
    // Show the same page if it is staying, or else the nearest one before it.
    const show = this.pages.slice(0, this.index + 1).findLast((p) => after.includes(p)) ?? after[0]!;
    this.#do([], { after, show: show.id, forward, back });
  }

  /** Puts one page before another, or at the end. */
  reorder(id: Id, before: Id | null): void {
    const page = this.pages.find((p) => p.id === id);
    if (!page || id === before) return;
    const rest = this.pages.filter((p) => p !== page);
    const at = before === null ? rest.length : rest.findIndex((p) => p.id === before);
    if (at < 0 || this.pages.indexOf(page) === at) return;
    const low = rest[at - 1]?.order ?? null, high = rest[at]?.order ?? null;
    let after = rest.toSpliced(at, 0, page);
    if (low === null || high === null || low < high) {
      after[at] = { ...page, order: orderBetween(low, high) };
    } else {
      // Two devices can give neighbours the same key. Numbering them all afresh makes room.
      let key: string | null = null;
      after = after.map((p) => ({ ...p, order: (key = orderBetween(key, null)) }));
    }
    const old = new Map(this.pages.map((p) => [p.id, p.order]));
    const changed = after.filter((p) => old.get(p.id) !== p.order);
    const ops = (order: (p: Page) => string) => changed.map((p): NewOp => ({ t: 'page.set', id: p.id, field: 'order', value: order(p) }));
    this.#do([], { after, show: this.page.id, forward: ops((p) => p.order), back: ops((p) => old.get(p.id)!) });
  }

  // Ink

  addStroke(points: readonly InkPoint[], input: InputKind, brush: Brush): void {
    const page = this.page;
    this.#do([{
      removed: null,
      added: [toDrawn({
        id: ulid(), page: page.id, layer: this.layer.id, input,
        tool: brush.tool, color: brush.color, size: brush.size, brushVersion: brush.brushVersion,
        seed: Math.floor(Math.random() * 2 ** 31), points: encodePoints(points),
      })],
    }]);
  }

  /** Nothing is saved until the eraser lifts, so a crash part way leaves the ink as it was. */
  erase(x: number, y: number, first: boolean, kind: EraseKind, reach: number): void {
    if (first || !this.#erasing) this.#erasing = { at: { x, y }, origin: new Map(), left: new Map() };
    const erasing = this.#erasing;
    const from = erasing.at, to = { x, y };
    erasing.at = to;
    this.#changes++;
    const remove: Drawn[] = [], add: Drawn[] = [];
    for (const drawn of this.visible()) {
      const left = eraseFrom(drawn.points, from, to, reach + drawn.stroke.size / 2);
      if (!left) continue;
      const origin = erasing.origin.get(drawn.stroke.id) ?? drawn;
      const parts = kind === 'line' ? [] : left.map((points) => standIn(drawn, points));
      for (const part of parts) erasing.origin.set(part.stroke.id, origin);
      const others = (erasing.left.get(origin.stroke.id) ?? []).filter((d) => d !== drawn);
      erasing.left.set(origin.stroke.id, [...others, ...parts]);
      erasing.origin.set(origin.stroke.id, origin);
      remove.push(drawn);
      add.push(...parts);
    }
    if (remove.length > 0) this.#swap(this.page.id, remove, add);
  }

  /** Nothing was saved yet, so this only puts the ink back on screen. */
  eraseDrop(): void {
    const erasing = this.#erasing;
    this.#erasing = null;
    if (!erasing || erasing.left.size === 0) return;
    this.#swap(this.page.id, [...erasing.left.values()].flat(), [...erasing.left.keys()].map((id) => erasing.origin.get(id)!));
  }

  eraseEnd(): void {
    const erasing = this.#erasing;
    this.#erasing = null;
    if (!erasing || erasing.left.size === 0) return;
    // Already on screen, so it only needs saving and remembering.
    this.#remember(this.#step([...erasing.left].map(([id, added]) => ({ removed: erasing.origin.get(id)!, added }))));
  }

  /** Ink that can be seen, and so can be rubbed out or circled. */
  visible(): Drawn[] {
    const hidden = new Set(this.page.layers.filter((l) => !l.visible).map((l) => l.id));
    // Ink whose layer is missing shows on the lowest layer, so it hides with that one.
    const lowest = this.page.layers[0]!, known = new Set(this.page.layers.map((l) => l.id));
    return this.#onPage().filter((d) => !hidden.has(known.has(d.stroke.layer) ? d.stroke.layer : lowest.id));
  }

  #onPage(): Drawn[] { return [...(this.#ink.get(this.page.id)?.values() ?? [])]; }

  remove(ink: readonly Drawn[]): void {
    if (ink.length > 0) this.#do(ink.map((removed) => ({ removed, added: [] })));
  }

  /** Moves, resizes or turns ink. Returns what stands in for it. */
  transform(ink: readonly Drawn[], change: Change): Drawn[] {
    return this.#replace(ink, (d) => standIn(d, moved(d.points, change), { size: d.stroke.size * change.scale }));
  }

  recolour(ink: readonly Drawn[], color: string): Drawn[] {
    return this.#replace(ink, (d) => standIn(d, d.points, { color }));
  }

  #replace(ink: readonly Drawn[], make: (d: Drawn) => Drawn): Drawn[] {
    const parts = ink.map((removed) => ({ removed, added: [make(removed)] }));
    this.#do(parts);
    return parts.map((p) => p.added[0]!);
  }

  /** Adds copies of ink to this page, on the layer being written on. */
  paste(ink: readonly Drawn[], dx: number, dy: number): Drawn[] {
    const page = this.page.id, layer = this.layer.id;
    const change: Change = { cx: 0, cy: 0, scale: 1, angle: 0, dx, dy };
    const added = ink.map((d) => copyTo(d, page, layer, moved(d.points, change)));
    this.#do(added.map((d) => ({ removed: null, added: [d] })));
    return added;
  }

  /** Takes ink off this page and puts it on another, as one step. */
  async moveInk(ink: readonly Drawn[], to: Page): Promise<void> {
    const target = await this.ink(to);
    const layer = to.layers.findLast((l) => l.visible) ?? to.layers[0]!;
    const added = ink.map((d) => copyTo(d, to.id, layer.id, d.points));
    const step = this.#step(ink.map((removed) => ({ removed, added: [] })));
    step.forward.push(...added.map((d): NewOp => ({ t: 'stroke.add', s: d.stroke })));
    step.back.push({ t: 'stroke.replace', remove: added.map((d) => d.stroke.id), add: [] });
    this.#elsewhere.set(step, { page: to.id, added });
    this.#remember(step);
    for (const d of added) target.set(d.stroke.id, d);
    this.#swap(this.page.id, ink, []);
  }

  /** Ink a step put on a page other than its own. */
  readonly #elsewhere = new WeakMap<Step, { page: Id; added: Drawn[] }>();

  // Undo

  /** The page the next undo or redo changes ink on, so it can be shown first. */
  stepPage(direction: 'undo' | 'redo'): number {
    const step = (direction === 'undo' ? this.#past : this.#future).at(-1);
    return step ? this.indexOf(step.page) : -1;
  }

  undo(): void {
    const step = this.#erasing ? undefined : this.#past.pop();
    if (!step) return;
    this.#future.push(step);
    this.#changes++;
    this.save(step.back);
    const other = this.#elsewhere.get(step);
    for (const d of other?.added ?? []) this.#ink.get(other!.page)?.delete(d.stroke.id);
    if (step.pages) this.#show(step.pages.before, step.pages.showBefore);
    this.#swap(step.page, step.parts.flatMap((p) => p.added), removedIn(step.parts));
  }

  redo(): void {
    const step = this.#erasing ? undefined : this.#future.pop();
    if (!step) return;
    this.#past.push(step);
    this.#changes++;
    this.save(step.forward);
    const other = this.#elsewhere.get(step);
    for (const d of other?.added ?? []) this.#ink.get(other!.page)?.set(d.stroke.id, d);
    this.#swap(step.page, removedIn(step.parts), step.parts.flatMap((p) => p.added));
    if (step.pages) this.#show(step.pages.after, step.pages.showAfter);
  }

  #step(parts: Part[], pages?: { after: Page[]; show: Id; forward: NewOp[]; back: NewOp[] }): Step {
    return {
      page: this.page.id, parts,
      pages: pages ? { before: this.pages, after: pages.after, showBefore: this.page.id, showAfter: pages.show } : null,
      forward: [...(pages?.forward ?? []), ...forward(parts)], back: [...(pages?.back ?? []), ...backward(parts)],
    };
  }

  #do(parts: Part[], pages?: { after: Page[]; show: Id; forward: NewOp[]; back: NewOp[] }): void {
    const step = this.#step(parts, pages);
    // Saving comes before showing.
    this.#remember(step);
    if (parts.length > 0) this.#swap(step.page, removedIn(parts), parts.flatMap((p) => p.added));
    if (step.pages) this.#show(step.pages.after, step.pages.showAfter);
  }

  #remember(step: Step): void {
    this.#changes++;
    this.save(step.forward);
    this.#past.push(step);
    if (this.#past.length > HISTORY) this.#past.shift();
    this.#future = [];
  }

  #swap(page: Id, remove: readonly Drawn[], add: readonly Drawn[]): void {
    const ink = this.#ink.get(page);
    for (const d of remove) ink?.delete(d.stroke.id);
    for (const d of add) ink?.set(d.stroke.id, d);
    if (page === this.page.id && remove.length + add.length > 0) this.events.ink(remove, add);
  }

  #show(pages: Page[], show: Id): void {
    this.pages = pages;
    this.index = Math.max(0, this.indexOf(show));
    this.events.pages();
  }
}

const byId = (ink: readonly Drawn[]) => new Map(ink.map((d) => [d.stroke.id, d]));
const plainPage = (page: Page) => JSON.stringify(Object.entries({ ...page, changedAt: 0 }).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)));
const samePage = (a: Page, b: Page) => plainPage(a) === plainPage(b);
const removedIn = (parts: readonly Part[]) => parts.flatMap((p) => (p.removed ? [p.removed] : []));

function copyTo(from: Drawn, page: Id, layer: Id, points: InkPoint[]): Drawn {
  const { anchor: _, ...stroke } = from.stroke;
  return toDrawn({ ...stroke, id: ulid(), page, layer, points: encodePoints(points) } satisfies Stroke);
}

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
