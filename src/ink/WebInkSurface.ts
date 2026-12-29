import type { InkPoint, InputKind } from '../model/types';
import { opacityOf } from '../model/tools';
import { boundsOf, outlinesOf, paintOutlines, reachOf, type Bounds, type Brush } from './brush';
import type { Gestures } from './gestures';
import type { InkOptions, InkSurface, InkSurfaceEvents, Placing, PointedAt } from './InkSurface';
import { boxOnScreen, toPage } from './place';
import { recognise } from './shapes';

const PEN_GUARD_MS = 300;
/** Fingers landing this close together are always a pinch. */
const SECOND_FINGER_MS = 100;
/** Later than that it is still a pinch if the first finger has hardly moved. */
const SLOW_PINCH_MS = 400;
const SLOW_PINCH_MOVE = 20;
/** A pen held near keeps reporting. Silent for this long, it has gone, whether or not the device said so. */
const PEN_SILENT_MS = 1500;
/** Fingers that moved the page for less than this before the pen touched were the hand coming down. */
const HAND_FIRST_MS = 600;
/** Touches kept for a report. */
const MOST_NOTED = 900;
const BARREL_BUTTON = 2;
const ERASER_BUTTON = 32;
/**
 * From the eraser's middle to its edge, on screen. It keeps this size however far the page is
 * shrunk to fit, so zooming in rubs out finer detail. A fingertip hides its own middle, so it needs more.
 */
const ERASER_PEN = 10;
const ERASER_FINGER = 14;
/** The dot that shows where the pen is. A thinner line than this would be hard to find. */
const LEAST_DOT = 5;
const HOLD_MS = 500;
const HOLD_MOVE = 4;
/** Pointing: moving further than this is a drag, and holding still this long opens the menu. */
const DRAG = 6;
const DRAG_FINGER = 12;
/** Once the menu is open, it takes a clearer pull to turn it into a box. */
const DRAG_HELD = 20;
const MENU_MS = 500;
/** How near a tap must be to a line to choose it, on screen. */
const NEAR = 10;
const NEAR_FINGER = 18;

interface Live {
  pointer: number;
  input: InputKind;
  kind: 'draw' | 'lasso' | 'box';
  startedAt: number;
  points: InkPoint[];
  /** Set once the line has become a neat shape. Later movement no longer changes it. */
  snapped: boolean;
  /** Where the pointer came to rest, on screen. */
  rest: { x: number; y: number };
}

const adds = (e: MouseEvent) => e.shiftKey || e.ctrlKey || e.metaKey;

