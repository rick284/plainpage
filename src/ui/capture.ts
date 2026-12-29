import { Notebook, Plus } from 'lucide';
import { describe, store } from '../files/bring';
import type { Bounds } from '../ink/brush';
import { pageLink } from '../ink/cards';
import { inOrder, paintSheet } from '../ink/drawn';
import { ready } from '../ink/pictures';
import { trashedBy } from '../model/library';
import { ulid } from '../model/id';
import { bareHeight, bareWidth, itemOps, newPage, sizeOf } from '../model/make';
import { orderBetween } from '../model/order';
import type { Id, Page, Placed } from '../model/types';
import type { NewOp } from '../store/store';
import { during } from './bring';
import { deviceSize, lastPaper, remember, type App } from './context';
import { choose } from './dialog';
import { lookAt, topPicture, type DocumentSession } from './session';

/** Dots to a page unit, enough to print sharply, and the most either way. */
const SHARP = 2, LARGEST = 4096;
const LEAST = 40, GAP = 48, FOOT = 96, RECENT = 10;

/** What was circled, as a picture just as it looks. */
async function taken(session: DocumentSession, area: Bounds): Promise<Blob> {
  const { page } = session, ink = session.visible(), w = area.x1 - area.x0, high = area.y1 - area.y0, k = Math.min(SHARP, LARGEST / w, LARGEST / high);
  const text = session.layout(), canvas = document.createElement('canvas');
  canvas.width = Math.round(w * k);
  canvas.height = Math.round(high * k);
  const ctx = canvas.getContext('2d', { alpha: false })!;
  await ready(page, ink, k, area);
  ctx.setTransform(k, 0, 0, k, -area.x0 * k, -area.y0 * k);
  paintSheet(ctx, page, inOrder(page, ink), area, text);
  // Photos would make very large PNG files.
  const photo = page.background || ink.some((d) => d.picture?.kind === 'image');
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, photo ? 'image/jpeg' : 'image/png', 0.92));
  if (!blob) throw new Error('No picture');
  return blob;
}

/** Below what is on the last page, if there is room, or else on a new page after it. */
async function placeIn(app: App, item: Id, size: { w: number; h: number }): Promise<{ page: Page; fresh: boolean; number: number; at: Pick<Placed, 'x' | 'y' | 'w' | 'h' | 'order'> }> {
  const pages = await app.store.pages(item), last = pages.at(-1) ?? null;
  const fit = (page: Page, top: number) => { const k = Math.min(1, (page.width * 0.86) / size.w, (page.height - top - FOOT) / size.h), w = size.w * k; return { w, h: size.h * k, x: (page.width - w) / 2, y: top }; };
  if (last && !last.background) {
    const { ink, text } = lookAt(last, await app.store.content(last.id));
    const top = Math.max(last.heading?.height ?? 0, text?.bottom ?? 0, ...ink.map((d) => d.bounds.y1)) + GAP, room = last.height - top - FOOT;
    if (room >= size.h * Math.min(1, (last.width * 0.86) / size.w)) return { page: last, fresh: false, number: pages.length, at: { ...fit(last, top), order: orderBetween(topPicture(ink), null) } };
  }
  const shape = last ? { width: bareWidth(last), height: sizeOf(last)?.height ?? bareHeight(last) } : deviceSize(app.phone);
  const page = newPage(item, { width: shape.width, height: shape.height, paper: last ? (last.background ? 'plain' : last.paper) : lastPaper() }, last);
  return { page, fresh: true, number: pages.length + 1, at: { ...fit(page, GAP * 2), order: orderBetween(null, null) } };
}

/** Puts a picture of part of the page into another note, with a way back to this page. Returns something to say. */
export async function capture(app: App, session: DocumentSession, title: string, loop: readonly { x: number; y: number }[]): Promise<string | null> {
  const { page } = session, xs = loop.map((p) => p.x), ys = loop.map((p) => p.y);
  const area = { x0: Math.max(0, Math.floor(Math.min(...xs))), y0: Math.max(0, Math.floor(Math.min(...ys))), x1: Math.min(page.width, Math.ceil(Math.max(...xs))), y1: Math.min(page.height, Math.ceil(Math.max(...ys))) };
  if (area.x1 - area.x0 < LEAST || area.y1 - area.y0 < LEAST) return 'That was too small. Choose Capture again and circle a larger part.';
  const name = `From ${title}, page ${session.index + 1}`;
  const files = [page.background?.file, ...session.visible().map((d) => (d.picture?.kind === 'image' ? d.picture.file : undefined))].filter((f) => f !== undefined);
  for (const f of new Set(files)) if (!(await app.files.get(f))) return 'The file on this page is not on this device yet. It comes when Google Drive can be reached.';
  const blob = await taken(session, area);
  await app.saver.idle();
  const items = await app.store.items(), all = new Map(items.map((i) => [i.id, i]));
  const notes = items.filter((i) => i.kind !== 'folder' && i.id !== session.item && !trashedBy(i, all)).sort((a, b) => b.changedAt - a.changedAt).slice(0, RECENT);
  const to = await choose<Id | ''>('Put this part of the page in', [{ label: 'New notebook', value: '', node: Plus }, ...notes.map((i) => ({ label: i.title, value: i.id, node: Notebook }))]);
  if (to === null) return null;
  const asset = await during('Saving the picture', store(app.shelf, blob, `${name}.${blob.type === 'image/png' ? 'png' : 'jpg'}`, blob.type, { kind: 'device', fetchedAt: Date.now() }));
  const item = to || ulid(), { page: on, fresh, number, at } = await placeIn(app, item, { w: area.x1 - area.x0, h: area.y1 - area.y0 });
  const layer = on.layers.findLast((l) => l.visible) ?? on.layers[0]!, called = to ? all.get(to)!.title : name;
  const ops: NewOp[] = [
    { t: 'asset.put', a: asset }, ...(to ? [] : itemOps(item, { kind: 'notebook', parent: null, title: called })), ...(fresh ? [{ t: 'page.put' as const, p: on }] : []),
    { t: 'placed.put', o: { ...at, id: ulid(), page: on.id, layer: layer.id, kind: 'image', file: asset.sha256, url: pageLink(page.id), title: name, angle: 0 } },
  ];
  app.saver.save(ops);
  await app.saver.idle();
  void describe(app.shelf, asset.sha256).catch(() => {});
  void app.files.run();
  if (await choose(`It is in ${called}, on page ${number}.`, [{ label: 'Go there', value: true }])) {
    remember(`page:${item}`, on.id);
    app.go(`item/${item}`);
  }
  return null;
}
