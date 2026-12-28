export interface GestureEvents {
  move(dx: number, dy: number): void;
  zoom(factor: number, x: number, y: number): void;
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
const SWIPE = 60;
const SWIPE_MS = 600;
/** Phones and Windows use the outermost strip for their own gestures. */
const EDGE = 24;
const ZONE = 96;

interface Finger { x: number; y: number; x0: number; y0: number }

/** Turns fingers into scrolling, zooming and page turns. Positions are within the page area. */
export class Gestures {
  #fingers = new Map<number, Finger>();
  #startedAt = 0;
  #most = 0;
  #isTap = true;
  #total = { x: 0, y: 0, zoom: 1 };
  #from: 'top' | 'bottom' | 'side' | null = null;
  #taken = false;
  #middle = { x: 0, y: 0, spread: 0 };
  #moved = new Set<number>();
  #swipes = { next: false, previous: false };

  constructor(private readonly events: GestureEvents, private readonly size: () => { width: number; height: number }) {}

  get active(): boolean { return this.#fingers.size > 0; }

  down(id: number, x: number, y: number, time: number): void {
    if (this.#fingers.size === 0) {
      const { width, height } = this.size();
      this.#startedAt = time;
      this.#most = 0;
      this.#isTap = true;
      this.#taken = false;
      this.#total = { x: 0, y: 0, zoom: 1 };
      this.#from = x < EDGE || x > width - EDGE ? 'side'
        : y >= EDGE && y < ZONE ? 'top'
        : y <= height - EDGE && y > height - ZONE ? 'bottom' : null;
      this.#swipes = { next: !this.events.canMove(-1), previous: !this.events.canMove(1) };
    }
    this.#moved.clear();
    this.#fingers.set(id, { x, y, x0: x, y0: y });
    this.#most = Math.max(this.#most, this.#fingers.size);
    this.#middle = this.#measure();
  }

  move(id: number, x: number, y: number): void {
    const finger = this.#fingers.get(id);
    if (!finger) return;
    finger.x = x;
    finger.y = y;
    if (Math.hypot(x - finger.x0, y - finger.y0) > TAP_MOVE) this.#isTap = false;
    // Fingers report one at a time. Waiting for them all stops a quick swipe looking like a pinch.
    const again = this.#moved.has(id);
    this.#moved.add(id);
    if (!again && this.#moved.size < this.#fingers.size) return;
    this.#follow();
  }

  #follow(): void {
    this.#moved.clear();
    const now = this.#measure(), was = this.#middle;
    this.#middle = now;
    if (this.#isTap || this.#taken) return;
    const dx = now.x - was.x, dy = now.y - was.y;
    this.#total.x += dx;
    this.#total.y += dy;
    if (this.#from === 'top' && this.#most === 2) {
      if (this.#total.y > SWIPE) this.#take(() => this.events.drawer());
      return;
    }
    if (this.#from === 'bottom' && this.#total.y < -SWIPE && -this.#total.y > 2 * Math.abs(this.#total.x)) {
      this.#take(() => this.events.scrubber());
      return;
    }
    if (this.#fingers.size >= 2 && was.spread > 0 && now.spread > 0) {
      const factor = now.spread / was.spread;
      this.#total.zoom *= factor;
      // Small changes in spread while scrolling are not a pinch.
      if (Math.abs(this.#total.zoom - 1) > 0.08) this.events.zoom(factor, now.x, now.y);
    }
    this.events.move(dx, dy);
  }

  up(id: number, time: number): void {
    const finger = this.#fingers.get(id);
    if (!finger) return;
    if (this.#moved.size > 0) this.#follow();
    this.#fingers.delete(id);
    if (this.#fingers.size > 0) {
      this.#middle = this.#measure();
      return;
    }
    const took = time - this.#startedAt, { x, y, zoom } = this.#total;
    if (this.#isTap) {
      if (took <= TAP_MS && this.#most === 1) this.events.tap(finger.x, finger.y);
      if (took <= TAP_MS && this.#most === 2) this.events.undo();
      if (took <= TAP_MS && this.#most === 3) this.events.redo();
    } else if (!this.#taken && this.#from !== 'side' && this.#most <= 2 && took <= SWIPE_MS
      && Math.abs(x) > SWIPE && Math.abs(x) > 2 * Math.abs(y) && Math.abs(zoom - 1) <= 0.08) {
      const direction = x < 0 ? 'next' : 'previous';
      if (this.#swipes[direction]) this.events.swipe(direction);
    }
    this.events.end();
  }

  cancel(): void {
    if (this.#fingers.size === 0) return;
    this.#fingers.clear();
    this.#moved.clear();
    this.events.end();
  }

  #take(action: () => void): void {
    this.#taken = true;
    action();
  }

  #measure(): { x: number; y: number; spread: number } {
    const all = [...this.#fingers.values()];
    const n = Math.max(1, all.length);
    const x = all.reduce((sum, f) => sum + f.x, 0) / n, y = all.reduce((sum, f) => sum + f.y, 0) / n;
    return { x, y, spread: all.length < 2 ? 0 : all.reduce((sum, f) => sum + Math.hypot(f.x - x, f.y - y), 0) / n };
  }
}
