import { paperName } from '../model/tools';
import { ArrowDownUp, CalendarDays, ChevronLeft, Cloud, CloudDownload, HardDriveDownload, Send, CopyPlus, FileInput, FileText, Folder, FolderInput, FolderPlus, Globe, Inbox, LayoutGrid, List, Maximize2, Menu, Notebook, PencilLine, Plus, RefreshCw, Search, Settings, SquareCheck, Star, Tag, Trash2 } from 'lucide';
import { todayStrip } from './calendar';
import { ulid } from '../model/id';
import { itemOps } from '../model/make';
import type { StoredItem } from '../model/reduce';
import type { Id } from '../model/types';
import { lastPaper, lastSize, recall, remember, type App } from './context';
import { askName, askNotebook, choose } from './dialog';
import { button, h, iconButton } from './dom';
import { onRightClick, openMenu } from './menu';
import { KIND_NAMES, shape } from './shapes';
import { sizeText } from '../files/shelf';
import { keepingOf, keepItems, sizesOf, type Keeping } from './keep';
import { sendAs } from './send';
import { lookAt } from './session';
import { askTags } from './tags';
import { askLink, openNew, pickFile, take, takeFromDrive } from './bring';
import { inbox } from '../files/inbox';
import { copyItem } from '../model/copy';
import { connect, needsPerson, syncLine, syncText } from './sync';
import { moveTargets, parentOf, pathTo, sortItems, trashedBy, type Sort, type SortBy } from '../model/library';

const HOLD_MS = 500;
const HOLD_MOVE = 10;

const today = () => new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const now = () => new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

