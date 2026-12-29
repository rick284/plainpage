import { addDays, dayOf, isDay, startOf, weekOf, type Day } from '../calendar/times';

/** Pages printed for planning. How one is set up is kept in the name of its paper, as `week5-7-18@2026-12-28`. */
export type PlannerKind = 'day' | 'week5' | 'week7' | 'month' | 'year';
export interface Planner { kind: PlannerKind; /** The first and last hours printed. Months and years have none. */ from: number; to: number; /** The first day it is for, or null for one to write dates on. */ date: Day | null }

const HOURS: Readonly<Record<PlannerKind, readonly [number, number]>> = { day: [7, 20], week5: [7, 18], week7: [7, 20], month: [0, 0], year: [0, 0] };
export const isPlanner = (kind: string): kind is PlannerKind => Object.hasOwn(HOURS, kind);
export const hasHours = (kind: PlannerKind) => HOURS[kind][1] > 0;
export const daysIn = (kind: PlannerKind) => (kind === 'week5' ? 5 : kind === 'week7' ? 7 : 1);

export function readPlanner(paper: string): Planner | null {
  const [, kind, from, to, date] = /^([a-z0-9]+)(?:-(\d{1,2})-(\d{1,2}))?(?:@(\d{4}-\d{2}-\d{2}))?$/.exec(paper) ?? [];
  if (!kind || !isPlanner(kind)) return null;
  const [first, last] = HOURS[kind], a = Number(from), b = Number(to), good = hasHours(kind) && from !== undefined && a < b && b <= 23;
  return { kind, from: good ? a : first, to: good ? b : last, date: date && isDay(date) ? starting(kind, date) : null };
}

export function writePlanner({ kind, from, to, date }: Planner): string {
  const [first, last] = HOURS[kind];
  return `${kind}${hasHours(kind) && (from !== first || to !== last) ? `-${from}-${to}` : ''}${date ? `@${starting(kind, date)}` : ''}`;
}

/** Weeks begin on Monday, months on the 1st and years on 1 January. */
export function starting(kind: PlannerKind, day: Day): Day {
  if (kind === 'day') return day;
  if (kind === 'month') return `${day.slice(0, 8)}01`;
  return kind === 'year' ? `${day.slice(0, 5)}01-01` : weekOf(day);
}

/** The same paper, so many days, weeks, months or years on. Any other paper, and a planner with no dates, stays as it is. */
export function onward(paper: string, count = 1): string {
  const p = readPlanner(paper);
  if (!p?.date || count === 0) return paper;
  const d = startOf(p.date);
  const date = p.kind === 'day' ? addDays(p.date, count) : p.kind === 'month' ? dayOf(new Date(d.getFullYear(), d.getMonth() + count, 1))
    : p.kind === 'year' ? dayOf(new Date(d.getFullYear() + count, 0, 1)) : addDays(p.date, 7 * count);
  return writePlanner({ ...p, date });
}

/** A paper chosen some time ago, for a new page now. */
export function fromToday(paper: string, today = dayOf(new Date())): string {
  const p = readPlanner(paper);
  return p?.date ? writePlanner({ ...p, date: today }) : paper;
}

/** Without its hours and dates. */
export const kindOf = (paper: string): string => readPlanner(paper)?.kind ?? paper;

export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;
/** The weeks of a month from Monday, with 0 where there is no day. */
export function weeksOf(year: number, month: number): number[][] {
  const lead = (new Date(year, month, 1).getDay() + 6) % 7, count = new Date(year, month + 1, 0).getDate();
  return Array.from({ length: Math.ceil((lead + count) / 7) }, (_, w) => Array.from({ length: 7 }, (_, d) => { const n = w * 7 + d - lead + 1; return n > 0 && n <= count ? n : 0; }));
}

/** What is printed at the top. */
export function titleOfPlanner({ kind, date }: Planner): string {
  if (!date) return { day: 'Day', week5: 'Week', week7: 'Week', month: 'Month', year: 'Year' }[kind];
  const name = (day: Day, year = true) => { const d = startOf(day); return `${d.getDate()} ${MONTHS[d.getMonth()]}${year ? ` ${d.getFullYear()}` : ''}`; }, d = startOf(date);
  if (kind === 'day') return `${DAYS[(d.getDay() + 6) % 7]} ${name(date)}`;
  if (kind === 'month') return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  if (kind === 'year') return String(d.getFullYear());
  const end = addDays(date, daysIn(kind) - 1);
  return `${name(date, end.slice(0, 4) !== date.slice(0, 4))} to ${name(end)}`;
}
