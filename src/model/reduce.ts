import { ulidTime } from './id';
import type { Asset, Block, Clock, Envelope, Id, Item, Op, Page, Placed, Seen, Stroke } from './types';

/*
 * Turns operations into saved records. The order operations arrive in must not matter, so every
 * record keeps the clock of whatever last won, and nothing is ever dropped because it came early.
 */
interface Field { v: unknown; c: Clock }
export interface ItemRecord { id: Id; fields: Record<string, Field>; changedAt: number }
export interface PageRecord extends ItemRecord {
  /** Newest change to this page from each device. */
  touched: Seen;
  /** What each deletion knew about. The page stays while any change is news to all of them. */
  removals: Seen[];
}
interface Placeable<T> { id: Id; page?: Id; value?: T; put?: Clock; removed?: Clock }
export interface StrokeRecord extends Placeable<Stroke> {
  /** The strokes this one took the place of. */
  replaced: Id[];
}
export type PlacedRecord = Placeable<Placed>;
export type BlockRecord = Placeable<Block>;
export interface AssetRecord { id: Id; value: Asset; put: Clock }

export interface Records {
  items: ItemRecord;
  pages: PageRecord;
  strokes: StrokeRecord;
  placed: PlacedRecord;
  blocks: BlockRecord;
  assets: AssetRecord;
}
export type Table = keyof Records;
export const TABLES: readonly Table[] = ['items', 'pages', 'strokes', 'placed', 'blocks', 'assets'];

export const later = (a: Clock, b: Clock | undefined): boolean =>
  !b || a.n > b.n || (a.n === b.n && a.device > b.device);

/** Which records an operation changes. Unknown operations change none, and are kept as they are. */
export function targets(op: Op): [Table, Id][] {
  switch (op.t) {
    case 'item.set': return [['items', op.id]];
    case 'page.put': return [['pages', op.p.id]];
    case 'page.set': case 'page.remove': return [['pages', op.id]];
    case 'stroke.add': return [['strokes', op.s.id], ['pages', op.s.page]];
    case 'stroke.replace': return unique([
      ...op.remove.map((id): [Table, Id] => ['strokes', id]),
      ...op.add.flatMap((s): [Table, Id][] => [['strokes', s.id], ['pages', s.page]]),
    ]);
    case 'placed.put': return [['placed', op.o.id], ['pages', op.o.page]];
    case 'placed.remove': return [['placed', op.id]];
    case 'block.put': return [['blocks', op.b.id], ['pages', op.b.page]];
    case 'block.remove': return [['blocks', op.id]];
    case 'asset.put': return [['assets', op.a.sha256]];
    default: return [];
  }
}

function unique(list: [Table, Id][]): [Table, Id][] {
  return [...new Map(list.map((entry) => [entry.join('/'), entry])).values()];
}

export function reduce<T extends Table>(table: T, id: Id, old: Records[T] | undefined, e: Envelope): Records[T] {
  const next = (() => {
    switch (table) {
      case 'items': return reduceItem(id, old as ItemRecord | undefined, e);
      case 'pages': return reducePage(id, old as PageRecord | undefined, e);
      case 'strokes': return reduceStroke(id, old as StrokeRecord | undefined, e);
      case 'placed': return reducePlaceable<Placed>(id, old as PlacedRecord | undefined, e,
        e.op.t === 'placed.put' ? e.op.o : undefined);
      case 'blocks': return reducePlaceable<Block>(id, old as BlockRecord | undefined, e,
        e.op.t === 'block.put' ? e.op.b : undefined);
      default: return reduceAsset(id, old as AssetRecord | undefined, e);
    }
  })();
  return next as Records[T];
}

function setFields(old: Record<string, Field>, values: Record<string, unknown>, c: Clock): Record<string, Field> {
  const fields = { ...old };
  for (const [name, v] of Object.entries(values)) if (later(c, fields[name]?.c)) fields[name] = { v, c };
  return fields;
}

function reduceItem(id: Id, old: ItemRecord | undefined, { op, clock, opId }: Envelope): ItemRecord {
  const record = old ?? { id, fields: {}, changedAt: 0 };
  if (op.t !== 'item.set') return record;
  return {
    id,
    fields: setFields(record.fields, { [op.field]: op.value }, clock),
    changedAt: Math.max(record.changedAt, ulidTime(opId)),
  };
}

