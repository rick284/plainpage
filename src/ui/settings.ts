import { PAGES_TO_TEST, type Mark } from '../recognise/read';
import { ChevronLeft } from 'lucide';
import { BadBackup } from '../files/backup';
import { GoogleError } from '../google/client';
import type { SyncStatus } from '../sync/sync';
import { sizeText } from '../files/shelf';
import { backupName, MOST_ORIGINALS } from './backups';
import type { App } from './context';
import { choose } from './dialog';
import { button, h, iconButton } from './dom';
import { night } from '../ink/dim';
import { setDim } from './dim';
import { connect, disconnectAll, signInProblem, syncText } from './sync';

const line = (name: string, ...body: (Node | string)[]) =>
  h('div', { class: 'setting' }, h('h2', {}, name), ...body.map((b) => (typeof b === 'string' ? h('p', {}, b) : b)));
const link = (href: string, text: string) => h('li', {}, h('a', { href }, text));
const dateText = (time: number | string) => new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

function pickFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept: '.zip,application/zip' });
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

export async function settingsScreen(app: App, signIn: URLSearchParams): Promise<HTMLElement> {
  // Syncing
  const state = h('p', { role: 'status' }), problem = h('p', { role: 'alert', hidden: true }), actions = h('div', { class: 'actions' });
  const tell = (text: string | null) => { problem.textContent = text; problem.hidden = !text; };
  const doing = (work: () => Promise<string | null>) => () => { tell(null); void work().then(tell, () => tell('That did not work. Try again.')); };
  let drawn = '';
  function follow(status: SyncStatus): void {
    state.textContent = syncText(status);
    // The buttons stay put while the words change, so none moves under a finger.
    const { kind } = status;
    if (kind === drawn) return;
    drawn = kind;
    actions.replaceChildren(...(kind === 'off' ? [button('Connect Google', doing(() => connect(app)))]
      : kind === 'reconnect' ? [button('Reconnect', doing(() => connect(app)))]
        : [
          button('Sync now', doing(async () => { await app.sync.now(); return null; })),
          kind === 'gone' && button('Start a new folder', doing(async () => { await app.files.startAgain(); await app.sync.startAgain(); return null; })),
          button('Disconnect', doing(() => disconnectAll(app))),
        ].filter((b) => b !== false)));
    if (kind !== 'off') void showBackup();
  }

  // Backup
  const backup = h('p', { role: 'status' });
  async function showBackup(): Promise<void> {
    const { backedUpAt, connected } = await app.store.syncState();
    backup.textContent = backedUpAt !== null ? `Last backed up to Google Drive on ${dateText(backedUpAt)}. Made weekly, and the last eight are kept.`
      : connected ? 'None yet. One is made each week while the app is open with no note on screen.' : 'None yet. Weekly backups start once Google is connected.';
  }
  const failed = (error: unknown) => {
    backup.textContent = error instanceof BadBackup ? error.message
      : error instanceof GoogleError && error.code === 'offline' ? 'Offline. This needs a connection.' : 'That did not work. Your notes have not been changed.';
  };

  async function backUp(): Promise<void> {
    const online = (await app.store.syncState()).folders !== null && app.sync.status.kind === 'ok';
    const { count: held, bytes } = await app.backups.originals(), room = bytes <= MOST_ORIGINALS;
    const to = await choose('Back up now', [
      ...(online ? [{ label: 'To Google Drive', value: 'drive', note: 'Your PDFs and photos are there already' }] : []),
      ...(held > 0 && room ? [{ label: 'To a file, with PDFs and photos', value: 'whole', note: `About ${sizeText(bytes)} more. Needs nothing else to restore` }] : []),
      { label: held > 0 ? 'To a file, notes only' : 'To a file on this device', value: 'device', ...(held > 0 ? { note: room ? 'PDFs and photos as pictures' : `PDFs and photos as pictures. They come to ${sizeText(bytes)}, too much for one file` } : {}) },
    ]);
    if (!to) return;
    const soFar = (pages: number) => { if (pages % 10 === 0) backup.textContent = `Making a backup. ${pages} pages so far.`; };
    backup.textContent = 'Making a backup.';
    try {
      await app.saver.idle();
      if (to === 'drive') { await app.backups.toDriveNow(soFar); await showBackup(); return; }
      const address = URL.createObjectURL(await app.backups.make(to === 'whole', soFar));
      h('a', { href: address, download: `Plainpage ${backupName(new Date())}` }).click();
      setTimeout(() => URL.revokeObjectURL(address), 60_000);
      const { missing } = app.backups;
      backup.textContent = to === 'whole' && missing > 0 ? `Saved with your downloads, but without ${missing} ${missing === 1 ? 'file that is' : 'files that are'} not on this device. Connect to Google Drive and back up again to have everything.` : 'Saved with your downloads.';
    } catch (error) { failed(error); }
  }

  async function restore(): Promise<void> {
    try {
      let files: { id: string; createdTime: string }[] = [];
      if (app.sync.status.kind === 'ok') { backup.textContent = 'Looking in Google Drive.'; files = await app.backups.list().catch(() => []); await showBackup(); }
      const from = await choose<string>('Restore from', [
        ...files.map((f) => ({ label: dateText(f.createdTime), value: f.id })), { label: 'A file on this device', value: '' },
      ]);
      if (from === null) return;
      let zip: Uint8Array;
      if (from) { backup.textContent = 'Fetching the backup.'; zip = await app.backups.read(from); }
      else {
        const file = await pickFile();
        if (!file) return;
        zip = new Uint8Array(await file.arrayBuffer());
      }
      backup.textContent = 'Checking and restoring.';
      const { notebooks, pages, folder } = await app.backups.restore(zip);
      app.sync.changed();
      const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
      backup.replaceChildren(`Restored ${count(notebooks, 'note')} and ${count(pages, 'page')} into a new folder. Nothing else was changed. `,
        h('a', { href: `#/folder/${folder}` }, 'Open it'));
    } catch (error) { failed(error); }
  }

  const dimButton = button(night.on ? 'Make it bright' : 'Dim it', () => { setDim(!night.on); dimButton.textContent = night.on ? 'Make it bright' : 'Dim it'; });
  const marks = ((await app.store.getMeta('reading-test')) as Mark[] | undefined) ?? [];
  await showBackup();
  app.watch = follow;
  follow(app.sync.status);
  tell(signInProblem(signIn));

  return h('main', { class: 'settings' },
    h('header', { class: 'bar' }, iconButton(ChevronLeft, 'Back', () => app.go('')), h('h1', { class: 'title' }, 'Settings')),
    h('div', { class: 'sheet' },
      line('Syncing', state, problem, actions),
      line('Backup', backup, h('div', { class: 'actions' }, button('Back up now', () => void backUp()), button('Restore from backup', () => void restore()))),
      line('Handwriting to text', h('p', {}, 'In a note, tap More, then Convert to text. A picture of the ink goes to Anthropic only then. Nothing is read by itself.'), h('p', { class: 'detail' }, readingTest(marks))),
      line('Dim page', 'Lowers the paper for the evening, on this device only. Ink stays dark. It is also under More in a note.', h('div', { class: 'actions' }, dimButton)),
      line('Saved notes', app.persisted
        ? 'Protected. This browser will not clear your notes to make room.'
        : 'This browser may clear saved notes if space runs low. Install the app and stay synced.'),
      line('Flight mode', app.offlineReady
        ? 'Ready. The app opens with no connection.'
        : 'Not ready. Open the app once with a connection.'),
      line('Phase 0 tests', h('ul', {}, link('/ink.html', 'Ink test'), link('/google.html', 'Google test'))),
      line('Licences', h('ul', {},
        link('/licences/inter.txt', 'Inter'), link('/licences/newsreader.txt', 'Newsreader'), link('/licences/caveat.txt', 'Caveat'), link('/licences/jetbrains-mono.txt', 'JetBrains Mono'),
        link('/licences/carlito.txt', 'Carlito'), link('/licences/arimo.txt', 'Arimo'), link('/licences/tinos.txt', 'Tinos'), link('/licences/caladea.txt', 'Caladea'), link('/licences/gelasio.txt', 'Gelasio'), link('/licences/eb-garamond.txt', 'EB Garamond'), link('/licences/cousine.txt', 'Cousine'),
        link('/licences/pdfjs.txt', 'PDF.js'), link('/licences/pdf-lib.txt', 'pdf-lib'), link('/licences/mammoth.txt', 'mammoth'), link('/licences/docx.txt', 'docx'), link('/licences/readability.txt', 'Readability'), link('/licences/foxit-fonts.txt', 'Foxit fonts'), link('/licences/liberation-fonts.txt', 'Liberation fonts'), link('/licences/lucide.txt', 'Lucide icons'))),
      h('p', { class: 'detail' }, `Built ${__BUILD__}`)));
}

function readingTest(marks: readonly Mark[]): string {
  const words = marks.reduce((n, m) => n + m.words, 0), wrong = marks.reduce((n, m) => n + m.wrong, 0);
  if (marks.length === 0) return `Test: none of ${PAGES_TO_TEST} pages checked on this device yet. Convert whole pages, correct the words, and the score shows here.`;
  return `Test: ${marks.length} of ${PAGES_TO_TEST} pages checked on this device. ${Math.floor((100 * (words - wrong)) / words)}% of ${words} words were right.`;
}
