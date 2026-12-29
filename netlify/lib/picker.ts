import { randomBytes } from 'node:crypto';
import { readConfig, readSession, type Deps } from './auth';

/**
 * Google's own file chooser, in a page by itself. It needs Google's scripts, which the app's own page
 * must never load, so it is a frame with rules of its own. The app sends it an access token once it is ready.
 */
export function pickerPage(req: Request, deps: Deps): Response {
  const nonce = randomBytes(18).toString('base64');
  const page = (status: number, script: string, google = false) => new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>Google Drive</title><body><script nonce="${nonce}">${script}</script>${google ? `<script nonce="${nonce}" src="https://apis.google.com/js/api.js"></script><script nonce="${nonce}">begin()</script>` : ''}</body></html>`, {
      status,
      headers: {
        'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'strict-origin', 'x-content-type-options': 'nosniff',
        'content-security-policy': google
          ? `default-src 'none'; script-src 'nonce-${nonce}' https://apis.google.com https://www.gstatic.com; style-src 'unsafe-inline' https://www.gstatic.com https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src https: data:; connect-src https://apis.google.com https://*.googleapis.com; frame-src https://docs.google.com https://accounts.google.com https://content.googleapis.com; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`
          : `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
      },
    });
  const problem = (status: number, code: string, missing: string[] = []) => page(status, `parent.postMessage(${inScript({ from: 'picker', error: code, missing })}, location.origin)`);
  if (req.method !== 'GET') return problem(405, 'method');
  const config = readConfig(deps.env);
  if ('missing' in config) return problem(503, 'settings', config.missing);
  if (!readSession(req, config, deps.now())) return problem(401, 'signed-out');
  const key = deps.env['GOOGLE_PICKER_KEY']?.trim() ?? '';
  if (!key) return problem(503, 'picker-key', ['GOOGLE_PICKER_KEY']);
  // The number a client ID begins with is the project's. Without it, a chosen file would not be opened to this app.
  return page(200, SCRIPT.replace('SETTINGS', () => inScript({ key, app: config.clientId.split('-')[0] })), true);
}

const inScript = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, '');

const SCRIPT = `
const S = SETTINGS, tell = (m) => parent.postMessage({ from: 'picker', ...m }, location.origin);
function begin() {
  if (!window.gapi) return tell({ error: 'google' });
  gapi.load('picker', { callback: () => tell({ ready: true }), onerror: () => tell({ error: 'google' }) });
}
addEventListener('message', ({ origin, source, data }) => {
  if (origin !== location.origin || source !== parent || typeof data?.token !== 'string') return;
  const P = google.picker, view = (kind) => { const v = new P.DocsView(kind); if (data.types) v.setMimeTypes(data.types); return v; };
  new P.PickerBuilder().setDeveloperKey(S.key).setAppId(S.app).setOAuthToken(data.token).setOrigin(location.origin)
    .addView(view().setIncludeFolders(true).setOwnedByMe(true)).addView(view().setOwnedByMe(false))
    .setSize(innerWidth, innerHeight)
    .setCallback((r) => {
      if (r.action === P.Action.PICKED) { const d = r.docs[0]; tell({ picked: { id: d.id, name: d.name, mimeType: d.mimeType } }); }
      else if (r.action === P.Action.CANCEL) tell({ cancelled: true });
      else if (r.action === 'error') tell({ error: 'google' });
    }).build().setVisible(true);
});`;
