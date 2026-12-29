import type { Found } from '../google/drive';
import type { Id, Page } from '../model/types';
import { openNew, takeFromDrive } from './bring';
import { recall, remember, type App } from './context';
import { button, h } from './dom';

/** Drive's clock and this device's may differ, and Drive says when a file was changed, not when it was sent. */
const SLACK = 60_000, MOST = 5;

/** The files in Drive that these pages were made from, where the one there has been changed since. */
async function changed(app: App, pages: readonly Page[]): Promise<Found[]> {
  const assets = new Map((await app.store.assets()).map((a) => [a.id, a.value])), from = new Map<string, number>();
  for (const { background } of pages) {
    const origin = background && assets.get(background.file)?.origin;
    if (origin?.kind === 'drive' && origin.ref) from.set(origin.ref, Math.min(origin.fetchedAt, from.get(origin.ref) ?? Infinity));
  }
  const found: Found[] = [], seen = recall<Record<string, string>>('newer', {});
  if (from.size === 0 || !navigator.onLine || !(await app.store.syncState()).connected) return found;
  for (const [ref, fetchedAt] of [...from].slice(0, MOST)) {
    const now = await app.drive.look(ref);
    if (now && !now.trashed && Date.parse(now.modifiedTime) > fetchedAt + SLACK && seen[ref] !== now.modifiedTime) found.push(now);
  }
  return found;
}

/** Says so on the open note. The newer one opens as a document of its own, and the ink stays on the one it was drawn on. */
export async function offerNewer(app: App, pages: readonly Page[], parent: Id | null, put: (el: HTMLElement) => void): Promise<void> {
  const [file] = await changed(app, pages);
  if (!file) return;
  const done = () => { bar.remove(); remember('newer', { ...recall<Record<string, string>>('newer', {}), [file.id]: file.modifiedTime }); };
  const open = button('Open it', () => {
    open.disabled = true;
    void (async () => {
      const got = await takeFromDrive(app, file);
      if (!got) return;
      const day = new Date(file.modifiedTime).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
      done();
      await openNew(app, got, parent, `${file.name.replace(/\.[a-z0-9]{1,5}$/i, '')}, ${day}`);
    })().finally(() => { open.disabled = false; });
  });
  const bar = h('div', { class: 'notice newer', role: 'status' }, h('span', {}, `A newer version of ${file.name} is available. It opens beside this one, and your ink stays here.`), h('span', { class: 'choices' }, open, button('Not now', done)));
  put(bar);
}
