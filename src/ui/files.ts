import { FileText, FolderPlus, LayoutGrid, List, Menu, Notebook, Plus, Settings, Folder, ChevronLeft } from 'lucide';
import { ulid } from '../model/id';
import { itemOps } from '../model/make';
import type { StoredItem } from '../model/reduce';
import type { Id, ItemKind } from '../model/types';
import { recall, remember, type App } from './context';
import { askName, choose } from './dialog';
import { button, h, iconButton } from './dom';
import { moveTargets, parentOf, pathTo, sortItems, type Sort, type SortBy } from './library';

const HOLD_MS = 500;
const HOLD_MOVE = 10;

const today = () => new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const now = () => new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

function changedText(time: number): string {
  const day = new Date(time).toDateString() === new Date().toDateString();
  return new Date(time).toLocaleString(undefined, day ? { hour: 'numeric', minute: '2-digit' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Our own shapes: a spine for notebooks, one sheet for quick sheets, a folded corner for PDFs. */
const SHAPES: Record<ItemKind, string> = {
  folder: 'M4 14h14l4 5h22v23H4z',
  notebook: 'M10 4h28v40H10zM16 4v40',
  quick: 'M10 4h28v40H10z',
  pdf: 'M10 4h20l8 8v32H10zM30 4v8h8',
};
function shape(kind: ItemKind): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', SHAPES[kind]);
  svg.append(path);
  return svg;
}
const KIND_NAMES: Record<ItemKind, string> = { folder: 'Folder', notebook: 'Notebook', quick: 'Quick sheet', pdf: 'PDF' };

/** Calls `held` after a still press. The click that follows a hold is swallowed. */
function onHold(el: HTMLElement, held: () => void): void {
  let timer = 0, x = 0, y = 0, fired = false;
  el.addEventListener('pointerdown', (e) => {
    fired = false;
    [x, y] = [e.clientX, e.clientY];
    timer = window.setTimeout(() => { fired = true; held(); }, HOLD_MS);
  });
  el.addEventListener('pointermove', (e) => { if (Math.hypot(e.clientX - x, e.clientY - y) > HOLD_MOVE) clearTimeout(timer); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(type, () => clearTimeout(timer));
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener('click', (e) => { if (fired) { e.stopImmediatePropagation(); e.preventDefault(); fired = false; } }, { capture: true });
}

export async function filesScreen(app: App, folder: Id | null): Promise<HTMLElement> {
  const items = new Map((await app.store.items()).map((item) => [item.id, item]));
  const path = pathTo(folder, items);
  const here = path.at(-1) ?? null;
  const parent = here?.id ?? null;
  let sort = recall<Sort>('sort', { by: 'changed', reverse: false });
  let list = recall('list', false);
  let chosen: Set<Id> | null = null;
  const screen = h('main', { class: 'files' });

  const save = async (ops: ReturnType<typeof itemOps>) => { app.saver.save(ops); await app.saver.idle(); };
  const reload = () => app.go(here ? `folder/${here.id}` : '');

  async function make(kind: 'notebook' | 'quick' | 'folder'): Promise<void> {
    const title = kind === 'quick'
      ? `${today()}, ${now()}`
      : await askName(kind === 'folder' ? 'New folder' : 'New notebook', kind === 'folder' ? 'Folder' : `Notebook ${today()}`, 'Create');
    if (title === null) return;
    const id = ulid();
    app.saver.save(itemOps(id, { kind, parent, title }));
    app.go(kind === 'folder' ? `folder/${id}` : `item/${id}`);
  }

  async function add(): Promise<void> {
    const kind = await choose<'notebook' | 'quick' | 'folder'>('New', [
      { label: 'Notebook', value: 'notebook', node: Notebook },
      { label: 'Quick sheet', value: 'quick', node: FileText },
      { label: 'Folder', value: 'folder', node: FolderPlus },
    ]);
    if (kind) await make(kind);
  }

  async function changeSort(): Promise<void> {
    const mark = (by: SortBy) => (sort.by === by ? (sort.reverse ? ' (reversed)' : ' (now)') : '');
    const by = await choose<SortBy>('Sort by', [
      { label: `Last changed${mark('changed')}`, value: 'changed' },
      { label: `Name${mark('name')}`, value: 'name' },
      { label: `Type${mark('type')}`, value: 'type' },
    ]);
    if (!by) return;
    sort = { by, reverse: by === sort.by && !sort.reverse };
    remember('sort', sort);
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

  function pick(id: Id): void {
    chosen ??= new Set();
    if (!chosen.delete(id)) chosen.add(id);
    draw();
  }

  function tile(item: StoredItem): HTMLElement {
    const open = () => (chosen ? pick(item.id) : app.go(item.kind === 'folder' ? `folder/${item.id}` : `item/${item.id}`));
    const el = h('button', {
      type: 'button', class: 'tile', onclick: open,
      ...(chosen ? { 'aria-pressed': String(chosen.has(item.id)) } : {}),
    }, shape(item.kind), h('span', { class: 'name', title: item.title }, item.title),
    h('span', { class: 'detail' }, `${KIND_NAMES[item.kind]}, ${changedText(item.changedAt)}`));
    onHold(el, () => pick(item.id));
    return el;
  }

  function draw(): void {
    const shown = sortItems([...items.values()].filter((i) => !i.trashedAt && parentOf(i, items) === parent), sort);
    const newButton = button('New', () => void add(), Plus);
    newButton.classList.add('main');
    onHold(newButton, () => void make('quick'));
    const menu = async () => {
      const to = await choose<string>('Menu', [
        { label: 'My files', value: '', node: Folder }, { label: 'Settings', value: 'settings', node: Settings },
      ]);
      if (to !== null) app.go(to);
    };
    const header = chosen
      ? h('header', { class: 'bar' },
        h('span', { class: 'title', role: 'status' }, `${chosen.size} chosen`),
        chosen.size === 1 && button('Rename', () => void rename()),
        chosen.size > 0 && button('Move', () => void move()),
        button('Done', () => { chosen = null; draw(); }))
      : h('header', { class: 'bar' },
        here
          ? iconButton(ChevronLeft, 'Back', () => app.go(path.length > 1 ? `folder/${path.at(-2)!.id}` : ''))
          : iconButton(Menu, 'Menu', () => void menu()),
        h('h1', { class: 'title' }, here?.title ?? 'My files'),
        shown.length > 0 && button('Select', () => { chosen = new Set(); draw(); }),
        iconButton(list ? LayoutGrid : List, list ? 'Show as grid' : 'Show as list', () => { list = !list; remember('list', list); draw(); }),
        button('Sort', () => void changeSort()));
    screen.replaceChildren(
      header,
      shown.length === 0
        ? h('p', { class: 'empty' }, here ? 'Nothing in this folder yet.' : 'Nothing here yet. Tap + New to start a notebook.')
        : h('div', { class: list ? 'items list' : 'items grid' }, ...shown.map(tile)),
      h('footer', { class: 'bar' }, h('span', { class: 'title' }), newButton),
    );
  }
  draw();
  return screen;
}
