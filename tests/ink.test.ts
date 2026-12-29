import * as fc from 'fast-check';
import { describe, expect, test, vi } from 'vitest';
import type { Drawn } from '../src/ink/drawn';
import { eraseFrom } from '../src/ink/erase';
import { Gestures } from '../src/ink/gestures';
import { circled, lineAt, moved, wordAround } from '../src/ink/select';
import { boxOnPage, boxOnScreen, squared, toPage, toScreen } from '../src/ink/place';
import { cropped, lies, movedPicture, pictured, touches } from '../src/ink/pictures';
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
  /** Two fingers either side of a middle that can move, spread and twist. */
  const two = (y: number, to: { dx?: number; dy?: number; spread?: number; twist?: number }, ms = 900) => {
    const got = { x: 0, y: 0, zoom: 1, turn: 0, other: [] as string[], loose: 0 }, other = (s: string) => () => { got.other.push(s); };
    const g = new Gestures({
      move: (dx, dy) => { got.x += dx; got.y += dy; }, zoom: (f) => { got.zoom *= f; }, turn: (a) => { got.turn += a; }, loosen: () => { got.loose++; }, end() {},
      tap: other('tap'), undo: other('undo'), redo: other('redo'), swipe: other('swipe'), drawer: other('drawer'), scrubber: other('scrubber'), canMove: () => false,
    }, () => ({ width: 400, height: 900 }));
    const at = (k: number, side: number) => {
      const r = 60 * (1 + ((to.spread ?? 1) - 1) * k), a = (to.twist ?? 0) * k;
      return [200 + (to.dx ?? 0) * k + side * r * Math.cos(a), y + (to.dy ?? 0) * k + side * r * Math.sin(a)] as const;
    };
    g.down(0, ...at(0, -1), 0); g.down(1, ...at(0, 1), 1);
    for (let k = 1; k <= 30; k++) { g.move(0, ...at(k / 30, -1), (ms * k) / 30); g.move(1, ...at(k / 30, 1), (ms * k) / 30); }
    g.up(0, ms); g.up(1, ms);
    return got;
  };
  test('a pinch works wherever it starts, top and bottom included', () => {
    for (const y of [30, 60, 400, 850, 880]) {
      const got = two(y, { spread: 2 });
      expect(got.zoom).toBeGreaterThan(1.6);
      expect([got.turn, got.other]).toEqual([0, []]);
    }
  });
  test('zooming out and back in one go never goes dead near where it began', () => {
    const seen: number[] = [];
    const g = new Gestures({ move() {}, zoom: (f) => { seen.push(f); }, end() {}, tap() {}, undo() {}, redo() {}, swipe() {}, drawer() {}, scrubber() {}, canMove: () => false }, () => ({ width: 400, height: 900 }));
    g.down(0, 100, 400, 0); g.down(1, 300, 400, 0);
    // One finger stays still.
    for (const x of [340, 320, 305, 300, 295]) g.move(1, x, 400);
    expect(seen).toHaveLength(3);
    expect(seen.at(-1)).toBeLessThan(1);
  });
  test('a twist turns, a pinch with a little twist in it does not, and a drag does neither', () => {
    const turn = two(400, { twist: 1 });
    expect(turn.turn).toBeGreaterThan(0.75);
    expect(turn.turn).toBeLessThan(1.01);
    expect(two(400, { spread: 2, twist: 0.15 }).turn).toBe(0);
    const drag = two(400, { dx: 120, dy: 50, spread: 1.03, twist: 0.05 });
    expect([drag.zoom, drag.turn, drag.other, drag.loose]).toEqual([1, 0, [], 1]);
    expect(drag.x).toBeGreaterThan(100);
  });
  test('a pinch zooms and never turns the page', () => {
    expect(play((g) => {
      g.down(0, 180, 400, 0); g.down(1, 220, 400, 5);
      for (let k = 1; k <= 10; k++) { g.move(0, 180 - k * 12, 400); g.move(1, 220 + k * 12, 400); }
      g.up(0, 200); g.up(1, 210);
    })).toEqual(['zoom']);
  });
});

test('a spot on the page and on the screen go back and forth at any turn and size', () => {
  fc.assert(fc.property(fc.double({ min: -3, max: 3, noNaN: true }), fc.double({ min: 0.1, max: 5, noNaN: true }), fc.integer({ min: -500, max: 500 }), fc.integer({ min: -500, max: 500 }), (angle, scale, x, y) => {
    const place = { scale, angle, x: 40, y: -70 }, back = toPage(place, toScreen(place, { x, y }));
    expect(back.x).toBeCloseTo(x, 5);
    expect(back.y).toBeCloseTo(y, 5);
  }));
  const quarter = { scale: 2, angle: Math.PI / 2, x: 100, y: 0 };
  expect(Object.values(boxOnScreen(quarter, { x0: 0, y0: 0, x1: 10, y1: 20 })).map(Math.round)).toEqual([60, 0, 100, 20]);
  expect(Object.values(boxOnPage(quarter, { x0: 60, y0: 0, x1: 100, y1: 20 })).map((n) => Math.round(n) + 0)).toEqual([0, 0, 10, 20]);
  expect([squared(0.05, 0.08), squared(1.55, 0.08), squared(0.5, 0.08), squared(-3.12, 0.08)].map((a) => Number(Math.abs(a).toFixed(4)))).toEqual([0, 1.5708, 0.5, 3.1416]);
});

