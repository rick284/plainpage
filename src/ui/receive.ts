import { Notebook, Plus, Trash2 } from 'lucide';
import { assetOps, documentOf, pagesFrom, Refused } from '../files/bring';
import { inbox, waitingFor, type Waiting } from '../files/inbox';
import { whyNot } from '../files/office';
import { linkIn, onlyLink } from '../files/web';
import { trashedBy } from '../model/library';
import type { Id } from '../model/types';
import { draftsFrom } from '../text/blocks';
import { bringAny, bringLink, openNew, take, takeLink, type Got } from './bring';
import type { App } from './context';
import { choose } from './dialog';
import type { DocumentScreen } from './document';

const RECENT = 5;
const nameOf = ({ file, text, title }: Waiting): string => file?.name || title || (text ? linkIn(text)?.replace(/^https?:\/\/(www\.)?/, '') ?? text : '').replace(/\s+/g, ' ').slice(0, 80) || 'Something shared';
const linkOf = ({ file, text }: Waiting) => (file || !text ? null : linkIn(text));
const wordsIn = (text: string, title?: string): Got => ({ words: draftsFrom(text), title: title || text.trim().split('\n')[0]!.slice(0, 60), note: '' });

/** Things from outside the app: shared from the phone, opened with it, dropped or pasted. */
export class Receiver {
  #busy = false;
  constructor(private readonly app: App, private readonly open: () => DocumentScreen | null) {}

  /** Asks where each thing that is waiting should go. One not dealt with stays, and is found again in the menu. */
  async ask(): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    try { for (const item of await inbox.all()) if (item.to === undefined && !(await this.#place(item))) return; } finally { this.#busy = false; }
  }

  async #place(item: Waiting): Promise<boolean> {
    const { app } = this, items = await app.store.items(), all = new Map(items.map((i) => [i.id, i]));
    const recent = items.filter((i) => i.kind !== 'folder' && !trashedBy(i, all)).sort((a, b) => b.changedAt - a.changedAt).slice(0, RECENT);
    const to = await choose<Id | '' | 'drop'>(`Where should ${nameOf(item)} go?`, [
      { label: 'New document', value: '', node: Plus }, ...recent.map((i) => ({ label: `Add to ${i.title}`, value: i.id, node: Notebook })),
      { label: 'Throw it away', value: 'drop', node: Trash2 },
    ]);
    if (to === null) return false;
    if (to === 'drop') { await inbox.drop(item.id); return true; }
    if (linkOf(item) && !navigator.onLine) {
      await inbox.put({ ...item, to });
      await choose('Kept. The page will be fetched when you are back online.', []);
      return true;
    }
    const get = () => this.#got(item);
    if (to) {
      app.go(`item/${to}`);
      const screen = await this.#opened(to);
      let given = false;
      await screen?.give(async () => { const got = await get(); given = got !== null; return got; });
      if (given) await inbox.drop(item.id);
      return given;
    }
    const got = await get();
    if (!got) return false;
    await openNew(app, got, null);
    await inbox.drop(item.id);
    void app.files.run();
    return true;
  }

  async #opened(id: Id): Promise<DocumentScreen | null> {
    for (let i = 0; i < 100; i++) {
      if (location.hash === `#/item/${id}` && this.open()?.item === id) return this.open();
      await new Promise((r) => setTimeout(r, 50));
    }
    return null;
  }

