import 'fake-indexeddb/auto';
import * as fc from 'fast-check';
import { beforeEach, expect, test, vi } from 'vitest';
import { Drive } from '../src/google/drive';
import { ulid } from '../src/model/id';
import { itemOps } from '../src/model/make';
import type { Block, Page, Stroke } from '../src/model/types';
import { IdbStore } from '../src/store/idb';
import type { NewOp } from '../src/store/store';
import { decodeChanges, encodeChanges, NewerFormat } from '../src/sync/format';
import { Sync, type SyncStatus } from '../src/sync/sync';
import { FakeDrive, type Answer } from './fakeDrive';

let cloud: FakeDrive;
/** Decides what goes wrong with each request: nothing, lost on the way there, or lost on the way back. */
let weather: (url: string, method: string) => 'fine' | 'there' | 'back';
let signedIn: string | null;

beforeEach(() => {
  cloud = new FakeDrive();
  weather = () => 'fine';
  signedIn = 'access';
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (url === '/api/token') return signedIn ? Response.json({ accessToken: signedIn, since: 0, expiresIn: 3600 }) : Response.json({ error: 'reconnect' }, { status: 401 });
    const method = init.method ?? 'GET', luck = weather(url, method);
    if (luck === 'there') throw new TypeError('lost');
    const body = init.body ? new Uint8Array(await new Response(init.body).arrayBuffer()) : new Uint8Array();
    const reply: Answer = cloud.answer({ method, url, headers: Object.fromEntries(new Headers(init.headers)), body });
    if (luck === 'back') throw new TypeError('lost');
    return new Response(reply.body as BodyInit | undefined ?? null, { status: reply.status, headers: reply.headers ?? {} });
  });
});

let made = 0;
class Device {
  readonly name: string;
  store: IdbStore;
  sync!: Sync;
  last!: SyncStatus;
  arrivals = 0;
  awake = true;
  constructor(name = `device-${made++}`) {
    this.name = name;
    this.store = new IdbStore(name);
    this.#begin();
  }
  #begin() {
    this.sync = new Sync(this.store, new Drive(), {
      status: (s) => { this.last = s; }, arrived: () => { this.arrivals++; }, alone: async (work) => { await work(); return true; }, awake: () => this.awake,
    });
  }
  /** The app is closed at any moment, and opened again. */
  reopen() { this.store = new IdbStore(this.name); this.#begin(); }
  async save(...ops: NewOp[]) { await this.store.commit(ops); }
  /** Syncs until it has worked twice, as the timer would. */
  async settle() {
    await this.store.changeSync((s) => { s.connected = true; });
    for (let good = 0, tries = 0; good < 2;) {
      if (++tries > 60) throw new Error(`never settled: ${this.last.kind}`);
      await this.sync.now();
      good = this.last.kind === 'ok' && this.last.waiting === 0 ? good + 1 : 0;
    }
  }
  /** Everything a person could see. */
  async view() {
    const items = (await this.store.items()).sort((a, b) => (a.id < b.id ? -1 : 1));
    const pages = (await Promise.all(items.map((i) => this.store.pages(i.id)))).flat();
    const content = await Promise.all(pages.map(async (p) => {
      const { strokes, blocks } = await this.store.content(p.id);
      return { strokes, blocks };
    }));
    return { items, pages, content };
  }
}

const stroke = (page: string, id = ulid(), color = '#1F1E1C'): Stroke => ({
  id, page, layer: 'l', tool: 'pencil', color, size: 4, brushVersion: 2, seed: 1, input: 'pen', points: new Uint8Array([1, 0, 0, 200, 255]),
});
const page = (item: string, id = ulid()): Page => ({ id, item, order: 'V', width: 100, height: 100, paper: 'plain', layers: [{ id: 'l', name: 'Ink', visible: true }] });
const block = (p: string, id: string, text: string): Block => ({ id, page: p, order: 'V', style: 'body', runs: [{ text }] });
const book = (id: string, title = 'Book') => itemOps(id, { kind: 'notebook', parent: null, title });

/** A notebook with one page, on both devices. */
async function pair() {
  const a = new Device(), b = new Device();
  await a.save(...book('book'), { t: 'page.put', p: page('book', 'p1') });
  await a.settle();
  await b.settle();
  return [a, b] as const;
}

