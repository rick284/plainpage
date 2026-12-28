import type { Id, Stroke } from '../model/types';

export interface StrokeChange {
  add: readonly Stroke[];
  remove: readonly Id[];
}

export interface Store {
  strokes(page: Id): Promise<Stroke[]>;
  /** Adds and removes together, or not at all. Resolves once the change is on disk. */
  apply(change: StrokeChange): Promise<void>;
}
