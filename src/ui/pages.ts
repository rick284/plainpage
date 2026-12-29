import { ArrowLeft, ArrowRight, ChevronLeft, CopyPlus, FileOutput, Maximize2, Notebook, Plus, SquareCheck, Trash2, Undo2, SlidersHorizontal } from 'lucide';
import { pageSetup } from './setup';
import { finished } from '../ink/drawn';
import { ulid } from '../model/id';
import { trashedBy } from '../model/library';
import { itemOps } from '../model/make';
import type { Id, Page } from '../model/types';
import type { App } from './context';
import { choose } from './dialog';
import { button, h, iconButton } from './dom';
import { onRightClick, openMenu } from './menu';
import type { DocumentSession } from './session';

const HOLD_MS = 400;
const MOVED = 10;
const THUMB = 136;

export interface PagesView { el: HTMLElement; draw(): void; stop(): void }

/** Every page, small. Tap one to open it, drag to reorder, or choose some to copy, move or delete. */
export function pagesView(app: App, session: DocumentSession, parent: Id | null, open: (index: number) => void, undo: () => void): PagesView {
  const el = h('section', { class: 'pages', 'aria-label': 'Pages' });
  let chosen: Set<Id> | null = null;
  /** Where a run chosen with Shift begins. */
  let from: Id | null = null;
  let drag: { page: Id; before: Id | null } | null = null;
  // Kept while this view is open. Any change makes a new Page object, and so a new picture.
  const pictures = new Map<Page, HTMLElement>();

  const observer = new IntersectionObserver((seen) => {
    for (const { target, isIntersecting } of seen) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      const page = session.pages.find((p) => p.id === (target as HTMLElement).dataset['page']);
      if (page) void session.glance(page).then(({ ink, text }) => finished(page, ink, THUMB * devicePixelRatio, text)).then((picture) => target.replaceChildren(picture));
    }
  });

  function pictureOf(page: Page): HTMLElement {
    let el = pictures.get(page);
    if (!el) {
      el = h('span', { class: 'picture', 'data-page': page.id });
      el.style.aspectRatio = `${page.width} / ${page.height}`;
      pictures.set(page, el);
      observer.observe(el);
    }
    return el;
  }

  function tile(page: Page, i: number): HTMLElement {
    const el = h('button', {
      type: 'button', class: 'thumb', 'data-id': page.id, 'aria-label': `Page ${i + 1}`,
      ...(chosen ? { 'aria-pressed': String(chosen.has(page.id)) } : { 'aria-current': String(i === session.index) }),
      onclick: (e) => {
        const { shiftKey, ctrlKey, metaKey } = e as MouseEvent, a = from ? session.indexOf(from) : -1;
        if (shiftKey && a >= 0) {
          chosen = new Set([...(chosen ?? []), ...session.pages.slice(Math.min(a, i), Math.max(a, i) + 1).map((p) => p.id)]);
          draw();
        } else if (chosen || shiftKey || ctrlKey || metaKey) pick(page.id);
        else open(i);
      },
    }, pictureOf(page), h('span', { class: 'detail' }, String(i + 1)));
    dragging(el, page.id);
    onRightClick(el, (at) => {
      // Among several chosen, it is for all of them.
      const ids = chosen?.has(page.id) && chosen.size > 1 ? new Set(chosen) : new Set([page.id]), one = ids.size === 1, last = session.pages.length - 1;
      const all = ids.size === session.pages.length;
      openMenu(at, one ? `Page ${i + 1}` : `${ids.size} pages`, [
        ...(one ? [{ label: 'Open', run: () => open(i), node: Maximize2 }, { label: chosen?.has(page.id) ? 'Deselect' : 'Select', run: () => pick(page.id), node: SquareCheck, keys: 'Ctrl+click' }, 'line' as const] : []),
        { label: 'Duplicate', run: () => { chosen = null; void session.duplicatePages(ids); }, node: CopyPlus },
        ...(one ? [
          { label: 'Move earlier', run: () => shift(-1, page.id), node: ArrowLeft, off: i === 0 },
          { label: 'Move later', run: () => shift(1, page.id), node: ArrowRight, off: i === last },
        ] : []),
        { label: 'Page setup', run: () => void setup(ids), node: SlidersHorizontal },
        { label: 'Move to another note', run: () => void moveOut(ids), node: FileOutput, off: all },
        'line',
        { label: one ? 'Delete page' : `Delete ${ids.size} pages`, run: () => { chosen = null; session.removePages(ids); }, node: Trash2, off: all },
      ]);
    });
    return el;
  }

  function pick(id: Id): void {
    chosen ??= new Set();
    from = id;
    if (!chosen.delete(id)) chosen.add(id);
    draw();
  }

  /** A pen or mouse drags at once. A finger holds first, so that it can still scroll. */
  function dragging(el: HTMLElement, id: Id): void {
    let timer = 0, from: { x: number; y: number } | null = null, moved = false;
    const begin = (pointer: number) => {
      drag = { page: id, before: id };
      moved = true;
      el.setPointerCapture(pointer);
      el.classList.add('dragged');
    };
    const end = (keep: boolean) => {
      clearTimeout(timer);
      from = null;
      el.classList.remove('dragged');
      const to = drag;
      drag = null;
      mark(null, false);
      if (to && keep && to.before !== id) session.reorder(id, to.before);
    };
    el.addEventListener('pointerdown', (e) => {
      moved = false;
      if (chosen || e.button !== 0) return;
      from = { x: e.clientX, y: e.clientY };
      if (e.pointerType === 'touch') timer = window.setTimeout(() => begin(e.pointerId), HOLD_MS);
    });
    el.addEventListener('pointermove', (e) => {
      if (!from) return;
      const far = Math.hypot(e.clientX - from.x, e.clientY - from.y) > MOVED;
      if (!drag && far) {
        if (e.pointerType === 'touch') { clearTimeout(timer); from = null; return; }
        begin(e.pointerId);
      }
      if (!drag) return;
      const over = document.elementsFromPoint(e.clientX, e.clientY).map((x) => x.closest<HTMLElement>('.thumb')).find((x) => x);
      if (!over) return;
      const box = over.getBoundingClientRect(), after = e.clientX > box.left + box.width / 2;
      const at = session.indexOf(over.dataset['id']!);
      drag.before = after ? session.pages[at + 1]?.id ?? null : over.dataset['id']!;
      // Dropping just after itself is no move at all.
      if (session.indexOf(id) + 1 === at + (after ? 1 : 0)) drag.before = id;
      mark(drag.before === id ? null : over, after);
    });
    el.addEventListener('pointerup', () => end(true));
    el.addEventListener('pointercancel', () => end(false));
    el.addEventListener('click', (e) => { if (moved) { e.stopImmediatePropagation(); moved = false; } }, { capture: true });
  }

  function mark(over: HTMLElement | null, after: boolean): void {
    for (const t of el.querySelectorAll('.thumb')) t.classList.remove('before', 'after');
    over?.classList.add(after ? 'after' : 'before');
  }
  // Once a page is picked up, the finger moves it and no longer scrolls.
  el.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false });

  async function setup(ids: ReadonlySet<Id>): Promise<void> {
    const said = await pageSetup(session, ids);
    pictures.clear();
    draw();
    if (said) await choose(said, []);
  }

  async function moveOut(ids: ReadonlySet<Id>): Promise<void> {
    const items = await app.store.items(), all = new Map(items.map((i) => [i.id, i]));
    const targets = items.filter((i) => i.id !== session.item && !trashedBy(i, all) && (i.kind === 'notebook' || i.kind === 'quick'));
    const to = await choose<Id>('Move to', [
      { label: 'New notebook', value: '', node: Plus }, ...targets.map((i) => ({ label: i.title, value: i.id, node: Notebook })),
    ]);
    if (to === null) return;
    const id = to || ulid();
    if (!to) app.saver.save(itemOps(id, { kind: 'notebook', parent, title: 'Moved pages' }));
    chosen = null;
    await session.movePagesTo(id, ids);
  }

  function shift(by: -1 | 1, id = [...chosen!][0]!): void {
    const i = session.indexOf(id);
    session.reorder(id, by < 0 ? session.pages[i - 1]!.id : session.pages[i + 2]?.id ?? null);
  }

  function draw(): void {
    const ids = new Set(session.pages.map((p) => p.id));
    if (chosen) chosen = new Set([...chosen].filter((id) => ids.has(id)));
    const undoButton = iconButton(Undo2, 'Undo', () => { pictures.clear(); undo(); });
    undoButton.disabled = !session.canUndo;
    const some = chosen !== null && chosen.size > 0, all = chosen?.size === ids.size;
    const at = chosen?.size === 1 ? session.indexOf([...chosen][0]!) : -1;
    const limit = (b: HTMLButtonElement, off: boolean) => { b.disabled = off; return b; };
    const scrolled = el.querySelector('.thumbs')?.scrollTop ?? null;
    const grid = h('div', { class: 'thumbs' }, ...session.pages.map(tile));
    el.replaceChildren(
      h('header', { class: 'bar' },
        !chosen && iconButton(ChevronLeft, 'Back to page', () => open(session.index)),
        h('span', { class: 'title', role: 'status' }, chosen ? `${chosen.size} chosen` : 'Pages'),
        undoButton,
        chosen ? button('Done', () => { chosen = null; draw(); }) : button('Select', () => { chosen = new Set(); draw(); })),
      grid,
      h('footer', { class: 'bar wraps' }, ...(chosen ? [
        limit(button('Earlier', () => shift(-1)), at < 1),
        limit(button('Later', () => shift(1)), at < 0 || at === ids.size - 1),
        limit(button('Duplicate', () => { const c = chosen!; chosen = null; void session.duplicatePages(c); }), !some),
        limit(button('Page setup', () => void setup(chosen!)), !some),
        limit(button('Move', () => void moveOut(chosen!)), !some || all),
        limit(button('Delete', () => { const c = chosen!; chosen = null; session.removePages(c); }, Trash2), !some || all),
      ] : [h('span', { class: 'title' }), button('New page', () => session.addPage(), Plus)])));
    if (scrolled === null) grid.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'center' });
    else grid.scrollTop = scrolled;
  }

  return { el, draw, stop: () => observer.disconnect() };
}
