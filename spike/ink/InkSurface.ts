import type { Brush } from './brush';
import type { InkPoint, InputKind } from '../../src/model/types';

/** The first three are what Phase 0 compares. All off is the plain canvas. */
export interface InkOptions {
  desynchronized: boolean;
  prediction: boolean;
  inkApi: boolean;
  fingerDraws: boolean;
  eraser: boolean;
}

export type LossReason = 'cancelled' | 'second-finger';

export interface InkSurfaceEvents {
  /** The pen lifted. Called before anything else happens to the stroke. */
  stroke(points: InkPoint[], input: InputKind): void;
  started(input: InputKind): void;
  dropped(reason: LossReason, input: InputKind): void;
  erase(x: number, y: number, first: boolean): void;
  /** The eraser lifted. Everything since `first` is one step. */
  eraseEnd(): void;
  undo(): void;
  scroll(dy: number): void;
  touchIgnored(): void;
  /** Every pointer event, for the readings. */
  input(event: PointerEvent, samples: readonly PointerEvent[]): void;
  /** Milliseconds from the event being made to the drawing commands being issued. */
  drawn(ms: number): void;
}

/** Everything that turns input into live ink sits behind this, so it can be swapped (section 6). */
export interface InkSurface {
  setOptions(options: InkOptions): void;
  setBrush(brush: Brush): void;
  /** Page units to screen pixels, and how far the page is scrolled in screen pixels. */
  setView(scale: number, scrollY: number): void;
  /** What the browser actually granted, which can differ from what was asked for. */
  status(): { desynchronized: boolean; prediction: boolean; inkApi: boolean };
}