test('a file of changes comes back the same, and a damaged or newer one is refused', async () => {
  const list = [{ v: 1 as const, opId: 'x', clock: { n: 1, device: 'A' }, op: { t: 'stroke.add' as const, s: stroke('p') } }];
  const bytes = await encodeChanges(list);
  expect(await decodeChanges(bytes)).toEqual(list);
  await expect(decodeChanges(bytes.slice(0, -5))).rejects.toThrow();
  const bent = bytes.slice(); bent[bent.length >> 1]! ^= 255;
  await expect(decodeChanges(bent)).rejects.toThrow();
  await expect(decodeChanges(await encodeChanges([{ ...list[0]!, v: 2 as 1 }]))).rejects.toThrow(NewerFormat);
});

test('both devices edit one page with no connection, then merge', async () => {
  const [a, b] = await pair();
  await a.save({ t: 'stroke.add', s: stroke('p1', 'both') });
  await a.settle(); await b.settle();
  const s = [stroke('p1'), stroke('p1'), stroke('p1', 'both~1', '#A')];
  await a.save({ t: 'stroke.add', s: s[0]! }, { t: 'page.set', id: 'p1', field: 'paper', value: 'grid' }, { t: 'block.put', b: block('p1', 't', 'one') });
  await b.save({ t: 'stroke.add', s: s[1]! }, { t: 'stroke.replace', remove: ['both'], add: [s[2]!] }, { t: 'page.set', id: 'p1', field: 'height', value: 300 }, { t: 'block.put', b: block('p1', 't', 'two') });
  await a.settle(); await b.settle(); await a.settle();
  const view = await a.view();
  expect(await b.view()).toEqual(view);
  expect(view.content[0]!.strokes.map((x) => x.id).sort()).toEqual(s.map((x) => x.id).sort());
  expect(view.pages[0]).toMatchObject({ paper: 'grid', height: 300 });
  expect(view.content[0]!.blocks.map((x) => x.runs[0]!.text).sort()).toEqual(['one', 'two']);
  expect(b.arrivals).toBeGreaterThan(0);
});

test('a page deleted on one device and written on in the other comes back', async () => {
  const [a, b] = await pair();
  await b.save({ t: 'stroke.add', s: stroke('p1', 'late') });
  await b.settle();
  await a.save({ t: 'page.remove', id: 'p1' });
  await a.settle(); await b.settle(); await a.settle();
  for (const d of [a, b]) expect((await d.view()).content[0]!.strokes.map((x) => x.id)).toEqual(['late']);
  // With nothing new on it, the deletion stands on both.
  await a.save({ t: 'page.remove', id: 'p1' });
  await a.settle(); await b.settle();
  expect((await b.view()).pages).toEqual([]);
  expect((await b.store.deletedPages()).map((d) => d.page.id)).toEqual(['p1']);
});

const pages = ['p1', 'p2', 'p3'], inks = Array.from({ length: 12 }, (_, i) => `s${i}`);
const change: fc.Arbitrary<NewOp> = fc.oneof(
  { weight: 5, arbitrary: fc.tuple(fc.constantFrom(...pages), fc.constantFrom(...inks)).map(([p, i]): NewOp => ({ t: 'stroke.add', s: stroke(p, `${i}-${p}`) })) },
  { weight: 3, arbitrary: fc.tuple(fc.constantFrom(...pages), fc.constantFrom(...inks), fc.nat(99)).map(([p, i, n]): NewOp => ({ t: 'stroke.replace', remove: [`${i}-${p}`], add: n % 3 ? [stroke(p, `${i}-${p}~${n}`)] : [] })) },
  fc.constantFrom(...pages).map((p): NewOp => ({ t: 'page.remove', id: p })),
  fc.constantFrom(...pages).map((p): NewOp => ({ t: 'page.put', p: page('book', p) })),
  fc.tuple(fc.constantFrom(...pages), fc.string()).map(([p, v]): NewOp => ({ t: 'page.set', id: p, field: 'paper', value: v })),
  fc.string().map((v): NewOp => ({ t: 'item.set', id: 'book', field: 'title', value: v })),
  fc.tuple(fc.constantFrom('t1', 't2'), fc.string()).map(([i, v]): NewOp => ({ t: 'block.put', b: block('p1', i, v) })),
  fc.constantFrom('t1', 't2').map((i): NewOp => ({ t: 'block.remove', id: i })),
);
const deed = fc.record({ who: fc.nat(1), what: fc.oneof({ weight: 4, arbitrary: fc.array(change, { minLength: 1, maxLength: 4 }) }, { weight: 2, arbitrary: fc.constant('sync' as const) }, fc.constant('reopen' as const)) });

