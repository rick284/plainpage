import type { Id, Page } from '../model/types';
import { bringIn, describe, documentOf, numbersText, pageNumbers, pagesFrom, Refused, type Brought } from '../files/bring';
import { Pdf } from '../files/pdfs';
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

/** Pictures of every page to tap, and a line to write their numbers in. Each keeps up with the other. */
function pagePicker(app: App, { asset, sizes }: Brought): { body: HTMLElement[]; chosen: () => number[] | null; stop: () => void } {
  const count = sizes.length;
  const which = h('input', { type: 'text', 'aria-label': 'Pages to add', placeholder: 'Or write them: 1-3, 7', autocomplete: 'off' });
  const problem = h('p', { class: 'detail', role: 'status' }, `It has ${count} pages. Tap the ones you want.`);
  const chosen = () => pageNumbers(which.value, count);
  const tiles = sizes.map(({ width, height }, i) => {
    const canvas = h('canvas', {});
    canvas.style.aspectRatio = `${width} / ${height}`;
    const tile = h('button', { type: 'button', 'aria-label': `Page ${i + 1}`, 'aria-pressed': 'false', onclick: () => {
      const now = new Set(chosen() ?? []);
      if (!now.delete(i + 1)) now.add(i + 1);
      which.value = numbersText([...now].sort((a, b) => a - b));
      mark();
    } }, canvas, h('span', {}, String(i + 1)));
    return tile;
  });
  const mark = () => {
    const now = new Set(chosen() ?? []);
    tiles.forEach((t, i) => t.setAttribute('aria-pressed', String(now.has(i + 1))));
    problem.textContent = now.size > 0 ? `${now.size} of ${count} chosen.` : `It has ${count} pages. Tap the ones you want.`;
  };
  which.addEventListener('input', mark);
  // Only the pages in view are drawn, one at a time.
  let stopped = false, pdf: Promise<Pdf> | null = null, last: Promise<unknown> = Promise.resolve();
  const open = () => (pdf ??= app.shelf.get(asset.sha256).then(async (b) => Pdf.open(new Uint8Array(await b!.arrayBuffer()))));
  const waiting = new Set<Element>();
  const seen = new IntersectionObserver((list) => {
    for (const { target, isIntersecting } of list) {
      if (!isIntersecting) { waiting.delete(target); continue; }
      if (waiting.has(target)) continue;
      waiting.add(target);
      last = last.then(async () => {
        if (stopped || !waiting.has(target)) return;
        const picture = await (await open()).draw(tiles.indexOf(target as HTMLButtonElement) + 1, 0, 180, { x: 0, y: 0, w: 1, h: 1 });
        const canvas = target.querySelector('canvas')!;
        canvas.width = picture.width;
        canvas.height = picture.height;
        canvas.getContext('2d')!.drawImage(picture, 0, 0);
        seen.unobserve(target);
      }).catch(() => {});
    }
  });
  for (const t of tiles) seen.observe(t);
  return {
    body: [h('div', { class: 'picks', role: 'group', 'aria-label': 'Pages' }, ...tiles), which, problem],
    chosen() {
      const numbers = chosen();
      if (!numbers) problem.textContent = which.value.trim() ? `Write page numbers from 1 to ${count}, such as 1-3, 7` : 'Tap the pages you want first.';
      return numbers;
    },
    stop() { stopped = true; seen.disconnect(); void pdf?.then((p) => last.then(() => p.close()), () => {}); },
  };
}

/** Makes a document of the file, or of some of its pages, and opens it. */
export async function newDocument(app: App, brought: Brought, parent: Id | null): Promise<void> {
  const all = brought.sizes.map((_, i) => i + 1);
  let numbers: number[] | null = all;
  if (all.length > 1) {
    const picker = pagePicker(app, brought);
    numbers = await show<number[]>(`Which pages of ${brought.asset.name}?`, picker.body, (close) => [
      button('Cancel', () => close(null)), button('Chosen pages', () => { const some = picker.chosen(); if (some) close(some); }), button('All pages', () => close(all))]);
    picker.stop();
  }
  if (!numbers) return;
  const { id, ops } = documentOf(brought, parent, numbers);
  app.saver.save(ops);
  await app.saver.idle();
  app.go(`item/${id}`);
}

/** Asks which pages, and puts them before or after the one being shown. */
export async function addPages(app: App, session: DocumentSession, brought: Brought): Promise<void> {
  const all = brought.sizes.map((_, i) => i + 1), picker = all.length > 1 ? pagePicker(app, brought) : null;
  const chosen = await show<{ before: boolean; numbers: number[] }>(`Add pages from ${brought.asset.name}`, picker?.body ?? [h('p', { class: 'detail' }, 'It has one page.')], (close) => {
    const go = (before: boolean) => () => { const numbers = picker ? picker.chosen() : all; if (numbers) close({ before, numbers }); };
    return [button('Cancel', () => close(null)), button('Before this page', go(true)), button('After this page', go(false))];
  });
  picker?.stop();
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
