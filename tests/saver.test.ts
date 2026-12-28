import { expect, test } from 'vitest';
import type { Stroke } from '../src/model/types';
import { Saver, type SaverState } from '../src/store/saver';
import type { StrokeChange } from '../src/store/store';

const stroke = (id: string) => ({ id }) as Stroke;

test('a failing disk loses nothing and keeps the order', async () => {
  const saved: string[] = [];
  const states: SaverState[] = [];
  let calls = 0;
  const saver = new Saver({
    strokes: async () => [],
    apply: async (change: StrokeChange) => {
      if (calls++ % 3 !== 2) throw new Error('disk full');
      saved.push(...change.add.map((s) => s.id));
    },
  }, (s) => states.push(s), 1);
  for (let i = 0; i < 20; i++) saver.save({ add: [stroke(`${i}`)], remove: [] });
  await expect.poll(() => states.at(-1)).toEqual({ waiting: 0, failed: false });
  expect(saved).toEqual(Array.from({ length: 20 }, (_, i) => `${i}`));
  expect(states.some((s) => s.failed && s.waiting === 20)).toBe(true);
});
