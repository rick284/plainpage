import type { Brush } from '../ink/brush';
import { isInk, standIn, toDrawn, type Drawn } from '../ink/drawn';
import { cropped, movedPicture, pictured } from '../ink/pictures';
import { eraseFrom } from '../ink/erase';
import { moved, type Change } from '../ink/select';
import { arranged, nextTo, onTopOf, overAll, stacked, withPlace, type Arrange } from '../ink/stack';
import { encodePoints } from '../model/codec';
import { ulid } from '../model/id';
import { bareHeight, bareWidth, newPage, sizeOf, type PageStyle } from '../model/make';
import { orderBetween } from '../model/order';
import { onward } from '../model/planner';
import type { StoredBlock } from '../model/reduce';
import type { Block, Id, InkPoint, InputKind, Layer, Page, Placed, Reading, Rect, Seen, Space, Stroke } from '../model/types';
import type { NewOp, PageContent, Store } from '../store/store';
import { beside, placed, tied } from '../text/anchor';
import { sameBlock, settled, sortBlocks } from '../text/blocks';
import { layoutText, topBelow, startOf, usualTop, type TextLayout } from '../text/layout';

const HISTORY = 200;

/** One piece of a step: ink added, ink removed, or one line replaced by what stands in for it. */
interface Part { removed: Drawn | null; added: Drawn[] }
/** What happened to the list of pages, or to a page's settings. */
interface PagesChange { before: Page[]; after: Page[]; showBefore: Id; showAfter: Id }
interface TextChange { before: readonly StoredBlock[]; after: readonly StoredBlock[] }
interface Step { page: Id; parts: Part[]; pages: PagesChange | null; text: TextChange | null; /** Ink moved on other pages by the same step. */ also?: { page: Id; parts: Part[] }[]; forward: NewOp[]; back: NewOp[] }
interface Spot { x: number; y: number }

export type EraseKind = 'part' | 'line';

export interface SessionEvents {
  /** Ink on the page being shown has changed. */
  ink(remove: readonly Drawn[], add: readonly Drawn[]): void;
  /** The pages, a page's settings or its words have changed. */
  pages(): void;
}

/** One open document: its pages, their ink, and undo. Knows nothing about the screen. */
export class DocumentSession {
  events: SessionEvents = { ink() {}, pages() {} };
  index = 0;
  /** Made just now, so there is nothing in it to read. */
  isNew = false;
  readonly #ink = new Map<Id, Map<Id, Drawn>>();
  readonly #text = new Map<Id, readonly StoredBlock[]>();
  /** What had been heard of when each page's words were read. Sent with every change to them. */
  readonly #seen = new Map<Id, Seen>();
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
      session.#blank(page.id);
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
    let content: PageContent, merges: number;
    do {
      merges = this.#merges;
      content = await this.store.content(page.id);
    } while (merges !== this.#merges);
    // Another reader may have finished first; everyone must share one list.
    const first = this.#ink.get(page.id);
    if (first) return first;
    this.#text.set(page.id, sortBlocks(content.blocks));
    this.#seen.set(page.id, content.seen);
    const text = this.layout(this.pages.find((p) => p.id === page.id) ?? page);
    const ink = byId([...content.placed.map(pictured), ...content.strokes.map((s) => placed(s, text))]);
    this.#ink.set(page.id, ink);
    return ink;
  }

  /** A page for its thumbnail. Not kept, so looking through a long notebook does not fill the memory. */
  async glance(page: Page): Promise<{ ink: Iterable<Drawn>; text: TextLayout | null }> {
    const known = this.#ink.get(page.id);
    return known ? { ink: known.values(), text: this.layout(page) } : lookAt(page, await this.store.content(page.id));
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
        .map(async (id) => [id, await this.store.content(id)] as const));
      if (!free() || this.#erasing) return false;
      // Written on while this was reading. Read again, or the newest ink would vanish from view.
      if (before !== this.#changes) continue;
      this.#takeIn(pages, inks);
      return true;
    }
  }

