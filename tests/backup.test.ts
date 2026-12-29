import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import 'fake-indexeddb/auto';
import { expect, test } from 'vitest';
import { BadBackup, makeBackup, readBackup, restoreInto } from '../src/files/backup';
import { itemOps } from '../src/model/make';
import { ulid } from '../src/model/id';
import type { Page, Stroke } from '../src/model/types';
import { IdbStore } from '../src/store/idb';

const stroke = (page: string, id: string): Stroke => ({
  id, page, layer: 'l', tool: 'marker', color: '#123456', size: 7, brushVersion: 2, seed: 9, input: 'touch', points: new Uint8Array([1, 0, 0, 7, 8, 9]),
});
const page = (id: string, item: string, order: string): Page => ({ id, item, order, width: 100, height: 200, paper: 'grid', layers: [{ id: 'l', name: 'Ink', visible: true }] });
const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==', 'base64');
const paint = async () => ({ jpeg: new Uint8Array(jpeg), width: 1, height: 1 });

async function library() {
  const store = new IdbStore(ulid());
  await store.commit([
    ...itemOps('f', { kind: 'folder', parent: null, title: 'Mahi ā-wiki' }),
    ...itemOps('n', { kind: 'notebook', parent: 'f', title: 'Site: visit?' }),
    ...itemOps('old', { kind: 'quick', parent: null, title: 'Binned', trashedAt: Date.now() }),
    { t: 'page.put', p: page('p2', 'n', 'b') }, { t: 'page.put', p: page('p1', 'n', 'a') }, { t: 'page.put', p: page('p3', 'old', 'a') }, { t: 'page.put', p: page('gone', 'n', 'c') },
    { t: 'stroke.add', s: stroke('p1', 's2') }, { t: 'stroke.add', s: stroke('p1', 's1') }, { t: 'stroke.add', s: stroke('p3', 's3') }, { t: 'stroke.add', s: stroke('gone', 's4') },
    { t: 'stroke.replace', remove: ['s1'], add: [stroke('p1', 's1~x')] }, { t: 'page.remove', id: 'gone' },
  ]);
  return store;
}

test('a backup restores into a new folder, and changes nothing already there', async () => {
  const store = await library();
  const old = await store.items();
  const page = async () => { const { seen: _, ...rest } = await store.content('p1'); return rest; };
  const before = [old, await store.pages('n'), await page()];
  const zip = new Uint8Array(await (await makeBackup(await store.everything(), paint)).arrayBuffer());
  const { changes, made } = await readBackup(zip);
  const done = restoreInto('Restored', changes, made);
  expect(done).toMatchObject({ notebooks: 2, pages: 3, strokes: 3 });
  await store.commit(done.ops);

  const items = await store.items(), named = (t: string) => items.filter((i) => i.title === t);
  expect([items.filter((i) => old.some((b) => b.id === i.id)), await store.pages('n'), await page()]).toEqual(before);
  const [restored] = named('Restored');
  const folder = named('Mahi ā-wiki').find((i) => i.id !== 'f')!, copy = named('Site: visit?').find((i) => i.id !== 'n')!;
  expect([restored!.parent, folder.parent, copy.parent]).toEqual([null, restored!.id, folder.id]);
  const pages = await store.pages(copy.id);
  expect(pages.map((p) => [p.order, p.paper])).toEqual([['a', 'grid'], ['b', 'grid']]);
  const ink = (await store.content(pages[0]!.id)).strokes;
  // Same ink, in the same drawing order.
  expect(ink.map(({ id: _, page: __, ...s }) => s)).toEqual((await store.content('p1')).strokes.map(({ id: _, page: __, ...s }) => s));
  expect(ink).toHaveLength(2);
  expect(named('Binned').find((i) => i.id !== 'old')).toMatchObject({ parent: named('Was in Trash')[0]!.id });
  expect(named('Binned').find((i) => i.id !== 'old')!.trashedAt).toBeUndefined();
});

test('a damaged backup is refused before anything is restored', async () => {
  const zip = new Uint8Array(await (await makeBackup(await (await library()).everything(), paint)).arrayBuffer());
  const names = new TextDecoder('latin1').decode(zip);
  for (const spot of [names.indexOf('notes.bin') + 40, names.indexOf('"app"') + 8]) {
    const bent = zip.slice();
    bent[spot]! ^= 1;
    await expect(readBackup(bent)).rejects.toThrow(BadBackup);
  }
  await expect(readBackup(zip.slice(0, zip.length >> 1))).rejects.toThrow(BadBackup);
  await expect(readBackup(new TextEncoder().encode('hello'))).rejects.toThrow(BadBackup);
});

test('other programs can open the ZIP', async () => {
  const zip = new Uint8Array(await (await makeBackup(await (await library()).everything(), paint)).arrayBuffer());
  const folder = mkdtempSync(join(tmpdir(), 'plainpage-zip-'));
  try {
    writeFileSync(join(folder, 'b.zip'), zip);
    let listing = '';
    try { listing = execFileSync('python3', ['-I', '-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print("\\n".join(z.namelist()))', join(folder, 'b.zip')], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf8' } }); }
    catch (error) { if ((error as { code?: string }).code === 'ENOENT') return; throw error; }
    expect(listing.trim().split('\n')).toEqual(['pdf/Mahi ā-wiki/Site- visit-.pdf', 'notes.bin', 'manifest.json']);
  } finally { rmSync(folder, { recursive: true }); }
});

test('with the files that notes use, a backup gives them back whole, says which are missing, and notices damage', async () => {
  const bytes = new TextEncoder().encode('%PDF-1.7 a drawing'), sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
  async function* originals() {
    yield { name: 'Bracket.pdf', sha256: sha, blob: new Blob([bytes], { type: 'application/pdf' }) };
    yield { name: 'Not here.jpg', sha256: 'f'.repeat(64), blob: null };
  }
  const zip = new Uint8Array(await (await makeBackup(await (await library()).everything(), paint, new Date(), originals())).arrayBuffer());
  const { files } = await readBackup(zip);
  expect(files.map((f) => [f.sha256, f.blob.type])).toEqual([[sha, 'application/pdf']]);
  expect(new Uint8Array(await files[0]!.blob.arrayBuffer())).toEqual(bytes);
  expect(new TextDecoder('latin1').decode(zip)).toContain('"missing": [\n    "Not here.jpg"\n  ]');
  const bent = zip.slice();
  bent[new TextDecoder('latin1').decode(zip).indexOf('a drawing')]! ^= 1;
  await expect(readBackup(bent)).rejects.toThrow(BadBackup);
});
