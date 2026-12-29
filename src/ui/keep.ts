import { sizeText } from '../files/shelf';
import { usesOf, type Uses } from '../files/uses';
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
