import { boxOnScreen, toPage, toScreen } from '../ink/place';
import { boundsOf, type Bounds, union } from '../ink/brush';
import { inOrder, isInk, paintDrawn, PAPER_COLOUR, type Drawn } from '../ink/drawn';
import type { Change } from '../ink/select';
import type { View } from '../ink/View';
import type { Layer } from '../model/types';
import { askCrop } from './crop';
import { askColour, choose } from './dialog';
import { button, h } from './dom';
import type { DocumentSession } from './session';

const EDGE = 40;
const LARGEST = 4096;
const STILL: Change = { cx: 0, cy: 0, scale: 1, angle: 0, dx: 0, dy: 0 };

/** Draws some ink on its own, `scale` pixels to a page unit. */
export function picture(ink: readonly Drawn[], layers: Layer[], area: Bounds, scale: number, paper: boolean): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const w = area.x1 - area.x0, high = area.y1 - area.y0;
  const k = Math.min(scale, LARGEST / w, LARGEST / high);
  canvas.width = Math.max(1, Math.round(w * k));
  canvas.height = Math.max(1, Math.round(high * k));
  const ctx = canvas.getContext('2d')!;
  if (paper) { ctx.fillStyle = PAPER_COLOUR; ctx.fillRect(0, 0, canvas.width, canvas.height); }
  ctx.setTransform(k, 0, 0, k, -area.x0 * k, -area.y0 * k);
  for (const d of inOrder({ layers }, ink)) paintDrawn(ctx, d, area);
  return canvas;
}

export interface SelectionHost {
  stage: HTMLElement;
  view: View;
  session: DocumentSession;
  /** The page moved under the selection. */
  moved(): void;
  copy(ink: readonly Drawn[]): void;
  /** Reads the ink as handwriting. */
  convert(ink: Drawn[]): void;
  say(text: string): void;
  closed(): void;
}

/** Ink or pictures that have been chosen: a box to drag, resize and turn it, and a small menu. */
export class Selection {
  readonly #box = h('div', { class: 'selection', role: 'group', 'aria-label': 'Circled ink' });
  readonly #menu: HTMLElement;
  #change: Change = STILL;
  #area: Bounds;
  #drag: { pointer: number; kind: 'move' | 'size' | 'turn'; x: number; y: number; at: { x: number; y: number } } | null = null;
  #scroller = 0;

