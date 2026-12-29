import { getAccess, GoogleError } from './client';

export const WAIT_MS = 60_000;

/** The sign-in shared by everything that talks to Google. The access token stays in memory. */
export class Account {
  #token: { text: string; until: number } | null = null;

  forget(): void { this.#token = null; }

  /** For Google's own file chooser, which signs in for itself. */
  token(): Promise<string> { return this.#access(); }

  async #access(): Promise<string> {
    if (this.#token && this.#token.until > Date.now()) return this.#token.text;
    const { accessToken, expiresIn } = await getAccess();
    this.#token = { text: accessToken, until: Date.now() + ((expiresIn ?? 3600) - 120) * 1000 };
    return accessToken;
  }

  /** Throws a GoogleError whose code says what to do about it, such as 'offline', 'busy' or 'drive 404'. */
  async ask(service: 'drive' | 'calendar' | 'docs', url: string, init: RequestInit = {}, wait = WAIT_MS, again = true): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('authorization', `Bearer ${await this.#access()}`);
    let reply: Response;
    try {
      reply = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(wait) });
    } catch {
      throw new GoogleError('offline');
    }
    if (reply.ok || reply.status === 308) return reply;
    if (reply.status === 401) {
      this.#token = null;
      if (again) return this.ask(service, url, init, wait, false);
    }
    const body = (await reply.json().catch(() => null)) as { error?: { message?: string; errors?: { reason?: string }[] } } | null;
    const reason = body?.error?.errors?.[0]?.reason ?? '';
    if (reason === 'storageQuotaExceeded') throw new GoogleError('full');
    if (reason === 'exportSizeLimitExceeded') throw new GoogleError('too-big');
    if (reply.status === 429 || reply.status >= 500 || /rateLimit|quotaExceeded/i.test(reason)) throw new GoogleError('busy');
    throw new GoogleError(`${service} ${reply.status}`, { said: body?.error?.message ?? '' });
  }
}
