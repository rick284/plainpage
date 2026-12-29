import 'fake-indexeddb/auto';
import * as fc from 'fast-check';
import { beforeEach, expect, test, vi } from 'vitest';
import { Account } from '../src/google/account';
import { Docs } from '../src/google/docs';
import { Drive } from '../src/google/drive';
import { ulid } from '../src/model/id';
import { itemOps, newPage } from '../src/model/make';
import { copyItem } from '../src/model/copy';
import type { Block, BlockStyle, Run } from '../src/model/types';
import { IdbStore } from '../src/store/idb';
import type { NewOp } from '../src/store/store';
import { DocLinks } from '../src/sync/docs';
import { Sync } from '../src/sync/sync';
import { numbered, sortBlocks, textOf, type Draft } from '../src/text/blocks';
import { FakeDocs } from './fakeDocs';
import { FakeDrive, type Answer } from './fakeDrive';

let cloud: FakeDrive, google: FakeDocs;
let weather: (url: string, method: string) => 'fine' | 'there' | 'back';

/** Switches off every device so far, so that no timer of theirs reaches into the next pretend Drive. */
async function retire(): Promise<void> {
  const old = devices.splice(0);
  for (const d of old) d.on = false;
  for (const d of old) await d.sync.now();
}
beforeEach(async () => {
  await retire();
  cloud = new FakeDrive();
  google = new FakeDocs();
  weather = () => 'fine';
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (url === '/api/token') return Response.json({ accessToken: 'access', since: 0, expiresIn: 3600 });
    const method = init.method ?? 'GET', luck = weather(url, method);
    if (luck === 'there') throw new TypeError('lost');
    const asked = { method, url, headers: Object.fromEntries(new Headers(init.headers)), body: init.body ? new Uint8Array(await new Response(init.body).arrayBuffer()) : new Uint8Array() };
    const reply: Answer = url.includes('docs.googleapis') ? google.answer(asked) : cloud.answer(asked);
    if (luck === 'back') throw new TypeError('lost');
    return new Response(reply.body as BodyInit | undefined ?? null, { status: reply.status, headers: reply.headers ?? {} });
  });
});

const NOTE = 'n'.repeat(26), DOC = 'doc-a', page = { ...newPage(NOTE, { width: 1890, height: 2673, paper: 'plain' } as never, null), id: 'p'.repeat(26) };
let made = 0;
const devices: Device[] = [];
class Device {
  on = true;
  constructor() { devices.push(this); }
  store = new IdbStore(`link-${made++}`);
  sync = new Sync(this.store, new Drive(), { status() {}, arrived() {}, alone: async (work) => { await work(); return true; }, awake: () => this.on });
  links = new DocLinks(this.store, new Docs(new Account()), new Drive(), this.sync, { arrived() {}, saved: async () => {}, alone: async (_, work) => { await work(); return true; }, height: (p) => p.height });
  async start(): Promise<this> { await this.store.changeSync((s) => { s.connected = true; }); await this.sync.now(); return this; }
  async words(): Promise<Block[]> { return sortBlocks((await this.store.content(page.id)).blocks); }
  async lines(): Promise<string[]> { return (await this.words()).map(said); }
  /** Saves the page as an editor would. */
  async put(drafts: Draft[]): Promise<void> {
    const { blocks, seen } = await this.store.content(page.id), was = new Map(blocks.map((b) => [b.id, b])), now = numbered(page.id, drafts, blocks);
    const ops: NewOp[] = now.filter((b) => JSON.stringify(b) !== JSON.stringify(was.get(b.id))).map((b) => ({ t: 'block.put', b, seen }));
    const left = new Set(now.map((b) => b.id));
    await this.store.commit([...ops, ...blocks.filter((b) => !left.has(b.id)).map((b): NewOp => ({ t: 'block.remove', id: b.id, seen }))]);
  }
}
const draft = (text: string, style: BlockStyle = 'body', more: Partial<Draft> = {}): Draft => ({ id: ulid(), style, runs: text ? [{ text }] : [], ...more });
const said = (b: Pick<Block, 'style' | 'indent' | 'checked' | 'runs'>) => ({ title: 'HEADING_1 ', heading: 'HEADING_2 ', body: '', checkbox: b.checked ? '☑ ' : '☐ ', bullet: `*${'>'.repeat(b.indent ?? 0)} `, numbered: `1.${'>'.repeat(b.indent ?? 0)} ` })[b.style] + textOf(b).replace(/\n/g, '\v');