function changedText(time: number): string {
  const day = new Date(time).toDateString() === new Date().toDateString();
  return new Date(time).toLocaleString(undefined, day ? { hour: 'numeric', minute: '2-digit' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Calls `held` after a still press. The click that follows a hold is swallowed. */
function onHold(el: HTMLElement, held: () => void): void {
  let timer = 0, x = 0, y = 0, fired = false;
  el.addEventListener('pointerdown', (e) => {
    fired = false;
    if (e.button !== 0) return;
    [x, y] = [e.clientX, e.clientY];
    timer = window.setTimeout(() => { fired = true; held(); }, HOLD_MS);
  });
  el.addEventListener('pointermove', (e) => { if (Math.hypot(e.clientX - x, e.clientY - y) > HOLD_MOVE) clearTimeout(timer); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(type, () => clearTimeout(timer));
  // Android asks for a menu after a hold, which is already spoken for.
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener('click', (e) => { if (fired) { e.stopImmediatePropagation(); e.preventDefault(); fired = false; } }, { capture: true });
}

/** A list from all over, instead of one folder. */
export interface Gathered { route: string; title: string; back: string; empty: string; match(item: StoredItem): boolean }
export const NOTEBOOKS: Gathered = { route: 'notebooks', title: 'Notebooks', back: '', empty: 'No notebooks yet.', match: (i) => i.kind === 'notebook' };
export const FAVOURITES: Gathered = { route: 'favourites', title: 'Favourites', back: '', empty: 'No favourites yet. Hold a note, then tap Favourite.', match: (i) => i.favourite === true };
export const PDFS: Gathered = { route: 'pdfs', title: 'PDFs', back: '', empty: 'No PDFs yet. Tap + New in My files, then File from this device.', match: (i) => i.kind === 'pdf' };
export const tagged = (tag: string): Gathered => ({ route: `tag/${encodeURIComponent(tag)}`, title: tag, back: 'tags', empty: 'Nothing has this tag now.', match: (i) => (i.tags ?? []).includes(tag) });

export async function filesScreen(app: App, folder: Id | null, gathered: Gathered | null = null): Promise<HTMLElement> {
  const items = new Map((await app.store.items()).map((item) => [item.id, item]));
  const path = pathTo(folder, items);
  const here = path.at(-1) ?? null;
  const parent = here?.id ?? null;
  let sort = recall<Sort>('sort', { by: 'changed', reverse: false });
  let list = recall('list', false);
  let sizes = sort.by === 'size' ? await sizesOf(app) : new Map<Id, number>();
  let chosen: Set<Id> | null = null;
  const screen = h('main', { class: 'files' });

  const notice = h('p', { class: 'notice', role: 'status' });
  // Until syncing has started it says 'off', which is not yet true of a connected device.
  let starting = (await app.store.syncState()).connected;
  app.watch = (status) => {
    if (status.kind !== 'off') starting = false;
    const off = status.kind === 'off' && !starting;
    notice.hidden = !off && !needsPerson(status);
    if (off) {
      const words = h('span', {}, 'Notes on this device are not syncing.');
      const join = button('Connect', () => { join.disabled = true; void connect(app).then((problem) => { if (problem) words.textContent = problem; }).finally(() => { join.disabled = false; }); });
      notice.replaceChildren(words, join);
    } else if (!notice.hidden) notice.replaceChildren(h('span', {}, syncText(status)), button(status.kind === 'reconnect' ? 'Reconnect' : 'Settings', () => app.go('settings')));
  };
  app.watch(app.sync.status);

  const strip = here || gathered ? null : todayStrip(app);

  const save = async (ops: ReturnType<typeof itemOps>) => { app.saver.save(ops); await app.saver.idle(); };
  const reload = () => app.go(gathered?.route ?? (here ? `folder/${here.id}` : ''));

  async function make(kind: 'notebook' | 'quick' | 'folder'): Promise<void> {
    let title: string | null;
    if (kind === 'quick') title = `${today()}, ${now()}`;
    else if (kind === 'folder') title = await askName('New folder', 'Folder', 'Create');
    else {
      const made = await askNotebook(`Notebook ${today()}`, lastPaper(), lastSize(app.phone), app.phone);
      if (made) { remember('paper', made.paper); remember('size', made.size.id); }
      title = made?.title ?? null;
    }
    if (title === null) return;
    const id = ulid();
    app.saver.save(itemOps(id, { kind, parent, title }));
    app.go(kind === 'folder' ? `folder/${id}` : `item/${id}`);
  }

  async function add(): Promise<void> {
    const kind = await choose<'notebook' | 'quick' | 'folder' | 'file' | 'drive' | 'web'>('New', [
      { label: 'Notebook', value: 'notebook', node: Notebook, note: 'Lined, grid, planners and more' },
      { label: 'Quick sheet', value: 'quick', node: FileText, note: paperName(lastPaper()) },
      { label: 'Folder', value: 'folder', node: FolderPlus },
      { label: 'File from this device', value: 'file', node: FileInput, note: 'PDF, photo, Word and more' },
      { label: 'File from Google Drive', value: 'drive', node: Cloud },
      { label: 'Web page', value: 'web', node: Globe, note: 'From its address' },
    ]);
    if (kind === 'file' || kind === 'drive' || kind === 'web') {
      const file = kind === 'file' ? await pickFile('') : null;
      const got = kind === 'web' ? await askLink(app) : kind === 'drive' ? await takeFromDrive(app) : file && (await take(app, file));
      if (got) await openNew(app, got, parent);
      void app.files.run();
    } else if (kind) await make(kind);
  }

  async function changeSort(): Promise<void> {
    const mark = (by: SortBy) => (sort.by === by ? (sort.reverse ? ' (reversed)' : ' (now)') : '');
    const by = await choose<SortBy>('Sort by', [
      { label: `Last changed${mark('changed')}`, value: 'changed' },
      { label: `Name${mark('name')}`, value: 'name' },
      { label: `Type${mark('type')}`, value: 'type' },
      { label: `Size${mark('size')}`, value: 'size' },
    ]);
    if (!by) return;
    sort = { by, reverse: by === sort.by && !sort.reverse };
    remember('sort', sort);
    if (by === 'size') sizes = await sizesOf(app);
    draw();
  }

  async function rename(): Promise<void> {
    const item = items.get([...chosen!][0]!)!;
    const title = await askName('Rename', item.title, 'Rename');
    if (title === null || title === item.title) return;
    await save(itemOps(item.id, { title }));
    reload();
  }

  async function move(): Promise<void> {
    const targets = moveTargets(chosen!, items).filter((t) => t.id !== parent);
    const to = await choose<{ id: Id | null }>('Move to', [
      ...(parent === null ? [] : [{ label: 'My files', value: { id: null }, node: Folder }]),
      ...targets.map((t) => ({ label: t.label, value: { id: t.id as Id | null }, node: Folder })),
    ]);
    if (!to) return;
    await save([...chosen!].flatMap((id) => itemOps(id, { parent: to.id })));
    reload();
  }

  /** Which notes have files, and are kept. Not known until it has been looked up. */
  let keeping: Keeping | null = null;
  const said = (text: string) => { notice.hidden = false; notice.replaceChildren(h('span', {}, text), button('OK', () => { notice.hidden = true; app.watch?.(app.sync.status); })); };
  async function keep(on: boolean): Promise<void> {
    const ids = [...chosen!].filter((id) => keeping?.files.has(id));
    said(await keepItems(app, ids, on, said));
    keeping = await keepingOf(app);
  }
  /** The switch, for whatever is chosen. It is only of use to notes with files. */
  function keepSwitch(list: readonly StoredItem[]): { label: string; on: boolean } | null {
    const some = list.filter((i) => keeping?.files.has(i.id));
    if (some.length === 0) return null;
    const on = !some.every((i) => keeping!.kept(i.id));
    return { label: on ? 'Keep on this device' : 'Do not keep on this device', on };
  }

  async function send(): Promise<void> {
    const item = items.get([...chosen!][0]!)!;
    async function* each() { for (const page of await app.store.pages(item.id)) yield { page, ...lookAt(page, await app.store.content(page.id)) }; }
    const text = await sendAs(app, item.title, each);
    if (text) said(text);
  }

  const picked = () => [...chosen!].map((id) => items.get(id)!);
  async function tag(): Promise<void> {
    const change = await askTags(picked(), [...items.values()]);
    if (!change) return;
    await save(picked().flatMap((i) => itemOps(i.id, { tags: change(i.tags ?? []) })));
    reload();
  }

  async function favourite(on: boolean): Promise<void> {
    await save([...chosen!].flatMap((id) => itemOps(id, { favourite: on })));
    reload();
  }

  async function duplicate(): Promise<void> {
    for (const item of picked()) {
      const pages = await Promise.all((await app.store.pages(item.id)).map(async (page) => ({ page, content: await app.store.content(page.id) })));
      app.saver.save(copyItem(item, `${item.title} copy`, pages).ops);
    }
    await app.saver.idle();
    reload();
  }

  /** No question first: it can come back for 30 days. */
  async function trash(): Promise<void> {
    await save([...chosen!].flatMap((id) => itemOps(id, { trashedAt: Date.now() })));
    reload();
  }

  /** Where a run chosen with Shift begins. */
  let from: Id | null = null;
  function pickTo(id: Id): void {
    const ids = [...screen.querySelectorAll<HTMLElement>('.tile')].map((t) => t.dataset['id']!), a = from ? ids.indexOf(from) : -1, b = ids.indexOf(id);
    if (a < 0) { pick(id); return; }
    chosen = new Set([...(chosen ?? []), ...ids.slice(Math.min(a, b), Math.max(a, b) + 1)]);
    draw();
  }

  function pick(id: Id): void {
    chosen ??= new Set();
    from = id;
    if (!chosen.delete(id)) chosen.add(id);
    draw();
  }

  /** The menu of a right click on a note or folder. Among several chosen, it is for all of them. */
  function itemMenu(item: StoredItem, at: { x: number; y: number }): void {
    const many = chosen !== null && chosen.size > 1 && chosen.has(item.id), list = many ? picked() : [item], favourites = list.every((i) => i.favourite), holding = keepSwitch(list);
    const on = (work: () => Promise<void>) => () => {
      const before = chosen;
      if (!many) chosen = new Set([item.id]);
      // Given up on, whatever was chosen before is chosen still.
      void work().finally(() => { chosen = before; });
    };
    openMenu(at, many ? `${list.length} chosen` : item.title, [
      ...(many ? [] : [
        { label: 'Open', run: () => app.go(item.kind === 'folder' ? `folder/${item.id}` : `item/${item.id}`), node: Maximize2 },
        { label: 'Rename', run: on(rename), node: PencilLine },
        { label: chosen?.has(item.id) ? 'Deselect' : 'Select', run: () => pick(item.id), node: SquareCheck, keys: 'Ctrl+click' }, 'line' as const,
      ]),
      { label: 'Move', run: on(move), node: FolderInput },
      { label: 'Tag', run: on(tag), node: Tag },
      { label: favourites ? 'Not favourite' : 'Favourite', run: on(() => favourite(!favourites)), node: Star },
      ...(list.every((i) => i.kind !== 'folder') ? [{ label: 'Duplicate', run: on(duplicate), node: CopyPlus }] : []),
      ...(list.length === 1 && item.kind !== 'folder' ? [{ label: 'Send', run: on(send), node: Send }] : []),
      ...(holding ? [{ label: holding.label, run: on(() => keep(holding.on)), node: holding.on ? HardDriveDownload : CloudDownload }] : []),
      'line',
      { label: 'Move to Trash', run: on(trash), node: Trash2 },
    ]);
  }
  onRightClick(screen, (at) => {
    if (chosen) return;
    openMenu(at, 'My files', [
      ...(gathered ? [] : [
        { label: 'New notebook', run: () => void make('notebook'), node: Notebook }, { label: 'New quick sheet', run: () => void make('quick'), node: FileText },
        { label: 'New folder', run: () => void make('folder'), node: FolderPlus }, 'line' as const,
      ]),
      { label: 'Sort', run: () => void changeSort(), node: ArrowDownUp },
    ]);
  });

  /** The first page of each PDF, once it has been found. */
  const pictures = new Map<Id, HTMLElement>();
  async function findPictures(): Promise<void> {
    const pdfs = [...items.values()].filter((i) => i.kind === 'pdf');
    if (pdfs.length === 0) return;
    const first = new Map<Id, string>(), about = new Map((await app.shelf.abouts()).map((a) => [a.sha, a.thumb]));
    for (const p of (await app.store.written()).pages.sort((a, b) => (a.order < b.order ? -1 : 1))) if (p.background && !first.has(p.item)) first.set(p.item, p.background.file);
    for (const { id } of pdfs) {
      const thumb = about.get(first.get(id) ?? '');
      if (!thumb) continue;
      const bitmap = await createImageBitmap(new Blob([thumb as BlobPart], { type: 'image/jpeg' })).catch(() => null);
      if (!bitmap) continue;
      const canvas = h('canvas', { class: 'cover', 'aria-hidden': 'true' });
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
      pictures.set(id, canvas);
    }
    if (pictures.size > 0 && chosen === null && screen.isConnected && !document.querySelector('dialog')) draw();
  }

  function tile(item: StoredItem): HTMLElement {
    const open = (e: Event) => ((e as MouseEvent).shiftKey ? pickTo(item.id) : chosen || (e as MouseEvent).ctrlKey || (e as MouseEvent).metaKey ? pick(item.id) : app.go(item.kind === 'folder' ? `folder/${item.id}` : `item/${item.id}`));
    const el = h('button', {
      type: 'button', class: 'tile', 'data-id': item.id, onclick: open,
      ...(chosen ? { 'aria-pressed': String(chosen.has(item.id)) } : {}),
    }, pictures.get(item.id) ?? shape(item.kind), h('span', { class: 'name', title: item.title }, item.title),
    h('span', { class: 'detail' }, `${KIND_NAMES[item.kind]}, ${sort.by === 'size' ? sizeText(sizes.get(item.id) ?? 0) : changedText(item.changedAt)}${item.favourite ? ', favourite' : ''}`));
    onHold(el, () => pick(item.id));
    onRightClick(el, (at) => itemMenu(item, at));
    return el;
  }

  function draw(): void {
    const shown = sortItems([...items.values()].filter((i) => (gathered ? gathered.match(i) && !trashedBy(i, items) : !i.trashedAt && parentOf(i, items) === parent)), sort, sizes);
    const newButton = button('New', () => void add(), Plus);
    newButton.classList.add('main');
    onHold(newButton, () => void make('quick'));
    const menu = async () => {
      const waiting = (await inbox.all().catch(() => [])).length;
      const to = await choose<string>('Menu', [
        { label: 'My files', value: '', node: Folder }, { label: 'Calendar', value: 'calendar', node: CalendarDays },
        { label: 'Notebooks', value: 'notebooks', node: Notebook }, { label: 'PDFs', value: 'pdfs', node: FileText }, { label: 'Favourites', value: 'favourites', node: Star }, { label: 'Tags', value: 'tags', node: Tag }, { label: 'Trash', value: 'trash', node: Trash2 },
        ...(waiting > 0 ? [{ label: `Shared, waiting (${waiting})`, value: 'shared', node: Inbox }] : []),
        { label: 'Settings', value: 'settings', node: Settings }, { label: syncLine(app.sync.status), value: 'sync', node: RefreshCw },
      ]);
      if (to === 'sync' && app.sync.status.kind === 'ok') void app.sync.now();
      else if (to !== null) app.go(to === 'sync' ? 'settings' : to);
    };
    const header = chosen
      ? h('header', { class: 'bar' },
        h('span', { class: 'title', role: 'status' }, `${chosen.size} chosen`),
        button('Done', () => { chosen = null; draw(); }))
      : h('header', { class: 'bar' },
        gathered ? iconButton(ChevronLeft, 'Back', () => app.go(gathered.back)) : here
          ? iconButton(ChevronLeft, 'Back', () => app.go(path.length > 1 ? `folder/${path.at(-2)!.id}` : ''))
          : iconButton(Menu, 'Menu', () => void menu()),
        h('h1', { class: 'title' }, gathered?.title ?? here?.title ?? 'My files'),
        shown.length > 0 && button('Select', () => { chosen = new Set(); draw(); }),
        iconButton(list ? LayoutGrid : List, list ? 'Show as grid' : 'Show as list', () => { list = !list; remember('list', list); draw(); }),
        button('Sort', () => void changeSort()));
    const allFavourite = chosen !== null && picked().every((i) => i.favourite);
    const holding = chosen !== null ? keepSwitch(picked()) : null;
    // A list being chosen from is not redrawn under the finger.
    screen.toggleAttribute('data-choosing', chosen !== null);
    screen.replaceChildren(
      header,
      notice,
      ...(strip ? [strip] : []),
      shown.length === 0
        ? h('p', { class: 'empty' }, gathered ? gathered.empty : here ? 'Nothing in this folder yet.' : 'Nothing here yet. Tap + New to start a notebook.')
        : h('div', { class: list ? 'items list' : 'items grid' }, ...shown.map(tile)),
      chosen
        ? h('footer', { class: 'bar wraps' }, ...(chosen.size > 0 ? [
          chosen.size === 1 && button('Rename', () => void rename()),
          button('Move', () => void move()),
          button('Tag', () => void tag()),
          button(allFavourite ? 'Not favourite' : 'Favourite', () => void favourite(!allFavourite)),
          picked().every((i) => i.kind !== 'folder') && button('Duplicate', () => void duplicate()),
          chosen.size === 1 && picked()[0]!.kind !== 'folder' && button('Send', () => void send()),
          holding && button(holding.label, () => void keep(holding.on).then(() => { if (chosen) draw(); })),
          button('Trash', () => void trash(), Trash2),
        ].filter((b) => b !== false && b !== null) : []))
        : h('footer', { class: 'bar' }, button('Search', () => app.go('search'), Search), h('span', { class: 'title' }), !gathered && newButton),
    );
  }
  draw();
  void findPictures();
  void keepingOf(app).then((k) => { keeping = k; if (chosen) draw(); }, () => {});
  return screen;
}
