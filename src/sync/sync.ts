import { GoogleError } from '../google/client';
import type { Drive, DriveFile } from '../google/drive';
import type { Envelope } from '../model/types';
import type { IdbStore, Touched } from '../store/idb';
import type { SyncState, Upload } from '../store/uploads';
import { decodeChanges, encodeChanges, NewerFormat } from './format';

export type SyncKind =
  | 'off' | 'ok' | 'offline' | 'reconnect' | 'setup'
  /** Drive has no room. */
  | 'full'
  /** The Plainpage folder was deleted in Drive. */
  | 'gone'
  /** The other device has a newer version of the app. */
  | 'update'
  /** Some files from the other device are missing or damaged. */
  | 'gap'
  | 'trouble';
export interface SyncStatus { kind: SyncKind; working: boolean; waiting: number; at: number | null }

const QUIET_MS = 3000;
const EVERY_MS = 45_000;
const LONGEST_WAIT = 5 * 60_000;
/** Files can show up in Drive's lists a little late, so each look goes back this far. */
const OVERLAP_MS = 10 * 60_000;
const FOLDER_CHECK_MS = 10 * 60_000;
const FILE_CHANGES = 500;
const FILE_BYTES = 1_500_000;
const JOIN_FILES = 50;
const ONCE = 6;

const README = `Your Plainpage notes.

"changes" holds everything written in Plainpage, in a form only the app can read.
Please do not rename, edit or delete anything in it: your devices use it to stay in step.

"backups" holds weekly copies. Each has your notebooks as PDFs, which open anywhere,
and the ink itself, which Plainpage can restore from its Settings.
`;

class Stop extends Error { constructor(readonly kind: SyncKind) { super(kind); } }

export interface SyncHooks {
  status(status: SyncStatus): void;
  /** Notes changed on another device are now saved on this one. */
  arrived(touched: Touched): void;
  /** Runs `work` unless another window is already syncing. */
  alone(work: () => Promise<void>): Promise<boolean>;
  /** False while the app is hidden. Nothing is fetched then. */
  awake(): boolean;
}

/** Sends this device's changes to Drive and takes in the other's. The notes themselves never wait for it. */
export class Sync {
  status: SyncStatus = { kind: 'off', working: false, waiting: 0, at: null };
  #timer: ReturnType<typeof setTimeout> | undefined;
  #counting: ReturnType<typeof setTimeout> | undefined;
  #running: Promise<void> | null = null;
  #again = false;
  #failures = 0;
  #foldersChecked = 0;
  #fullLook = true;

  constructor(private readonly store: IdbStore, private readonly drive: Drive, private readonly hooks: SyncHooks) {}

  /** Reads where things stood last time. Syncs if this device is connected. */
  async start(): Promise<void> {
    const state = await this.store.syncState();
    this.#report({ kind: state.connected ? 'ok' : 'off', at: state.syncedAt, waiting: await this.store.waiting() });
    if (state.connected) await this.now();
  }

  async connect(): Promise<void> {
    await this.store.changeSync((s) => { s.connected = true; });
    this.drive.forget();
    this.#failures = 0;
    this.#report({ kind: 'ok' });
    await this.now();
  }

  async disconnect(): Promise<void> {
    await this.store.changeSync((s) => { s.connected = false; });
    await this.#running;
    clearTimeout(this.#timer);
    this.drive.forget();
    this.#report({ kind: 'off' });
  }

  /** Something was saved. Waits for a pause in the writing. */
  changed(): void {
    clearTimeout(this.#counting);
    this.#counting = setTimeout(() => void this.store.waiting().then((waiting) => this.#report({ waiting }), () => {}), 500);
    if (this.status.kind !== 'off' && this.#failures === 0) this.#later(QUIET_MS);
  }

  /** Fills an empty Drive folder from this device, after the old one was deleted. */
  async startAgain(): Promise<void> {
    await this.#running;
    await this.hooks.alone(async () => {
      await this.store.newStream([], true, 0);
      this.#foldersChecked = 0;
      this.#fullLook = true;
    });
    await this.now();
  }

  #later(ms: number): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => { if (this.hooks.awake()) void this.now(); }, ms);
  }

  #report(change: Partial<SyncStatus>): void {
    this.status = { ...this.status, ...change };
    this.hooks.status(this.status);
  }

  /** Syncs now, or once more after the sync under way. */
  now(): Promise<void> {
    if (this.#running) {
      this.#again = true;
      return this.#running;
    }
    this.#running = (async () => {
      do {
        this.#again = false;
        await this.#run();
      } while (this.#again && this.#failures === 0);
      this.#running = null;
    })();
    return this.#running;
  }

