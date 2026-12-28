import * as fc from 'fast-check';
import { expect, test, vi } from 'vitest';
import { readPage, readStrokes, reduce, targets, type PageRecord, type StrokeRecord } from '../src/model/reduce';
import type { Envelope, Id, Op } from '../src/model/types';
import type { NewOp, Store } from '../src/store/store';

vi.stubGlobal('Path2D', class { moveTo() {} quadraticCurveTo() {} closePath() {} });
const { DocumentSession } = await import('../src/ui/session');
const { BRUSH_VERSION } = await import('../src/ink/brush');

/** A store in memory that follows the app's real rules, so what was saved can be read back. */
function memory() {
  const pages = new Map<Id, PageRecord>(), strokes = new Map<Id, StrokeRecord>();
  let n = 0;
  const heard: Record<string, number> = {};
  const save = (ops: NewOp[], device = 'me') => {
    for (const op of ops) {
      const full = (op.t === 'page.remove' ? { ...op, seen: { ...heard } } : op) as Op;
      const e: Envelope = { v: 1, opId: '0'.repeat(26), clock: { n: ++n, device }, op: structuredClone(full) };
      heard[device] = n;
      for (const [table, id] of targets(full)) {
        if (table === 'pages') pages.set(id, reduce('pages', id, pages.get(id), e));
        if (table === 'strokes') strokes.set(id, reduce('strokes', id, strokes.get(id), e));
      }
    }
  };
  const store = {
    pages: async (item: Id) => [...pages.values()].map(readPage).filter((p) => p?.item === item).map((p) => p!).sort((a, b) => (a.order < b.order ? -1 : 1)),
    content: async (page: Id) => ({ strokes: readStrokes([...strokes.values()].filter((s) => s.page === page)), placed: [], blocks: [] }),
  } as unknown as Store;
  return { store, save, other: (ops: NewOp[]) => save(ops, 'other') };
}

const pen = { tool: 'pencil', color: '#1F1E1C', size: 4, brushVersion: BRUSH_VERSION } as const;
const line = (y: number) => Array.from({ length: 12 }, (_, i) => ({ x: i * 20, y, t: i * 8, pressure: 0.5, tiltX: 0, tiltY: 0 }));
type Session = Awaited<ReturnType<typeof DocumentSession.open>>;

/** Everything about a document that must survive, as the disk has it and as the screen has it. */
const shape = (pages: { id: Id; order: string }[], ink: Map<Id, Id[]>) =>
  JSON.stringify(pages.map((p) => [{ ...p, changedAt: undefined }, ink.get(p.id)]), (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));
async function both(s: Session, store: Store) {
  const saved = await store.pages(s.item), onDisk = new Map<Id, Id[]>(), onScreen = new Map<Id, Id[]>();
  for (const p of saved) onDisk.set(p.id, (await store.content(p.id)).strokes.map((x) => x.id));
  for (const p of s.pages) onScreen.set(p.id, [...(await s.ink(p)).keys()].sort());
  return [shape(saved, onDisk), shape(s.pages, onScreen)] as const;
}

const actions: ((s: Session, n: number) => void | Promise<void>)[] = [
  (s, n) => s.addStroke(line(n * 10), 'pen', pen),
  (s, n) => s.addStroke(line(n * 10), 'pen', pen),
  (s, n) => { s.erase(100, n * 10 - 40, true, n % 2 ? 'part' : 'line', 10); s.erase(100, n * 10 + 40, false, n % 2 ? 'part' : 'line', 10); s.eraseEnd(); },
  (s) => { const ink = s.visible().slice(0, 3); if (ink.length) s.transform(ink, { cx: 5, cy: 5, scale: 1.5, angle: 1, dx: 9, dy: 9 }); },
  (s) => { const ink = s.visible().slice(-2); if (ink.length) s.recolour(ink, '#3F5F9E'); },
  (s) => { const ink = s.visible().slice(0, 2); if (ink.length) s.paste(ink, 20, 20); },
  (s) => s.remove(s.visible().slice(0, 1)),
  (s) => s.addPage(),
  (s, n) => s.duplicatePages(new Set([s.pages[n % s.pages.length]!.id])),
  (s, n) => s.removePages(new Set([s.pages[n % s.pages.length]!.id])),
  (s, n) => s.movePagesTo('other', new Set([s.pages[n % s.pages.length]!.id])),
  (s, n) => s.reorder(s.pages[n % s.pages.length]!.id, s.pages[(n * 7) % (s.pages.length + 1)]?.id ?? null),
  (s) => s.addLayer(),
  (s, n) => s.removeLayer(s.page.layers[n % s.page.layers.length]!.id),
  (s, n) => s.toggleLayer(s.page.layers[n % s.page.layers.length]!.id),
  (s, n) => s.chooseLayer(s.page.layers[n % s.page.layers.length]!.id),
  (s, n) => s.setPage('paper', n % 2 ? 'grid' : 'plain'),
  (s, n) => s.setPage('height', 2000 + n),
  (s, n) => { const to = s.pages[n % s.pages.length]!; const ink = s.visible().slice(0, 2); return ink.length && to !== s.page ? s.moveInk(ink, to) : undefined; },
  async (s, n) => { s.index = n % s.pages.length; await s.ink(); },
];

