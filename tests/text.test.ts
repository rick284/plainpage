import * as fc from 'fast-check';
import { expect, test } from 'vitest';
import { copyItem } from '../src/model/copy';
import { newPage, PAGE_SIZES } from '../src/model/make';
import type { StoredBlock, StoredItem, StoredPage } from '../src/model/reduce';
import type { Stroke } from '../src/model/types';
import { marked, partsOf } from '../src/recognise/read';
import { Index, plain } from '../src/search/search';
import { draftsFrom, numbered, numbersOf, relook, sortBlocks, textOf } from '../src/text/blocks';
import { edges, layoutText, lookOf, startOf } from '../src/text/layout';

const item = (id: string, more: Partial<StoredItem> = {}) => ({ id, kind: 'notebook', title: id, parent: null, tags: [], changedAt: 1, ...more }) as unknown as StoredItem;
const page = (id: string, of: string, order: string, more: Partial<StoredPage> = {}) => ({ id, item: of, order, width: 1620, height: 2160, paper: 'plain', layers: [], changedAt: 1, ...more }) as unknown as StoredPage;
const block = (id: string, on: string, text: string, order = 'a') => ({ id, page: on, order, style: 'body', runs: [{ text }] }) as StoredBlock;

test('marks at the start of a line become lists and boxes, and nothing else is lost', () => {
  expect(draftsFrom('Plan\r\n- one\n2. two\n[x] three\n[ ] four\n-5 degrees\n\n1.5 m').map((d) => [d.style, textOf(d), d.checked ?? false])).toEqual([
    ['body', 'Plan', false], ['bullet', 'one', false], ['numbered', 'two', false], ['checkbox', 'three', true], ['checkbox', 'four', false],
    ['body', '-5 degrees', false], ['body', '', false], ['body', '1.5 m', false]]);
});

test('paragraphs put in any order sort that way, and those already in order keep their keys', () => {
  fc.assert(fc.property(fc.uniqueArray(fc.nat(30), { minLength: 1 }), fc.uniqueArray(fc.nat(30), { minLength: 1 }), (a, b) => {
    const drafts = (ids: number[]) => ids.map((n) => ({ id: `b${n}`, style: 'body' as const, runs: [{ text: `${n}` }] }));
    const first = numbered('p', drafts(a), []), next = numbered('p', drafts(b), first);
    expect(sortBlocks(next).map((x) => x.id)).toEqual(b.map((n) => `b${n}`));
    expect(numbered('p', drafts(b), next)).toEqual(next);
  }));
});

test('no line of words is wider than the page allows, and every letter is there', () => {
  fc.assert(fc.property(fc.array(fc.record({ text: fc.string({ maxLength: 80 }), bold: fc.boolean() }), { maxLength: 6 }), (runs) => {
    const text = runs.map((r) => r.text).join(''), layout = layoutText(page('p', 'i', 'a'), [{ ...block('b', 'p', ''), runs }]);
    if (!layout) return;
    const lines = layout.boxes[0]!.lines;
    expect(lines.flatMap((l) => l.pieces.map((p) => p.text)).join('')).toBe(text.replaceAll('\n', ''));
    for (const l of lines) for (const p of l.pieces) if (p.text.trim()) expect(p.x + p.text.trimEnd().length * 32 * 0.45).toBeLessThanOrEqual(layout.left + layout.width + 0.01);
  }));
});

test('changing how some letters look leaves the words alone', () => {
  fc.assert(fc.property(fc.array(fc.string({ maxLength: 8 }), { maxLength: 5 }), fc.nat(45), fc.nat(45), (texts, a, b) => {
    const [from, to] = [Math.min(a, b), Math.max(a, b)], all = texts.join(''), out = relook(texts.map((text, i) => ({ text, bold: i % 2 === 0 })), from, to, (r) => ({ ...r, size: 20 }));
    expect(out.map((r) => r.text).join('')).toBe(all);
    expect(out.filter((r) => r.size).map((r) => r.text).join('')).toBe(all.slice(from, to));
  }));
});

