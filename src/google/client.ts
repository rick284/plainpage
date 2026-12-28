export class GoogleError extends Error {
  constructor(readonly code: string, readonly detail: Record<string, unknown> = {}) {
    super(code);
  }
}

export interface Access { accessToken: string; since: number; expiresIn?: number }

async function post(path: string): Promise<Record<string, unknown>> {
  let reply: Response;
  try {
    reply = await fetch(path, { method: 'POST' });
  } catch {
    throw new GoogleError('offline');
  }
  const body = (await reply.json().catch(() => ({}))) as Record<string, unknown>;
  if (!reply.ok) throw new GoogleError(typeof body['error'] === 'string' ? body['error'] : `server ${reply.status}`, body);
  return body;
}

/** The access token stays in memory. Never store it. */
export const getAccess = async (): Promise<Access> => (await post('/api/token')) as unknown as Access;
export const disconnect = async () => (await post('/api/disconnect')) as { revoked: boolean };

async function google(access: Access, url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${access.accessToken}`);
  const reply = await fetch(`https://www.googleapis.com${url}`, { ...init, headers });
  if (!reply.ok) {
    const body = (await reply.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(`Google replied ${reply.status}. ${body?.error?.message ?? ''}`.trim());
  }
  return reply;
}

export async function createTextFile(access: Access, name: string, text: string): Promise<string> {
  const edge = `edge-${crypto.randomUUID()}`;
  const body = [
    `--${edge}`, 'Content-Type: application/json; charset=UTF-8', '', JSON.stringify({ name, mimeType: 'text/plain' }),
    `--${edge}`, 'Content-Type: text/plain; charset=UTF-8', '', text, `--${edge}--`, '',
  ].join('\r\n');
  const reply = await google(access, '/upload/drive/v3/files?uploadType=multipart&fields=id', {
    method: 'POST', headers: { 'content-type': `multipart/related; boundary=${edge}` }, body,
  });
  return ((await reply.json()) as { id: string }).id;
}

export const readTextFile = async (access: Access, id: string) =>
  (await google(access, `/drive/v3/files/${encodeURIComponent(id)}?alt=media`)).text();

export async function listFiles(access: Access, namePart: string): Promise<{ id: string; name: string }[]> {
  const q = `name contains '${namePart.replace(/['\\]/g, '\\$&')}' and trashed = false`;
  const query = new URLSearchParams({ q, orderBy: 'createdTime desc', pageSize: '100', fields: 'files(id,name)' });
  return ((await (await google(access, `/drive/v3/files?${query}`)).json()) as { files: { id: string; name: string }[] }).files;
}

export async function countCalendars(access: Access): Promise<number> {
  const reply = await google(access, '/calendar/v3/users/me/calendarList?maxResults=250&fields=items(id)');
  return ((await reply.json()) as { items?: unknown[] }).items?.length ?? 0;
}

export interface CalendarEvent { summary?: string; start: { dateTime?: string; date?: string } }

export async function listEvents(access: Access, from: Date, to: Date): Promise<CalendarEvent[]> {
  const query = new URLSearchParams({
    timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', orderBy: 'startTime',
    maxResults: '100', fields: 'items(summary,start)',
  });
  const reply = await google(access, `/calendar/v3/calendars/primary/events?${query}`);
  return ((await reply.json()) as { items?: CalendarEvent[] }).items ?? [];
}
