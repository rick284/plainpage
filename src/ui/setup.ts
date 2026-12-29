import { thumbnail } from '../ink/drawn';
import { bareHeight, bareWidth, LANDSCAPE, PAGE_SIZES, sizeOf } from '../model/make';
import { isPlanner, kindOf, onward } from '../model/planner';
import { canHaveMargin, joinPaper, LINES, splitPaper } from '../model/tools';
import type { Id, Page, TextWidth } from '../model/types';
import { layoutText } from '../text/layout';
import { show } from './dialog';
import { button, h } from './dom';
import { PlannerOptions } from './planner';
import { heightFor, type DocumentSession } from './session';

/** Room left under the last thing on a page. */
const FOOT = 96;
interface Choice { paper: string; size: { width: number; height: number } | null; /** Null leaves each page as it is. */ textWidth: TextWidth | null; all: boolean }

/**
 * Asks how pages should be, and makes them so as one step. `ids` are pages chosen beforehand; without
 * them it is for the page being shown, or all. Returns something to say, if anything needs saying.
 */
export async function pageSetup(session: DocumentSession, ids: ReadonlySet<Id> | null): Promise<string | null> {
  const first = ids ? session.pages.find((p) => ids.has(p.id)) ?? session.page : session.page;
  const choice = await ask(first, ids ? ids.size : 1, ids ? 0 : session.pages.length);
  if (!choice) return null;
  const pages = session.pages.filter((p) => choice.all || (ids ? ids.has(p.id) : p === session.page));
  // Planners with dates follow on from one another.
  const changes = new Map<Id, Partial<Page>>(), here = pages.indexOf(first);
  let small = 0, files = 0;
  for (const [i, page] of pages.entries()) {
    const paper = onward(choice.paper, i - here);
    const change: Partial<Page> = page.paper === paper ? {} : { paper };
    // One never asked about has a column. Choosing that is kept too, for the pages added after it.
    if (choice.textWidth && choice.textWidth !== page.textWidth) change.textWidth = choice.textWidth;
    const fitted = choice.size && await resized(session, { ...page, ...change }, choice.size);
    if (fitted === 'file') files++;
    else if (fitted === 'small') small++;
    else if (fitted) {
      if (fitted.width !== page.width) change.width = fitted.width;
      if (fitted.height !== page.height) change.height = fitted.height;
    }
    // The words may now need more lines.
    const now = { ...page, ...change }, height = heightFor(now, session.text(page));
    if (height > now.height) change.height = height;
    if (Object.keys(change).length > 0) changes.set(page.id, change);
  }
  session.setPages(changes);
  const kept = (n: number) => (pages.length === 1 ? 'This page kept its size' : `${n} ${n === 1 ? 'page' : 'pages'} kept their size`);
  return [
    small > 0 && `${kept(small)}, because what is on it would go past the edge. Move or shrink that first.`,
    files > 0 && `${kept(files)}, because it comes from a file.`,
  ].filter(Boolean).join(' ') || null;
}

/** Nothing on a page may ever end up past its edge, where it could not be seen. */
async function resized(session: DocumentSession, page: Page, size: { width: number; height: number }): Promise<{ width: number; height: number } | 'small' | 'file'> {
  const standard = sizeOf(page);
  if (standard?.width === size.width) return page;
  if (page.background) return 'file';
  // Margins added to it stay as wide as they are.
  size = { width: size.width + page.width - bareWidth(page), height: size.height + page.height - bareHeight(page) };
  const ink = [...(await session.ink(page)).values()];
  if (size.width < page.width && (page.heading || ink.some((d) => d.bounds.x1 > size.width && d.bounds.x0 < page.width))) return 'small';
  const text = layoutText({ ...page, ...size }, session.text(page)), lowest = Math.max(text?.bottom ?? 0, ...ink.map((d) => Math.min(d.bounds.y1, page.height)));
  // Too long is no trouble: the page is made longer.
  return { width: size.width, height: Math.max(size.height, lowest > 0 ? Math.ceil(lowest + FOOT) : 0) };
}