  #takeIn(stored: Page[], inks: readonly (readonly [Id, PageContent])[]): void {
    const inkChanged = new Set<Id>();
    for (const [id, { strokes, blocks, placed: pictures, seen }] of inks) {
      this.#seen.set(id, seen);
      const words = sortBlocks(blocks);
      if (!sameText(words, this.#text.get(id) ?? [])) {
        inkChanged.add(id);
        this.#setText(id, words);
      }
      const now = this.#ink.get(id)!, kept = new Set([...strokes, ...pictures].map((s) => s.id));
      // A picture keeps its id when it is moved.
      const changed = pictures.filter((o) => !samePicture(o, now.get(o.id)?.picture)), old = new Set(changed.map((o) => o.id));
      const remove = [...now.values()].filter((d) => !kept.has(d.stroke.id) || old.has(d.stroke.id));
      const add = [...changed.map(pictured), ...strokes.filter((s) => !now.has(s.id)).map((s) => toDrawn(s))];
      if (remove.length + add.length === 0) continue;
      inkChanged.add(id);
      this.#swap(id, remove, add);
    }
    if (stored.length === 0) {
      // Each device deleted what the other left. There must be something to write on.
      const page = newPage(this.item, this.size, null);
      this.#blank(page.id);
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

  /** Changes settings of several pages as one step. */
  setPages(changes: ReadonlyMap<Id, Partial<Page>>): void {
    const ops = (from: (p: Page, field: keyof Page) => unknown) => this.pages.flatMap((p) => Object.keys(changes.get(p.id) ?? {}).map((f): NewOp => ({ t: 'page.set', id: p.id, field: f, value: from(p, f as keyof Page) })));
    const forward = ops((p, f) => changes.get(p.id)![f]);
    if (forward.length === 0) return;
    this.#do([], { after: this.pages.map((p) => ({ ...p, ...changes.get(p.id) })), show: this.page.id, forward, back: ops((p, f) => p[f]) });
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
    const width = bareWidth(last), used = new Set(this.pages.map((p) => p.paper));
    // A planner with dates goes on to the next that this note has no page for.
    let paper = onward(last.paper);
    while (paper !== last.paper && used.has(paper)) paper = onward(paper);
    const page = newPage(this.item, { width, height: sizeOf(last)?.height ?? bareHeight(last), paper }, last);
    this.#blank(page.id);
    this.#do([], { after: [...this.pages, page], show: page.id, forward: [{ t: 'page.put', p: page }], back: [{ t: 'page.remove', id: page.id }] });
  }

  /** An empty page like this one, before or after it. */
  addBeside(before: boolean): void {
    const { page } = this, style = { width: bareWidth(page), height: sizeOf(page)?.height ?? bareHeight(page), paper: page.background ? 'plain' : page.paper };
    this.insertPages((low, high) => [{ ...newPage(this.item, style, page), order: orderBetween(low, high) }], before);
  }

  /** How much of a page's added margins could be taken away again without anything on it being lost. */
  async spare(page: Page): Promise<Space> {
    const { space = NO_SPACE } = page, all = [...(await this.ink(page)).values()].map((d) => d.bounds);
    // A line that begins at the edge of the page hangs over it a little. That much does not count.
    const least = (most: number, gaps: number[]) => { const gap = Math.floor(Math.min(most, ...gaps)); return most - gap <= OVERHANG ? most : Math.max(0, gap); };
    return {
      left: least(space.left, all.map((b) => b.x0)), top: least(space.top, all.map((b) => b.y0)),
      right: least(space.right, all.map((b) => page.width - b.x1)), bottom: least(space.bottom, all.map((b) => page.height - b.y1)),
    };
  }

  /** Gives pages blank margins, as one step. Everything on them moves along. Returns how many had to keep more than was asked. */
  async setSpace(ids: ReadonlySet<Id>, to: Space): Promise<number> {
    const moves: { page: Page; next: Page; parts: Part[] }[] = [], sides = ['left', 'top', 'right', 'bottom'] as const;
    let kept = 0;
    // All read first, so that nothing can be drawn between looking and moving.
    for (const page of this.pages) if (ids.has(page.id)) await this.ink(page);
    for (const page of this.pages.filter((p) => ids.has(p.id))) {
      const ink = [...(await this.ink(page)).values()], was = page.space ?? NO_SPACE, spare = await this.spare(page), space = { ...NO_SPACE };
      for (const side of sides) space[side] = Math.max(to[side], was[side] - spare[side]);
      if (sides.some((side) => space[side] !== to[side])) kept++;
      if (sides.every((side) => space[side] === was[side])) continue;
      const dx = space.left - was.left, dy = space.top - was.top;
      const next: Page = {
        ...page, space, width: bareWidth(page) + space.left + space.right, height: bareHeight(page) + space.top + space.bottom,
        ...(page.textTop === undefined ? {} : { textTop: page.textTop + dy }),
      };
      const text = this.layout(next), change: Change = { cx: 0, cy: 0, scale: 1, angle: 0, dx, dy };
      const parts = dx === 0 && dy === 0 ? [] : ink.map((d): Part => ({
        removed: d, added: [d.picture ? pictured(movedPicture(d.picture, change)) : tiedAs(d, standIn(d, moved(d.points, change)), text)],
      }));
      moves.push({ page, next, parts });
    }
    // Another device may have changed a page since. Nothing is done to that one.
    const still = moves.filter((m) => this.pages.includes(m.page)), next = new Map(still.map((m) => [m.page.id, m.next]));
    if (still.length === 0) return kept;
    const ops = (from: (m: (typeof still)[number]) => Page) => still.flatMap((m) => (['space', 'width', 'height', 'textTop'] as const)
      .filter((f) => m.next[f] !== m.page[f]).map((field): NewOp => ({ t: 'page.set', id: m.page.id, field, value: from(m)[field] })));
    const here = still.find((m) => m.page.id === this.page.id), also = still.filter((m) => m !== here && m.parts.length > 0).map((m) => ({ page: m.page.id, parts: m.parts }));
    const step = this.#step(here?.parts ?? [], { after: this.pages.map((p) => next.get(p.id) ?? p), show: this.page.id, forward: ops((m) => m.next), back: ops((m) => m.page) });
    step.also = also;
    for (const { parts } of also) { step.forward.push(...forward(parts)); step.back.push(...backward(parts)); }
    this.#remember(step);
    this.#play(step, 'after');
    return kept;
  }

  /** Puts pages in beside the one being shown. `make` is told the places they go between. */
  insertPages(make: (after: string | null, before: string | null) => Page[], before: boolean, words: readonly Block[] = []): void {
    const at = this.index + (before ? 0 : 1), low = this.pages[at - 1]?.order ?? null, high = this.pages[at]?.order ?? null;
    // Two devices can give neighbours the same key. Then there is no room between them, and all are numbered afresh.
    const room = low === null || high === null || low < high;
    let pages = make(room ? low : null, room ? high : null), after = this.pages.toSpliced(at, 0, ...pages);
    if (!room) {
      let key: string | null = null;
      after = after.map((p) => ({ ...p, order: (key = orderBetween(key, null)) }));
      pages = after.slice(at, at + pages.length);
    }
    if (pages.length === 0) return;
    for (const p of pages) { this.#blank(p.id); this.#text.set(p.id, sortBlocks(words.filter((b) => b.page === p.id))); }
    const old = new Map(this.pages.map((p) => [p.id, p.order])), moved = after.filter((p) => old.has(p.id) && old.get(p.id) !== p.order);
    const orders = (order: (p: Page) => string) => moved.map((p): NewOp => ({ t: 'page.set', id: p.id, field: 'order', value: order(p) }));
    this.#do([], {
      after, show: pages[0]!.id,
      forward: [...pages.map((p): NewOp => ({ t: 'page.put', p })), ...words.map((b): NewOp => ({ t: 'block.put', b })), ...orders((p) => p.order)],
      back: [...pages.map((p): NewOp => ({ t: 'page.remove', id: p.id })), ...orders((p) => old.get(p.id)!)],
    });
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
      const words = this.#text.get(page.id) ?? [], names = new Map(words.map((b) => [b.id, ulid()]));
      const blocks = words.map(({ conflictWith: _, ...b }): Block => ({ ...b, id: names.get(b.id)!, page: copy.id }));
      const drawn = ink.sort((a, b) => (a.stroke.id < b.stroke.id ? -1 : 1)).map((d): Drawn => {
        if (d.picture) return pictured({ ...d.picture, id: ulid(), page: copy.id });
        const { anchor, ...stroke } = d.stroke, block = anchor && names.get(anchor.block);
        return { ...d, stroke: { ...stroke, id: ulid(), page: copy.id, ...(block ? { anchor: { ...anchor, block } } : {}) } };
      });
      this.#blank(copy.id);
      this.#text.set(copy.id, sortBlocks(blocks));
      this.#ink.set(copy.id, byId(drawn));
      after.push(copy);
      show = copy.id;
      forward.push({ t: 'page.put', p: copy }, ...blocks.map((b): NewOp => ({ t: 'block.put', b })), ...drawn.map(adding));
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

  // Words

  /** Paragraphs on a page, in order. Known once its ink has been read. */
  text(page: Page = this.page): readonly StoredBlock[] { return this.#text.get(page.id) ?? NO_WORDS; }
  layout(page: Page = this.page): TextLayout | null { return layoutText(page, this.text(page)); }

  /** Where the first words on this page would go: at the top, or below ink already there. */
  get textStart(): number {
    const { page } = this;
    if (page.textTop !== undefined) return startOf(page);
    const ink = this.#onPage();
    return this.text().length > 0 ? usualTop(page) : topBelow(page, ink.length > 0 ? Math.max(...ink.map((d) => d.bounds.y1)) : null);
  }

  /** Turns both versions of a clash into ordinary paragraphs, before either is typed in. Undo never takes one away. */
  settleClashes(): void {
    const { page } = this, was = this.text();
    if (!was.some((b) => b.conflictWith)) return;
    const now = settled(page.id, was);
    this.#changes++;
    this.#send(now.map((b) => ({ t: 'block.put', b })), page.id);
    this.#setText(page.id, now);
    this.events.pages();
  }

  /** Saves the words on this page as they now stand. `start` is where the first line goes. Settle clashes before reading them to change. Returns false when nothing had changed. */
  setText(next: readonly Block[], start = this.textStart): boolean {
    const { page } = this, before = this.text(), old = new Map(before.map((b) => [b.id, b])), now = new Map(next.map((b) => [b.id, b]));
    const puts = next.filter((b) => { const was = old.get(b.id); return !was || !sameBlock(was, b); });
    const gone = before.filter((b) => !now.has(b.id));
    if (puts.length + gone.length === 0) return false;
    const after = sortBlocks(next).map((b) => (puts.includes(b) ? b : old.get(b.id)!));

    const fields: Partial<Page> = {};
    if (start !== (page.textTop ?? usualTop(page))) fields.textTop = start;
    // The page grows to hold what is typed.
    const height = heightFor({ ...page, ...fields }, after);
    if (height > page.height) fields.height = height;

    // Ink beside a deleted paragraph stays where it is now, not where it was first written.
    const lost = new Set(gone.map((b) => b.id));
    const parts = this.#onPage().filter((d) => d.shift && d.stroke.anchor && lost.has(d.stroke.anchor.block))
      .map((d): Part => ({ removed: d, added: [tied(standIn(d, d.points), null)] }));

    const set = (from: Partial<Page>) => Object.keys(fields).map((field): NewOp => ({ t: 'page.set', id: page.id, field, value: from[field as keyof Page] }));
    const step = this.#step(parts, Object.keys(fields).length === 0 ? undefined : {
      after: this.pages.map((p) => (p === page ? { ...p, ...fields } : p)), show: page.id, forward: set(fields), back: set(page),
    });
    step.text = { before, after };
    step.forward.push(...puts.map((b): NewOp => ({ t: 'block.put', b })), ...gone.map((b): NewOp => ({ t: 'block.remove', id: b.id })));
    step.back.push(...puts.map((b): NewOp => { const was = old.get(b.id); return was ? { t: 'block.put', b: was } : { t: 'block.remove', id: b.id }; }),
      ...gone.map((b): NewOp => ({ t: 'block.put', b })));
    this.#remember(step);
    this.#play(step, 'after');
    return true;
  }

  toggleTick(id: Id): void {
    const at = this.text().findIndex((b) => b.id === id);
    this.settleClashes();
    this.setText(this.text().map((b, i) => {
      if (i !== at) return b;
      const { checked, ...rest } = b;
      return checked ? rest : { ...rest, checked: true };
    }));
  }

  /** Not a step: undo should not quietly forget what was checked by eye. */
  setReading(id: Id, reading: Reading): void {
    const add = (list: Page[]) => list.map((p) => (p.id === id ? { ...p, reading } : p));
    this.#changes++;
    this.save([{ t: 'page.set', id, field: 'reading', value: reading }]);
    for (const { pages } of [...this.#past, ...this.#future]) if (pages) Object.assign(pages, { before: add(pages.before), after: add(pages.after) });
    this.pages = add(this.pages);
    this.events.pages();
  }

  #blank(page: Id): void {
    this.#ink.set(page, new Map());
    this.#text.set(page, NO_WORDS);
    this.#seen.set(page, {});
  }

  #setText(page: Id, words: readonly StoredBlock[]): void {
    this.#text.set(page, words);
    this.#reflow(page);
  }

  /** Moves ink to stay beside its words. */
  #reflow(id: Id): void {
    const page = this.pages.find((p) => p.id === id), ink = this.#ink.get(id);
    if (!page || !ink) return;
    const text = this.layout(page), old: Drawn[] = [], now: Drawn[] = [];
    for (const d of ink.values()) {
      const to = beside(d, text);
      if (to !== d) { old.push(d); now.push(to); }
    }
    for (const d of now) ink.set(d.stroke.id, d);
    if (now.length > 0 && id === this.page.id) this.events.ink(old, now);
  }

