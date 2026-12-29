import * as fc from 'fast-check';
import { expect, test } from 'vitest';
import { fromHsv, toHsv } from '../src/model/hsv';
import { SHADED, STRONG } from '../src/model/tools';

test('a colour comes back from the colour box exactly as it went in', () => {
  for (const [, c] of [...STRONG, ...SHADED]) expect(fromHsv(toHsv(c))).toBe(c);
  fc.assert(fc.property(fc.integer({ min: 0, max: 0xffffff }), (n) => { const c = `#${n.toString(16).padStart(6, '0')}`.toUpperCase(); expect(fromHsv(toHsv(c))).toBe(c); }));
  expect(fromHsv({ h: 120, s: 1, v: 1 })).toBe('#00FF00');
});
