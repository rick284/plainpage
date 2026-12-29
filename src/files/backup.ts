import { daysLeft, parentOf, pathTo, trashedBy } from '../model/library';
import { itemOps } from '../model/make';
import { play, readAll } from '../model/play';
import { ulid } from '../model/id';
import type { StoredBlock, StoredItem } from '../model/reduce';
import type { Envelope, Id, Item, Page, Placed, Stroke } from '../model/types';
import type { NewOp } from '../store/store';
import { decodeChanges, encodeChanges } from '../sync/format';
import { printSize } from '../model/make';
import { picturePdf, type PdfPage } from './pdf';
import { unzip, ZipWriter } from './zip';

const FORMAT = 1;
const DATA = 'notes.bin';
const MANIFEST = 'manifest.json';

interface Manifest {
  app: 'Plainpage';
  format: number;
  made: string;
  data: { file: string; sha256: string; changes: number };
  notebooks: { title: string; pages: number; file: string }[];
  /** The PDFs, photos and other files that pages use, when they were asked for. */
  files?: { file: string; sha256: string; type: string }[];
  /** Names of any that could not be fetched. */
  missing?: string[];
}

export interface Picture { jpeg: Uint8Array; width: number; height: number }
/** Turns a page into a picture. Passed in, because it needs a screen. */
export type Paint = (page: Page, content: { strokes: Stroke[]; blocks: StoredBlock[]; placed: Placed[] }) => Promise<Picture>;

async function sha256(bytes: Uint8Array): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** A name Windows, Android and Drive will all accept. */
const safe = (name: string) => name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/, '').slice(0, 100) || 'Untitled';

function inOrder(pages: Iterable<Page>, item: Id): Page[] {
  return [...pages].filter((p) => p.item === item).sort((a, b) => (a.order === b.order ? (a.id < b.id ? -1 : 1) : a.order < b.order ? -1 : 1));
}

/** A file that notes use. `blob` is null when it could not be had. */
export interface Original { name: string; sha256: string; blob: Blob | null }

/** Everything in one ZIP: the notes for restoring, a list of what is inside, and a PDF of each notebook. */
export async function makeBackup(everything: readonly Envelope[], paint: Paint, now = new Date(), originals?: AsyncIterable<Original>): Promise<Blob> {
  const zip = new ZipWriter(now);
  const data = await encodeChanges(everything);
  const all = readAll(play(everything)), items = new Map(all.items.map((i) => [i.id, i]));
  const ink = new Map<Id, Stroke[]>();
  for (const s of all.strokes) ink.set(s.page, [...(ink.get(s.page) ?? []), s]);

  const words = new Map<Id, StoredBlock[]>();
  for (const b of all.blocks) words.set(b.page, [...(words.get(b.page) ?? []), b]);

  const notebooks: Manifest['notebooks'] = [], names = new Set<string>();
  for (const item of all.items) {
    const pages = inOrder(all.pages, item.id);
    if (item.kind === 'folder' || pages.length === 0 || trashedBy(item, items)) continue;
    const pictures: PdfPage[] = [];
    for (const page of pages) {
      const { jpeg, width, height } = await paint(page, { strokes: ink.get(page.id) ?? [], blocks: words.get(page.id) ?? [], placed: all.placed.filter((o) => o.page === page.id) });
      pictures.push({ jpeg, pixels: { width, height }, ...printSize(page) });
    }
    const path = ['pdf', ...pathTo(item.id, items).map((i) => safe(i.title))].join('/');
    let file = `${path}.pdf`;
    for (let n = 2; names.has(file.toLowerCase()); n++) file = `${path} (${n}).pdf`;
    names.add(file.toLowerCase());
    zip.add(file, picturePdf(item.title, pictures));
    notebooks.push({ title: item.title, pages: pages.length, file });
  }
  zip.add(DATA, data);
  const files: NonNullable<Manifest['files']> = [], missing: string[] = [];
  if (originals) for await (const { name, sha256: sha, blob } of originals) {
    if (!blob) { missing.push(name); continue; }
    const file = `files/${sha}`;
    zip.add(file, new Uint8Array(await blob.arrayBuffer()), blob);
    files.push({ file, sha256: sha, type: blob.type });
  }
  const manifest: Manifest = {
    app: 'Plainpage', format: FORMAT, made: now.toISOString(),
    data: { file: DATA, sha256: await sha256(data), changes: everything.length }, notebooks, ...(originals ? { files, missing } : {}),
  };
  zip.add(MANIFEST, new TextEncoder().encode(JSON.stringify(manifest, null, 2)));
  return zip.finish();
}