  async #run(): Promise<void> {
    clearTimeout(this.#timer);
    let wait = EVERY_MS;
    try {
      if (!(await this.store.syncState()).connected) { this.#report({ kind: 'off' }); return; }
      this.#report({ working: true });
      const alone = await this.hooks.alone(async () => {
        // Being hidden may be followed by being frozen, so sending comes first and is all there is.
        if (!this.hooks.awake() && !this.#fullLook) { await this.#push(); return; }
        this.#tell(await this.store.learnUnknown());
        await this.#checkFolders();
        await this.#pull(this.#fullLook);
        this.#fullLook = false;
        await this.#push();
        await this.#join();
        const { syncedAt } = await this.store.changeSync((s) => { s.syncedAt = Date.now(); });
        this.#report({ kind: 'ok', at: syncedAt });
      });
      if (!alone) wait = QUIET_MS * 3;
      this.#failures = 0;
    } catch (error) {
      this.#failures++;
      wait = Math.min(LONGEST_WAIT, QUIET_MS * 2 ** this.#failures);
      const kind = kindOf(error);
      if (kind !== null) this.#report({ kind });
      // These need the person, or an update. Looking less often is enough.
      if (kind === 'reconnect' || kind === 'setup' || kind === 'gone' || kind === 'update') wait = LONGEST_WAIT;
    } finally {
      this.#report({ working: false, waiting: await this.store.waiting().catch(() => this.status.waiting) });
      if (this.status.kind !== 'off') this.#later(wait);
    }
  }

  #tell(touched: Touched): void {
    if (touched.pages.size + touched.items.size > 0) this.hooks.arrived(touched);
  }

  async #ids(count: number): Promise<string[]> {
    let taken: string[] = [];
    const { ids } = await this.store.syncState();
    const fresh = ids.length < count ? await this.drive.newIds(100) : [];
    await this.store.changeSync((s) => {
      s.ids.push(...fresh);
      taken = s.ids.splice(0, count);
    });
    return taken;
  }

  // Folders

  async #checkFolders(): Promise<void> {
    const { folders } = await this.store.syncState();
    if (folders) {
      if (Date.now() - this.#foldersChecked < FOLDER_CHECK_MS) return;
      for (const id of [folders.root, folders.ops]) {
        const file = await this.drive.get(id);
        if (!file || file.trashed) throw new Stop('gone');
      }
      this.#foldersChecked = Date.now();
      return;
    }
    // Both devices may make a set at the same moment. That does no harm: files are found by their marks.
    const found = await this.drive.list('folder');
    const oldest = (role: string) => found.filter((f) => f.appProperties['role'] === role)
      .sort((a, b) => (a.createdTime < b.createdTime ? -1 : 1))[0]?.id;
    const make = async (role: string, name: string, parent?: string) => {
      const known = oldest(role);
      if (known) return known;
      const [id] = await this.#ids(1);
      await this.drive.makeFolder({ id: id!, name, marks: { role }, ...(parent ? { parent } : {}) });
      return id!;
    };
    const isNew = !oldest('root');
    const root = await make('root', 'Plainpage');
    const ops = await make('changes', 'changes', root);
    const backups = await make('backups', 'backups', root);
    if (isNew) {
      const [id] = await this.#ids(1);
      await this.drive.create({ id: id!, name: 'README.txt', kind: 'readme', parent: root, mime: 'text/plain' }, new TextEncoder().encode(README));
    }
    await this.store.changeSync((s) => { s.folders = { root, ops, backups }; });
    this.#foldersChecked = Date.now();
  }

  // Taking in

  async #pull(everything: boolean): Promise<void> {
    const state = await this.store.syncState();
    const files = await this.drive.list('changes', everything ? null : state.since);
    if (await this.#wentBack(state, files)) return this.#pull(true);

    let missing = false, damaged = false, newer = false;
    for (const [stream, list] of byStream(files)) {
      if (stream === state.stream) continue;
      const plan = nextFiles(list, state.applied[stream] ?? 0);
      missing ||= plan.missing;
      try {
        for (let i = 0; i < plan.files.length; i += ONCE) {
          const group = plan.files.slice(i, i + ONCE);
          const contents = await Promise.all(group.map((f) => this.drive.read(f.id)));
          for (const [k, bytes] of contents.entries()) {
            let changes: Envelope[];
            try { changes = await decodeChanges(bytes); } catch (error) {
              if (error instanceof NewerFormat) newer = true; else damaged = true;
              break;
            }
            this.#tell(await this.store.receive(stream, range(group[k]!).to, changes));
          }
          if (newer || damaged) break;
        }
      } catch (error) {
        // Joined into a larger file since it was listed. Looking again finds that one.
        if (!(error instanceof GoogleError && error.code === 'drive 404')) throw error;
        missing = true;
      }
    }
    if (newer) throw new Stop('update');
    if (missing && !everything) return this.#pull(true);
    // Not remembered as looked at, so the next look covers the same files again.
    if (missing || damaged) { await this.#push(); throw new Stop('gap'); }
    const last = files.at(-1)?.modifiedTime;
    if (last) await this.store.changeSync((s) => { s.since = new Date(Date.parse(last) - OVERLAP_MS).toISOString(); });
  }

  /**
   * Files in this device's name that it does not remember mean its storage was put back to an earlier
   * state. Carrying on would give two files the same number, and the other device would skip one.
   */
  async #wentBack(state: SyncState, files: readonly DriveFile[]): Promise<boolean> {
    const uploads = await this.store.uploads();
    const known = new Set(uploads.flatMap((u) => [u.id, ...u.replaces]));
    // Lists can still show small files for a moment after they were joined and cleared away.
    const covered = (f: DriveFile) => uploads.some((u) => u.sent && u.from <= range(f).from && u.to >= range(f).to);
    const strange = files.filter((f) => f.appProperties['stream'] === state.stream && !known.has(f.id) && !covered(f));
    if (strange.length === 0) return false;
    const unsent = await Promise.all(uploads.filter((u) => !u.sent && u.replaces.length === 0).map((u) => decodeChanges(u.bytes!)));
    await this.store.newStream(unsent.flat(), false, Math.min(...strange.map((f) => range(f).from)) - 1);
    return true;
  }

  // Sending

  async #push(): Promise<void> {
    for (;;) {
      for (const upload of await this.store.uploads()) if (!upload.sent) await this.#send(upload);
      const waiting = await this.store.outbox();
      if (waiting.length === 0) return;
      for (const group of inGroups(waiting)) {
        const [id] = await this.#ids(1);
        const { next } = await this.store.syncState();
        const upload: Upload = { id: id!, from: next, to: next, count: group.length, bytes: await encodeChanges(group), sent: false, replaces: [] };
        // Fixed on disk before it is sent, so being killed at any point can only cause a repeat.
        if (!(await this.store.pack(upload, group.map((e) => e.opId)))) break;
        await this.#send(upload);
        this.#report({ waiting: await this.store.waiting() });
      }
    }
  }

