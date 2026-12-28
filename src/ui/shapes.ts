import type { ItemKind } from '../model/types';

/** Our own shapes: a spine for notebooks, one sheet for quick sheets, a folded corner for PDFs. */
const SHAPES: Record<ItemKind, string> = {
  folder: 'M4 14h14l4 5h22v23H4z',
  notebook: 'M10 4h28v40H10zM16 4v40',
  quick: 'M10 4h28v40H10z',
  pdf: 'M10 4h20l8 8v32H10zM30 4v8h8',
};
export function shape(kind: ItemKind): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', SHAPES[kind]);
  svg.append(path);
  return svg;
}
export const KIND_NAMES: Record<ItemKind, string> = { folder: 'Folder', notebook: 'Notebook', quick: 'Quick sheet', pdf: 'PDF' };
