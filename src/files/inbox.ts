/**
 * Something another app handed over, kept until it has a place. `src/sw.template.js` writes these
 * too, before the app has even opened, so both must agree on the shape.
 */
export interface Waiting {
  id: string;
  at: number;
  /** A file, or what was written with it: a link, or plain words. */
  file?: File; text?: string; title?: string;
  /** Where the person said it should go, when it could not go there yet. An empty string is a new document. */
  to?: string;
}

const done = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new Error('Storage did not answer'));
});

async function using<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const request = indexedDB.open('plainpage-inbox', 1);
  request.onupgradeneeded = () => { request.result.createObjectStore('waiting', { keyPath: 'id' }); };
  const db = await done(request);
  try {
    const tx = db.transaction('waiting', mode, { durability: 'strict' }), over = new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error ?? new Error('Not saved')); });
    const result = await done(work(tx.objectStore('waiting')));
    await over;
    return result;
  } finally { db.close(); }
}

export const inbox = {
  all: async (): Promise<Waiting[]> => (await using('readonly', (s) => s.getAll()) as Waiting[]).sort((a, b) => a.at - b.at),
  put: (item: Waiting) => using('readwrite', (s) => s.put(item)),
  drop: (id: string) => using('readwrite', (s) => s.delete(id)),
};
export const waitingFor = (more: Pick<Waiting, 'file' | 'text' | 'title'>): Waiting => ({ id: crypto.randomUUID(), at: Date.now(), ...more });