function ask(page: Page, count: number, everything: number): Promise<Choice | null> {
  const start = splitPaper(page.paper), standard = sizeOf(page);
  let lines = kindOf(start.lines), { margin } = start, landscape = bareWidth(page) > bareHeight(page), resize = false, textWidth: TextWidth | null = null, size = (landscape ? LANDSCAPE : PAGE_SIZES).findIndex((s) => s === standard), all = false;
  const sample = h('div', { class: 'preview' }), measure = h('span', { class: 'detail', role: 'status' });
  const plan = new PlannerOptions(page.paper, () => draw());
  const paper = () => (isPlanner(lines) ? plan.paper : joinPaper(lines, margin));
  const press = (b: HTMLElement, on: boolean) => b.setAttribute('aria-pressed', String(on));
  const now = () => (size < 0 ? null : (landscape ? LANDSCAPE : PAGE_SIZES)[size]!);
  const rules = LINES.map(([id, name]) => button(name, () => { lines = id; plan.choose(id); draw(); }));
  const sides = ['No margin', 'Margin line'].map((name, i) => button(name, () => { margin = i === 1; draw(); }));
  const widths = (['full', 'column'] as const).map((w) => button(w === 'full' ? 'Full page' : 'Column', () => { textWidth = w; draw(); }));
  const sizes = PAGE_SIZES.map((s, i) => button(s.name, () => { size = i; resize = true; draw(); }));
  const ways = ['Portrait', 'Landscape'].map((name, i) => button(name, () => { landscape = i === 1; resize = true; if (size < 0) size = 0; draw(); }));
  const whom = [count > 1 ? `These ${count} pages` : 'This page', `All ${everything} pages`].map((name, i) => button(name, () => { all = i === 1; draw(); }));
  const draw = () => {
    rules.forEach((b, i) => press(b, LINES[i]![0] === lines));
    sides.forEach((b, i) => { press(b, (i === 1) === (margin && canHaveMargin(lines))); b.disabled = !canHaveMargin(lines); });
    widths.forEach((b, i) => press(b, (i === 0) === ((textWidth ?? page.textWidth) === 'full')));
    sizes.forEach((b, i) => { press(b, i === size); b.disabled = !!page.background; });
    ways.forEach((b, i) => { press(b, (i === 1) === landscape); b.disabled = !!page.background; });
    whom.forEach((b, i) => press(b, (i === 1) === all));
    const s = now(), shape = s ?? { width: bareWidth(page), height: bareHeight(page) };
    measure.textContent = page.background ? 'Set by the file' : s ? `${s.mm[0]} × ${s.mm[1]} mm` : 'Its own size';
    sample.replaceChildren(thumbnail({ width: shape.width, height: shape.height, paper: paper(), layers: [] }, [], Math.round(180 * devicePixelRatio)));
  };
  draw();
  const group = (name: string, kind: string, buttons: HTMLElement[]) => h('div', { class: kind, role: 'group', 'aria-label': name }, ...buttons);
  return show<Choice>('Page setup', [
    sample,
    h('h3', {}, 'Lines'), group('Lines', 'thirds', rules), plan.el,
    h('h3', {}, 'Margin'), group('Margin', 'ways', sides),
    h('h3', {}, 'Text width'), group('Text width', 'ways', widths),
    h('div', { class: 'size-name' }, h('h3', {}, 'Size'), measure), group('Size', 'sizes', sizes), group('Which way up', 'ways', ways),
    ...(everything > 1 ? [h('h3', {}, 'For'), group('For', 'ways', whom)] : []),
  ], (close) => {
    const done = button('Apply', () => { const s = now(); close({ paper: paper(), size: resize && s ? { width: s.width, height: s.height } : null, textWidth, all }); });
    done.classList.add('main');
    return [button('Cancel', () => close(null)), done];
  });
}
