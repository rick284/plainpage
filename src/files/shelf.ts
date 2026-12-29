import type { Asset, Id } from '../model/types';

/** What is known about a file without having it: enough for a list, a picture and searching. */
export interface About { sha: string; pages: number; /** Words on each page. */ text: string[]; /** The first page, small, as a JPEG. */ thumb: Uint8Array | null }
interface Kept { sha: string; blob: Blob; at: number }
/** Where a file and what is known about it are in Drive. */
export interface Sent { sha: string; file?: string; about?: string }

export const MOST_BYTES = 100 * 1024 * 1024;

const done = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new Error('Storage did not answer'));
});

/**
 * Whole files on this device, each stored once under its SHA-256. They have a database of their
 * own, so a large file can never get in the way of saving ink.
 */
export class Shelf {
  #db: Promise<IDBDatabase> | null = null;
  constructor(private readonly name = 'plainpage-files') {}

  #open(): Promise<IDBDatabase> {
    this.#db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(this.name, 1);
      request.onupgradeneeded = () => {
        for (const table of ['files', 'about', 'sent']) request.result.createObjectStore(table, { keyPath: 'sha' });
        request.result.createObjectStore('keep');
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onclose = () => { this.#db = null; };
        db.onversionchange = () => { db.close(); this.#db = null; };
        resolve(db);
      };
      request.onerror = () => reject(request.error ?? new Error('Storage did not open'));
    }).catch((error: unknown) => { this.#db = null; throw error; });
    return this.#db;
  }

  async #read<T>(table: string, work: (store: IDBObjectStore) => IDBRequest): Promise<T> {
    return done(work((await this.#open()).transaction(table).objectStore(table))) as Promise<T>;
  }

  async #write(table: string, work: (store: IDBObjectStore) => void): Promise<void> {
    const tx = (await this.#open()).transaction(table, 'readwrite', { durability: 'strict' });
    const saved = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('The file could not be saved'));
    });
    work(tx.objectStore(table));
    return saved;
  }

  async get(sha: string): Promise<Blob | null> { return (await this.#read<Kept | undefined>('files', (s) => s.get(sha)))?.blob ?? null; }
  async has(sha: string): Promise<boolean> { return (await this.#read<number>('files', (s) => s.count(sha))) > 0; }
  async held(): Promise<Set<string>> { return new Set(await this.#read<string[]>('files', (s) => s.getAllKeys())); }
  /** When each file came. */
  async ages(): Promise<Map<string, number>> { return new Map((await this.#read<Kept[]>('files', (s) => s.getAll())).map((k) => [k.sha, k.at])); }
  put(sha: string, blob: Blob): Promise<void> { return this.#write('files', (s) => s.put({ sha, blob, at: Date.now() } satisfies Kept)); }
  drop(sha: string): Promise<void> { return this.#write('files', (s) => s.delete(sha)); }

  async about(sha: string): Promise<About | null> { return (await this.#read<About | undefined>('about', (s) => s.get(sha))) ?? null; }
  abouts(): Promise<About[]> { return this.#read('about', (s) => s.getAll()); }
  putAbout(about: About): Promise<void> { return this.#write('about', (s) => s.put(about)); }

  async sent(): Promise<Map<string, Sent>> { return new Map((await this.#read<Sent[]>('sent', (s) => s.getAll())).map((r) => [r.sha, r])); }
  putSent(list: readonly Sent[]): Promise<void> { return this.#write('sent', (s) => { s.clear(); for (const r of list) s.put(r); }); }

  /** Notes this device has been told to keep, or not to keep, whole. */
  async keeping(): Promise<Map<Id, boolean>> {
    const store = (await this.#open()).transaction('keep').objectStore('keep');
    const [ids, on] = await Promise.all([done(store.getAllKeys()), done(store.getAll())]);
    return new Map(ids.map((id, i) => [id as Id, on[i] as boolean]));
  }
  keep(item: Id, on: boolean): Promise<void> { return this.#write('keep', (s) => s.put(on, item)); }
}

export async function shaOf(bytes: Uint8Array): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('');
}

const ENDINGS: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
/** The name a file has in Drive: its fingerprint, and the usual ending so Drive can open it. */
export function driveName({ sha256, mime, name }: Asset): string {
  const own = /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toLowerCase();
  return `${sha256}.${ENDINGS[mime] ?? own ?? 'bin'}`;
}
export const sizeText = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`);
