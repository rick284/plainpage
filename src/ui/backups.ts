import { makeBackup, readBackup, restoreInto, type Paint, type Restored } from '../files/backup';
import { picturePdf, type PdfPage } from '../files/pdf';
import { GoogleError } from '../google/client';
import type { Drive, DriveFile } from '../google/drive';
import { finished } from '../ink/drawn';
import { printSize } from '../model/make';
import type { Id } from '../model/types';
import type { IdbStore } from '../store/idb';
import { lookAt } from './session';

const WEEK = 7 * 24 * 3600 * 1000;
const KEEP = 8;
const HOUR = 3600 * 1000;
/** Pixels across a page in the PDFs. Enough to print at A4. */
const WIDTH = 1240;
const TALLEST = 12000;

const newestFirst = (files: DriveFile[]) => files.sort((a, b) => (a.createdTime < b.createdTime ? 1 : -1));

/** Weekly copies in Drive, copies saved by hand, and putting one back. */
export class Backups {
  #working = false;
  #notBefore = 0;

  /** `quiet` resolves when no note is open, so making the PDFs never slows the pen. */
  constructor(private readonly store: IdbStore, private readonly drive: Drive, private readonly quiet: () => Promise<void>) {}

  /** Makes this week's backup if neither device has. Called after each sync. */
  async weekly(): Promise<void> {
    if (this.#working || Date.now() < this.#notBefore) return;
    this.#working = true;
    try {
      const { backedUpAt } = await this.store.syncState();
      if (backedUpAt !== null && Date.now() - backedUpAt < WEEK) return;
      if (!(await this.store.items()).some((i) => i.kind !== 'folder')) return;
      const newest = (await this.list())[0];
      const last = newest ? Date.parse(newest.createdTime) : 0;
      if (Date.now() - last < WEEK) await this.store.changeSync((s) => { s.backedUpAt = last; });
      else await this.#toDrive();
    } catch {
      // Tried again later. Settings shows the date of the last one that worked.
      this.#notBefore = Date.now() + HOUR;
    } finally { this.#working = false; }
  }

  /** Newest first. */
  async list(): Promise<DriveFile[]> { return newestFirst(await this.drive.list('backup')); }

  async toDriveNow(): Promise<void> {
    if (this.#working) return;
    this.#working = true;
    try { await this.#toDrive(); } finally { this.#working = false; }
  }

  async #toDrive(): Promise<void> {
    const zip = await this.make();
    const { folders } = await this.store.syncState();
    const [id] = await this.drive.newIds(1);
    await this.drive.createLarge({ id: id!, name: backupName(new Date()), kind: 'backup', parent: folders!.backups, mime: 'application/zip' }, zip);
    await this.store.changeSync((s) => { s.backedUpAt = Date.now(); });
    for (const old of (await this.list()).slice(KEEP)) await this.drive.bin(old.id);
  }

  async make(): Promise<Blob> {
    await this.quiet();
    return makeBackup(await this.store.everything(), async (page, strokes, blocks) => {
      await this.quiet();
      return this.#paint(page, strokes, blocks);
    });
  }

  /** One note as a PDF in Drive. Returns the file. */
  async sendPdf(item: Id, title: string): Promise<{ id: string; name: string; mime: string }> {
    const pictures: PdfPage[] = [];
    for (const page of await this.store.pages(item)) {
      const { strokes, blocks } = await this.store.content(page.id);
      const { jpeg, width, height } = await this.#paint(page, strokes, blocks);
      pictures.push({ jpeg, pixels: { width, height }, ...printSize(page) });
    }
    const { folders } = await this.store.syncState();
    if (!folders) throw new GoogleError('offline');
    const [id] = await this.drive.newIds(1), file = { id: id!, name: `${title}.pdf`, mime: 'application/pdf' };
    await this.drive.createLarge({ ...file, kind: 'export', parent: folders.root }, new Blob([picturePdf(title, pictures) as BlobPart], { type: file.mime }));
    return file;
  }

  removeFile(id: string): Promise<void> { return this.drive.bin(id); }

  readonly #paint: Paint = async (page, strokes, blocks) => {
    const { ink, text } = lookAt(page, { strokes, blocks });
    const canvas = await finished(page, ink, Math.round(Math.min(WIDTH, (TALLEST * page.width) / page.height)), text);
    const picture = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
    if (!picture) throw new Error('A page could not be drawn');
    return { jpeg: new Uint8Array(await picture.arrayBuffer()), width: canvas.width, height: canvas.height };
  };

  async read(id: string): Promise<Uint8Array> { return this.drive.read(id); }

  /** Copies the backup into a new folder, then reads that folder back to be sure it is all there. */
  async restore(zip: Uint8Array): Promise<Restored> {
    const { made, changes } = await readBackup(zip);
    const date = made.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    const restored = restoreInto(`Restored from ${date}`, changes, made);
    await this.store.commit(restored.ops);
    const wanted = new Set(restored.ops.flatMap((op) => (op.t === 'page.put' ? [op.p.id] : [])));
    let strokes = 0;
    for (const page of wanted) strokes += (await this.store.content(page)).strokes.length;
    if (strokes !== restored.strokes) throw new Error('Some of the backup could not be read back');
    return restored;
  }
}

export function backupName(now: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}.zip`;
}
