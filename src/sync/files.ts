import { GoogleError } from '../google/client';
import type { Drive } from '../google/drive';
import type { IdbStore } from '../store/idb';
import { driveName, shaOf, type About, type Sent, type Shelf } from '../files/shelf';

const RETRY_MS = 60_000;

export interface FileHooks {
  /** A file, or what is known about one, is now on this device. */
  arrived(sha: string): void;
  /** Reads the words in a file and makes its picture. */
  describe(sha: string): Promise<void>;
  /** Files this device should hold without being asked. */
  wanted(): Promise<ReadonlySet<string>>;
  /** Files that nothing here needs, or that this device was told not to keep. */
  spare(): Promise<readonly string[]>;
  alone(work: () => Promise<void>): Promise<boolean>;
}

/**
 * Copies whole files to and from Drive. Runs after notes have synced and apart from them, so a
 * large file never holds up ink. Files never change, so there is nothing to merge.
 */
export class FileSync {
  /** Files not in Drive yet. */
  waiting = 0;
  #running: Promise<void> | null = null;
  #notBefore = 0;
  readonly #fetching = new Map<string, Promise<Blob | null>>();

  constructor(private readonly store: IdbStore, private readonly shelf: Shelf, private readonly drive: Drive, private readonly hooks: FileHooks) {}

  /** Call after each sync. Asks Drive for nothing unless something is missing on one side. */
  run(): Promise<void> {
    this.#running ??= this.#run().catch(() => { this.#notBefore = Date.now() + RETRY_MS; }).finally(() => { this.#running = null; });
    return this.#running;
  }

  /** The folder in Drive is being filled again from nothing. */
  startAgain(): Promise<void> { return this.shelf.putSent([]); }

  async #run(): Promise<void> {
    const assets = (await this.store.assets()).map((r) => r.value), held = await this.shelf.held();
    for (const { sha256 } of assets) if (held.has(sha256)) await this.hooks.describe(sha256).catch(() => {});
    const { connected, folders } = await this.store.syncState();
    if (assets.length === 0 || !connected || !folders || Date.now() < this.#notBefore) return;
    const spare = await this.hooks.spare();
    if (spare.length > 0) await this.letGo(spare);
    await this.hooks.alone(async () => {
      const known = new Set((await this.shelf.abouts()).map((a) => a.sha)), wanted = assets.every((a) => held.has(a.sha256)) ? held : await this.hooks.wanted();
      let sent = await this.shelf.sent();
      const toSend = () => assets.filter((a) => held.has(a.sha256) && !sent.get(a.sha256)?.file);
      const toSay = () => assets.filter((a) => known.has(a.sha256) && !sent.get(a.sha256)?.about);
      const toLearn = assets.filter((a) => !known.has(a.sha256)), toGet = assets.filter((a) => wanted.has(a.sha256) && !held.has(a.sha256));
      this.waiting = toSend().length;
      if (this.waiting + toSay().length + toLearn.length + toGet.length === 0) return;
      sent = await this.#look();
      this.waiting = toSend().length;

      for (const a of toLearn) {
        const id = sent.get(a.sha256)?.about;
        if (!id) continue;
        await this.shelf.putAbout(fromJson(await this.drive.read(id), a.sha256));
        this.hooks.arrived(a.sha256);
      }
      const say = toSay(), send = toSend();
      if (say.length + send.length > 0) {
        const parent = await this.#folder(folders.root);
        const [...ids] = await this.drive.newIds(say.length + send.length);
        for (const a of say) {
          const id = ids.pop()!, body = toJson((await this.shelf.about(a.sha256))!);
          await this.drive.createLarge({ id, name: `${a.sha256}.json`, kind: 'file', marks: { sha: a.sha256, role: 'about' }, parent, mime: 'application/json' }, new Blob([body]));
          await this.#note(sent, { sha: a.sha256, about: id });
        }
        for (const a of send) {
          const id = ids.pop()!, blob = await this.shelf.get(a.sha256);
          if (!blob) continue;
          await this.drive.createLarge({ id, name: driveName(a), kind: 'file', marks: { sha: a.sha256, role: 'file' }, parent, mime: a.mime }, blob);
          await this.#note(sent, { sha: a.sha256, file: id });
          this.waiting--;
        }
      }
      for (const a of toGet) if (sent.get(a.sha256)?.file) await this.get(a.sha256);
    });
  }