test('random writing, lost requests and restarts: both devices end the same, with nothing lost or doubled', async () => {
  await fc.assert(fc.asyncProperty(fc.array(deed, { minLength: 4, maxLength: 24 }), fc.array(fc.nat(9), { minLength: 40, maxLength: 40 }), async (deeds, luck) => {
    cloud = new FakeDrive();
    let k = 0;
    weather = () => (['there', 'back'] as const)[luck[k++ % luck.length]!] ?? 'fine';
    const devices = [new Device(), new Device()];
    for (const d of devices) await d.store.changeSync((s) => { s.connected = true; });
    let changes = 0;
    await devices[0]!.save(...book('book'));
    changes += 3;
    for (const { who, what } of deeds) {
      const d = devices[who]!;
      if (what === 'sync') await d.sync.now();
      else if (what === 'reopen') { void d.sync.now(); await new Promise((r) => setTimeout(r, luck[k++ % luck.length])); await d.sync.now(); d.reopen(); }
      else { await d.save(...what); changes += what.length; }
    }
    weather = () => 'fine';
    for (const d of [0, 1, 0, 1]) await devices[d]!.settle();
    expect(await devices[1]!.view()).toEqual(await devices[0]!.view());
    // Every change is in Drive exactly once.
    const kept = (await Promise.all(cloud.live('changes').map((f) => decodeChanges(f.bytes)))).flat();
    expect(kept.length).toBe(changes);
    expect(new Set(kept.map((e) => e.opId)).size).toBe(changes);
    // A new device sees the same.
    const third = new Device();
    await third.settle();
    expect(await third.view()).toEqual(await devices[0]!.view());
  }), { numRuns: 60 });
}, 60000);

test('killed at every step of an upload: nothing lost, nothing doubled', async () => {
  for (const luck of ['there', 'back'] as const) {
    for (let step = 0; step < 14; step++) {
      cloud = new FakeDrive();
      const a = new Device();
      await a.save(...book('book'), { t: 'page.put', p: page('book', 'p1') }, { t: 'stroke.add', s: stroke('p1') });
      await a.store.changeSync((s) => { s.connected = true; });
      let n = 0;
      // From this request on, nothing gets through: the same as being killed there.
      weather = () => (n++ < step ? 'fine' : n === step + 1 ? luck : 'there');
      await a.sync.now();
      a.reopen();
      weather = () => 'fine';
      await a.settle();
      const kept = (await Promise.all(cloud.live('changes').map((f) => decodeChanges(f.bytes)))).flat();
      expect(kept.length, `${luck} ${step}`).toBe(5);
      expect(new Set(kept.map((e) => e.opId)).size).toBe(5);
    }
  }
}, 30000);

test('many small files are joined into one with the same changes, even if stopped part way', async () => {
  const [a, b] = await pair();
  for (let i = 0; i < 60; i++) {
    await a.save({ t: 'stroke.add', s: stroke('p1') });
    if (i === 55) weather = (_, method) => (method === 'PATCH' ? 'there' : 'fine');
    await a.sync.now();
    if (i === 30) await b.settle();
  }
  weather = () => 'fine';
  a.reopen();
  await a.settle();
  expect(cloud.live('changes').length).toBeLessThan(20);
  await b.settle();
  const c = new Device();
  await c.settle();
  expect((await a.view()).content[0]!.strokes).toHaveLength(60);
  expect(await b.view()).toEqual(await a.view());
  expect(await c.view()).toEqual(await a.view());
}, 30000);

