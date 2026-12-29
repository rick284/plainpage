import type { Bounds } from '../ink/brush';
import type { Id, Placed } from '../model/types';
import { cardSize } from '../ink/cards';
import { bringIn, checkSize, describe, documentOf, kindOf, numbersText, pageNumbers, Refused, shouldOpen, store, type Brought } from '../files/bring';
import { DOC, DOCX, officeOf, OWN, pagesOf, whyNot, type Office } from '../files/office';
import type { Found } from '../google/drive';
import type { Asset } from '../model/types';
import { ulid } from '../model/id';
import { itemOps, newPage } from '../model/make';
import type { Article } from '../files/web';
import { draftsIn, wordsOf } from '../text/html';
import { overPages } from '../text/pages';
import type { Draft } from '../text/blocks';
import { Pdf } from '../files/pdfs';
import { deviceSize, lastPaper, type App } from './context';
import { askName, choose, show } from './dialog';
import { button, h } from './dom';
import { fetched, fromDrive } from './drive';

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

/** A file or an address that sits on a page as a small card. */
export interface Card { title: string; url?: string; asset?: Asset; /** It could not have been anything else. */ only?: true }
/** Pages to draw on, words to type among, or a card. */
export type Got = { pages: Brought } | { words: Draft[]; title: string; note: string } | { card: Card };

/** Says why something could not be brought in. */
async function explain(error: unknown, link?: string, card?: Card): Promise<Got | null> {
  const full = error instanceof DOMException && error.name === 'QuotaExceededError', google = whyNot(error, link);
  const text = error instanceof Refused ? error.message : full ? 'There is not enough room on this device for that file.' : google ?? 'That file could not be brought in. Nothing was changed.';
  const how = await choose<'open' | 'card'>(text, [...(google && link ? [{ label: 'Open in Google', value: 'open' as const }] : []), ...(card ? [{ label: 'Keep it as a small card', value: 'card' as const, note: 'A link that opens it' }] : [])]);
  if (how === 'open') window.open(link, '_blank', 'noopener');
  return how === 'card' ? { card: card! } : null;
}

const SPLITS = 'Wide sheets are cut across several pages. To keep an area whole, save it as a PDF in the sheet and bring that in.';
/** Whether to draw on the file as it looks, or take its words. Null when neither. */
async function askHow(name: string, words: boolean, sheet: boolean): Promise<Whole | null> {
  if (!words) return !sheet || (await choose(SPLITS, [{ label: 'Go on', value: true }])) ? 'pages' : null;
  return choose(name, [
    { label: 'Write on it', value: 'pages', note: 'Looks the same' },
    { label: 'Use the text', value: 'words', note: 'Typed words to change' },
  ]);
}

async function readWords(file: Blob, name: string): Promise<Got> {
  const { drafts, simpler, pictures } = await wordsOf(file).catch(() => { throw new Refused(`${name} is damaged or has a password, so its words could not be read.`); });
  if (drafts.length === 0) throw new Refused(`There are no words in ${name}. Choose Write on it instead.`);
  const lost = [simpler && 'Tables and nested lists became plain lines.', pictures > 0 && 'Pictures were left out.'].filter(Boolean).join(' ');
  return { words: drafts, title: name.replace(/\.[a-z0-9]{1,5}$/i, ''), note: lost };
}

type Whole = 'pages' | 'words';
type How = Whole | 'card';
const AS_CARD = { label: 'Only a small card', value: 'card' as const, note: 'A link that opens it' };
/** Checks a file of any kind the app can use, and keeps it on this device. `ask` says how it is wanted, where there is a choice. */
export async function bringAny(app: App, file: File, origin: Asset['origin'], ask: (name: string, words: boolean, sheet: boolean) => Promise<Whole | null>): Promise<Got | null> {
  checkSize(file.size, file.name);
  const start = new Uint8Array(await file.slice(0, 2048).arrayBuffer()), office = kindOf(start) ? null : officeOf(start, file.name);
  if (!office && !kindOf(start) && !shouldOpen(file.name)) return { card: { title: file.name, asset: await during(`Bringing in ${file.name}`, store(app.shelf, file, file.name, file.type || 'application/octet-stream', origin)), only: true } };
  if (!office) {
    const pages = await during(`Bringing in ${file.name}`, bringIn(app.shelf, file, file.name, origin));
    void describe(app.shelf, pages.asset.sha256).catch(() => {});
    return { pages };
  }
  const how = await ask(file.name, /\.docx$/i.test(file.name), office.what === 'Excel');
  if (how === 'words') return during(`Reading ${file.name}`, readWords(file, file.name));
  return how && { pages: await during(`Google is turning ${file.name} into pages`, asPages(app, file, office, origin)) };
}

