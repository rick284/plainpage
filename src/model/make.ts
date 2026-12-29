import { ulid } from './id';
import { orderBetween } from './order';
import type { Id, Item, Layer, Page, Space, TextWidth } from './types';

export interface PageSize { id: string; name: string; width: number; height: number; mm: readonly [number, number] }

/** Page units in a millimetre, so ink and printed lines are the same real size on every paper. */
export const PER_MM = 9;
const paperSize = (id: string, name: string, across: number, down: number): PageSize =>
  ({ id, name, width: Math.round(across * PER_MM), height: Math.round(down * PER_MM), mm: [across, down] });

export const PHONE_PAGE: PageSize = { id: 'pocket', name: 'Pocket', width: 954, height: 1696, mm: [106, 188] };
export const SURFACE_PAGE: PageSize = { id: 'notebook', name: 'Notebook', width: 1620, height: 2160, mm: [180, 240] };

/** Every width is different, so a page's size is known from its width even after it has been made longer. */
export const PAGE_SIZES: readonly PageSize[] = [
  PHONE_PAGE, SURFACE_PAGE,
  paperSize('a3', 'A3', 297, 420), paperSize('a4', 'A4', 210, 297), paperSize('a5', 'A5', 148, 210), paperSize('a6', 'A6', 105, 148),
  paperSize('b5', 'B5', 176, 250), paperSize('letter', 'Letter', 215.9, 279.4),
  // A tenth of a millimetre wider than Letter, which it otherwise matches.
  { ...paperSize('legal', 'Legal', 215.9, 355.6), width: 1944 },
  paperSize('tabloid', 'Tabloid', 279.4, 431.8),
];

/**
 * The same papers on their side, in the same order. Each is a tenth of a millimetre wider than it
 * should be, because A5 on its side is otherwise exactly as wide as upright A4.
 */
export const LANDSCAPE: readonly PageSize[] = PAGE_SIZES.map((s) =>
  ({ id: `${s.id}-landscape`, name: s.name, width: s.height + 1, height: s.width, mm: [s.mm[1], s.mm[0]] }));

export const ALL_SIZES: readonly PageSize[] = [...PAGE_SIZES, ...LANDSCAPE];

export const sizeOf = (page: { width: number; space?: Space }): PageSize | undefined => { const width = bareWidth(page); return ALL_SIZES.find((s) => s.width === width); };

/** The page without any blank margins added to it. */
export const bareWidth = ({ width, space }: { width: number; space?: Space }): number => width - (space ? space.left + space.right : 0);
export const bareHeight = ({ height, space }: { height: number; space?: Space }): number => height - (space ? space.top + space.bottom : 0);

/** Points, 72 to the inch. Standard papers print at their true size. The two screen shapes print as wide as A4 held the same way. */
export function printSize(page: { width: number; height: number; space?: Space }): { width: number; height: number } {
  const size = sizeOf(page);
  const screen = !size || size.name === PHONE_PAGE.name || size.name === SURFACE_PAGE.name;
  const bare = !screen ? (size.mm[0] * 72) / 25.4 : size && LANDSCAPE.includes(size) ? 842 : 595, width = (bare * page.width) / bareWidth(page);
  return { width, height: (width * page.height) / page.width };
}

/** What a new note's first page is like. */
export interface PageStyle { width: number; height: number; paper?: string; textWidth?: TextWidth }

/** Words run right across a new page, unless a column was chosen for the page before it. */
export function newPage(item: Id, { width, height, paper = 'plain', textWidth }: PageStyle, after: Page | null): Page {
  const layer: Layer = { id: ulid(), name: 'Ink', visible: true };
  return { id: ulid(), item, order: orderBetween(after?.order ?? null, null), width, height, paper, textWidth: textWidth ?? after?.textWidth ?? 'full', layers: [layer] };
}

/** An item is made one field at a time, so later changes to different fields never clash. */
export function itemOps(id: Id, fields: Partial<Omit<Item, 'id'>>) {
  return Object.entries(fields).map(([field, value]) => ({ t: 'item.set' as const, id, field, value }));
}
