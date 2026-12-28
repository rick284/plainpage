import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { play as tablesOf, readAll, toEnvelopes } from '../src/model/play';
import { targets } from '../src/model/reduce';
import type { Block, Envelope, Op, Page, Placed, Stroke } from '../src/model/types';

const stroke = (id: string, page = 'p1', color = '#000'): Stroke => ({
  id, page, layer: 'l1', tool: 'ballpoint', color, size: 4, brushVersion: 2, seed: 0, input: 'pen', points: new Uint8Array([1, 0, 0]),
});
const page = (id: string): Page => ({ id, item: 'i1', order: 'V', width: 10, height: 10, paper: 'plain', layers: [] });
const placed = (id: string, x: number): Placed => ({
  id, page: 'p1', layer: 'l1', order: 'V', kind: 'card', title: '', x, y: 0, w: 1, h: 1, angle: 0,
});
const block = (id: string, text: string): Block => ({ id, page: 'p1', order: 'V', style: 'body', runs: [{ text }] });
const op = (n: number, device: string, o: Op): Envelope =>
  ({ v: 1, opId: `${String(n).padStart(10, '0')}${device.padEnd(16, '0')}`, clock: { n, device }, op: o });

const play = (envelopes: readonly Envelope[]) => readAll(tablesOf(envelopes));
const ids = (s: readonly { id: string }[]) => s.map((x) => x.id);
/** Checks a result in every order the operations could arrive. */
function everyOrder(list: Envelope[], check: (state: ReturnType<typeof play>) => void) {
  const walk = (left: Envelope[], done: Envelope[]): void => {
    if (left.length === 0) check(play(done));
    left.forEach((e, i) => walk(left.toSpliced(i, 1), [...done, e]));
  };
  walk(list, []);
}

const id = fc.constantFrom('a', 'b', 'c', 'd');
const color = fc.constantFrom('#1', '#2');
const seen = fc.dictionary(fc.constantFrom('A0', 'B0'), fc.nat(12), { noNullPrototype: true });
const anyOp: fc.Arbitrary<Op> = fc.oneof(
  fc.tuple(id, color).map(([i, c]): Op => ({ t: 'stroke.add', s: stroke(i, 'p1', c) })),
  fc.tuple(fc.uniqueArray(id, { minLength: 1, maxLength: 4 }), fc.nat(4), color).map(([list, cut, c]): Op =>
    ({ t: 'stroke.replace', remove: list.slice(0, cut), add: list.slice(cut).map((i) => stroke(i, 'p1', c)) })),
  id.map((i): Op => ({ t: 'page.put', p: page(i) })),
  fc.tuple(id, fc.constantFrom('paper', 'order'), fc.string()).map(([i, field, value]): Op => ({ t: 'page.set', id: i, field, value })),
  fc.tuple(id, seen).map(([i, s]): Op => ({ t: 'page.remove', id: i, seen: s })),
  fc.tuple(id, fc.constantFrom('kind', 'title', 'parent'), fc.string()).map(([i, field, value]): Op => ({ t: 'item.set', id: i, field, value })),
  fc.tuple(id, fc.nat(9)).map(([i, x]): Op => ({ t: 'placed.put', o: placed(i, x) })),
  id.map((i): Op => ({ t: 'placed.remove', id: i })),
  fc.tuple(id, fc.string(), seen).map(([i, text, s]): Op => ({ t: 'block.put', b: block(i, text), seen: s })),
  fc.tuple(id, seen).map(([i, s]): Op => ({ t: 'block.remove', id: i, seen: s })),
  fc.tuple(id, fc.string()).map(([i, name]): Op =>
    ({ t: 'asset.put', a: { sha256: i, mime: 'image/png', name, bytes: 1, origin: { kind: 'device', fetchedAt: 0 } } })),
);

const history = fc.array(fc.tuple(fc.constantFrom('A', 'B'), anyOp), { minLength: 1, maxLength: 24 })
    .map((list) => list.map(([device, o], i) => op(i % 13 + 1, `${device}${Math.floor(i / 13)}`, o)));

test('the order operations arrive in never matters, nor does hearing one twice', async () => {
  const scenario = history.chain((list) => fc.tuple(fc.constant(list), fc.shuffledSubarray(list, { minLength: list.length }), fc.subarray(list)));
  await fc.assert(fc.property(scenario, ([list, shuffled, repeats]) => {
    expect(play([...shuffled, ...repeats])).toEqual(play(list));
  }), { numRuns: 10000 });
}, 60000);

test('records turned back into operations give the same notes, and merge the same with what comes later', async () => {
  await fc.assert(fc.property(history, fc.nat(24), (list, cut) => {
    const early = list.slice(0, cut), late = list.slice(cut);
    const again = toEnvelopes(Object.fromEntries(Object.entries(tablesOf(early)).map(([t, m]) => [t, m.values()])) as never);
    const strip = (s: ReturnType<typeof play>) => JSON.parse(JSON.stringify(s, (k, v: unknown) => (k === 'changedAt' ? undefined : v))) as unknown;
    expect(strip(play([...again, ...late]))).toEqual(strip(play(list)));
  }), { numRuns: 3000 });
}, 60000);

