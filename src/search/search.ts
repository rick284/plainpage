import { trashedBy } from '../model/library';
import type { StoredBlock, StoredItem, StoredPage } from '../model/reduce';
import type { Id, Placed } from '../model/types';
import { sortBlocks, textOf } from '../text/blocks';

export interface Found { item: StoredItem; /** Null when it is the note itself that matched. */ page: Id | null; number: number; text: string; from: 'title' | 'tag' | 'typed' | 'meeting' | 'handwriting' | 'document' }
interface Entry { item: StoredItem; page: Id | null; number: number; from: Found['from']; text: string; plain: string }

/** Small letters without accents, so "cafe" finds "Café". Keeps one letter for one letter, so places still match. */
export function plain(text: string): string {
  return Array.from(text, (c) => {
    const bare = c.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    return bare.length === c.length ? bare : c.toLowerCase().length === c.length ? c.toLowerCase() : c;
  }).join('');
}

const MOST = 200;

/** Everything there is to find, held in memory. Made each time Search opens, so it is never out of date. */
export class Index {
  readonly #entries: Entry[] = [];

  constructor(items: readonly StoredItem[], pages: readonly StoredPage[], blocks: readonly StoredBlock[], abouts: readonly { sha: string; text: readonly string[] }[] = [], placed: readonly Placed[] = []) {
    const files = new Map(abouts.map((a) => [a.sha, a.text]));
    const all = new Map(items.map((i) => [i.id, i])), of = new Map<Id, StoredPage[]>(), words = new Map<Id, StoredBlock[]>();
    for (const p of pages) { const list = of.get(p.item); if (list) list.push(p); else of.set(p.item, [p]); }
    for (const b of blocks) { const list = words.get(b.page); if (list) list.push(b); else words.set(b.page, [b]); }
    for (const item of [...items].sort((a, b) => b.changedAt - a.changedAt)) {
      if (trashedBy(item, all)) continue;
      const add = (page: Id | null, number: number, from: Found['from'], text: string) => { if (text.trim()) this.#entries.push({ item, page, number, from, text, plain: plain(text) }); };
      add(null, 0, 'title', item.title);
      add(null, 0, 'tag', (item.tags ?? []).join(', '));
      for (const [i, p] of (of.get(item.id) ?? []).sort((a, b) => (a.order === b.order ? (a.id < b.id ? -1 : 1) : a.order < b.order ? -1 : 1)).entries()) {
        add(p.id, i + 1, 'typed', sortBlocks(words.get(p.id) ?? []).map(textOf).join('\n'));
        add(p.id, i + 1, 'meeting', (p.heading?.lines ?? []).map((l) => l.text).join(' '));
        add(p.id, i + 1, 'handwriting', p.reading?.text ?? '');
        if (p.background) add(p.id, i + 1, 'document', files.get(p.background.file)?.[p.background.page - 1] ?? '');
        for (const o of placed) if (o.page === p.id) add(p.id, i + 1, 'document', o.kind === 'card' ? [o.title, o.url].filter(Boolean).join(' ') : files.get(o.file ?? '')?.[(o.sheet ?? 1) - 1] ?? '');
      }
    }
  }

  /** Every word must be there, in any order. Titles first, then tags, then what is inside, newest notes first. */
  find(query: string): Found[] {
    const words = plain(query).split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    const rank = { title: 0, tag: 1, typed: 2, meeting: 2, handwriting: 2, document: 2 };
    return this.#entries.filter((e) => words.every((w) => e.plain.includes(w)))
      .sort((a, b) => rank[a.from] - rank[b.from]).slice(0, MOST)
      .map(({ item, page, number, from, text, plain }) => ({ item, page, number, from, text: snippet(text, plain, words) }));
  }
}

/** The words around the first match. */
function snippet(text: string, small: string, words: readonly string[]): string {
  const at = Math.min(...words.map((w) => small.indexOf(w)));
  const from = at < 30 ? 0 : text.indexOf(' ', at - 30) + 1 || at, start = from > at ? at : from;
  const part = text.slice(start, start + 140);
  return `${start > 0 ? '… ' : ''}${part.replace(/\s+/g, ' ').trim()}${start + 140 < text.length ? ' …' : ''}`;
}
