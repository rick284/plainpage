import * as fc from 'fast-check';
import { expect, test } from 'vitest';
import { eraseFrom } from '../src/ink/erase';
import { orderBetween } from '../src/model/order';
import type { StoredItem } from '../src/model/reduce';
import type { InkPoint } from '../src/model/types';
import { moveTargets, parentOf, sortItems } from '../src/ui/library';

const point = (x: number, y: number, t = x): InkPoint => ({ x, y, t, pressure: 0.5, tiltX: 0, tiltY: 0 });
const line = [0, 25, 50, 75, 100].map((x) => point(x, 0));

test('the eraser takes only what is beneath it', () => {
  const [left, right] = eraseFrom(line, { x: 60, y: -5 }, { x: 60, y: 5 }, 10)!;
  expect(left!.at(-1)!.x).toBeCloseTo(50, 3);
  expect(right![0]!.x).toBeCloseTo(70, 3);
  expect(right![0]!.t).toBeCloseTo(70, 3);
  expect([left![0]!.x, right!.at(-1)!.x]).toEqual([0, 100]);
});

test('a fast flick between two samples still cuts, a miss changes nothing, and a dot goes whole', () => {
  expect(eraseFrom(line, { x: 60, y: -900 }, { x: 60, y: 900 }, 10)).toHaveLength(2);
  expect(eraseFrom(line, { x: 60, y: 11 }, { x: 90, y: 40 }, 10)).toBeNull();
  expect(eraseFrom(line, { x: -20, y: 0 }, { x: 120, y: 0 }, 10)).toEqual([]);
  expect(eraseFrom([point(5, 5)], { x: 0, y: 0 }, { x: 9, y: 9 }, 3)).toEqual([]);
});

test('ink after a point exactly on the eraser\'s edge is kept', () => {
  const corner = [point(0, 0, 0), point(100, 0, 1), point(100, 50, 2)];
  const parts = eraseFrom(corner, { x: 0, y: 0 }, { x: 90, y: 0 }, 10)!;
  expect(parts).toHaveLength(1);
  expect(parts[0]!.map((p) => [p.x, p.y])).toEqual([[100, 0], [100, 50]]);
});

test('whatever is left is clear of the eraser, and nothing else has gone', async () => {
  const spot = fc.record({ x: fc.integer({ min: 0, max: 200 }), y: fc.integer({ min: 0, max: 200 }) });
  await fc.assert(fc.property(fc.array(spot, { minLength: 2, maxLength: 12 }), spot, spot, (spots, from, to) => {
    const points = spots.map((s, i) => point(s.x, s.y, i));
    const gap = (p: { x: number; y: number }) => {
      const dx = to.x - from.x, dy = to.y - from.y, l = dx * dx + dy * dy;
      const k = l === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - from.x) * dx + (p.y - from.y) * dy) / l));
      return Math.hypot(from.x + k * dx - p.x, from.y + k * dy - p.y);
    };
    const parts = eraseFrom(points, from, to, 15);
    const length = (list: InkPoint[]) => list.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - list[i]!.x, p.y - list[i]!.y), 0);
    if (!parts) return points.every((p) => gap(p) >= 15 - 1e-6);
    let kept = 0, wanted = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!, b = points[i]!, n = 400;
      for (let k = 0; k < n; k++) {
        const at = { x: a.x + (b.x - a.x) * (k + 0.5) / n, y: a.y + (b.y - a.y) * (k + 0.5) / n };
        if (gap(at) >= 15) wanted += Math.hypot(b.x - a.x, b.y - a.y) / n;
      }
    }
    for (const part of parts) {
      kept += length(part);
      for (let i = 1; i < part.length; i++) {
        const a = part[i - 1]!, b = part[i]!;
        for (const k of [0, 0.5, 1]) if (gap({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }) < 15 - 0.01) return false;
      }
    }
    return Math.abs(kept - wanted) < 2 + points.length * 2;
  }), { numRuns: 500 });
});

test('there is always room between two pages', async () => {
  await fc.assert(fc.property(fc.array(fc.nat(), { maxLength: 200 }), (places) => {
    const keys: string[] = [];
    for (const place of places) {
      const at = place % (keys.length + 1);
      keys.splice(at, 0, orderBetween(keys[at - 1] ?? null, keys[at] ?? null));
    }
    expect(keys.every((k, i) => i === 0 || keys[i - 1]! < k)).toBe(true);
  }));
  let key: string | null = null;
  for (let i = 0; i < 1000; i++) key = orderBetween(key, null);
  expect(key!.length).toBeLessThan(40);
});

test('folders that loop or are missing never hide notes', () => {
  const item = (id: string, kind: string, parent: string | null, changedAt = 0) => ({ id, kind, parent, title: id, changedAt }) as StoredItem;
  const all = new Map([
    item('a', 'folder', 'b'), item('b', 'folder', 'a'), item('n', 'notebook', 'gone'), item('m', 'notebook', 'c'),
    item('c', 'folder', null), item('d', 'folder', 'c'),
  ].map((i) => [i.id, i]));
  expect(['a', 'b', 'n', 'm', 'd'].map((id) => parentOf(all.get(id)!, all))).toEqual([null, null, null, 'c', 'c']);
  expect(moveTargets(new Set(['c']), all).map((t) => t.id)).toEqual(['a', 'b']);
  expect(sortItems([item('x', 'quick', null, 1), item('y', 'notebook', null, 2), item('z', 'folder', null)], { by: 'changed', reverse: false }).map((i) => i.id))
    .toEqual(['z', 'y', 'x']);
});