function reducePage(id: Id, old: PageRecord | undefined, { op, clock, opId }: Envelope): PageRecord {
  const record = old ?? { id, fields: {}, changedAt: 0, touched: {}, removals: [] };
  if (op.t === 'page.remove') return { ...record, removals: addRemoval(record.removals, op.seen) };
  let fields = record.fields;
  if (op.t === 'page.put') {
    const { id: _, ...values } = op.p;
    fields = setFields(fields, values, clock);
  } else if (op.t === 'page.set') {
    fields = setFields(fields, { [op.field]: op.value }, clock);
  }
  return {
    ...record,
    fields,
    changedAt: Math.max(record.changedAt, ulidTime(opId)),
    touched: { ...record.touched, [clock.device]: Math.max(record.touched[clock.device] ?? 0, clock.n) },
  };
}

const covers = (a: Seen, b: Seen) => Object.entries(b).every(([device, n]) => (a[device] ?? 0) >= n);

function addRemoval(removals: Seen[], seen: Seen): Seen[] {
  if (removals.some((r) => covers(r, seen))) return removals;
  return [...removals.filter((r) => !covers(seen, r)), seen];
}

function reducePlaceable<T extends { page: Id }>(
  id: Id, old: Placeable<T> | undefined, { clock }: Envelope, value: T | undefined,
): Placeable<T> {
  const record = old ?? { id };
  if (value) return later(clock, record.put) ? { ...record, page: value.page, value, put: clock } : record;
  return later(clock, record.removed) ? { ...record, removed: clock } : record;
}

function reduceStroke(id: Id, old: StrokeRecord | undefined, e: Envelope): StrokeRecord {
  const { op } = e;
  const value = op.t === 'stroke.add' ? op.s : op.t === 'stroke.replace' ? op.add.find((s) => s.id === id) : undefined;
  const next = reducePlaceable<Stroke>(id, old, e, value);
  const won = value !== undefined && next.put === e.clock;
  return { ...next, replaced: won ? (op.t === 'stroke.replace' ? op.remove : []) : old?.replaced ?? [] };
}

function reduceAsset(id: Id, old: AssetRecord | undefined, { op, clock }: Envelope): AssetRecord {
  if (op.t !== 'asset.put') return old!;
  return later(clock, old?.put) ? { id, value: op.a, put: clock } : old!;
}

// Reading records back.

export interface StoredItem extends Item { changedAt: number }
export interface StoredPage extends Page { changedAt: number }

const plain = (fields: Record<string, Field>) =>
  Object.fromEntries(Object.entries(fields).filter(([, f]) => f.v !== undefined).map(([name, f]) => [name, f.v]));

/** Null until the item's kind has arrived. */
export function readItem(record: ItemRecord): StoredItem | null {
  if (!record.fields['kind']) return null;
  return {
    parent: null, title: '', tags: [], favourite: false, recognitionAllowed: false,
    ...plain(record.fields), id: record.id, changedAt: record.changedAt,
  } as unknown as StoredItem;
}

/** Null when the page is deleted, or has not fully arrived. */
export function readPage(record: PageRecord): StoredPage | null {
  if (!record.fields['item'] || record.removals.some((seen) => covers(seen, record.touched))) return null;
  return { ...plain(record.fields), id: record.id, changedAt: record.changedAt } as unknown as StoredPage;
}

export function readPlaceable<T>(records: readonly Placeable<T>[]): T[] {
  return records.filter((r) => r.put && later(r.put, r.removed)).map((r) => r.value!);
}

/**
 * The strokes to show, oldest first. When two devices replaced the same stroke, only the later
 * replacement shows: the earlier one's stand-ins are hidden here.
 */
export function readStrokes(records: readonly StrokeRecord[]): Stroke[] {
  const byId = new Map(records.map((r) => [r.id, r]));
  const lost = (r: StrokeRecord) => r.replaced.some((id) => {
    const removed = byId.get(id)?.removed;
    return removed !== undefined && later(removed, r.put);
  });
  return readPlaceable(records.filter((r) => !lost(r))).sort((a, b) => (a.id < b.id ? -1 : 1));
}
