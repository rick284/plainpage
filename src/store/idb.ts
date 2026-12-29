import { ulid } from '../model/id';
import { toEnvelopes } from '../model/play';
import {
  readBlocks, readDeleted, readItem, readPage, readPlaceable, readStrokes, reduce, targets, TABLES,
  type AssetRecord, type DeletedPage, type Records, type StoredBlock, type StoredItem, type StoredPage, type Table,
} from '../model/reduce';
import type { Envelope, Id, Op, Placed, Seen } from '../model/types';
import type { NewOp, PageContent, Store } from './store';
import { freshState, type SyncState, type Upload } from './uploads';

export const DATABASE = 'plainpage';
const VERSION = 2;

interface ClockState { device: Id; seen: Seen }
interface Entry { opId: Id; op: NewOp }
type Loaded = Map<string, { table: Table; record: Records[Table] | undefined }>;
/** Pages and items that changes from another device touched. */
export interface Touched { pages: Set<Id>; items: Set<Id> }

const done = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new Error('Storage did not answer'));
});

/** Each step runs once, in order, when a device's database is older than the app. Never edit a released step. */
function migrate(db: IDBDatabase, from: number): void {
  if (from < 1) {
    for (const table of TABLES) {
      const store = db.createObjectStore(table, { keyPath: 'id' });
      if (table === 'strokes' || table === 'placed' || table === 'blocks') store.createIndex('page', 'page');
    }
    // Changes safely on disk but not yet filed into the tables above. Normally empty.
    db.createObjectStore('journal', { autoIncrement: true });
    // Everything not yet put into a file for Drive.
    db.createObjectStore('outbox', { keyPath: 'opId' });
    db.createObjectStore('meta');
  }
  if (from < 2) {
    db.createObjectStore('uploads', { keyPath: 'id' });
    // Changes made by a newer version of the app, kept until this one is updated.
    db.createObjectStore('unknown', { keyPath: 'opId' });
  }
}

export class IdbStore implements Store {
  #db: Promise<IDBDatabase> | null = null;

  constructor(private readonly name = DATABASE) {}

