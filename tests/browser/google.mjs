// A pretend Google for one browser: Drive, Docs and the sign-in functions. It says nothing about the real one.
import { url } from './harness.mjs';

const CORS = { 'access-control-allow-origin': url, 'access-control-expose-headers': 'location', 'access-control-allow-headers': '*, authorization', 'access-control-allow-methods': '*, PATCH, PUT, DELETE' };
export async function pretendGoogle(context, cloud, state = { online: true, signedIn: false, chosen: null }) {
  const give = (route, reply) => route.fulfill({ status: reply.status, headers: { ...reply.headers, ...CORS }, body: typeof reply.body === 'string' ? reply.body : Buffer.from(reply.body ?? []) });
  for (const host of ['www', 'docs']) {
    await context.route(`https://${host}.googleapis.com/**`, async (route) => {
      if (!state.online) return route.abort();
      const r = route.request();
      if (r.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS });
      const asked = { method: r.method(), url: r.url(), headers: await r.allHeaders(), body: new Uint8Array(r.postDataBuffer() ?? []) };
      return give(route, host === 'docs' ? state.docs.answer(asked) : cloud.answer(asked));
    });
  }
  await context.route('**/api/token', (route) => (!state.online ? route.abort() : state.signedIn
    ? route.fulfill({ json: { accessToken: 'access', expiresIn: 3600, since: 0 } }) : route.fulfill({ status: 401, json: { error: 'signed-out' } })));
  await context.route('**/api/auth-start', (route) => { state.signedIn = true; return route.fulfill({ status: 302, headers: { location: '/#/settings?signedin=1' } }); });
  // Stands in for Google's chooser: it picks the moment it is given the token.
  await context.route('**/api/picker', (route) => route.fulfill({ contentType: 'text/html', body: `<script>
    addEventListener('message', (e) => parent.postMessage({ from: 'picker', ...(e.data.token === 'access' ? ${JSON.stringify(state.chosen ? { picked: { id: state.chosen } } : { cancelled: true })} : { error: 'google' }) }, location.origin));
    parent.postMessage({ from: 'picker', ready: true }, location.origin);</script>` }));
  return state;
}
