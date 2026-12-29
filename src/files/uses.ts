import { daysLeft, trashedBy } from '../model/library';
import type { DeletedPage, StoredItem } from '../model/reduce';
import type { Asset, Id, Page, Placed } from '../model/types';

/** Which files each note needs, and every file that anything still needs. */
export interface Uses { of: ReadonlyMap<Id, ReadonlySet<string>>; all: ReadonlySet<string> }
export interface Library { items: readonly StoredItem[]; pages: readonly Page[]; placed: readonly Placed[]; deleted: readonly DeletedPage[]; assets: readonly Asset[] }

/** A file is needed by any page made from it or holding it, until that has been in Trash for 30 days. */
export function usesOf({ items, pages, placed, deleted, assets }: Library, now = Date.now()): Uses {
  const known = new Map(items.map((i) => [i.id, i])), from = new Map(assets.map((a) => [a.sha256, a.derivedFrom]));
  const on = new Map<Id, string[]>(), of = new Map<Id, Set<string>>(), all = new Set<string>();
  for (const o of placed) if (o.file) { const list = on.get(o.page); if (list) list.push(o.file); else on.set(o.page, [o.file]); }
  const add = (page: Page, whole: boolean) => {
    const item = known.get(page.item), bin = item && trashedBy(item, known);
    // The note a page belongs to may not have arrived yet. Then it is needed.
    if (bin && daysLeft(Math.max(bin.trashedAt!, bin.changedAt, item.changedAt), now) <= 0) return;
    for (const file of [page.background?.file, ...(on.get(page.id) ?? [])]) {
      // The Word file or photo that pages were made from goes with them.
      for (let at = file, n = 0; at && n < 5; at = from.get(at), n++) {
        all.add(at);
        if (!whole || bin) continue;
        const own = of.get(page.item);
        if (own) own.add(at); else of.set(page.item, new Set([at]));
      }
    }
  };
  for (const page of pages) add(page, true);
  for (const { page, removedAt } of deleted) if (daysLeft(removedAt, now) > 0) add(page, false);
  return { of, all };
}

/** Files to have on this device without being asked. The Surface keeps every note's unless told not to, and the phone only those it is told to. */
export function toHold({ of }: Uses, keep: ReadonlyMap<Id, boolean>, phone: boolean): Set<string> {
  return new Set([...of].flatMap(([item, files]) => (keep.get(item) ?? !phone ? [...files] : [])));
}

const DAY = 24 * 3600_000;
/** Undo, and a file brought in but not yet put anywhere, still need it for a while. */
export const UNUSED_DAYS = 7;

/**
 * Files that may leave this device, so long as Drive has them. `since` says when each was first seen
 * to be needed by nothing, and is brought up to date. `held` gives when each came.
 */
export function mayGo(held: ReadonlyMap<string, number>, uses: Uses, keep: ReadonlyMap<Id, boolean>, phone: boolean, since: Record<string, number>, now = Date.now()): string[] {
  const hold = toHold(uses, keep, phone), off = new Set([...uses.of].flatMap(([item, files]) => (keep.get(item) === false ? [...files] : [])));
  for (const sha of Object.keys(since)) if (uses.all.has(sha) || !held.has(sha)) delete since[sha];
  return [...held].filter(([sha, at]) => {
    if (hold.has(sha)) return false;
    // Opened again although it is not kept: it stays for the day.
    if (uses.all.has(sha)) return off.has(sha) && now - at > DAY;
    return now - (since[sha] ??= now) > UNUSED_DAYS * DAY;
  }).map(([sha]) => sha);
}
