import * as fc from 'fast-check';
import { expect, test } from 'vitest';
import { fromToday, kindOf, onward, readPlanner, titleOfPlanner, weeksOf, writePlanner, type PlannerKind } from '../src/model/planner';
import { paperName } from '../src/model/tools';

const kinds: PlannerKind[] = ['day', 'week5', 'week7', 'month', 'year'];
const day = fc.date({ min: new Date(2000, 0, 1), max: new Date(2090, 0, 1), noInvalidDate: true }).map((d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);

test('how a planner is set up comes back from its name', () => {
  fc.assert(fc.property(fc.constantFrom(...kinds), fc.nat(22), fc.nat(22), fc.option(day), (kind, a, b, date) => {
    const from = Math.min(a, b), once = writePlanner({ kind, from, to: Math.max(a, b) + 1, date }), read = readPlanner(once)!;
    expect(writePlanner(read)).toBe(once);
    if (kind === 'day' || kind.startsWith('week')) expect([read.from, read.to]).toEqual([from, Math.max(a, b) + 1]);
    expect(kindOf(once)).toBe(kind);
  }));
  // Day plans made before there was a choice.
  expect(readPlanner('day')).toEqual({ kind: 'day', from: 7, to: 20, date: null });
  for (const bad of ['plain', 'margin-wide', 'constructor', 'toString', 'day-', 'daylight', '']) expect(readPlanner(bad)).toBeNull();
  for (const odd of ['day-9-9', 'day-20-7', 'day-1-99']) expect(readPlanner(odd)).toMatchObject({ from: 7, to: 20 });
  expect(readPlanner('day@2026-02-31')!.date).toBeNull();
  expect([paperName('week5-6-18@2026-12-28'), paperName('nonsense')]).toEqual(['5-day week', 'Plain']);
});

test('the next page is the next day, week, month or year', () => {
  expect(onward('day@2026-12-31')).toBe('day@2027-01-01');
  expect(onward('week5-6-18@2026-12-28')).toBe('week5-6-18@2027-01-04');
  expect(onward('month@2026-12-01')).toBe('month@2027-01-01');
  expect(onward('month@2027-03-01', -2)).toBe('month@2027-01-01');
  expect(onward('year@2026-01-01')).toBe('year@2027-01-01');
  for (const same of ['day', 'week7-5-22', 'plain', 'ruled-wide']) expect(onward(same)).toBe(same);
  expect(fromToday('week7@2020-01-06', '2026-12-31')).toBe('week7@2026-12-28');
  expect(fromToday('month', '2026-12-31')).toBe('month');
  // Clock changes must not skip or repeat a day.
  fc.assert(fc.property(day, fc.integer({ min: -400, max: 400 }), (d, n) => { expect(onward(onward(`day@${d}`, n), -n)).toBe(`day@${d}`); }));
});

test('titles and dates are right', () => {
  const title = (paper: string) => titleOfPlanner(readPlanner(paper)!);
  expect(title('day@2026-12-29')).toBe('Tuesday 29 December 2026');
  expect(title('week5@2026-12-28')).toBe('28 December 2026 to 1 January 2027');
  expect(title('week7@2026-06-03')).toBe('1 June to 7 June 2026');
  expect(title('month@2027-02-09')).toBe('February 2027');
  expect(title('year')).toBe('Year');
  // February 2027 begins on a Monday and fills four weeks. August 2026 needs six.
  expect([weeksOf(2027, 1).length, weeksOf(2026, 7).length]).toEqual([4, 6]);
  expect(weeksOf(2028, 1).flat().filter(Boolean)).toHaveLength(29);
  expect(weeksOf(2026, 11)[0]).toEqual([0, 1, 2, 3, 4, 5, 6]);
});
