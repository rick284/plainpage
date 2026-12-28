import type { Bounds } from '../ink/brush';
import type { Id, Placed } from '../model/types';
import { bringIn, describe, documentOf, numbersText, pageNumbers, Refused, type Brought } from '../files/bring';
import { Pdf } from '../files/pdfs';
import type { App } from './context';
import { choose, show } from './dialog';
import { button, h } from './dom';

export type { Brought };
export const PDF = 'application/pdf,.pdf';
export const PHOTO = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif';
/** More than this on one page would be too small to use. */
const MOST_HERE = 12;

/** Opens the device's own file chooser. Null if nothing was chosen. */
export function pickFile(accept: string, camera = false): Promise<File | null> {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept, ...(camera ? { capture: 'environment' } : {}) });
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
function pagePicker(app: App, { asset, sizes }: Brought): { body: HTMLElement[]; use: (close: (numbers: number[]) => void) => HTMLButtonElement; stop: () => void } {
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
  const go = button('', () => { const numbers = chosen(); if (numbers) answer(numbers); });
  go.classList.add('main');
  let answer: (numbers: number[]) => void = () => {};
  const mark = () => {
    const numbers = chosen(), now = new Set(numbers ?? []);
    tiles.forEach((t, i) => t.setAttribute('aria-pressed', String(now.has(i + 1))));
    problem.textContent = numbers ? `${now.size} of ${count} chosen.` : which.value.trim() ? `Write page numbers from 1 to ${count}, such as 1-3, 7` : `It has ${count} pages. Tap the ones you want.`;
    go.disabled = !numbers;
    go.textContent = !numbers ? 'Choose a page' : numbers.length === 1 ? `Use page ${numbers[0]}` : `Use ${numbers.length} pages`;
  };
  mark();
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
    body: [problem, h('div', { class: 'picks', role: 'group', 'aria-label': 'Pages' }, ...tiles), which],
    use(close) { answer = close; return go; },
    stop() { stopped = true; seen.disconnect(); void pdf?.then((p) => last.then(() => p.close()), () => {}); },
  };
}

/** Asks which pages to use. A file with one page needs no asking. */
export async function choosePages(app: App, brought: Brought): Promise<number[] | null> {
  const all = brought.sizes.map((_, i) => i + 1);
  if (all.length === 1) return all;
  const picker = pagePicker(app, brought);
  const numbers = await show<number[]>(`Which pages of ${brought.asset.name}?`, picker.body, (close) => [
    button('Cancel', () => close(null)), button('All pages', () => close(all)), picker.use(close)]);
  picker.stop();
  return numbers;
}

/** Asks where they go: on the page being written on, or as pages of their own. */
export function put({ asset }: Brought, { length }: readonly number[]): Promise<'here' | 'before' | 'after' | null> {
  const many = length > 1, own = many ? 'As new pages' : 'As a new page';
  return choose(many ? `Where should these ${length} pages go?` : `Where should ${asset.mime === 'application/pdf' ? 'this page' : 'this photo'} go?`, [
    ...(length <= MOST_HERE ? [{ label: 'On this page', value: 'here' as const, note: 'Move and resize it' }] : []),
    { label: `${own}, after this one`, value: 'after' },
    { label: `${own}, before this one`, value: 'before' },
  ]);
}

/** Pictures side by side in the middle of the part of the page that can be seen, with room round them. */
export function layOut({ asset, sizes }: Brought, numbers: readonly number[], seen: Bounds): Omit<Placed, 'id' | 'page' | 'layer' | 'order' | 'angle'>[] {
  const wide = seen.x1 - seen.x0, high = seen.y1 - seen.y0, columns = Math.ceil(Math.sqrt(numbers.length)), rows = Math.ceil(numbers.length / columns);
  const share = numbers.length === 1 ? 0.6 : 0.8, gap = numbers.length === 1 ? 0 : wide * 0.015;
  const most = { w: (wide * share) / columns - gap, h: (high * share) / rows - gap };
  const fitted = numbers.map((n) => {
    const size = sizes[n - 1]!, k = Math.min(most.w / size.width, most.h / size.height);
    return { n, w: size.width * k, h: size.height * k };
  });
  // Close together, however narrow the pages are.
  const cell = { w: Math.max(...fitted.map((f) => f.w)) + gap, h: Math.max(...fitted.map((f) => f.h)) + gap };
  const left = (seen.x0 + seen.x1 - cell.w * columns) / 2, top = (seen.y0 + seen.y1 - cell.h * rows) / 2;
  return fitted.map(({ n, w, h }, i) => ({
    kind: 'image', file: asset.sha256, title: asset.name, ...(asset.mime === 'application/pdf' ? { sheet: n } : {}), w, h,
    x: left + cell.w * ((i % columns) + 0.5) - w / 2, y: top + cell.h * (Math.floor(i / columns) + 0.5) - h / 2,
  }));
}

/** Makes a document of the file, or of some of its pages, and opens it. */
export async function newDocument(app: App, brought: Brought, parent: Id | null): Promise<void> {
  const numbers = await choosePages(app, brought);
  if (!numbers) return;
  const { id, ops } = documentOf(brought, parent, numbers);
  app.saver.save(ops);
  await app.saver.idle();
  app.go(`item/${id}`);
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
