import { type CalendarApi, type Changes, type GoogleEvent, newEventId, type Tell, type When } from '../google/calendar';
import { GoogleError } from '../google/client';
import type { CalendarEvent, CalendarInfo, CalendarStore } from './store';
import { addDays, dayOf, spanOf, startOf } from './times';

export const DAYS_BACK = 30, DAYS_AHEAD = 180;
/** The dates held move on with a fresh copy this often. */
const WHOLE_MS = 7 * 24 * 3600 * 1000;
/** Goes up when more is asked of Google about each event, so that a copy made before is fetched again. */
const PARTS = 2;
export const NOTE_MARK = 'plainpageNote';

export type CalendarStatus = 'off' | 'ok' | 'offline' | 'reconnect' | 'trouble';
export type Outcome =
  | { kind: 'saved' }
  /** Someone changed it at Google first. Google's version is now the one held. */
  | { kind: 'changed'; event: CalendarEvent }
  /** The whole series cannot be moved to other days here. */
  | { kind: 'days' };

const code = (error: unknown) => (error instanceof GoogleError ? error.code : '');
const sameWhen = (a: When | undefined, b: When | undefined) => (b?.date ? a?.date === b.date : !a?.date && +new Date(a?.dateTime ?? 0) === +new Date(b?.dateTime ?? 0));
/** Whether an event already says what was being saved. True when an earlier try arrived but its answer was lost. */
export function alreadyHas(event: GoogleEvent, c: Changes): boolean {
  return (['summary', 'description', 'location'] as const).every((f) => c[f] === undefined || (event[f] ?? '') === c[f])
    && (['start', 'end'] as const).every((f) => c[f] === undefined || sameWhen(event[f], c[f]))
    && (c.colorId === undefined || (event.colorId ?? null) === c.colorId);
}

/** Whether Google would let this event be changed from here. */
export function canEdit(event: CalendarEvent, calendar: CalendarInfo | undefined): boolean {
  if (!calendar?.writable || (event.eventType ?? 'default') !== 'default') return false;
  return !event.organizer || !!event.organizer.self || !!event.guestsCanModify;
}

/** A colour is only for oneself, so events one was invited to can have one too. */
export const canColour = (event: CalendarEvent, calendar: CalendarInfo | undefined): boolean => !!calendar?.writable && (event.eventType ?? 'default') === 'default';

/** Only events of one's own. Removing somebody else's would only hide it here, or answer their invitation. */
export function canDelete(event: CalendarEvent, calendar: CalendarInfo | undefined): boolean {
  return canEdit(event, calendar) && (!event.organizer || !!event.organizer.self);
}

/** Keeps this device's copy of the calendar in step, and sends edits. */
export class Calendar {
  status: CalendarStatus = 'off';
  events: CalendarEvent[] = [];
  calendars: CalendarInfo[] = [];
  at: number | null = null;
  /** Set by the screen being shown. */
  watch: (() => void) | null = null;
  #running: Promise<void> | null = null;
  #ready: Promise<void> | null = null;
  #editing: Promise<void> = Promise.resolve();

  constructor(private readonly api: CalendarApi, readonly store: CalendarStore, private readonly connected: () => Promise<boolean>, private readonly now = () => Date.now()) {}

