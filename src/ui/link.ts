import { ExternalLink, FilePlus2, FileText, RefreshCw, Unlink } from 'lucide';
import { DOC } from '../files/office';
import { GoogleError } from '../google/client';
import type { DocLink, Id } from '../model/types';
import { LinkError } from '../sync/docs';
import { during } from './bring';
import type { App } from './context';
import { choose, show } from './dialog';
import { button, h, icon } from './dom';
import { fromDrive } from './drive';

export const BOTH = 'A paragraph was changed here and in the Google Doc. Both versions are kept, one after the other.';
const IN_STEP = 'This note and the Google Doc now have the same words.';

/** Why the note and its Doc are not in step, in plain words. */
export function linkProblem(error: unknown): string {
  if (error instanceof LinkError) {
    switch (error.kind) {
      case 'notes': return 'Your notes have not finished syncing, and that comes first. Look in Settings, then try again.';
      case 'gone': return 'The Google Doc was deleted, or can no longer be opened. Your note still has all its words.';
      case 'tab': return 'The Plainpage tab was deleted from the Google Doc. Your note still has all its words.';
      case 'emptied': return 'Everything in the Plainpage tab was deleted. Your note still has all its words, and they have not been removed.';
      case 'suggested': return 'The Plainpage tab has suggested changes. Accept or reject them in Google Docs, then try again.';
      case 'busy': return 'The Google Doc is being changed right now. Try again in a minute.';
      default: return `Google Docs would not take the changes. Your note is safe.${error.said ? ` Google said: ${error.said.slice(0, 200)}` : ''}`;
    }
  }
  switch (error instanceof GoogleError ? error.code : '') {
    case 'offline': return 'Offline. This needs a connection.';
    case 'signed-out': case 'settings': case 'reconnect': return 'This needs Google connected. Go to Settings, then Connect Google.';
    case 'full': return 'Google Drive is full.';
    case 'busy': return 'Google is busy. Try again in a minute.';
    default: return 'Google did not answer properly. Your note is safe. Try again.';
  }
}
/** Trouble that lasts until the person does something, so it is worth saying unasked. */
export const lasting = (error: unknown) => error instanceof LinkError && ['gone', 'tab', 'emptied', 'suggested'].includes(error.kind);

const said = ({ both }: { both: number }) => (both > 0 ? BOTH : IN_STEP);
const address = ({ id, tab }: DocLink) => `https://docs.google.com/document/d/${encodeURIComponent(id)}/edit?tab=${encodeURIComponent(tab)}`;

/** Links a note to a Google Doc, or looks after a link it has. Returns something to say. */
export async function linkToDoc(app: App, item: Id, title: string): Promise<string | null> {
  const link = await app.links.link(item);
  return link ? linked(app, item, link) : start(app, item, title);
}

async function start(app: App, item: Id, title: string): Promise<string | null> {
  if (!(await app.store.syncState()).connected) return 'This needs Google connected. Go to Settings, then Connect Google.';
  const how = await show<'new' | 'pick'>('Link to a Google Doc', [
    h('p', {}, 'Typed words here and in one tab of the Doc, named Plainpage, stay the same. Change them in either place.'),
    h('p', { class: 'detail' }, 'Handwriting and pictures stay here. Colours, fonts and bold are not copied across. No other tab is touched. Anyone who can open the Doc can read the words.'),
  ], (close) => {
    const row = (label: string, value: 'new' | 'pick', node: typeof FileText) => { const b = button(label, () => close(value), node); b.classList.add('row'); return b; };
    return [row('New Google Doc', 'new', FilePlus2), row('One I already have', 'pick', FileText), button('Cancel', () => close(null))];
  });
  if (!how) return null;
  const file = how === 'pick' ? await fromDrive(app, DOC) : null;
  if (how === 'pick' && !file) return null;
  if (file && file.mimeType !== DOC) return 'That is not a Google Doc. A Word file has to be saved as a Google Doc first.';
  try {
    await during('Linking', app.links.connect(item, title, file && { id: file.id, name: file.name }));
  } catch (error) {
    await choose(linkProblem(error), []);
    if (!(await app.links.link(item))) return null;
  }
  const link = await app.links.link(item);
  return link && linked(app, item, link);
}

async function linked(app: App, item: Id, link: DocLink, trouble: unknown = null): Promise<string | null> {
  const lost = trouble instanceof LinkError && (trouble.kind === 'tab' || trouble.kind === 'emptied');
  const act = await show<'sync' | 'back' | 'unlink'>(`Linked to ${link.name}`, [
    h('p', { role: 'status' }, trouble ? linkProblem(trouble) : 'Checked when you open the note, and about once a minute while it is open.'),
  ], (close) => {
    const row = (label: string, value: 'sync' | 'back' | 'unlink', node: typeof FileText) => { const b = button(label, () => close(value), node); b.classList.add('row'); return b; };
    const open = h('a', { class: 'button row', href: address(link), target: '_blank', rel: 'noopener noreferrer', onclick: () => close(null) }, 'Open in Google Docs');
    open.prepend(icon(ExternalLink));
    return [open, lost ? row('Put the words back in the Doc', 'back', RefreshCw) : row('Sync now', 'sync', RefreshCw), row('Unlink', 'unlink', Unlink), button('Close', () => close(null))];
  });
  if (!act) return null;
  if (act === 'unlink') {
    if (!(await choose('Stop keeping them the same? The words stay in both.', [{ label: 'Unlink', value: true }]))) return null;
    await app.links.unlink(item);
    return 'Unlinked. The words stay in both.';
  }
  try {
    return said(await during('Checking the Google Doc', act === 'back' ? app.links.putBack(item) : app.links.now(item)));
  } catch (error) { return linked(app, item, (await app.links.link(item)) ?? link, error); }
}
