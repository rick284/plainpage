// A pretend Google Calendar, answering the same requests the app makes. Used by the unit and browser checks.
import type { Answer, Asked } from './fakeDrive';

interface Held {
  id: string; version: number; status?: string; summary?: string; description?: string; location?: string;
  start: { date?: string | null; dateTime?: string | null; timeZone?: string }; end: { date?: string | null; dateTime?: string | null; timeZone?: string };
  /** How many weeks it repeats for. */
  weeks?: number; recurringEventId?: string;
  attendees?: { email: string; displayName?: string; self?: boolean; resource?: boolean }[];
  [field: string]: unknown;
}
const json = (body: unknown, status = 200): Answer => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const problem = (status: number, reason: string) => json({ error: { code: status, message: reason, errors: [{ reason }] } }, status);
const WEEK = 7 * 24 * 3600 * 1000;

export class FakeCalendar {
  calendars: Record<string, unknown>[] = [{ id: 'me@example.com', summary: 'Me', primary: true, selected: true, backgroundColor: '#3f5f9e', accessRole: 'owner' }];
  held = new Map<string, Map<string, Held>>();
  /** One entry for each guest Google would email. */
  emails: string[] = [];
  asked: string[] = [];
  #version = 1;
  /** Tokens from before this no longer work. */
  forgotBefore = 0;

  #of(calendar: string) { let m = this.held.get(calendar); if (!m) this.held.set(calendar, m = new Map()); return m; }

  /** Someone using Google Calendar itself. */
  put(calendar: string, event: Pick<Held, 'id' | 'start' | 'end'> & Record<string, unknown>): void { this.#store(calendar, event as Held); }
  change(calendar: string, id: string, fields: Partial<Held>): void {
    const e = this.find(calendar, id)!;
    this.#store(calendar, { ...e, ...fields });
  }

  #store(calendar: string, e: Held): Held { const next = { ...e, version: ++this.#version }; this.#of(calendar).set(e.id, next); return next; }

  #dates(calendar: string, series: Held): Held[] {
    return Array.from({ length: series.weeks! }, (_, i) => {
      const move = (w: Held['start']) => ({ ...w, dateTime: new Date(Date.parse(w.dateTime!) + i * WEEK).toISOString() });
      const rest: Held = { ...series }, id = `${series.id}_${i}`, own = this.#of(calendar).get(id);
      return own ? { ...own, version: Math.max(own.version, series.version) } : { ...rest, weeks: undefined, id, recurringEventId: series.id, start: move(series.start), end: move(series.end) };
    });
  }

  find(calendar: string, id: string): Held | undefined {
    const own = this.#of(calendar).get(id);
    if (own && !own.recurringEventId) return own;
    const series = this.#of(calendar).get(id.replace(/_\d+$/, ''));
    return series?.weeks ? this.#dates(calendar, series).find((e) => e.id === id) : own;
  }

  all(calendar: string): Held[] {
    return [...this.#of(calendar).values()].flatMap((e) => (e.recurringEventId ? [] : e.weeks ? this.#dates(calendar, e) : [e]));
  }

  answer({ method, url, headers, body }: Asked): Answer {
    const to = new URL(url), q = to.searchParams;
    this.asked.push(`${method} ${to.pathname}`);
    if (headers['authorization'] !== 'Bearer access') return problem(401, 'authError');
    if (to.pathname === '/calendar/v3/users/me/calendarList') return json({ items: this.calendars });
    const match = /^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/.exec(to.pathname);
    const calendar = match && decodeURIComponent(match[1]!), id = match?.[2] && decodeURIComponent(match[2]);
    const about = this.calendars.find((c) => c['id'] === calendar);
    if (!calendar || !about) return problem(404, 'notFound');
    const show = ({ version, weeks: _, ...e }: Held) => ({ ...e, etag: `"${version}"`, htmlLink: `https://www.google.com/calendar/event?eid=${e.id}`, organizer: e['organizer'] ?? { self: true } });
    const given = body.length > 0 ? JSON.parse(new TextDecoder().decode(body)) as Record<string, unknown> : {};

    if (!id && method === 'GET') {
      const token = q.get('syncToken');
      if (q.get('singleEvents') !== 'true' || (token && (q.has('timeMin') || q.has('timeMax') || q.has('orderBy')))) return problem(400, 'badRequest');
      const [since, from, until] = token ? token.split('|').map(Number) as [number, number, number] : [0, Date.parse(q.get('timeMin')!), Date.parse(q.get('timeMax')!)];
      if (token && since < this.forgotBefore) return problem(410, 'fullSyncRequired');
      const time = (w: Held['start']) => Date.parse(w.dateTime ?? `${w.date}T00:00:00Z`);
      const list = this.all(calendar).filter((e) => e.version > since && time(e.start) < until && time(e.end) > from && (token || e.status !== 'cancelled'));
      const at = Number(q.get('pageToken') ?? 0), size = 3;
      return json({ items: list.slice(at, at + size).map(show), ...(list.length > at + size ? { nextPageToken: String(at + size) } : { nextSyncToken: [this.#version, from, until].join('|') }) });
    }
    if (method !== 'GET' && about['accessRole'] === 'reader') return problem(403, 'requiredAccessLevel');
    if (!id && method === 'POST') {
      const wanted = given['id'] as string;
      if (!/^[0-9a-v]{5,1024}$/.test(wanted)) return problem(400, 'invalid');
      if (this.#of(calendar).has(wanted)) return problem(409, 'duplicate');
      return json(show(this.#store(calendar, given as unknown as Held)));
    }
    const event = id && this.find(calendar, id);
    if (!event) return problem(404, 'notFound');
    if (method === 'GET') return json(show(event));
    if (method === 'DELETE') {
      if (event.status === 'cancelled') return problem(410, 'deleted');
      if (headers['if-match'] && headers['if-match'] !== `"${event.version}"`) return problem(412, 'conditionNotMet');
      if (q.get('sendUpdates') !== 'none') for (const p of event.attendees ?? []) if (!p.self && !p.resource) this.emails.push(p.email);
      if (event.weeks) for (const e of this.#of(calendar).values()) if (e.recurringEventId === event.id) this.#store(calendar, { ...e, status: 'cancelled' });
      this.#store(calendar, { ...event, status: 'cancelled' });
      return { status: 204, headers: {}, body: '' };
    }
    if (method === 'PATCH') {
      const expected = headers['if-match'];
      if (expected && expected !== `"${event.version}"`) return problem(412, 'conditionNotMet');
      const next = { ...event };
      for (const [field, value] of Object.entries(given)) {
        next[field] = value && typeof value === 'object' && !Array.isArray(value) ? { ...(next[field] as object | undefined), ...value } : value;
      }
      if (q.get('sendUpdates') !== 'none') for (const p of event.attendees ?? []) if (!p.self && !p.resource) this.emails.push(p.email);
      if (event.weeks) for (const [k, e] of this.#of(calendar)) if (e.recurringEventId === event.id) this.#of(calendar).set(k, { ...e, ...Object.fromEntries(Object.entries(given).filter(([f]) => !['start', 'end'].includes(f))) });
      return json(show(this.#store(calendar, next)));
    }
    return problem(400, 'badRequest');
  }
}