/** The same, saying why when it cannot. */
export async function take(app: App, file: File, origin: Asset['origin'] = { kind: 'device', fetchedAt: Date.now() }, how: Whole | null = null): Promise<Got | null> {
  try { return await bringAny(app, file, origin, how ? async () => how : askHow); } catch (error) { return explain(error); }
}

/** What is at a web address, to draw on or for its words. A snapshot: it never changes afterwards. */
export async function bringLink(app: App, link: string, ask: (article: Article) => Promise<How | null>): Promise<Got | null> {
  if (!(await app.store.syncState()).connected) throw new Refused('Web pages need Google connected. Go to Settings, then Connect Google.');
  const web = await import('../files/web'), found = await during('Fetching the page', web.fetchLink(link));
  const origin = (ref: string): Asset['origin'] => ({ kind: 'web', ref, fetchedAt: Date.now() });
  if (found instanceof File) return bringAny(app, found, origin(link), askHow);
  if (found.parts.length === 0) throw new Refused(`No article was found on that page. It may need a login, or be built by its scripts. ${web.PRINT}`);
  const how = await ask(found);
  if (how === 'card') return { card: { title: found.title, url: found.url } };
  if (how === 'words') return { words: [{ id: ulid(), style: 'body', runs: [{ text: `${found.from}, ${found.url}`, italic: true }] }, ...draftsIn(found.parts)], title: found.title, note: '' };
  if (!how) return null;
  const name = found.title, { file } = await during('Fetching its pictures', web.articleFile(found));
  const pdf = await during('Google is turning it into pages', pagesOf(app.drive, file, name, { mime: DOCX, as: DOC }));
  const pages = await bringIn(app.shelf, pdf, `${name}.pdf`, origin(found.url));
  void describe(app.shelf, pages.asset.sha256).catch(() => {});
  return { pages };
}
export async function takeLink(app: App, link: string): Promise<Got | null> {
  const plain: Card = { title: link.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, ''), url: link };
  if (!navigator.onLine) return explain(new Refused('Offline. Fetching a web page needs a connection.'), undefined, plain);
  try {
    return await bringLink(app, link, ({ title, short }) => choose<How>(short ? `Only a few words came through from ${title}. For all of it, open it in the browser, choose Print, then Save as PDF.` : title, [
      { label: 'Write on it', value: 'pages', note: 'As pages, easy to read' }, { label: 'Use the text', value: 'words', note: 'Typed words to change' }, AS_CARD]));
  } catch (error) { return explain(error, undefined, plain); }
}

/** Asks for an address. */
export async function askLink(app: App): Promise<Got | null> {
  const { onlyLink } = await import('../files/web');
  const text = await askName('Address of the web page', '', 'Fetch');
  if (!text) return null;
  const link = onlyLink(text);
  if (link) return takeLink(app, link);
  await choose('That is not a web address. It should look like example.com/page', []);
  return null;
}

/** The file itself is kept untouched beside the pages made from it. */
async function asPages(app: App, file: File, office: Office, origin: Asset['origin']): Promise<Brought> {
  const pdf = await pagesOf(app.drive, file, file.name, office);
  const original = await store(app.shelf, file, file.name, office.mime, origin);
  const pages = await bringIn(app.shelf, pdf, file.name, origin, original);
  void describe(app.shelf, pages.asset.sha256).catch(() => {});
  return pages;
}

