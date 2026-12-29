import { createServer, type RequestListener, type Server } from 'node:http';
import { lookup } from 'node:dns';
import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { afterEach, expect, test, vi } from 'vitest';
import { Blocked, fetchPage, isPublic, webGet, type Rules } from '../netlify/lib/fetchPage';
import { sign } from '../netlify/lib/secrets';

let server: Server | null = null;
afterEach(() => { server?.closeAllConnections(); server?.close(); server = null; });
const serve = (on: RequestListener) => new Promise<string>((resolve) => { server = createServer(on).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server!.address() as { port: number }).port}`)); });
/** Lets the test's own server through, and nothing else on a private network. */
const near: Rules = { isAllowed: (a) => a === '127.0.0.1' || isPublic(a), lookup, anyPort: true };

test('only addresses on the open internet count', () => {
  for (const a of ['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '2606:4700::1111', '2a00:1450:4001::1']) expect(isPublic(a), a).toBe(true);
  for (const a of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.100.100.200', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fe80::1', 'fd00::1', 'fd00:ec2::254', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', '2002:7f00:1::', '2001::1', 'nonsense', '']) expect(isPublic(a), a).toBe(false);
});

test('addresses that lead inside are refused before anything is sent', async () => {
  for (const a of ['http://127.0.0.1/', 'http://localhost/', 'http://2130706433/', 'http://0x7f.1/', 'http://0177.0.0.1/', 'http://[::1]/', 'http://[::ffff:169.254.169.254]/', 'http://169.254.169.254/latest', 'file:///etc/passwd', 'ftp://example.com/', 'http://me:pass@example.com/', 'http://example.com:8080/', 'nonsense'])
    await expect(webGet(a), a).rejects.toBeInstanceOf(Blocked);
  // A public name that points inside, or at both.
  for (const list of [[{ address: '10.0.0.1', family: 4 }], [{ address: '8.8.8.8', family: 4 }, { address: '127.0.0.1', family: 4 }]]) {
    const rules = { isAllowed: isPublic, lookup: ((_: string, __: unknown, done: (e: null, a: unknown) => void) => done(null, list)) as unknown as typeof lookup };
    await expect(webGet('http://trap.example/', rules)).rejects.toBeInstanceOf(Blocked);
  }
});

test('each redirect is checked again, and five are the most', async () => {
  let asked = 0;
  const at = await serve((req, res) => {
    asked++;
    const n = Number(req.url!.slice(1));
    if (req.url === '/inside') res.writeHead(302, { location: 'http://169.254.169.254/' }).end();
    else if (n > 0) res.writeHead(302, { location: `/${n - 1}` }).end();
    else res.writeHead(200, { 'content-type': 'text/html' }).end('done');
  });
  await expect(webGet(`${at}/inside`, near)).rejects.toBeInstanceOf(Blocked);
  expect(new TextDecoder().decode((await webGet(`${at}/5`, near)).bytes)).toBe('done');
  asked = 0;
  await expect(webGet(`${at}/6`, near)).rejects.toThrow('redirects');
  expect(asked).toBe(6);
});

test('more than 10 MB is refused, also when it is packed small', async () => {
  const big = Buffer.alloc(11 * 1024 * 1024);
  const at = await serve((req, res) => (req.url === '/packed' ? res.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync(big)) : req.url === '/said' ? res.writeHead(200, { 'content-length': big.length }).end(big) : res.writeHead(200).end(big)));
  for (const path of ['/packed', '/said', '/unsaid']) await expect(webGet(at + path, near), path).rejects.toThrow();
});

test('only the signed-in owner can fetch, from this site, and it never comes back as a page', async () => {
  const key = randomBytes(32), now = Date.UTC(2026, 11, 29), get = vi.fn(async () => ({ status: 200, url: 'https://example.com/a', type: 'text/html', bytes: new TextEncoder().encode('<script>x</script>') }));
  const deps = { now: () => now, get, env: { GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 's', OWNER_GOOGLE_SUB: 'me', TOKEN_KEY: key.toString('base64'), SESSION_KEY: key.toString('base64') } };
  const ask = (sub: string | null, origin = 'https://notes.example', body: unknown = { url: 'https://example.com/a' }) => fetchPage(new Request('https://notes.example/api/fetch-page', {
    method: 'POST', body: JSON.stringify(body), headers: { origin, ...(sub ? { cookie: `pp_session=${sign(key, JSON.stringify({ sid: 'a', sub, exp: now + 1000 }))}` } : {}) } }), deps);
  expect((await ask(null)).status).toBe(401);
  expect((await ask('someone')).status).toBe(401);
  expect((await ask('me', 'https://evil.example')).status).toBe(403);
  expect((await ask('me', undefined, { url: 5 })).status).toBe(400);
  expect(get).not.toHaveBeenCalled();
  const good = await ask('me');
  expect(good.headers.get('content-type')).toBe('application/octet-stream');
  expect(good.headers.get('x-page-url')).toBe('https://example.com/a');
  expect(await good.text()).toContain('script');
});
