import { ulid } from '../model/id';
import { itemOps, newPage } from '../model/make';
import type { InputKind, Stroke } from '../model/types';
import type { IdbStore } from './idb';
import type { NewOp } from './store';

const OLD = 'plainpage-phase-0';
const DONE = 'phase0Copied';

interface OldStroke { id: string; color: string; size: number; brushVersion: number; input: InputKind; points: Uint8Array }

async function readOld(): Promise<OldStroke[]> {
  // Looking first avoids making an empty database where there was none.
  if (!(await indexedDB.databases()).some((db) => db.name === OLD)) return [];
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(OLD);
    request.onerror = () => reject(request.error ?? new Error('Test ink did not open'));
    request.onsuccess = () => {
      const db = request.result;
      const read = db.transaction('strokes').objectStore('strokes').getAll();
      read.onsuccess = () => { db.close(); resolve(read.result as OldStroke[]); };
      read.onerror = () => { db.close(); reject(read.error ?? new Error('Test ink could not be read')); };
    };
  });
}

/** Copies Phase 0 test ink into a notebook, once. The old database is left alone. Returns strokes copied. */
export async function copyPhase0(store: IdbStore, phone: boolean): Promise<number> {
  if (await store.getMeta(DONE)) return 0;
  const old = await readOld();
  if (old.length === 0) return 0;
  const item = ulid();
  const page = newPage(item, phone ? { width: 954, height: 3392 } : { width: 1620, height: 2160 }, null);
  const ops: NewOp[] = [
    ...itemOps(item, { kind: 'notebook', parent: null, title: 'Ink test' }),
    { t: 'page.put', p: page },
    ...old.map((o): NewOp => ({
      t: 'stroke.add',
      s: {
        id: o.id, page: page.id, layer: page.layers[0]!.id, tool: 'ballpoint', color: o.color, size: o.size,
        brushVersion: o.brushVersion, seed: 0, input: o.input, points: o.points,
      } satisfies Stroke,
    })),
  ];
  await store.commit(ops);
  await store.setMeta(DONE, true);
  return old.length;
}
