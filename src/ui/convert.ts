import type { Drawn } from '../ink/drawn';
import type { Page } from '../model/types';
import { marked, picturesOf, ReadError, readPictures, versionOf, type Heard, type Mark } from '../recognise/read';
import { draftsFrom, numbered } from '../text/blocks';
import { recall, remember, type App } from './context';
import { choose, show } from './dialog';
import { button, h } from './dom';
import { picture } from './selection';
import type { DocumentSession } from './session';

const SAYS: Record<string, string> = {
  offline: 'Offline. Reading handwriting needs a connection.',
  settings: 'Reading handwriting needs Google connected first. Go to Settings.',
  'signed-out': 'Reading handwriting needs Google connected first. Go to Settings.',
  key: 'The Claude API key was not accepted. Check it in Netlify.',
  cap: 'This month’s spending cap for reading handwriting has been reached. It starts again next month.',
  busy: 'The reading service is busy. Try again in a minute.',
  slow: 'That took too long. Circle part of the page and try that.',
  long: 'There is too much on this page to read at once. Circle part of it and try that.',
  large: 'There is too much on this page to read at once. Circle part of it and try that.',
  declined: 'The reading service would not read this page.',
};
const reason = (error: unknown) => {
  if (!(error instanceof ReadError)) return 'That did not work. Nothing has been changed.';
  if (error.code === 'reading-settings') return `Reading handwriting is not set up yet. Netlify still needs ${error.missing.join(' and ')}.`;
  return SAYS[error.code] ?? 'The reading service did not answer properly. Nothing has been changed.';
};

export interface ConvertJob { app: App; session: DocumentSession; page: Page; ink: Drawn[]; whole: boolean; say(text: string): void }

/** Handwriting to text: asks, reads, then shows the words beside the ink to be checked. The ink always stays unless told otherwise. */
export async function convert({ app, session, page, ink, whole, say }: ConvertJob): Promise<void> {
  if (ink.length === 0) { say('There is no handwriting here to read.'); return; }
  if (!recall('convert', false)) {
    const go = await choose('To read your handwriting, a picture of it is sent to Anthropic, who run Claude. Typed words are not sent. It costs a little each time, up to the cap you set. This happens only when you ask.',
      [{ label: 'Go on', value: true }]);
    if (!go) return;
    remember('convert', true);
  }
  let heard: Heard, pictures: HTMLCanvasElement[];
  try {
    const made = await picturesOf(ink, page.layers, picture);
    pictures = made.map((p) => p.canvas);
    const got = await waiting((signal) => readPictures(made.map((p) => p.data), signal));
    if (!got) return;
    heard = got;
  } catch (error) { say(reason(error)); return; }
  if (!heard.text.trim()) { say('No handwriting was found.'); return; }

  const done = await check(heard.text, pictures, whole);
  if (!done || !done.text.trim()) return;
  if (whole) {
    session.setReading(page.id, { text: done.text, model: heard.model, version: await versionOf(ink), at: Date.now() });
    const { words, wrong } = marked(heard.text, done.text);
    const marks = ((await app.store.getMeta('reading-test')) as Mark[] | undefined) ?? [];
    await app.store.setMeta('reading-test', [...marks.filter((m) => m.page !== page.id), { page: page.id, words, wrong }]);
  }
  if (done.how === 'keep') { say('Kept. Search will find this page by these words.'); return; }
  if (session.page.id !== page.id) return;
  session.settleClashes();
  const now = session.text();
  session.setText(numbered(page.id, [...now, ...draftsFrom(done.text)], now));
  if (done.how === 'replace') session.remove(ink.filter((d) => session.visible().some((v) => v.stroke.id === d.stroke.id)));
  say(done.how === 'replace' ? 'Replaced with typed text. Undo brings the ink back.' : 'Added as typed text. Your ink is still there.');
}

/** Says it is working, and can be stopped. */
async function waiting<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
  const stop = new AbortController();
  let end: (value: null) => void = () => {};
  const box = show<null>('Reading your handwriting', [h('p', { class: 'about', role: 'status' }, 'This can take up to a minute.')], (close) => {
    end = close;
    return [button('Stop', () => close(null))];
  });
  let finished = false;
  void box.then(() => { if (!finished) stop.abort(); });
  try { return await work(stop.signal); } catch (error) {
    if (stop.signal.aborted) return null;
    throw error;
  } finally { finished = true; end(null); }
}

type How = 'keep' | 'add' | 'replace';
function check(text: string, pictures: HTMLCanvasElement[], whole: boolean): Promise<{ text: string; how: How } | null> {
  const area = h('textarea', { 'aria-label': 'What was read', rows: '10', spellcheck: 'false' });
  area.value = text;
  const unclear = text.split('[?]').length - 1;
  return show('Check the words', [
    h('p', { class: 'about detail' }, unclear > 0 ? `${unclear} ${unclear === 1 ? 'word was' : 'words were'} unclear, marked [?]. Correct anything that is wrong.` : 'Correct anything that is wrong.'),
    h('div', { class: 'beside' }, h('div', { class: 'read-from', tabindex: '0', role: 'img', 'aria-label': 'Your handwriting' }, ...pictures), area),
  ], (close) => {
    const act = (label: string, how: How) => button(label, () => close({ text: area.value, how }));
    const add = act('Add as typed text', 'add');
    add.classList.add('main');
    return [button('Cancel', () => close(null)), whole ? act('Keep for search', 'keep') : act('Replace the ink', 'replace'), add];
  });
}
