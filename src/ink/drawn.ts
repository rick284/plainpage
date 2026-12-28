import { decodePoints, encodePoints } from '../model/codec';
import { drawText, type TextLayout } from '../text/layout';
import { ulid } from '../model/id';
import type { Id, InkPoint, Page, Stroke } from '../model/types';
import { behind } from './behind';
import { boundsOf, outlinesOf, overlaps, paintOutlines, reachOf, type Bounds, type Outline } from './brush';
import { drawPrint } from './papers';

/** A stroke ready to draw. */
export interface Drawn {
  stroke: Stroke; points: InkPoint[]; outlines: Outline[]; bounds: Bounds;
  /** How far it is shown from where it was written, to stay beside its paragraph. */
  shift?: { x: number; y: number };
}

export function toDrawn(stroke: Stroke, points = decodePoints(stroke.points)): Drawn {
  return { stroke, points, outlines: outlinesOf(points, stroke, stroke.input), bounds: boundsOf(points, reachOf(stroke)) };
}

/**
 * Ink standing in for a stroke that was cut, moved or recoloured. Its id begins with the
 * original's, and ids decide what is drawn on top, so it keeps its place.
 */
export function standIn(from: Drawn, points: InkPoint[], change: Partial<Stroke> = {}): Drawn {
  const id = `${from.stroke.id.split('~')[0]}~${ulid()}`;
  return toDrawn({ ...from.stroke, ...change, id, points: encodePoints(points) });
}

export const PAPER_COLOUR = '#F6F3EA';

type Sheet = Pick<Page, 'width' | 'height' | 'paper' | 'layers' | 'heading' | 'background'>;

/** Which layer a stroke draws on. Ink whose layer has gone shows on the lowest, never vanishes. */
export function layerIndex(page: Pick<Page, 'layers'>, layer: Id): number {
  return Math.max(0, page.layers.findIndex((l) => l.id === layer));
}

/** Visible ink in drawing order: highlighter first, then each layer from the bottom, oldest first. */
export function inOrder(page: Pick<Page, 'layers'>, ink: Iterable<Drawn>, hidden?: ReadonlySet<Id>): Drawn[] {
  const rank = (d: Drawn) => (d.stroke.tool === 'highlighter' ? -1 : layerIndex(page, d.stroke.layer));
  return [...ink]
    .filter((d) => !hidden?.has(d.stroke.id) && page.layers[layerIndex(page, d.stroke.layer)]?.visible !== false)
    .sort((a, b) => rank(a) - rank(b) || (a.stroke.id < b.stroke.id ? -1 : 1));
}

/** Paints part of a page, from ink already put in order. The context must already be scaled to page units. */
export function paintSheet(ctx: CanvasRenderingContext2D, page: Sheet, ordered: readonly Drawn[], area: Bounds, text: TextLayout | null = null): void {
  ctx.fillStyle = PAPER_COLOUR;
  ctx.fillRect(0, 0, page.width, page.height);
  if (page.background) behind.draw(ctx, page, area);
  drawPrint(ctx, page, area);
  const paint = (d: Drawn) => { if (overlaps(d.bounds, area)) paintOutlines(ctx, d.outlines, d.stroke); };
  // Highlighter goes under the words, and all other ink over them.
  const first = text ? ordered.findIndex((d) => d.stroke.tool !== 'highlighter') : 0, over = first < 0 ? ordered.length : first;
  ordered.slice(0, over).forEach(paint);
  if (text) drawText(ctx, text, area);
  ordered.slice(over).forEach(paint);
}

/** The same as `thumbnail`, once the page's file has been read. */
export async function finished(page: Sheet, ink: Iterable<Drawn>, width: number, text: TextLayout | null = null): Promise<HTMLCanvasElement> {
  await behind.want(page, width / page.width, null);
  return thumbnail(page, ink, width, text);
}

/** A picture of a whole page, `width` pixels across. */
export function thumbnail(page: Sheet, ink: Iterable<Drawn>, width: number, text: TextLayout | null = null): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const k = width / page.width;
  canvas.width = width;
  canvas.height = Math.max(1, Math.round(page.height * k));
  const ctx = canvas.getContext('2d', { alpha: false })!;
  // The height is rounded, so the last row may only be part covered by the page.
  ctx.fillStyle = PAPER_COLOUR;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(k, 0, 0, k, 0, 0);
  paintSheet(ctx, page, inOrder(page, ink), { x0: 0, y0: 0, x1: page.width, y1: page.height }, text);
  return canvas;
}

/** The top corner of an empty page, close enough to tell one paper from another. */
export function paperSample(paper: string, page: { width: number; height: number }, width: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const across = 420, k = width / across;
  canvas.width = width;
  canvas.height = Math.round((width * 4) / 3);
  const ctx = canvas.getContext('2d', { alpha: false })!;
  ctx.setTransform(k, 0, 0, k, 0, 0);
  paintSheet(ctx, { ...page, paper, layers: [] }, [], { x0: 0, y0: 0, x1: across, y1: (across * 4) / 3 });
  return canvas;
}