/** A file chosen in Google Drive. The one in Drive is only ever read. */
export async function takeFromDrive(app: App, chosen?: Found): Promise<Got | null> {
  const file = chosen ?? await fromDrive(app);
  if (!file) return null;
  const own = OWN[file.mimeType], origin: Asset['origin'] = { kind: 'drive', ref: file.id, fetchedAt: Date.now() };
  try {
    checkSize(Number(file.size ?? 0), file.name);
    if (!own && /^application\/vnd\.google-apps\./.test(file.mimeType)) return await explain(new Refused(`${file.name} is a kind of Google file that has no pages to draw on.`), undefined, file.webViewLink ? { title: file.name, url: file.webViewLink } : undefined);
    const how = own ? await askHow(file.name, file.mimeType === DOC, own === 'Google Sheet') : 'pages';
    if (!how) return null;
    const got = await during(`Fetching ${file.name}`, fetched(app, file, how));
    return await take(app, got, origin, own ? how : null);
  } catch (error) { return explain(error, file.webViewLink); }
}

/** Typed words as a notebook of their own. */
export async function newFromWords(app: App, { words, title, note }: Extract<Got, { words: unknown }>, parent: Id | null): Promise<void> {
  const id = ulid(), size = deviceSize(app.phone);
  app.saver.save([...itemOps(id, { kind: 'notebook', parent, title }), ...overPages(id, { ...size, paper: lastPaper() }, words).flatMap(({ page, blocks }) => [{ t: 'page.put' as const, p: page }, ...blocks.map((b) => ({ t: 'block.put' as const, b }))])]);
  await app.saver.idle();
  if (note) await choose(note, []);
  app.go(`item/${id}`);
}

/** Says that it cannot be drawn on, and offers a note with its card on the first page. */
async function newFromCard(app: App, card: Card, parent: Id | null): Promise<void> {
  if (card.only && !(await choose(`${card.title} cannot be drawn on. It can sit in a note as a small card that opens it.`, [{ label: 'Make a note with it', value: true }]))) return;
  const id = ulid(), page = newPage(id, { ...deviceSize(app.phone), paper: lastPaper() }, null), at = { x: page.width * 0.2, y: page.height * 0.12 };
  app.saver.save([...(card.asset ? [{ t: 'asset.put' as const, a: card.asset }] : []), ...itemOps(id, { kind: 'notebook', parent, title: card.title.replace(/\.[a-z0-9]{1,8}$/i, '') }), { t: 'page.put', p: page },
    { t: 'placed.put', o: { ...placedCard(card, page), ...at, id: ulid(), page: page.id, layer: page.layers[0]!.id, order: 'a', angle: 0 } }]);
  await app.saver.idle();
  app.go(`item/${id}`);
}
export const placedCard = ({ title, url, asset }: Card, page: { width: number }) => ({ kind: 'card' as const, title, ...(url ? { url } : {}), ...(asset ? { file: asset.sha256 } : {}), ...cardSize(page) });

/** Opens what was brought in as a document of its own. */
export const openNew = (app: App, got: Got, parent: Id | null, title?: string): Promise<void> => ('pages' in got ? newDocument(app, got.pages, parent, title) : 'card' in got ? newFromCard(app, got.card, parent) : newFromWords(app, title ? { ...got, title } : got, parent));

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
export function put({ asset }: Brought, { length }: readonly number[]): Promise<'here' | 'before' | 'after' | 'card' | null> {
  const many = length > 1, own = many ? 'As new pages' : 'As a new page';
  return choose(many ? `Where should these ${length} pages go?` : `Where should ${asset.mime === 'application/pdf' ? 'this page' : 'this photo'} go?`, [
    ...(length <= MOST_HERE ? [{ label: 'On this page', value: 'here' as const, note: 'Move and resize it' }] : []),
    { label: `${own}, after this one`, value: 'after' },
    { label: `${own}, before this one`, value: 'before' },
    AS_CARD,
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
export async function newDocument(app: App, brought: Brought, parent: Id | null, title?: string): Promise<void> {
  const numbers = await choosePages(app, brought);
  if (!numbers) return;
  const { id, ops } = documentOf(brought, parent, numbers, title);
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