  constructor(private readonly to: SelectionHost, private ink: Drawn[]) {
    this.#area = this.#measure();
    for (const corner of ['nw', 'ne', 'se', 'sw', 'turn']) this.#box.append(h('div', { class: `handle ${corner}`, 'data-handle': corner }));
    const { session } = to;
    const move = button('Move to page', () => void this.#toPage());
    move.disabled = session.pages.length < 2;
    this.#menu = h('div', { class: 'selection-menu', role: 'toolbar', 'aria-label': 'Circled ink' },
      button('Cut', () => { to.copy(this.ink); this.#remove(); }),
      button('Copy', () => { to.copy(this.ink); to.say('Copied. Paste is in More, or tap the page with the lasso.'); }),
      button('Duplicate', () => this.#hold(session.paste(this.ink, 40, 40))),
      button('Delete', () => this.#remove()),
      ...(ink.length === 1 && ink[0]!.picture ? [button('Crop', () => void this.#crop())] : []),
      ...(ink.some(isInk) ? [button('Colour', () => void this.#colour()), button('Convert to text', () => to.convert(this.ink.filter(isInk)))] : []),
      button('Copy as image', () => void this.#image()),
      move);
    this.#box.addEventListener('pointerdown', this.#down);
    this.#box.addEventListener('pointermove', this.#move);
    this.#box.addEventListener('pointerup', this.#up);
    this.#box.addEventListener('pointercancel', this.#cancel);
    to.stage.append(this.#box, this.#menu);
    this.place();
  }

  close(): void {
    clearInterval(this.#scroller);
    if (this.#drag) this.to.view.hide(new Set());
    this.#drag = null;
    this.#box.remove();
    this.#menu.remove();
    this.to.closed();
  }

  /** Follows the page when it scrolls or zooms. */
  place(): void {
    const { place } = this.to.view, { scale } = place, a = this.#area, c = this.#change;
    const s = this.#box.style, from = toScreen(place, { x: a.x0, y: a.y0 }), ox = (c.cx - a.x0) * scale, oy = (c.cy - a.y0) * scale;
    s.left = s.top = '0';
    s.width = `${(a.x1 - a.x0) * scale}px`;
    s.height = `${(a.y1 - a.y0) * scale}px`;
    s.transformOrigin = '0 0';
    s.transform = `translate(${from.x}px, ${from.y}px) rotate(${place.angle}rad) translate(${c.dx * scale + ox}px, ${c.dy * scale + oy}px) rotate(${c.angle}rad) scale(${c.scale}) translate(${-ox}px, ${-oy}px)`;
    this.#menu.hidden = this.#drag !== null;
    if (this.#drag) return;
    const room = this.to.stage, gap = 56;
    const { x0: left, y0: top, y1: bottom } = boxOnScreen(place, a), high = this.#menu.offsetHeight;
    // Clear of the ink and its handles: above, or else below, or else at the top.
    const menuTop = top - gap - high >= 0 ? top - gap - high : bottom + 24 + high <= room.clientHeight ? bottom + 24 : 0;
    this.#menu.style.top = `${menuTop}px`;
    this.#menu.style.left = `${Math.max(0, Math.min(left, room.clientWidth - this.#menu.offsetWidth))}px`;
  }

  #measure(): Bounds {
    const area = union(this.ink.map((d) => d.bounds));
    return { x0: area.x0 - 6, y0: area.y0 - 6, x1: area.x1 + 6, y1: area.y1 + 6 };
  }

  #hold(ink: Drawn[]): void {
    this.ink = ink;
    this.#change = STILL;
    this.#area = this.#measure();
    this.place();
  }

  #remove(): void {
    const { ink } = this;
    this.close();
    this.to.session.remove(ink);
  }

  async #colour(): Promise<void> {
    const color = await askColour(this.ink.find(isInk)?.stroke.color ?? '');
    if (color && this.#box.isConnected) this.#hold(this.to.session.recolour(this.ink, color));
  }

  async #crop(): Promise<void> {
    const [only] = this.ink, part = only?.picture && (await askCrop(only.picture));
    if (part && this.#box.isConnected) this.#hold([this.to.session.crop(only!, part)]);
  }

  async #toPage(): Promise<void> {
    const { session } = this.to;
    const id = await choose<string>('Move to page', session.pages.flatMap((p, i) =>
      (i === session.index ? [] : [{ label: `Page ${i + 1}`, value: p.id }])));
    const page = session.pages.find((p) => p.id === id);
    if (!page || !this.#box.isConnected) return;
    const { ink } = this;
    this.close();
    await session.moveInk(ink, page);
    this.to.say(`Moved to page ${session.indexOf(page.id) + 1}.`);
  }

  async #image(): Promise<void> {
    const canvas = picture(this.ink, this.to.session.page.layers, this.#area, 2, true);
    const blob = new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('No picture'))), 'image/png'));
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      this.to.say('Copied as an image.');
    } catch {
      this.to.say('This browser would not copy the image.');
    }
  }

  #spot(at: { x: number; y: number }): { x: number; y: number } {
    const box = this.to.stage.getBoundingClientRect();
    return toPage(this.to.view.place, { x: at.x - box.left, y: at.y - box.top });
  }

  #down = (e: PointerEvent): void => {
    e.preventDefault();
    if (this.#drag) return;
    const handle = (e.target as HTMLElement).dataset['handle'];
    const at = { x: e.clientX, y: e.clientY }, a = this.#area;
    this.#box.setPointerCapture(e.pointerId);
    this.#drag = { pointer: e.pointerId, kind: !handle ? 'move' : handle === 'turn' ? 'turn' : 'size', ...this.#spot(at), at };
    // Corners resize about the opposite corner; turning is about the middle.
    this.#change = {
      ...STILL,
      cx: handle === 'turn' || !handle ? (a.x0 + a.x1) / 2 : handle.includes('w') ? a.x1 : a.x0,
      cy: handle === 'turn' || !handle ? (a.y0 + a.y1) / 2 : handle.includes('n') ? a.y1 : a.y0,
    };
    // The ink itself is lifted off the page while it moves.
    const { view, session } = this.to;
    const lifted = picture(this.ink, session.page.layers, a, view.place.scale * devicePixelRatio, false);
    lifted.className = 'lifted';
    this.#box.prepend(lifted);
    view.hide(new Set(this.ink.map((d) => d.stroke.id)));
    this.#scroller = window.setInterval(this.#scroll, 16);
    this.place();
  };

  #move = (e: PointerEvent): void => {
    if (this.#drag?.pointer !== e.pointerId) return;
    this.#drag.at = { x: e.clientX, y: e.clientY };
    this.#follow();
  };

  #follow(): void {
    const drag = this.#drag!, to = this.#spot(drag.at), c = this.#change;
    if (drag.kind === 'move') this.#change = { ...c, dx: to.x - drag.x, dy: to.y - drag.y };
    if (drag.kind === 'size') {
      const scale = Math.hypot(to.x - c.cx, to.y - c.cy) / Math.hypot(drag.x - c.cx, drag.y - c.cy);
      this.#change = { ...c, scale: Math.min(10, Math.max(0.1, scale)) };
    }
    if (drag.kind === 'turn') {
      const angle = Math.atan2(to.y - c.cy, to.x - c.cx) - Math.atan2(drag.y - c.cy, drag.x - c.cx);
      const quarter = Math.round(angle / (Math.PI / 2)) * (Math.PI / 2);
      this.#change = { ...c, angle: Math.abs(angle - quarter) < 0.05 ? quarter : angle };
    }
    this.place();
  }

  #scroll = (): void => {
    if (this.#drag?.kind !== 'move') return;
    const box = this.to.stage.getBoundingClientRect(), y = this.#drag.at.y - box.top;
    const by = y < EDGE ? 8 : y > box.height - EDGE ? -8 : 0;
    if (by === 0 || this.to.view.moveBy(0, by).y === 0) return;
    this.to.moved();
    this.#follow();
  };

  #up = (e: PointerEvent): void => { if (this.#drag?.pointer === e.pointerId) this.#drop(this.#change); };
  #cancel = (e: PointerEvent): void => { if (this.#drag?.pointer === e.pointerId) this.#drop(STILL); };

  #drop(c: Change): void {
    clearInterval(this.#scroller);
    this.#drag = null;
    this.#change = STILL;
    this.#box.querySelector('.lifted')?.remove();
    const { view, session } = this.to;
    const same = Math.hypot(c.dx, c.dy) < 1 && Math.abs(c.scale - 1) < 0.005 && Math.abs(c.angle) < 0.005;
    const ink = same ? this.ink : session.transform(this.ink, this.#kept(c));
    view.hide(new Set());
    this.#hold(ink);
  }

  /** Ink cannot be dropped wholly off the page, where it could never be seen again. */
  #kept(c: Change): Change {
    const page = this.to.session.page, a = this.#area;
    const cos = Math.cos(c.angle) * c.scale, sin = Math.sin(c.angle) * c.scale;
    const corners = [[a.x0, a.y0], [a.x1, a.y0], [a.x1, a.y1], [a.x0, a.y1]].map(([x, y]) => ({
      x: c.cx + (x! - c.cx) * cos - (y! - c.cy) * sin + c.dx, y: c.cy + (x! - c.cx) * sin + (y! - c.cy) * cos + c.dy,
    }));
    const b = boundsOf(corners, 0), least = 40;
    const back = (low: number, high: number, size: number) => (high < least ? least - high : low > size - least ? size - least - low : 0);
    return { ...c, dx: c.dx + back(b.x0, b.x1, page.width), dy: c.dy + back(b.y0, b.y1, page.height) };
  }
}
