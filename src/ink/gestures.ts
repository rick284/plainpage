import { tidyAngle } from './place';

export interface GestureEvents {
  /** The first finger has landed. */
  begin?(): void;
  /** It was a hand coming to rest, not a gesture. Put the page back as it was at `begin`. */
  takeBack?(): void;
  move(dx: number, dy: number): void;
  zoom(factor: number, x: number, y: number): void;
  /** Turned about a point, in radians. */
  turn?(angle: number, x: number, y: number): void;
  /** Two fingers are pulling the page sideways, past where scrolling stops. */
  loosen?(): void;
  /** Every finger has lifted. */
  end(): void;
  /** One finger, no movement. */
  tap(x: number, y: number): void;
  undo(): void;
  redo(): void;
  swipe(direction: 'next' | 'previous'): void;
  drawer(): void;
  scrubber(): void;
  /** Whether the page can still slide sideways this way. If it can, a sideways drag is not a swipe. */
  canMove(dx: number): boolean;
}

const TAP_MOVE = 12;
const TAP_MS = 300;
/** One finger, or the pen used to point, may take its time. */
const SLOW_TAP_MS = 700;
const SWIPE = 60;
const SWIPE_MS = 600;
/** Phones and Windows use the outermost strip for their own gestures. */
const EDGE = 24;
const ZONE = 64;
/** Small changes while scrolling are neither a pinch nor a turn. Once past these, every change counts. */
const PINCH = 0.05;
const TWIST = 0.14;
/** A pinch twists a little by itself. */
const TWIST_IN_PINCH = 0.21;
const TWIST_REACH = 10;
const PULL = 40;

interface Finger { x: number; y: number; x0: number; y0: number }

/** Turns fingers into scrolling, zooming and page turns. Positions are within the page area. */
export class Gestures {
  #fingers = new Map<number, Finger>();
  #startedAt = 0;
  #most = 0;
  #isTap = true;
  #total = { x: 0, y: 0, zoom: 1, turn: 0 };
  #pinching = false;
  #turning = false;
  #loose = false;
  /** Fingers that did not move last time are not waited for. */
  #still = new Set<number>();
  #from: 'top' | 'bottom' | 'side' | null = null;
  #taken = false;
  #middle = { x: 0, y: 0, spread: 0, angle: 0 };
  #moved = new Set<number>();
  #swipes = { next: false, previous: false };

  constructor(private readonly events: GestureEvents, private readonly size: () => { width: number; height: number }) {}