  /** Changes to words carry what this screen had seen, not all this device has heard of. */
  #send(ops: NewOp[], page: Id): void {
    const seen = this.#seen.get(page) ?? {};
    this.save(ops.map((op) => (op.t === 'block.put' || op.t === 'block.remove' ? { ...op, seen } : op)));
  }

  // Ink

  addStroke(points: readonly InkPoint[], input: InputKind, brush: Brush): void {
    const page = this.page;
    this.#do([{
      removed: null,
      added: [this.#tie(this.#over(toDrawn({
        id: ulid(), page: page.id, layer: this.layer.id, input,
        tool: brush.tool, color: brush.color, size: brush.size, brushVersion: brush.brushVersion,
        ...(brush.opacity === undefined ? {} : { opacity: brush.opacity }),
        seed: Math.floor(Math.random() * 2 ** 31), points: encodePoints(points),
      })))],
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
    // Pictures are never rubbed out by accident. They are deleted by choosing them.
    for (const drawn of this.visible().filter(isInk)) {
      const left = eraseFrom(drawn.points, from, to, reach + drawn.stroke.size / 2);
      if (!left) continue;
      const origin = erasing.origin.get(drawn.stroke.id) ?? drawn;
      const parts = kind === 'line' ? [] : left.map((points) => this.#keepTie(drawn, standIn(drawn, points)));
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

  /** Ink and pictures that can be seen, and so can be circled. */
  visible(): Drawn[] {
    const hidden = new Set(this.page.layers.filter((l) => !l.visible).map((l) => l.id));
    // Ink whose layer is missing shows on the lowest layer, so it hides with that one.
    const lowest = this.page.layers[0]!, known = new Set(this.page.layers.map((l) => l.id));
    return this.#onPage().filter((d) => !hidden.has(known.has(d.stroke.layer) ? d.stroke.layer : lowest.id));
  }

  /** Moves things over or under what they touch, or all else. Returns what stands in for them, or null when there was nothing to pass. */
  arrange(ink: readonly Drawn[], how: Arrange): Drawn[] | null {
    const to = arranged(this.page, this.#onPage(), new Set(this.visible()), new Set(ink), this.layout(), how);
    return to && this.#replace([...to.keys()], (d) => (d.picture ? withPlace(d, to.get(d)!) : this.#keepTie(d, standIn(d, d.points, { z: to.get(d)! }))));
  }
  /** What lies next over or under some of the things on this page. */
  nextTo(ink: readonly Drawn[], way: 'above' | 'below'): Drawn | null { return nextTo(this.page, this.visible(), ink, way); }
  #over(d: Drawn): Drawn { return onTopOf(this.page, this.#onPage(), d); }

  #onPage(): Drawn[] { return [...(this.#ink.get(this.page.id)?.values() ?? [])]; }

  remove(ink: readonly Drawn[]): void {
    if (ink.length > 0) this.#do(ink.map((removed) => ({ removed, added: [] })));
  }

  /** Moves, resizes or turns ink. Returns what stands in for it. */
  transform(ink: readonly Drawn[], change: Change): Drawn[] {
    return this.#replace(ink, (d) => (d.picture ? pictured(movedPicture(d.picture, change)) : this.#tie(standIn(d, moved(d.points, change), { size: d.stroke.size * change.scale }))));
  }

  recolour(ink: readonly Drawn[], color: string): Drawn[] {
    return [...ink.filter((d) => d.picture), ...this.#replace(ink.filter(isInk), (d) => this.#keepTie(d, standIn(d, d.points, { color })))];
  }

  crop(d: Drawn, part: Rect): Drawn { return this.#replace([d], () => pictured(cropped(d.picture!, part)))[0]!; }

  /** Puts pictures on this page, over any already there and under the ink, as one step. */
  place(pictures: readonly Omit<Placed, 'id' | 'page' | 'layer' | 'order' | 'angle'>[]): Drawn[] {
    let order = topPicture(this.#onPage());
    const added = pictures.map((o) => this.#over(pictured({ ...o, id: ulid(), page: this.page.id, layer: this.layer.id, order: (order = orderBetween(order, null)), angle: 0 })));
    this.#do(added.map((d) => ({ removed: null, added: [d] })));
    return added;
  }

  #tie(d: Drawn): Drawn { return tied(d, this.layout()); }
  #keepTie(from: Drawn, d: Drawn): Drawn { return from.stroke.anchor ? tied(d, this.layout(), from.stroke.anchor.block) : tied(d, null); }

  #replace(ink: readonly Drawn[], make: (d: Drawn) => Drawn): Drawn[] {
    const parts = ink.map((removed) => ({ removed, added: [make(removed)] }));
    this.#do(parts);
    return parts.map((p) => p.added[0]!);
  }

  /** Adds copies of ink to this page, on the layer being written on. */
  paste(ink: readonly Drawn[], dx: number, dy: number): Drawn[] {
    const page = this.page.id, layer = this.layer.id;
    const change: Change = { cx: 0, cy: 0, scale: 1, angle: 0, dx, dy };
    const added = copies(ink, this.page, this.#onPage(), layer, (d, order) => copyTo(d, page, layer, change, order)).map((d) => (d.picture ? d : this.#tie(d)));
    this.#do(added.map((d) => ({ removed: null, added: [d] })));
    return added;
  }

  /** Takes ink off this page and puts it on another, as one step. */
  async moveInk(ink: readonly Drawn[], to: Page): Promise<void> {
    const target = await this.ink(to);
    const layer = to.layers.findLast((l) => l.visible) ?? to.layers[0]!;
    const added = copies(ink, this.page, target.values(), layer.id, (d, order) => copyTo(d, to.id, layer.id, null, order), to);
    const step = this.#step(ink.map((removed) => ({ removed, added: [] })));
    step.forward.push(...added.map(adding));
    step.back.push(...taking(added));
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
    this.#send(step.back, step.page);
    const other = this.#elsewhere.get(step);
    for (const d of other?.added ?? []) this.#ink.get(other!.page)?.delete(d.stroke.id);
    this.#play(step, 'before');
  }

  redo(): void {
    const step = this.#erasing ? undefined : this.#future.pop();
    if (!step) return;
    this.#past.push(step);
    this.#changes++;
    this.#send(step.forward, step.page);
    const other = this.#elsewhere.get(step);
    for (const d of other?.added ?? []) this.#ink.get(other!.page)?.set(d.stroke.id, d);
    this.#play(step, 'after');
  }

  /** Shows a page as it is on one side of a step. */
  #play({ page, parts, pages, text, also = [] }: Step, side: 'before' | 'after'): void {
    if (text) this.#text.set(page, text[side]);
    const added = parts.flatMap((p) => p.added);
    if (side === 'before') {
      if (pages) this.#show(pages.before, pages.showBefore);
      this.#swap(page, added, removedIn(parts));
      for (const a of also) this.#swap(a.page, a.parts.flatMap((p) => p.added), removedIn(a.parts));
    } else {
      this.#swap(page, removedIn(parts), added);
      for (const a of also) this.#swap(a.page, removedIn(a.parts), a.parts.flatMap((p) => p.added));
      if (pages) this.#show(pages.after, pages.showAfter);
    }
    if (!text) return;
    this.#reflow(page);
    if (!pages) this.events.pages();
  }

  #step(parts: Part[], pages?: { after: Page[]; show: Id; forward: NewOp[]; back: NewOp[] }): Step {
    return {
      page: this.page.id, parts,
      pages: pages ? { before: this.pages, after: pages.after, showBefore: this.page.id, showAfter: pages.show } : null,
      text: null,
      forward: [...(pages?.forward ?? []), ...forward(parts)], back: [...(pages?.back ?? []), ...backward(parts)],
    };
  }

  #do(parts: Part[], pages?: { after: Page[]; show: Id; forward: NewOp[]; back: NewOp[] }): void {
    const step = this.#step(parts, pages);
    // Saving comes before showing.
    this.#remember(step);
    this.#play(step, 'after');
  }

  #remember(step: Step): void {
    this.#changes++;
    this.#send(step.forward, step.page);
    this.#past.push(step);
    if (this.#past.length > HISTORY) this.#past.shift();
    this.#future = [];
  }

  #swap(page: Id, remove: readonly Drawn[], add: readonly Drawn[]): void {
    const ink = this.#ink.get(page), on = this.pages.find((p) => p.id === page), text = on ? this.layout(on) : null;
    // The words may have moved it since a step was made. Both must be where they really show.
    remove = remove.map((d) => ink?.get(d.stroke.id) ?? d);
    add = add.map((d) => beside(d, text));
    for (const d of remove) ink?.delete(d.stroke.id);
    for (const d of add) ink?.set(d.stroke.id, d);
    if (page === this.page.id && remove.length + add.length > 0) this.events.ink(remove, add);
  }

  #show(pages: Page[], show: Id): void {
    this.pages = pages;
    this.index = Math.max(0, this.indexOf(show));
    for (const { id } of pages) if (this.#text.get(id)?.length) this.#reflow(id);
    this.events.pages();
  }
}

/** A page's ink and words, straight from storage. */
export function lookAt(page: Page, { strokes, blocks, placed: pictures }: Pick<PageContent, 'strokes' | 'blocks' | 'placed'>): { ink: Drawn[]; text: TextLayout | null } {
  const text = layoutText(page, sortBlocks(blocks));
  return { ink: [...pictures.map(pictured), ...strokes.map((s) => placed(s, text))], text };
}

export const NO_SPACE: Space = { left: 0, top: 0, right: 0, bottom: 0 };
/** Ink that was beside a paragraph is still beside it. */
const tiedAs = (from: Drawn, d: Drawn, text: TextLayout | null) => (from.stroke.anchor ? tied(d, text, from.stroke.anchor.block) : tied(d, null));
const OVERHANG = 24;
const NO_WORDS: readonly StoredBlock[] = [];
/** Room left under the last line. */
const FOOT = 96;

/** How tall a page must be to hold these words. It never gets shorter. */
export function heightFor(page: Page, words: readonly Block[]): number {
  const bottom = (layoutText(page, words)?.bottom ?? 0) + FOOT + (page.space?.bottom ?? 0), more = Math.round((sizeOf(page)?.height ?? page.height) / 2);
  return bottom > page.height ? page.height + Math.ceil((bottom - page.height) / more) * more : page.height;
}
const sameText = (a: readonly StoredBlock[], b: readonly StoredBlock[]) =>
  a.length === b.length && a.every((x, i) => x.id === b[i]!.id && sameBlock(x, b[i]!));
const byId = (ink: readonly Drawn[]) => new Map(ink.map((d) => [d.stroke.id, d]));
const plainPage = (page: Page) => JSON.stringify(Object.entries({ ...page, changedAt: 0 }).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)));
const samePage = (a: Page, b: Page) => plainPage(a) === plainPage(b);
const removedIn = (parts: readonly Part[]) => parts.flatMap((p) => (p.removed ? [p.removed] : []));

