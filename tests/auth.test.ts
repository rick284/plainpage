import { createHash, randomBytes } from 'node:crypto';
import { beforeEach, expect, test } from 'vitest';
import { authCallback, authStart, disconnect, SCOPES, token, type Deps, type TokenRecord } from '../netlify/lib/auth';

const ORIGIN = 'https://notes.example';
const DAY = 24 * 3600 * 1000;
let saved: Map<string, TokenRecord>;
let calls: { url: string; body: URLSearchParams }[];
let google: { sub: string; scope: string; refresh: boolean; dead: boolean };
let now: number;
let deps: Deps;

beforeEach(() => {
  saved = new Map();
  calls = [];
  google = { sub: 'owner-1', scope: SCOPES.join(' '), refresh: true, dead: false };
  now = Date.UTC(2026, 11, 28);
  deps = {
    env: {
      GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', OWNER_GOOGLE_SUB: 'owner-1',
      TOKEN_KEY: randomBytes(32).toString('base64'), SESSION_KEY: randomBytes(32).toString('base64'),
    },
    now: () => now,
    tokens: {
      get: async (k) => saved.get(k) ?? null, set: async (k, v) => { saved.set(k, v); },
      delete: async (k) => { saved.delete(k); }, keys: async () => [...saved.keys()],
    },
    fetch: (async (url: string, init: RequestInit) => {
      const body = init.body as URLSearchParams;
      calls.push({ url, body });
      if (url.endsWith('/revoke')) return new Response('{}');
      if (body.get('grant_type') === 'refresh_token') {
        return google.dead
          ? new Response('{"error":"invalid_grant"}', { status: 400 })
          : Response.json({ access_token: 'access', expires_in: 3599 });
      }
      const claims = { iss: 'https://accounts.google.com', aud: 'client', sub: google.sub, exp: now / 1000 + 3600 };
      return Response.json({
        access_token: 'access', scope: google.scope, id_token: `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`,
        ...(google.refresh ? { refresh_token: `refresh-${calls.length}` } : {}),
      });
    }) as unknown as typeof fetch,
  };
});

const cookies = (r: Response) => r.headers.getSetCookie();
const value = (r: Response, name: string) => cookies(r).find((c) => c.startsWith(`${name}=`))?.split(';')[0] ?? '';

async function signIn(session = '', change: (url: URL) => void = () => {}, from = '') {
  const start = await authStart(new Request(`${ORIGIN}/api/auth-start${from}`), deps);
  const sent = new URL(start.headers.get('location')!);
  const back = new URL(`${ORIGIN}/api/auth-callback?code=abc&state=${sent.searchParams.get('state')}`);
  change(back);
  const reply = await authCallback(new Request(back, { headers: { cookie: `${value(start, 'pp_signin')}; ${session}` } }), deps);
  return { sent, reply, session: value(reply, 'pp_session'), to: reply.headers.get('location')! };
}
const post = (cookie: string, origin = ORIGIN) =>
  new Request(`${ORIGIN}/api/token`, { method: 'POST', headers: { cookie, origin } });