test('any mix of changes undoes and redoes exactly, on screen and on disk', async () => {
  await fc.assert(fc.asyncProperty(fc.array(fc.tuple(fc.nat(actions.length - 1), fc.nat(50)), { maxLength: 30 }), async (list) => {
    const { store, save } = memory();
    const s = await DocumentSession.open(store, save, 'me', { width: 1620, height: 2160 });
    await s.ink();
    const start = await both(s, store);
    for (const [a, n] of list) { await actions[a]!(s, n); await s.ink(); }
    const end = await both(s, store);
    expect(end[1]).toBe(end[0]);
    const go = async (way: 'undo' | 'redo') => {
      while (way === 'undo' ? s.canUndo : s.canRedo) {
        const page = s.stepPage(way);
        if (page >= 0) { s.index = page; await s.ink(); }
        s[way]();
        expect(s.pages.length).toBeGreaterThan(0);
        const [disk, screen] = await both(s, store);
        expect(disk).toBe(screen);
      }
    };
    await go('undo');
    expect(await both(s, store)).toEqual([start[0], start[0]]);
    await go('redo');
    expect(await both(s, store)).toEqual([end[0], end[0]]);
  }), { numRuns: 300 });
}, 60000);

test('changes arriving from another device, mixed with writing and undo, keep screen and disk the same', async () => {
  const everything = new Set(['*']);
  await fc.assert(fc.asyncProperty(fc.array(fc.tuple(fc.nat(actions.length + 11), fc.nat(50)), { maxLength: 30 }), async (list) => {
    const { store, save, other } = memory();
    const s = await DocumentSession.open(store, save, 'me', { width: 1620, height: 2160 });
    await s.ink();
    // The other device works from what is saved, but this screen has not heard about its changes yet.
    const theirs = await DocumentSession.open(store, other, 'me', { width: 1620, height: 2160 });
    await theirs.ink();
    for (const [a, n] of list) {
      if (a < actions.length) await actions[a]!(s, n);
      else if (a < actions.length + 6) { await theirs.merge(everything, async () => {}, () => true); await actions[(n * 7) % actions.length]!(theirs, n); await s.merge(everything, async () => {}, () => true); }
      else {
        const way = a % 2 ? 'undo' : 'redo', page = s.stepPage(way);
        if (page >= 0) { s.index = page; await s.ink(); }
        s[way]();
        if (s.merged) await s.merge(everything, async () => {}, () => true);
      }
      await s.ink();
      const [disk, screen] = await both(s, store);
      expect(screen).toBe(disk);
      expect(s.pages.length).toBeGreaterThan(0);
    }
  }), { numRuns: 400 });
}, 60000);

test('ink made while a merge is reading is not lost from the screen, and a busy pen is left alone', async () => {
  const { store, save, other } = memory();
  const s = await DocumentSession.open(store, save, 'me', { width: 1620, height: 2160 });
  await s.ink();
  s.addStroke(line(10), 'pen', pen);
  other([{ t: 'page.set', id: s.page.id, field: 'paper', value: 'grid' }]);
  expect(await s.merge(new Set(['*']), async () => {}, () => false)).toBe(false);
  expect(s.page.paper).toBe('plain');
  let reads = 0;
  const slow = { ...store, pages: async (item: Id) => { const p = await store.pages(item); if (reads++ === 0) s.addStroke(line(50), 'pen', pen); return p; } } as Store;
  Object.assign(s, { store: slow });
  expect(await s.merge(new Set(['*']), async () => {}, () => true)).toBe(true);
  expect(s.page.paper).toBe('grid');
  expect((await s.ink()).size).toBe(2);
  expect(reads).toBe(2);
});
