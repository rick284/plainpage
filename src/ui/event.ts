import { alreadyHas, canColour, canDelete, canEdit } from '../calendar/calendar';
import { guestsOf, hasMarkup, nameOf, peopleOf, plainText, titleOf } from '../calendar/note';
import { before as undoOf, colourOf, EVENT_COLOURS } from '../calendar/move';
import type { CalendarEvent } from '../calendar/store';
import { addDays, at, clock, dayOf, isDay, spanOf, timeOf, whenText, type Day } from '../calendar/times';
import type { Changes, Tell, When } from '../google/calendar';
import { GoogleError } from '../google/client';
import type { App } from './context';
import { choose, show } from './dialog';
import { button, h, swatch } from './dom';
import { Meetings, openNote } from './meeting';

const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

/** Only ordinary web addresses are ever made into links. */
function outside(address: string | undefined, name: string): HTMLElement | null {
  if (!address || !/^https:\/\//.test(address)) return null;
  return h('a', { class: 'button', href: address, target: '_blank', rel: 'noopener noreferrer' }, name);
}

function problem(error: unknown): string {
  const code = error instanceof GoogleError ? error.code : '';
  if (code === 'offline') return 'Offline, or Google did not answer. What you typed is still here. Try again when you have a connection.';
  if (code === 'reconnect' || code === 'signed-out') return 'Google needs you to sign in again. Reconnect in Settings.';
  if (code === 'calendar 403') return 'Google does not let you change this event.';
  if (code === 'calendar 404' || code === 'calendar 410') return 'This event is no longer in Google Calendar.';
  return 'Google did not save it. Try again.';
}

/** An event's details, and what can be done with it. */
export async function eventDetails(app: App, event: CalendarEvent, inNote = false): Promise<void> {
  const meetings = await Meetings.read(app), page = meetings.pageFor(event);
  const calendar = app.calendar.calendarOf(event), agenda = plainText(event.description ?? ''), names = peopleOf(event).map(nameOf);
  const about = (name: string, text: string) => text && h('div', { class: 'about' }, h('h3', {}, name), h('p', {}, text));
  const body = [
    about('When', whenText(event)), about('Where', event.location ?? ''),
    about('People', names.join(', ') + (event.attendeesOmitted ? ' and others' : '')), about('Agenda', agenda), about('Calendar', calendar?.name ?? ''),
    !page && meetings.onItsWay(event) && h('p', { class: 'about' }, 'A note was made on your other device and has not arrived here yet.'),
  ].filter((e) => e instanceof HTMLElement);
  const act = await show<'note' | 'edit' | 'attach' | 'delete' | 'colour'>(titleOf(event), body, (close) => {
    const note = button(page ? 'Open note' : 'Make note', () => close('note'));
    note.classList.add('main');
    return [
      outside(event.hangoutLink, 'Join call'), outside(event.htmlLink, 'Google Calendar'),
      page && calendar?.writable && button('Attach note', () => close('attach')),
      canDelete(event, calendar) && button('Delete', () => close('delete')),
      canColour(event, calendar) && !canEdit(event, calendar) && button('Colour', () => close('colour')),
      canEdit(event, calendar) && button('Edit', () => close('edit')),
      button('Close', () => close(null)), !inNote && note,
    ].filter((e): e is HTMLElement => e instanceof HTMLElement);
  });
  if (act === 'note') await openNote(app, event);
  if (act === 'edit') await editEvent(app, event);
  if (act === 'delete') await deleteEvent(app, event);
  if (act === 'colour') {
    const colour = await choose<{ id: string | null }>('Colour', coloursFor(app, event).map(([id, label, hex]) => ({ label, value: { id }, swatch: hex })));
    if (colour) await changeEvent(app, event, { colorId: colour.id });
  }
  if (act === 'attach' && page) await attach(app, event, page.item);
}

/** The calendar's own colour, then Google's others. */
export const coloursFor = (app: App, event: { calendar: string }): (readonly [id: string | null, name: string, colour: string])[] =>
  [[null, 'Calendar colour', app.calendar.calendarOf(event)?.color ?? '#5E5B54'], ...EVENT_COLOURS];
export const shownColour = (app: App, event: CalendarEvent): string => colourOf(event) ?? app.calendar.calendarOf(event)?.color ?? 'currentColor';

interface How { every: boolean; tell: Tell }
/** Which dates to change, and whether to email anyone. Nobody is told of a colour, which only its owner sees. */
async function askHow(event: CalendarEvent, changes: Changes): Promise<How | null> {
  const every = event.recurringEventId ? await choose('This event repeats. Change', [{ label: 'This event', value: false }, { label: 'All events', value: true }]) : false;
  if (every === null) return null;
  const guests = guestsOf(event).length + (event.attendeesOmitted ? 1 : 0), quiet = Object.keys(changes).every((f) => f === 'colorId');
  const tell = guests === 0 || quiet ? 'none' : await choose<Tell>(`${people(guests)} invited. Email them about this change?`, [
    { label: 'Save without emailing', value: 'none' }, { label: 'Save and email them', value: 'all' }]);
  return tell === null ? null : { every, tell };
}
const DAYS_REFUSED = 'All events can only move to another time on the same day. To move them to other days, use Google Calendar.';

/** Saves a change made by hand on the calendar. Returns what would undo it, or null if there is nothing to undo. */
export async function changeEvent(app: App, event: CalendarEvent, changes: Changes, how: How | null = null): Promise<(() => Promise<unknown>) | null> {
  how ??= await askHow(event, changes);
  if (!how) return null;
  const { every, tell } = how;
  for (;;) {
    let said: string;
    try {
      const { kind } = await app.calendar.save(event, changes, every, tell);
      if (kind === 'saved') {
        // Google gives the dates of a series new names when it moves, so there is no finding this one again.
        if (every && changes.start) return null;
        return async () => { const now = app.calendar.events.find((e) => e.id === event.id && e.calendar === event.calendar); if (now) await changeEvent(app, now, undoOf(event, changes), { every, tell }); };
      }
      await choose(kind === 'days' ? DAYS_REFUSED : "This event changed in Google first, so Google's version was kept.", []);
      return null;
    } catch (error) {
      const code = error instanceof GoogleError ? error.code : '';
      said = code === 'offline' ? 'Offline, or Google did not answer. The event may not have changed.' : problem(error);
    }
    if (!(await choose(said, [{ label: 'Try again', value: true }]))) return null;
  }
}

/** The same again, without the people invited to it. */
export async function duplicateEvent(app: App, event: CalendarEvent): Promise<void> {
  const id = app.calendar.newId(), { start, end, summary, location, description, colorId } = event;
  const copy: Changes = { summary: summary ?? '', start: start!, end: end!, ...(location ? { location } : {}), ...(description ? { description } : {}), ...(colorId ? { colorId } : {}) };
  for (;;) {
    try { await app.calendar.create(event.calendar, id, copy); return; } catch (error) {
      if (!(await choose(error instanceof GoogleError && error.code === 'offline' ? 'Offline, or Google did not answer. The copy may not have been made.' : problem(error), [{ label: 'Try again', value: true }]))) return;
    }
  }
}

/** Asks what to delete, and whether to email anyone, before anything happens. */
export async function deleteEvent(app: App, event: CalendarEvent): Promise<void> {
  const name = titleOf(event), kept = (await Meetings.read(app)).pageFor(event) ? ' Its note is kept.' : '';
  const every = event.recurringEventId ? await choose(`"${name}" repeats. Delete`, [{ label: 'This event', value: false }, { label: 'All events, past ones too', value: true }]) : false;
  if (every === null) return;
  const guests = guestsOf(event).length + (event.attendeesOmitted ? 1 : 0), which = every ? `every "${name}"` : `"${name}"`;
  const tell = await choose<Tell>(`Delete ${which} from Google Calendar?${kept}${guests > 0 ? ` ${people(guests)} invited. Email them that it is cancelled?` : ''}`, guests > 0
    ? [{ label: 'Delete without emailing', value: 'none' }, { label: 'Delete and email them', value: 'all' }] : [{ label: 'Delete event', value: 'none' }]);
  if (tell === null) return;
  // The same choices are used when trying again, so nobody is asked twice.
  for (;;) {
    let said = 'This event changed in Google first, so it was not deleted. Look at it again before deleting it.';
    try {
      if ((await app.calendar.remove(event, every, tell)).kind === 'saved') return;
    } catch (error) {
      const code = error instanceof GoogleError ? error.code : '';
      said = code === 'offline' ? 'Offline, or Google did not answer. It may not have been deleted.' : code === 'calendar 403' || code === 'reconnect' || code === 'signed-out' ? problem(error) : 'Google did not delete it.';
      if (await choose(said, [{ label: 'Try again', value: true }])) continue;
      return;
    }
    await choose(said, []);
    return;
  }
}

async function attach(app: App, event: CalendarEvent, item: string): Promise<void> {
  const guests = guestsOf(event).length;
  const sure = await choose(
    `Attach this note to the event? A PDF of it, as it is now, goes to your Google Drive.${guests > 0 ? ` ${people(guests)} invited may see its name, and its pages if you share the file. Nobody is emailed.` : ''}`,
    [{ label: 'Attach PDF', value: true }]);
  if (!sure) return;
  const said = h('p', { role: 'status' }, 'Making the PDF.');
  const box = show('Attach note', [said], (close) => [button('Close', () => close(null))]);
  try {
    await app.saver.idle();
    const title = (await app.store.items()).find((i) => i.id === item)?.title ?? 'Note';
    const file = await app.backups.sendPdf(item, title);
    try {
      await app.calendar.attach(event, file);
      said.textContent = 'Attached to the event.';
    } catch (error) {
      // Left alone if Google may have used it.
      if (error instanceof GoogleError && error.code.startsWith('calendar 4')) await app.backups.removeFile(file.id).catch(() => {});
      throw error;
    }
  } catch (error) {
    said.textContent = error instanceof GoogleError && error.code === 'offline' ? 'Offline, or Google did not answer. Look at the event before trying again.' : 'That did not work. Nothing in the note has changed.';
  }
  await box;
}

interface Answers { summary: string; allDay: boolean; from: Day; start: string; to: Day; end: string; location: string; description: string; colour: string | null }

function answersFor(event: CalendarEvent): Answers {
  const s = spanOf(event), last = s.allDay ? addDays(dayOf(s.end), -1) : dayOf(s.end);
  return {
    summary: event.summary ?? '', allDay: s.allDay, from: dayOf(s.start), start: s.allDay ? '09:00' : timeOf(s.start), to: last < dayOf(s.start) ? dayOf(s.start) : last,
    end: s.allDay ? '10:00' : timeOf(s.end), location: event.location ?? '', description: plainText(event.description ?? ''), colour: event.colorId ?? null,
  };
}
function whenOf(a: Answers, zones: { start?: string | undefined; end?: string | undefined }): { start: When; end: When } {
  if (a.allDay) return { start: { date: a.from, dateTime: null }, end: { date: addDays(a.to, 1), dateTime: null } };
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return {
    start: { dateTime: at(a.from, a.start).toISOString(), date: null, timeZone: zones.start ?? here },
    end: { dateTime: at(a.to, a.end).toISOString(), date: null, timeZone: zones.end ?? here },
  };
}

function form(a: Answers, colours: ReturnType<typeof coloursFor>) {
  const field = (name: string, type: string, value: string) => h('input', { type, value, 'aria-label': name, autocomplete: 'off', required: type !== 'text' });
  const title = field('Title', 'text', a.summary), from = field('Starts on', 'date', a.from), start = field('Starts at', 'time', a.start);
  const to = field('Ends on', 'date', a.to), end = field('Ends at', 'time', a.end), place = field('Place', 'text', a.location);
  const agenda = h('textarea', { 'aria-label': 'Agenda', rows: '4' });
  agenda.value = a.description;
  title.placeholder = 'Title';
  let colour = a.colour;
  const swatches = colours.map(([id, name, hex]) => h('button', { type: 'button', 'aria-label': name, title: name, onclick: () => { colour = id; mark(); } }, swatch(hex)));
  const mark = () => swatches.forEach((b, i) => b.setAttribute('aria-pressed', String(colours[i]![0] === colour)));
  mark();
  const allDay = h('input', { type: 'checkbox' });
  allDay.checked = a.allDay;
  const times = () => { start.hidden = end.hidden = allDay.checked; };
  allDay.addEventListener('change', times);
  times();
  // Moving the start carries the end with it, so an event keeps its length.
  let was = a.allDay ? +at(a.from, '12:00') : +at(a.from, a.start);
  const carry = () => {
    if (!isDay(from.value) || !isDay(to.value) || !start.value || !end.value) return;
    const now = +at(from.value, allDay.checked ? '12:00' : start.value), moved = new Date(+at(to.value, allDay.checked ? '12:00' : end.value) + now - was);
    was = now;
    to.value = dayOf(moved);
    if (!allDay.checked) end.value = timeOf(moved);
  };
  from.addEventListener('change', carry);
  start.addEventListener('change', carry);
  allDay.addEventListener('change', () => { if (isDay(from.value) && start.value) was = +at(from.value, allDay.checked ? '12:00' : start.value); });
  return {
    title,
    fields: [
      title, h('label', { class: 'other' }, allDay, 'All day'),
      h('div', { class: 'times' }, h('span', {}, 'From'), from, start, h('span', {}, 'To'), to, end),
      h('label', { class: 'field' }, h('h3', {}, 'Place'), place), h('label', { class: 'field' }, h('h3', {}, 'Agenda'), agenda),
      h('div', { class: 'field' }, h('h3', {}, 'Colour'), h('div', { class: 'event-colours', role: 'group', 'aria-label': 'Colour' }, ...swatches)),
    ],
    /** What was entered, or what is wrong with it. */
    read(): Answers | string {
      const got: Answers = {
        summary: title.value.trim(), allDay: allDay.checked, from: from.value, start: start.value, to: to.value, end: end.value,
        location: place.value.trim(), description: agenda.value.trim(), colour,
      };
      if (!isDay(got.from) || !isDay(got.to) || (!got.allDay && (!got.start || !got.end))) return 'Choose when it starts and ends.';
      if (got.allDay ? got.to < got.from : at(got.to, got.end) < at(got.from, got.start)) return 'It ends before it starts.';
      return got;
    },
  };
}

/** Opens a form that stays, with everything typed, until it is saved or cancelled. */
function openForm(title: string, start: Answers, colours: ReturnType<typeof coloursFor>, extra: HTMLElement[], save: (answers: Answers, say: (text: string) => void) => Promise<boolean>): Promise<true | null> {
  const f = form(start, colours), said = h('p', { role: 'alert', hidden: true });
  const say = (text: string) => { said.textContent = text; said.hidden = !text; };
  return show<true>(title, [...f.fields, ...extra, said], (close) => {
    const go = h('button', { type: 'submit', class: 'main' }, 'Save');
    go.addEventListener('click', () => void (async () => {
      const answers = f.read();
      if (typeof answers === 'string') { say(answers); return; }
      go.disabled = true;
      say('');
      try {
        if (await save(answers, say)) close(true);
      } catch (error) { say(problem(error)); }
      go.disabled = false;
      if (!said.hidden) said.scrollIntoView({ block: 'nearest' });
    })());
    return [button('Cancel', () => close(null)), go];
  });
}

export async function editEvent(app: App, original: CalendarEvent): Promise<void> {
  let event = original, before = answersFor(event);
  // An answer lost on the way back: the same choices are used, so nobody is asked, or emailed, twice.
  let asked: How | null = null, waitingFor = '';
  const note = hasMarkup(event.description ?? '') ? [h('p', { class: 'detail' }, 'Changing the agenda here removes its bold, lists and links.')] : [];
  await openForm('Edit event', before, coloursFor(app, event), note, async (now, say) => {
    const changes: Changes = {};
    for (const f of ['summary', 'location', 'description'] as const) if (now[f] !== before[f]) changes[f] = now[f];
    if ((['allDay', 'from', 'to'] as const).some((f) => now[f] !== before[f]) || (!now.allDay && (now.start !== before.start || now.end !== before.end))) {
      Object.assign(changes, whenOf(now, { start: event.start?.timeZone, end: event.end?.timeZone }));
    }
    if (now.colour !== before.colour) changes.colorId = now.colour;
    if (Object.keys(changes).length === 0) return true;
    if (!asked || waitingFor !== JSON.stringify(changes)) {
      asked = await askHow(event, changes);
      if (!asked) return false;
      waitingFor = JSON.stringify(changes);
    }
    const outcome = await app.calendar.save(event, changes, asked.every, asked.tell);
    asked = null;
    if (outcome.kind === 'days') { say(DAYS_REFUSED); return false; }
    if (outcome.kind === 'saved') return true;
    // Google wins. Says what was not saved, and starts again from Google's version.
    const names: Record<string, string> = { summary: `title "${now.summary}"`, location: `place "${now.location}"`, description: 'agenda' };
    const colour = 'colorId' in changes && (outcome.event.colorId ?? null) !== now.colour;
    const lost = Object.keys(changes).filter((f) => f in names && !alreadyHas(outcome.event, { [f]: now[f as 'summary'] })).map((f) => names[f]!);
    if (changes.start) lost.push(`time, ${now.allDay ? now.from : `${now.from} ${clock(at(now.from, now.start))}`}`);
    if (colour) lost.push('colour');
    event = outcome.event;
    before = answersFor(event);
    await choose(`This event changed in Google first, so Google's version was kept. Not saved: ${lost.join(', ')}.`, []);
    return true;
  });
}

export async function newEvent(app: App, day: Day, time: string | null, { length = 60, allDay = false } = {}): Promise<void> {
  const mine = app.calendar.calendars.filter((c) => c.writable && c.shown);
  if (mine.length === 0) { await choose('None of the calendars shown can be added to. Choose one under Calendars.', []); return; }
  const start = time ?? '09:00', until = new Date(+at(day, start) + length * 60_000);
  const list = h('select', { 'aria-label': 'Calendar' }, ...mine.map((c) => h('option', { value: c.id, selected: c.primary }, c.name)));
  const id = app.calendar.newId();
  await openForm('New event', {
    summary: '', allDay, from: day, start, to: allDay ? day : dayOf(until), end: timeOf(until), location: '', description: '', colour: null,
  }, coloursFor(app, { calendar: (mine.find((c) => c.primary) ?? mine[0]!).id }), mine.length > 1 ? [h('label', { class: 'field' }, h('h3', {}, 'Calendar'), list)] : [], async (a) => {
    const { start: from, end } = whenOf(a, {});
    await app.calendar.create(list.value, id, {
      summary: a.summary, start: from, end, ...(a.location ? { location: a.location } : {}), ...(a.description ? { description: a.description } : {}), ...(a.colour ? { colorId: a.colour } : {}),
    });
    return true;
  });
}