  get active(): boolean { return this.#fingers.size > 0; }

  /** Two or more fingers have taken part. Then it is a pinch, a turn or a push, and never a resting hand. */
  get several(): boolean { return this.#most > 1; }
  get since(): number { return this.#startedAt; }

  down(id: number, x: number, y: number, time: number): void {
    if (this.#fingers.size === 0) {
      const { width, height } = this.size();
      this.#startedAt = time;
      this.events.begin?.();
      this.#most = 0;
      this.#isTap = true;
      this.#taken = false;
      this.#total = { x: 0, y: 0, zoom: 1, turn: 0 };
      this.#pinching = this.#turning = this.#loose = false;
      this.#from = x < EDGE || x > width - EDGE ? 'side'
        : y >= EDGE && y < ZONE ? 'top'
        : y <= height - EDGE && y > height - ZONE ? 'bottom' : null;
      this.#swipes = { next: !this.events.canMove(-1), previous: !this.events.canMove(1) };
    }
    this.#moved.clear();
    this.#still.clear();
    this.#fingers.set(id, { x, y, x0: x, y0: y });
    this.#most = Math.max(this.#most, this.#fingers.size);
    this.#middle = this.#measure();
  }

  /** It moves the page and is not a tap. */
  notATap(): void { this.#isTap = false; }

  move(id: number, x: number, y: number, time = this.#startedAt): void {
    const finger = this.#fingers.get(id);
    if (!finger) return;
    finger.x = x;
    finger.y = y;
    if (Math.hypot(x - finger.x0, y - finger.y0) > TAP_MOVE) this.#isTap = false;
    // Fingers report one at a time. Waiting for them all stops a quick swipe looking like a pinch.
    const again = this.#moved.has(id);
    this.#moved.add(id);
    if (!again && [...this.#fingers.keys()].some((f) => !this.#moved.has(f) && !this.#still.has(f))) return;
    this.#follow(time);
  }

  #follow(time: number): void {
    this.#still = new Set([...this.#fingers.keys()].filter((f) => !this.#moved.has(f)));
    this.#moved.clear();
    const now = this.#measure(), was = this.#middle;
    this.#middle = now;
    const two = this.#fingers.size >= 2 && was.spread > 0 && now.spread > 0;
    const factor = two ? now.spread / was.spread : 1, turn = two ? tidyAngle(now.angle - was.angle) : 0;
    this.#total.zoom *= factor;
    this.#total.turn += turn;
    if (this.#isTap || this.#taken) return;
    const dx = now.x - was.x, dy = now.y - was.y;
    this.#total.x += dx;
    this.#total.y += dy;
    // Quick, and up or down only. Anything else that starts near an edge moves the page like any other drag.
    const flick = time - this.#startedAt <= SWIPE_MS && Math.abs(this.#total.y) > SWIPE && Math.abs(this.#total.y) > 2 * Math.abs(this.#total.x) && !this.#pinching && !this.#turning;
    if (flick && this.#from === 'top' && this.#most === 2 && this.#total.y > 0) { this.#take(() => this.events.drawer()); return; }
    if (flick && this.#from === 'bottom' && this.#total.y < 0) { this.#take(() => this.events.scrubber()); return; }
    if (two) {
      if (this.#pinching) this.events.zoom(factor, now.x, now.y);
      if (this.#turning) this.events.turn?.(turn, now.x, now.y);
      this.#pinching ||= Math.abs(this.#total.zoom - 1) > PINCH;
      this.#turning ||= Math.abs(this.#total.turn) > (this.#pinching ? TWIST_IN_PINCH : TWIST) && Math.abs(this.#total.turn) * now.spread > TWIST_REACH;
      if (!this.#loose && Math.abs(this.#total.x) > PULL) { this.#loose = true; this.events.loosen?.(); }
    }
    this.events.move(dx, dy);
  }

  /** When one finger last moved the page briefly. Anything longer, or with two fingers, was meant. */
  endedAt = -Infinity;
  up(id: number, time: number): void {
    const finger = this.#fingers.get(id);
    if (!finger) return;
    if (this.#moved.size > 0) this.#follow(time);
    this.#fingers.delete(id);
    this.#still.clear();
    if (this.#fingers.size > 0) {
      this.#middle = this.#measure();
      return;
    }
    const took = time - this.#startedAt, { x, y, zoom } = this.#total;
    if (this.#isTap) {
      if (took <= SLOW_TAP_MS && this.#most === 1) this.events.tap(finger.x, finger.y);
      if (took <= TAP_MS && this.#most === 2) this.events.undo();
      if (took <= TAP_MS && this.#most === 3) this.events.redo();
    } else if (!this.#taken && this.#from !== 'side' && this.#most <= 2 && took <= SWIPE_MS
      && Math.abs(x) > SWIPE && Math.abs(x) > 2 * Math.abs(y) && Math.abs(zoom - 1) <= 0.08 && !this.#pinching && !this.#turning) {
      const direction = x < 0 ? 'next' : 'previous';
      if (this.#swipes[direction]) this.events.swipe(direction);
    }
    this.endedAt = this.#isTap || this.#taken || this.several || took > SWIPE_MS ? -Infinity : time;
    this.events.end();
  }

  /** `meant` is false when the fingers turn out to be a hand coming to rest. */
  cancel(meant = true): void {
    if (this.#fingers.size === 0) return;
    this.#fingers.clear();
    this.#moved.clear();
    if (meant || this.#isTap) this.events.end(); else this.takeBack();
  }

  takeBack(): void {
    this.endedAt = -Infinity;
    this.events.takeBack?.();
  }

  #take(action: () => void): void {
    this.#taken = true;
    action();
  }

  #measure(): { x: number; y: number; spread: number; angle: number } {
    const all = [...this.#fingers.values()];
    const n = Math.max(1, all.length);
    const x = all.reduce((sum, f) => sum + f.x, 0) / n, y = all.reduce((sum, f) => sum + f.y, 0) / n;
    const [a, b] = all;
    return { x, y, angle: a && b ? Math.atan2(b.y - a.y, b.x - a.x) : 0, spread: all.length < 2 ? 0 : all.reduce((sum, f) => sum + Math.hypot(f.x - x, f.y - y), 0) / n };
  }
}
