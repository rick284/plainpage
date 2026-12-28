export type Id = string;
export type InputKind = 'pen' | 'touch' | 'mouse';

/** One raw sample. x and y are in page units; t is milliseconds since the stroke began. */
export interface InkPoint {
  x: number;
  y: number;
  /** 0 to 1 */
  pressure: number;
  /** degrees, -90 to 90 */
  tiltX: number;
  tiltY: number;
  t: number;
}

/** Phase 0 subset of the Stroke in BUILD-SPEC 9.1. `points` holds raw input, never computed widths. */
export interface Stroke {
  id: Id;
  page: Id;
  tool: 'ballpoint';
  color: string;
  size: number;
  brushVersion: number;
  input: InputKind;
  points: Uint8Array;
}
