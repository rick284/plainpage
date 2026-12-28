/** Live figures for the readings panel. No drawing or saving happens here. */
export class Meter {
  finished = 0;
  cancelled = 0;
  secondFinger = 0;
  touchIgnored = 0;
  droppedFrames = 0;
  pressure: [number, number] | null = null;
  tilt: [number, number] | null = null;
  readonly types = new Set<string>();
  readonly buttons = new Set<number>();
  last: PointerEvent | null = null;
  bestRate = 0;

  #sampleTimes: number[] = [];
  #delays: number[] = [];
  #intervals: number[] = [];
  #lastFrame = 0;

  reset(): void {
    this.finished = this.cancelled = this.secondFinger = this.touchIgnored = this.droppedFrames = this.bestRate = 0;
    this.pressure = this.tilt = null;
    this.types.clear();
    this.buttons.clear();
    this.#delays = [];
  }

  input(e: PointerEvent, samples: readonly PointerEvent[]): void {
    this.last = e;
    this.types.add(e.pointerType);
    this.buttons.add(e.buttons);
    if (e.buttons === 0) return;
    for (const s of samples) {
      this.#sampleTimes.push(s.timeStamp);
      this.pressure = widen(this.pressure, s.pressure);
      this.tilt = widen(this.tilt, Math.max(Math.abs(s.tiltX ?? 0), Math.abs(s.tiltY ?? 0)));
    }
    this.bestRate = Math.max(this.bestRate, this.rate());
  }

  drawn(ms: number): void {
    this.#delays.push(ms);
    if (this.#delays.length > 1000) this.#delays.shift();
  }

  rate(): number {
    const since = performance.now() - 1000;
    while (this.#sampleTimes.length > 0 && this.#sampleTimes[0]! < since) this.#sampleTimes.shift();
    return this.#sampleTimes.length;
  }

  delay(): number | null {
    return this.#delays.length === 0 ? null : median(this.#delays);
  }

  refreshHz(): number | null {
    return this.#intervals.length < 20 ? null : Math.round(1000 / median(this.#intervals));
  }

  /** Call once per animation frame. Frames are only counted as dropped while something is down. */
  frame(now: number): void {
    const gap = now - this.#lastFrame;
    this.#lastFrame = now;
    if (gap <= 0 || gap > 1000) return;
    if (this.#intervals.length >= 20 && (this.last?.buttons ?? 0) > 0) {
      this.droppedFrames += Math.max(0, Math.round(gap / median(this.#intervals)) - 1);
    }
    this.#intervals.push(gap);
    if (this.#intervals.length > 120) this.#intervals.shift();
  }
}

function widen(range: [number, number] | null, value: number): [number, number] {
  return range ? [Math.min(range[0], value), Math.max(range[1], value)] : [value, value];
}

function median(values: readonly number[]): number {
  return [...values].sort((a, b) => a - b)[values.length >> 1]!;
}