const orderly = (o: Placed) => JSON.stringify([o.page, o.layer, o.order, o.file, o.sheet, o.x, o.y, o.w, o.h, o.angle, o.crop && [o.crop.x, o.crop.y, o.crop.w, o.crop.h], o.z && [o.z.layer, o.z.key]]);
const samePicture = (a: Placed, b: Placed | undefined) => b !== undefined && orderly(a) === orderly(b);
export const topPicture = (list: Iterable<Drawn>) => [...list].reduce<string | null>((top, { picture }) => (picture && (top === null || picture.order > top) ? picture.order : top), null);
/** Copies lie over each other as the originals do on `from`, and over what is already on the page they go to. */
function copies(ink: readonly Drawn[], from: Page, there: Iterable<Drawn>, layer: Id, copy: (d: Drawn, order: string) => Drawn, to = from): Drawn[] {
  const all = [...there];
  let order = topPicture(all);
  const made = stacked(from, ink).map((d) => copy(d, d.picture ? (order = orderBetween(order, null)) : ''));
  return ink.some((d) => (d.picture ?? d.stroke).z) ? overAll(to, all, layer, made) : made.map((d) => onTopOf(to, all, d));
}

/** `order` is used only for a picture. */
function copyTo(from: Drawn, page: Id, layer: Id, change: Change | null, order: string): Drawn {
  if (from.picture) {
    const { z: _, ...picture } = from.picture;
    return pictured({ ...(change ? movedPicture(picture, change) : picture), id: ulid(), page, layer, order });
  }
  const { anchor: _, z: __, ...stroke } = from.stroke;
  return toDrawn({ ...stroke, id: ulid(), page, layer, points: encodePoints(change ? moved(from.points, change) : from.points) } satisfies Stroke);
}

