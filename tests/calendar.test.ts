import 'fake-indexeddb/auto';
import { beforeEach, expect, test, vi } from 'vitest';
import { Calendar, canDelete, canEdit, NOTE_MARK } from '../src/calendar/calendar';
import { before, dragged, timesFor } from '../src/calendar/move';
import { headingFor, wrap } from '../src/calendar/note';
import { CalendarStore } from '../src/calendar/store';
import { addDays, at, boxes, dayOf, isDay, nextToday, onDay, spanOf, weekOf } from '../src/calendar/times';
import { Account } from '../src/google/account';
import { CalendarApi } from '../src/google/calendar';
import { FakeCalendar } from './fakeCalendar';

process.env['TZ'] = 'Pacific/Auckland';
const ME = 'me@example.com', NOW = at('2026-12-28', '08:00').getTime();
const timed = (day: string, from: string, to: string) => ({ start: { dateTime: at(day, from).toISOString(), timeZone: 'Pacific/Auckland' }, end: { dateTime: at(day, to).toISOString(), timeZone: 'Pacific/Auckland' } });

let google: FakeCalendar, weather: (method: string) => 'fine' | 'there' | 'back', clockNow: number, n = 0;
let calendar: Calendar;
beforeEach(() => {
  google = new FakeCalendar();
  weather = () => 'fine';
  clockNow = NOW;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (url === '/api/token') return Response.json({ accessToken: 'access', since: 0, expiresIn: 3600 });
    const method = init.method ?? 'GET', luck = weather(method);
    if (luck === 'there') throw new TypeError('lost');
    const body = init.body ? new Uint8Array(await new Response(init.body).arrayBuffer()) : new Uint8Array();
    const reply = google.answer({ method, url, headers: Object.fromEntries(new Headers(init.headers)), body });
    if (luck === 'back') throw new TypeError('lost');
    return new Response(reply.status === 204 ? null : reply.body as BodyInit, { status: reply.status });
  });
  calendar = new Calendar(new CalendarApi(new Account()), new CalendarStore(`cal-${n++}`), async () => true, () => clockNow);
});
const named = (name: string) => calendar.events.find((e) => e.summary === name)!;

test('days follow the calendar through a clock change', () => {
  // New Zealand clocks went forward on 27 September 2026.
  expect(addDays('2026-09-26', 1)).toBe('2026-09-27');
  expect(addDays('2026-09-27', 1)).toBe('2026-09-28');
  expect(+at('2026-09-28', '00:00') - +at('2026-09-27', '00:00')).toBe(23 * 3600_000);
  expect(weekOf('2026-12-28')).toBe('2026-12-28');
  expect(weekOf('2027-01-03')).toBe('2026-12-28');
  expect(isDay('2026-02-30')).toBe(false);
});

test('events land on the right days, and overlapping ones share the width', () => {
  const holiday = { id: 'h', start: { date: '2026-12-25' }, end: { date: '2026-12-27' } };
  const late = { id: 'l', ...timed('2026-12-26', '23:00', '23:30'), end: { dateTime: at('2026-12-27', '01:00').toISOString() } };
  expect(onDay([late, holiday], '2026-12-26').map((e) => e.id)).toEqual(['h', 'l']);
  expect(onDay([late, holiday], '2026-12-27').map((e) => e.id)).toEqual(['l']);
  expect(boxes([late], '2026-12-27')[0]).toMatchObject({ top: 0, height: 60 });
  const list = [['a', '09:00', '10:00'], ['b', '09:30', '11:00'], ['c', '10:00', '10:30'], ['d', '11:00', '12:00']].map(([id, f, t]) => ({ id: id!, ...timed('2026-12-28', f!, t!) }));
  expect(boxes(list, '2026-12-28').map((b) => [b.event.id, b.column, b.columns])).toEqual([['a', 0, 2], ['b', 1, 2], ['c', 0, 2], ['d', 0, 1]]);
  expect(nextToday(list, at('2026-12-28', '10:45'))?.id).toBe('b');
  expect(nextToday(list, at('2026-12-28', '12:00'))).toBeNull();
});

