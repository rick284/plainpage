import { ChevronLeft, ChevronRight, Plus } from 'lucide';
import { DAYS_AHEAD, DAYS_BACK } from '../calendar/calendar';
import { titleOf } from '../calendar/note';
import type { CalendarEvent } from '../calendar/store';
import { addDays, boxes, clock, dayOf, isDay, nextToday, onDay, spanOf, startOf, weekOf, type Day } from '../calendar/times';
import { recall, remember, type App } from './context';
import { choose, show } from './dialog';
import { button, h, iconButton } from './dom';
import { eventDetails, newEvent } from './event';
import { openNote } from './meeting';

type ViewKind = 'day' | 'week' | 'agenda';
const NAMES: Record<ViewKind, string> = { day: 'Day', week: 'Week', agenda: 'Agenda' };
const HOUR = 48;
const AGENDA_DAYS = 30;
const words = (day: Day, options: Intl.DateTimeFormatOptions) => startOf(day).toLocaleDateString(undefined, options);

export async function calendarScreen(app: App, asked: string | undefined): Promise<HTMLElement> {
  const { calendar } = app;
  await calendar.start();
  let day: Day = asked && isDay(asked) ? asked : dayOf(new Date());
  const kinds: ViewKind[] = app.phone ? ['agenda', 'day'] : ['day', 'week', 'agenda'];
  const saved = recall<ViewKind>('calendar', kinds[0]!);
  let kind = kinds.includes(saved) ? saved : kinds[0]!;
  const title = h('h1', { class: 'title' }), said = h('p', { class: 'notice', role: 'status' }), body = h('div', { class: 'days' });

  function go(to: Day): void {
    day = to;
    // Coming back from a note returns to the same day.
    history.replaceState(null, '', `#/calendar/${day}`);
    draw(true);
  }
  const open = (e: CalendarEvent) => void eventDetails(app, e);

  function chip(e: CalendarEvent, on: Day): HTMLButtonElement {
    const s = spanOf(e), from = dayOf(s.start) === on ? clock(s.start) : 'From before';
    const el = h('button', { type: 'button', class: 'event', onclick: (ev) => { ev.stopPropagation(); open(e); } },
      h('span', { class: 'name' }, titleOf(e)), h('span', { class: 'detail' }, s.allDay ? 'All day' : from, e.location ? `, ${e.location}` : ''));
    // A narrow line of the calendar's colour, never a slab.
    el.style.borderLeftColor = calendar.calendarOf(e)?.color ?? 'currentColor';
    return el;
  }

  function hours(days: Day[]): HTMLElement {
    const now = new Date(), heads = days.length > 1;
    const column = (d: Day) => {
      const el = h('div', { class: 'column', 'aria-label': words(d, { weekday: 'long', day: 'numeric', month: 'long' }), role: 'group' },
        ...boxes(calendar.events, d).map((b) => {
          const el = chip(b.event, d);
          Object.assign(el.style, { top: `${(b.top * HOUR) / 60}px`, height: `${(b.height * HOUR) / 60}px`, left: `${(b.column / b.columns) * 100}%`, width: `${100 / b.columns}%` });
          return el;
        }),
        d === dayOf(now) && (() => { const line = h('div', { class: 'now' }); line.style.top = `${((now.getHours() * 60 + now.getMinutes()) * HOUR) / 60}px`; return line; })());
      el.addEventListener('click', (e) => {
        const half = Math.min(47, Math.max(0, Math.floor((e.clientY - el.getBoundingClientRect().top) / (HOUR / 2))));
        add(d, `${String(Math.floor(half / 2)).padStart(2, '0')}:${half % 2 ? '30' : '00'}`);
      });
      return el;
    };
    const allDay = days.map((d) => onDay(calendar.events, d).filter((e) => spanOf(e).allDay));
    const grid = h('div', { class: 'hours' },
      ...Array.from({ length: 23 }, (_, i) => { const l = h('div', { class: 'hour' }); l.style.top = `${(i + 1) * HOUR}px`; return l; }),
      h('div', { class: 'gutter', 'aria-hidden': 'true' }, ...Array.from({ length: 23 }, (_, i) => { const t = h('span', { class: 'detail' }, `${i + 1}:00`); t.style.top = `${(i + 1) * HOUR}px`; return t; })),
      ...days.map(column));
    const top = h('div', { class: 'heads' }, h('div', { class: 'gutter' }), ...days.map((d, i) => h('div', { class: 'head' },
      heads && h('button', { type: 'button', 'aria-pressed': String(d === dayOf(now)), 'aria-label': words(d, { weekday: 'long', day: 'numeric', month: 'long' }), onclick: () => { setKind('day'); go(d); } }, words(d, { weekday: 'short', day: 'numeric' })),
      ...allDay[i]!.map((e) => chip(e, d)))));
    top.hidden = !heads && allDay[0]!.length === 0;
    return h('div', { class: 'grid-view' }, top, h('div', { class: 'scroll' }, grid));
  }

  let length = AGENDA_DAYS;
  function agenda(): HTMLElement {
    const today = dayOf(new Date()), days = Array.from({ length }, (_, i) => addDays(day, i));
    const sections = days.map((d) => ({ d, list: onDay(calendar.events, d) })).filter(({ d, list }) => list.length > 0 || d === day);
    return h('div', { class: 'agenda scroll' }, ...sections.map(({ d, list }) => h('section', {},
      h('h2', {}, `${d === today ? 'Today, ' : ''}${words(d, { weekday: 'long', day: 'numeric', month: 'long' })}`),
      ...(list.length > 0 ? list.map((e) => chip(e, d)) : [h('p', { class: 'detail' }, 'Nothing on.')]))),
    button(`Later than ${words(addDays(day, length - 1), { day: 'numeric', month: 'long' })}`, () => { length += AGENDA_DAYS; draw(false); }));
  }

  function draw(fresh: boolean): void {
    if (fresh) length = AGENDA_DAYS;
    const scrolled = body.querySelector('.scroll')?.scrollTop;
    const week = weekOf(day), today = dayOf(new Date());
    title.textContent = kind === 'week' ? `${words(week, { day: 'numeric', month: 'short' })} to ${words(addDays(week, 6), { day: 'numeric', month: 'short', year: 'numeric' })}`
      : words(day, app.phone ? { weekday: 'short', day: 'numeric', month: 'short' } : { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const last = kind === 'week' ? addDays(week, 6) : day, held = { from: addDays(today, -DAYS_BACK), to: addDays(today, DAYS_AHEAD - 1) };
    const off = calendar.status === 'off';
    const text = off ? 'Connect Google in Settings to see your calendar.'
      : calendar.status === 'reconnect' ? 'Google needs you to sign in again.'
      : calendar.status === 'offline' ? `Offline. ${calendar.at ? `Showing your calendar as it was ${dayOf(new Date(calendar.at)) === today ? 'at' : `on ${words(dayOf(new Date(calendar.at)), { day: 'numeric', month: 'long' })},`} ${clock(new Date(calendar.at))}.` : 'Your calendar has not been fetched yet.'}`
      : calendar.status === 'trouble' ? 'Google Calendar did not answer as expected. Trying again soon.'
      : last > held.to || day < held.from ? `Plainpage holds events from ${words(held.from, { day: 'numeric', month: 'long' })} to ${words(held.to, { day: 'numeric', month: 'long', year: 'numeric' })}.` : '';
    said.hidden = !text;
    said.replaceChildren(h('span', {}, text), ...(off || calendar.status === 'reconnect' ? [button('Settings', () => app.go('settings'))] : []));
    body.replaceChildren(kind === 'agenda' ? agenda() : hours(kind === 'week' ? Array.from({ length: 7 }, (_, i) => addDays(week, i)) : [day]));
    const scroll = body.querySelector('.scroll')!;
    if (!fresh && scrolled !== undefined) scroll.scrollTop = scrolled;
    else if (kind !== 'agenda') requestAnimationFrame(() => { scroll.scrollTop = HOUR * (day === today ? Math.max(0, new Date().getHours() - 2) : 7); });
    viewButton.textContent = NAMES[kind];
    newButton.disabled = off;
  }

  function setKind(to: ViewKind): void { kind = to; remember('calendar', kind); }
  const move = (by: 1 | -1) => go(addDays(day, by * (kind === 'week' ? 7 : 1)));
  const add = (on: Day, time: string | null) => { if (calendar.status !== 'off') void newEvent(app, on, time); };
  async function chooseCalendars(): Promise<void> {
    const boxesFor = calendar.calendars.map((c) => {
      const tick = h('input', { type: 'checkbox', value: c.id });
      tick.checked = c.shown;
      const mark = h('span', { class: 'mark' });
      mark.style.background = c.color;
      return { tick, row: h('label', { class: 'other' }, tick, mark, c.name) };
    });
    const ok = await show<true>('Calendars to show', boxesFor.map((b) => b.row), (close) => {
      const done = button('Done', () => close(true));
      done.classList.add('main');
      return [button('Cancel', () => close(null)), done];
    });
    if (ok) await calendar.choose(new Set(boxesFor.filter((b) => b.tick.checked).map((b) => b.tick.value)));
  }

  const viewButton = button(NAMES[kind], () => void choose<ViewKind>('Show', kinds.map((k) => ({ label: NAMES[k], value: k }))).then((k) => { if (k) { setKind(k); draw(true); } }));
  const newButton = button('New', () => add(day, null), Plus);
  newButton.classList.add('main');
  calendar.watch = () => draw(false);
  draw(true);
  void calendar.refresh();
  return h('main', { class: 'calendar' },
    h('header', { class: 'bar' }, iconButton(ChevronLeft, 'Back', () => app.go('')), title,
      iconButton(ChevronLeft, 'Earlier', () => move(-1)), iconButton(ChevronRight, 'Later', () => move(1))),
    said, body,
    h('footer', { class: 'bar' }, button('Today', () => go(dayOf(new Date()))), viewButton, button('Calendars', () => void chooseCalendars()), h('span', { class: 'title' }), newButton));
}

/** The next event today, on My files. Not there when there is none. */
export function todayStrip(app: App): HTMLElement {
  const el = h('div', { class: 'today' });
  function draw(): void {
    const next = nextToday(app.calendar.events, new Date());
    el.hidden = !next;
    if (!next) return;
    const s = spanOf(next);
    el.replaceChildren(
      h('button', { type: 'button', class: 'next', onclick: () => app.go(`calendar/${dayOf(new Date())}`) },
        h('span', { class: 'detail' }, 'Today'), h('span', { class: 'detail' }, dayOf(s.start) === dayOf(new Date()) ? clock(s.start) : 'Now'), h('span', { class: 'name' }, titleOf(next))),
      button('Note', () => void openNote(app, next)));
  }
  app.calendar.watch = draw;
  draw();
  const tick = setInterval(() => { if (el.isConnected) draw(); else clearInterval(tick); }, 60_000);
  return el;
}