test('sign-in uses PKCE and state, and keeps the refresh token sealed', async () => {
  const { sent, reply, session, to } = await signIn();
  expect(sent.searchParams.get('access_type')).toBe('offline');
  expect(sent.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/auth-callback`);
  expect(createHash('sha256').update(calls[0]!.body.get('code_verifier')!).digest('base64url')).toBe(sent.searchParams.get('code_challenge'));
  expect(to).toBe('/#/settings?signedin=1');
  expect(session).not.toBe('');
  for (const c of cookies(reply)) expect(c).toMatch(/HttpOnly; Secure; SameSite=Lax$/);
  expect(JSON.stringify([...saved])).not.toContain('refresh-');
  expect(cookies(reply).join()).not.toMatch(/refresh-|access/);
  const got = (await (await token(post(session), deps)).json()) as object;
  expect(got).toEqual({ accessToken: 'access', expiresIn: 3599, since: now });
  expect(calls.at(-1)!.body.get('refresh_token')).toBe('refresh-1');
});

test('sign-in goes back only to the app or the test page', async () => {
  expect((await signIn('', undefined, '?from=test')).to).toBe('/google.html#signedin=1');
  expect((await signIn('', undefined, '?from=//evil.example')).to).toBe('/#/settings?signedin=1');
});

test('a wrong state, or no sign-in cookie, is refused', async () => {
  expect((await signIn('', (u) => u.searchParams.set('state', 'x'))).to).toContain('error=expired');
  const bare = await authCallback(new Request(`${ORIGIN}/api/auth-callback?code=a&state=b`), deps);
  expect(bare.headers.get('location')).toContain('error=expired');
  expect(calls).toHaveLength(0);
  expect(saved.size).toBe(0);
});

test('only the owner gets in', async () => {
  google.sub = 'someone-else';
  const { to, session } = await signIn();
  expect(to).toContain('error=not-owner');
  expect([session, saved.size]).toEqual(['', 0]);
});

test('before an owner is set, the account ID is shown and nothing is kept', async () => {
  deps.env['OWNER_GOOGLE_SUB'] = '';
  const { to, session } = await signIn();
  expect(to).toContain('error=no-owner&sub=owner-1');
  expect([session, saved.size]).toEqual(['', 0]);
  expect(calls.at(-1)!.url).toMatch(/revoke$/);
});

test('missing permissions or no refresh token is reported', async () => {
  google.scope = 'openid';
  expect((await signIn()).to).toContain('error=scopes');
  google = { ...google, scope: SCOPES.join(' '), refresh: false };
  expect((await signIn()).to).toContain('error=no-refresh');
});

test('tokens need our origin and an untouched session', async () => {
  const { session } = await signIn();
  expect((await token(post(session, 'https://evil.example'), deps)).status).toBe(403);
  expect((await token(new Request(`${ORIGIN}/api/token`, { method: 'POST', headers: { cookie: session } }), deps)).status).toBe(403);
  expect((await token(post(''), deps)).status).toBe(401);
  expect((await token(post(`${session}x`), deps)).status).toBe(401);
  now += 181 * DAY;
  expect((await token(post(session), deps)).status).toBe(401);
});

test('a second device does not restart the first device\'s eight days', async () => {
  const first = await signIn();
  const began = now;
  now += 3 * DAY;
  const second = await signIn();
  expect(((await (await token(post(first.session), deps)).json()) as { since: number }).since).toBe(began);
  expect(((await (await token(post(second.session), deps)).json()) as { since: number }).since).toBe(now);
  await signIn(second.session);
  expect(saved.size).toBe(2);
});

test('an expired Google sign-in says when it began', async () => {
  const { session } = await signIn();
  google.dead = true;
  const reply = await token(post(session), deps);
  expect(reply.status).toBe(401);
  expect(await reply.json()).toEqual({ error: 'reconnect', since: now });
});

test('disconnect revokes and deletes every token', async () => {
  const { session } = await signIn();
  await signIn();
  expect((await disconnect(post(session, 'https://evil.example'), deps)).status).toBe(403);
  const reply = await disconnect(post(session), deps);
  expect(await reply.json()).toEqual({ revoked: true });
  expect(saved.size).toBe(0);
  expect((await token(post(session), deps)).status).toBe(401);
});

test('missing settings are named', async () => {
  deps.env['TOKEN_KEY'] = 'short';
  const to = (await authStart(new Request(`${ORIGIN}/api/auth-start`), deps)).headers.get('location')!;
  expect(to).toContain('error=settings&missing=TOKEN_KEY');
});

test('what Google objects to is said, but only as one plain word', async () => {
  const says = async (body: string, status: number) => { deps.fetch = (async () => new Response(body, { status })) as unknown as typeof fetch; return (await signIn()).to; };
  expect(await says('{"error":"invalid_client","error_description":"Unauthorized"}', 401)).toMatch(/error=secret$/);
  expect(await says('{"error":"redirect_uri_mismatch"}', 400)).toMatch(/error=google&why=redirect_uri_mismatch$/);
  expect(await says('{"error":"<b>odd</b>"}', 500)).toMatch(/error=google&why=status_500$/);
  expect(saved.size).toBe(0);
});
