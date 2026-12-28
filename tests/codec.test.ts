import { expect, test } from 'vitest';
import { decodePoints, encodePoints } from '../src/model/codec';
import { ulid } from '../src/model/id';

const points = Array.from({ length: 300 }, (_, i) => ({
  x: Math.sin(i) * 900 - 20, y: i * 7.3, pressure: (i % 11) / 10, tiltX: (i % 181) - 90, tiltY: 90 - (i % 181), t: i * 4.2,
}));

test('points survive a round trip within the stated precision', () => {
  for (const input of [points, points.map((p) => ({ ...p, tiltX: 0, tiltY: 0 })), points.slice(0, 1), []]) {
    const back = decodePoints(encodePoints(input));
    expect(back.length).toBe(input.length);
    back.forEach((b, i) => {
      const a = input[i]!;
      expect(Math.abs(b.x - a.x)).toBeLessThanOrEqual(1 / 32);
      expect(Math.abs(b.y - a.y)).toBeLessThanOrEqual(1 / 32);
      expect(Math.abs(b.pressure - a.pressure)).toBeLessThanOrEqual(1 / 510 + 1e-9);
      expect([b.tiltX + 0, b.tiltY + 0]).toEqual([a.tiltX, a.tiltY]);
      expect(Math.abs(b.t - a.t)).toBeLessThanOrEqual(0.5 + 1e-9);
    });
  }
});

test('every shortened or lengthened stroke is refused', () => {
  const bytes = encodePoints(points.slice(0, 20));
  for (let n = 0; n < bytes.length; n++) expect(() => decodePoints(bytes.slice(0, n))).toThrow(RangeError);
  expect(() => decodePoints(Uint8Array.from([...bytes, 0]))).toThrow(RangeError);
  expect(() => decodePoints(Uint8Array.from([1, 0, 255, 255, 255, 255, 15]))).toThrow(RangeError);
  expect(() => decodePoints(Uint8Array.from([2, 0, 0]))).toThrow(RangeError);
});

test('ids sort in the order they were made', () => {
  const ids = Array.from({ length: 5000 }, () => ulid());
  expect([...ids].sort()).toEqual(ids);
  expect(new Set(ids).size).toBe(ids.length);
});
