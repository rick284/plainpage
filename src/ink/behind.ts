import type { Page } from '../model/types';
import type { Bounds } from './brush';
import type { Printed } from './follow';

type Sheet = Pick<Page, 'width' | 'height' | 'background' | 'space'>;

/** What lies under the ink on a page made from a file. Drawing it takes time, so it is asked for first. */
export interface Behind {
  /** Paints as much as is ready. */
  draw(ctx: CanvasRenderingContext2D, page: Sheet, area: Bounds): void;
  /**
   * Makes part of the page (or all of it) ready at `scale` pixels to a page unit. Resolves to the
   * part that can now be drawn better, or null if nothing changed.
   */
  want(page: Sheet, scale: number, area: Bounds | null, soon?: boolean): Promise<Bounds | null>;
  /** Where words are printed, for the highlighter to follow. */
  words(page: Sheet): Promise<readonly Printed[]>;
}

/** Nothing, until the app says otherwise. The pen test page never does. */
export let behind: Behind = { draw() {}, want: () => Promise.resolve(null), words: () => Promise.resolve([]) };
export function putBehind(what: Behind): void { behind = what; }
