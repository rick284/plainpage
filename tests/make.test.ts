import { expect, test } from 'vitest';
import { PAGE_SIZES, printSize, sizeOf } from '../src/model/make';

test('every page size is known from its width alone', () => {
  for (const size of PAGE_SIZES) expect(sizeOf({ width: size.width })).toBe(size);
});

test('standard papers print at their true size, even when lengthened', () => {
  const a4 = PAGE_SIZES.find((s) => s.id === 'a4')!;
  expect(printSize(a4).width).toBeCloseTo(595.3, 1);
  expect(printSize(a4).height).toBeCloseTo(841.9, 0);
  expect(printSize({ width: a4.width, height: a4.height * 2 }).height).toBeCloseTo(1683.8, 0);
  expect(printSize({ width: 954, height: 1696 }).width).toBe(595);
});