test('the first look fetches everything in range; later ones only what changed, and removals', async () => {
  for (let i = 0; i < 8; i++) google.put(ME, { id: `e${i}`, summary: `Event ${i}`, ...timed(addDays('2026-12-28', i), '09:00', '10:00') });
  google.put(ME, { id: 'old', summary: 'Too old', ...timed('2026-10-01', '09:00', '10:00') });
  await calendar.refresh();
  expect(calendar.status).toBe('ok');
  expect(calendar.events).toHaveLength(8);
  google.change(ME, 'e1', { status: 'cancelled' });
  google.change(ME, 'e2', { summary: 'Moved' });
  await calendar.refresh();
  expect(calendar.events).toHaveLength(7);
  expect(named('Moved')).toBeTruthy();
  // Google drops the token.
  google.change(ME, 'e3', { status: 'cancelled' });
  google.forgotBefore = 1e9;
  await calendar.refresh();
  expect(calendar.status).toBe('ok');
  expect(calendar.events).toHaveLength(6);
});

test('offline keeps what is held; one unreadable calendar does not hide the rest', async () => {
  google.put(ME, { id: 'e1', summary: 'Hui', ...timed('2026-12-28', '09:00', '10:00') });
  await calendar.refresh();
  weather = () => 'there';
  await calendar.refresh();
  expect(calendar.status).toBe('offline');
  expect(calendar.events).toHaveLength(1);
  weather = () => 'fine';
  await calendar.choose(new Set());
  expect(calendar.events).toHaveLength(0);
  await calendar.choose(new Set([ME]));
  expect(calendar.events).toHaveLength(1);
});

test('an edit emails nobody unless asked, and an edit made at Google first wins', async () => {
  const attendees = [{ email: ME, self: true }, { email: 'guest@example.com' }];
  google.put(ME, { id: 'e1', summary: 'Hui', attendees, ...timed('2026-12-28', '09:00', '10:00') });
  await calendar.refresh();
  expect(await calendar.save(named('Hui'), { summary: 'Big hui' }, false, 'none')).toEqual({ kind: 'saved' });
  expect(google.find(ME, 'e1')!.summary).toBe('Big hui');
  expect(google.emails).toEqual([]);
  const seen = named('Big hui');
  google.change(ME, 'e1', { summary: 'From Google' });
  const outcome = await calendar.save(seen, { summary: 'Mine' }, false, 'all');
  expect(outcome).toMatchObject({ kind: 'changed', event: { summary: 'From Google' } });
  expect(google.find(ME, 'e1')!.summary).toBe('From Google');
  expect(google.emails).toEqual([]);
  await calendar.save(named('From Google'), { location: 'Hall' }, false, 'all');
  expect(google.emails).toEqual(['guest@example.com']);
});

test('a lost answer: trying again neither repeats the email nor makes a second event', async () => {
  google.put(ME, { id: 'e1', summary: 'Hui', attendees: [{ email: 'guest@example.com' }], ...timed('2026-12-28', '09:00', '10:00') });
  await calendar.refresh();
  const event = named('Hui'), change = { summary: 'New', ...timed('2026-12-28', '11:00', '12:00') };
  weather = (m) => (m === 'PATCH' ? 'back' : 'fine');
  await expect(calendar.save(event, change, false, 'all')).rejects.toThrow('offline');
  weather = () => 'fine';
  expect(await calendar.save(event, change, false, 'all')).toEqual({ kind: 'saved' });
  expect(google.emails).toEqual(['guest@example.com']);
  const id = calendar.newId();
  weather = (m) => (m === 'POST' ? 'back' : 'fine');
  await expect(calendar.create(ME, id, { summary: 'Made', ...timed('2026-12-29', '09:00', '10:00') })).rejects.toThrow('offline');
  weather = () => 'fine';
  // Changed between the two tries.
  await calendar.create(ME, id, { summary: 'Made again', ...timed('2026-12-29', '11:00', '12:00') });
  expect(google.all(ME).filter((e) => /^Made/.test(e.summary ?? ''))).toMatchObject([{ summary: 'Made again', start: { dateTime: at('2026-12-29', '11:00').toISOString() } }]);
});

