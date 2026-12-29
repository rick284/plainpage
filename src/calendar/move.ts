import type { Changes, GoogleEvent, When } from '../google/calendar';
import { addDays, dayOf, spanOf, startOf, type Day, type Timed } from './times';

/** Google's colours for events, by the numbers Google knows them by. */
export const EVENT_COLOURS: readonly (readonly [id: string, name: string, colour: string])[] = [
  ['11', 'Tomato', '#D50000'], ['4', 'Flamingo', '#E67C73'], ['6', 'Tangerine', '#F4511E'], ['5', 'Banana', '#F6BF26'], ['2', 'Sage', '#33B679'], ['10', 'Basil', '#0B8043'],
  ['7', 'Peacock', '#039BE5'], ['9', 'Blueberry', '#3F51B5'], ['1', 'Lavender', '#7986CB'], ['3', 'Grape', '#8E24AA'], ['8', 'Graphite', '#616161'],
];
export const colourOf = (event: { colorId?: string }): string | null => EVENT_COLOURS.find(([id]) => id === event.colorId)?.[2] ?? null;

const zone = (w: When | undefined) => w?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
const timed = (d: Date, was: When | undefined): When => ({ dateTime: d.toISOString(), date: null, timeZone: zone(was) });
/** So many minutes after midnight on a day, by the clock on the wall. */
const wall = (day: Day, minutes: number) => { const d = startOf(day); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, minutes); };
const minutesOf = (d: Date) => d.getHours() * 60 + d.getMinutes();

/** Which end is held, or the whole of it. */
export type Hold = 'all' | 'top' | 'bottom';
export const STEP = 15;

/** Where an event is after being dragged by so many days and minutes. Moved whole, it keeps its length. */
export function dragged(event: Timed, hold: Hold, days: number, minutes: number): { start: Date; end: Date } {
  const { start, end } = spanOf(event), shift = (d: Date, by: number) => wall(addDays(dayOf(d), days), minutesOf(d) + by);
  if (hold === 'all') { const from = shift(start, minutes); return { start: from, end: new Date(+from + (+end - +start)) }; }
  // An end never passes the other.
  if (hold === 'top') return { start: new Date(Math.min(+shift(start, minutes), Math.max(+start, +end - STEP * 60_000))), end };
  return { start, end: new Date(Math.max(+shift(end, minutes), Math.min(+end, +start + STEP * 60_000))) };
}

export const timesFor = (event: Timed, to: { start: Date; end: Date }): Changes => ({ start: timed(to.start, event.start), end: timed(to.end, event.end) });
/** An event for whole days, so many days later. */
export function daysLater(event: Timed, days: number): Changes {
  const { start, end } = spanOf(event);
  return { start: { date: addDays(dayOf(start), days), dateTime: null }, end: { date: addDays(dayOf(end), days), dateTime: null } };
}

/** What puts back the fields a change is about to alter. */
export function before(event: GoogleEvent, changes: Changes): Changes {
  const when = (w: When | undefined): When => (w?.date ? { date: w.date, dateTime: null } : { dateTime: w?.dateTime ?? null, date: null, timeZone: zone(w) });
  return {
    ...(changes.start ? { start: when(event.start) } : {}), ...(changes.end ? { end: when(event.end) } : {}),
    ...(changes.colorId !== undefined ? { colorId: event.colorId ?? null } : {}),
  };
}