  #open(): Promise<IDBDatabase> {
    this.#db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(this.name, VERSION);
      request.onupgradeneeded = (e) => migrate(request.result, e.oldVersion);
      request.onsuccess = () => {
        const db = request.result;
        // If the browser drops the connection, the next call opens a new one.
        db.onclose = () => { this.#db = null; };
        db.onversionchange = () => { db.close(); this.#db = null; };
        resolve(db);
      };
      request.onerror = () => reject(request.error ?? new Error('Storage did not open'));
    }).catch((error: unknown) => {
      this.#db = null;
      throw error;
    });
    return this.#db;
  }

  /**
   * Puts the changes on disk in the journal, in one write with nothing to read first. The write
   * leaves the page in the same moment the pen lifts, so it survives the page being killed.
   */
  async commit(ops: readonly NewOp[]): Promise<void> {
    if (ops.length === 0) return;
    const db = await this.#open();
    const entries = ops.map((op): Entry => ({ opId: ulid(), op }));
    await this.#transact(db, ['journal'], (tx) => { tx.objectStore('journal').add(entries); });
    // The ink is safe now. If filing fails, it is tried again at the next change or the next read.
    void this.#file().catch(() => {});
  }

  #filing: Promise<void> = Promise.resolve();

  /** Moves the journal into the tables and the outbox, each change exactly once. */
  #file(): Promise<void> {
    this.#filing = this.#filing.catch(() => {}).then(async () => {
      const db = await this.#open();
      await this.#transact(db, [...TABLES, 'journal', 'outbox', 'meta'], async (tx) => {
        const journal = tx.objectStore('journal');
        const entries = ((await done(journal.getAll())) as Entry[][]).flat();
        if (entries.length === 0) return;
        await this.#write(tx, entries);
        journal.clear();
      });
    });
    return this.#filing;
  }

  async #transact(db: IDBDatabase, stores: string[], work: (tx: IDBTransaction) => void | Promise<void>): Promise<void> {
    // 'strict' waits for the disk. Chrome's default only waits for the operating system.
    const tx = db.transaction(stores, 'readwrite', { durability: 'strict' });
    const saved = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Changes could not be saved'));
    });
    try {
      const working = work(tx);
      if (working) await working;
      tx.commit();
    } catch (error) {
      // All or nothing.
      try { tx.abort(); } catch { /* Already ended. */ }
      await saved.catch(() => {});
      throw error;
    }
    return saved;
  }

  /** Reads every record these operations change. */
  async #load(tx: IDBTransaction, ops: readonly Op[]): Promise<Loaded> {
    const reads = new Map<string, Promise<[string, { table: Table; record: Records[Table] | undefined }]>>();
    for (const op of ops) {
      for (const [table, id] of targets(op)) {
        const key = `${table}/${id}`;
        if (!reads.has(key)) {
          reads.set(key, done(tx.objectStore(table).get(id)).then((record) => [key, { table, record: record as Records[Table] | undefined }]));
        }
      }
    }
    return new Map(await Promise.all(reads.values()));
  }

  #reduceInto(loaded: Loaded, envelope: Envelope): void {
    for (const [table, id] of targets(envelope.op)) {
      const entry = loaded.get(`${table}/${id}`)!;
      entry.record = reduce(table, id, entry.record, envelope);
    }
  }

  #putAll(tx: IDBTransaction, loaded: Loaded): void {
    for (const { table, record } of loaded.values()) if (record) tx.objectStore(table).put(record);
  }

  async #clock(tx: IDBTransaction): Promise<ClockState> {
    return ((await done(tx.objectStore('meta').get('clock'))) as ClockState | undefined) ?? { device: ulid(), seen: {} };
  }

  async #write(tx: IDBTransaction, entries: readonly Entry[]): Promise<void> {
    // The clock is read and moved on inside the transaction, so two open windows never share a number.
    const [clock, loaded] = await Promise.all([this.#clock(tx), this.#load(tx, entries.map((e) => e.op as Op))]);
    for (const { opId, op: newOp } of entries) {
      const own = { [clock.device]: clock.seen[clock.device] ?? 0 };
      const op = (newOp.t === 'page.remove' ? { ...newOp, seen: { ...clock.seen } }
        : newOp.t === 'block.put' || newOp.t === 'block.remove' ? { ...newOp, seen: { ...newOp.seen, ...own } } : newOp) as Op;
      const n = Math.max(0, ...Object.values(clock.seen)) + 1;
      clock.seen[clock.device] = n;
      const envelope: Envelope = { v: 1, opId, clock: { n, device: clock.device }, op };
      this.#reduceInto(loaded, envelope);
      tx.objectStore('outbox').put(envelope);
    }
    this.#putAll(tx, loaded);
    tx.objectStore('meta').put(clock, 'clock');
  }

  async #all<T extends Table>(table: T, page?: Id): Promise<Records[T][]> {
    // Anything left in the journal by a crash is filed before it can be missed.
    await this.#file();
    const store = (await this.#open()).transaction(table).objectStore(table);
    return (await done(page === undefined ? store.getAll() : store.index('page').getAll(page))) as Records[T][];
  }

  async items(): Promise<StoredItem[]> {
    const items = (await this.#all('items')).map(readItem).filter((item) => item !== null);
    // Writing on a page counts as changing its notebook.
    const byId = new Map(items.map((item) => [item.id, item]));
    for (const record of await this.#all('pages')) {
      const page = readPage(record), item = page && byId.get(page.item);
      if (item) item.changedAt = Math.max(item.changedAt, page.changedAt);
    }
    return items;
  }

  async pages(item: Id): Promise<StoredPage[]> {
    return (await this.#all('pages')).map(readPage)
      .filter((page) => page?.item === item).map((page) => page!)
      .sort((a, b) => (a.order === b.order ? (a.id < b.id ? -1 : 1) : a.order < b.order ? -1 : 1));
  }

  /** Pages made for meetings, oldest first. */
  async meetingPages(): Promise<StoredPage[]> {
    return (await this.#all('pages')).map(readPage).filter((page) => page?.event).map((page) => page!).sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  async content(page: Id): Promise<PageContent> {
    // Read first. Claiming to have seen too little keeps an extra copy; too much would lose one.
    const clock = (await this.getMeta('clock')) as ClockState | undefined;
    const [strokes, placed, blocks] = await Promise.all([
      this.#all('strokes', page), this.#all('placed', page), this.#all('blocks', page),
    ]);
    return { strokes: readStrokes(strokes), placed: readPlaceable(placed), blocks: readBlocks(blocks), seen: clock?.seen ?? {} };
  }

  /** Every page, all typed text and every picture, for searching. */
  async written(): Promise<{ pages: StoredPage[]; blocks: StoredBlock[]; placed: Placed[] }> {
    const [pages, blocks, placed] = await Promise.all([this.#all('pages'), this.#all('blocks'), this.#all('placed')]);
    return { pages: pages.map(readPage).filter((p) => p !== null), blocks: readBlocks(blocks), placed: readPlaceable(placed) };
  }

  /** How many pieces of ink have been put on each page, without reading them. */
  async inkCounts(pages: readonly Id[]): Promise<Map<Id, number>> {
    await this.#file();
    const index = (await this.#open()).transaction('strokes').objectStore('strokes').index('page');
    return new Map(await Promise.all(pages.map(async (p) => [p, await done(index.count(p))] as const)));
  }

  assets(): Promise<AssetRecord[]> {
    return this.#all('assets');
  }

  async deletedPages(): Promise<DeletedPage[]> {
    return (await this.#all('pages')).map(readDeleted).filter((d) => d !== null).sort((a, b) => b.removedAt - a.removedAt);
  }

  /** Every record as operations, for a backup. */
  async everything(): Promise<Envelope[]> {
    await this.#file();
    const tx = (await this.#open()).transaction([...TABLES]);
    return toEnvelopes(await this.#records(tx));
  }

  async #records(tx: IDBTransaction): Promise<{ [T in Table]: Records[T][] }> {
    const lists = await Promise.all(TABLES.map(async (t) => [t, await done(tx.objectStore(t).getAll())]));
    return Object.fromEntries(lists) as { [T in Table]: Records[T][] };
  }

  // Syncing. Nothing here talks to the network.

  async syncState(): Promise<SyncState> {
    const known = await this.getMeta('sync');
    if (known) return known as SyncState;
    return this.changeSync(() => {});
  }

  /** Reads, changes and saves the syncing notes in one step. */
  async changeSync(change: (state: SyncState) => void): Promise<SyncState> {
    let state!: SyncState;
    await this.#transact(await this.#open(), ['meta'], async (tx) => {
      state = await this.#sync(tx);
      change(state);
      tx.objectStore('meta').put(state, 'sync');
    });
    return state;
  }

  async #sync(tx: IDBTransaction): Promise<SyncState> {
    return ((await done(tx.objectStore('meta').get('sync'))) as SyncState | undefined) ?? freshState(ulid());
  }

  /** Changes not yet put into a file, oldest first. */
  async outbox(): Promise<Envelope[]> {
    await this.#file();
    const store = (await this.#open()).transaction('outbox').objectStore('outbox');
    return ((await done(store.getAll())) as Envelope[]).sort((a, b) => a.clock.n - b.clock.n);
  }

  async uploads(): Promise<Upload[]> {
    const store = (await this.#open()).transaction('uploads').objectStore('uploads');
    return ((await done(store.getAll())) as Upload[]).sort((a, b) => a.from - b.from || a.to - b.to);
  }

  /** How many changes have not reached Drive. */
  async waiting(): Promise<number> {
    const tx = (await this.#open()).transaction(['outbox', 'uploads']);
    const [left, uploads] = await Promise.all([done(tx.objectStore('outbox').count()), done(tx.objectStore('uploads').getAll())]);
    return left + (uploads as Upload[]).reduce((sum, u) => sum + (u.sent || u.replaces.length > 0 ? 0 : u.count), 0);
  }

  /** Moves changes from the outbox into a file, or neither. False when another window got there first. */
  async pack(upload: Upload, opIds: readonly Id[]): Promise<boolean> {
    let packed = false;
    await this.#transact(await this.#open(), ['outbox', 'uploads', 'meta'], async (tx) => {
      const state = await this.#sync(tx);
      if (state.next !== upload.from) return;
      tx.objectStore('uploads').add(upload);
      for (const id of opIds) tx.objectStore('outbox').delete(id);
      tx.objectStore('meta').put({ ...state, next: upload.to + 1 }, 'sync');
      packed = true;
    });
    return packed;
  }

  async changeUploads(put: readonly Upload[], remove: readonly string[] = []): Promise<void> {
    await this.#transact(await this.#open(), ['uploads'], (tx) => {
      for (const u of put) tx.objectStore('uploads').put(u);
      for (const id of remove) tx.objectStore('uploads').delete(id);
    });
  }

  /** Takes in one file from another device, all or nothing, and notes that it has been read. */
  async receive(stream: Id, to: number, envelopes: readonly Envelope[]): Promise<Touched> {
    await this.#file();
    await this.#transact(await this.#open(), [...TABLES, 'unknown', 'meta'], async (tx) => {
      const [clock, state, loaded] = await Promise.all([this.#clock(tx), this.#sync(tx), this.#load(tx, envelopes.map((e) => e.op))]);
      for (const e of envelopes) {
        if (targets(e.op).length === 0) tx.objectStore('unknown').put(e);
        this.#reduceInto(loaded, e);
        clock.seen[e.clock.device] = Math.max(clock.seen[e.clock.device] ?? 0, e.clock.n);
      }
      this.#putAll(tx, loaded);
      state.applied[stream] = Math.max(state.applied[stream] ?? 0, to);
      tx.objectStore('meta').put(clock, 'clock');
      tx.objectStore('meta').put(state, 'sync');
    });
    return touchedBy(envelopes);
  }

  /**
   * Saves changes that come from a Google Doc. They count as another device's, so a change made here
   * meanwhile is kept beside them, and never lost. Sent on like any other.
   */
  async receiveFromDoc(ops: readonly NewOp[]): Promise<Touched> {
    await this.#file();
    const envelopes: Envelope[] = [];
    await this.#transact(await this.#open(), [...TABLES, 'outbox', 'meta'], async (tx) => {
      const [clock, loaded] = await Promise.all([this.#clock(tx), this.#load(tx, ops as readonly Op[])]);
      const device = `${clock.device}.doc`;
      for (const op of ops) {
        const envelope: Envelope = { v: 1, opId: ulid(), clock: { n: Math.max(0, ...Object.values(clock.seen)) + 1, device }, op: op as Op };
        clock.seen[device] = envelope.clock.n;
        this.#reduceInto(loaded, envelope);
        tx.objectStore('outbox').put(envelope);
        envelopes.push(envelope);
      }
      this.#putAll(tx, loaded);
      tx.objectStore('meta').put(clock, 'clock');
    });
    return touchedBy(envelopes);
  }

  /** After an update, takes in changes the older app could not understand. */
  async learnUnknown(): Promise<Touched> {
    let known: Envelope[] = [];
    await this.#transact(await this.#open(), [...TABLES, 'unknown'], async (tx) => {
      known = ((await done(tx.objectStore('unknown').getAll())) as Envelope[]).filter((e) => targets(e.op).length > 0);
      const loaded = await this.#load(tx, known.map((e) => e.op));
      for (const e of known) {
        this.#reduceInto(loaded, e);
        tx.objectStore('unknown').delete(e.opId);
      }
      this.#putAll(tx, loaded);
    });
    return touchedBy(known);
  }

  /**
   * Starts this device's files again under a new name. `unsent` goes back in the outbox. With `all`,
   * so does everything else, to fill an empty Drive folder.
   */
  async newStream(unsent: readonly Envelope[], all: boolean, before: number): Promise<void> {
    await this.#file();
    await this.#transact(await this.#open(), [...TABLES, 'outbox', 'uploads', 'unknown', 'meta'], async (tx) => {
      const [state, clock] = await Promise.all([this.#sync(tx), this.#clock(tx)]);
      for (const e of unsent) tx.objectStore('outbox').put(e);
      if (all) {
        for (const e of toEnvelopes(await this.#records(tx))) tx.objectStore('outbox').put(e);
        for (const e of (await done(tx.objectStore('unknown').getAll())) as Envelope[]) tx.objectStore('outbox').put(e);
      }
      tx.objectStore('uploads').clear();
      const applied = all ? {} : { ...state.applied, [state.stream]: before };
      // The spare file IDs may have been used already, before the storage went back.
      tx.objectStore('meta').put({ ...state, stream: ulid(), next: 1, applied, since: null, folders: all ? null : state.folders, ids: [] }, 'sync');
      // A new name here too, or a clock number could stand for two different changes.
      tx.objectStore('meta').put({ ...clock, device: ulid() }, 'clock');
    });
  }

  /** Small facts about this device that never sync. */
  async getMeta(key: string): Promise<unknown> {
    return done((await this.#open()).transaction('meta').objectStore('meta').get(key));
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    const tx = (await this.#open()).transaction('meta', 'readwrite', { durability: 'strict' });
    await done(tx.objectStore('meta').put(value, key));
  }
}

function touchedBy(envelopes: readonly Envelope[]): Touched {
  const touched: Touched = { pages: new Set(), items: new Set() };
  for (const { op } of envelopes) {
    for (const [table, id] of targets(op)) {
      if (table === 'pages') touched.pages.add(id);
      if (table === 'items') touched.items.add(id);
    }
    // A removal alone names no page, so anyone showing ink must look again.
    if (op.t === 'stroke.replace' && op.add.length === 0) touched.pages.add('*');
    if (op.t === 'placed.remove' || op.t === 'block.remove') touched.pages.add('*');
  }
  return touched;
}