async function ready(drafts: Draft[]): Promise<Device> {
  const d = await new Device().start();
  await d.store.commit([...itemOps(NOTE, { kind: 'notebook', parent: null, title: 'Site' }), { t: 'page.put', p: page }]);
  await d.put(drafts);
  cloud.files.set(DOC, { id: DOC, name: 'Plan', mimeType: 'application/vnd.google-apps.document', parents: ['my-drive'], appProperties: {}, createdTime: '2026-01-01T00:00:00Z', modifiedTime: '2026-01-01T00:00:00Z', trashed: false, bytes: new Uint8Array() });
  google.add(DOC, 'Plan');
  google.type(DOC, 0, 'Not ours', {}, 'Tab 1');
  return d;
}
const together = async (d: Device) => { await d.links.now(NOTE); expect(google.lines(DOC)).toEqual(await d.lines()); };
const own = () => google.docs.get(DOC)!.tabs[0]!.units.map((u) => u.c).join('');

test('a tab named Plainpage is made with every kind of paragraph, and the rest of the Doc is left alone', async () => {
  const d = await ready([draft('Site visit', 'title'), draft('Who', 'heading'), draft('Meet at Ōtaki 🌉'), draft(''), draft('Bolts', 'bullet'), draft('M12', 'bullet', { indent: 1 }), draft('First', 'numbered'), draft('Second', 'numbered'), draft('Ring Ana', 'checkbox', { checked: true }), draft('Two\nlines')]);
  const before = own();
  await d.links.connect(NOTE, 'Site', { id: DOC, name: 'Plan' });
  expect(google.lines(DOC)).toEqual(['HEADING_1 Site visit', 'HEADING_2 Who', 'Meet at Ōtaki 🌉', '', '* Bolts', '*> M12', '1. First', '1. Second', '☑ Ring Ana', 'Two\vlines']);
  // One list, so it counts 1, 2.
  const lists = google.docs.get(DOC)!.tabs[1]!.units.flatMap((u) => (u.look?.list?.preset.startsWith('N') ? [u.look.list.id] : []));
  expect(new Set(lists).size).toBe(1);
  expect(own()).toBe(before);
  await d.links.now(NOTE);
  const { writes } = google;
  await d.links.now(NOTE);
  expect([google.writes, (await d.store.outbox()).length]).toEqual([writes, 0]);
});

test('changes go both ways, and what only looks different stays as it was', async () => {
  const bold: Run[] = [{ text: 'The bracket ' }, { text: 'must hold', bold: true }, { text: ' here' }];
  const d = await ready([{ ...draft(''), runs: bold }, draft('Two'), draft('Three')]);
  await d.links.connect(NOTE, 'Site', { id: DOC, name: 'Plan' });
  google.edit(DOC, (tab) => { for (const u of tab.units.slice(0, 3)) u.bold = true; tab.units.splice(3, 0, { c: '￼', other: true }); });
  google.edit(DOC, (tab) => { const at = tab.units.map((u) => u.c).join('').indexOf(' here'); tab.units.splice(at, 5, ...' there'.split('').map((c) => ({ c }))); });
  google.type(DOC, 2, 'Two and a half');
  const [one, two, three] = await d.words();
  await d.put([one!, { ...two!, runs: [{ text: 'Two, changed' }] }, { ...three!, style: 'heading' }]);
  await together(d);
  expect(await d.lines()).toEqual(['The bracket must hold there', 'Two, changed', 'Two and a half', 'HEADING_2 Three']);
  expect((await d.words())[0]!.runs).toEqual([{ text: 'The bracket ' }, { text: 'must hold', bold: true }, { text: ' there' }]);
  const first = await d.words();
  await d.put([{ ...first[0]!, runs: [{ text: 'The big bracket must hold there' }] }, ...first.slice(1)]);
  await together(d);
  const { units } = google.docs.get(DOC)!.tabs[1]!;
  expect(units.slice(0, 4).map((u) => [u.c, u.bold ?? false, u.other ?? false])).toEqual([['T', true, false], ['h', true, false], ['e', true, false], ['￼', false, true]]);
});

