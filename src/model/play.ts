import { ulidAt } from './id';
import {
  readBlocks, readItem, readPage, readPlaceable, readStrokes, reduce, targets, TABLES, type Records, type Table,
} from './reduce';
import type { Clock, Envelope, Op } from './types';

export type Tables = { [T in Table]: Map<string, Records[T]> };

/** Works out records in memory, by the same rules as the store. */
export function play(envelopes: Iterable<Envelope>): Tables {
  const tables = Object.fromEntries(TABLES.map((t) => [t, new Map()])) as unknown as Tables;
  for (const e of envelopes) {
    for (const [table, id] of targets(e.op)) {
      const map = tables[table] as Map<string, Records[Table]>;
      map.set(id, reduce(table, id, map.get(id), e));
    }
  }
  return tables;
}

/** What a person would see. */
export function readAll(tables: Tables) {
  const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);
  return {
    strokes: readStrokes([...tables.strokes.values()]),
    pages: [...tables.pages.values()].map(readPage).filter((p) => p !== null).sort(byId),
    items: [...tables.items.values()].map(readItem).filter((i) => i !== null).sort(byId),
    placed: readPlaceable([...tables.placed.values()]).sort(byId),
    blocks: readBlocks([...tables.blocks.values()]).sort(byId),
    assets: [...tables.assets.values()].sort(byId),
  };
}

/**
 * Turns records back into operations that give the same records, with their first clocks. Used for
 * backups, and for filling a new Drive folder. Anything already replaced or overruled is left out.
 */
export function toEnvelopes(list: { [T in Table]: Iterable<Records[T]> }): Envelope[] {
  const out: Envelope[] = [];
  const add = (time: number, clock: Clock, op: Op) => out.push({ v: 1, opId: ulidAt(time), clock, op });
  for (const r of list.items) {
    for (const [field, { v, c }] of Object.entries(r.fields)) add(r.changedAt, c, { t: 'item.set', id: r.id, field, value: v });
  }
  for (const r of list.pages) {
    for (const [field, { v, c }] of Object.entries(r.fields)) add(r.changedAt, c, { t: 'page.set', id: r.id, field, value: v });
    // A setting with no name and no value changes nothing, but keeps the record of who last touched the page.
    for (const [device, n] of Object.entries(r.touched)) add(r.changedAt, { n, device }, { t: 'page.set', id: r.id, field: '', value: undefined });
    for (const seen of r.removals) add(r.removedAt ?? r.changedAt, { n: 0, device: '' }, { t: 'page.remove', id: r.id, seen });
  }
  for (const r of list.strokes) {
    if (r.put) add(0, r.put, r.replaced.length > 0 ? { t: 'stroke.replace', remove: r.replaced, add: [r.value!] } : { t: 'stroke.add', s: r.value! });
    if (r.removed) add(0, r.removed, { t: 'stroke.replace', remove: [r.id], add: [] });
  }
  for (const r of list.placed) {
    if (r.put) add(0, r.put, { t: 'placed.put', o: r.value! });
    if (r.removed) add(0, r.removed, { t: 'placed.remove', id: r.id });
  }
  for (const r of list.blocks) {
    // Clock 0 is never news, so this only carries what the block's changes knew about.
    add(0, { n: 0, device: '' }, { t: 'block.remove', id: r.id, seen: r.known });
    for (const { value, clock } of r.versions) add(0, clock, value ? { t: 'block.put', b: value } : { t: 'block.remove', id: r.id });
  }
  for (const r of list.assets) add(0, r.put, { t: 'asset.put', a: r.value });
  return out;
}