test('a repeating event: this date alone, or all of them, but never a whole series to other days', async () => {
  google.put(ME, { id: 'w', summary: 'Weekly', weeks: 4, ...timed('2026-12-28', '09:00', '10:00') });
  await calendar.refresh();
  expect(calendar.events).toHaveLength(4);
  const second = () => calendar.events.find((e) => e.id === 'w_1')!;
  await calendar.save(second(), { summary: 'Just this' }, false, 'none');
  expect(calendar.events.map((e) => e.summary).sort()).toEqual(['Just this', 'Weekly', 'Weekly', 'Weekly']);
  const third = calendar.events.find((e) => e.id === 'w_2')!;
  expect(await calendar.save(third, timed('2027-01-11', '10:30', '12:00'), true, 'none')).toEqual({ kind: 'saved' });
  expect(spanOf(calendar.events.find((e) => e.id === 'w_0')!).start).toEqual(at('2026-12-28', '10:30'));
  expect(spanOf(calendar.events.find((e) => e.id === 'w_3')!).end).toEqual(at('2027-01-18', '12:00'));
  const again = calendar.events.find((e) => e.id === 'w_2')!;
  expect(await calendar.save(again, timed('2027-01-12', '10:30', '12:00'), true, 'none')).toEqual({ kind: 'days' });
  // Changed at Google since it was opened.
  google.change(ME, 'w', { location: 'Hall' });
  expect((await calendar.save(again, { summary: 'Mine' }, true, 'none')).kind).toBe('changed');
  expect(google.find(ME, 'w')!.summary).toBe('Weekly');
  expect(google.emails).toEqual([]);
});

test('deleting: one date or all, never one that changed first, and a lost answer does no harm', async () => {
  const guests = [{ email: ME, self: true }, { email: 'aroha@example.com' }];
  google.put(ME, { id: 'one', summary: 'One', attendees: guests, ...timed('2026-12-28', '09:00', '10:00') });
  google.put(ME, { id: 'week', summary: 'Weekly', weeks: 3, ...timed('2026-12-29', '09:00', '10:00') });
  await calendar.refresh();
  // Changed at Google since it was looked at.
  const old = named('One');
  google.change(ME, 'one', { summary: 'One, moved' });
  expect((await calendar.remove(old, false, 'all')).kind).toBe('changed');
  expect([google.find(ME, 'one')!.status, google.emails, named('One, moved') !== undefined]).toEqual([undefined, [], true]);
  // The request arrives, the answer does not. Trying again emails nobody twice.
  await calendar.link(named('One, moved'), 'note-1');
  weather = (m) => (m === 'DELETE' ? 'back' : 'fine');
  await expect(calendar.remove(named('One, moved'), false, 'all')).rejects.toThrow('offline');
  expect(named('One, moved')).toBeDefined();
  weather = () => 'fine';
  expect((await calendar.remove(named('One, moved'), false, 'all')).kind).toBe('saved');
  expect([google.emails, named('One, moved'), (await calendar.store.state()).links]).toEqual([['aroha@example.com'], undefined, []]);
  // One date, then the rest.
  const dates = () => calendar.events.filter((e) => e.summary === 'Weekly').map((e) => e.id).sort();
  await calendar.remove(calendar.events.find((e) => e.id === 'week_1')!, false, 'none');
  expect(dates()).toEqual(['week_0', 'week_2']);
  await calendar.refresh();
  expect(dates()).toEqual(['week_0', 'week_2']);
  weather = (m) => (m === 'DELETE' ? 'there' : 'fine');
  await expect(calendar.remove(calendar.events.find((e) => e.id === 'week_2')!, true, 'none')).rejects.toThrow('offline');
  expect([dates().length, google.find(ME, 'week')!.status]).toEqual([2, undefined]);
  weather = () => 'fine';
  expect((await calendar.remove(calendar.events.find((e) => e.id === 'week_2')!, true, 'none')).kind).toBe('saved');
  expect(dates()).toEqual([]);
  await calendar.refresh();
  expect(calendar.events).toEqual([]);
  // Somebody else's event can be open to changes, but is not one's own to delete.
  const info = { id: ME, name: '', color: '', writable: true, primary: true, shown: true, token: null, loadedAt: 1 };
  const theirs = { ...old, organizer: { email: 'x@example.com' }, guestsCanModify: true };
  expect([canEdit(theirs, info), canDelete(theirs, info), canDelete(old, info), canDelete(old, { ...info, writable: false })]).toEqual([true, false, true, false]);
});

