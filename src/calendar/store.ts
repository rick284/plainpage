import type { GoogleEvent } from '../google/calendar';

export interface CalendarEvent extends GoogleEvent { calendar: string }
export interface CalendarInfo {
  id: string; name: string; color: string; writable: boolean; primary: boolean; shown: boolean;
  /** Where Google left off, and when this copy was last fetched whole. Zero when nothing is held. */
  token: string | null; loadedAt: number;
  /** Which parts of events this copy was fetched with. */
  parts?: number;
}
/** A note's id waiting to be written on its event in Google. */
export interface Link { calendar: string; event: string; note: string }
export interface CalendarState { calendars: CalendarInfo[]; links: Link[]; at: number | null }

const done = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new Error('Storage did not answer'));
});
const FRESH: CalendarState = { calendars: [], links: [], at: null };

/** This device's copy of Google Calendar. A separate database, so nothing done here can touch notes. It can always be fetched again. */
export class CalendarStore {
  #db: Promise<IDBDatabase> | null = null;
  constructor(private readonly name = 'plainpage-calendar') {}

  #open(): Promise<IDBDatabase> {
    this.#db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(this.name, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('events', { keyPath: ['calendar', 'id'] });
        request.result.createObjectStore('meta');
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onclose = () => { this.#db = null; };
        db.onversionchange = () => { db.close(); this.#db = null; };
        resolve(db);
      };
      request.onerror = () => reject(request.error ?? new Error('Storage did not open'));
    }).catch((error: unknown) => { this.#db = null; throw error; });
    return this.#db;
  }

  async #write(work: (events: IDBObjectStore, meta: IDBObjectStore) => void | Promise<void>): Promise<void> {
    const tx = (await this.#open()).transaction(['events', 'meta'], 'readwrite');
    const saved = new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error ?? new Error('Not saved')); });
    await work(tx.objectStore('events'), tx.objectStore('meta'));
    return saved;
  }

  async state(): Promise<CalendarState> {
    return ((await done((await this.#open()).transaction('meta').objectStore('meta').get('state'))) as CalendarState | undefined) ?? structuredClone(FRESH);
  }

  async change(work: (state: CalendarState) => void): Promise<void> {
    await this.#write(async (events, meta) => {
      const state = ((await done(meta.get('state'))) as CalendarState | undefined) ?? structuredClone(FRESH);
      const before = new Set(state.calendars.map((c) => c.id));
      work(state);
      // Events never outlive their calendar.
      for (const c of state.calendars) if (c.loadedAt > 0) before.delete(c.id);
      for (const id of before) events.delete(range(id));
      meta.put(state, 'state');
    });
  }

  /** Takes in what Google sent, and the token for next time, together. `whole` replaces everything held before. */
  async take(calendar: string, items: readonly GoogleEvent[], token: string | null, whole: boolean, now: number): Promise<void> {
    await this.#write(async (events, meta) => {
      const state = (await done(meta.get('state'))) as CalendarState;
      const info = state.calendars.find((c) => c.id === calendar);
      if (!info) return;
      if (whole) { events.delete(range(calendar)); info.loadedAt = now; }
      for (const e of items) {
        if (e.status === 'cancelled' || !e.start) events.delete([calendar, e.id]);
        else events.put({ ...e, calendar });
      }
      info.token = token;
      meta.put(state, 'state');
    });
  }

  async put(event: CalendarEvent): Promise<void> { await this.#write((events) => { events.put(event); }); }

  /** Takes out one event, or every date of a series, with any note still waiting to be marked on it. */
  async drop(calendar: string, id: string, series: string | null): Promise<void> {
    await this.#write(async (events, meta) => {
      const held = (await done(events.getAll(range(calendar)))) as CalendarEvent[];
      for (const e of held) if (e.id === id || (series !== null && (e.id === series || e.recurringEventId === series))) events.delete([calendar, e.id]);
      const state = (await done(meta.get('state'))) as CalendarState | undefined;
      if (!state) return;
      state.links = state.links.filter((l) => l.calendar !== calendar || l.event !== (series ?? id));
      meta.put(state, 'state');
    });
  }

  async events(): Promise<CalendarEvent[]> {
    return (await done((await this.#open()).transaction('events').objectStore('events').getAll())) as CalendarEvent[];
  }

  async clear(): Promise<void> { await this.#write((events, meta) => { events.clear(); meta.clear(); }); }
}

const range = (calendar: string) => IDBKeyRange.bound([calendar], [calendar, []]);
