import type { Id, Page } from '../model/types';
import { bringIn, describe, documentOf, pageNumbers, pagesFrom, Refused, type Brought } from '../files/bring';
import type { App } from './context';
import { choose, show } from './dialog';
import { button, h } from './dom';
import type { DocumentSession } from './session';

export const ACCEPTS = 'application/pdf,.pdf';

/** Opens the device's own file chooser. Null if nothing was chosen. */
export function pickFile(accept = ACCEPTS): Promise<File | null> {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept });
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

/** Shows what is happening until it is over. It cannot be closed early. */
export async function during<T>(title: string, work: Promise<T>): Promise<T> {
  const dialog = h('dialog', { 'aria-label': title }, h('p', { role: 'status' }, title));
  dialog.addEventListener('cancel', (e) => e.preventDefault());
  // Short work shows nothing.
  const timer = setTimeout(() => { document.body.append(dialog); dialog.showModal(); }, 300);
  try { return await work; } finally { clearTimeout(timer); dialog.remove(); }
}

/** Checks a file and keeps it on this device. Says why if it cannot. */
export async function take(app: App, file: File, kind: 'device' | 'camera' = 'device'): Promise<Brought | null> {
  try {
    const brought = await during(`Bringing in ${file.name}`, bringIn(app.shelf, file, file.name, { kind, fetchedAt: Date.now() }));
    void describe(app.shelf, brought.asset.sha256).catch(() => {});
    return brought;
  } catch (error) {
    const full = error instanceof DOMException && error.name === 'QuotaExceededError';
    await choose(error instanceof Refused ? error.message : full ? 'There is not enough room on this device for that file.' : 'That file could not be brought in. Nothing was changed.', []);
    return null;
  }
}

/** Makes a document of the file and opens it. */
export async function newDocument(app: App, brought: Brought, parent: Id | null): Promise<void> {
  const { id, ops } = documentOf(brought, parent);
  app.saver.save(ops);
  await app.saver.idle();
  app.go(`item/${id}`);
}

/** Asks which pages, and puts them before or after the one being shown. */
export async function addPages(app: App, session: DocumentSession, brought: Brought): Promise<void> {
  const count = brought.sizes.length, all = brought.sizes.map((_, i) => i + 1);
  const which = h('input', { type: 'text', value: count === 1 ? '1' : `1-${count}`, 'aria-label': 'Pages to add', autocomplete: 'off', inputmode: 'text' });
  const problem = h('p', { class: 'detail', role: 'status' }, count === 1 ? 'It has one page.' : `It has ${count} pages. For some of them, write them like this: 1-3, 7`);
  const chosen = await show<{ before: boolean; numbers: number[] }>(`Add pages from ${brought.asset.name}`, count === 1 ? [problem] : [which, problem], (close) => {
    const go = (before: boolean) => () => {
      const numbers = count === 1 ? all : pageNumbers(which.value, count);
      if (numbers) close({ before, numbers }); else problem.textContent = `Write page numbers from 1 to ${count}, such as 1-3, 7`;
    };
    return [button('Cancel', () => close(null)), button('Before this page', go(true)), button('After this page', go(false))];
  });
  if (!chosen) return;
  app.saver.save([{ t: 'asset.put', a: brought.asset }]);
  session.insertPages((after, before): Page[] => pagesFrom(brought, session.item, chosen.numbers, after, before), chosen.before);
}

/** Hands a finished file to the phone's Share menu, or saves it with the downloads. */
export async function handOver(file: File): Promise<'shared' | 'saved' | null> {
  if (navigator.canShare?.({ files: [file] })) {
    // Making the file may have taken longer than a tap lasts, and sharing needs a fresh one.
    return choose<'shared' | 'saved'>(file.name, [{ label: 'Share', value: 'shared' }, { label: 'Save on this device', value: 'saved' }]).then(async (how) => {
      if (how === 'shared') { try { await navigator.share({ files: [file], title: file.name }); } catch { return null; } }
      if (how === 'saved') save(file);
      return how;
    });
  }
  save(file);
  return 'saved';
}
function save(file: File): void {
  const address = URL.createObjectURL(file);
  h('a', { href: address, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(address), 60_000);
}
