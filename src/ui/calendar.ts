import { CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, Copy, NotebookPen, Pencil, Plus, Text, Trash2 } from 'lucide';
import { canColour, canDelete, canEdit, DAYS_AHEAD, DAYS_BACK } from '../calendar/calendar';
import { daysLater, timesFor } from '../calendar/move';
import { titleOf } from '../calendar/note';
import type { CalendarEvent } from '../calendar/store';
import { addDays, boxes, clock, dayOf, isDay, nextToday, onDay, spanOf, startOf, weekOf, type Day } from '../calendar/times';
import { recall, remember, type App } from './context';
import { choose, show } from './dialog';
import { button, h, iconButton } from './dom';
import { CalendarDrag, type Held } from './drag';
import { changeEvent, coloursFor, deleteEvent, duplicateEvent, editEvent, eventDetails, newEvent, shownColour } from './event';
import { openMenu, type MenuEntry, type MenuItem } from './menu';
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
  const after = h('p', { class: 'notice after', role: 'status', hidden: true });
  const chips = new WeakMap<HTMLElement, Held>();
  let undo: (() => void) | null = null;

  function go(to: Day): void {
    day = to;
    offerUndo(null);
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
    el.style.borderLeftColor = shownColour(app, e);
    chips.set(el, { event: e, day: on });
    if (canEdit(e, calendar.calendarOf(e))) el.classList.add('movable');
    return el;
  }

  /** The half hour at a height on a day. */
  function halfHour(column: HTMLElement, y: number): string {
    const half = Math.min(47, Math.max(0, Math.floor((y - column.getBoundingClientRect().top) / (HOUR / 2))));
    return `${String(Math.floor(half / 2)).padStart(2, '0')}:${half % 2 ? '30' : '00'}`;
  }

  /** Says what was done, with a way back. */
  function offerUndo(back: (() => Promise<unknown>) | null, what = ''): void {
    undo = back && (() => { offerUndo(null); void back(); });
    after.hidden = !undo;
    after.replaceChildren(...(undo ? [h('span', {}, what), button('Undo', () => undo?.())] : []));
  }
  async function change(e: CalendarEvent, changes: Parameters<typeof changeEvent>[2], what: string): Promise<void> {
    offerUndo(null);
    offerUndo(await changeEvent(app, e, changes), what);
  }

  /** What a right click, or a finger held still, offers. */
  function menu(at: { x: number; y: number }, el: HTMLElement): void {
    if (calendar.status === 'off') return;
    const chip = el.closest<HTMLElement>('.event'), held = chip && chips.get(chip), column = el.closest<HTMLElement>('.column');
    if (held) {
      const { event: e } = held, info = calendar.calendarOf(e), own = canEdit(e, info);
      const row = coloursFor(app, e).map(([id, label, colour]): MenuItem => ({ label, swatch: colour, on: (e.colorId ?? null) === id, run: () => void change(e, { colorId: id }, `Colour of "${titleOf(e)}" changed.`) }));
      const entries: (MenuEntry | false)[] = [
        { label: 'Details', node: Text, run: () => open(e) },
        own && { label: 'Edit', node: Pencil, run: () => void editEvent(app, e) },
        { label: 'Note', node: NotebookPen, run: () => void openNote(app, e) },
        'line', ...(canColour(e, info) ? [{ row: row.slice(0, 6) }, { row: row.slice(6) }, 'line' as const] : []),
        !!info?.writable && { label: 'Duplicate', node: Copy, run: () => void duplicateEvent(app, e) },
        canDelete(e, info) && { label: 'Delete', node: Trash2, run: () => void deleteEvent(app, e) },
      ];
      openMenu(at, titleOf(e), entries.filter((x): x is MenuEntry => x !== false));
      return;
    }
    const on = column?.dataset['day'] ?? el.closest<HTMLElement>('.head')?.dataset['day'] ?? day, time = column ? halfHour(column, at.y) : null;
    openMenu(at, 'Calendar', [
      { label: time ? `New event at ${Number(time.slice(0, 2))}${time.slice(2)}` : 'New event', node: Plus, run: () => add(on, time) },
      { label: 'New all-day event', node: CalendarPlus, run: () => void newEvent(app, on, null, { allDay: true }) },
      'line', { label: 'Today', node: CalendarDays, run: () => go(dayOf(new Date())) },
      ...kinds.map((k): MenuItem => ({ label: NAMES[k], on: k === kind, run: () => { setKind(k); draw(true); } })),
    ]);
  }

  const drag = new CalendarDrag(body, HOUR, {
    heldBy: (el) => chips.get(el), mayMove: (e) => canEdit(e, calendar.calendarOf(e)), menu,
    moved: (e, to) => change(e, timesFor(e, to), `"${titleOf(e)}" is now ${words(dayOf(to.start), { weekday: 'short', day: 'numeric', month: 'short' })}, ${clock(to.start)} to ${clock(to.end)}.`),
    movedDays: (e, days) => change(e, daysLater(e, days), `"${titleOf(e)}" was moved.`),
    drawn: async (on, from, length) => { if (calendar.status !== 'off') await newEvent(app, on, `${String(Math.floor(from / 60)).padStart(2, '0')}:${String(from % 60).padStart(2, '0')}`, { length }); },
    done: () => draw(false),
  });

  function hours(days: Day[]): HTMLElement {
    const now = new Date(), heads = days.length > 1;
    const column = (d: Day) => {
      const el = h('div', { class: 'column', 'data-day': d, 'aria-label': words(d, { weekday: 'long', day: 'numeric', month: 'long' }), role: 'group' },
        ...boxes(calendar.events, d).map((b) => {
          const el = chip(b.event, d);
          Object.assign(el.style, { top: `${(b.top * HOUR) / 60}px`, height: `${(b.height * HOUR) / 60}px`, left: `${(b.column / b.columns) * 100}%`, width: `${100 / b.columns}%` });
          return el;
        }),
        d === dayOf(now) && (() => { const line = h('div', { class: 'now' }); line.style.top = `${((now.getHours() * 60 + now.getMinutes()) * HOUR) / 60}px`; return line; })());
      el.addEventListener('click', (e) => {
        add(d, halfHour(el, e.clientY));
      });
      return el;
    };
    const allDay = days.map((d) => onDay(calendar.events, d).filter((e) => spanOf(e).allDay));
    const grid = h('div', { class: 'hours' },
      ...Array.from({ length: 23 }, (_, i) => { const l = h('div', { class: 'hour' }); l.style.top = `${(i + 1) * HOUR}px`; return l; }),
      h('div', { class: 'gutter', 'aria-hidden': 'true' }, ...Array.from({ length: 23 }, (_, i) => { const t = h('span', { class: 'detail' }, `${i + 1}:00`); t.style.top = `${(i + 1) * HOUR}px`; return t; })),
      ...days.map(column));
    const top = h('div', { class: 'heads' }, h('div', { class: 'gutter' }), ...days.map((d, i) => h('div', { class: 'head', 'data-day': d },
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
    // Nothing changes under a hand that is dragging.
    if (drag.busy && !fresh) return;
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
  const main = h('main', { class: 'calendar' },
    h('header', { class: 'bar' }, iconButton(ChevronLeft, 'Back', () => app.go('')), title,
      iconButton(ChevronLeft, 'Earlier', () => move(-1)), iconButton(ChevronRight, 'Later', () => move(1))),
    said, body, after,
    h('footer', { class: 'bar' }, button('Today', () => go(dayOf(new Date()))), viewButton, button('Calendars', () => void chooseCalendars()), h('span', { class: 'title' }), newButton));
  const keys = (e: KeyboardEvent): void => {
    if (!main.isConnected) { document.removeEventListener('keydown', keys); return; }
    if (e.key.toLowerCase() !== 'z' || !(e.ctrlKey || e.metaKey) || e.shiftKey || !undo || document.querySelector('dialog')) return;
    e.preventDefault();
    undo();
  };
  document.addEventListener('keydown', keys);
  return main;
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
