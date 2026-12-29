import { kindOf } from '../files/bring';
import { officeOf } from '../files/office';
import { pageIn, webLink } from '../ink/cards';
import { trashedBy } from '../model/library';
import type { Placed } from '../model/types';
import { handOver, openNew, take } from './bring';
import { remember, type App } from './context';
import { choose } from './dialog';

/** Opens what a card stands for, or the page a picture was taken from. Returns something to say, if anything needs saying. */
export async function openPlaced(app: App, { url, file, title }: Placed, show: (page: string) => boolean): Promise<string | null> {
  const page = pageIn(url), link = webLink(url);
  if (page) {
    if (show(page)) return null;
    const items = new Map((await app.store.items()).map((i) => [i.id, i])), at = (await app.store.written()).pages.find((p) => p.id === page), item = at && items.get(at.item);
    if (!item || trashedBy(item, items)) return 'The page it was taken from has been deleted, or has not arrived on this device yet.';
    remember(`page:${item.id}`, page);
    app.go(`item/${item.id}`);
    return null;
  }
  if (link) { window.open(link, '_blank', 'noopener,noreferrer'); return null; }
  const blob = file && (await app.files.get(file));
  if (!blob) return 'This file is not on this device yet. It comes when Google Drive can be reached.';
  const start = new Uint8Array(await blob.slice(0, 2048).arrayBuffer()), asset = (await app.store.assets()).find((a) => a.id === file)?.value;
  // Never opened inside the app itself, where a web page or a drawing with scripts could reach the notes.
  const whole = new File([blob], asset?.name ?? title, { type: blob.type || 'application/octet-stream' });
  if (kindOf(start) || officeOf(start, whole.name)) {
    const how = await choose<'open' | 'save'>(title, [{ label: 'Open to write on', value: 'open', note: 'As a document of its own' }, { label: 'Save or share the file', value: 'save' }]);
    if (!how) return null;
    if (how === 'open') {
      const items = new Map((await app.store.items()).map((i) => [i.id, i]));
      const made = (await app.store.written()).pages.find((p) => p.background?.file === file && items.get(p.item)?.kind === 'pdf' && !trashedBy(items.get(p.item)!, items));
      if (made) { app.go(`item/${made.item}`); return null; }
      const got = await take(app, whole, asset?.origin);
      if (got) await openNew(app, got, null);
      return null;
    }
  }
  return (await handOver(whole)) === 'saved' ? 'Saved with your downloads. Open it from there.' : null;
}