test('dragging keeps the length, goes by the clock on the wall, and never turns an event inside out', () => {
  const e = { id: 'a', etag: '', ...timed('2026-09-26', '09:00', '10:30') }, times = (d: { start: Date; end: Date }) => [d.start, d.end].map((x) => `${dayOf(x)} ${x.getHours()}:${String(x.getMinutes()).padStart(2, '0')}`);
  // Over the change to summer time.
  expect(times(dragged(e, 'all', 1, 45))).toEqual(['2026-09-27 9:45', '2026-09-27 11:15']);
  expect(times(dragged(e, 'bottom', 0, 30))).toEqual(['2026-09-26 9:00', '2026-09-26 11:00']);
  expect(times(dragged(e, 'bottom', 0, -300))).toEqual(['2026-09-26 9:00', '2026-09-26 9:15']);
  expect(times(dragged(e, 'top', 0, 300))).toEqual(['2026-09-26 10:15', '2026-09-26 10:30']);
  const to = timesFor(e, dragged(e, 'all', 0, 60));
  expect(to.start).toEqual({ dateTime: at('2026-09-26', '10:00').toISOString(), date: null, timeZone: 'Pacific/Auckland' });
  expect(before(e, { ...to, colorId: '5' })).toEqual({ start: { ...e.start, date: null }, end: { ...e.end, date: null }, colorId: null });
});

test('a copy of the calendar made before colours were asked for is fetched again whole', async () => {
  google.put(ME, { id: 'a', summary: 'A', colorId: '5', ...timed('2026-12-28', '09:00', '10:00') });
  await calendar.refresh();
  await calendar.store.change((s) => { for (const c of s.calendars) delete c.parts; });
  await calendar.store.put({ ...named('A'), colorId: undefined } as never);
  await calendar.refresh();
  expect(named('A').colorId).toBe('5');
  // Set back to the calendar's own.
  expect((await calendar.save(named('A'), { colorId: null }, false, 'none')).kind).toBe('saved');
  expect(named('A').colorId ?? null).toBeNull();
});

test('a note made offline is marked on the event later, on the series, emailing nobody', async () => {
  google.put(ME, { id: 'w', summary: 'Weekly', weeks: 2, attendees: [{ email: 'guest@example.com' }], extendedProperties: { private: { other: 'kept' } }, ...timed('2026-12-28', '09:00', '10:00') });
  await calendar.refresh();
  weather = () => 'there';
  await calendar.link(calendar.events[0]!, 'note-1');
  await calendar.refresh();
  weather = () => 'fine';
  await calendar.refresh();
  expect((google.find(ME, 'w')!['extendedProperties'] as { private: object }).private).toMatchObject({ [NOTE_MARK]: 'note-1' });
  expect((await calendar.store.state()).links).toEqual([]);
  expect(google.emails).toEqual([]);
});

test('a file is added beside those already attached', async () => {
  google.put(ME, { id: 'e1', summary: 'Hui', attachments: [{ fileUrl: 'https://a.example/' }], ...timed('2026-12-28', '09:00', '10:00') });
  await calendar.refresh();
  await calendar.attach(named('Hui'), { id: 'f1', name: 'Hui.pdf', mime: 'application/pdf' });
  expect((google.find(ME, 'e1')!['attachments'] as object[])).toHaveLength(2);
});

test('only events that can be changed offer it', async () => {
  google.calendars.push({ id: 'read', summary: 'Holidays', selected: true, accessRole: 'reader' });
  google.put('read', { id: 'r', summary: 'Day off', start: { date: '2026-12-28' }, end: { date: '2026-12-29' } });
  google.put(ME, { id: 'mine', summary: 'Mine', ...timed('2026-12-28', '09:00', '10:00') });
  google.put(ME, { id: 'theirs', summary: 'Theirs', organizer: { email: 'x@example.com' }, ...timed('2026-12-28', '09:00', '10:00') });
  await calendar.refresh();
  const can = (name: string) => canEdit(named(name), calendar.calendarOf(named(name)));
  expect([can('Day off'), can('Mine'), can('Theirs')]).toEqual([false, true, false]);
});

test('the printed heading wraps, stops at half the page, and leaves the lines in step', () => {
  const measure = (text: string) => [...text].length * 15;
  expect(wrap('one two three', 'x', 110, 5, measure)).toEqual(['one two', 'three']);
  expect(wrap('abcdefghijklmnop', 'x', 75, 9, measure)).toEqual(['abcde', 'fghij', 'klmno', 'p']);
  expect(wrap('a b c d e f', 'x', 45, 2, measure)).toEqual(['a b', 'c…']);
  const event = { id: 'x', etag: '', summary: 'Hui', description: 'line\n'.repeat(300), ...timed('2026-12-28', '09:00', '10:00') };
  const h = headingFor(event, { width: 1620, height: 2160, paper: 'ruled-wide' }, measure);
  expect(h.height % 80).toBe(0);
  expect(h.height).toBeLessThan(2160 * 0.58);
  expect(dayOf(new Date(NOW))).toBe('2026-12-28');
});
