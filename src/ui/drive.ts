import { DOC, DOCX, OWN, PDF_TYPE, whyNot } from '../files/office';
import type { Found } from '../google/drive';
import type { App } from './context';
import { choose } from './dialog';
import { button, h } from './dom';

const WAIT_MS = 25_000;
const SAYS: Record<string, string> = {
  settings: 'Choosing from Google Drive needs Google connected first. Go to Settings.',
  'signed-out': 'Choosing from Google Drive needs Google connected first. Go to Settings.',
  'picker-key': 'Choosing from Google Drive is not set up yet. Netlify still needs GOOGLE_PICKER_KEY.',
};
const TROUBLE = 'Google’s file chooser did not open. Check the connection and try again.';

/** Opens Google's own file chooser over the app. Only a file chosen there can be read. */
export async function fromDrive(app: App, types?: string): Promise<Found | null> {
  if (!(await app.store.syncState()).connected) { await choose(SAYS['settings']!, []); return null; }
  if (!navigator.onLine) { await choose('Offline. Choosing from Google Drive needs a connection.', []); return null; }
  const answer = await chooser(app, types);
  if (answer === null) return null;
  if (typeof answer === 'string') { await choose(SAYS[answer] ?? TROUBLE, []); return null; }
  try {
    const file = await app.drive.look(answer.id);
    if (file) return file;
    await choose('Google would not hand over that file. Try choosing it again.', []);
  } catch (error) { await choose(whyNot(error) ?? TROUBLE, []); }
  return null;
}

function chooser(app: App, types?: string): Promise<{ id: string } | string | null> {
  return new Promise((resolve) => {
    let result: { id: string } | string | null = null;
    const frame = h('iframe', { src: '/api/picker', title: 'Google Drive', allow: '' });
    const dialog = h('dialog', { 'aria-label': 'Google Drive', class: 'chooser' }, frame, h('div', { class: 'actions' }, button('Cancel', () => dialog.close())));
    const end = (value: typeof result) => { result = value; dialog.close(); };
    const timer = setTimeout(() => end('google'), WAIT_MS);
    const heard = ({ origin, source, data }: MessageEvent) => {
      if (origin !== location.origin || source !== frame.contentWindow || data?.from !== 'picker') return;
      if (data.ready) {
        app.drive.token().then((token) => { clearTimeout(timer); frame.contentWindow?.postMessage({ token, types }, location.origin); }, () => end('signed-out'));
      } else if (typeof data.error === 'string') end(data.error);
      else if (typeof data.picked?.id === 'string') end({ id: data.picked.id });
      else if (data.cancelled) end(null);
    };
    addEventListener('message', heard);
    dialog.addEventListener('close', () => { clearTimeout(timer); removeEventListener('message', heard); dialog.remove(); resolve(result); });
    document.body.append(dialog);
    dialog.showModal();
  });
}

/** A chosen file, fetched as one of the kinds the app can use. Google's own kinds are written out as pages or, for words, as Word. */
export async function fetched(app: App, file: Found, how: 'pages' | 'words'): Promise<File> {
  if (!OWN[file.mimeType]) return new File([await app.drive.read(file.id) as BlobPart], file.name, { type: file.mimeType });
  const words = how === 'words' && file.mimeType === DOC;
  return new File([await app.drive.exported(file.id, words ? DOCX : PDF_TYPE)], `${file.name}.${words ? 'docx' : 'pdf'}`);
}