  async #send(upload: Upload): Promise<void> {
    const { stream, folders } = await this.store.syncState();
    const number = (n: number) => String(n).padStart(6, '0');
    const name = `${stream}-${number(upload.from)}${upload.to > upload.from ? `-${number(upload.to)}` : ''}.bin`;
    try {
      await this.drive.create({
        id: upload.id, name, kind: 'changes', parent: folders!.ops, mime: 'application/octet-stream',
        marks: { stream, from: String(upload.from), to: String(upload.to) },
      }, upload.bytes!);
    } catch (error) {
      // The folder it belongs in has gone.
      if (error instanceof GoogleError && error.code === 'drive 404') throw new Stop('gone');
      throw error;
    }
    // A joined file is never joined again, so its contents need not be kept here.
    await this.store.changeUploads([{ ...upload, sent: true, bytes: upload.replaces.length > 0 ? null : upload.bytes }]);
  }

  /** Puts many small files into one holding exactly the same changes, then clears the small ones away. */
  async #join(): Promise<void> {
    const uploads = await this.store.uploads();
    const replaced = new Set(uploads.flatMap((u) => u.replaces));
    const small = uploads.filter((u) => u.sent && u.bytes && !replaced.has(u.id));
    const total = small.reduce((sum, u) => sum + u.count, 0);
    if (small.length >= JOIN_FILES || (small.length > 1 && total >= FILE_CHANGES)) {
      const group: Upload[] = [];
      let size = 0;
      for (const u of small) {
        if (group.length > 0 && (size + u.bytes!.length > FILE_BYTES || u.from !== group.at(-1)!.to + 1)) break;
        group.push(u);
        size += u.bytes!.length;
      }
      const [id] = await this.#ids(1);
      const changes = group.length > 1 ? await encodeChanges((await Promise.all(group.map((u) => decodeChanges(u.bytes!)))).flat()) : group[0]!.bytes!;
      if (group.length > 1) {
        const joined: Upload = {
          id: id!, from: group[0]!.from, to: group.at(-1)!.to, count: group.reduce((sum, u) => sum + u.count, 0), bytes: changes, sent: false,
          replaces: group.map((u) => u.id),
        };
        await this.store.changeUploads([joined]);
        await this.#send(joined);
      } else {
        // Already as large as a file gets.
        await this.store.changeUploads([{ ...group[0]!, bytes: null }]);
      }
    }
    for (const u of await this.store.uploads()) {
      if (!u.sent || u.replaces.length === 0) continue;
      for (const old of u.replaces) await this.drive.bin(old);
      await this.store.changeUploads([{ ...u, replaces: [] }], u.replaces);
    }
  }
}

