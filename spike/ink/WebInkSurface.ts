import type { InkPoint, InputKind } from '../../src/model/types';
import { boundsOf, strokePath, type Bounds, type Brush } from './brush';
import type { InkOptions, InkSurface, InkSurfaceEvents } from './InkSurface';

interface InkPresenter {
  updateInkTrailStartPoint(event: PointerEvent, style: { color: string; diameter: number }): void;
}
interface InkNavigator {
  ink?: { requestPresenter(options: { presentationArea: Element }): Promise<InkPresenter> };
}

const PEN_GUARD_MS = 300;
const SECOND_FINGER_MS = 100;
const TAP_MS = 300;
const TAP_MOVE = 12;
const ERASER_BUTTON = 32;
const MAX_PREDICTED = 2;

interface Live {
  pointer: number;
  input: InputKind;
  startedAt: number;
  points: InkPoint[];
}

interface Fingers {
  startedAt: number;
  most: number;
  middle: number;
  isTap: boolean;
}

export class WebInkSurface implements InkSurface {
  #canvas!: HTMLCanvasElement;
  #ctx!: CanvasRenderingContext2D;
  #options: InkOptions = { desynchronized: false, prediction: false, inkApi: false, fingerDraws: false, eraser: false };
  #presenter: InkPresenter | null = null;
  #scale = 1;
  #scrollY = 0;
  #dpr = 1;
  #live: Live | null = null;
  #erasing: number | null = null;
  #dirty: Bounds | null = null;
  #clearTimer = 0;
  #penDown = false;
  #penNear = false;
  #penLeftAt = -Infinity;
  #touches = new Map<number, { x: number; y: number; x0: number; y0: number }>();
  #fingers: Fingers | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly events: InkSurfaceEvents,
    private brush: Brush,
  ) {
    this.#makeCanvas();
    host.addEventListener('pointerdown', this.#down);
    host.addEventListener('pointermove', this.#move);
    host.addEventListener('pointerup', this.#up);
    host.addEventListener('pointercancel', this.#cancel);
    host.addEventListener('pointerleave', this.#leave);
    host.addEventListener('contextmenu', (e) => e.preventDefault());
    new ResizeObserver(() => this.#resize()).observe(host);
  }

  setOptions(options: InkOptions): void {
    const remake = options.desynchronized !== this.#options.desynchronized;
    const inkApiChanged = options.inkApi !== this.#options.inkApi;
    this.#options = { ...options };
    if (remake) this.#makeCanvas();
    if (remake || inkApiChanged) void this.#requestPresenter();
  }

  setBrush(brush: Brush): void {
    this.brush = brush;
  }

  setView(scale: number, scrollY: number): void {
    this.#scale = scale;
    this.#scrollY = scrollY;
  }

  status() {
    return {
      desynchronized: this.#ctx.getContextAttributes().desynchronized === true,
      prediction: this.#options.prediction && 'getPredictedEvents' in PointerEvent.prototype,
      inkApi: this.#presenter !== null,
    };
  }

  // Desynchronized can only be chosen when a canvas is made, so switching it needs a new one.
  #makeCanvas(): void {
    const canvas = document.createElement('canvas');
    canvas.className = 'live';
    const ctx = canvas.getContext('2d', { desynchronized: this.#options.desynchronized });
    if (!ctx) throw new Error('This browser cannot draw on a canvas');
    this.#canvas?.remove();
    this.#canvas = canvas;
    this.#ctx = ctx;
    this.#dirty = null;
    this.host.append(canvas);
    this.#resize();
  }

  #resize(): void {
    this.#dpr = devicePixelRatio;
    const width = Math.round(this.host.clientWidth * this.#dpr);
    const height = Math.round(this.host.clientHeight * this.#dpr);
    if (this.#canvas.width === width && this.#canvas.height === height) return;
    this.#canvas.width = width;
    this.#canvas.height = height;
    this.#dirty = null;
    if (this.#live) this.#draw([]);
  }

  async #requestPresenter(): Promise<void> {
    this.#presenter = null;
    const ink = (navigator as InkNavigator).ink;
    const canvas = this.#canvas;
    if (!this.#options.inkApi || !ink) return;
    try {
      const presenter = await ink.requestPresenter({ presentationArea: canvas });
      if (this.#options.inkApi && canvas === this.#canvas) this.#presenter = presenter;
    } catch {
      // status() reports it as not granted.
    }
  }

  #toPoint(e: PointerEvent, startedAt: number): InkPoint {
    const box = this.host.getBoundingClientRect();
    return {
      x: (e.clientX - box.left) / this.#scale,
      y: (e.clientY - box.top + this.#scrollY) / this.#scale,
      pressure: e.pointerType === 'mouse' ? 0.5 : e.pressure,
      tiltX: e.tiltX ?? 0,
      tiltY: e.tiltY ?? 0,
      t: Math.max(0, e.timeStamp - startedAt),
    };
  }

  #penGuard(now: number): boolean {
    return this.#penDown || this.#penNear || now - this.#penLeftAt < PEN_GUARD_MS;
  }

  #down = (e: PointerEvent): void => {
    e.preventDefault();
    this.events.input(e, [e]);
    const input = e.pointerType as InputKind;
    if (input === 'touch') {
      this.#touchDown(e);
      return;
    }
    if (input === 'pen') {
      this.#penDown = true;
      this.#penNear = true;
      this.#fingers = null;
      // The pen wins over a finger mark already under way.
      if (this.#live?.input === 'touch') this.#discard('second-finger');
    }
    if (this.#live || this.#erasing !== null) return;
    this.host.setPointerCapture(e.pointerId);
    if (this.#options.eraser || (e.buttons & ERASER_BUTTON) !== 0) {
      this.#erasing = e.pointerId;
      this.#eraseAt(e, true);
      return;
    }
    this.#begin(e, input);
  };

  #touchDown(e: PointerEvent): void {
    if (this.#penGuard(e.timeStamp)) {
      this.events.touchIgnored();
      return;
    }
    this.#touches.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
    this.host.setPointerCapture(e.pointerId);

    if (this.#touches.size === 1 && this.#options.fingerDraws) {
      if (this.#options.eraser) {
        this.#erasing = e.pointerId;
        this.#eraseAt(e, true);
      } else if (!this.#live) {
        this.#begin(e, 'touch');
      }
      return;
    }
    if (this.#live?.input === 'touch') {
      // A late second finger is a stray touch: finish the line rather than lose it.
      if (e.timeStamp - this.#live.startedAt > SECOND_FINGER_MS) {
        this.events.touchIgnored();
        return;
      }
      this.#discard('second-finger');
    }
    if (this.#erasing !== null || this.#live) return;
    this.#fingers = {
      startedAt: this.#fingers?.startedAt ?? e.timeStamp,
      most: Math.max(this.#fingers?.most ?? 0, this.#touches.size),
      middle: this.#middle(),
      isTap: this.#fingers?.isTap ?? true,
    };
  }

  #middle(): number {
    let sum = 0;
    for (const p of this.#touches.values()) sum += p.y;
    return sum / Math.max(1, this.#touches.size);
  }

  #begin(e: PointerEvent, input: InputKind): void {
    this.#clear();
    this.#live = { pointer: e.pointerId, input, startedAt: e.timeStamp, points: [] };
    this.#live.points.push(this.#toPoint(e, e.timeStamp));
    this.events.started(input);
    this.#draw([]);
    this.events.drawn(performance.now() - e.timeStamp);
  }

  #move = (e: PointerEvent): void => {
    const coalesced = e.getCoalescedEvents?.() ?? [];
    const samples = coalesced.length > 0 ? coalesced : [e];
    this.events.input(e, samples);
    if (e.pointerType === 'pen') {
      this.#penNear = true;
      this.#fingers = null;
    }

    if (this.#erasing === e.pointerId) {
      for (const s of samples) this.#eraseAt(s, false);
      return;
    }
    const live = this.#live;
    if (live?.pointer === e.pointerId) {
      for (const s of samples) live.points.push(this.#toPoint(s, live.startedAt));
      const predicted = this.#options.prediction
        ? (e.getPredictedEvents?.() ?? []).slice(0, MAX_PREDICTED).map((p) => this.#toPoint(p, live.startedAt))
        : [];
      this.#draw(predicted);
      this.#presenter?.updateInkTrailStartPoint(e, {
        color: this.brush.color,
        diameter: Math.max(1, this.brush.size * this.#scale * (0.4 + 1.2 * 0.5 * (e.pressure || 0.5))),
      });
      this.events.drawn(performance.now() - e.timeStamp);
      return;
    }
    if (e.pointerType === 'touch') this.#touchMove(e);
  };

  #touchMove(e: PointerEvent): void {
    const touch = this.#touches.get(e.pointerId);
    if (!touch) return;
    touch.x = e.clientX;
    touch.y = e.clientY;
    const f = this.#fingers;
    if (!f || this.#penGuard(e.timeStamp)) return;
    const middle = this.#middle();
    const dy = middle - f.middle;
    f.middle = middle;
    if (Math.hypot(touch.x - touch.x0, touch.y - touch.y0) > TAP_MOVE) f.isTap = false;
    if (!f.isTap) this.events.scroll(-dy);
  }

  #up = (e: PointerEvent): void => {
    this.events.input(e, [e]);
    this.#release(e);
    if (this.#erasing === e.pointerId) {
      this.#erasing = null;
      this.events.eraseEnd();
      return;
    }
    const live = this.#live;
    if (live?.pointer === e.pointerId) {
      // Lifting reports no pressure, so the last real pressure is kept.
      const last = live.points.at(-1)!;
      const end = this.#toPoint(e, live.startedAt);
      if (end.x !== last.x || end.y !== last.y) live.points.push({ ...end, pressure: last.pressure });
      this.#live = null;
      this.events.stroke(live.points, live.input);
      this.#clearSoon();
      return;
    }
    const f = this.#fingers;
    if (e.pointerType !== 'touch' || !f) return;
    if (this.#touches.size > 0) {
      f.middle = this.#middle();
      return;
    }
    this.#fingers = null;
    if (f.isTap && f.most === 2 && e.timeStamp - f.startedAt <= TAP_MS) this.events.undo();
  };

  #cancel = (e: PointerEvent): void => {
    this.#release(e);
    this.#fingers = null;
    if (this.#erasing === e.pointerId) {
      this.#erasing = null;
      this.events.eraseEnd();
    }
    if (this.#live?.pointer === e.pointerId) this.#discard('cancelled');
  };

  #leave = (e: PointerEvent): void => {
    if (e.pointerType !== 'pen') return;
    this.#penNear = false;
    this.#penLeftAt = e.timeStamp;
  };

  #release(e: PointerEvent): void {
    this.#touches.delete(e.pointerId);
    if (e.pointerType === 'pen') {
      this.#penDown = false;
      this.#penLeftAt = e.timeStamp;
    }
  }

  #discard(reason: 'cancelled' | 'second-finger'): void {
    const live = this.#live;
    if (!live) return;
    this.#live = null;
    this.#clear();
    this.events.dropped(reason, live.input);
  }

  #eraseAt(e: PointerEvent, first: boolean): void {
    const p = this.#toPoint(e, e.timeStamp);
    this.events.erase(p.x, p.y, first);
  }

  #draw(predicted: InkPoint[]): void {
    const live = this.#live;
    if (!live) return;
    this.#clear();
    const points = predicted.length > 0 ? [...live.points, ...predicted] : live.points;
    const k = this.#scale * this.#dpr;
    this.#ctx.setTransform(k, 0, 0, k, 0, -this.#scrollY * this.#dpr);
    this.#ctx.fillStyle = this.brush.color;
    this.#ctx.fill(strokePath(points, this.brush, live.input));
    const b = boundsOf(points, this.brush.size + 2);
    const top = this.#scrollY * this.#dpr;
    this.#dirty = { x0: b.x0 * k, y0: b.y0 * k - top, x1: b.x1 * k, y1: b.y1 * k - top };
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
  #clearSoon(): void {
    clearTimeout(this.#clearTimer);
    this.#clearTimer = window.setTimeout(() => { if (!this.#live) this.#clear(); }, 50);
  }
}
