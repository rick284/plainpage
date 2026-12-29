import { createHash } from 'node:crypto';
// A pretend Google Drive, answering the same requests the app makes. Used by the unit and browser checks.
export interface Stored { id: string; name: string; mimeType: string; parents: string[]; appProperties: Record<string, string>; createdTime: string; modifiedTime: string; trashed: boolean; bytes: Uint8Array }
export interface Asked { method: string; url: string; headers: Record<string, string>; body: Uint8Array }
export interface Answer { status: number; headers?: Record<string, string>; body?: Uint8Array | string }

const json = (body: unknown, status = 200): Answer => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const problem = (status: number, reason: string) => json({ error: { code: status, message: reason, errors: [{ reason }] } }, status);
const text = new TextDecoder(), latin = new TextDecoder('latin1');

export class FakeDrive {
  files = new Map<string, Stored>();
  #ids = new Set<string>();
  #starts = new Map<string, Record<string, unknown>>();
  #n = 0;
  #time = Date.UTC(2026, 11, 28);
  full = false;
  /** Files made, counting any that were refused as repeats. */
  made = 0;
  repeats = 0;
  /** What Google makes of a file of its own when asked to write it out. */
  writeOut: (file: Stored, mime: string) => Uint8Array | 'too-big' = () => new Uint8Array();
  deleted: Stored[] = [];

  /** In the bin itself, or inside a folder that is. */
  binned(id: string): boolean {
    const f = this.files.get(id);
    return !!f && (f.trashed || f.parents.some((p) => this.binned(p)));
  }
  live(kind: string): Stored[] { return [...this.files.values()].filter((f) => f.appProperties['plainpage'] === kind && !this.binned(f.id)); }

  #make(about: Record<string, unknown>, bytes: Uint8Array): Answer {
    if (this.full) return problem(403, 'storageQuotaExceeded');
    const own = /google-apps/.test(String(about['mimeType'])) && !/folder/.test(String(about['mimeType']));
    // Google refuses an ID made in advance for its own kinds.
    if (own && about['id']) return problem(400, 'invalid');
    const id = own ? `doc-${++this.#n}` : about['id'] as string;
    if (own) this.#ids.add(id);
    if (this.files.has(id)) { this.repeats++; return problem(409, 'fileIdInUse'); }
    if (!this.#ids.has(id)) return problem(400, 'invalid');
    const parents = (about['parents'] as string[] | undefined) ?? ['my-drive'];
    if (parents.some((p) => p !== 'my-drive' && !this.files.has(p))) return problem(404, 'notFound');
    const now = new Date(this.#time += 1000).toISOString();
    this.files.set(id, {
      id, name: about['name'] as string, mimeType: about['mimeType'] as string, parents, bytes: bytes.slice(),
      appProperties: about['appProperties'] as Record<string, string>, createdTime: now, modifiedTime: now, trashed: false,
    });
    this.made++;
    return json({ id, ...(own ? this.found(id) : {}) });
  }
  found(id: string) { const { bytes: _, appProperties: __, parents: ___, ...f } = this.files.get(id)!; return { ...f, webViewLink: `https://docs.google.com/document/d/${id}/edit` }; }

  answer({ method, url, headers, body }: Asked): Answer {
    const to = new URL(url), query = to.searchParams;
    if (headers['authorization'] !== 'Bearer access') return problem(401, 'authError');
    const out = /\/drive\/v3\/files\/([^/]+)\/export$/.exec(to.pathname)?.[1], from = out && this.files.get(out);
    if (out) {
      if (!from) return problem(404, 'notFound');
      const bytes = this.writeOut(from, query.get('mimeType')!);
      return bytes === 'too-big' ? problem(403, 'exportSizeLimitExceeded') : { status: 200, headers: { 'content-type': query.get('mimeType')! }, body: bytes };
    }
    const id = /\/drive\/v3\/files\/([^/]+)$/.exec(to.pathname)?.[1];
    if (id === 'generateIds') {
      const ids = Array.from({ length: Number(query.get('count')) }, () => `file-${++this.#n}-${'x'.repeat(20)}`);
      for (const i of ids) this.#ids.add(i);
      return json({ ids });
    }
    if (to.pathname === '/upload/drive/v3/files' && method === 'POST') {
      if (query.get('uploadType') === 'resumable') {
        const session = `s${++this.#n}`;
        this.#starts.set(session, JSON.parse(text.decode(body)) as Record<string, unknown>);
        return { status: 200, headers: { location: `${to.origin}/upload/drive/v3/files?uploadType=resumable&upload_id=${session}` } };
      }
      const raw = latin.decode(body), edge = /boundary=(.+)$/.exec(headers['content-type'] ?? '')![1]!;
      const first = raw.indexOf('\r\n\r\n') + 4, firstEnd = raw.indexOf(`\r\n--${edge}`, first);
      const second = raw.indexOf('\r\n\r\n', firstEnd) + 4, end = raw.lastIndexOf(`\r\n--${edge}--`);
      return this.#make(JSON.parse(text.decode(body.subarray(first, firstEnd))) as Record<string, unknown>, body.subarray(second, end));
    }
    if (to.pathname === '/upload/drive/v3/files' && method === 'PUT') return this.#make(this.#starts.get(query.get('upload_id')!)!, body);
    if (to.pathname === '/drive/v3/files' && method === 'POST') return this.#make(JSON.parse(text.decode(body)) as Record<string, unknown>, new Uint8Array());
    if (to.pathname === '/drive/v3/files' && method === 'GET') {
      const q = query.get('q')!;
      const match = /^appProperties has \{ key='plainpage' and value='(\w+)' \} and trashed = false(?: and modifiedTime > '([^']+)')?$/.exec(q);
      if (!match) return problem(400, 'invalid');
      const all = this.live(match[1]!).filter((f) => !match[2] || f.modifiedTime > match[2]).sort((a, b) => (a.modifiedTime < b.modifiedTime ? -1 : 1));
      // Small pages, so that following them is tested too.
      const at = Number(query.get('pageToken') ?? 0), size = 7;
      return json({ files: all.slice(at, at + size).map(({ bytes, ...f }) => ({ ...f, size: String(bytes.length) })), ...(all.length > at + size ? { nextPageToken: String(at + size) } : {}) });
    }
    const file = id && this.files.get(id);
    if (!file) return problem(404, 'notFound');
    if (method === 'DELETE') { this.files.delete(file.id); this.deleted.push(file); return { status: 204 }; }
    if (method === 'PATCH') { Object.assign(file, JSON.parse(text.decode(body)), { modifiedTime: new Date(this.#time += 1000).toISOString() }); return json({ id }); }
    if (query.get('alt') === 'media') return { status: 200, headers: { 'content-type': file.mimeType }, body: file.bytes };
    const { bytes, ...about } = file;
    return json({ ...about, sha256Checksum: createHash('sha256').update(bytes).digest('hex'), webViewLink: `https://docs.google.com/document/d/${file.id}/edit`, trashed: this.binned(file.id) });
  }
}
