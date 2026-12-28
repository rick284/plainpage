import { ChevronLeft, ChevronRight, CornerDownLeft, X } from 'lucide';
import type { Brush } from '../ink/brush';
import type { Drawn } from '../ink/drawn';
import { Gestures } from '../ink/gestures';
import type { InkOptions, InkSurfaceEvents } from '../ink/InkSurface';
import { LINE_STEPS } from '../ink/papers';
import { toPage, toScreen } from '../ink/place';
import { View } from '../ink/View';
import { WebInkSurface } from '../ink/WebInkSurface';
import type { Id, Page } from '../model/types';
import type { TextLayout } from '../text/layout';
import { h, iconButton } from './dom';

const ZOOM = 3;
/** Moves on when a line ends past this share of the strip. */
const FULL = 0.75;
const STEP = 0.6;
const PAUSE_MS = 700;

/** Writes large along the bottom of the phone and lands small on the page above. */
export class Strip {
  readonly el: HTMLElement;
  /** Outlines the part of the page being written on. */
  readonly marker = h('div', { class: 'marker', 'aria-hidden': 'true' });
  readonly #host: HTMLElement;
  readonly #view: View;
  readonly #surface: WebInkSurface;
  readonly #observer = new ResizeObserver(() => this.#layout());
  #page: Page | null = null;
  #at = { x: 0, y: 0 };
  #timer = 0;

  constructor(
    private readonly main: View, events: InkSurfaceEvents, brush: Brush, undo: () => void, redo: () => void,
    private readonly moved: () => void, close: () => void,
  ) {
    const canvas = h('canvas', { class: 'paper' });
    this.#host = h('div', { class: 'page strip-page', role: 'img', 'aria-label': 'Writing strip' }, canvas);
    this.el = h('div', { class: 'strip' }, this.#host, h('div', { class: 'strip-tools' },
      iconButton(X, 'Close writing strip', close),
      iconButton(ChevronLeft, 'Strip back', () => this.#go(-STEP)),
      iconButton(ChevronRight, 'Strip on', () => this.#go(STEP)),
      iconButton(CornerDownLeft, 'Next line', () => this.#nextLine())));
    this.#view = new View(canvas);
    const gestures = new Gestures({
      move: (dx, dy) => { this.#move(this.#at.x - dx / this.#scale, this.#at.y - dy / this.#scale); },
      zoom() {}, end() {}, tap() {}, undo, redo, swipe() {}, drawer() {}, scrubber() {}, canMove: () => true,
    }, () => ({ width: this.#host.clientWidth, height: this.#host.clientHeight }));
    this.#surface = new WebInkSurface(this.#host, {
      ...events,
      started: () => { clearTimeout(this.#timer); events.started(); },
      stroke: (points, input) => {
        events.stroke(points, input);
        const end = Math.max(...points.map((p) => p.x));
        if (end > this.#at.x + this.#width * FULL) this.#timer = window.setTimeout(() => this.#go(STEP), PAUSE_MS);
      },
    }, gestures, brush);
    this.#observer.observe(this.#host);
  }

  get #scale(): number { return this.main.fit * ZOOM; }
  get #width(): number { return this.#host.clientWidth / this.#scale; }
  get #height(): number { return this.#host.clientHeight / this.#scale; }
  get #line(): number {
    const rule = LINE_STEPS[this.#page?.paper ?? ''];
    return rule ? Math.max(1, Math.floor(this.#height / rule)) * rule : this.#height;
  }

  setBrush(brush: Brush): void { this.#surface.setBrush(brush); }
  setOptions(options: InkOptions): void { this.#surface.setOptions(options); }

  show(page: Page, ink: ReadonlyMap<Id, Drawn>, text: TextLayout | null): void {
    this.#page = page;
    this.#at = { x: 0, y: Math.max(0, toPage(this.main.place, { x: 0, y: 0 }).y) + this.#line };
    this.#view.show(page, ink, text);
    this.#layout();
  }

  update(page: Page, text: TextLayout | null): void {
    this.#page = page;
    this.#view.update(page, text);
    this.#move(this.#at.x, this.#at.y);
  }

  redraw(): void { this.#view.redraw(); }
  change(remove: readonly Drawn[], add: readonly Drawn[]): void { this.#view.change(remove, add); }

  stop(): void {
    clearTimeout(this.#timer);
    this.#observer.disconnect();
    this.#surface.stop();
    this.#view.stop();
    this.marker.remove();
    this.el.remove();
  }

  /** Follows the page above when it scrolls or zooms. */
  place(): void {
    const { place } = this.main, { scale } = place, s = this.marker.style, from = toScreen(place, this.#at);
    s.left = `${from.x}px`;
    s.top = `${from.y}px`;
    s.transform = `rotate(${place.angle}rad)`;
    s.width = `${this.#width * scale}px`;
    s.height = `${this.#height * scale}px`;
  }

  #layout(): void {
    if (!this.#page || this.#host.clientWidth === 0) return;
    this.#view.resize(this.#host.clientWidth, this.#host.clientHeight);
    this.#move(this.#at.x, this.#at.y);
  }

  #go(by: number): void {
    const page = this.#page;
    if (!page) return;
    if (by > 0 && this.#at.x + this.#width >= page.width - 1) this.#nextLine();
    else this.#move(this.#at.x + this.#width * by, this.#at.y);
  }

  #nextLine(): void { this.#move(0, this.#at.y + this.#line); }

  #move(x: number, y: number): void {
    const page = this.#page;
    if (!page) return;
    clearTimeout(this.#timer);
    this.#at = {
      x: Math.min(Math.max(0, page.width - this.#width), Math.max(0, x)),
      y: Math.min(Math.max(0, page.height - this.#height), Math.max(0, y)),
    };
    this.#view.lookAt(this.#at.x, this.#at.y, this.#scale);
    this.#surface.setView({ ...this.#view.place, width: page.width, height: page.height });
    this.main.reveal({ x0: this.#at.x, y0: this.#at.y, x1: this.#at.x + this.#width, y1: this.#at.y + this.#height });
    this.moved();
  }
}
