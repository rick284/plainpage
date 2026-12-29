import { expect, test } from 'vitest';
import { mayGo, toHold, UNUSED_DAYS, usesOf, type Library } from '../src/files/uses';

const DAY = 24 * 3600_000, NOW = 1000 * DAY;
const item = (id: string, more = {}) => ({ id, kind: 'pdf', parent: null, title: id, changedAt: 0, ...more }) as unknown as Library['items'][number];
const page = (id: string, of: string, file?: string) => ({ id, item: of, ...(file ? { background: { file, page: 1, rotate: 0 } } : {}) }) as unknown as Library['pages'][number];
const placed = (on: string, file: string) => ({ page: on, file }) as unknown as Library['placed'][number];
const asset = (sha256: string, derivedFrom?: string) => ({ sha256, ...(derivedFrom ? { derivedFrom } : {}) }) as unknown as Library['assets'][number];
const library = (more: Partial<Library> = {}): Library => ({
  items: [item('a'), item('b'), item('bin', { trashedAt: NOW - 5 * DAY }), item('gone', { trashedAt: NOW - 40 * DAY })],
  pages: [page('a1', 'a', 'pdf'), page('a2', 'a'), page('b1', 'b', 'shared'), page('c1', 'bin', 'binned'), page('d1', 'gone', 'old'), page('e1', 'not here yet', 'early')],
  placed: [placed('a2', 'photo'), placed('a2', 'shared'), placed('x1', 'on a deleted page')],
  deleted: [{ page: page('x1', 'a'), removedAt: NOW - DAY }, { page: page('x2', 'a', 'long deleted'), removedAt: NOW - 31 * DAY }] as unknown as Library['deleted'],
  assets: [asset('pdf', 'word'), asset('word'), asset('photo'), asset('shared')], ...more,
});

test('a file is needed by notes, by Trash, by deleted pages and by notes not here yet, with what it was made from', () => {
  const uses = usesOf(library(), NOW);
  expect([...uses.all].sort()).toEqual(['binned', 'early', 'on a deleted page', 'pdf', 'photo', 'shared', 'word']);
  expect([...uses.of.get('a')!].sort()).toEqual(['pdf', 'photo', 'shared', 'word']);
  // Written on since it went to Trash, it counts from then.
  expect(usesOf(library({ items: [item('gone', { trashedAt: NOW - 40 * DAY, changedAt: NOW - DAY })] }), NOW).all.has('old')).toBe(true);
});

test('the Surface holds everything unless told not to, and the phone only what it is told to', () => {
  const uses = usesOf(library(), NOW);
  expect([...toHold(uses, new Map([['a', false]]), false)].sort()).toEqual(['early', 'shared']);
  expect([...toHold(uses, new Map(), true)]).toEqual([]);
  expect([...toHold(uses, new Map([['b', true]]), true)]).toEqual(['shared']);
});

test('a file leaves only when nothing has needed it for a week, or when its note is not kept', () => {
  const uses = usesOf(library(), NOW), held = new Map(['pdf', 'shared', 'binned', 'old', 'on a deleted page'].map((f) => [f, NOW - 100 * DAY])), since: Record<string, number> = {};
  expect(mayGo(held, uses, new Map(), false, since, NOW)).toEqual([]);
  expect(since).toEqual({ old: NOW });
  expect(mayGo(held, uses, new Map(), false, since, NOW + (UNUSED_DAYS + 1) * DAY)).toEqual(['old']);
  // Needed again: the count starts over.
  mayGo(held, { ...uses, all: new Set([...uses.all, 'old']) }, new Map(), false, since, NOW);
  expect(since).toEqual({});
  // One it shares with a note that is kept stays.
  expect(mayGo(held, uses, new Map([['a', false]]), false, {}, NOW)).toEqual(['pdf']);
  expect(mayGo(new Map([['pdf', NOW - 1000]]), uses, new Map([['a', false]]), false, {}, NOW)).toEqual([]);
  // The phone leaves alone what was opened and never spoken about.
  expect(mayGo(held, uses, new Map(), true, {}, NOW)).toEqual([]);
});
