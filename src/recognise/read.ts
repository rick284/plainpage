import type { Bounds } from '../ink/brush';
import { union } from '../ink/brush';
import type { Drawn } from '../ink/drawn';
import type { Layer } from '../model/types';

/** The tallest part of a page sent as one picture, as a share of its width. */
const TALLEST = 1.35;
/** Pixels along the longer side. Enough for small writing, and no more than the reader makes use of. */
const PIXELS = 2200;
const MOST = 8;
const PAD = 24;

export interface Heard { text: string; model: string }
export class ReadError extends Error {
  constructor(readonly code: string, readonly missing: string[] = []) { super(code); }
}

/** Splits ink from top to bottom into parts of a good size, between lines of writing where it can. */
export function partsOf(ink: readonly Drawn[]): Bounds[] {
  if (ink.length === 0) return [];
  const all = union(ink.map((d) => d.bounds)), most = Math.max(400, (all.x1 - all.x0) * TALLEST);
  const spans = ink.map((d) => [d.bounds.y0, d.bounds.y1] as const).sort((a, b) => a[0] - b[0]);
  // Rows with no ink on them.
  const gaps: number[] = [];
  let low = all.y0;
  for (const [y0, y1] of spans) {
    if (y0 > low) gaps.push((low + y0) / 2);
    low = Math.max(low, y1);
  }
  const cuts = [all.y0];
  while (all.y1 - cuts.at(-1)! > most) {
    const from = cuts.at(-1)!;
    cuts.push(gaps.findLast((y) => y > from + most * 0.3 && y <= from + most) ?? from + most);
  }
  cuts.push(all.y1);
  return cuts.slice(1).map((y1, i) => ({ x0: all.x0 - PAD, x1: all.x1 + PAD, y0: cuts[i]! - PAD / 2, y1: y1 + PAD / 2 }));
}

type Draw = (ink: readonly Drawn[], layers: Layer[], area: Bounds, scale: number, paper: boolean) => HTMLCanvasElement;

/** Only the ink, on plain paper: no typed words, printed lines or meeting details leave the device. */
export async function picturesOf(ink: readonly Drawn[], layers: Layer[], draw: Draw): Promise<{ canvas: HTMLCanvasElement; data: string }[]> {
  const parts = partsOf(ink);
  if (parts.length > MOST) throw new ReadError('long');
  return Promise.all(parts.map(async (area) => {
    const scale = Math.min(2, PIXELS / Math.max(area.x1 - area.x0, area.y1 - area.y0));
    const canvas = draw(ink, layers, area, scale, true);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
    if (!blob) throw new Error('No picture');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return { canvas, data: btoa(text) };
  }));
}

export async function readPictures(pictures: readonly string[], signal: AbortSignal): Promise<Heard> {
  let reply: Response;
  try {
    reply = await fetch('/api/recognise', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pictures }), signal });
  } catch {
    throw new ReadError(signal.aborted ? 'stopped' : 'offline');
  }
  const body = (await reply.json().catch(() => ({}))) as { error?: string; missing?: string[]; text?: string; model?: string };
  if (!reply.ok || typeof body.text !== 'string') throw new ReadError(body.error ?? 'reader', body.missing);
  return { text: body.text, model: body.model ?? '' };
}

/** Says which ink was read. Any change to it gives a different answer. */
export async function versionOf(ink: readonly Drawn[]): Promise<string> {
  const ids = ink.map((d) => d.stroke.id).sort().join();
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ids)));
  return [...hash.subarray(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const wordsOf = (text: string) => text.split(/\s+/).filter((w) => /[\p{L}\p{N}?]/u.test(w));

/** How many words were wrong, counting each one changed, added or taken out while checking. */
export function marked(heard: string, checked: string): { words: number; wrong: number } {
  const a = wordsOf(heard), b = wordsOf(checked);
  let row = b.map((_, j) => j + 1);
  row.unshift(0);
  for (const [i, word] of a.entries()) {
    const next = [i + 1];
    for (const [j, other] of b.entries()) next.push(Math.min(row[j + 1]! + 1, next[j]! + 1, row[j]! + (word === other ? 0 : 1)));
    row = next;
  }
  // A word still marked as unclear was not read, even if nobody corrected it.
  const unclear = b.filter((w) => w.includes('[?]')).length;
  return { words: Math.max(b.length, 1), wrong: Math.min(Math.max(b.length, 1), Math.max(row.at(-1)!, unclear)) };
}

/** The spec asks for 90 words in 100 over 20 pages before anything reads pages by itself. */
export interface Mark { page: string; words: number; wrong: number }
export const PAGES_TO_TEST = 20;
