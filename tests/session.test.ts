import * as fc from 'fast-check';
import { expect, test, vi } from 'vitest';
import { readBlocks, readPage, readPlaceable, readStrokes, reduce, targets, type BlockRecord, type PageRecord, type PlacedRecord, type StrokeRecord } from '../src/model/reduce';
import type { Block, BlockStyle, Envelope, Id, Op, Placed } from '../src/model/types';
import { ulid } from '../src/model/id';
import { numbered, sortBlocks, textOf, type Draft } from '../src/text/blocks';
import type { NewOp, Store } from '../src/store/store';

vi.stubGlobal('Path2D', class { moveTo() {} quadraticCurveTo() {} closePath() {} });
const { DocumentSession, lookAt } = await import('../src/ui/session');
const { pagesFrom } = await import('../src/files/bring');
const { BRUSH_VERSION } = await import('../src/ink/brush');

/** A store in memory that follows the app's real rules, so what was saved can be read back. */
function memory() {
  const pages = new Map<Id, PageRecord>(), strokes = new Map<Id, StrokeRecord>(), blocks = new Map<Id, BlockRecord>(), placed = new Map<Id, PlacedRecord>();
  let n = 0;
  const heard: Record<string, number> = {};
  const save = (ops: NewOp[], device = 'me') => {
    for (const op of ops) {
      const own = { [device]: heard[device] ?? 0 };
      const full = (op.t === 'page.remove' ? { ...op, seen: { ...heard } }
        : op.t === 'block.put' || op.t === 'block.remove' ? { ...op, seen: { ...op.seen, ...own } } : op) as Op;
      const e: Envelope = { v: 1, opId: '0'.repeat(26), clock: { n: ++n, device }, op: structuredClone(full) };
      heard[device] = n;
      for (const [table, id] of targets(full)) {
        if (table === 'pages') pages.set(id, reduce('pages', id, pages.get(id), e));
        if (table === 'blocks') blocks.set(id, reduce('blocks', id, blocks.get(id), e));
        if (table === 'placed') placed.set(id, reduce('placed', id, placed.get(id), e));
        if (table === 'strokes') strokes.set(id, reduce('strokes', id, strokes.get(id), e));
      }
    }
  };
  const store = {
    pages: async (item: Id) => [...pages.values()].map(readPage).filter((p) => p?.item === item).map((p) => p!).sort((a, b) => (a.order < b.order ? -1 : 1)),
    content: async (page: Id) => ({
      strokes: readStrokes([...strokes.values()].filter((s) => s.page === page)), placed: readPlaceable([...placed.values()].filter((o) => o.page === page)), seen: { ...heard },
      blocks: readBlocks([...blocks.values()]).filter((b) => b.page === page),
    }),
  } as unknown as Store;
  return { store, save, other: (ops: NewOp[]) => save(ops, 'other') };
}

const pen = { tool: 'pencil', color: '#1F1E1C', size: 4, brushVersion: BRUSH_VERSION } as const;
const line = (y: number) => Array.from({ length: 12 }, (_, i) => ({ x: i * 20, y, t: i * 8, pressure: 0.5, tiltX: 0, tiltY: 0 }));
type Session = Awaited<ReturnType<typeof DocumentSession.open>>;

/** Everything about a document that must survive, as the disk has it and as the screen has it. */
const shape = (pages: { id: Id; order: string }[], ink: Map<Id, unknown[]>) =>
  JSON.stringify(pages.map((p) => [{ ...p, changedAt: undefined }, ink.get(p.id)]), (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));
async function both(s: Session, store: Store) {
  const saved = await store.pages(s.item), onDisk = new Map<Id, unknown[]>(), onScreen = new Map<Id, unknown[]>();
  const words = (list: readonly Block[]) => list.map(({ id, order, style, runs, checked }) => [id, order, style, runs, !!checked]);
  const pictures = (list: readonly Placed[]) => [...list].sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const p of saved) {
    const content = await store.content(p.id);
    onDisk.set(p.id, [[...content.strokes, ...content.placed].map((x) => x.id).sort(), pictures(content.placed), words(sortBlocks(content.blocks))]);
    // Ink also has to be in the same place, however the words around it have moved.
    const seen = await s.ink(p);
    for (const d of lookAt(p, content).ink) {
      const shown = seen.get(d.stroke.id)?.points[0], first = d.points[0]!;
      if (shown) expect(Math.hypot(shown.x - first.x, shown.y - first.y)).toBeLessThan(1.5);
    }
  }
  for (const p of s.pages) onScreen.set(p.id, [[...(await s.ink(p)).keys()].sort(), pictures([...(await s.ink(p)).values()].flatMap((d) => d.picture ?? [])), words(s.text(p))]);
  return [shape(saved, onDisk), shape(s.pages, onScreen)] as const;
}