export class BadBackup extends Error {}

/** Checks a backup all the way through before anything is restored from it. */
export async function readBackup(zip: Uint8Array): Promise<{ made: Date; changes: Envelope[]; files: { sha256: string; blob: Blob }[] }> {
  try {
    const text = await unzip(zip, MANIFEST);
    const manifest = JSON.parse(new TextDecoder().decode(text!)) as Manifest;
    const data = await unzip(zip, manifest.data.file);
    if (manifest.app !== 'Plainpage' || (await sha256(data!)) !== manifest.data.sha256) throw new Error('Does not match');
    const changes = await decodeChanges(data!);
    if (changes.length !== manifest.data.changes) throw new Error('Does not match');
    const files: { sha256: string; blob: Blob }[] = [];
    for (const f of manifest.files ?? []) {
      const bytes = await unzip(zip, f.file);
      if (!bytes || (await sha256(bytes)) !== f.sha256) throw new Error('Does not match');
      files.push({ sha256: f.sha256, blob: new Blob([bytes as BlobPart], { type: f.type }) });
    }
    return { made: new Date(manifest.made), changes, files };
  } catch (error) {
    throw new BadBackup('This backup is damaged, or is not a Plainpage backup.', { cause: error });
  }
}

export interface Restored { ops: NewOp[]; notebooks: number; pages: number; strokes: number; folder: Id }

/**
 * Copies a backup into a new folder. Everything gets a new id, so notes on the device now can never
 * be changed by it. What was in Trash goes in a folder of its own.
 */
export function restoreInto(title: string, changes: readonly Envelope[], made: Date): Restored {
  const all = readAll(play(changes)), items = new Map(all.items.map((i) => [i.id, i]));
  const folder = ulid(), bin = ulid();
  const ops: NewOp[] = [...itemOps(folder, { kind: 'folder', parent: null, title })];
  const kept = all.items.filter((i) => {
    const by = trashedBy(i, items);
    return !by || daysLeft(Math.max(by.trashedAt!, by.changedAt), made.getTime()) > 0;
  });
  if (kept.some((i) => i.trashedAt)) ops.push(...itemOps(bin, { kind: 'folder', parent: folder, title: 'Was in Trash' }));

  const itemIds = new Map(kept.map((i) => [i.id, ulid()]));
  const parent = (i: StoredItem): Id => (i.trashedAt ? bin : itemIds.get(parentOf(i, items) ?? '') ?? folder);
  for (const i of kept) {
    const { id, changedAt: _, trashedAt: __, doc: ___, ...fields } = i;
    ops.push(...itemOps(itemIds.get(id)!, { ...fields, parent: parent(i) } as Partial<Item>));
  }
  const pageIds = new Map<Id, Id>();
  // The printed heading comes back, but the calendar goes on opening the original note.
  for (const { changedAt: _, event: __, ...page } of all.pages) {
    const item = itemIds.get(page.item);
    if (!item) continue;
    const id = ulid();
    pageIds.set(page.id, id);
    ops.push({ t: 'page.put', p: { ...page, id, item } });
  }
  for (const a of all.assets) ops.push({ t: 'asset.put', a: a.value });
  const blockIds = new Map(all.blocks.map((b) => [b.id, ulid()]));
  for (const { conflictWith: _, ...b } of all.blocks) {
    const page = pageIds.get(b.page);
    if (page) ops.push({ t: 'block.put', b: { ...b, id: blockIds.get(b.id)!, page } });
  }
  for (const o of all.placed) {
    const page = pageIds.get(o.page);
    if (page) ops.push({ t: 'placed.put', o: { ...o, id: ulid(), page } });
  }
  let strokes = 0;
  // Oldest first, so new ids keep what is drawn on top.
  for (const { anchor, ...s } of all.strokes) {
    const page = pageIds.get(s.page), beside = anchor && blockIds.get(anchor.block);
    if (!page) continue;
    ops.push({ t: 'stroke.add', s: { ...s, id: ulid(), page, ...(beside ? { anchor: { ...anchor, block: beside } } : {}) } });
    strokes++;
  }
  return { ops, folder, strokes, pages: pageIds.size, notebooks: kept.filter((i) => i.kind !== 'folder').length };
}
