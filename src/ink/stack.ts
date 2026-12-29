import { orderBetween } from '../model/order';
import type { Id, Page, Stacked } from '../model/types';
import type { TextLayout } from '../text/layout';
import { overlaps, type Bounds } from './brush';
import type { Drawn } from './drawn';
import { distance } from './erase';
import { touches } from './pictures';

/*
 * What lies over what. Everything has a layer and a key that sorts within it. Left alone, pictures
 * are lowest, then highlighter, then typed words, then ink, oldest first. Anything moved by hand
 * carries a place of its own, which sorts between those of the two things it was put between.
 */
type Layers = Pick<Page, 'layers'>;
interface Level { tier: number; key: string }
interface Entry extends Level { d: Drawn | null }

const PICTURE = 'A', MARKER = 'B', WORDS = 'C';

/** Which layer a stroke draws on. Ink whose layer has gone shows on the lowest, never vanishes. */
export function layerIndex(page: Layers, layer: Id): number {
  return Math.max(0, page.layers.findIndex((l) => l.id === layer));
}

const placeOf = (d: Drawn): Stacked | undefined => (d.picture ?? d.stroke).z;
const isLow = (d: Drawn) => d.picture !== undefined || d.stroke.tool === 'highlighter';
const usual = (d: Drawn) => (d.picture ? PICTURE + d.picture.order : (d.stroke.tool === 'highlighter' ? MARKER : WORDS) + d.stroke.id.replaceAll('~', 'z'));

function levelOf(page: Layers, d: Drawn): Level {
  const z = placeOf(d);
  return z ? { tier: layerIndex(page, z.layer), key: z.key } : { tier: isLow(d) ? 0 : layerIndex(page, d.stroke.layer), key: usual(d) };
}
const compare = (a: Entry, b: Entry) => a.tier - b.tier || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) || (!a.d || !b.d || a.d.stroke.id === b.d.stroke.id ? 0 : a.d.stroke.id < b.d.stroke.id ? -1 : 1);
const entry = (page: Layers) => (d: Drawn): Entry => ({ d, ...levelOf(page, d) });

/** From the lowest to the highest, with nothing left out. */
export const stacked = (page: Layers, ink: Iterable<Drawn>): Drawn[] => [...ink].map(entry(page)).sort(compare).map((e) => e.d!);

/** Whether typed words are drawn over it. */
export function behindWords(page: Layers, d: Drawn): boolean {
  const { tier, key } = levelOf(page, d);
  return tier === 0 && key < WORDS;
}

/** Whether nothing on the page lies over it. */
export function isTop(page: Layers, ink: Iterable<Drawn>, d: Drawn): boolean {
  const own = entry(page)(d);
  for (const o of ink) if (o !== d && compare(entry(page)(o), own) > 0) return false;
  return true;
}

/** `d` with a place given to it, or taken away. */
export function withPlace(d: Drawn, z: Stacked | null): Drawn {
  const put = <T extends { z?: Stacked }>({ z: _, ...rest }: T) => (z ? { ...rest, z } : rest) as T;
  return d.picture ? { ...d, picture: put(d.picture) } : { ...d, stroke: put(d.stroke) };
}

/** A place given to ink that was drawn after something was moved up, and only so as to be over it. */
const AFTER = /^(.+)C[0-9A-Z]{26}(?:z.*)?$/;

/** New ink must never land out of sight under something that was brought forward. New pictures and highlighter go over pictures they lie on. */
export function onTopOf(page: Layers, ink: Iterable<Drawn>, d: Drawn): Drawn {
  const own = entry(page)(d), low = isLow(d);
  let top: Entry | null = null;
  for (const o of ink) {
    if (!placeOf(o) || (low && (!o.picture || !overlaps(o.bounds, d.bounds)))) continue;
    const e = entry(page)(o);
    if ((low || e.tier === own.tier) && compare(e, own) > 0 && (!top || compare(e, top) > 0)) top = e;
  }
  if (!top) return d;
  const base = (low ? null : AFTER.exec(top.key)?.[1]) ?? top.key;
  return withPlace(d, { layer: page.layers[top.tier]!.id, key: base + own.key });
}

/** Places over all else on a layer, for copies of things that were moved by hand, given from the lowest up. */
export function overAll(page: Layers, ink: Iterable<Drawn>, layer: Id, list: readonly Drawn[]): Drawn[] {
  const tier = layerIndex(page, layer);
  let key = [...ink].map(entry(page)).filter((e) => e.tier === tier).reduce((top, e) => (e.key > top ? e.key : top), WORDS);
  return list.map((d) => withPlace(d, { layer, key: (key = orderBetween(key, null)) }));
}