test('one paragraph changed on both sides: both versions are kept, on both sides', async () => {
  const d = await ready([draft('Before'), draft('Meet at ten'), draft('After')]);
  await d.links.connect(NOTE, 'Site', { id: DOC, name: 'Plan' });
  google.retype(DOC, 1, 'Meet at ten by the gate');
  const [a, b, c] = await d.words();
  await d.put([a!, { ...b!, runs: [{ text: 'Meet at eleven' }] }, c!]);
  expect((await d.links.now(NOTE)).both).toBe(1);
  expect(await d.lines()).toEqual(['Before', 'Meet at eleven', 'Meet at ten by the gate', 'After']);
  expect(google.lines(DOC)).toEqual(await d.lines());
  expect((await d.links.now(NOTE)).both).toBe(0);
});

test('deleted on one side goes from the other, unless it was changed there', async () => {
  const d = await ready(['One', 'Two', 'Three', 'Four', 'Five'].map((t) => draft(t)));
  await d.links.connect(NOTE, 'Site', { id: DOC, name: 'Plan' });
  google.retype(DOC, 1, null);
  google.retype(DOC, 2, 'Four, more');
  const w = await d.words();
  await d.put([w[0]!, w[1]!, w[2]!, w[4]!]);
  await together(d);
  expect(await d.lines()).toEqual(['One', 'Three', 'Four, more', 'Five']);
});

test('typed here while the Doc was being read: kept beside what came from the Doc', async () => {
  const d = await ready([draft('One'), draft('Two')]);
  await d.links.connect(NOTE, 'Site', { id: DOC, name: 'Plan' });
  google.retype(DOC, 0, 'One, from the Doc');
  // The editor read the page before the Doc's words came, and saves after.
  const { blocks, seen } = await d.store.content(page.id), one = blocks.find((b) => textOf(b) === 'One')!;
  await d.links.now(NOTE);
  await d.store.commit([{ t: 'block.put', b: { ...one, runs: [{ text: 'One, typed' }] }, seen }]);
  expect((await d.lines()).sort()).toEqual(['One, from the Doc', 'One, typed', 'Two']);
  await together(d);
  expect((await d.lines()).sort()).toEqual(['One, from the Doc', 'One, typed', 'Two']);
});

test('the Doc changes between reading and writing: nothing is written over', async () => {
  const d = await ready([draft('One'), draft('Two'), draft('Three')]);
  await d.links.connect(NOTE, 'Site', { id: DOC, name: 'Plan' });
  const [one, ...rest] = await d.words();
  await d.put([{ ...one!, runs: [{ text: 'One, here' }] }, ...rest]);
  google.retype(DOC, 0, 'One, there');
  google.meanwhile = () => google.type(DOC, 3, 'Just now');
  await together(d);
  expect(await d.lines()).toEqual(['One, here', 'One, there', 'Two', 'Three', 'Just now']);
});

