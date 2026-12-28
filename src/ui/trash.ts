import { ChevronLeft } from 'lucide';
import { finished } from '../ink/drawn';
import { daysLeft, parentOf, TRASH_DAYS, trashedBy } from '../model/library';
import { itemOps } from '../model/make';
import type { DeletedPage, StoredItem } from '../model/reduce';
import type { NewOp } from '../store/store';
import type { App } from './context';
import { choose } from './dialog';
import { h, iconButton } from './dom';
import { lookAt } from './session';
import { KIND_NAMES, shape } from './shapes';

const left = (since: number) => { const n = daysLeft(since); return `${n} ${n === 1 ? 'day' : 'days'} left`; };

/** Things put in Trash, and pages deleted from notebooks, for 30 days. */
export async function trashScreen(app: App): Promise<HTMLElement> {
  const list = await app.store.items(), items = new Map(list.map((i) => [i.id, i]));
  const things = list.filter((i) => i.trashedAt && daysLeft(Math.max(i.trashedAt, i.changedAt)) > 0).sort((a, b) => b.trashedAt! - a.trashedAt!);
  const pages: (DeletedPage & { picture: HTMLElement; from: StoredItem })[] = [];
  for (const d of await app.store.deletedPages()) {
    const from = items.get(d.page.item);
    if (!from || daysLeft(d.removedAt) <= 0) continue;
    const content = await app.store.content(d.page.id);
    // Blank pages, such as one added and undone, are not worth showing.
    if (content.strokes.length + content.blocks.length + content.placed.length === 0 && !d.page.background) continue;
    const { ink, text } = lookAt(d.page, content);
    const picture = h('span', { class: 'picture' }, await finished(d.page, ink, Math.round(56 * devicePixelRatio), text));
    pages.push({ ...d, picture, from });
  }

  /** Something still inside Trash would not be seen, so it comes out to the top. */
  const comeBack = (item: StoredItem): NewOp[] => {
    const above = items.get(parentOf(item, items) ?? '');
    return itemOps(item.id, { trashedAt: undefined as never, ...(above && trashedBy(above, items) ? { parent: null } : {}) });
  };
  async function restore(title: string, ops: NewOp[]): Promise<void> {
    if (!(await choose(title, [{ label: 'Restore', value: true }]))) return;
    app.saver.save(ops);
    await app.saver.idle();
    app.go('trash');
  }
  const row = (picture: Element, name: string, detail: string, onclick: () => void) =>
    h('button', { type: 'button', class: 'tile', onclick }, picture, h('span', { class: 'name', title: name }, name), h('span', { class: 'detail' }, detail));

  return h('main', { class: 'files' },
    h('header', { class: 'bar' }, iconButton(ChevronLeft, 'Back', () => app.go('')), h('h1', { class: 'title' }, 'Trash')),
    things.length + pages.length === 0
      ? h('p', { class: 'empty' }, `Nothing in Trash. Things stay here for ${TRASH_DAYS} days.`)
      : h('div', { class: 'items list' },
        ...things.map((i) => row(shape(i.kind), i.title, `${KIND_NAMES[i.kind]}, ${left(Math.max(i.trashedAt!, i.changedAt))}`, () => void restore(i.title, comeBack(i)))),
        ...pages.map(({ page, removedAt, picture, from }) => {
          const { changedAt: _, ...p } = page;
          const holder = trashedBy(from, items);
          return row(picture, `Page from ${from.title}`, `Page, ${left(removedAt)}`,
            () => void restore(`Page from ${from.title}`, [{ t: 'page.put', p }, ...(holder ? comeBack(holder) : [])]));
        })));
}
