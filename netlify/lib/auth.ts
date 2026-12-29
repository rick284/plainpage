import { createHash, randomBytes } from 'node:crypto';
import { open, seal, sign, unsign } from './secrets';

/** `openid` is the one addition to the table in BUILD-SPEC 10.1: it is how we learn whose account this is. */
export const SCOPES = [
  'openid',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
];

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const SESSION_COOKIE = 'pp_session';
const FLOW_COOKIE = 'pp_signin';
const SESSION_SECONDS = 180 * 24 * 3600;
const FLOW_SECONDS = 600;

export interface TokenRecord {
  sealed: string;
  /** When Google issued this refresh token. The day 8 check counts from here. */
  since: number;
}

export interface TokenStore {
  get(key: string): Promise<TokenRecord | null>;
  set(key: string, value: TokenRecord): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

export interface Deps {
  env: Record<string, string | undefined>;
  tokens: TokenStore;
  fetch: typeof fetch;
  now(): number;
}

interface Config { clientId: string; clientSecret: string; owner: string; tokenKey: Buffer; sessionKey: Buffer }

export function readConfig(env: Deps['env']): Config | { missing: string[] } {
  const missing: string[] = [];
  const text = (name: string) => {
    const value = env[name]?.trim() ?? '';
    if (!value) missing.push(name);
    return value;
  };
  const key = (name: string) => {
    const bytes = Buffer.from(env[name]?.trim() ?? '', 'base64');
    if (bytes.length !== 32) missing.push(name);
    return bytes;
  };
  const config = {
    clientId: text('GOOGLE_CLIENT_ID'),
    clientSecret: text('GOOGLE_CLIENT_SECRET'),
    tokenKey: key('TOKEN_KEY'),
    sessionKey: key('SESSION_KEY'),
    owner: env['OWNER_GOOGLE_SUB']?.trim() ?? '',
  };
  return missing.length > 0 ? { missing } : config;
}

export const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });

function redirect(to: string, cookies: string[] = []): Response {
  const headers = new Headers({ location: to, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(null, { status: 302, headers });
}

type From = 'app' | 'test';
/** Results go in the fragment, which browsers do not send to servers or write to access logs. */
const backTo = (result: Record<string, string>, from: From) =>
  `${from === 'test' ? '/google.html#' : '/#/settings?'}${new URLSearchParams(result)}`;

const cookie = (name: string, value: string, seconds: number, path: string) =>
  `${name}=${value}; Path=${path}; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`;

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

/** Returns the session ID only when the cookie is ours, unexpired, and for the present owner. */
export function readSession(req: Request, config: Config, now: number): string | null {
  const text = unsign(config.sessionKey, readCookie(req, SESSION_COOKIE) ?? '');
  if (!text) return null;
  const { sid, sub, exp } = JSON.parse(text) as { sid: string; sub: string; exp: number };
  return exp > now && config.owner !== '' && sub === config.owner ? sid : null;
}

const callbackUrl = (req: Request) => `${new URL(req.url).origin}/api/auth-callback`;
export const sameOrigin = (req: Request) => req.headers.get('origin') === new URL(req.url).origin;
const tokenContext = (sid: string) => `refresh:${sid}`;

async function revoke(deps: Deps, token: string): Promise<boolean> {
  try {
    const reply = await deps.fetch(REVOKE_URL, { method: 'POST', body: new URLSearchParams({ token }) });
    return reply.ok;
  } catch {
    return false;
  }
}

export async function authStart(req: Request, deps: Deps): Promise<Response> {
  const config = readConfig(deps.env);
  const from: From = new URL(req.url).searchParams.get('from') === 'test' ? 'test' : 'app';
  if ('missing' in config) return redirect(backTo({ error: 'settings', missing: config.missing.join(', ') }, from));
  const state = randomBytes(24).toString('base64url');
  const verifier = randomBytes(48).toString('base64url');
  const flow = seal(config.sessionKey, JSON.stringify({ state, verifier, from, exp: deps.now() + FLOW_SECONDS * 1000 }), 'signin');
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: callbackUrl(req),
    response_type: 'code',
    scope: SCOPES.join(' '),
    state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    access_type: 'offline',
    prompt: 'consent',
  }).toString();
  return redirect(url.toString(), [cookie(FLOW_COOKIE, flow, FLOW_SECONDS, '/api')]);
}

