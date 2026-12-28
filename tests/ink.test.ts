import * as fc from 'fast-check';
import { describe, expect, test, vi } from 'vitest';
import type { Drawn } from '../src/ink/drawn';
import { eraseFrom } from '../src/ink/erase';
import { Gestures } from '../src/ink/gestures';
import { circled, moved } from '../src/ink/select';
import { recognise } from '../src/ink/shapes';
import { orderBetween } from '../src/model/order';
import type { StoredItem } from '../src/model/reduce';
import type { InkPoint } from '../src/model/types';
import { moveTargets, parentOf, sortItems } from '../src/model/library';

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

// The app's pens against the copy the Phase 0 page keeps, which is how earlier ink was drawn.
class RecordedPath { ops: number[] = []; moveTo(...n: number[]) { this.ops.push(...n); } quadraticCurveTo(...n: number[]) { this.ops.push(...n); } closePath() {} }

test('ink already written looks the same under the new pens', async () => {
  vi.stubGlobal('Path2D', RecordedPath);
  const now = await import('../src/ink/brush');
  const then = await import('../spike/ink/brush');
  const points = Array.from({ length: 60 }, (_, i) => ({ ...point(i * 7, 40 * Math.sin(i / 4), i * (3 + (i % 5))), pressure: 0.2 + 0.6 * Math.abs(Math.sin(i / 9)) }));
  for (const look of [{ tool: 'ballpoint', size: 4, brushVersion: 1 }, { tool: 'ballpoint', size: 5, brushVersion: 2 }, { tool: 'fineliner', size: 3, brushVersion: 2 }] as const) {
    for (const input of ['pen', 'touch', 'mouse'] as const) {
      for (const some of [points, points.slice(0, 1), points.slice(0, 3)]) {
        const a = (now.outlinesOf(some, look, input)[0]!.path as unknown as RecordedPath).ops;
        const b = (then.strokePath(some, look, input) as unknown as RecordedPath).ops;
        expect(a.length).toBe(b.length);
        a.forEach((n, i) => expect(n).toBeCloseTo(b[i]!, 6));
      }
    }
  }
  vi.unstubAllGlobals();
});

describe('hold to snap', () => {
  const wobble = (list: [number, number][]) => list.map(([x, y], i) => point(x + 3 * Math.sin(i * 1.7), y + 3 * Math.cos(i * 2.3), i * 8));
  const along = (corners: [number, number][]) => corners.slice(1).flatMap(([x, y], i) => Array.from({ length: 25 }, (_, k): [number, number] =>
    [corners[i]![0] + ((x - corners[i]![0]) * k) / 24, corners[i]![1] + ((y - corners[i]![1]) * k) / 24]));
  const round = (rx: number, ry: number) => Array.from({ length: 80 }, (_, i): [number, number] => [300 + rx * Math.cos((i / 79) * 6.2), 300 + ry * Math.sin((i / 79) * 6.2)]);

  test.each<[string, [number, number][]]>([
    ['line', along([[100, 100], [500, 110]])],
    ['circle', round(120, 125)], ['circle', round(200, 110)],
    ['rectangle', along([[100, 100], [420, 108], [414, 300], [96, 294], [102, 104]])],
    ['rectangle', along([[100, 100], [300, 104], [296, 300], [98, 296], [101, 103]])],
    ['triangle', along([[100, 300], [250, 90], [420, 305], [104, 298]])],
  ])('a rough %s becomes a neat one', (name, spots) => { expect(recognise(wobble(spots))?.name).toBe(name); });

  test('handwriting is left alone', () => {
    expect(recognise(wobble(along([[0, 0], [20, 30], [40, 0]])))).toBeNull();
    expect(recognise(wobble(along([[0, 0], [80, 120], [160, 0], [240, 120], [320, 0]])))).toBeNull();
    expect(recognise(wobble(along([[100, 100], [300, 100], [300, 300]])))).toBeNull();
  });
});

describe('fingers', () => {
  const play = (steps: (g: Gestures) => void, canMove = false) => {
    const seen: string[] = [];
    const g = new Gestures({
      move: () => { if (seen.at(-1) !== 'move') seen.push('move'); }, zoom: () => { if (seen.at(-1) !== 'zoom') seen.push('zoom'); },
      end() {}, tap: () => seen.push('tap'), undo: () => seen.push('undo'), redo: () => seen.push('redo'),
      swipe: (d) => seen.push(d), drawer: () => seen.push('drawer'), scrubber: () => seen.push('scrubber'), canMove: () => canMove,
    }, () => ({ width: 400, height: 900 }));
    steps(g);
    return seen.filter((s, i, all) => s !== 'move' && !(s === 'zoom' && all.indexOf('zoom') < i));
  };
  /** Moves `n` fingers from one place to another. */
  const drag = (n: number, x0: number, y0: number, x1: number, y1: number, ms = 200) => (g: Gestures) => {
    for (let i = 0; i < n; i++) g.down(i, x0 + i * 40, y0, i);
    for (let k = 1; k <= 10; k++) for (let i = 0; i < n; i++) g.move(i, x0 + i * 40 + ((x1 - x0) * k) / 10, y0 + ((y1 - y0) * k) / 10);
    for (let i = 0; i < n; i++) g.up(i, ms);
  };

  test('taps', () => {
    expect([1, 2, 3].map((n) => play(drag(n, 100, 400, 102, 401)))).toEqual([['tap'], ['undo'], ['redo']]);
    expect(play(drag(2, 100, 400, 100, 400, 900))).toEqual([]);
  });
  test('swipes turn pages, but not from the edge, not slowly, and not while the page can still slide', () => {
    expect(play(drag(1, 300, 400, 120, 410))).toEqual(['next']);
    expect(play(drag(2, 100, 400, 280, 410))).toEqual(['previous']);
    expect(play(drag(1, 10, 400, 200, 410))).toEqual([]);
    expect(play(drag(1, 300, 400, 120, 410, 900))).toEqual([]);
    expect(play(drag(1, 300, 400, 120, 410), true)).toEqual([]);
    expect(play(drag(1, 200, 600, 210, 300))).toEqual([]);
  });
  test('two fingers down from the top, and up from the bottom', () => {
    expect(play(drag(2, 150, 40, 155, 200))).toEqual(['drawer']);
    expect(play(drag(1, 200, 850, 205, 700))).toEqual(['scrubber']);
  });
  test('a pinch zooms and never turns the page', () => {
    expect(play((g) => {
      g.down(0, 180, 400, 0); g.down(1, 220, 400, 5);
      for (let k = 1; k <= 10; k++) { g.move(0, 180 - k * 12, 400); g.move(1, 220 + k * 12, 400); }
      g.up(0, 200); g.up(1, 210);
    })).toEqual(['zoom']);
  });
});

test('circling takes ink that is mostly inside, and ink turns about a point', () => {
  const loop = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 60 }, { x: 0, y: 60 }];
  const drawn = (points: InkPoint[]) => ({ points }) as Drawn;
  const most = drawn([10, 20, 30, 90].map((x) => point(x, 30))), little = drawn([10, 70, 80, 90].map((x) => point(x, 30)));
  expect(circled([most, little], loop)).toEqual([most]);
  const [p] = moved([point(20, 10)], { cx: 10, cy: 10, scale: 2, angle: Math.PI / 2, dx: 5, dy: 0 });
  expect([p!.x, p!.y].map(Math.round)).toEqual([15, 30]);
});
