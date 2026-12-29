import { disconnect, getAccess, GoogleError } from '../google/client';
import type { SyncStatus } from '../sync/sync';
import type { App } from './context';
import { choose } from './dialog';

function ago(time: number): string {
  const minutes = Math.floor((Date.now() - time) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
const waitingText = (n: number) => `${n} ${n === 1 ? 'change' : 'changes'} waiting`;

/** The one plain line in the menu. */
export function syncLine({ kind, waiting, at }: SyncStatus): string {
  if (kind === 'off') return 'Syncing is off';
  if (kind === 'reconnect') return 'Reconnect Google';
  if (kind === 'offline') return waiting > 0 ? `Offline, ${waitingText(waiting)}` : 'Offline';
  if (kind !== 'ok') return 'Syncing needs a look';
  if (waiting > 0) return waitingText(waiting);
  return at === null ? 'Not synced yet' : `Synced ${ago(at)}`;
}

/** The full story, for Settings. */
export function syncText({ kind, waiting, at }: SyncStatus): string {
  const left = waiting > 0 ? ` ${waitingText(waiting)}.` : '';
  switch (kind) {
    case 'off': return 'Off. Notes are saved on this device only.';
    case 'ok': return waiting > 0 ? `${waitingText(waiting)}.` : at === null ? 'Not synced yet.' : `Synced ${ago(at)}.`;
    case 'offline': return `Offline. Your notes are saved on this device.${left}`;
    case 'reconnect': return `Google needs you to sign in again. Your notes are safe.${left}`;
    case 'setup': return 'Google has not been set up on the server yet. Your notes are saved on this device.';
    case 'full': return `Google Drive is full. Your notes are saved on this device.${left}`;
    case 'gone': return 'The Plainpage folder in Google Drive was deleted. Your notes are safe on this device. Restore the folder from the bin in Drive, or start a new one here.';
    case 'update': return 'Your other device has a newer version of Plainpage. Close this one fully, then open it again.';
    case 'gap': return `Some changes from your other device have not arrived. Trying again.${left}`;
    case 'trouble': return `Syncing is not working. Your notes are saved on this device. Trying again.${left}`;
  }
}

/** True when nothing will get better until the person does something. */
export const needsPerson = ({ kind }: SyncStatus) => ['reconnect', 'full', 'gone', 'update'].includes(kind);

const PROBLEMS: Record<string, string> = {
  settings: 'Google has not been set up on the server yet. These settings are missing:',
  expired: 'That sign-in took too long or was opened twice. Try again.',
  refused: 'Google did not complete the sign-in. Try again and allow access.',
  google: 'Google did not answer as expected. Try again.',
  secret: 'Google does not accept the client secret. Copy it again from Google into GOOGLE_CLIENT_SECRET in Netlify, deploy again, then connect.',
  'not-owner': 'That Google account is not the owner of this app.',
  'no-refresh': 'Google did not give a lasting sign-in. Try again.',
  scopes: 'Some permissions were left unticked. Sign in again and allow all of them.',
  offline: 'Offline. Connecting to Google needs a connection.',
};

/** What to say after coming back from Google's sign-in page. Null when it worked. */
export function signInProblem(result: URLSearchParams): string | null {
  const error = result.get('error');
  if (!error) return null;
  if (error === 'no-owner') return `Your Google account ID is ${result.get('sub')}. Save it in Netlify as OWNER_GOOGLE_SUB, deploy again, then connect.`;
  return `${PROBLEMS[error] ?? PROBLEMS['google']!} ${result.get('missing') ?? ''}`.trim() + (result.get('why') ? ` (${result.get('why')})` : '');
}

/** Uses the sign-in this device already has, or goes to Google for one. Returns a problem to show, if any. */
export async function connect(app: App): Promise<string | null> {
  await app.saver.idle();
  try {
    await getAccess();
  } catch (error) {
    const code = error instanceof GoogleError ? error.code : '';
    if (code === 'signed-out' || code === 'reconnect') { location.href = '/api/auth-start'; return null; }
    const missing = error instanceof GoogleError && Array.isArray(error.detail['missing']) ? ` ${error.detail['missing'].join(', ')}` : '';
    return (PROBLEMS[code] ?? 'The server did not answer. Try again.') + missing;
  }
  await app.sync.connect();
  void app.calendar.refresh();
  return null;
}

export async function disconnectAll(app: App): Promise<string | null> {
  const sure = await choose('Disconnect Google on both devices? Your notes stay on each device.', [{ label: 'Disconnect', value: true }]);
  if (!sure) return null;
  try {
    const { revoked } = await disconnect();
    await app.sync.disconnect();
    await app.calendar.forget();
    return revoked ? null : 'Disconnected here, but Google did not confirm. Remove Plainpage in your Google account too.';
  } catch (error) {
    if (error instanceof GoogleError && error.code === 'signed-out') { await app.sync.disconnect(); await app.calendar.forget(); return null; }
    return error instanceof GoogleError && error.code === 'offline' ? 'Offline. Disconnecting needs a connection.' : 'The server did not answer. Try again.';
  }
}
