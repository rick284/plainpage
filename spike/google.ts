import {
  GoogleError, countCalendars, createTextFile, disconnect, getAccess, listEvents, listFiles, readTextFile, type Access,
} from '../src/google/client';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const FILE_NAME = 'Plainpage sign-in test';
const DAY = 24 * 3600 * 1000;

const problems: Record<string, string> = {
  settings: 'The server is missing some settings:',
  expired: 'That sign-in took too long or was opened twice. Try again.',
  refused: 'Google did not complete the sign-in. Try again and allow access.',
  google: 'Google did not answer as expected. Try again.',
  'not-owner': 'That Google account is not the owner of this app.',
  'no-refresh': 'Google did not give a lasting sign-in. This is a failed check: note it in the results.',
  scopes: 'Some permissions were left unticked. Sign in again and allow all of them.',
  reconnect: 'Google needs you to sign in again. Your notes are safe.',
  offline: 'Offline. This test needs a connection.',
};

function row(list: string, label: string, text: string): void {
  const item = document.createElement('li');
  const strong = document.createElement('strong');
  strong.textContent = label;
  item.append(strong, ` ${text}`);
  $(list).append(item);
}

const age = (since: number) =>
  `Signed in on this device since ${new Date(since).toLocaleString()}. Day ${Math.floor((Date.now() - since) / DAY) + 1}.`;

function showSignedOut(message: string): void {
  $('status').textContent = message;
  $('signin').hidden = false;
  $('run').hidden = $('disconnect').hidden = true;
}

function showSignedIn(access: Access): void {
  $('status').textContent = age(access.since);
  $('signin').hidden = true;
  $('run').hidden = $('disconnect').hidden = false;
}

function explain(error: unknown): string {
  if (!(error instanceof GoogleError)) return error instanceof Error ? error.message : 'Something went wrong.';
  const missing = Array.isArray(error.detail['missing']) ? ` ${error.detail['missing'].join(', ')}` : '';
  const since = typeof error.detail['since'] === 'number' ? ` ${age(error.detail['since'])}` : '';
  return (problems[error.code] ?? `The server had a problem (${error.code}).`) + missing + since;
}

async function run(): Promise<void> {
  $<HTMLButtonElement>('run').disabled = true;
  $('results').replaceChildren();
  $('events').replaceChildren();
  const step = async (label: string, work: () => Promise<string>) => {
    try {
      row('results', 'Works', `${label}. ${await work()}`);
    } catch (error) {
      row('results', 'Failed', `${label}. ${explain(error)}`);
    }
  };
  try {
    const access = await getAccess();
    showSignedIn(access);
    row('results', 'Works', `Get a new access token. ${age(access.since)}`);
    await step('Create and read a Drive file', async () => {
      const text = `Written by Plainpage at ${new Date().toISOString()}. Kia ora ✓`;
      const id = await createTextFile(access, `${FILE_NAME} ${new Date().toISOString().slice(0, 16)}.txt`, text);
      if ((await readTextFile(access, id)) !== text) throw new Error('The file came back different.');
      return 'It came back the same.';
    });
    await step('See test files from both devices', async () => `${(await listFiles(access, FILE_NAME)).length} found.`);
    await step('List calendars', async () => `${await countCalendars(access)} found.`);
    await step("List today's events", async () => {
      const from = new Date();
      from.setHours(0, 0, 0, 0);
      const to = new Date(from);
      to.setDate(to.getDate() + 1);
      const events = await listEvents(access, from, to);
      for (const e of events) {
        const time = e.start.dateTime
          ? new Date(e.start.dateTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : 'All day';
        row('events', time, e.summary ?? 'No title');
      }
      $('eventsBox').hidden = events.length === 0;
      return `${events.length} in your main calendar.`;
    });
  } catch (error) {
    row('results', 'Failed', `Get a new access token. ${explain(error)}`);
    if (error instanceof GoogleError && ['reconnect', 'signed-out'].includes(error.code)) showSignedOut(explain(error));
  }
  $<HTMLButtonElement>('run').disabled = false;
}

$('run').onclick = () => void run();
$('disconnect').onclick = async () => {
  if (!confirm('Disconnect Google on every device? This restarts the eight-day check.')) return;
  try {
    const { revoked } = await disconnect();
    $('results').replaceChildren();
    showSignedOut(revoked
      ? 'Disconnected.'
      : 'Disconnected here, but Google did not confirm. Remove Plainpage in your Google account too.');
  } catch (error) {
    $('status').textContent = explain(error);
  }
};

const returned = new URLSearchParams(location.hash.slice(1));
if (location.hash) history.replaceState(null, '', location.pathname);
const problem = returned.get('error');
if (problem === 'no-owner') {
  showSignedOut(`Your Google account ID is ${returned.get('sub')}. Save it in Netlify as OWNER_GOOGLE_SUB, deploy again, then sign in.`);
} else if (problem) {
  showSignedOut(`${problems[problem] ?? problems['google']} ${returned.get('missing') ?? ''}`.trim());
} else {
  getAccess().then(showSignedIn, (error: unknown) => {
    const signedOut = error instanceof GoogleError && error.code === 'signed-out';
    showSignedOut(signedOut ? 'Not signed in.' : explain(error));
  });
}