  /** Reads what this device already holds. */
  start(): Promise<void> {
    this.#ready ??= (async () => {
      if (await this.connected()) this.status = 'ok';
      await this.#show();
    })().catch(() => { this.#ready = null; });
    return this.#ready;
  }

  async #show(): Promise<void> {
    const [state, events] = await Promise.all([this.store.state(), this.store.events()]);
    const shown = new Set(state.calendars.filter((c) => c.shown).map((c) => c.id));
    this.calendars = state.calendars;
    this.at = state.at;
    this.events = events.filter((e) => shown.has(e.calendar));
    this.watch?.();
  }

  calendarOf(event: { calendar: string }): CalendarInfo | undefined { return this.calendars.find((c) => c.id === event.calendar); }

  /** Google's sign-in was taken away, so its events go too. Links to notes stay with the notes. */
  async forget(): Promise<void> {
    await this.#running;
    await this.store.clear();
    this.status = 'off';
    await this.#show();
  }

  refresh(): Promise<void> {
    this.#running ??= this.#editing.then(() => this.#refresh()).finally(() => { this.#running = null; });
    return this.#running;
  }

  /** Edits and looks take turns, or an answer that set out before an edit could put the old version back. */
  async #edit<T>(work: () => Promise<T>): Promise<T> {
    await this.#running;
    const edit = this.#editing.then(work);
    this.#editing = edit.then(() => {}, () => {});
    return edit;
  }

  async #refresh(): Promise<void> {
    try {
      if (!(await this.connected())) { this.status = 'off'; await this.#show(); return; }
      const found = await this.api.calendars();
      await this.store.change((s) => {
        s.calendars = found.map((c): CalendarInfo => {
          const old = s.calendars.find((o) => o.id === c.id);
          return {
            id: c.id, name: c.summaryOverride ?? c.summary ?? c.id, color: /^#[0-9a-f]{6}$/i.test(c.backgroundColor ?? '') ? c.backgroundColor! : '#5E5B54',
            writable: c.accessRole === 'owner' || c.accessRole === 'writer', primary: !!c.primary,
            shown: old?.shown ?? (!!c.selected || !!c.primary), token: old?.parts === PARTS ? old.token : null, loadedAt: old?.loadedAt ?? 0, parts: PARTS,
          };
        });
      });
      for (const c of (await this.store.state()).calendars) if (c.shown) await this.#load(c);
      await this.#sendLinks();
      await this.store.change((s) => { s.at = this.now(); });
      this.status = 'ok';
    } catch (error) {
      const c = code(error);
      this.status = c === 'offline' ? 'offline' : c === 'reconnect' || c === 'signed-out' ? 'reconnect' : 'trouble';
    }
    await this.#show();
  }

  async #load({ id, token, loadedAt }: CalendarInfo): Promise<void> {
    try {
      if (token !== null && this.now() - loadedAt < WHOLE_MS) {
        try {
          const changes = await this.api.events(id, { token });
          await this.store.take(id, changes.items, changes.token, false, loadedAt);
          return;
        } catch (error) {
          // Google has let go of the token. Everything is fetched afresh.
          if (code(error) !== 'calendar 410') throw error;
        }
      }
      const today = dayOf(new Date(this.now()));
      const all = await this.api.events(id, { from: startOf(addDays(today, -DAYS_BACK)), to: startOf(addDays(today, DAYS_AHEAD)) });
      await this.store.take(id, all.items, all.token, true, this.now());
    } catch (error) {
      // One calendar that cannot be read must not hide the rest.
      if (!/^calendar 40[34]$/.test(code(error))) throw error;
    }
  }

  async choose(shown: ReadonlySet<string>): Promise<void> {
    await this.store.change((s) => { for (const c of s.calendars) { c.shown = shown.has(c.id); if (!c.shown) { c.token = null; c.loadedAt = 0; } } });
    await this.#show();
    await this.refresh();
  }

  async #keep(calendar: string, event: GoogleEvent): Promise<CalendarEvent> {
    const kept = { ...event, calendar };
    await this.store.put(kept);
    await this.#show();
    return kept;
  }

  /** Saves changed fields of one date, or of every date in a series. Throws a GoogleError if Google was not reached. */
  async save(event: CalendarEvent, changes: Changes, every: boolean, tell: Tell): Promise<Outcome> {
    const outcome = await this.#edit(() => this.#save(event, changes, every, tell));
    // Every date has changed, not only the one on screen.
    if (every && outcome.kind === 'saved') await this.refresh();
    return outcome;
  }

  async #save(event: CalendarEvent, changes: Changes, every: boolean, tell: Tell): Promise<Outcome> {
    const { calendar, id, etag } = event;
    if (!every || !event.recurringEventId) {
      try {
        await this.#keep(calendar, await this.api.patch(calendar, id, changes, etag, tell));
        return { kind: 'saved' };
      } catch (error) {
        if (code(error) !== 'calendar 412') throw error;
      }
      return this.#settled(calendar, await this.api.get(calendar, id), changes);
    }

    // The date being looked at must still be as it was, and so must the series between reading and writing it.
    const now = await this.api.get(calendar, id);
    if (now.etag !== etag) return this.#settled(calendar, now, changes);
    const series = await this.api.get(calendar, event.recurringEventId);
    const body: Changes = { ...changes };
    if (changes.start || changes.end) {
      const was = spanOf(event), want = spanOf({ start: changes.start ?? event.start!, end: changes.end ?? event.end! }), first = spanOf(series);
      if (was.allDay || want.allDay || first.allDay || dayOf(was.start) !== dayOf(want.start)) return { kind: 'days' };
      const start = +first.start + (+want.start - +was.start), length = +want.end - +want.start;
      const zone = series.start?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
      body.start = { dateTime: new Date(start).toISOString(), timeZone: zone };
      body.end = { dateTime: new Date(start + length).toISOString(), timeZone: series.end?.timeZone ?? zone };
    }
    try {
      await this.api.patch(calendar, series.id, body, series.etag, tell);
    } catch (error) {
      if (code(error) !== 'calendar 412') throw error;
      return this.#settled(calendar, await this.api.get(calendar, id), changes);
    }
    return { kind: 'saved' };
  }

  /** Deletes one date, or every date of a series, unless it has changed at Google since it was looked at. */
  async remove(event: CalendarEvent, every: boolean, tell: Tell): Promise<Exclude<Outcome, { kind: 'days' }>> {
    const { calendar, id, etag } = event, series = every ? event.recurringEventId ?? null : null;
    return this.#edit(async () => {
      const gone = async () => { await this.store.drop(calendar, id, series); await this.#show(); return { kind: 'saved' as const }; };
      // Already deleted, perhaps by an earlier try whose answer was lost.
      const missing = (error: unknown) => /^calendar 4(04|10)$/.test(code(error));
      try {
        if (series !== null) {
          const now = await this.api.get(calendar, id), whole = await this.api.get(calendar, series);
          if (whole.status === 'cancelled') return await gone();
          if (now.status !== 'cancelled' && now.etag !== etag) return { kind: 'changed' as const, event: await this.#keep(calendar, now) };
          await this.api.remove(calendar, series, whole.etag, tell);
        } else await this.api.remove(calendar, id, etag, tell);
        return await gone();
      } catch (error) {
        if (missing(error)) return gone();
        if (code(error) !== 'calendar 412') throw error;
      }
      const fresh = await this.api.get(calendar, id);
      return fresh.status === 'cancelled' ? gone() : { kind: 'changed' as const, event: await this.#keep(calendar, fresh) };
    });
  }

  async #settled(calendar: string, fresh: GoogleEvent, changes: Changes): Promise<Outcome> {
    const event = await this.#keep(calendar, fresh);
    return alreadyHas(fresh, changes) ? { kind: 'saved' } : { kind: 'changed', event };
  }

  /** `id` stays the same when trying again, so nothing is made twice. */
  async create(calendar: string, id: string, event: Changes): Promise<void> {
    await this.#edit(async () => {
      let made = await this.api.create(calendar, id, event);
      // An earlier try had arrived after all, and what was typed has changed since.
      if (!alreadyHas(made, { summary: '', location: '', description: '', ...event })) {
        made = await this.api.patch(calendar, id, { summary: '', location: '', description: '', ...event }, made.etag, 'none');
      }
      await this.#keep(calendar, made);
    });
  }
  readonly newId = newEventId;

  /** Notes on the event which note is its own. Sent when Google can next be reached. */
  async link(event: CalendarEvent, note: string): Promise<void> {
    if (!this.calendarOf(event)?.writable) return;
    // On the series, so one note serves every date, and no date becomes an exception.
    const link = { calendar: event.calendar, event: event.recurringEventId ?? event.id, note };
    await this.store.change((s) => { s.links = [...s.links.filter((l) => l.calendar !== link.calendar || l.event !== link.event), link]; });
  }

  async #sendLinks(): Promise<void> {
    for (const l of (await this.store.state()).links) {
      try {
        await this.api.patch(l.calendar, l.event, { extendedProperties: { private: { [NOTE_MARK]: l.note } } }, null, 'none');
      } catch (error) {
        // Refused for good. The note itself still knows its event.
        if (!/^calendar 4/.test(code(error))) throw error;
      }
      await this.store.change((s) => { s.links = s.links.filter((x) => x.calendar !== l.calendar || x.event !== l.event || x.note !== l.note); });
    }
  }

  /** Adds a file in Drive to one date, beside any already there. Emails nobody. */
  async attach(event: CalendarEvent, file: { id: string; name: string; mime: string }): Promise<void> {
    const { calendar, id } = event;
    const added = { fileUrl: `https://drive.google.com/file/d/${encodeURIComponent(file.id)}/view`, title: file.name, mimeType: file.mime };
    await this.#edit(async () => {
      const fresh = await this.api.get(calendar, id);
      await this.#keep(calendar, await this.api.patch(calendar, id, { attachments: [...(fresh.attachments ?? []), added] }, fresh.etag, 'none'));
    });
  }
}