export async function authCallback(req: Request, deps: Deps): Promise<Response> {
  const config = readConfig(deps.env);
  if ('missing' in config) return redirect(backTo({ error: 'settings', missing: config.missing.join(', ') }, 'app'));
  const endFlow = cookie(FLOW_COOKIE, '', 0, '/api');
  const query = new URL(req.url).searchParams;
  const flowText = open(config.sessionKey, readCookie(req, FLOW_COOKIE) ?? '', 'signin');
  const flow = flowText ? (JSON.parse(flowText) as { state: string; verifier: string; from: From; exp: number }) : null;
  const from = flow?.from ?? 'app';
  const fail = (result: Record<string, string>) => redirect(backTo(result, from), [endFlow]);
  if (!flow || flow.exp < deps.now() || query.get('state') !== flow.state) return fail({ error: 'expired' });
  const code = query.get('code');
  if (!code) return fail({ error: 'refused' });

  let reply: Response;
  try {
    reply = await deps.fetch(TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code', code, code_verifier: flow.verifier,
        client_id: config.clientId, client_secret: config.clientSecret, redirect_uri: callbackUrl(req),
      }),
    });
  } catch {
    return fail({ error: 'google' });
  }
  if (!reply.ok) {
    // Google's reason is a fixed word, never anything secret. Only that word is passed on.
    const { error } = (await reply.json().catch(() => ({}))) as { error?: unknown };
    const why = typeof error === 'string' && /^[a-z_]{1,40}$/.test(error) ? error : `status_${reply.status}`;
    return fail(why === 'invalid_client' ? { error: 'secret' } : { error: 'google', why });
  }
  const tokens = (await reply.json()) as { refresh_token?: string; id_token?: string; access_token?: string; scope?: string };

  const sub = readSub(tokens.id_token, config.clientId, deps.now());
  const refused = async (result: Record<string, string>) => {
    const token = tokens.refresh_token ?? tokens.access_token;
    if (token) await revoke(deps, token);
    return fail(result);
  };
  if (!sub) return refused({ error: 'google' });
  // First set-up: the visitor is shown their own account ID, and nothing is kept.
  if (!config.owner) return refused({ error: 'no-owner', sub });
  if (sub !== config.owner) return fail({ error: 'not-owner' });
  if (!tokens.refresh_token) return fail({ error: 'no-refresh' });
  const granted = new Set((tokens.scope ?? '').split(' '));
  if (SCOPES.some((scope) => !granted.has(scope))) return fail({ error: 'scopes' });

  // Each device keeps its own token, so signing in on one does not restart the other's eight days.
  const previous = readSession(req, config, deps.now());
  const sid = randomBytes(24).toString('base64url');
  await deps.tokens.set(sid, { sealed: seal(config.tokenKey, tokens.refresh_token, tokenContext(sid)), since: deps.now() });
  if (previous) await deps.tokens.delete(previous);
  const session = sign(config.sessionKey, JSON.stringify({ sid, sub, exp: deps.now() + SESSION_SECONDS * 1000 }));
  return redirect(backTo({ signedin: '1' }, from), [endFlow, cookie(SESSION_COOKIE, session, SESSION_SECONDS, '/')]);
}

/**
 * The ID token comes straight from Google's token endpoint over TLS, so OpenID Connect
 * (Core 3.1.3.7) allows its signature to go unchecked. Its claims are still checked.
 */
function readSub(idToken: string | undefined, clientId: string, now: number): string | null {
  try {
    const claims = JSON.parse(Buffer.from(idToken!.split('.')[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;
    const issuer = claims['iss'] === 'https://accounts.google.com' || claims['iss'] === 'accounts.google.com';
    const live = typeof claims['exp'] === 'number' && claims['exp'] * 1000 > now;
    return issuer && live && claims['aud'] === clientId && typeof claims['sub'] === 'string' ? claims['sub'] : null;
  } catch {
    return null;
  }
}

export async function token(req: Request, deps: Deps): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'method' });
  if (!sameOrigin(req)) return json(403, { error: 'origin' });
  const config = readConfig(deps.env);
  if ('missing' in config) return json(503, { error: 'settings', missing: config.missing });
  const sid = readSession(req, config, deps.now());
  const record = sid ? await deps.tokens.get(sid) : null;
  if (!sid || !record) return json(401, { error: 'signed-out' });
  const refreshToken = open(config.tokenKey, record.sealed, tokenContext(sid));
  if (!refreshToken) return json(401, { error: 'signed-out' });

  let reply: Response;
  try {
    reply = await deps.fetch(TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'refresh_token', refresh_token: refreshToken,
        client_id: config.clientId, client_secret: config.clientSecret,
      }),
    });
  } catch {
    return json(502, { error: 'google' });
  }
  const body = (await reply.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (body.error === 'invalid_grant') return json(401, { error: 'reconnect', since: record.since });
  if (!reply.ok || !body.access_token) return json(502, { error: 'google' });
  return json(200, { accessToken: body.access_token, expiresIn: body.expires_in, since: record.since });
}

export async function disconnect(req: Request, deps: Deps): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'method' });
  if (!sameOrigin(req)) return json(403, { error: 'origin' });
  const config = readConfig(deps.env);
  if ('missing' in config) return json(503, { error: 'settings', missing: config.missing });
  if (!readSession(req, config, deps.now())) return json(401, { error: 'signed-out' });
  // Google withdraws access for the whole app at once, so every device's token goes.
  let revoked = false;
  for (const key of await deps.tokens.keys()) {
    const record = await deps.tokens.get(key);
    const refreshToken = record && open(config.tokenKey, record.sealed, tokenContext(key));
    if (refreshToken && (await revoke(deps, refreshToken))) revoked = true;
    await deps.tokens.delete(key);
  }
  return json(200, { revoked }, { 'set-cookie': cookie(SESSION_COOKIE, '', 0, '/') });
}