test('a file missing from the middle stops at the gap, says so, and still sends', async () => {
  const [a, b] = await pair();
  for (const id of ['x', 'y', 'z']) { await a.save({ t: 'stroke.add', s: stroke('p1', id) }); await a.settle(); }
  const middle = cloud.live('changes').find((f) => f.appProperties['from'] === '3')!;
  middle.trashed = true;
  await b.save({ t: 'stroke.add', s: stroke('p1', 'mine') });
  await b.sync.now();
  expect(b.last.kind).toBe('gap');
  expect((await b.view()).content[0]!.strokes.map((s) => s.id)).toEqual(['mine', 'x']);
  middle.trashed = false;
  await b.settle();
  expect((await b.view()).content[0]!.strokes).toHaveLength(4);
});

test('storage put back to an earlier state does not hide new ink from the other device', async () => {
  const [a, b] = await pair();
  // Two databases that both believe they are the same device, as after restoring a disk.
  const copy = new Device();
  const sync = await a.store.syncState();
  await copy.store.changeSync((s) => Object.assign(s, sync));
  await copy.store.setMeta('clock', await a.store.getMeta('clock'));
  await a.save({ t: 'stroke.add', s: stroke('p1', 'before') });
  await a.settle();
  await copy.save({ t: 'stroke.add', s: stroke('p1', 'after') });
  await copy.settle();
  await b.settle(); await copy.settle();
  for (const d of [b, copy]) expect((await d.view()).content[0]!.strokes.map((s) => s.id).sort()).toEqual(['after', 'before']);
});

test('a deleted Drive folder is reported, and can be filled again from both devices', async () => {
  const [a, b] = await pair();
  await a.save({ t: 'stroke.add', s: stroke('p1', 'a') });
  await a.settle(); await b.settle();
  const before = await a.view();
  cloud.live('folder').find((f) => f.appProperties['role'] === 'root')!.trashed = true;
  await b.save({ t: 'stroke.add', s: stroke('p1', 'b') });
  for (const d of [a, b]) {
    d.reopen();
    await d.sync.now();
    expect(d.last.kind).toBe('gone');
  }
  expect(await a.view()).toEqual(before);
  await a.sync.startAgain(); await b.sync.startAgain();
  await a.settle(); await b.settle();
  const c = new Device();
  await c.settle();
  const plain = async (d: Device) => { const v = await d.view(); return { ...v, items: v.items.map((i) => ({ ...i, changedAt: 0 })), pages: v.pages.map((p) => ({ ...p, changedAt: 0 })) }; };
  expect((await c.view()).content[0]!.strokes.map((s) => s.id)).toEqual(['a', 'b']);
  expect(await plain(b)).toEqual(await plain(a));
  expect(await plain(c)).toEqual(await plain(a));
});

test('an expired sign-in, a full Drive and a newer app are each named, and nothing is lost', async () => {
  const [a, b] = await pair();
  signedIn = null;
  a.reopen();
  await a.save({ t: 'stroke.add', s: stroke('p1', 'a') });
  await a.sync.now();
  expect(a.last).toMatchObject({ kind: 'reconnect', waiting: 1 });
  signedIn = 'access';
  cloud.full = true;
  await a.sync.now();
  expect(a.last).toMatchObject({ kind: 'full', waiting: 1 });
  cloud.full = false;
  await a.settle();
  const newer = cloud.live('changes').at(-1)!;
  const right = newer.bytes;
  newer.bytes = await encodeChanges((await decodeChanges(right)).map((e) => ({ ...e, v: 2 as 1 })));
  await b.sync.now();
  expect(b.last.kind).toBe('update');
  newer.bytes = right;
  await b.settle();
  expect(await b.view()).toEqual(await a.view());
});

test('being hidden sends without fetching first', async () => {
  const [a] = await pair();
  await a.save({ t: 'stroke.add', s: stroke('p1') });
  a.awake = false;
  const asked: string[] = [];
  weather = (url, method) => { asked.push(`${method} ${new URL(url).pathname}`); return 'fine'; };
  await a.sync.now();
  expect(asked).toEqual(['POST /upload/drive/v3/files']);
  expect(await a.store.waiting()).toBe(0);
});