test('an emptied or deleted tab, a deleted Doc and suggestions stop it, and the note keeps its words', async () => {
  const d = await ready(['One', 'Two', 'Three'].map((t) => draft(t)));
  await d.links.connect(NOTE, 'Site', { id: DOC, name: 'Plan' });
  const refused = async (kind: string) => { await expect(d.links.now(NOTE)).rejects.toMatchObject({ kind }); expect(await d.lines()).toEqual(['One', 'Two', 'Three']); };
  google.edit(DOC, (tab) => { tab.units.splice(0, tab.units.length - 1); });
  await refused('emptied');
  await d.links.putBack(NOTE);
  expect(google.lines(DOC)).toEqual(['One', 'Two', 'Three']);
  google.edit(DOC, (tab) => { tab.suggested = true; });
  await refused('suggested');
  google.docs.get(DOC)!.tabs.pop();
  await refused('tab');
  await d.links.putBack(NOTE);
  expect(google.lines(DOC)).toEqual(['One', 'Two', 'Three']);
  google.docs.delete(DOC);
  await refused('gone');
  await d.links.unlink(NOTE);
  expect(await d.links.link(NOTE)).toBe(null);
});

test('a new Doc is made with one tab, and a copy of the note is not linked', async () => {
  const d = await ready([draft('One')]), make = cloud.found.bind(cloud);
  cloud.found = (id) => { google.add(id, 'Site'); return make(id); };
  await d.links.connect(NOTE, 'Site', null);
  const { id } = (await d.links.link(NOTE))!;
  expect(google.docs.get(id)!.tabs.map((t) => t.title)).toEqual(['Plainpage']);
  expect(google.lines(id)).toEqual(['One']);
  const item = (await d.store.items())[0]!;
  await d.store.commit(copyItem(item, 'Copy', []).ops);
  expect((await d.store.items()).filter((i) => i.doc).length).toBe(1);
});