const adding = (d: Drawn): NewOp => (d.picture ? { t: 'placed.put', o: d.picture } : { t: 'stroke.add', s: d.stroke });
function taking(list: readonly Drawn[]): NewOp[] {
  const ink = list.filter(isInk);
  return [...list.filter((d) => d.picture).map((d): NewOp => ({ t: 'placed.remove', id: d.stroke.id })), ...(ink.length > 0 ? [{ t: 'stroke.replace' as const, remove: ink.map((d) => d.stroke.id), add: [] }] : [])];
}
/** Those not in the other list. A picture that only changed is in both. */
const missing = (list: readonly Drawn[], from: readonly Drawn[]) => list.filter((d) => !from.some((o) => o.stroke.id === d.stroke.id));

/** One operation for each line touched, so a clash over one line cannot undo work on another. */
function forward(parts: readonly Part[]): NewOp[] {
  return parts.flatMap(({ removed, added }): NewOp[] => {
    if (!removed) return added.map(adding);
    if (removed.picture) return [...taking(missing([removed], added)), ...added.map(adding)];
    return [{ t: 'stroke.replace', remove: [removed.stroke.id], add: added.map((d) => d.stroke) }];
  });
}

/** Puts the original back under its own id, then takes away what stood in for it. */
function backward(parts: readonly Part[]): NewOp[] {
  return parts.flatMap(({ removed, added }): NewOp[] => [...(removed ? [adding(removed)] : []), ...taking(missing(added, removed ? [removed] : []))]);
}