const STYLES: BlockStyle[] = ['title', 'heading', 'body', 'bullet', 'numbered', 'checkbox'];
/** Types as the editor does: from the words on screen, to a new list of paragraphs. */
function type(s: Session, change: (list: Draft[]) => void): void {
  s.settleClashes();
  const was = s.text(), list: Draft[] = was.map(({ id, style, runs, checked }) => ({ id, style, runs, ...(checked ? { checked } : {}) }));
  change(list);
  s.setText(numbered(s.page.id, list, was));
}

const actions: ((s: Session, n: number) => void | Promise<void>)[] = [
  (s, n) => s.addStroke(line(n * 10), 'pen', pen),
  (s, n) => s.addStroke(line(n * 10), 'pen', pen),
  (s, n) => { s.erase(100, n * 10 - 40, true, n % 2 ? 'part' : 'line', 10); s.erase(100, n * 10 + 40, false, n % 2 ? 'part' : 'line', 10); s.eraseEnd(); },
  (s) => { const ink = s.visible().slice(0, 3); if (ink.length) s.transform(ink, { cx: 5, cy: 5, scale: 1.5, angle: 1, dx: 9, dy: 9 }); },
  (s) => { const ink = s.visible().slice(-2); if (ink.length) s.recolour(ink, '#3F5F9E'); },
  (s) => { const ink = s.visible().slice(0, 2); if (ink.length) s.paste(ink, 20, 20); },
  (s) => s.remove(s.visible().slice(0, 1)),
  (s, n) => type(s, (list) => { list.splice(n % (list.length + 1), 0, { id: ulid(), style: STYLES[n % 6]!, runs: [{ text: `words ${n} `.repeat(n) }] }); }),
  (s, n) => type(s, (list) => { list.splice(n % (list.length + 1), 0, { id: ulid(), style: 'body', runs: [{ text: `line ${n}` }] }); }),
  (s, n) => type(s, (list) => { const b = list[n % (list.length || 1)]; if (b) b.runs = [{ text: 'changed ' }, { text: String(n), bold: true }]; }),
  (s, n) => type(s, (list) => { list.splice(n % (list.length || 1), 1); }),
  (s, n) => type(s, (list) => { const b = list[n % (list.length || 1)]; if (b) b.style = STYLES[n % 6]!; }),
  (s, n) => { const b = s.text()[n % (s.text().length || 1)]; if (b && !b.conflictWith) s.toggleTick(b.id); },
  (s, n) => { const b = s.layout()?.boxes[n % s.text().length]; if (b) s.addStroke(line(b.top + 10), 'pen', pen); },
  (s, n) => { const b = s.layout()?.boxes[n % s.text().length]; if (b) s.addStroke(line(b.top + 10), 'pen', pen); },
  (s) => s.addPage(),
  (s, n) => s.insertPages((after, before) => pagesFrom({ asset: { sha256: 'f'.repeat(64), mime: 'application/pdf', name: 'f.pdf', bytes: 1, origin: { kind: 'device', fetchedAt: 0 } }, sizes: [{ width: 1890, height: 2673 }, { width: 2673, height: 1890 }] }, s.item, n % 3 ? [2, 1] : [1], after, before), n % 2 === 0),
  (s, n) => s.duplicatePages(new Set([s.pages[n % s.pages.length]!.id])),
  (s, n) => s.removePages(new Set([s.pages[n % s.pages.length]!.id])),
  (s, n) => s.movePagesTo('other', new Set([s.pages[n % s.pages.length]!.id])),
  (s, n) => s.reorder(s.pages[n % s.pages.length]!.id, s.pages[(n * 7) % (s.pages.length + 1)]?.id ?? null),
  (s) => s.addLayer(),
  (s, n) => s.removeLayer(s.page.layers[n % s.page.layers.length]!.id),
  (s, n) => s.toggleLayer(s.page.layers[n % s.page.layers.length]!.id),
  (s, n) => s.chooseLayer(s.page.layers[n % s.page.layers.length]!.id),
  (s, n) => { s.place([n, n + 1].slice(n % 2).map((i) => ({ kind: 'image' as const, file: 'f'.repeat(64), sheet: 1, title: 'f', x: i * 5, y: i * 9, w: 300, h: 200 }))); },
  (s, n) => { const d = s.visible().find((v) => v.picture); if (d) s.crop(d, { x: 0.1, y: n / 100, w: 0.5, h: 0.4 }); },
  (s) => { const d = s.visible().find((v) => v.picture); if (d) s.transform([d], { cx: 5, cy: 5, scale: 1.2, angle: 1, dx: 9, dy: 9 }); },
  (s, n) => { const all = s.visible(), some = all.filter((_, i) => i % 3 === n % 3); s.arrange(some, (['front', 'forward', 'backward', 'back'] as const)[n % 4]!); },
  (s, n) => { const all = s.visible(); s.arrange(all.slice(n % (all.length || 1)).slice(0, 1), (['front', 'forward', 'backward', 'back'] as const)[n % 4]!); },
  (s, n) => s.setPage('paper', n % 2 ? 'grid' : 'plain'),
  (s, n) => s.setPage('height', 2000 + n),
  (s, n) => { const to = s.pages[n % s.pages.length]!; const ink = s.visible().slice(0, 2); return ink.length && to !== s.page ? s.moveInk(ink, to) : undefined; },
  async (s, n) => { await s.setSpace(new Set(n % 2 ? s.pages.map((p) => p.id) : [s.page.id]), { left: (n % 5) * 90, top: (n % 4) * 90, right: (n % 3) * 90, bottom: (n % 7) * 90 }); },
  async (s, n) => { await s.setSpace(new Set([s.page.id]), { left: (n % 4) * 90, top: (n % 3) * 90, right: 0, bottom: 0 }); },
  (s, n) => s.addBeside(n % 2 === 0),
  async (s, n) => { s.index = n % s.pages.length; await s.ink(); },
];

