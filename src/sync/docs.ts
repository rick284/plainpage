import { GoogleError } from '../google/client';
import { MARK, type Docs, type DocTab, type GoogleDoc } from '../google/docs';
import type { Drive } from '../google/drive';
import { ulid } from '../model/id';
import { itemOps } from '../model/make';
import type { StoredBlock } from '../model/reduce';
import type { DocLink, Id, Page } from '../model/types';
import type { IdbStore, Touched } from '../store/idb';
import type { NewOp } from '../store/store';
import { settled, sortBlocks } from '../text/blocks';
import { merge } from '../text/link';
import type { Sync } from './sync';

export const TAB = 'Plainpage';
const TRIES = 4;
/** The least time between two looks at one Doc that nobody asked for. */
const REST_MS = 15_000;

export type LinkTrouble =
  /** The notes themselves are not in step with Drive, which has to come first. */
  | 'notes'
  /** The Doc was deleted, or can no longer be opened. */
  | 'gone'
  | 'tab'
  /** Everything in the tab was deleted. Not taken for a wish to empty the note. */
  | 'emptied'
  | 'suggested'
  /** Someone kept changing the Doc. */
  | 'busy'
  | 'trouble';
export class LinkError extends Error { constructor(readonly kind: LinkTrouble, readonly said = '') { super(kind); } }

export interface LinkHooks {
  /** Words from the Doc are saved here. */
  arrived(touched: Touched): void;
  /** Resolves once everything written here is on disk. */
  saved(): Promise<void>;
  /** Runs `work` unless another window is already at it. */
  alone(item: Id, work: () => Promise<void>): Promise<boolean>;
  height(page: Page, words: readonly StoredBlock[]): number;
}
export interface Linked { both: number; at: number }

const codeOf = (error: unknown) => (error instanceof GoogleError ? error.code : '');

/** Keeps the typed words of a note and one tab of a Google Doc the same. Touches no other tab. */
export class DocLinks {
  #running = new Map<Id, Promise<Linked>>();
  #looked = new Map<Id, number>();
  /** Docs seen not to be in the bin since the app was opened. */
  #standing = new Set<string>();

  constructor(private readonly store: IdbStore, private readonly docs: Docs, private readonly drive: Drive, private readonly sync: Sync, private readonly hooks: LinkHooks) {}

  async link(item: Id): Promise<DocLink | null> {
    const found = (await this.store.items()).find((i) => i.id === item);
    return (found && !found.trashedAt && found.doc) || null;
  }

