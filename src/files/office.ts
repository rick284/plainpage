import { GoogleError } from '../google/client';
import type { Drive } from '../google/drive';

const G = 'application/vnd.google-apps.', O = 'application/vnd.openxmlformats-officedocument.';
export const DOC = `${G}document`, DOCX = `${O}wordprocessingml.document`, PDF_TYPE = 'application/pdf';
/** Files Google can turn into pages, and which of its own kinds each becomes on the way. */
export interface Office { mime: string; as: string; what: 'Word' | 'PowerPoint' | 'Excel' }
const OFFICE: Record<string, Office> = {
  docx: { mime: DOCX, as: DOC, what: 'Word' }, doc: { mime: 'application/msword', as: DOC, what: 'Word' },
  pptx: { mime: `${O}presentationml.presentation`, as: `${G}presentation`, what: 'PowerPoint' }, ppt: { mime: 'application/vnd.ms-powerpoint', as: `${G}presentation`, what: 'PowerPoint' },
  xlsx: { mime: `${O}spreadsheetml.sheet`, as: `${G}spreadsheet`, what: 'Excel' }, xls: { mime: 'application/vnd.ms-excel', as: `${G}spreadsheet`, what: 'Excel' },
};
export const OFFICE_FILES = Object.keys(OFFICE).map((e) => `.${e}`).join(',');
/** Google's own kinds that have pages. */
export const OWN: Record<string, 'Google Doc' | 'Google Slides' | 'Google Sheet'> = { [DOC]: 'Google Doc', [`${G}presentation`]: 'Google Slides', [`${G}spreadsheet`]: 'Google Sheet' };

/** The kind goes by the name, once the file is seen to be a ZIP or an old Office file inside. */
export function officeOf(bytes: Uint8Array, name: string): Office | null {
  const ending = /\.([a-z]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '', kind = Object.hasOwn(OFFICE, ending) ? OFFICE[ending] : undefined;
  const start = ending.endsWith('x') ? [0x50, 0x4b, 3, 4] : [0xd0, 0xcf, 0x11, 0xe0];
  return kind && start.every((b, i) => bytes[i] === b) ? kind : null;
}

const HOUR = 3600_000;
/** A PDF of an Office file. A copy goes to Drive, is turned into pages, and is deleted again, whatever happens in between. */
export async function pagesOf(drive: Drive, content: Blob, name: string, { mime, as }: Pick<Office, 'mime' | 'as'>): Promise<Blob> {
  await sweep(drive);
  const copy = await drive.turnInto(as, { name: `Plainpage, being converted: ${name}`, kind: 'temp', mime }, content);
  try { return await drive.exported(copy.id, PDF_TYPE); } finally { await drive.removeTemp(copy.id).catch(() => { /* The next one sweeps it up. */ }); }
}

/** Copies left behind when the app was closed part way. Those less than an hour old may be in use on the other device. */
async function sweep(drive: Drive): Promise<void> {
  for (const f of await drive.list('temp')) if (Date.parse(f.createdTime) < Date.now() - HOUR) await drive.removeTemp(f.id).catch(() => {});
}

/** What to tell the person when Google could not do it. */
export function whyNot(error: unknown, link?: string): string | null {
  if (!(error instanceof GoogleError)) return null;
  switch (error.code) {
    case 'offline': return 'This needs a connection, because Google turns the file into pages. Nothing was changed.';
    case 'signed-out': case 'settings': case 'reconnect': return 'This needs Google connected, because Google turns the file into pages. Go to Settings, then Connect Google.';
    case 'too-big': return `Google will not write out more than 10 MB at once, and this comes to more.${link ? ' Open it in Google, and download it there as a PDF. Then bring that in.' : ' Save it as a PDF, then bring that in.'}`;
    case 'full': return 'Google Drive is full, so the file could not be turned into pages.';
    case 'busy': return 'Google is busy. Try again in a minute.';
    case 'drive 400': return 'Google could not read that file. If it has a password, save a copy without one.';
    default: return 'Google did not answer properly. Nothing was changed. Try again.';
  }
}