  async #got(item: Waiting): Promise<Got | null> {
    const link = linkOf(item);
    if (item.file) return take(this.app, item.file);
    return link ? takeLink(this.app, link) : wordsIn(item.text ?? '', item.title);
  }

  /**
   * Finishes what was put off for want of a connection. Nothing is asked: it goes in as pages, after the last
   * one. What cannot be done waits to be dealt with by hand.
   */
  async finish(changed: (item: Id) => void): Promise<void> {
    if (this.#busy || !navigator.onLine || document.querySelector('dialog')) return;
    this.#busy = true;
    try {
      for (const item of await inbox.all()) {
        const { to } = item;
        if (to === undefined) continue;
        try {
          const link = linkOf(item), got = item.file ? await bringAny(this.app, item.file, { kind: 'device', fetchedAt: Date.now() }, async () => 'pages') : link ? await bringLink(this.app, link, async () => 'pages') : null;
          if (!got || !('pages' in got)) throw new Refused('');
          const numbers = got.pages.sizes.map((_, i) => i + 1), there = to ? (await this.app.store.items()).find((i) => i.id === to) : undefined;
          if (there) {
            const last = (await this.app.store.pages(to)).at(-1)?.order ?? null;
            this.app.saver.save([...assetOps(got.pages), ...pagesFrom(got.pages, to, numbers, last).map((p) => ({ t: 'page.put' as const, p }))]);
          } else this.app.saver.save(documentOf(got.pages, null, numbers).ops);
          await this.app.saver.idle();
          await inbox.drop(item.id);
          changed(to);
        } catch (error) {
          // Still no connection: later. Anything else needs the person.
          if (navigator.onLine && !(whyNot(error) && /connection/.test(whyNot(error)!))) { const { to: _, ...rest } = item; await inbox.put(rest); }
        }
      }
    } finally { this.#busy = false; void this.app.files.run(); }
  }

  /** Dropped or pasted: goes in the open note, or becomes a document in this folder. */
  async here(items: Waiting[], folder: Id | null): Promise<void> {
    for (const item of items) {
      const screen = this.open(), get = () => this.#got(item);
      if (screen) await screen.give(get);
      else { const got = await get(); if (got) { await openNew(this.app, got, folder); return; } }
    }
    void this.app.files.run();
  }

  listen(): void {
    const free = () => !document.querySelector('dialog') && /^#\/?(item|folder|notebooks|pdfs|favourites|shared|$)|^$/.test(location.hash);
    const folder = () => /^#\/folder\/(.+)$/.exec(location.hash)?.[1] ?? null;
    const has = (d: DataTransfer | null) => d !== null && (d.types.includes('Files') || d.types.includes('text/uri-list'));
    addEventListener('dragover', (e) => { if (has(e.dataTransfer)) { e.preventDefault(); e.dataTransfer!.dropEffect = free() ? 'copy' : 'none'; } });
    addEventListener('drop', (e) => {
      if (!has(e.dataTransfer)) return;
      // Otherwise the browser would leave the app to show the file.
      e.preventDefault();
      if (free()) void this.here(from(e.dataTransfer!), folder());
    });
    addEventListener('paste', (e) => {
      const data = e.clipboardData, at = e.target instanceof Element ? e.target : null, typing = at?.closest('input, textarea, [contenteditable]');
      if (!data || !free() || at?.closest('input, textarea')) return;
      const items = from(data);
      if (typing && !items.some((i) => i.file)) return;
      // Word also offers a picture of any words copied from it. The words are what was meant.
      if (typing && data.types.includes('text/plain')) return;
      if (items.length > 0) { e.preventDefault(); void this.here(items, folder()); }
      else this.open()?.pasteInk();
    });
    const { launchQueue } = window as { launchQueue?: { setConsumer(use: (p: { files?: readonly FileSystemFileHandle[] }) => void): void } };
    launchQueue?.setConsumer(({ files }) => {
      if (files?.length) void (async () => {
        for (const f of files) await inbox.put(waitingFor({ file: await f.getFile() }));
        await this.ask();
      })();
    });
  }
}

/** The files in what was dropped or pasted, or else the one link that it is. */
function from(data: DataTransfer): Waiting[] {
  const files = [...data.files];
  if (files.length > 0) return files.map((file) => waitingFor({ file }));
  const link = onlyLink(data.getData('text/uri-list').split('\n').find((l) => l && !l.startsWith('#')) ?? data.getData('text/plain'));
  return link && /^https?:/i.test(link) ? [waitingFor({ text: link })] : [];
}
