import { newPage, type PageStyle } from '../model/make';
import { ulid } from '../model/id';
import type { Block, Id, Page } from '../model/types';
import { numbered, type Draft } from './blocks';
import { layoutText } from './layout';

/** Room left under the last line. */
const FOOT = 96;

/** Lays paragraphs over as many pages as they need. One too long for a page has a longer page to itself. */
export function overPages(item: Id, style: PageStyle, drafts: readonly Draft[]): { page: Page; blocks: Block[] }[] {
  const out: { page: Page; blocks: Block[] }[] = [];
  let rest = drafts.map((d) => ({ ...d, id: ulid() }));
  do {
    const page = newPage(item, style, out.at(-1)?.page ?? null), all = numbered(page.id, rest, []), boxes = layoutText(page, all)?.boxes ?? [];
    const over = boxes.findIndex((b) => b.top + b.height + FOOT > page.height);
    let take = over < 0 ? rest.length : Math.max(1, over);
    // A heading goes with what follows it.
    while (over > 1 && take > 1 && ['title', 'heading'].includes(rest[take - 1]!.style)) take--;
    const last = boxes[take - 1], foot = last ? last.top + last.height + FOOT : 0;
    out.push({ page: foot > page.height ? { ...page, height: Math.ceil(foot) } : page, blocks: all.slice(0, take) });
    rest = rest.slice(take);
  } while (rest.length > 0);
  return out;
}
