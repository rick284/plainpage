import type { NewOp, PageContent } from '../store/store';
import { ulid } from './id';
import { itemOps } from './make';
import type { StoredItem, StoredPage } from './reduce';
import type { Id, Item } from './types';

/** A whole note again, with everything new, so changing one never changes the other. */
export function copyItem(item: StoredItem, title: string, pages: readonly { page: StoredPage; content: PageContent }[]): { id: Id; ops: NewOp[] } {
  const { id: _, changedAt: __, trashedAt: ___, doc: ______, ...fields } = item, id = ulid();
  // Two notes may not both keep one Doc.
  const ops: NewOp[] = itemOps(id, { ...fields, title, favourite: false } as Partial<Item>);
  for (const { page: { changedAt: ____, event: _____, ...page }, content } of pages) {
    // The calendar goes on opening the first note.
    const to = ulid(), names = new Map(content.blocks.map((b) => [b.id, ulid()]));
    ops.push({ t: 'page.put', p: { ...page, id: to, item: id } });
    for (const { conflictWith: _c, ...b } of content.blocks) ops.push({ t: 'block.put', b: { ...b, id: names.get(b.id)!, page: to } });
    for (const o of content.placed) ops.push({ t: 'placed.put', o: { ...o, id: ulid(), page: to } });
    for (const { anchor, ...s } of content.strokes) {
      const block = anchor && names.get(anchor.block);
      ops.push({ t: 'stroke.add', s: { ...s, id: ulid(), page: to, ...(block ? { anchor: { ...anchor, block } } : {}) } });
    }
  }
  return { id, ops };
}