function kindOf(error: unknown): SyncKind | null {
  if (error instanceof Stop) return error.kind;
  if (!(error instanceof GoogleError)) return 'trouble';
  switch (error.code) {
    case 'offline': return 'offline';
    case 'reconnect': case 'signed-out': return 'reconnect';
    case 'settings': return 'setup';
    case 'full': return 'full';
    // It will pass. Say nothing yet.
    case 'busy': case 'google': return null;
    default: return 'trouble';
  }
}

const range = (f: DriveFile) => ({ from: Number(f.appProperties['from']), to: Number(f.appProperties['to']) });

function byStream(files: readonly DriveFile[]): Map<string, DriveFile[]> {
  const streams = new Map<string, DriveFile[]>();
  for (const f of files) {
    const stream = f.appProperties['stream'];
    const { from, to } = range(f);
    if (!stream || !(from >= 1) || !(to >= from)) continue;
    streams.set(stream, [...(streams.get(stream) ?? []), f]);
  }
  return streams;
}

/**
 * The files to read, in order with no number skipped. Knowing one change from a device must mean
 * knowing every earlier one, because deleting a page relies on it.
 */
export function nextFiles(list: readonly DriveFile[], done: number): { files: DriveFile[]; missing: boolean } {
  const files: DriveFile[] = [];
  for (;;) {
    // The one reaching furthest, so a joined file is read in place of the small ones inside it.
    const next = list.filter((f) => range(f).from <= done + 1 && range(f).to > done).sort((a, b) => range(b).to - range(a).to)[0];
    if (!next) break;
    files.push(next);
    done = range(next).to;
  }
  return { files, missing: list.some((f) => range(f).from > done + 1) };
}

function inGroups(changes: readonly Envelope[]): Envelope[][] {
  const groups: Envelope[][] = [];
  let size = 0;
  for (const e of changes) {
    const { op } = e;
    const ink = op.t === 'stroke.add' ? [op.s] : op.t === 'stroke.replace' ? op.add : [];
    const bytes = 300 + ink.reduce((sum, s) => sum + 300 + s.points.length * 1.4, 0);
    const last = groups.at(-1);
    if (!last || last.length >= FILE_CHANGES || size + bytes > FILE_BYTES) { groups.push([e]); size = bytes; }
    else { last.push(e); size += bytes; }
  }
  return groups;
}
