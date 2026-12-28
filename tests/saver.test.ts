import { expect, test } from 'vitest';
import { Saver, type SaverState } from '../src/store/saver';

test('a failing disk loses nothing and keeps the order', async () => {
  const saved: number[] = [];
  const states: SaverState[] = [];
  let calls = 0;
  const saver = new Saver<number>(async (n) => {
    if (calls++ % 3 !== 2) throw new Error('disk full');
    saved.push(n);
  }, (s) => states.push(s), 1);
  for (let i = 0; i < 20; i++) saver.save(i);
  await saver.idle();
  expect(states.at(-1)).toEqual({ waiting: 0, failed: false });
  expect(saved).toEqual(Array.from({ length: 20 }, (_, i) => i));
  expect(states.some((s) => s.failed && s.waiting === 20)).toBe(true);
});
