import { NOTE_MARK } from '../calendar/calendar';
import { headingFor, measurer, titleOf } from '../calendar/note';
import type { CalendarEvent } from '../calendar/store';
import { trashedBy } from '../model/library';
import { itemOps, newPage, sizeOf } from '../model/make';
import type { StoredItem, StoredPage } from '../model/reduce';
import type { Id } from '../model/types';
import { ulid } from '../model/id';
import { lastPaper, lastSize, remember, type App } from './context';

/** Finds the note for an event, and whether a repeating one already has a notebook. */
export class Meetings {
  private constructor(private readonly pages: StoredPage[], private readonly items: ReadonlyMap<Id, StoredItem>) {}

  static async read(app: App): Promise<Meetings> {
    const items = new Map((await app.store.items()).map((i) => [i.id, i]));
    const pages = (await app.store.meetingPages()).filter((p) => { const i = items.get(p.item); return i && !trashedBy(i, items); });
    return new Meetings(pages, items);
  }

  pageFor(event: CalendarEvent): StoredPage | null {
    return this.pages.find((p) => p.event!.id === event.id && p.event!.calendar === event.calendar) ?? null;
  }

  notebookFor(event: CalendarEvent): Id | null {
    const series = event.recurringEventId;
    return (series && this.pages.find((p) => p.event!.series === series && p.event!.calendar === event.calendar)?.item) || null;
  }

  /** A note was made on the other device and has not arrived here. */
  onItsWay(event: CalendarEvent): boolean {
    const note = event.extendedProperties?.private?.[NOTE_MARK];
    return !!note && !this.items.has(note);
  }
}

/** Opens an event's note, making it first if need be. A repeating event adds a page to its one notebook. */
export async function openNote(app: App, event: CalendarEvent): Promise<void> {
  await app.saver.idle();
  const meetings = await Meetings.read(app), page = meetings.pageFor(event);
  if (page) {
    remember(`page:${page.item}`, page.id);
    app.go(`item/${page.item}`);
    return;
  }
  const held = meetings.notebookFor(event), item = held ?? ulid();
  const last = held ? (await app.store.pages(held)).at(-1) ?? null : null;
  const size = (last && sizeOf(last)) ?? lastSize(app.phone), paper = last?.paper ?? lastPaper();
  const made = newPage(item, { width: size.width, height: size.height, paper }, last);
  made.event = { calendar: event.calendar, id: event.id, ...(event.recurringEventId ? { series: event.recurringEventId } : {}) };
  made.heading = headingFor(event, made, await measurer());
  app.saver.save([...(held ? [] : itemOps(item, { kind: 'notebook', parent: null, title: titleOf(event) })), { t: 'page.put', p: made }]);
  await app.saver.idle();
  // The note is safe, whatever happens to its mark in Google.
  void app.calendar.link(event, item).then(() => app.calendar.refresh()).catch(() => {});
  app.fresh = item;
  remember(`page:${item}`, made.id);
  app.go(`item/${item}`);
}
