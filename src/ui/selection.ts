import { boxOnScreen, toPage, toScreen } from '../ink/place';
import { boundsOf, type Bounds, union } from '../ink/brush';
import { inOrder, isInk, paintDrawn, PAPER_COLOUR, type Drawn } from '../ink/drawn';
import { wordAround, type Change, moved } from '../ink/select';
import { isCard, pageIn } from '../ink/cards';
import type { Arrange } from '../ink/stack';
import type { View } from '../ink/View';
import type { Layer } from '../model/types';
import { askCrop } from './crop';
import { askColour, choose } from './dialog';
import { button, h, iconButton } from './dom';
import type { MenuEntry } from './menu';
import { BoxSelect, BringToFront, SquareDashedMousePointer, X, ClipboardCopy, Copy, CopyPlus, Crop, ExternalLink, FileOutput, Palette, Scissors, Trash2, Type } from 'lucide';
import type { DocumentSession } from './session';

const EDGE = 40;
const LARGEST = 4096;
/** On screen. Anything smaller could not be held between its own corners. */
const LEAST = 64;
const TAP = 6;
const FINGER = 20;
/** With more lines than this, each is not outlined. */
const MOST_OUTLINED = 300;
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
  phone: boolean;
  session: DocumentSession;
  /** The page moved under the selection. */
  moved(): void;
  copy(ink: readonly Drawn[]): void;
  /** Reads the ink as handwriting. */
  convert(ink: Drawn[]): void;
  say(text: string): void;
  /** Tapped without being moved. */
  tapped(at: { x: number; y: number }, add: boolean, finger: boolean): void;
  /** Right clicked, or held still. */
  menu(at: { x: number; y: number }): void;
  /** Opens what a card stands for, or the page a picture was taken from. */
  open(d: Drawn): void;
  /** Offers ways to move it over or under other things. */
  arrange(at: { x: number; y: number }): void;
  /** Starts or stops adding to it with every tap. */
  gather(): void;
  closed(): void;
}

/** Ink or pictures that have been chosen: a box to drag, resize and turn it, and a small menu. */
export class Selection {
  readonly #box = h('div', { class: 'selection', role: 'group', 'aria-label': 'Selected' });
  readonly #menu: HTMLElement;
  readonly #more: HTMLButtonElement;
  #change: Change = STILL;
  #area: Bounds;
  #drag: { pointer: number; kind: 'move' | 'size' | 'turn' | 'across' | 'down'; x: number; y: number; at: { x: number; y: number } } | null = null;
  #scroller = 0;
  #holdTimer = 0;
  #quiet = false;

