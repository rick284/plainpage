import { Account, WAIT_MS } from './account';
import { GoogleError } from './client';

/** What the app asks of Drive. Files are found by the marks the app puts on them, never by name or place. */
export type Kind = 'folder' | 'changes' | 'backup' | 'readme' | 'export' | 'file' | 'temp';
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
/** A file the person has chosen, or one Drive has just made for us. */
export interface Found { id: string; name: string; mimeType: string; modifiedTime: string; size?: string; webViewLink?: string; trashed?: boolean }

const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';
const FOUND = 'id,name,mimeType,modifiedTime,size,webViewLink,trashed';
const FIELDS = 'id,name,modifiedTime,createdTime,trashed,size,appProperties';
/** Browsers let a small request finish after the app is closed. */
const KEEPALIVE = 50_000;

export class Drive {
  constructor(private readonly account = new Account()) {}

  forget(): void { this.account.forget(); }

  #ask(url: string, init: RequestInit = {}, wait = WAIT_MS): Promise<Response> { return this.account.ask('drive', url, init, wait); }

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

  /** An empty Google Doc. */
  async makeDoc(name: string, parent?: string): Promise<string> {
    const reply = await this.#ask(`${API}?fields=id`, {
      method: 'POST', headers: { 'content-type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.document', appProperties: { plainpage: 'export' }, ...(parent ? { parents: [parent] } : {}) }),
    });
    return ((await reply.json()) as { id: string }).id;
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
      await this.#ask(this.#session(start), { method: 'PUT', headers: { 'content-type': file.mime }, body: content }, 30 * WAIT_MS);
    });
  }

  /**
   * Sends a file for Google to turn into one of its own kinds. Google chooses the ID, so a repeat
   * after a lost reply makes a second one. Nothing is ever replaced.
   */
  async turnInto(as: string, file: Omit<NewFile, 'id'>, content: Blob): Promise<Found> {
    const start = await this.#ask(`${UPLOAD}?uploadType=resumable&fields=${FOUND}`, {
      method: 'POST', headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': file.mime, 'x-upload-content-length': String(content.size) },
      body: JSON.stringify({ name: file.name, mimeType: as, appProperties: { plainpage: file.kind, ...file.marks }, ...(file.parent ? { parents: [file.parent] } : {}) }),
    });
    return (await (await this.#ask(this.#session(start), { method: 'PUT', headers: { 'content-type': file.mime }, body: content }, 10 * WAIT_MS)).json()) as Found;
  }

  /** Google's own kinds have no file to fetch, so they are written out as another kind. At most 10 MB. */
  async exported(id: string, mime: string): Promise<Blob> {
    const reply = await this.#ask(`${API}/${encodeURIComponent(id)}/export?${new URLSearchParams({ mimeType: mime })}`, {}, 5 * WAIT_MS);
    try { return new Blob([await reply.arrayBuffer()], { type: mime }); } catch { throw new GoogleError('offline'); }
  }

  /** Any file this app may see. Null when it is gone. */
  async look(id: string): Promise<Found | null> {
    try { return (await (await this.#ask(`${API}/${encodeURIComponent(id)}?supportsAllDrives=true&fields=${FOUND}`)).json()) as Found; } catch (error) {
      if (error instanceof GoogleError && error.code === 'drive 404') return null;
      throw error;
    }
  }

  /** The fingerprint Drive works out for a file it holds. Null when it has none, or the file is gone or in the bin. */
  async fingerprint(id: string): Promise<string | null> {
    try {
      const { sha256Checksum, trashed } = (await (await this.#ask(`${API}/${encodeURIComponent(id)}?fields=sha256Checksum,trashed`)).json()) as { sha256Checksum?: string; trashed?: boolean };
      return trashed ? null : sha256Checksum ?? null;
    } catch (error) {
      if (error instanceof GoogleError && error.code === 'drive 404') return null;
      throw error;
    }
  }

  /** For good, without the bin. Only for temporary copies this app made. */
  async removeTemp(id: string): Promise<void> {
    const file = await this.get(id);
    if (file?.appProperties?.['plainpage'] === 'temp') await this.#ask(`${API}/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  token(): Promise<string> { return this.account.token(); }

  #session(start: Response): string {
    const to = start.headers.get('location');
    if (!to || new URL(to).origin !== 'https://www.googleapis.com') throw new GoogleError('drive upload');
    return to;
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
