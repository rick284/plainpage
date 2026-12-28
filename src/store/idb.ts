import { ulid } from '../model/id';
import {
  readItem, readPage, readPlaceable, readStrokes, reduce, targets, TABLES,
  type AssetRecord, type Records, type StoredItem, type StoredPage, type Table,
} from '../model/reduce';
import type { Envelope, Id, Op, Seen } from '../model/types';
import type { NewOp, PageContent, Store } from './store';

export const DATABASE = 'plainpage';
const VERSION = 1;

interface ClockState { device: Id; seen: Seen }
interface Entry { opId: Id; op: NewOp }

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
    // Everything not yet sent to Drive. Phase 3 uploads and empties it.
    db.createObjectStore('outbox', { keyPath: 'opId' });
    db.createObjectStore('meta');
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

  async #write(tx: IDBTransaction, entries: readonly Entry[]): Promise<void> {
    // The clock is read and moved on inside the transaction, so two open windows never share a number.
    const meta = tx.objectStore('meta');
    const reads = new Map<string, Promise<[string, { table: Table; record: Records[Table] | undefined }]>>();
    for (const { op } of entries) {
      for (const [table, id] of targets(op as Op)) {
        const key = `${table}/${id}`;
        if (!reads.has(key)) {
          reads.set(key, done(tx.objectStore(table).get(id)).then((record) => [key, { table, record: record as Records[Table] | undefined }]));
        }
      }
    }
    const [stored, ...found] = await Promise.all([done(meta.get('clock')), ...reads.values()]);
    const clock = (stored as ClockState | undefined) ?? { device: ulid(), seen: {} };
    const changed = new Map(found);

    for (const { opId, op: newOp } of entries) {
      const op: Op = newOp.t === 'page.remove' ? { ...newOp, seen: { ...clock.seen } } : newOp;
      const n = Math.max(0, ...Object.values(clock.seen)) + 1;
      clock.seen[clock.device] = n;
      const envelope: Envelope = { v: 1, opId, clock: { n, device: clock.device }, op };
      for (const [table, id] of targets(op)) {
        const entry = changed.get(`${table}/${id}`)!;
        entry.record = reduce(table, id, entry.record, envelope);
      }
      tx.objectStore('outbox').put(envelope);
    }
    for (const { table, record } of changed.values()) tx.objectStore(table).put(record);
    meta.put(clock, 'clock');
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

  async content(page: Id): Promise<PageContent> {
    const [strokes, placed, blocks] = await Promise.all([
      this.#all('strokes', page), this.#all('placed', page), this.#all('blocks', page),
    ]);
    return { strokes: readStrokes(strokes), placed: readPlaceable(placed), blocks: readPlaceable(blocks) };
  }

  assets(): Promise<AssetRecord[]> {
    return this.#all('assets');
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
