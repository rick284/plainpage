import type { Account } from './account';
import { GoogleError } from './client';

export interface When { date?: string | null; dateTime?: string | null; timeZone?: string }
export interface Person { email?: string; displayName?: string; self?: boolean; organizer?: boolean; resource?: boolean; responseStatus?: string }
export interface Attachment { fileUrl: string; title?: string; mimeType?: string; fileId?: string; iconLink?: string }

/** The parts of a Google event the app uses. */
export interface GoogleEvent {
  id: string;
  etag: string;
  status?: string;
  summary?: string;
  description?: string;
  /** Missing when it has the colour of its calendar. */
  colorId?: string;
  location?: string;
  start?: When;
  end?: When;
  attendees?: Person[];
  attendeesOmitted?: boolean;
  organizer?: { self?: boolean; email?: string; displayName?: string };
  guestsCanModify?: boolean;
  recurringEventId?: string;
  eventType?: string;
  hangoutLink?: string;
  htmlLink?: string;
  attachments?: Attachment[];
  extendedProperties?: { private?: Record<string, string> };
}
export interface GoogleCalendar { id: string; summary?: string; summaryOverride?: string; backgroundColor?: string; accessRole?: string; selected?: boolean; primary?: boolean }
export type Changes = Partial<Pick<GoogleEvent, 'summary' | 'description' | 'location' | 'start' | 'end' | 'attachments' | 'extendedProperties'>> & { colorId?: string | null };
/** Who Google emails about a change. Nobody, unless the person has just said so. */
export type Tell = 'none' | 'all';

const API = 'https://www.googleapis.com/calendar/v3';
const EVENT = 'id,etag,status,summary,description,location,colorId,start,end,attendees(email,displayName,self,organizer,resource,responseStatus),attendeesOmitted,'
  + 'organizer(self,email,displayName),guestsCanModify,recurringEventId,eventType,hangoutLink,htmlLink,attachments,extendedProperties/private';
const JSON_TYPE = { 'content-type': 'application/json; charset=UTF-8' };

/** Every request to Google Calendar. */
export class CalendarApi {
  constructor(private readonly account: Account) {}

  async #json<T>(url: string, init?: RequestInit): Promise<T> {
    const reply = await this.account.ask('calendar', url, init);
    try {
      return (await reply.json()) as T;
    } catch {
      throw new GoogleError('offline');
    }
  }

  async #pages<T>(url: string, query: Record<string, string>): Promise<{ items: T[]; token: string | null }> {
    const items: T[] = [];
    let next: string | undefined, token: string | null = null;
    do {
      const page = await this.#json<{ items?: T[]; nextPageToken?: string; nextSyncToken?: string }>(`${url}?${new URLSearchParams({ ...query, ...(next ? { pageToken: next } : {}) })}`);
      items.push(...(page.items ?? []));
      next = page.nextPageToken;
      token = page.nextSyncToken ?? null;
    } while (next);
    return { items, token };
  }

  async calendars(): Promise<GoogleCalendar[]> {
    return (await this.#pages<GoogleCalendar>(`${API}/users/me/calendarList`, {
      maxResults: '250', fields: 'nextPageToken,items(id,summary,summaryOverride,backgroundColor,accessRole,selected,primary)',
    })).items;
  }

  /** Every event between two times, or everything changed since a token. Repeating events come as their separate dates. */
  events(calendar: string, which: { token: string } | { from: Date; to: Date }): Promise<{ items: GoogleEvent[]; token: string | null }> {
    // Google refuses the times alongside a token: the token remembers them.
    const range: Record<string, string> = 'token' in which ? { syncToken: which.token } : { timeMin: which.from.toISOString(), timeMax: which.to.toISOString() };
    return this.#pages<GoogleEvent>(`${API}/calendars/${encodeURIComponent(calendar)}/events`, {
      ...range, singleEvents: 'true', maxResults: '2500', fields: `nextPageToken,nextSyncToken,items(${EVENT})`,
    });
  }

  #event(calendar: string, id: string): string { return `${API}/calendars/${encodeURIComponent(calendar)}/events/${encodeURIComponent(id)}`; }

  get(calendar: string, id: string): Promise<GoogleEvent> {
    return this.#json(`${this.#event(calendar, id)}?fields=${encodeURIComponent(EVENT)}`);
  }

  /** With an etag, Google refuses with 412 if the event has changed since. */
  patch(calendar: string, id: string, changes: Changes, etag: string | null, tell: Tell): Promise<GoogleEvent> {
    const query = new URLSearchParams({ sendUpdates: tell, fields: EVENT, ...(changes.attachments ? { supportsAttachments: 'true' } : {}) });
    return this.#json(`${this.#event(calendar, id)}?${query}`, {
      method: 'PATCH', headers: { ...JSON_TYPE, ...(etag ? { 'if-match': etag } : {}) }, body: JSON.stringify(changes),
    });
  }

  /** One date, or a whole series when given the id of the series. Refused with 412 if it has changed since. */
  async remove(calendar: string, id: string, etag: string, tell: Tell): Promise<void> {
    await this.account.ask('calendar', `${this.#event(calendar, id)}?${new URLSearchParams({ sendUpdates: tell })}`, { method: 'DELETE', headers: { 'if-match': etag } });
  }

  /** The id is chosen by the app, so a repeat of a request that did arrive makes nothing twice. */
  async create(calendar: string, id: string, event: Changes): Promise<GoogleEvent> {
    const query = new URLSearchParams({ sendUpdates: 'none', fields: EVENT });
    try {
      return await this.#json(`${API}/calendars/${encodeURIComponent(calendar)}/events?${query}`, {
        method: 'POST', headers: JSON_TYPE, body: JSON.stringify({ id, ...event }),
      });
    } catch (error) {
      if (error instanceof GoogleError && error.code === 'calendar 409') return this.get(calendar, id);
      throw error;
    }
  }
}

/** Google allows the digits and the letters a to v. */
export function newEventId(): string {
  const letters = '0123456789abcdefghijklmnopqrstuv';
  return Array.from(crypto.getRandomValues(new Uint8Array(26)), (n) => letters[n % 32]).join('');
}