  constructor(private readonly to: SelectionHost, private ink: Drawn[]) {
    this.#area = this.#measure();
    this.#box.classList.toggle('fine', !to.phone);
    for (const near of ['nw', 'ne', 'se', 'sw']) this.#box.append(h('div', { class: `around ${near}`, 'data-handle': 'turn', 'data-near': near }));
    for (const corner of ['n', 'e', 's', 'w', 'nw', 'ne', 'se', 'sw', 'turn']) this.#box.append(h('div', { class: `handle ${corner}`, 'data-handle': corner }));
    const { session } = to;
    const move = button('Move to page', () => void this.#toPage());
    move.disabled = session.pages.length < 2;
    const arrange = button('Arrange', () => { const b = arrange.getBoundingClientRect(); to.arrange({ x: b.left, y: b.bottom }); });
    this.#more = button('Select more', () => to.gather());
    this.#menu = h('div', { class: 'selection-menu', role: 'toolbar', 'aria-label': 'Selected' },
      ...this.#leads().map(({ label, run }) => button(label, run)),
      button('Cut', () => this.cut()),
      button('Copy', () => this.copy()),
      button('Duplicate', () => this.duplicate()),
      button('Delete', () => this.remove(), Trash2),
      ...(ink.length === 1 && ink[0]!.picture && !isCard(ink[0]!.picture) ? [button('Crop', () => void this.#crop())] : []),
      ...(ink.some(isInk) ? [button('Colour', () => void this.#colour()), button('Convert to text', () => to.convert(this.ink.filter(isInk)))] : []),
      arrange, button('Copy as image', () => void this.#image()),
      move, this.#more, iconButton(X, 'Deselect', () => this.close()));
    this.#outline();
    this.#box.addEventListener('pointerdown', this.#down);
    this.#box.addEventListener('pointermove', this.#move);
    this.#box.addEventListener('pointerup', this.#up);
    this.#box.addEventListener('pointercancel', this.#cancel);
    this.#box.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if ((e as PointerEvent).pointerType !== 'touch' && (e as PointerEvent).pointerType !== 'pen') to.menu({ x: e.clientX, y: e.clientY });
    });
    to.stage.append(this.#box, this.#menu);
    this.place();
  }

  /** Where it goes, if it is one thing that goes anywhere. */
  #leads(): { label: string; run: () => void; node: typeof ExternalLink }[] {
    const [only] = this.ink, o = this.ink.length === 1 ? only!.picture : undefined;
    return isCard(o) || pageIn(o?.url) ? [{ label: isCard(o) ? 'Open' : 'Go to its page', run: () => { this.close(); this.to.open(only!); }, node: ExternalLink }] : [];
  }

  /** Shows apart the things it holds, so that it is plain what is in it and what only lies between. */
  #outline(): void {
    for (const old of this.#box.querySelectorAll('.held')) old.remove();
    if (this.ink.length > MOST_OUTLINED) return;
    const left = new Set(this.ink), groups: Bounds[] = [];
    for (const d of left) {
      const group = isInk(d) ? wordAround(left, d) : [d];
      for (const g of group) left.delete(g);
      groups.push(union(group.map((g) => g.bounds)));
    }
    if (groups.length < 2) return;
    const a = this.#area, w = a.x1 - a.x0, high = a.y1 - a.y0;
    for (const g of groups) {
      const el = h('div', { class: 'held' }), pad = 3;
      el.style.left = `${((g.x0 - pad - a.x0) / w) * 100}%`;
      el.style.top = `${((g.y0 - pad - a.y0) / high) * 100}%`;
      el.style.width = `${((g.x1 - g.x0 + 2 * pad) / w) * 100}%`;
      el.style.height = `${((g.y1 - g.y0 + 2 * pad) / high) * 100}%`;
      this.#box.prepend(el);
    }
  }

  /** While things are added to it, taps and boxes go through to the page. */
  set adding(on: boolean) { this.#box.classList.toggle('adding', on); }
  set gathering(on: boolean) { this.#more.setAttribute('aria-pressed', String(on)); }

  get items(): readonly Drawn[] { return this.ink; }
  /** A second finger has landed, so the first was not dragging this after all. Gives that one up. */
  release(): { pointer: number; x: number; y: number } | null {
    const drag = this.#drag;
    if (!drag || this.#kind !== 'touch') return null;
    this.#drop(STILL);
    return { pointer: drag.pointer, ...drag.at };
  }
  #kind = '';

  /** Puts its own row of buttons away while another menu is open. */
  set quiet(on: boolean) { this.#quiet = on; this.place(); }

  cut(): void { this.to.copy(this.ink); this.remove(); }
  copy(): void { this.to.copy(this.ink); this.to.say('Copied. Paste is in More, and in the menu on the page.'); }
  /** Moves it over or under other things. */
  arrange(how: Arrange): void {
    const now = this.to.session.arrange(this.ink, how), up = how === 'front' || how === 'forward';
    if (now) this.#hold(now);
    else this.to.say(how === 'front' ? 'It is at the front already.' : how === 'back' ? 'It is at the back already.' : `Nothing that touches it is ${up ? 'in front of' : 'behind'} it.`);
  }
  duplicate(): void { this.#hold(this.to.session.paste(this.ink, 40, 40)); }

  /** Whether a spot in the window is on it. */
  covers(at: { x: number; y: number }): boolean {
    const p = this.#spot(at), a = this.#area;
    return p.x >= a.x0 && p.x <= a.x1 && p.y >= a.y0 && p.y <= a.y1;
  }

  /** What can be done with it, for a right click. `word` chooses the whole word, where there is one line. */
  entries(at: { x: number; y: number }, paste: MenuEntry[], word: (() => void) | null): MenuEntry[] {
    const { session, convert } = this.to, some = this.ink.some(isInk);
    return [
      ...this.#leads(),
      { label: 'Cut', run: () => this.cut(), node: Scissors, keys: 'Ctrl+X' },
      { label: 'Copy', run: () => this.copy(), node: Copy, keys: 'Ctrl+C' },
      ...paste,
      { label: 'Duplicate', run: () => this.duplicate(), node: CopyPlus, keys: 'Ctrl+D' },
      'line',
      { label: 'Select more', run: () => this.to.gather(), node: SquareDashedMousePointer, keys: 'Shift+click' },
      { label: 'Deselect', run: () => this.close(), node: X, keys: 'Esc' },
      ...(word ? [{ label: 'Select whole word', run: word, node: BoxSelect }] : []),
      ...(some ? [{ label: 'Colour', run: () => void this.#colour(), node: Palette }, { label: 'Convert to text', run: () => convert(this.ink.filter(isInk)), node: Type }] : []),
      ...(this.ink.length === 1 && this.ink[0]!.picture && !isCard(this.ink[0]!.picture) ? [{ label: 'Crop', run: () => void this.#crop(), node: Crop }] : []),
      { label: 'Arrange', run: () => this.to.arrange(at), node: BringToFront },
      { label: 'Copy as image', run: () => void this.#image(), node: ClipboardCopy },
      { label: 'Move to page', run: () => void this.#toPage(), node: FileOutput, off: session.pages.length < 2 },
      'line',
      { label: 'Delete', run: () => this.remove(), node: Trash2, keys: 'Del' },
    ];
  }

  close(): void {
    clearInterval(this.#scroller);
    clearTimeout(this.#holdTimer);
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
    s.transform = `translate(${from.x}px, ${from.y}px) rotate(${place.angle}rad) translate(${c.dx * scale + ox}px, ${c.dy * scale + oy}px) rotate(${c.angle}rad) scale(${c.scale * (c.stretch?.x ?? 1)}, ${c.scale * (c.stretch?.y ?? 1)}) translate(${-ox}px, ${-oy}px)`;
    this.#menu.hidden = this.#drag !== null || this.#quiet;
    if (this.#menu.hidden) return;
    const room = this.to.stage, gap = 56;
    const { x0: left, y0: top, y1: bottom } = boxOnScreen(place, a), high = this.#menu.offsetHeight;
    // Clear of the ink and its handles: above, or else below, or else at the top.
    const menuTop = top - gap - high >= 0 ? top - gap - high : bottom + 24 + high <= room.clientHeight ? bottom + 24 : 0;
    this.#menu.style.top = `${menuTop}px`;
    this.#menu.style.left = `${Math.max(0, Math.min(left, room.clientWidth - this.#menu.offsetWidth))}px`;
  }

  /** How far the lines and pictures reach, leaving out the thickness of the pen, which a stretch does not change. */
  #extent(): Bounds {
    return union(this.ink.map((d) => (d.picture || d.points.length === 0 ? d.bounds : boundsOf(d.points, 0))));
  }

  #measure(): Bounds {
    const area = union(this.ink.map((d) => d.bounds));
    const least = LEAST / this.to.view.place.scale, pad = (size: number) => Math.max(6, (least - size) / 2);
    const x = pad(area.x1 - area.x0), y = pad(area.y1 - area.y0);
    return { x0: area.x0 - x, y0: area.y0 - y, x1: area.x1 + x, y1: area.y1 + y };
  }

  #hold(ink: Drawn[]): void {
    this.ink = ink;
    this.#change = STILL;
    this.#area = this.#measure();
    this.#outline();
    this.place();
  }

  remove(): void {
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

  /** Which handle was taken hold of. A finger is broad, so it still resizes from a little way off a corner. */
  #handle(e: PointerEvent): string | undefined {
    const { handle, near } = (e.target as HTMLElement).dataset, a = this.#area;
    if (!near || e.pointerType !== 'touch') return handle;
    const p = this.#spot({ x: e.clientX, y: e.clientY }), away = FINGER / this.to.view.place.scale;
    return Math.abs(p.x - (near.includes('w') ? a.x0 : a.x1)) <= away && Math.abs(p.y - (near.includes('n') ? a.y0 : a.y1)) <= away ? near : handle;
  }

  #down = (e: PointerEvent): void => {
    e.preventDefault();
    if (this.#drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
    this.#kind = e.pointerType;
    const side = e.pointerType === 'pen' && (e.buttons & 2) !== 0;
    if (side || e.pointerType !== 'mouse') this.#holdTimer = window.setTimeout(() => {
      if (!this.#drag || this.#wandered) return;
      this.#drop(STILL);
      this.to.menu({ x: e.clientX, y: e.clientY });
    }, side ? 0 : 500);
    this.#wandered = false;
    this.#began = { x: e.clientX, y: e.clientY };
    const at = { x: e.clientX, y: e.clientY }, a = this.#area, handle = this.#handle(e);
    this.#box.classList.toggle('turning', handle === 'turn');
    this.#box.setPointerCapture(e.pointerId);
    this.#drag = { pointer: e.pointerId, kind: !handle ? 'move' : handle === 'turn' ? 'turn' : /^[ew]$/.test(handle) ? 'across' : /^[ns]$/.test(handle) ? 'down' : 'size', ...this.#spot(at), at };
    // Corners resize about the opposite corner, and sides stretch away from the opposite side; turning is about the middle.
    this.#change = {
      ...STILL,
      cx: handle === 'turn' || !handle ? (a.x0 + a.x1) / 2 : handle.includes('w') ? a.x1 : a.x0,
      cy: handle === 'turn' || !handle ? (a.y0 + a.y1) / 2 : handle.includes('n') ? a.y1 : a.y0,
    };
    if (/^[nesw]$/.test(handle ?? '')) {
      // The far side of the ink itself stays put, and not the far side of the box around it.
      const e = this.#extent();
      Object.assign(this.#change, { cx: handle === 'w' ? e.x1 : e.x0, cy: handle === 'n' ? e.y1 : e.y0 });
    }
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
    // A hand is never quite still. A tap must not nudge it.
    this.#wandered ||= Math.hypot(e.clientX - this.#began.x, e.clientY - this.#began.y) > TAP;
    if (this.#wandered) this.#follow();
  };

  #follow(): void {
    const drag = this.#drag!, to = this.#spot(drag.at), c = this.#change;
    if (drag.kind === 'move') this.#change = { ...c, dx: to.x - drag.x, dy: to.y - drag.y };
    if (drag.kind === 'size') {
      const scale = Math.hypot(to.x - c.cx, to.y - c.cy) / Math.hypot(drag.x - c.cx, drag.y - c.cy);
      this.#change = { ...c, scale: Math.min(10, Math.max(0.1, scale)) };
    }
    if (drag.kind === 'across' || drag.kind === 'down') {
      const across = drag.kind === 'across', axis = across ? 'x' : 'y', e = this.#extent(), size = Math.max(LEAST / 4 / this.to.view.place.scale, across ? e.x1 - e.x0 : e.y1 - e.y0);
      const by = (to[axis] - drag[axis]) * (drag[axis] < (across ? c.cx : c.cy) ? -1 : 1);
      this.#change = { ...c, stretch: { x: 1, y: 1, [axis]: Math.min(10, Math.max(0.1, (size + by) / size)) } };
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

  #began = { x: 0, y: 0 };
  #wandered = false;
  #up = (e: PointerEvent): void => {
    if (this.#drag?.pointer !== e.pointerId) return;
    this.#drop(this.#wandered ? this.#change : STILL);
    if (!this.#wandered) this.to.tapped({ x: e.clientX, y: e.clientY }, e.shiftKey || e.ctrlKey || e.metaKey, e.pointerType === 'touch');
  };
  #cancel = (e: PointerEvent): void => { if (this.#drag?.pointer === e.pointerId) this.#drop(STILL); };

  #drop(c: Change): void {
    clearTimeout(this.#holdTimer);
    clearInterval(this.#scroller);
    this.#drag = null;
    this.#box.classList.remove('turning');
    this.#change = STILL;
    this.#box.querySelector('.lifted')?.remove();
    const { view, session } = this.to;
    const same = Math.hypot(c.dx, c.dy) < 1 && Math.abs(c.scale - 1) < 0.005 && Math.abs((c.stretch?.x ?? 1) - 1) < 0.005 && Math.abs((c.stretch?.y ?? 1) - 1) < 0.005 && Math.abs(c.angle) < 0.005;
    const ink = same ? this.ink : session.transform(this.ink, this.#kept(c));
    view.hide(new Set());
    this.#hold(ink);
  }

  /** Ink cannot be dropped wholly off the page, where it could never be seen again. */
  #kept(c: Change): Change {
    const page = this.to.session.page, a = this.#area;
    const corners = moved([[a.x0, a.y0], [a.x1, a.y0], [a.x1, a.y1], [a.x0, a.y1]].map(([x, y]) => ({ x: x!, y: y!, pressure: 0, tiltX: 0, tiltY: 0, t: 0 })), c);
    const b = boundsOf(corners, 0), least = 40;
    const back = (low: number, high: number, size: number) => (high < least ? least - high : low > size - least ? size - least - low : 0);
    return { ...c, dx: c.dx + back(b.x0, b.x1, page.width), dy: c.dy + back(b.y0, b.y1, page.height) };
  }
}
