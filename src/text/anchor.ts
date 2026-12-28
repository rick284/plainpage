import { moved } from '../ink/select';
import { toDrawn, type Drawn } from '../ink/drawn';
import { decodePoints } from '../model/codec';
import type { Id, Stroke } from '../model/types';
import type { TextLayout } from './layout';

const NONE = { x: 0, y: 0 };

/** How far ink has moved from where it was written, because the words above it changed. */
function shiftOf(stroke: Stroke, from: { x: number; y: number }, text: TextLayout | null): { x: number; y: number } {
  const box = stroke.anchor && text?.byId.get(stroke.anchor.block);
  return box ? { x: text!.left + stroke.anchor!.dx - from.x, y: box.top + stroke.anchor!.dy - from.y } : NONE;
}

function shifted(d: Drawn, to: { x: number; y: number }): Drawn {
  const now = d.shift ?? NONE, dx = to.x - now.x, dy = to.y - now.y;
  if (dx === 0 && dy === 0) return d;
  return { ...toDrawn(d.stroke, moved(d.points, { cx: 0, cy: 0, scale: 1, angle: 0, dx, dy })), shift: to };
}

/** The same ink, where it belongs beside the words as they are now. */
export function beside(d: Drawn, text: TextLayout | null): Drawn {
  const first = d.points[0];
  if (!d.stroke.anchor || !first) return d;
  const now = d.shift ?? NONE;
  return shifted(d, shiftOf(d.stroke, { x: first.x - now.x, y: first.y - now.y }, text));
}

/** Saved ink, ready to draw. */
export const placed = (stroke: Stroke, text: TextLayout | null): Drawn => beside(toDrawn(stroke, decodePoints(stroke.points)), text);

/** Ties new ink to the paragraph it starts beside, or to `block` if given. Ink starting clear of the words is free. */
export function tied(d: Drawn, text: TextLayout | null, block?: Id): Drawn {
  const { anchor: _, ...stroke } = d.stroke, { shift: __, ...rest } = d, first = d.points[0];
  const box = first && (block !== undefined ? text?.byId.get(block) : text?.boxes.find((b) => first.y >= b.top && first.y < b.top + b.height));
  return { ...rest, stroke: box ? { ...stroke, anchor: { block: box.id, dx: first.x - text!.left, dy: first.y - box.top } } : stroke };
}