  /** A file from this device, or else from Drive. Null when neither has it, or Drive cannot be reached. */
  async get(sha: string): Promise<Blob | null> {
    const here = await this.shelf.get(sha);
    if (here) return here;
    let coming = this.#fetching.get(sha);
    if (!coming) {
      coming = this.#fetch(sha).catch(() => null).finally(() => this.#fetching.delete(sha));
      this.#fetching.set(sha, coming);
    }
    return coming;
  }

  /**
   * Takes files off this device. Only ones that Drive holds whole, by its own fingerprint of them, and
   * only once every change here has been sent, so nothing can still be on its way that needs them.
   * Returns whether all of them went. Drive's copies are never removed.
   */
  async letGo(shas: readonly string[]): Promise<boolean> {
    let left = 0;
    try {
      const { connected, folders } = await this.store.syncState(), held = await this.shelf.held(), here = shas.filter((s) => held.has(s));
      if (here.length === 0) return true;
      if (!connected || !folders || (await this.store.waiting()) > 0) return false;
      const sent = await this.shelf.sent();
      for (const sha of here) {
        const id = sent.get(sha)?.file;
        if (!id || (await this.drive.fingerprint(id)) !== sha) { left++; continue; }
        await this.shelf.drop(sha);
      }
    } catch { return false; }
    return left === 0;
  }

  async #fetch(sha: string): Promise<Blob | null> {
    if (!(await this.store.syncState()).connected) return null;
    let id = (await this.shelf.sent()).get(sha)?.file, looked = false;
    for (;;) {
      if (!id) {
        if (looked) return null;
        looked = true;
        id = (await this.#look()).get(sha)?.file;
        if (!id) return null;
      }
      let bytes: Uint8Array;
      try { bytes = await this.drive.read(id); } catch (error) {
        if (!(error instanceof GoogleError && error.code === 'drive 404') || looked) throw error;
        id = undefined;
        continue;
      }
      // Someone may have changed or cut short the copy in Drive. Ink must never be shown over the wrong page.
      if ((await shaOf(bytes)) !== sha) return null;
      const mime = (await this.store.assets()).find((a) => a.id === sha)?.value.mime ?? '';
      const blob = new Blob([bytes as BlobPart], { type: mime });
      await this.shelf.put(sha, blob);
      this.hooks.arrived(sha);
      return blob;
    }
  }

  /** What Drive really has, found by the marks on each file. */
  async #look(): Promise<Map<string, Sent>> {
    const sent = new Map<string, Sent>();
    for (const f of await this.drive.list('file')) {
      const { sha, role } = f.appProperties;
      if (!sha || (role !== 'file' && role !== 'about')) continue;
      const known = sent.get(sha) ?? { sha };
      known[role] ??= f.id;
      sent.set(sha, known);
    }
    await this.shelf.putSent([...sent.values()]);
    return sent;
  }

  async #note(sent: Map<string, Sent>, add: Sent): Promise<void> {
    sent.set(add.sha, { ...sent.get(add.sha), ...add });
    await this.shelf.putSent([...sent.values()]);
  }

  async #folder(root: string): Promise<string> {
    const known = (await this.drive.list('folder')).filter((f) => f.appProperties['role'] === 'files').sort((a, b) => (a.createdTime < b.createdTime ? -1 : 1))[0];
    if (known) return known.id;
    const [id] = await this.drive.newIds(1);
    await this.drive.makeFolder({ id: id!, name: 'files', marks: { role: 'files' }, parent: root });
    return id!;
  }
}

function toJson({ pages, text, thumb }: About): string {
  let binary = '';
  for (const b of thumb ?? []) binary += String.fromCharCode(b);
  return JSON.stringify({ v: 1, pages, text, thumb: thumb && btoa(binary) });
}
function fromJson(bytes: Uint8Array, sha: string): About {
  const { pages, text, thumb } = JSON.parse(new TextDecoder().decode(bytes)) as { pages: number; text: unknown[]; thumb: string | null };
  return { sha, pages: Number(pages), text: Array.isArray(text) ? text.map(String) : [], thumb: thumb ? Uint8Array.from(atob(thumb), (c) => c.charCodeAt(0)) : null };
}