describe('clashes (BUILD-SPEC 9.4)', () => {
  test('both add strokes: keep all', () => everyOrder([
    op(1, 'A', { t: 'stroke.add', s: stroke('a') }), op(1, 'B', { t: 'stroke.add', s: stroke('b') }),
  ], (s) => expect(ids(s.strokes)).toEqual(['a', 'b'])));

  test('both replace one stroke: the later replacement shows alone', () => everyOrder([
    op(1, 'A', { t: 'stroke.add', s: stroke('a') }),
    op(2, 'A', { t: 'stroke.replace', remove: ['a'], add: [stroke('b'), stroke('c')] }),
    op(3, 'B', { t: 'stroke.replace', remove: ['a'], add: [stroke('d')] }),
  ], (s) => expect(ids(s.strokes)).toEqual(['d'])));

  test('erase, undo, redo and undo again', () => {
    const steps: Op[] = [
      { t: 'stroke.add', s: stroke('a') },
      { t: 'stroke.replace', remove: ['a'], add: [stroke('b'), stroke('c')] },
      { t: 'stroke.add', s: stroke('a') }, { t: 'stroke.replace', remove: ['b', 'c'], add: [] },
      { t: 'stroke.replace', remove: ['a'], add: [stroke('b'), stroke('c')] },
      { t: 'stroke.add', s: stroke('a') }, { t: 'stroke.replace', remove: ['b', 'c'], add: [] },
    ];
    const at = (n: number) => ids(play(steps.slice(0, n).map((o, i) => op(i + 1, 'A', o))).strokes);
    expect([at(1), at(2), at(4), at(5), at(7)]).toEqual([['a'], ['b', 'c'], ['a'], ['b', 'c'], ['a']]);
    everyOrder(steps.slice(0, 5).map((o, i) => op(i + 1, 'A', o)), (s) => expect(ids(s.strokes)).toEqual(['b', 'c']));
  });

  test('a page deleted here and written on there comes back with its ink, whichever clock is higher', () => {
    for (const n of [2, 9]) {
      everyOrder([
        op(1, 'A', { t: 'page.put', p: page('p1') }),
        op(5, 'A', { t: 'page.remove', id: 'p1', seen: { A: 4 } }),
        op(n, 'B', { t: 'stroke.add', s: stroke('a') }),
      ], (s) => { expect(ids(s.pages)).toEqual(['p1']); expect(ids(s.strokes)).toEqual(['a']); });
    }
  });

  test('a page deleted with nothing new stays deleted, until undone', () => {
    const list = [
      op(1, 'A', { t: 'page.put', p: page('p1') }), op(2, 'A', { t: 'stroke.add', s: stroke('a') }),
      op(3, 'A', { t: 'page.remove', id: 'p1', seen: { A: 2 } }),
    ];
    everyOrder(list, (s) => expect(s.pages).toEqual([]));
    everyOrder([...list, op(4, 'A', { t: 'page.put', p: page('p1') })], (s) => expect(ids(s.pages)).toEqual(['p1']));
  });

  test('different settings of one page are both kept', () => everyOrder([
    op(1, 'A', { t: 'page.put', p: page('p1') }),
    op(2, 'A', { t: 'page.set', id: 'p1', field: 'background', value: { file: 'f', page: 1, rotate: 90 } }),
    op(2, 'B', { t: 'page.set', id: 'p1', field: 'layers', value: [{ id: 'l2', name: 'Two', visible: true }] }),
  ], (s) => expect(s.pages[0]).toMatchObject({ background: { rotate: 90 }, layers: [{ id: 'l2' }] })));

  test('both edit one paragraph: the later shows, the other is kept beneath, and settling it leaves one', () => {
    const put = (n: number, d: string, text: string, seen: Record<string, number>) => op(n, d, { t: 'block.put', b: block('x', text), seen });
    const clash = [put(1, 'A', 'first', {}), put(2, 'A', 'mine', { A: 1 }), put(3, 'B', 'yours', { A: 1 })];
    const texts = (s: ReturnType<typeof play>) => s.blocks.map((b) => [b.runs[0]!.text, b.conflictWith]);
    everyOrder(clash, (s) => expect(texts(s)).toEqual([['yours', undefined], ['mine', 'x']]));
    everyOrder([...clash, put(4, 'A', 'both', { A: 2, B: 3 })], (s) => expect(texts(s)).toEqual([['both', undefined]]));
    // Deleting it on one device does not take away words the other had just written.
    everyOrder([...clash.slice(0, 2), op(9, 'B', { t: 'block.remove', id: 'x', seen: { A: 1 } })], (s) => expect(texts(s)).toEqual([['mine', undefined]]));
    everyOrder([...clash, op(9, 'B', { t: 'block.remove', id: 'x', seen: { A: 2, B: 3 } })], (s) => expect(s.blocks).toEqual([]));
  });

  test('both move one picture: the later move wins', () => everyOrder([
    op(1, 'A', { t: 'placed.put', o: placed('x', 1) }),
    op(2, 'A', { t: 'placed.put', o: placed('x', 2) }), op(2, 'B', { t: 'placed.put', o: placed('x', 3) }),
  ], (s) => expect(s.placed.map((o) => o.x)).toEqual([3])));
});

test('an operation from a newer app changes nothing', () => {
  expect(targets({ t: 'future.thing' } as unknown as Op)).toEqual([]);
});