test('two devices, one Doc, lost replies and anything typed anywhere: all end the same, and no words are lost', async () => {
  const word = fc.constantFrom('gate', 'bolt', 'Ōtaki', 'steel', 'crew', '🌉', 'ten');
  const step = fc.record({ who: fc.constantFrom('a', 'b', 'doc'), what: fc.constantFrom('add', 'add', 'edit', 'kind', 'delete', 'move', 'sync', 'sync'), at: fc.nat(30), text: fc.array(word, { maxLength: 3 }), luck: fc.constantFrom('fine', 'fine', 'fine', 'there', 'back') });
  const kinds: BlockStyle[] = ['title', 'heading', 'body', 'bullet', 'numbered', 'checkbox'];
  await fc.assert(fc.asyncProperty(fc.array(step, { minLength: 4, maxLength: 22 }), async (steps) => {
    cloud = new FakeDrive(); google = new FakeDocs(); weather = () => 'fine';
    const a = await ready([draft('One x0'), draft('Two x1'), draft('Three x2')]);
    await a.links.connect(NOTE, 'Site', { id: DOC, name: 'Plan' });
    const b = await new Device().start(), either = { a, b };
    try {
    let n = 3;
    /** Each new paragraph has a mark of its own. It must be somewhere at the end unless someone deleted it. */
    const alive = new Set(['x0', 'x1', 'x2']);
    for (const { who, what, at, text, luck } of steps) {
      const mark = `x${n}`;
      if (who === 'doc') {
        const lines = google.lines(DOC), i = at % (lines.length + 1);
        if (what === 'add') { google.type(DOC, i, [...text, mark].join(' ')); alive.add(mark); n++; }
        else if (what === 'edit' && i < lines.length) google.retype(DOC, i, `${lines[i]!.replace(/^(\*>*|1\.>*|HEADING_\d) /, '')} ${text.join(' ')}`);
        else if (what === 'delete' && i < lines.length && lines.length > 1) { google.retype(DOC, i, null); alive.delete(/x\d+/.exec(lines[i]!)?.[0] ?? ''); }
        continue;
      }
      const d = either[who], list: Draft[] = (await d.words()).map(({ id, style, runs, checked, indent }) => ({ id: id.includes('~') ? ulid() : id, style, runs, ...(checked ? { checked } : {}), ...(indent ? { indent } : {}) })), i = at % Math.max(1, list.length);
      if (what === 'sync') {
        let left = at % 9;
        weather = (_, method) => (luck !== 'fine' && (method === 'POST' || at % 2) && left-- === 0 ? luck : 'fine');
        await d.links.now(NOTE).catch(() => {});
        weather = () => 'fine';
      } else if (what === 'add') { list.splice(at % (list.length + 1), 0, draft([mark, ...text].join(' '), kinds[at % 6]!)); alive.add(mark); n++; await d.put(list); }
      else if (list.length === 0) continue;
      else if (what === 'edit') { list[i] = { ...list[i]!, runs: [{ text: `${textOf(list[i]!)} ${text.join(' ')}` }] }; await d.put(list); }
      else if (what === 'kind') { const { checked: _, indent: __, ...rest } = list[i]!, style = kinds[at % 6]!; list[i] = { ...rest, style, ...(style === 'bullet' && at % 4 ? { indent: at % 4 } : {}), ...(style === 'checkbox' && at % 4 ? { checked: true } : {}) }; await d.put(list); }
      else if (what === 'move') { list.push(...list.splice(i, 1)); await d.put(list); }
      else if (what === 'delete' && list.length > 1) { alive.delete(/x\d+/.exec(textOf(list[i]!))?.[0] ?? ''); list.splice(i, 1); await d.put(list); }
    }
    const settle = async () => {
      for (let i = 0; i < 3; i++) for (const d of [a, b]) {
        // The wait after a failure is for the timer to keep, not this.
        for (let k = 0; k < 6; k++) { await d.sync.now(); if (d.sync.status.kind === 'ok') break; }
        await d.links.now(NOTE).catch(async (e) => { if (e.kind !== 'emptied') throw e; await d.links.putBack(NOTE); });
      }
    };
    await settle();
    const lines = await a.lines();
    expect(await b.lines()).toEqual(lines);
    expect(google.lines(DOC)).toEqual(lines);
    const all = lines.join(' ');
    for (const m of alive) expect(all.split(/\s/)).toContain(m);
    expect(own()).toBe('Not ours\n\n');
    } finally { await retire(); }
  }), { numRuns: Number(process.env['RUNS'] ?? 60), ...(process.env['SEED'] ? { seed: Number(process.env['SEED']) } : {}) });
}, 90_000);

test('a write that never arrived, and the same change made in the Doc by hand: the new paragraph stays', async () => {
  const d = await ready([draft('One'), draft('Two'), draft('Three')]);
  await d.links.connect(NOTE, 'Site', { id: DOC, name: 'Plan' });
  const w = await d.words();
  await d.put([draft('New'), w[0]!, w[1]!, { ...w[2]!, runs: [{ text: 'Three, more' }] }]);
  weather = (url) => (url.includes(':batchUpdate') ? 'there' : 'fine');
  await expect(d.links.now(NOTE)).rejects.toMatchObject({ code: 'offline' });
  weather = () => 'fine';
  google.retype(DOC, 2, 'Three, more');
  for (let i = 0; i < 3; i++) await d.sync.now();
  await together(d);
  expect(await d.lines()).toEqual(['New', 'One', 'Two', 'Three, more']);
});

test('a write that arrived though its reply was lost: what is then deleted in the Doc stays deleted', async () => {
  const d = await ready([draft('One'), draft('Two')]);
  await d.links.connect(NOTE, 'Site', { id: DOC, name: 'Plan' });
  await d.put([...(await d.words()), draft('New')]);
  weather = (url) => (url.includes(':batchUpdate') ? 'back' : 'fine');
  await expect(d.links.now(NOTE)).rejects.toMatchObject({ code: 'offline' });
  weather = () => 'fine';
  google.retype(DOC, 2, null);
  for (let i = 0; i < 3; i++) await d.sync.now();
  await together(d);
  expect(await d.lines()).toEqual(['One', 'Two']);
});
