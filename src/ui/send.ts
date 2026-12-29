import { FileText, FileType, FileUp } from 'lucide';
import { flatPdf, type FlatPage } from '../files/flat';
import { DOC, DOCX, whyNot } from '../files/office';
import { wordFile } from '../files/word';
import { loadEveryFont } from '../text/layout';
import { during, handOver } from './bring';
import type { App } from './context';
import { choose, show } from './dialog';
import { button, h } from './dom';

const LATER = 'If a page has not arrived from Google Drive yet, try again once it has.';

/** Hands a note on as a file. A new one is made each time, so nothing already sent is ever replaced. Returns something to say. */
export async function sendAs(app: App, title: string, each: () => AsyncIterable<FlatPage>): Promise<string | null> {
  const kind = await choose<'pdf' | 'word' | 'doc'>('Send', [
    { label: 'PDF', value: 'pdf', node: FileText, note: 'Looks just like the pages' },
    { label: 'Word', value: 'word', node: FileType, note: 'Typed words can be changed' },
    { label: 'Google Doc', value: 'doc', node: FileUp, note: 'A new one in your Drive' },
  ]);
  if (!kind) return null;
  // A page that is sent cannot be drawn again once its fonts have come.
  await loadEveryFont();
  const safe = title.replace(/[<>:"/\\|?*]/g, '-');
  try {
    if (kind === 'pdf') return await given(new File([await during('Making the PDF', flatPdf(title, each(), (sha) => app.files.get(sha)))], `${safe}.pdf`, { type: 'application/pdf' }));
    const word = await during('Making the Word file', wordFile(title, each()));
    if (kind === 'word') return await given(new File([word], `${safe}.docx`, { type: DOCX }));
    const { folders } = await app.store.syncState();
    const made = await during('Making the Google Doc', app.drive.turnInto(DOC, { name: title, kind: 'export', mime: DOCX, ...(folders ? { parent: folders.root } : {}) }, word));
    if (made.webViewLink) await openLink(`${title} is now a Google Doc, in the Plainpage folder in your Drive.`, 'Open in Google Docs', made.webViewLink);
    return null;
  } catch (error) {
    const google = whyNot(error);
    return google ? google.replace(', because Google turns the file into pages', '') : `It could not be made. Nothing was changed. ${LATER}`;
  }
}

async function given(file: File): Promise<string | null> { return (await handOver(file)) === 'saved' ? 'Saved with your downloads.' : null; }

/** A real link, so that the phone opens it in its own app. Only ever to a web address. */
export function openLink(text: string, name: string, to: string): Promise<null> {
  return show<null>(text, [], (close) => [button('Close', () => close(null)), ...(/^https?:/i.test(to) ? [h('a', { class: 'button main', href: to, target: '_blank', rel: 'noopener noreferrer', onclick: () => close(null) }, name)] : [])]);
}
