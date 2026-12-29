import type { InkPoint, Page, Placed, Rect } from '../model/types';
import { behind } from './behind';
import { overlaps, union, type Bounds } from './brush';
import { isCard, paintCard } from './cards';
import type { Drawn } from './drawn';
import { boxOnPage, boxOnScreen, tidyAngle, toScreen, type Place, type Spot } from './place';
import type { Change } from './select';

/** Pixels shared by all the pictures in view. */
const MOST_PIXELS = 12e6;
const NOTHING = new Uint8Array();

/** Where a picture's own top left corner lies on the page. `x` and `y` are kept as if it were not turned. */
export function lies({ x, y, w, h, angle }: Pick<Placed, 'x' | 'y' | 'w' | 'h' | 'angle'>): Place {
  const c = Math.cos(angle), s = Math.sin(angle);
  return { scale: 1, angle, x: x + w / 2 - (w / 2) * c + (h / 2) * s, y: y + h / 2 - (w / 2) * s - (h / 2) * c };
}

/** The file it shows, as if it were behind a page of the picture's size. */
export const sheetOf = (o: Pick<Placed, 'w' | 'h' | 'file' | 'sheet' | 'crop'>) =>
  ({ width: o.w, height: o.h, background: { file: o.file ?? '', page: o.sheet ?? 1, rotate: 0 as const, ...(o.crop ? { crop: o.crop } : {}) } });

/** A picture as one more thing drawn on the page, so that circling, moving and undo treat it as they do ink. */
export function pictured(o: Placed): Drawn {
  const place = lies(o), points: InkPoint[] = [];
  // Spread over it, so that it counts as circled when most of it is.
  for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) points.push({ ...toScreen(place, { x: (o.w * i) / 4, y: (o.h * j) / 4 }), pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 });
  return {
    picture: o, points, outlines: [], bounds: boxOnScreen(place, { x0: 0, y0: 0, x1: o.w, y1: o.h }),
    stroke: { id: o.id, page: o.page, layer: o.layer, tool: 'fineliner', color: '#000000', size: 0, brushVersion: 1, seed: 0, input: 'mouse', points: NOTHING },
  };
}

export function movedPicture(o: Placed, c: Change): Placed {
  const { x: sx, y: sy } = c.stretch ?? { x: 1, y: 1 }, ox = Math.cos(o.angle), oy = Math.sin(o.angle);
  // A turned picture stays square at its corners, so each side takes its share of the stretch.
  const w = o.w * c.scale * Math.hypot(ox * sx, oy * sy), h = o.h * c.scale * Math.hypot(oy * sx, ox * sy);
  const angle = c.stretch ? Math.atan2(oy * sy, ox * sx) : o.angle, x = (o.x + o.w / 2 - c.cx) * sx, y = (o.y + o.h / 2 - c.cy) * sy;
  const cos = Math.cos(c.angle) * c.scale, sin = Math.sin(c.angle) * c.scale;
  return { ...o, w, h, angle: tidyAngle(angle + c.angle), x: c.cx + x * cos - y * sin + c.dx - w / 2, y: c.cy + x * sin + y * cos + c.dy - h / 2 };
}

const WHOLE: Rect = { x: 0, y: 0, w: 1, h: 1 };

/** Shows another part of the file. What was showing stays where it is on the page. */
export function cropped(o: Placed, to: Rect): Placed {
  const was = o.crop ?? WHOLE, wide = o.w / was.w, high = o.h / was.h;
  const w = wide * to.w, h = high * to.h;
  const middle = toScreen(lies(o), { x: (to.x - was.x) * wide + w / 2, y: (to.y - was.y) * high + h / 2 });
  const { crop: _, ...rest } = o, whole = to.w > 0.999 && to.h > 0.999;
  return { ...rest, w, h, x: middle.x - w / 2, y: middle.y - h / 2, ...(whole ? {} : { crop: to }) };
}

export function touches(d: Drawn, at: Spot): boolean {
  const o = d.picture;
  if (!o) return false;
  const p = boxOnPage(lies(o), { x0: at.x, y0: at.y, x1: at.x, y1: at.y });
  return p.x0 >= 0 && p.y0 >= 0 && p.x0 <= o.w && p.y0 <= o.h;
}

export function paintPicture(ctx: CanvasRenderingContext2D, o: Placed, area: Bounds): void {
  const place = lies(o), b = boxOnPage(place, area);
  ctx.save();
  ctx.translate(place.x, place.y);
  ctx.rotate(place.angle);
  ctx.beginPath();
  ctx.rect(0, 0, o.w, o.h);
  ctx.clip();
  if (isCard(o)) paintCard(ctx, o); else behind.draw(ctx, sheetOf(o), b);
  ctx.restore();
}

/**
 * Makes the file behind a page, and the pictures on it, ready to draw. Resolves to the part of the
 * page that can now be drawn better, or null. `live` says whether it is still wanted.
 */
export async function ready(page: Pick<Page, 'width' | 'height' | 'background'>, ink: Iterable<Drawn>, scale: number, area: Bounds | null, soon = true, live = () => true): Promise<Bounds | null> {
  const seen = [...ink].flatMap((d) => (d.picture && !isCard(d.picture) && (!area || overlaps(d.bounds, area)) ? [{ o: d.picture, bounds: d.bounds }] : []));
  const fresh: Bounds[] = [];
  const back = page.background ? await behind.want(page, scale, area, soon) : null;
  if (back) fresh.push(back);
  // Pictures of the same page of a file share one drawing, as large as the largest needs.
  const files = new Map<string, { sheet: ReturnType<typeof sheetOf>; scale: number; bounds: Bounds[] }>();
  for (const { o, bounds } of seen) {
    const key = `${o.file}/${o.sheet ?? 1}`, sheet = sheetOf(o), was = files.get(key);
    const k = Math.min(scale, Math.sqrt(MOST_PIXELS / seen.length / (o.w * o.h))), across = (s: typeof sheet, by: number) => (s.width / (s.background.crop?.w ?? 1)) * by;
    if (!was) files.set(key, { sheet, scale: k, bounds: [bounds] });
    else {
      was.bounds.push(bounds);
      if (across(sheet, k) > across(was.sheet, was.scale)) Object.assign(was, { sheet, scale: k });
    }
  }
  for (const f of files.values()) {
    if (!live()) break;
    if (await behind.want(f.sheet, f.scale, null, soon)) fresh.push(...f.bounds);
  }
  return fresh.length > 0 ? union(fresh) : null;
}
