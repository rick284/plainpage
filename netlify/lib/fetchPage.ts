import { lookup as dnsLookup } from 'node:dns';
import { request as http, type IncomingMessage } from 'node:http';
import { request as https } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { json, readConfig, readSession, sameOrigin, type Deps } from './auth';

const MOST_BYTES = 10 * 1024 * 1024, MOST_REDIRECTS = 5, MOST_MS = 15_000;

const closed = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) closed.addSubnet(address, bits, 'ipv4');
// Among the public ones, these wrap or stand for other addresses, or are only for examples.
for (const [address, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) closed.addSubnet(address, bits, 'ipv6');
const open6 = new BlockList();
open6.addSubnet('2000::', 3, 'ipv6');

/** Whether an address is on the open internet: not this machine, a private network, or a cloud's own services. */
export function isPublic(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) return !closed.check(address, 'ipv4');
  return kind === 6 && open6.check(address, 'ipv6') && !closed.check(address, 'ipv6');
}

export class Blocked extends Error {}
class TooBig extends Error {}

export interface Rules { isAllowed(address: string): boolean; lookup: typeof dnsLookup; anyPort?: boolean }
const LIVE: Rules = { isAllowed: isPublic, lookup: dnsLookup };

function check(address: string, rules: Rules): URL {
  const url = URL.parse(address);
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password || (url.port && !rules.anyPort)) throw new Blocked();
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // A name is checked when it is looked up. A number is never looked up, so it is checked here.
  if (isIP(host) && !rules.isAllowed(host)) throw new Blocked();
  url.hash = '';
  return url;
}

function ask(url: URL, rules: Rules, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? https : http)(url, {
      signal, agent: false,
      headers: { 'user-agent': 'Mozilla/5.0 (compatible)', accept: 'text/html,application/xhtml+xml,application/pdf,image/*;q=0.9,*/*;q=0.5', 'accept-encoding': 'gzip, br' },
      // The connection goes to the very address checked here, so a second lookup cannot give another.
      lookup: (host, options, done) => rules.lookup(host, { ...options, all: true }, (error, found) => {
        if (error) { done(error, ''); return; }
        const list = found as unknown as { address: string; family: number }[];
        if (list.length === 0 || !list.every((a) => rules.isAllowed(a.address))) { done(new Blocked(), ''); return; }
        if (options.all) (done as unknown as (e: null, a: typeof list) => void)(null, list); else done(null, list[0]!.address, list[0]!.family);
      }),
    }, resolve);
    request.on('error', reject);
    request.end();
  });
}

/** Fetches something from the open web, checking the address again at every step. Nothing in it is run. */
export async function webGet(address: string, rules: Rules = LIVE): Promise<{ status: number; url: string; type: string; bytes: Uint8Array }> {
  const signal = AbortSignal.timeout(MOST_MS);
  let url = check(address, rules);
  for (let steps = 0; ; steps++) {
    const reply = await ask(url, rules, signal), status = reply.statusCode ?? 0, to = reply.headers.location;
    if (status >= 300 && status < 400 && to) {
      reply.destroy();
      if (steps === MOST_REDIRECTS) throw new Error('Too many redirects');
      const next = URL.parse(to, url);
      if (!next) throw new Blocked();
      url = check(next.href, rules);
      continue;
    }
    if (Number(reply.headers['content-length']) > MOST_BYTES) { reply.destroy(); throw new TooBig(); }
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of reply as AsyncIterable<Buffer>) {
      size += part.length;
      if (size > MOST_BYTES) { reply.destroy(); throw new TooBig(); }
      parts.push(part);
    }
    return { status, url: url.href, type: reply.headers['content-type'] ?? '', bytes: unpacked(Buffer.concat(parts), reply.headers['content-encoding'] ?? '') };
  }
}

function unpacked(bytes: Buffer, how: string): Uint8Array {
  const most = { maxOutputLength: MOST_BYTES };
  try {
    if (/^(x-)?gzip$/i.test(how)) return gunzipSync(bytes, most);
    if (/^br$/i.test(how)) return brotliDecompressSync(bytes, most);
    if (/^deflate$/i.test(how)) return inflateSync(bytes, most);
  } catch (error) {
    if ((error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw new TooBig();
    throw error;
  }
  return bytes;
}

/** Fetches a web page, or a picture in one, for the signed-in owner. No address is ever logged. */
export async function fetchPage(req: Request, deps: Pick<Deps, 'env' | 'now'> & { get?: typeof webGet }): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'method' });
  if (!sameOrigin(req)) return json(403, { error: 'origin' });
  const config = readConfig(deps.env);
  if ('missing' in config) return json(503, { error: 'settings', missing: config.missing });
  if (!readSession(req, config, deps.now())) return json(401, { error: 'signed-out' });
  const { url } = await req.json().catch(() => ({})) as { url?: unknown };
  if (typeof url !== 'string' || url.length > 4000) return json(400, { error: 'request' });
  try {
    const got = await (deps.get ?? webGet)(url);
    if (got.status < 200 || got.status >= 300) return json(502, { error: 'refused' });
    // Sent back as plain bytes, so a browser could never take it for a page of this site.
    return new Response(new Blob([got.bytes as BlobPart]).stream(), { headers: {
      'content-type': 'application/octet-stream', 'x-content-type-options': 'nosniff', 'content-disposition': 'attachment', 'cache-control': 'no-store',
      'x-page-url': got.url, 'x-page-type': got.type.replace(/[^\x20-\x7e]/g, '').slice(0, 200),
    } });
  } catch (error) {
    if (error instanceof Blocked) return json(400, { error: 'address' });
    if (error instanceof TooBig) return json(413, { error: 'large' });
    return json(502, { error: 'unreachable' });
  }
}
