import type { InkPoint, InputKind } from '../model/types';
import type { Brush } from './brush';
import type { Place } from './place';

export type Mode = 'draw' | 'erase' | 'lasso';

export interface InkOptions {
  mode: Mode;
  /** On the phone in Write mode one finger draws. Otherwise fingers only move the page. */
  fingerDraws: boolean;
  /** Read mode: nothing can be marked, whatever touches the page. */
  reading: boolean;
  /** The pen and the mouse move the page and tap things, as a finger does. */
  pointing: boolean;
}

export interface InkSurfaceEvents {
  started(): void;
  /** The pen lifted. Called before anything else happens to the stroke. */
  stroke(points: InkPoint[], input: InputKind): void;
  /** An unfinished mark was thrown away: a palm, a second finger, or the system took over. */
  dropped(): void;
  /** `reach` is how far the eraser stretches from its middle, in page units. */
  erase(x: number, y: number, first: boolean, reach: number): void;
  /** The eraser lifted. Everything since `first` is one step. */
  eraseEnd(): void;
  /** It was the first finger of a pinch. Put back everything since `first`. */
  eraseDropped(): void;
  /** A loop was drawn, in page units. */
  lasso(loop: { x: number; y: number }[]): void;
}

/** Where the page sits in the window, and how big it is in page units. */
export interface Placing extends Place { width: number; height: number }

/** Everything that turns input into live ink sits behind this, so it can be swapped (section 6). */
export interface InkSurface {
  setOptions(options: InkOptions): void;
  setBrush(brush: Brush): void;
  setView(place: Placing): void;
  stop(): void;
}