test('any mix of changes undoes and redoes exactly, on screen and on disk', async () => {
  await fc.assert(fc.asyncProperty(fc.array(fc.tuple(fc.nat(actions.length - 1), fc.nat(50)), { maxLength: 30, size: 'max' }), async (list) => {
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
  await fc.assert(fc.asyncProperty(fc.array(fc.tuple(fc.nat(actions.length + 11), fc.nat(50)), { maxLength: 30, size: 'max' }), async (list) => {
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

test('ink stays beside its paragraph when words above change, and stays put when its paragraph goes', async () => {
  const { store, save } = memory();
  const s = await DocumentSession.open(store, save, 'me', { width: 1620, height: 2160 });
  await s.ink();
  type(s, (list) => { list.push(...['one', 'two', 'three'].map((text): Draft => ({ id: ulid(), style: 'body', runs: [{ text }] }))); });
  const [, two] = s.layout()!.boxes;
  s.addStroke(line(two!.top + 10), 'pen', pen);
  s.addStroke(line(1900), 'pen', pen);
  const tops = async () => [...(await s.ink()).values()].map((d) => Math.round(d.points[0]!.y));
  const before = await tops();
  type(s, (list) => { list.unshift({ id: ulid(), style: 'body', runs: [{ text: 'new first line' }] }); });
  const step = s.layout()!.boxes[1]!.top - s.layout()!.boxes[0]!.top;
  expect(await tops()).toEqual([before[0]! + step, before[1]]);
  type(s, (list) => { list.splice(2, 1); });
  expect((await tops()).sort()).toEqual([before[1]!, before[0]! + step].sort());
  expect(lookAt(s.page, await store.content(s.page.id)).ink.map((d) => Math.round(d.points[0]!.y)).sort()).toEqual([before[1]!, before[0]! + step].sort());
  s.undo(); s.undo();
  expect((await tops()).sort()).toEqual([...before].sort());
});

test('a paragraph changed on both devices keeps both versions, and typing afterwards loses neither', async () => {
  const { store, save, other } = memory(), all = new Set(['*']);
  const mine = await DocumentSession.open(store, save, 'me', { width: 1620, height: 2160 });
  await mine.ink();
  type(mine, (list) => { list.push({ id: ulid(), style: 'body', runs: [{ text: 'start' }] }); });
  const theirs = await DocumentSession.open(store, other, 'me', { width: 1620, height: 2160 });
  await theirs.ink();
  type(mine, (list) => { list[0]!.runs = [{ text: 'mine' }]; });
  type(theirs, (list) => { list[0]!.runs = [{ text: 'theirs' }]; });
  await mine.merge(all, async () => {}, () => true);
  expect(mine.text().map(textOf).sort()).toEqual(['mine', 'theirs']);
  expect(mine.text().filter((b) => b.conflictWith)).toHaveLength(1);
  type(mine, (list) => { list[0]!.runs = [{ text: 'mine again' }]; });
  await mine.merge(all, async () => {}, () => true);
  expect(mine.text()).toHaveLength(2);
  expect(mine.text().some((b) => b.conflictWith)).toBe(false);
  // Deleted here while the other edits it: the edit is kept.
  await theirs.merge(all, async () => {}, () => true);
  const last = theirs.text().at(-1)!.id;
  type(mine, (list) => { list.pop(); });
  type(theirs, (list) => { list.at(-1)!.runs = [{ text: 'still wanted' }]; });
  await mine.merge(all, async () => {}, () => true);
  expect(mine.text().find((b) => b.id === last || b.conflictWith === last)?.runs).toEqual([{ text: 'still wanted' }]);
});

test('a page grows to hold what is typed, and undo gives its height back', async () => {
  const { store, save } = memory();
  const s = await DocumentSession.open(store, save, 'me', { width: 954, height: 1696 });
  await s.ink();
  s.addStroke(line(400), 'pen', pen);
  type(s, (list) => { for (let i = 0; i < 60; i++) list.push({ id: ulid(), style: 'body', runs: [{ text: `line ${i}` }] }); });
  expect(s.layout()!.boxes[0]!.top).toBeGreaterThan(400);
  expect(s.page.height).toBeGreaterThan(s.layout()!.bottom);
  s.undo();
  expect(s.page.height).toBe(1696);
  expect(s.page.textTop).toBeUndefined();
});

test('things are moved over and under each other, by what touches them, and new ink always lands on top', async () => {
  const { store, save } = memory();
  const s = await DocumentSession.open(store, save, 'item', { width: 1620, height: 2160, paper: 'plain' });
  await s.ink();
  const { inOrder } = await import('../src/ink/drawn');
  const names = new Map<string, string>(), nameOf = (id: string) => names.get(id.split('~')[0]!) ?? '?';
  const order = () => inOrder(s.page, s.visible()).map((d) => nameOf(d.stroke.id)).join('');
  const get = (name: string) => s.visible().filter((d) => nameOf(d.stroke.id) === name);
  const add = (name: string, make: () => void) => { const had = new Set(s.visible().map((d) => d.stroke.id)); make(); names.set(s.visible().find((d) => !had.has(d.stroke.id))!.stroke.id, name); };
  const cross = (x: number) => Array.from({ length: 12 }, (_, i) => ({ x, y: i * 20, t: i * 8, pressure: 0.5, tiltX: 0, tiltY: 0 }));
  const photo = { kind: 'image' as const, file: 'f'.repeat(64), sheet: 1, title: 'f', x: 0, y: 0, w: 300, h: 300 };
  add('a', () => s.addStroke(line(100), 'pen', pen));
  // Far from the others.
  add('z', () => s.addStroke(line(1500), 'pen', pen));
  add('b', () => s.addStroke(cross(95), 'pen', pen));
  add('P', () => s.place([photo]));
  add('h', () => s.addStroke(line(90), 'pen', { ...pen, tool: 'highlighter' }));
  expect(order()).toBe('Phazb');
  // One step passes only what it touches.
  expect(s.arrange(get('a'), 'forward')).toHaveLength(1);
  expect(order()).toBe('Phzba');
  expect(s.arrange(get('a'), 'forward')).toBeNull();
  s.undo(); expect(order()).toBe('Phazb'); s.redo();
  s.arrange(get('P'), 'front');
  expect(order()).toBe('hzbaP');
  expect(s.arrange(get('P'), 'front')).toBeNull();
  // New ink is never hidden, also by highlighter drawn over that picture, and in the order it was drawn.
  add('n', () => s.addStroke(line(60), 'pen', pen)); add('m', () => s.addStroke(line(62), 'pen', pen)); add('i', () => s.addStroke(line(64), 'pen', { ...pen, tool: 'highlighter' }));
  expect(order()).toBe('hzbaPinm');
  // Several go together, and keep their own order.
  s.arrange([...get('a'), ...get('z')], 'back');
  expect(order()).toBe('zahbPinm');
  expect(s.nextTo(get('P'), 'below')?.stroke.id).toBe(get('b')[0]!.stroke.id);
  expect(s.nextTo(get('b'), 'above')?.stroke.id).toBe(get('P')[0]!.stroke.id);
  // A copy keeps the pile as it was, on top.
  const was = new Set(s.visible().map((d) => d.stroke.id));
  s.paste([...get('P'), ...get('b')], 0, 0);
  const after = inOrder(s.page, s.visible());
  expect(after.slice(-2).map((d) => [!!d.picture, was.has(d.stroke.id)])).toEqual([[false, false], [true, false]]);
  s.undo();
  // The disk says the same as the screen.
  const again = await DocumentSession.open(store, save, 'item', { width: 1620, height: 2160, paper: 'plain' });
  await again.ink();
  expect(inOrder(again.page, again.visible()).map((d) => nameOf(d.stroke.id)).join('')).toBe('zahbPinm');
});

test('any run of moves keeps every key sortable, and changes nothing but the order', async () => {
  const { stacked } = await import('../src/ink/stack');
  await fc.assert(fc.asyncProperty(fc.array(fc.tuple(fc.nat(9), fc.nat(9), fc.constantFrom('front', 'forward', 'backward', 'back')), { maxLength: 40 }), async (moves) => {
    const { store, save } = memory();
    const s = await DocumentSession.open(store, save, 'item', { width: 1620, height: 2160, paper: 'plain' });
    await s.ink();
    for (let i = 0; i < 6; i++) { s.addStroke(line(100 + i), 'pen', pen); s.place([{ kind: 'image', file: 'f'.repeat(64), sheet: 1, title: 'f', x: 0, y: 0, w: 300, h: 300 }]); }
    for (const [a, b, how] of moves) {
      const list = stacked(s.page, s.visible()), some = [...new Set([list[a]!, list[b]!])];
      const ids = (l: typeof list) => l.map((d) => d.stroke.id.split('~')[0]), was = ids(list), chosen = new Set(ids(some));
      const done = s.arrange(some, how), now = ids(stacked(s.page, s.visible()));
      expect([...now].sort()).toEqual([...was].sort());
      // The others keep their order, and so do those that moved.
      expect(now.filter((i) => !chosen.has(i))).toEqual(was.filter((i) => !chosen.has(i)));
      expect(now.filter((i) => chosen.has(i))).toEqual(was.filter((i) => chosen.has(i)));
      if (how === 'front') expect(chosen.has(now.at(-1))).toBe(true);
      if (how === 'back') expect(chosen.has(now[0])).toBe(true);
      if (done && how === 'forward' && some.length === 1) expect(now.indexOf([...chosen][0])).toBe(was.indexOf([...chosen][0]) + 1);
    }
  }), { numRuns: 60 });
});

test('space on every page moves what is on them along, as one step, and is not taken from under anything', async () => {
  const { store, save } = memory();
  const s = await DocumentSession.open(store, save, 'item', { width: 1620, height: 2160, paper: 'ruled-standard' });
  await s.ink();
  type(s, (list) => { list.push({ id: ulid(), style: 'body', runs: [{ text: 'Beam' }] }); });
  const box = s.layout()!.boxes[0]!, first = { x: box.x, top: box.top };
  s.addStroke(line(box.top + 10), 'pen', pen);
  s.addPage();
  await s.ink();
  s.addStroke(line(500), 'pen', pen);
  s.place([{ kind: 'card', title: 'f', url: 'https://a.example', x: 40, y: 900, w: 300, h: 100 }]);
  const all = new Set(s.pages.map((p) => p.id)), before = await both(s, store);
  expect(await s.setSpace(all, { left: 180, top: 90, right: 270, bottom: 0 })).toBe(0);
  expect(s.pages.map((p) => [p.width, p.height])).toEqual([[2070, 2250], [2070, 2250]]);
  const ink = s.visible();
  expect(ink.filter((d) => !d.picture).map((d) => [Math.round(d.points[0]!.x), Math.round(d.points[0]!.y)])).toEqual([[180, 590]]);
  expect(ink.find((d) => d.picture)!.picture).toMatchObject({ x: 220, y: 990 });
  const moved = s.layout(s.pages[0]!)!.boxes[0]!;
  expect([moved.x, moved.top]).toEqual([first.x + 180, first.top + 90]);
  expect([...(await s.ink(s.pages[0]!)).values()][0]!.points[0]!.x).toBeCloseTo(180, 0);
  // A new page is like the one before, without the space.
  s.addPage();
  expect(s.page).toMatchObject({ width: 1620, height: 2160 });
  s.undo(); s.undo();
  const [disk, screen] = await both(s, store);
  expect(screen).toBe(before[1]);
  expect(disk).toBe(before[0]);
  s.redo();
  // Something drawn in the margin stops it going.
  s.index = 1; await s.ink();
  s.addStroke(line(700), 'pen', pen);
  expect(await s.setSpace(all, { left: 0, top: 0, right: 0, bottom: 0 })).toBe(1);
  expect(s.pages.map((p) => p.width)).toEqual([1620, 1800]);
});
