import type { Bounds } from './brush';

/** Where the page's corner sits in the window, its size (screen pixels to a page unit) and how far it is turned, in radians. */
export interface Place { scale: number; x: number; y: number; angle: number }
export interface Spot { x: number; y: number }

export function toScreen({ scale, x, y, angle }: Place, p: Spot): Spot {
  const c = Math.cos(angle) * scale, s = Math.sin(angle) * scale;
  return { x: x + p.x * c - p.y * s, y: y + p.x * s + p.y * c };
}

export function toPage({ scale, x, y, angle }: Place, p: Spot): Spot {
  const c = Math.cos(angle) / scale, s = Math.sin(angle) / scale, dx = p.x - x, dy = p.y - y;
  return { x: dx * c + dy * s, y: dy * c - dx * s };
}

const around = (list: readonly Spot[]): Bounds => ({
  x0: Math.min(...list.map((p) => p.x)), y0: Math.min(...list.map((p) => p.y)),
  x1: Math.max(...list.map((p) => p.x)), y1: Math.max(...list.map((p) => p.y)),
});
const corners = (b: Bounds): Spot[] => [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }];

/** The upright box round part of the page as it lies on screen, and the other way about. */
export const boxOnScreen = (place: Place, area: Bounds): Bounds => around(corners(area).map((p) => toScreen(place, p)));
export const boxOnPage = (place: Place, area: Bounds): Bounds => around(corners(area).map((p) => toPage(place, p)));

/** An angle between minus and plus half a turn. */
export const tidyAngle = (a: number): number => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
/** Turned or not, but close enough to a quarter turn that one was meant. */
export function squared(angle: number, within: number): number {
  const a = tidyAngle(angle), quarter = Math.round(a / (Math.PI / 2)) * (Math.PI / 2);
  return Math.abs(a - quarter) < within ? tidyAngle(quarter) || 0 : a;
}