test('words stand on printed lines at every size, wherever they began and however the page was ruled then', () => {
  const steps = { 'ruled-narrow': 56, 'ruled-standard': 64, 'ruled-wide': 80, 'margin-standard': 64, grid: 54 };
  for (const [paper, step] of Object.entries(steps)) for (const textTop of [undefined, 0, 48, 96, 500, 777]) {
    const on = page('p', 'i', 'a', { paper, ...(textTop === undefined ? {} : { textTop }) });
    expect(startOf(on) % step).toBe(0);
    const blocks = [8, 10, 24, 48, 72, 200].map((size, i) => ({ ...block(`b${i}`, 'p', 'x', `a${i}`), runs: [{ text: 'some words', size }], ...(i % 2 ? { spacing: 2 } : {}) }) as StoredBlock);
    for (const box of layoutText(on, blocks)!.boxes) for (const line of box.lines) {
      const under = (step - (line.y % step)) % step;
      expect(under).toBeGreaterThan(0);
      expect(under).toBeLessThanOrEqual(8);
    }
  }
});

test('words nobody has sized keep the lines they had, and centred and right lines end where they should', () => {
  expect([lookOf(page('p', 'i', 'a'), 'body').line, lookOf(page('p', 'i', 'a'), 'title').line]).toEqual([48, 96]);
  const at = (align?: 'center' | 'right') => { const l = layoutText(page('p', 'i', 'a'), [{ ...block('b', 'p', 'four  '), ...(align ? { align } : {}) }])!; return [l.boxes[0]!.lines[0]!.pieces[0]!.x - l.left, l.width] as const; };
  const wide = 4 * 32 * 0.45, [, width] = at();
  expect(at()[0]).toBe(0);
  expect(at('center')[0]).toBeCloseTo((width - wide) / 2);
  expect(at('right')[0]).toBeCloseTo(width - wide);
});

test('justified lines reach the edge, except the last', () => {
  const l = layoutText(page('p', 'i', 'a'), [{ ...block('b', 'p', 'some words of many lengths '.repeat(12).trim()), align: 'justify' }])!, lines = l.boxes[0]!.lines;
  expect(lines.length).toBeGreaterThan(3);
  lines.forEach((line, i) => {
    const p = line.pieces[0]!, text = p.text.trimEnd(), end = p.x + text.length * 32 * 0.45 + (p.space ?? 0) * (text.split(' ').length - 1);
    if (i < lines.length - 1) expect(end).toBeCloseTo(l.left + l.width); else expect(p.space).toBeUndefined();
  });
});

test('numbers count for each step in, and start again after anything else', () => {
  const list = (...parts: [string, number?][]) => numbersOf(parts.map(([style, indent]) => ({ style: style as 'body', indent })));
  expect(list(['numbered'], ['numbered', 1], ['numbered', 1], ['numbered'], ['numbered', 1], ['bullet', 1], ['numbered'], ['body'], ['numbered'], ['numbered', 3])).toEqual([1, 1, 2, 2, 1, 0, 3, 0, 1, 1]);
});

test('search finds words anywhere, in any order, without accents or capitals, but not in Trash', () => {
  const items = [item('Café plans', { tags: ['Roofing'], changedAt: 5 }), item('Old', { trashedAt: 9 } as object), item('Bin', { kind: 'folder', trashedAt: 9 } as object), item('Inside', { parent: 'Bin' })];
  const pages = [page('p2', 'Café plans', 'b', { reading: { text: 'ring Weatherly about gutters', model: 'm', version: 'v', at: 1 } }), page('p1', 'Café plans', 'a'), page('p3', 'Old', 'a'), page('p4', 'Inside', 'a')];
  const index = new Index(items, pages, [block('b1', 'p1', 'Ōtaki gutters\nare full'), block('b3', 'p3', 'gutters'), block('b4', 'p4', 'gutters')]);
  expect(index.find('cafe').map((f) => f.from)).toEqual(['title']);
  expect(index.find('ROOF').map((f) => f.from)).toEqual(['tag']);
  expect(index.find('full otaki').map((f) => [f.page, f.number, f.from])).toEqual([['p1', 1, 'typed']]);
  expect(index.find('gutters').map((f) => [f.page, f.number])).toEqual([['p1', 1], ['p2', 2]]);
  expect(index.find('  ')).toEqual([]);
  expect(index.find('gutters missing')).toEqual([]);
});

