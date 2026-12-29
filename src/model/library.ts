import type { StoredItem } from './reduce';
import type { Id } from './types';

export type SortBy = 'changed' | 'name' | 'type' | 'size';
export interface Sort { by: SortBy; reverse: boolean }

/** A folder's real parent. Anything whose folder is missing, or loops back on itself, shows at the top. */
export function parentOf(item: StoredItem, all: ReadonlyMap<Id, StoredItem>): Id | null {
  const seen = new Set([item.id]);
  for (let at = item.parent; at !== null; at = all.get(at)!.parent) {
    if (seen.has(at) || all.get(at)?.kind !== 'folder') return null;
    seen.add(at);
  }
  return item.parent;
}

/** Folders from the top down to this one. */
export function pathTo(id: Id | null, all: ReadonlyMap<Id, StoredItem>): StoredItem[] {
  const path: StoredItem[] = [];
  for (let at = id; at !== null;) {
    const item = all.get(at);
    if (!item) break;
    path.unshift(item);
    at = parentOf(item, all);
  }
  return path;
}

export const TRASH_DAYS = 30;
const DAY = 24 * 3600 * 1000;

/** The nearest thing in Trash that holds this one, or is it. */
export function trashedBy(item: StoredItem, all: ReadonlyMap<Id, StoredItem>): StoredItem | null {
  return pathTo(item.id, all).findLast((i) => i.trashedAt) ?? null;
}
/** Days left before something leaves Trash. Writing on it starts the count again. */
export const daysLeft = (since: number, now = Date.now()) => Math.ceil(TRASH_DAYS - (now - since) / DAY);

const TYPES = ['folder', 'notebook', 'quick', 'pdf'];

/** Folders always come first. */
export function sortItems(items: readonly StoredItem[], { by, reverse }: Sort, sizes?: ReadonlyMap<Id, number>): StoredItem[] {
  const name = (a: StoredItem, b: StoredItem) => a.title.localeCompare(b.title, undefined, { numeric: true });
  const compare = {
    name,
    changed: (a: StoredItem, b: StoredItem) => b.changedAt - a.changedAt || name(a, b),
    type: (a: StoredItem, b: StoredItem) => TYPES.indexOf(a.kind) - TYPES.indexOf(b.kind) || name(a, b),
    size: (a: StoredItem, b: StoredItem) => (sizes?.get(b.id) ?? 0) - (sizes?.get(a.id) ?? 0) || name(a, b),
  }[by];
  return [...items].sort((a, b) =>
    Number(b.kind === 'folder') - Number(a.kind === 'folder') || (reverse ? -compare(a, b) : compare(a, b)));
}

/** Folders the chosen items can move to: not themselves, nor anywhere inside themselves. */
export function moveTargets(chosen: ReadonlySet<Id>, all: ReadonlyMap<Id, StoredItem>): { id: Id; label: string }[] {
  return [...all.values()]
    .filter((item) => item.kind === 'folder' && !pathTo(item.id, all).some((f) => chosen.has(f.id) || f.trashedAt))
    .map((item) => ({ id: item.id, label: pathTo(item.id, all).map((f) => f.title).join(' / ') }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
