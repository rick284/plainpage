import { randomBytes } from 'node:crypto';
import { beforeEach, expect, test, vi } from 'vitest';
import { authCallback, authStart, SCOPES, type TokenRecord } from '../netlify/lib/auth';
import { recognise, type Purse, type ReadDeps } from '../netlify/lib/recognise';

const ORIGIN = 'https://notes.example', MONTH = '2026-12';
let spent: Map<string, number>, asked: { url: string; body: Record<string, unknown>; key: string | null }[];
let answer: () => Response | Promise<Response>, env: Record<string, string>, cookie: string, deps: ReadDeps;
const purse: Purse = {
  async add(month, amount, most) {
    const next = Math.max(0, (spent.get(month) ?? 0) + amount);
    if (next > most) return false;
    spent.set(month, next);
    return true;
  },
};
const message = (text: string, more: object = {}) => Response.json({
  id: 'm', type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', content: [{ type: 'text', text }],
  stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 3000, output_tokens: 200 }, ...more,
});
const ask = (body: unknown = { pictures: ['/9j/AAAA'] }, headers: Record<string, string> = {}) => recognise(new Request(`${ORIGIN}/api/recognise`, {
  method: 'POST', headers: { origin: ORIGIN, cookie, 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body),
}), deps);
const failed = async (r: Response) => [r.status, ((await r.json()) as { error: string }).error];

beforeEach(async () => {
  spent = new Map();
  asked = [];
  answer = () => message('{"lines":["Milk","- eggs[?]"]}');
  env = {
    GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', OWNER_GOOGLE_SUB: 'owner-1', ANTHROPIC_API_KEY: 'key-for-tests', MONTHLY_CAP_USD: '5',
    TOKEN_KEY: randomBytes(32).toString('base64'), SESSION_KEY: randomBytes(32).toString('base64'),
  };
  const now = () => Date.UTC(2026, 11, 28), saved = new Map<string, TokenRecord>();
  const claims = { iss: 'https://accounts.google.com', aud: 'client', sub: 'owner-1', exp: now() / 1000 + 3600 };
  const auth = {
    env, now,
    tokens: { get: async (k: string) => saved.get(k) ?? null, set: async (k: string, v: TokenRecord) => { saved.set(k, v); }, delete: async (k: string) => { saved.delete(k); }, keys: async () => [...saved.keys()] },
    fetch: (async () => Response.json({ access_token: 'a', refresh_token: 'r', scope: SCOPES.join(' '), id_token: `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s` })) as unknown as typeof fetch,
  };
  const jar = (r: Response) => r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const start = await authStart(new Request(`${ORIGIN}/api/auth-start`), auth);
  const state = new URL(start.headers.get('location')!).searchParams.get('state');
  cookie = jar(await authCallback(new Request(`${ORIGIN}/api/auth-callback?code=c&state=${state}`, { headers: { cookie: jar(start) } }), auth));
  deps = {
    env, now, purse,
    fetch: (async (url: string, init: RequestInit) => {
      asked.push({ url: String(url), body: JSON.parse(String(init.body)), key: new Headers(init.headers).get('authorization') });
      return answer();
    }) as unknown as typeof fetch,
  };
});

test('reads pictures, and only what it cost stays spent', async () => {
  const r = await ask();
  expect(await r.json()).toEqual({ text: 'Milk\n- eggs[?]', model: 'claude-sonnet-5-6' });
  expect(asked[0]).toMatchObject({ key: 'Bearer key-for-tests', body: { model: 'claude-sonnet-5-6' } });
  expect(new URL(asked[0]!.url).origin).toBe('https://api.anthropic.com');
  expect(spent.get(MONTH)).toBe(3000 * 2 + 200 * 10);
});

test('only the signed-in owner, from this site, can spend anything', async () => {
  expect(await failed(await ask(undefined, { cookie: '' }))).toEqual([401, 'signed-out']);
  expect(await failed(await ask(undefined, { origin: 'https://evil.example' }))).toEqual([403, 'origin']);
  expect(asked).toEqual([]);
  expect(spent.size).toBe(0);
});

test('without a key or a cap it stays off and says which is missing', async () => {
  env['ANTHROPIC_API_KEY'] = '';
  env['MONTHLY_CAP_USD'] = 'lots';
  expect(await (await ask()).json()).toEqual({ error: 'reading-settings', missing: ['ANTHROPIC_API_KEY', 'MONTHLY_CAP_USD'] });
  expect(asked).toEqual([]);
});

test('the cap is never passed, even by readings under way together', async () => {
  env['MONTHLY_CAP_USD'] = '0.4';
  const all = await Promise.all([ask(), ask(), ask(), ask()]);
  expect(all.map((r) => r.status).sort()).toEqual([200, 200, 402, 402]);
  expect(asked.length).toBe(2);
  spent.set(MONTH, 390_000);
  expect(await failed(await ask())).toEqual([402, 'cap']);
});

test('a page that is declined, cut short or garbled gives no words, and is paid for', async () => {
  answer = () => message('', { stop_reason: 'refusal', content: [] });
  expect(await failed(await ask())).toEqual([422, 'declined']);
  answer = () => message('{"lines":["half', { stop_reason: 'max_tokens' });
  expect(await failed(await ask())).toEqual([422, 'long']);
  answer = () => message('{"lines":[1]}');
  expect(await failed(await ask())).toEqual([502, 'reader']);
  answer = () => message('{"lines":["x"]}', { stop_reason: 'schema_enforcement_failed' });
  expect(await failed(await ask())).toEqual([502, 'reader']);
  expect(spent.get(MONTH)).toBe(4 * 8000);
});

test('refused before it began costs nothing, but a lost answer stays counted', async () => {
  const no = (status: number, type: string) => () => Response.json({ type: 'error', error: { type, message: 'no' } }, { status });
  answer = no(401, 'authentication_error');
  expect(await failed(await ask())).toEqual([503, 'key']);
  answer = no(429, 'rate_limit_error');
  expect(await failed(await ask())).toEqual([503, 'busy']);
  expect(spent.get(MONTH)).toBe(0);
  answer = () => { throw new TypeError('lost'); };
  expect(await failed(await ask())).toEqual([502, 'reader']);
  expect(spent.get(MONTH)).toBeGreaterThan(100_000);
});

test('odd requests are refused, and nothing is ever logged', async () => {
  const logs = (['log', 'warn', 'error', 'info', 'debug'] as const).map((k) => vi.spyOn(console, k));
  for (const body of ['no', {}, { pictures: [] }, { pictures: Array(9).fill('AAAA') }, { pictures: ['data:image/png;base64,AA'] }, { pictures: [4] }]) {
    expect(await failed(await ask(body))).toEqual([400, 'request']);
  }
  expect((await ask('x'.repeat(5_500_001))).status).toBe(413);
  await ask();
  answer = () => new Response('broken', { status: 500 });
  await ask();
  for (const l of logs) { expect(l).not.toHaveBeenCalled(); l.mockRestore(); }
});