  /** For a note that is open. Does nothing if it has no Doc, or was looked at a moment ago. */
  async look(item: Id, rest = REST_MS): Promise<Linked | null> {
    if (this.#running.has(item) || Date.now() - (this.#looked.get(item) ?? 0) < rest) return null;
    if (this.sync.status.kind !== 'ok' || !(await this.link(item))) return null;
    return this.now(item);
  }

  now(item: Id): Promise<Linked> {
    const running = this.#running.get(item);
    if (running) return running;
    const work = (async () => {
      try {
        let done: Linked | null = null;
        if (!(await this.hooks.alone(item, async () => { done = await this.#run(item); }))) throw new LinkError('busy');
        return done!;
      } catch (error) { throw plainly(error); } finally {
        this.#looked.set(item, Date.now());
        this.#running.delete(item);
      }
    })();
    this.#running.set(item, work);
    return work;
  }

  /** `to` is a Doc the person chose. Without one, a new Doc is made. */
  async connect(item: Id, title: string, to: { id: string; name: string } | null): Promise<Linked> {
    try {
      const { folders } = await this.store.syncState();
      const id = to?.id ?? (await this.drive.makeDoc(title, folders?.root)), doc = await this.docs.read(id);
      let tab: string;
      if (to) tab = await this.#makeTab(id, doc);
      else {
        tab = doc.tabs[0]!.id;
        await this.docs.write(id, doc.revision, [{ updateDocumentTabProperties: { tabProperties: { tabId: tab, title: TAB }, fields: 'title' } }]);
      }
      await this.#remember(item, { id, tab, name: to?.name ?? title, base: [] });
    } catch (error) { throw plainly(error); }
    return this.now(item);
  }

  /** Neither side is changed. They only stop following each other. */
  async unlink(item: Id): Promise<void> {
    await this.#running.get(item)?.catch(() => {});
    await this.store.commit([{ t: 'item.set', id: item, field: 'doc', value: undefined }]);
    this.sync.changed();
  }

  /** Fills the tab from the note again, after it was emptied or deleted. */
  async putBack(item: Id): Promise<Linked> {
    try {
      const link = await this.link(item);
      if (!link) throw new LinkError('trouble');
      const doc = await this.docs.read(link.id), tab = doc.tabs.find((t) => t.id === link.tab)?.id ?? (await this.#makeTab(link.id, doc));
      await this.#remember(item, { id: link.id, name: link.name, tab, base: [] });
    } catch (error) { throw plainly(error); }
    return this.now(item);
  }

  async #makeTab(id: string, doc: GoogleDoc): Promise<string> {
    const names = new Set(doc.tabs.map((t) => t.title));
    // Left empty by a try that was cut short.
    const spare = doc.tabs.find((t) => t.title === TAB && isEmpty(t));
    if (spare) return spare.id;
    let title = TAB;
    for (let n = 2; names.has(title); n++) title = `${TAB} ${n}`;
    const { replies } = await this.docs.write(id, doc.revision, [{ addDocumentTab: { tabProperties: { title } } }]);
    const made = replies?.[0]?.addDocumentTab?.tabProperties?.tabId ?? (await this.docs.read(id)).tabs.find((t) => t.title === title)?.id;
    if (!made) throw new LinkError('trouble');
    return made;
  }

  async #remember(item: Id, doc: DocLink): Promise<void> {
    await this.store.commit(itemOps(item, { doc }));
    this.sync.changed();
  }

  /** The other device must hear what is about to be written, or it would take the words in the Doc for new ones. */
  async #notesInStep(): Promise<void> {
    const from = Date.now();
    await this.sync.now();
    const { kind, at } = this.sync.status;
    if (kind === 'offline') throw new GoogleError('offline');
    if (kind !== 'ok' || at === null || at < from) throw new LinkError('notes');
  }

  async #run(item: Id): Promise<Linked> {
    let both = 0;
    for (let i = 0; i < TRIES; i++) {
      await this.hooks.saved();
      await this.#notesInStep();
      const link = await this.link(item);
      if (!link) throw new LinkError('trouble');
      if (!this.#standing.has(link.id)) {
        const file = await this.drive.look(link.id);
        if (!file || file.trashed) throw new LinkError('gone');
        this.#standing.add(link.id);
      }
      const doc = await this.docs.read(link.id), tab = doc.tabs.find((t) => t.id === link.tab);
      if (!tab) throw new LinkError('tab');
      if (tab.suggested) throw new LinkError('suggested');
      // Nothing from the network is waited for between reading the note and saving it.
      await this.hooks.saved();
      const plan = await this.#plan(item, link, tab);
      both += plan.both;
      const next: DocLink = { id: link.id, tab: link.tab, name: doc.title || link.name, base: plan.base };
      const same = JSON.stringify(next) === JSON.stringify(link);
      if (plan.requests.length === 0) {
        if (plan.ops.length > 0 || !same) await this.#save(plan.ops, item, next);
        return { both, at: Date.now() };
      }
      const mark = MARK + ulid(), at = tab.paras[0]!.start;
      await this.#save(plan.ops, item, { ...next, was: plan.was, mark });
      await this.#notesInStep();
      try {
        await this.docs.write(link.id, doc.revision, [
          // First, because a mark goes when the words under it do.
          ...tab.marks.map(({ id }) => ({ deleteNamedRange: { namedRangeId: id } })), ...plan.requests,
          { createNamedRange: { name: mark, range: { startIndex: at, endIndex: at + 1, tabId: tab.id } } },
        ]);
      } catch (error) {
        // Changed since it was read. Google has done none of it.
        if (codeOf(error) !== 'docs 400' || i === TRIES - 1) throw error;
        continue;
      }
      await this.#remember(item, next);
      return { both, at: Date.now() };
    }
    throw new LinkError('busy');
  }

  async #save(ops: readonly NewOp[], item: Id, doc: DocLink): Promise<void> {
    this.hooks.arrived(await this.store.receiveFromDoc([...ops, ...itemOps(item, { doc })]));
    this.sync.changed();
  }

  async #plan(item: Id, link: DocLink, tab: DocTab): Promise<{ ops: NewOp[]; requests: Record<string, unknown>[]; base: DocLink['base']; was: DocLink['base']; both: number }> {
    const pages = await this.store.pages(item);
    if (pages.length === 0) throw new LinkError('notes');
    const read = await Promise.all(pages.map(async (page) => {
      const { blocks, seen } = await this.store.content(page.id), was = sortBlocks(blocks), clash = was.some((b) => b.conflictWith);
      // Two versions from two devices become two ordinary paragraphs, as they do when either is typed in.
      return { page, seen, clash, words: clash ? settled(page.id, was) : was };
    }));
    const from = agreed(link, tab), note = read.flatMap((r) => r.words);
    if (from.length >= 3 && isEmpty(tab) && note.length > 0) throw new LinkError('emptied');
    const plan = merge(from, pages.map((p) => p.id), note, tab.paras, tab.id), puts = new Map(plan.puts.map((b) => [b.id, b]));
    const ops = read.flatMap(({ page, seen, clash, words }): NewOp[] => {
      const changed = plan.puts.filter((b) => b.page === page.id), gone = plan.removes.filter((r) => r.page === page.id);
      if (!clash && changed.length + gone.length === 0) return [];
      const left = new Set(gone.map((g) => g.id)), all = sortBlocks([...words.filter((b) => !puts.has(b.id) && !left.has(b.id)), ...changed]);
      const height = this.hooks.height(page, all);
      return [
        ...(clash ? all : changed).map((b): NewOp => ({ t: 'block.put', b, seen })), ...gone.map((g): NewOp => ({ t: 'block.remove', id: g.id, seen })),
        ...(height > page.height ? [{ t: 'page.set' as const, id: page.id, field: 'height', value: height }] : []),
      ];
    });
    return { ops, requests: plan.requests, base: plan.base, was: plan.was, both: plan.both };
  }
}

/**
 * What the Doc was last written from. The mark arrives with the words or not at all, so it alone says
 * whether a write whose reply was lost was done. Without it the older is used, which can bring back
 * something just deleted but never loses anything.
 */
const agreed = (link: DocLink, tab: DocTab) => (link.was && !tab.marks.some((m) => m.name === link.mark) ? link.was : link.base);

const isEmpty = (tab: DocTab) => tab.paras.every((p) => p.raw === '');

function plainly(error: unknown): unknown {
  const code = codeOf(error), said = error instanceof GoogleError && typeof error.detail['said'] === 'string' ? error.detail['said'] : '';
  if (code === 'docs 404' || code === 'docs 403') return new LinkError('gone', said);
  if (code === 'docs 400') return new LinkError('trouble', said);
  return error;
}