export type Arrange = 'front' | 'forward' | 'backward' | 'back';

interface Spot { x: number; y: number }
function cross(a: Spot, b: Spot, c: Spot, d: Spot): boolean {
  const side = (p: Spot, q: Spot, r: Spot) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}
const grown = (b: Bounds, by: number): Bounds => ({ x0: b.x0 - by, y0: b.y0 - by, x1: b.x1 + by, y1: b.y1 + by });

/** Whether two things on a page touch, so that it can be seen which is on top. */
export function meets(a: Drawn, b: Drawn): boolean {
  if (!overlaps(a.bounds, b.bounds)) return false;
  if (a.picture && b.picture) return true;
  if (a.picture || b.picture) { const [o, line] = a.picture ? [a, b] : [b, a]; return line.points.some((p) => touches(o, p)); }
  const near = (a.stroke.size + b.stroke.size) / 2 + 1, p = a.points, q = b.points, reach = grown(b.bounds, near);
  for (let i = 0; i < p.length; i++) {
    const s = p[i]!, t = p[i + 1] ?? s;
    if (Math.max(s.x, t.x) < reach.x0 || Math.min(s.x, t.x) > reach.x1 || Math.max(s.y, t.y) < reach.y0 || Math.min(s.y, t.y) > reach.y1) continue;
    for (let j = 0; j < q.length; j++) {
      const u = q[j]!, v = q[j + 1] ?? u;
      if (distance(s.x, s.y, u, v) < near || distance(u.x, u.y, s, t) < near || cross(s, t, u, v)) return true;
    }
  }
  return false;
}
const onWords = (d: Drawn, text: TextLayout | null) => !!text?.boxes.some((b) => b.lines.some((l) => l.pieces.length > 0)
  && overlaps(d.bounds, { x0: text.left, y0: b.top, x1: text.left + text.width, y1: b.top + b.height }));

/**
 * New places for some of the things on a page, in the order they lie in, or null when there is
 * nothing to pass. One step passes the next thing that touches them, as passing any other would
 * change nothing that can be seen. `seen` leaves out what is on hidden layers.
 */
export function arranged(page: Layers, all: Iterable<Drawn>, seen: ReadonlySet<Drawn>, chosen: ReadonlySet<Drawn>, text: TextLayout | null, how: Arrange): Map<Drawn, Stacked> | null {
  const list: Entry[] = [...[...all].map(entry(page)), { d: null, tier: 0, key: WORDS }].sort(compare);
  const up = how === 'front' || how === 'forward', step = how === 'forward' || how === 'backward';
  if (!up) list.reverse();
  // From here on, "later" is the way they are going.
  const own = list.flatMap((e, i) => (e.d && chosen.has(e.d) ? [i] : []));
  if (own.length === 0) return null;
  const first = own[0]!, last = own.at(-1)!, words = text?.boxes.some((b) => b.lines.some((l) => l.pieces.length > 0)) === true;
  const passed = list.flatMap(({ d }, i) => {
    if (i < first || (d ? !seen.has(d) || chosen.has(d) : !words)) return [];
    if (step && !own.some((k) => k < i && (d ? meets(list[k]!.d!, d) : onWords(list[k]!.d!, text)))) return [];
    return [i];
  });
  if (passed.length === 0) return null;
  const by = list[step ? passed.find((i) => i > last) ?? last : Math.max(last, passed.at(-1)!)]!;
  const bare = (key: string) => key.replace(/0+$/, '');
  const at = list.indexOf(by), rest = list.slice(at + 1).filter((e) => e.tier === by.tier && !(e.d && chosen.has(e.d)));
  let low: string | null, high: string | null;
  if (up) { low = by.key; high = rest.map((e) => bare(e.key)).find((k) => k > low!) ?? null; }
  else { high = bare(by.key); low = rest.map((e) => e.key).find((k) => k < high!) ?? null; }
  const order = up ? own : own.toReversed(), layer = page.layers[by.tier]!.id;
  return new Map(order.map((i) => [list[i]!.d!, { layer, key: (low = orderBetween(low, high)) }]));
}

/** The next thing over or under what is chosen, among those that touch it. */
export function nextTo(page: Layers, seen: Iterable<Drawn>, chosen: readonly Drawn[], way: 'above' | 'below'): Drawn | null {
  const list = stacked(page, seen), own = new Set(chosen);
  if (way === 'below') list.reverse();
  const last = list.findLastIndex((d) => own.has(d));
  return list.slice(last + 1).find((d) => chosen.some((c) => meets(c, d))) ?? null;
}
