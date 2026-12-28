import type { Id, InputKind } from '../src/model/types';

/** The Phase 0 stroke, kept as it was so the test page still opens its own ink. */
export interface Stroke {
  id: Id; page: Id; tool: 'ballpoint'; color: string; size: number; brushVersion: number; input: InputKind;
  points: Uint8Array;
}
export interface StrokeChange { add: readonly Stroke[]; remove: readonly Id[] }

const VERSION = 1;

export class TestStore {
  #db: Promise<IDBDatabase> | null = null;

  constructor(private readonly name: string) {}

  #open(): Promise<IDBDatabase> {
    this.#db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(this.name, VERSION);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('strokes', { keyPath: 'id' }).createIndex('page', 'page');
      };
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

  async strokes(page: Id): Promise<Stroke[]> {
    const db = await this.#open();
    return new Promise((resolve, reject) => {
      const request = db.transaction('strokes').objectStore('strokes').index('page').getAll(page);
      request.onsuccess = () => resolve(request.result as Stroke[]);
      request.onerror = () => reject(request.error ?? new Error('Strokes could not be read'));
    });
  }

  async apply(change: StrokeChange): Promise<void> {
    const db = await this.#open();
    return new Promise((resolve, reject) => {
      // 'strict' waits for the disk. Chrome's default only waits for the operating system.
      const tx = db.transaction('strokes', 'readwrite', { durability: 'strict' });
      const strokes = tx.objectStore('strokes');
      for (const stroke of change.add) strokes.put(stroke);
      for (const id of change.remove) strokes.delete(id);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Strokes could not be saved'));
    });
  }
}
