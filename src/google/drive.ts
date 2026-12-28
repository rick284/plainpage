import { getAccess, GoogleError } from './client';

/** What the app asks of Drive. Files are found by the marks the app puts on them, never by name or place. */
export type Kind = 'folder' | 'changes' | 'backup' | 'readme';
export interface DriveFile {
  id: string;
  name: string;
  modifiedTime: string;
  createdTime: string;
  trashed?: boolean;
  size?: string;
  appProperties: Record<string, string>;
}
export interface NewFile {
  id: string;
  name: string;
  kind: Kind;
  marks?: Record<string, string>;
  parent?: string;
  mime: string;
}

const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';
const FIELDS = 'id,name,modifiedTime,createdTime,trashed,size,appProperties';
/** Browsers let a small request finish after the app is closed. */
const KEEPALIVE = 50_000;
const WAIT_MS = 60_000;

export class Drive {
  #token: { text: string; until: number } | null = null;

  forget(): void { this.#token = null; }

  async #access(): Promise<string> {
    if (this.#token && this.#token.until > Date.now()) return this.#token.text;
    const { accessToken, expiresIn } = await getAccess();
    this.#token = { text: accessToken, until: Date.now() + ((expiresIn ?? 3600) - 120) * 1000 };
    return accessToken;
  }

  /** Throws a GoogleError whose code says what to do about it. */
  async #ask(url: string, init: RequestInit = {}, wait = WAIT_MS, again = true): Promise<Response> {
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
      if (again) return this.#ask(url, init, wait, false);
    }
    const body = (await reply.json().catch(() => null)) as { error?: { errors?: { reason?: string }[] } } | null;
    const reason = body?.error?.errors?.[0]?.reason ?? '';
    if (reason === 'storageQuotaExceeded') throw new GoogleError('full');
    if (reply.status === 429 || reply.status >= 500 || /rateLimit/i.test(reason)) throw new GoogleError('busy');
    throw new GoogleError(`drive ${reply.status}`);
  }

  async newIds(count: number): Promise<string[]> {
    const reply = await this.#ask(`${API}/generateIds?count=${count}&space=drive&fields=ids`);
    return ((await reply.json()) as { ids: string[] }).ids;
  }

  /** Every file of one kind that is not in the bin, oldest change first. */
  async list(kind: Kind, since: string | null = null): Promise<DriveFile[]> {
    const files: DriveFile[] = [];
    const q = `appProperties has { key='plainpage' and value='${kind}' } and trashed = false${since ? ` and modifiedTime > '${since}'` : ''}`;
    let next: string | undefined;
    do {
      const query = new URLSearchParams({ q, pageSize: '1000', orderBy: 'modifiedTime', fields: `nextPageToken,files(${FIELDS})`, ...(next ? { pageToken: next } : {}) });
      const page = (await (await this.#ask(`${API}?${query}`)).json()) as { files: DriveFile[]; nextPageToken?: string };
      files.push(...page.files);
      next = page.nextPageToken;
    } while (next);
    return files;
  }

  /** Null when it is gone for good. */
  async get(id: string): Promise<DriveFile | null> {
    try {
      return (await (await this.#ask(`${API}/${encodeURIComponent(id)}?fields=${FIELDS}`)).json()) as DriveFile;
    } catch (error) {
      if (error instanceof GoogleError && error.code === 'drive 404') return null;
      throw error;
    }
  }

  async read(id: string): Promise<Uint8Array> {
    const reply = await this.#ask(`${API}/${encodeURIComponent(id)}?alt=media`, {}, 10 * WAIT_MS);
    try {
      return new Uint8Array(await reply.arrayBuffer());
    } catch {
      throw new GoogleError('offline');
    }
  }

  #about(file: NewFile): string {
    return JSON.stringify({
      id: file.id, name: file.name, mimeType: file.mime, appProperties: { plainpage: file.kind, ...file.marks },
      ...(file.parent ? { parents: [file.parent] } : {}),
    });
  }

  /** Drive refuses to use an ID twice, so a repeat of an upload that did arrive changes nothing. */
  async #once(work: () => Promise<unknown>): Promise<void> {
    try {
      await work();
    } catch (error) {
      if (!(error instanceof GoogleError && error.code === 'drive 409')) throw error;
    }
  }

  makeFolder(file: Omit<NewFile, 'mime' | 'kind'>): Promise<void> {
    return this.#once(() => this.#ask(`${API}?fields=id`, {
      method: 'POST', headers: { 'content-type': 'application/json; charset=UTF-8' }, body: this.#about({ ...file, kind: 'folder', mime: FOLDER }),
    }));
  }

  /** For files under 5 MB. Arrives whole or not at all. */
  create(file: NewFile, bytes: Uint8Array): Promise<void> {
    const edge = `edge-${crypto.randomUUID()}`;
    const body = new Blob([
      `--${edge}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${this.#about(file)}\r\n--${edge}\r\nContent-Type: ${file.mime}\r\n\r\n`,
      bytes as BlobPart, `\r\n--${edge}--\r\n`,
    ]);
    return this.#once(() => this.#ask(`${UPLOAD}?uploadType=multipart&fields=id`, {
      method: 'POST', headers: { 'content-type': `multipart/related; boundary=${edge}` }, body, keepalive: body.size < KEEPALIVE,
    }));
  }

  /** For files of any size. */
  async createLarge(file: NewFile, content: Blob): Promise<void> {
    await this.#once(async () => {
      const start = await this.#ask(`${UPLOAD}?uploadType=resumable&fields=id`, {
        method: 'POST', body: this.#about(file),
        headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': file.mime, 'x-upload-content-length': String(content.size) },
      });
      const to = start.headers.get('location');
      if (!to || new URL(to).origin !== 'https://www.googleapis.com') throw new GoogleError('drive upload');
      await this.#ask(to, { method: 'PUT', headers: { 'content-type': file.mime }, body: content }, 30 * WAIT_MS);
    });
  }

  /** To Drive's bin, where it stays for 30 days. */
  async bin(id: string): Promise<void> {
    try {
      await this.#ask(`${API}/${encodeURIComponent(id)}?fields=id`, {
        method: 'PATCH', headers: { 'content-type': 'application/json' }, body: '{"trashed":true}',
      });
    } catch (error) {
      if (!(error instanceof GoogleError && error.code === 'drive 404')) throw error;
    }
  }
}