test('circling takes ink that is mostly inside, and ink turns about a point', () => {
  const loop = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 60 }, { x: 0, y: 60 }];
  const drawn = (points: InkPoint[]) => ({ points }) as Drawn;
  const most = drawn([10, 20, 30, 90].map((x) => point(x, 30))), little = drawn([10, 70, 80, 90].map((x) => point(x, 30)));
  expect(circled([most, little], loop)).toEqual([most]);
  const [p] = moved([point(20, 10)], { cx: 10, cy: 10, scale: 2, angle: Math.PI / 2, dx: 5, dy: 0 });
  expect([p!.x, p!.y].map(Math.round)).toEqual([15, 30]);
});

test('a placed picture turns, resizes and crops about the right spots, and can be tapped', () => {
  const o = { id: 'a', page: 'p', layer: 'l', order: 'a', kind: 'image' as const, file: 'f', title: '', x: 100, y: 200, w: 400, h: 200, angle: 0 };
  const change = { cx: 100, cy: 200, scale: 2, angle: Math.PI / 2, dx: 10, dy: 0 }, now = movedPicture(o, change);
  expect([now.w, now.h, Number(now.angle.toFixed(4))]).toEqual([800, 400, 1.5708]);
  // Its own corner stays at the middle of the turn, apart from the move.
  const corner = lies(now);
  expect([Math.round(corner.x), Math.round(corner.y)]).toEqual([110, 200]);
  expect(Object.values(pictured(now).bounds).map(Math.round)).toEqual([-290, 200, 110, 1000]);
  expect([touches(pictured(now), { x: 0, y: 900 }), touches(pictured(now), { x: 300, y: 300 })]).toEqual([true, false]);
  // The part kept stays put, turned or not, and cropping can be taken back.
  const spot = (p: typeof o, x: number, y: number, crop = { x: 0, y: 0, w: 1, h: 1 }) => toScreen(lies(p), { x: ((x - crop.x) / crop.w) * p.w, y: ((y - crop.y) / crop.h) * p.h });
  const crop = { x: 0.25, y: 0.1, w: 0.5, h: 0.6 }, less = cropped(now, crop), back = cropped(less, { x: 0, y: 0, w: 1, h: 1 });
  const before = spot(now as typeof o, 0.4, 0.3), after = spot(less as typeof o, 0.4, 0.3, crop);
  expect(Math.hypot(before.x - after.x, before.y - after.y)).toBeLessThan(1e-6);
  expect([back.crop, Math.round(back.w), Math.round(back.h), Math.round(back.x), Math.round(back.y)]).toEqual([undefined, 800, 400, Math.round(now.x), Math.round(now.y)]);
});

describe('choosing handwriting by tapping it', () => {
  const line = (id: string, ...spots: [number, number][]): Drawn => {
    const points = spots.map(([x, y]) => ({ x, y, pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 })), xs = spots.map((s) => s[0]), ys = spots.map((s) => s[1]);
    return {
      points, outlines: [], bounds: { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) },
      stroke: { id, page: 'p', layer: 'l', tool: 'ballpoint', color: '#000000', size: 2, brushVersion: 1, seed: 0, input: 'pen', points: new Uint8Array() },
    };
  };
  const a = line('a', [0, 0], [20, 60]), b = line('b', [28, 0], [28, 60]), c = line('c', [38, 10], [60, 60]);
  const far = line('far', [130, 0], [150, 60]), arrow = line('arrow', [62, 60], [900, 300]), beyond = line('beyond', [905, 300], [930, 340]);
  const all = [a, b, c, far, arrow, beyond], ids = (list: Drawn[]) => list.map((d) => d.stroke.id).sort();

  test('the nearest line within reach', () => {
    expect(lineAt(all, { x: 31, y: 30 }, 10)).toBe(b);
    expect(lineAt(all, { x: 480, y: 185 }, 10)).toBe(arrow);
    expect(lineAt(all, { x: 95, y: 20 }, 10)).toBeNull();
  });
  test('the word around it stops at a gap, and at a long line', () => {
    expect(ids(wordAround(all, a))).toEqual(['a', 'b', 'c']);
    expect(ids(wordAround(all, far))).toEqual(['far']);
  });
});

test('a side stretches one way only, and a turned picture keeps square corners', () => {
  const across = { cx: 100, cy: 200, scale: 1, angle: 0, dx: 0, dy: 0, stretch: { x: 2, y: 1 } };
  expect(moved([point(120, 260)], across)[0]).toMatchObject({ x: 140, y: 260 });
  const o = { id: 'o', page: 'p', layer: 'l', order: 'a', kind: 'image' as const, title: '', file: 'f', x: 100, y: 200, w: 80, h: 40, angle: 0 };
  expect(movedPicture(o, across)).toMatchObject({ x: 100, y: 200, w: 160, h: 40, angle: 0 });
  // Lying on its side, it is its own height that runs across the page.
  const side = movedPicture({ ...o, angle: Math.PI / 2 }, across);
  expect(side.w).toBeCloseTo(80);
  expect(side.h).toBeCloseTo(80);
  expect(side.angle).toBeCloseTo(Math.PI / 2);
});
