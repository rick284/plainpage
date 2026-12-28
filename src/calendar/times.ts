import type { When } from '../google/calendar';

/** A day in the person's own time zone, as 2026-12-28. */
export type Day = string;
export interface Timed { start?: When; end?: When }
export interface Span { start: Date; end: Date; allDay: boolean }

const two = (n: number) => String(n).padStart(2, '0');
export const dayOf = (d: Date): Day => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
/** Midnight at the start of a day. */
export function startOf(day: Day): Date {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
}
/** Counts days, not 24 hours, so clock changes do no harm. */
export function addDays(day: Day, count: number): Day {
  const d = startOf(day);
  return dayOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + count));
}
export const isDay = (text: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(text) && dayOf(startOf(text)) === text;
/** The Monday on or before a day. */
export const weekOf = (day: Day): Day => addDays(day, -((startOf(day).getDay() + 6) % 7));
export const timeOf = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}`;
export function at(day: Day, time: string): Date {
  const [h, m] = time.split(':').map(Number) as [number, number], d = startOf(day);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m);
}

/** Google ends an all-day event on the morning after its last day. */
export function spanOf({ start, end }: Timed): Span {
  if (start?.date) {
    const from = startOf(start.date), to = end?.date ? startOf(end.date) : startOf(addDays(start.date, 1));
    return { start: from, end: to, allDay: true };
  }
  const from = new Date(start?.dateTime ?? 0);
  return { start: from, end: new Date(end?.dateTime ?? from), allDay: false };
}

/** All-day events first, then by time. */
export function onDay<T extends Timed>(events: readonly T[], day: Day): T[] {
  const from = startOf(day), to = startOf(addDays(day, 1));
  return events.map((e) => ({ e, s: spanOf(e) }))
    .filter(({ s }) => s.start < to && (s.end > from || (+s.start === +s.end && s.start >= from)))
    .sort((a, b) => Number(b.s.allDay) - Number(a.s.allDay) || +a.s.start - +b.s.start || +b.s.end - +a.s.end)
    .map(({ e }) => e);
}

export interface Box<T> { event: T; top: number; height: number; column: number; columns: number }
const SHORTEST = 30;

/** Where timed events sit in a day, in minutes from midnight. Events that overlap share the width. */
export function boxes<T extends Timed>(events: readonly T[], day: Day): Box<T>[] {
  const from = startOf(day), next = startOf(addDays(day, 1));
  const minutes = (d: Date) => (d <= from ? 0 : d >= next ? 1440 : d.getHours() * 60 + d.getMinutes());
  const out: Box<T>[] = [];
  let group: Box<T>[] = [], free: number[] = [], groupEnd = 0;
  const close = () => { for (const b of group) b.columns = free.length; out.push(...group); group = []; free = []; };
  for (const event of onDay(events, day)) {
    const s = spanOf(event);
    if (s.allDay) continue;
    const top = Math.min(minutes(s.start), 1440 - SHORTEST), height = Math.max(SHORTEST, minutes(s.end) - top);
    if (group.length > 0 && top >= groupEnd) close();
    let column = free.findIndex((end) => end <= top);
    if (column < 0) column = free.length;
    free[column] = top + height;
    groupEnd = Math.max(group.length > 0 ? groupEnd : 0, top + height);
    group.push({ event, top, height, column, columns: 1 });
  }
  close();
  return out;
}

const time = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
export const clock = time;
const long = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/** When something is, in words. */
export function whenText(event: Timed): string {
  const { start, end, allDay } = spanOf(event);
  if (allDay) {
    const last = startOf(addDays(dayOf(end), -1));
    return last <= start ? `${long(start)}, all day` : `${long(start)} to ${long(last)}`;
  }
  return dayOf(start) === dayOf(end) ? `${long(start)}, ${time(start)} to ${time(end)}` : `${long(start)}, ${time(start)} to ${long(end)}, ${time(end)}`;
}

/** The next timed event today, or the one on now. */
export function nextToday<T extends Timed>(events: readonly T[], now: Date): T | null {
  return onDay(events, dayOf(now)).find((e) => { const s = spanOf(e); return !s.allDay && s.end > now; }) ?? null;
}