export class WebInkSurface implements InkSurface {
  readonly #canvas = document.createElement('canvas');
  readonly #ctx: CanvasRenderingContext2D;
  readonly #observer = new ResizeObserver(() => this.#resize());
  #options: InkOptions = { mode: 'draw', fingerDraws: false, reading: false, pointing: false };
  readonly #tip = document.createElement('div');
  /** Where the pen or the mouse is, when it is over the page and not marking it. */
  #over: { x: number; y: number } | null = null;
  #place: Placing = { scale: 1, x: 0, y: 0, angle: 0, width: 0, height: 0 };
  #dpr = 1;
  #live: Live | null = null;
  #erasing: number | null = null;
  /** The finger making the mark, until it is clear that it is not the start of a pinch. */
  #finger: { pointer: number; x: number; y: number; at: number; far: boolean } | null = null;
  #dirty: Bounds | null = null;
  #clearTimer = 0;
  #holdTimer = 0;
  #penDown = false;
  #penNear = false;
  #penLeftAt = -Infinity;
  #penSeenAt = -Infinity;
  /** A pen is used on this device, so a hand may rest on the page. */
  penKnown = false;
  /** A touch while the pen is near is taken for the hand. A second finger makes them both count. */
  #resting: { pointer: number; x: number; y: number } | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly events: InkSurfaceEvents,
    private readonly gestures: Gestures,
    private brush: Brush,
  ) {
    const ctx = this.#canvas.getContext('2d');
    if (!ctx) throw new Error('This browser cannot draw on a canvas');
    this.#ctx = ctx;
    this.#canvas.className = 'live';
    this.#tip.className = 'tip';
    this.#tip.hidden = true;
    host.append(this.#canvas, this.#tip);
    host.addEventListener('pointerdown', this.#down);
    host.addEventListener('pointermove', this.#move);
    host.addEventListener('pointerup', this.#up);
    host.addEventListener('pointercancel', this.#cancel);
    host.addEventListener('pointerleave', this.#leave);
    host.addEventListener('contextmenu', this.#rightClick);
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'pointerleave'] as const) (host.parentElement ?? host).addEventListener(type, this.#note, { capture: true });
    this.#observer.observe(host);
    this.setBrush(brush);
  }

  setOptions(options: InkOptions): void {
    this.#options = { ...options };
    this.host.classList.toggle('marking', !options.reading);
    this.#showTip();
  }

  /** A dot where the pen will write, as wide as its line, or a ring as wide as the eraser. */
  #showTip(): void {
    const at = this.#over, { mode, reading } = this.#options, s = this.#tip.style;
    this.#tip.hidden = !at || reading || this.#erasing !== null || this.#live?.kind === 'draw';
    if (!at || this.#tip.hidden) return;
    const ring = mode === 'erase', draws = mode === 'draw', { color, size } = this.brush;
    const wide = ring ? 2 * ERASER_PEN : draws ? Math.max(LEAST_DOT, size * this.#place.scale) : LEAST_DOT;
    this.#tip.className = `tip${ring ? ' ring' : draws && opacityOf(this.brush) < 1 ? ' soft' : ''}`;
    s.width = s.height = `${wide}px`;
    s.background = ring ? 'none' : draws ? color : '#1F1E1C';
    // White would not show on the page.
    s.outlineColor = !ring && draws && color === '#FFFFFF' ? '#5F5C54' : '';
    s.transform = `translate(${at.x - wide / 2}px, ${at.y - wide / 2}px)`;
  }

  setBrush(brush: Brush): void {
    this.brush = brush;
    // Lets the highlighter look right while it is still being drawn over ink.
    const mixes = brush.tool === 'highlighter' || brush.tool === 'shader';
    this.#canvas.style.mixBlendMode = mixes ? 'multiply' : '';
    this.#showTip();
  }

  setView(place: Placing): void {
    this.#place = { ...place };
    if (this.#live) this.#draw();
    this.#showTip();
  }

  stop(): void {
    clearTimeout(this.#clearTimer);
    clearTimeout(this.#holdTimer);
    clearTimeout(this.#menuTimer);
    this.#observer.disconnect();
  }

  #resize(): void {
    this.#dpr = devicePixelRatio;
    const width = Math.round(this.host.clientWidth * this.#dpr);
    const height = Math.round(this.host.clientHeight * this.#dpr);
    if (this.#canvas.width === width && this.#canvas.height === height) return;
    this.#canvas.width = width;
    this.#canvas.height = height;
    this.#dirty = null;
    if (this.#live) this.#draw();
  }

  #onHost(e: PointerEvent): { x: number; y: number } {
    const box = this.host.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  }

  #toPoint(e: PointerEvent, startedAt: number): InkPoint {
    const at = this.#onHost(e);
    return {
      ...toPage(this.#place, at),
      pressure: e.pointerType === 'mouse' ? 0.5 : e.pressure,
      tiltX: e.tiltX ?? 0,
      tiltY: e.tiltY ?? 0,
      t: Math.max(0, e.timeStamp - startedAt),
    };
  }

  #onPage(e: PointerEvent): boolean {
    const p = this.#toPoint(e, 0);
    return p.x >= 0 && p.y >= 0 && p.x <= this.#place.width && p.y <= this.#place.height;
  }

  #penGuard(now: number): boolean {
    return this.#penDown || (this.#penNear && now - this.#penSeenAt < PEN_SILENT_MS) || now - this.#penLeftAt < PEN_GUARD_MS;
  }

  /**
   * Any sign of the pen. Only its touch stops fingers that are moving the page: it is often held in the
   * same hand, and comes and goes near the screen all through a pinch.
   */
  #penHere(e: PointerEvent): void {
    if (!this.penKnown) { this.penKnown = true; this.events.penFound?.(); }
    const touches = e.type === 'pointerdown', fingers = this.#pointer === null && this.gestures.active;
    if (fingers && !touches && (this.gestures.several || !this.gestures.waiting)) return;
    this.#penNear = true;
    this.#penSeenAt = e.timeStamp;
    if (touches) this.#resting = null;
    // Only just begun, it was the hand landing, and the page goes back. Otherwise it stays where it now is.
    if (fingers) this.gestures.cancel(e.timeStamp - this.gestures.since > HAND_FIRST_MS);
  }

  #rest(e: PointerEvent): void { this.#resting = { pointer: e.pointerId, x: e.clientX, y: e.clientY }; }

  /** Whether a touch is to be left alone, because it may be the hand that holds the pen. */
  #isHand(e: PointerEvent): boolean {
    const { fingerDraws, reading, still } = this.#options, first = this.#resting;
    if (this.#penDown) return true;
    if (!reading && !fingerDraws && still) {
      if (first && first.pointer !== e.pointerId) this.events.ignored?.();
      this.#rest(e);
      return true;
    }
    if (this.gestures.active) return false;
    if (first && first.pointer !== e.pointerId) {
      const box = this.host.getBoundingClientRect();
      this.#resting = null;
      this.gestures.down(first.pointer, first.x - box.left, first.y - box.top, e.timeStamp);
      return false;
    }
    if (!this.#penGuard(e.timeStamp)) return false;
    this.#rest(e);
    return true;
  }

  /** Whether a finger is on the page, so that another belongs with it. */
  get touched(): boolean { return this.#resting !== null || this.gestures.active || this.#live?.input === 'touch'; }

  /** Takes over a finger that landed on something lying over the page, and the one there before it. */
  join(e: PointerEvent, first: { pointer: number; x: number; y: number } | null): void {
    if (first) {
      try { this.host.setPointerCapture(first.pointer); } catch { return; }
      this.#resting = first;
    }
    this.#down(e);
  }

  readonly #noted: string[] = [];
  /** Remembers touches for a report. Of the pen, only that it was there: its path would be the writing itself. */
  #note = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse') return;
    const kind = e.type.slice(7), pen = e.pointerType === 'pen';
    if (pen && kind === 'move' && this.#noted.at(-1)?.includes(' pen move')) return;
    const g = this.gestures;
    this.#noted.push(`${Math.round(e.timeStamp)} ${e.pointerType} ${kind}${pen ? '' : ` #${e.pointerId % 1000} ${Math.round(e.clientX)},${Math.round(e.clientY)} ${Math.round(e.width)}x${Math.round(e.height)}`}${e.target === this.host || this.host.contains(e.target as Node) ? '' : ' elsewhere'} ${g.active ? (g.waiting ? 'waiting' : g.several ? 'pinch' : 'drag') : this.#resting ? 'resting' : '-'}${this.#penNear ? ' near' : ''} ${this.#place.scale.toFixed(2)}`);
    if (this.#noted.length > MOST_NOTED) this.#noted.splice(0, 100);
  };
  get report(): string { return this.#noted.join('\n'); }

  #down = (e: PointerEvent): void => {
    e.preventDefault();
    const input = e.pointerType as InputKind;
    if (input === 'touch') {
      this.#touchDown(e);
      return;
    }
    if (input === 'pen') {
      this.#penHere(e);
      this.#penDown = true;
      // The pen wins over a finger mark already under way.
      if (this.#live?.input === 'touch') this.#discard();
    }
    // The right button opens the menu, and never marks. The wheel's button moves the page.
    if (input === 'mouse' && e.button === 2) return;
    if (input === 'mouse' && e.button === 1) {
      if (this.gestures.active || this.#live || this.#erasing !== null) return;
      this.host.setPointerCapture(e.pointerId);
      this.#pointer = e.pointerId;
      const at = this.#onHost(e);
      this.gestures.down(e.pointerId, at.x, at.y, e.timeStamp);
      // Its button alone is not a tap.
      this.gestures.notATap();
      return;
    }
    if (this.#options.pointing) {
      if (this.gestures.active || this.#point || this.#live) return;
      this.host.setPointerCapture(e.pointerId);
      this.#point = { pointer: e.pointerId, x: e.clientX, y: e.clientY, side: input === 'pen' && (e.buttons & BARREL_BUTTON) !== 0, held: false };
      if (input === 'pen') this.#holdForMenu(e);
      return;
    }
    if (this.#live || this.#erasing !== null || this.#options.reading || !this.#onPage(e)) return;
    this.host.setPointerCapture(e.pointerId);
    this.#mark(e, input);
    this.#showTip();
  };
  /** The mouse whose wheel button is moving the page. */
  #pointer: number | null = null;
  /** Whatever is pointing: a tap, unless it moves far enough to be a box. */
  #point: { pointer: number; x: number; y: number; side: boolean; held: boolean } | null = null;
  #menuTimer = 0;

  #pointedAt(e: MouseEvent, finger = false): PointedAt {
    const box = this.host.getBoundingClientRect(), { scale } = this.#place;
    return { ...toPage(this.#place, { x: e.clientX - box.left, y: e.clientY - box.top }), reach: (finger ? NEAR_FINGER : NEAR) / scale, client: { x: e.clientX, y: e.clientY } };
  }

  #rightClick = (e: MouseEvent): void => {
    e.preventDefault();
    // Pens and fingers have ways of their own, and would open it twice.
    const { pointerType } = e as PointerEvent;
    if (pointerType === 'pen' || pointerType === 'touch' || this.#live || this.#erasing !== null) return;
    this.events.menu(this.#pointedAt(e));
  };

  #holdForMenu(e: PointerEvent): void {
    clearTimeout(this.#menuTimer);
    this.#menuTimer = window.setTimeout(() => {
      const finger = e.pointerType === 'touch';
      if (finger) {
        if (!this.gestures.active) return;
        this.gestures.cancel();
        this.#point = { pointer: e.pointerId, x: e.clientX, y: e.clientY, side: false, held: true };
      } else if (this.#point?.pointer === e.pointerId) this.#point.held = true;
      this.events.menu(this.#pointedAt(e, finger));
    }, MENU_MS);
  }

  /** Follows a pointer that is pointing. Past a short way, it drags out a box. */
  #stretch(e: PointerEvent): void {
    const from = this.#point!;
    if (this.#live?.kind !== 'box') {
      if (Math.hypot(e.clientX - from.x, e.clientY - from.y) <= (from.held ? DRAG_HELD : e.pointerType === 'touch' ? DRAG_FINGER : DRAG)) return;
      clearTimeout(this.#menuTimer);
      this.events.boxing(adds(e));
      this.#clear();
      this.#live = { pointer: e.pointerId, input: e.pointerType as InputKind, kind: 'box', startedAt: 0, points: [], snapped: false, rest: from };
    }
    const box = this.host.getBoundingClientRect(), x0 = from.x - box.left, y0 = from.y - box.top, { x, y } = this.#onHost(e);
    // Square to the screen, however the page is turned.
    this.#live.points = [[x0, y0], [x, y0], [x, y], [x0, y]].map(([a, b]) => ({ ...toPage(this.#place, { x: a!, y: b! }), pressure: 0.5, tiltX: 0, tiltY: 0, t: 0 }));
    this.#draw();
  }

  /** Starts whatever this pointer does: draw, rub out or circle. */
  #mark(e: PointerEvent, input: InputKind): void {
    this.#finger = input === 'touch' ? { pointer: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp, far: false } : null;
    if (this.#options.mode === 'erase' || (input === 'pen' && (e.buttons & ERASER_BUTTON) !== 0)) {
      this.#erasing = e.pointerId;
      this.events.started();
      this.#clear();
      this.#eraseAt(e, true);
      this.#ring(e);
      return;
    }
    const lasso = this.#options.mode === 'lasso' || (input === 'pen' && (e.buttons & BARREL_BUTTON) !== 0);
    this.#clear();
    const at = { x: e.clientX, y: e.clientY };
    this.#live = {
      pointer: e.pointerId, input, kind: lasso ? 'lasso' : 'draw', startedAt: e.timeStamp,
      points: [this.#toPoint(e, e.timeStamp)], snapped: false, rest: at,
    };
    this.events.started();
    this.#draw();
    this.#restart(at);
  }

  #touchDown(e: PointerEvent): void {
    this.host.setPointerCapture(e.pointerId);
    if (this.#isHand(e)) return;
    const busy = this.#live !== null || this.#erasing !== null;
    if (!busy && !this.gestures.active && this.#options.fingerDraws && !this.#options.reading && this.#onPage(e)) {
      this.#mark(e, 'touch');
      return;
    }
    const first = busy ? this.#finger : null, wait = first ? e.timeStamp - first.at : Infinity;
    if (first && (wait <= SECOND_FINGER_MS || (wait <= SLOW_PINCH_MS && !first.far))) {
      // Two fingers together move the page. The first one's mark was never meant.
      this.#discard();
      if (this.#erasing !== null) {
        this.#erasing = null;
        this.#clear();
        this.events.eraseDropped();
      }
      const box = this.host.getBoundingClientRect();
      this.gestures.down(first.pointer, first.x - box.left, first.y - box.top, first.at);
    } else if (busy) {
      // A late second finger is a stray touch: finish the line rather than lose it.
      return;
    }
    // Another finger while one is dragging out a box is a stray.
    if (this.#point) return;
    const at = this.#onHost(e);
    if (this.#options.pointing && !this.gestures.active) this.#holdForMenu(e); else clearTimeout(this.#menuTimer);
    this.#touchedAt = { x: e.clientX, y: e.clientY };
    this.gestures.down(e.pointerId, at.x, at.y, e.timeStamp, this.#penGuard(e.timeStamp) || (!this.gestures.active && this.penKnown && !this.#options.reading && !this.#options.fingerDraws));
  }
  #touchedAt = { x: 0, y: 0 };

  #move = (e: PointerEvent): void => {
    this.#over = e.pointerType === 'touch' ? null : this.#onHost(e);
    this.#showTip();
    if (e.pointerType === 'pen') this.#penHere(e);
    else if (this.#resting?.pointer === e.pointerId) { this.#rest(e); return; }
    if (this.#pointer === e.pointerId) {
      const at = this.#onHost(e);
      this.gestures.move(e.pointerId, at.x, at.y, e.timeStamp);
      return;
    }
    if (this.#point?.pointer === e.pointerId) {
      this.#stretch(e);
      return;
    }
    if (e.pointerType === 'touch' && Math.hypot(e.clientX - this.#touchedAt.x, e.clientY - this.#touchedAt.y) > DRAG_FINGER) clearTimeout(this.#menuTimer);
    const live = this.#live;
    if (this.#erasing !== e.pointerId && live?.pointer !== e.pointerId) {
      if (e.pointerType === 'touch') {
        const at = this.#onHost(e);
        this.gestures.move(e.pointerId, at.x, at.y, e.timeStamp);
      }
      return;
    }
    const finger = this.#finger;
    if (finger && Math.hypot(e.clientX - finger.x, e.clientY - finger.y) > SLOW_PINCH_MOVE) finger.far = true;
    const coalesced = e.getCoalescedEvents?.() ?? [];
    const samples = coalesced.length > 0 ? coalesced : [e];
    if (!live || this.#erasing === e.pointerId) {
      for (const s of samples) this.#eraseAt(s, false);
      this.#ring(e);
      return;
    }
    if (live.snapped) return;
    for (const s of samples) live.points.push(this.#toPoint(s, live.startedAt));
    this.#draw();
    if (Math.hypot(e.clientX - live.rest.x, e.clientY - live.rest.y) > HOLD_MOVE) this.#restart({ x: e.clientX, y: e.clientY });
  };

  /** Holding still at the end of a line turns it into the shape it was meant to be. */
  #restart(at: { x: number; y: number }): void {
    clearTimeout(this.#holdTimer);
    const live = this.#live;
    if (live?.kind !== 'draw') return;
    live.rest = at;
    this.#holdTimer = window.setTimeout(() => {
      const shape = this.#live === live ? recognise(live.points) : null;
      if (!shape) return;
      live.points = shape.points;
      live.snapped = true;
      this.#draw();
    }, HOLD_MS);
  }

  #up = (e: PointerEvent): void => {
    if (this.#resting?.pointer === e.pointerId) this.#resting = null;
    this.#release(e);
    if (this.#pointer === e.pointerId) {
      this.#pointer = null;
      this.gestures.up(e.pointerId, e.timeStamp);
      return;
    }
    clearTimeout(this.#menuTimer);
    const point = this.#point;
    if (point?.pointer === e.pointerId) {
      this.#point = null;
      const box = this.#live;
      if (box?.kind === 'box') {
        this.#live = null;
        this.#clear();
        this.events.boxed(box.points);
      } else if (point.side) this.events.menu(this.#pointedAt(e));
      else if (!point.held) this.events.pointed(this.#pointedAt(e), adds(e));
      return;
    }
    if (this.#erasing === e.pointerId) {
      this.#erasing = null;
      this.#clear();
      this.events.eraseEnd();
      return;
    }
    const live = this.#live;
    if (live?.pointer !== e.pointerId) {
      if (e.pointerType === 'touch') this.gestures.up(e.pointerId, e.timeStamp);
      return;
    }
    // Lifting reports no pressure, so the last real pressure is kept.
    const last = live.points.at(-1)!;
    const end = this.#toPoint(e, live.startedAt);
    if (!live.snapped && (end.x !== last.x || end.y !== last.y)) live.points.push({ ...end, pressure: last.pressure });
    this.#live = null;
    clearTimeout(this.#holdTimer);
    if (live.kind === 'lasso') {
      this.#clear();
      this.events.lasso(live.points);
      return;
    }
    this.events.stroke(live.points, live.input);
    this.#clearSoon();
  };

  #cancel = (e: PointerEvent): void => {
    this.#release(e);
    if (this.#pointer === e.pointerId) this.#pointer = null;
    if (this.#point?.pointer === e.pointerId) this.#point = null;
    clearTimeout(this.#menuTimer);
    // Windows takes touches back when it sees that they were a hand.
    this.gestures.cancel(e.pointerType !== 'touch' || this.gestures.several);
    if (this.#resting?.pointer === e.pointerId) this.#resting = null;
    if (this.#erasing === e.pointerId) {
      this.#erasing = null;
      this.#clear();
      this.events.eraseEnd();
    }
    if (this.#live?.pointer === e.pointerId) this.#discard();
  };

  #leave = (e: PointerEvent): void => {
    this.#over = null;
    this.#showTip();
    // Coming near was not counted while fingers moved the page, so going is not either.
    if (e.pointerType !== 'pen' || !this.#penNear) return;
    this.#penNear = false;
    this.#penLeftAt = e.timeStamp;
  };

  #release(e: PointerEvent): void {
    if (e.pointerType !== 'pen') return;
    this.#penDown = false;
    this.#penLeftAt = e.timeStamp;
  }

  #discard(): void {
    if (!this.#live) return;
    this.#live = null;
    clearTimeout(this.#holdTimer);
    this.#clear();
    this.events.dropped();
  }

  #eraseAt(e: PointerEvent, first: boolean): void {
    const p = this.#toPoint(e, e.timeStamp);
    this.events.erase(p.x, p.y, first, this.#eraserSize(e) / this.#place.scale);
  }

  #eraserSize(e: PointerEvent): number { return e.pointerType === 'touch' ? ERASER_FINGER : ERASER_PEN; }

  /** Shows what the eraser covers. */
  #ring(e: PointerEvent): void {
    this.#clear();
    const ctx = this.#ctx, at = this.#onHost(e), size = this.#eraserSize(e), k = this.#dpr;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.beginPath();
    ctx.arc(at.x, at.y, size, 0, Math.PI * 2);
    ctx.strokeStyle = '#1F1E1C';
    ctx.lineWidth = 1;
    ctx.stroke();
    const out = size + 1;
    this.#dirty = { x0: (at.x - out) * k, y0: (at.y - out) * k, x1: (at.x + out) * k, y1: (at.y + out) * k };
  }

  #draw(): void {
    const live = this.#live;
    if (!live) return;
    this.#clear();
    const ctx = this.#ctx, { scale, x, y, angle, width, height } = this.#place;
    const k = scale * this.#dpr, left = x * this.#dpr, top = y * this.#dpr;
    ctx.save();
    const cos = Math.cos(angle) * k, sin = Math.sin(angle) * k;
    ctx.setTransform(cos, sin, -sin, cos, left, top);
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.clip();
    let pad = 4 / scale;
    if (live.kind !== 'draw') {
      ctx.beginPath();
      for (const p of live.points) ctx.lineTo(p.x, p.y);
      if (live.kind === 'box') ctx.closePath();
      ctx.strokeStyle = '#1F1E1C';
      ctx.lineWidth = 1.5 / scale;
      ctx.setLineDash([6 / scale, 5 / scale]);
      ctx.stroke();
    } else {
      paintOutlines(ctx, outlinesOf(live.points, this.brush, live.input), this.brush);
      pad += reachOf(this.brush);
    }
    ctx.restore();
    const b = boxOnScreen(this.#place, boundsOf(live.points, pad));
    this.#dirty = { x0: b.x0 * this.#dpr, y0: b.y0 * this.#dpr, x1: b.x1 * this.#dpr, y1: b.y1 * this.#dpr };
  }

  #clear(): void {
    clearTimeout(this.#clearTimer);
    const d = this.#dirty;
    if (!d) return;
    this.#ctx.setTransform(1, 0, 0, 1, 0, 0);
    const x = Math.floor(d.x0) - 1, y = Math.floor(d.y0) - 1;
    this.#ctx.clearRect(x, y, Math.ceil(d.x1) + 1 - x, Math.ceil(d.y1) + 1 - y);
    this.#dirty = null;
  }

  // The finished stroke is already on the page canvas, but the two canvases can reach the
  // screen on different frames. Waiting a moment stops the line blinking as the pen lifts.
  // See-through ink would show twice as dark for that moment, so it is cleared at once.
  #clearSoon(): void {
    clearTimeout(this.#clearTimer);
    if (opacityOf(this.brush) < 1) { this.#clear(); return; }
    this.#clearTimer = window.setTimeout(() => { if (!this.#live) this.#clear(); }, 50);
  }
}