test('plain letters keep their places, whatever the script', () => {
  fc.assert(fc.property(fc.string({ unit: 'grapheme' }), (s) => { expect(plain(s).length).toBe(s.length); }));
  expect(plain('ĀÉİ')).toBe('aei');
});

test('five thousand pages are searched well within a moment', () => {
  const words = 'the roofer said that new brackets would be needed along the north side before winter '.repeat(8);
  const pages = Array.from({ length: 5000 }, (_, i) => page(`p${i}`, 'n', String(i).padStart(5, '0')));
  const index = new Index([item('n')], pages, pages.map((p, i) => block(`b${i}`, p.id, i === 4321 ? `${words} zebra` : words)));
  const start = performance.now();
  expect(index.find('zebra brackets').map((f) => f.number)).toEqual([4322]);
  expect(performance.now() - start).toBeLessThan(500);
});

test('a copy shares nothing with the first, and ink still belongs to its own paragraph', () => {
  const stroke = { id: 's', page: 'p', points: new Uint8Array(4), anchor: { block: 'b', dx: 1, dy: 2 } } as unknown as Stroke;
  const { id, ops } = copyItem(item('x', { favourite: true, tags: ['t'] }), 'x copy', [{ page: page('p', 'x', 'a', { event: { id: 'e' } } as object), content: { strokes: [stroke], placed: [], blocks: [block('b', 'p', 'hi')], seen: {} } }]);
  const text = JSON.stringify(ops);
  for (const old of ['p', 'b', 's', 'x']) expect(text).not.toContain(`:"${old}"`);
  expect(text).not.toMatch(/"event"|changedAt/);
  const put = ops.find((o) => o.t === 'block.put')!, add = ops.find((o) => o.t === 'stroke.add')!, sheet = ops.find((o) => o.t === 'page.put')!;
  expect(sheet).toMatchObject({ p: { item: id } });
  if (put.t === 'block.put' && add.t === 'stroke.add') expect(add.s.anchor?.block).toBe(put.b.id);
  expect(stroke.anchor!.block).toBe('b');
});

test('counts words that were wrong', () => {
  expect(marked('the quick brown fox', 'the quick brown fox')).toEqual({ words: 4, wrong: 0 });
  expect(marked('the quack brown', 'the quick brown fox')).toEqual({ words: 4, wrong: 2 });
  expect(marked('ring Sam[?]', 'ring Sam[?]')).toEqual({ words: 2, wrong: 1 });
  expect(marked('a b c d', 'a')).toEqual({ words: 1, wrong: 1 });
});

test('a tall page is cut between lines of writing, covering all of it', () => {
  const ink = Array.from({ length: 40 }, (_, i) => ({ bounds: { x0: 100, x1: 1400, y0: i * 100, y1: i * 100 + 60 } })) as never[];
  const parts = partsOf(ink);
  expect(parts.length).toBe(3);
  for (let i = 0; i < 40; i++) expect(parts.some((p) => p.y0 <= i * 100 && p.y1 >= i * 100 + 60)).toBe(true);
});

test('words run across a new page. One from before there was a choice keeps its lines, and a column is passed on', () => {
  const a3 = PAGE_SIZES.find((s) => s.name === 'A3')!, long = [block('b', 'p', 'word '.repeat(120))];
  const old = { ...newPage('i', { ...a3, paper: 'margin-standard' }, null) };
  delete old.textWidth;
  const fresh = newPage('i', { ...a3, paper: 'margin-standard' }, old);
  expect(fresh.textWidth).toBe('full');
  expect(edges(old)).toEqual({ left: 249, width: 992 });
  // As far from the right edge as every margin is.
  expect(edges(fresh)).toEqual({ left: 249, width: a3.width - 249 - 96 });
  // The same words on the same list, so what was laid out before is not used again.
  expect(layoutText(fresh, long)!.boxes[0]!.lines.length).toBeLessThan(layoutText(old, long)!.boxes[0]!.lines.length / 2);
  expect(newPage('i', a3, { ...old, textWidth: 'column' }).textWidth).toBe('column');
});
