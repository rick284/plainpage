import { sizeText } from '../files/shelf';
import { usesOf, type Uses } from '../files/uses';
import { pathTo } from '../model/library';
import type { Id } from '../model/types';
import type { App } from './context';

export async function lookAtUses(app: App): Promise<Uses> {
  const [items, { pages, placed }, deleted, assets] = await Promise.all([app.store.items(), app.store.written(), app.store.deletedPages(), app.store.assets()]);
  return usesOf({ items, pages, placed, deleted, assets: assets.map((a) => a.value) });
}

/** Which notes have files, and which of those are kept whole on this device. */
export interface Keeping { files: ReadonlySet<Id>; kept(item: Id): boolean }
export async function keepingOf(app: App): Promise<Keeping> {
  const [uses, keep] = await Promise.all([lookAtUses(app), app.shelf.keeping()]);
  return { files: new Set(uses.of.keys()), kept: (item) => keep.get(item) ?? !app.phone };
}

/** Keeps the files of some notes on this device, or lets them go. Returns what to say. */
export async function keepItems(app: App, ids: readonly Id[], on: boolean, say: (text: string) => void): Promise<string> {
  for (const id of ids) await app.shelf.keep(id, on);
  const { of } = await lookAtUses(app), files = [...new Set(ids.flatMap((id) => [...(of.get(id) ?? [])]))];
  if (!on) {
    const left = await app.files.letGo(files);
    return left ? 'Not kept on this device now. Its files come from Google Drive when you open it. Ink and typed words always stay.'
      : 'Its files will leave this device once Google Drive is sure to have them. Nothing is lost.';
  }
  const held = await app.shelf.held(), missing = files.filter((f) => !held.has(f)), assets = new Map((await app.store.assets()).map((a) => [a.id, a.value]));
  if (missing.length === 0) return 'Kept on this device. It opens with no connection.';
  say(`Fetching ${sizeText(missing.reduce((sum, f) => sum + (assets.get(f)?.bytes ?? 0), 0))} from Google Drive.`);
  let failed = 0;
  for (const f of missing) if (!(await app.files.get(f))) failed++;
  return failed === 0 ? 'Kept on this device. It opens with no connection.' : 'Some of it could not be fetched yet. It comes when Google Drive can be reached.';
}

/** What a stroke takes on the disk, near enough to compare notes by. */
const STROKE_BYTES = 400;
/** Roughly how much room each note and folder takes, with its files. */
export async function sizesOf(app: App): Promise<Map<Id, number>> {
  const [uses, assets, items, { pages }] = await Promise.all([lookAtUses(app), app.store.assets(), app.store.items(), app.store.written()]);
  const ink = await app.store.inkCounts(pages.map((p) => p.id)), bytes = new Map(assets.map((a) => [a.id, a.value.bytes])), all = new Map(items.map((i) => [i.id, i]));
  const own = new Map<Id, number>(), sizes = new Map<Id, number>();
  for (const p of pages) own.set(p.item, (own.get(p.item) ?? 0) + (ink.get(p.id) ?? 0) * STROKE_BYTES);
  for (const [item, files] of uses.of) own.set(item, [...files].reduce((sum, f) => sum + (bytes.get(f) ?? 0), own.get(item) ?? 0));
  // A folder holds what is in it, all the way down.
  for (const [item, size] of own) for (const at of pathTo(item, all)) sizes.set(at.id, (sizes.get(at.id) ?? 0) + size);
  return sizes;
}
