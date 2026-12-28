import type { Bounds } from '../ink/brush';
import { LINE_STEPS, marginLine, marginOf } from '../ink/papers';
import type { StoredBlock } from '../model/reduce';
import type { BlockStyle, Id, Page, Run, RunFont } from '../model/types';

const INK = '#1F1E1C';
/** The fonts typed words can have, all kept with the app. */
export const FACES: Readonly<Record<RunFont, string>> = { sans: 'Page Inter', hand: 'Caveat', mono: 'JetBrains Mono' };
const familyOf = (font?: RunFont) => (font && FACES[font] ? `"${FACES[font]}", "Page Newsreader", serif` : '"Page Newsreader", serif');
/** The gap under the letters on ruled paper, as a share of the space between lines. */
const ABOVE_LINE = 0.05;
/** About 68 letters, in multiples of the size of the type. */
const MEASURE = 31;
export const INDENT = 1.5;

type Sheet = Pick<Page, 'width' | 'height' | 'paper' | 'heading' | 'textTop'>;
export type Measure = (text: string, font: string) => number;
interface Piece { text: string; x: number; font: string; color: string; mark?: string }
interface Line { y: number; pieces: Piece[] }
export interface Look { size: number; weight: number; line: number; /** From the top of a line to where letters stand. */ base: number; /** How much lower that is than the middle of the line, to sit on the paper's rules. */ drop: number }
export interface TextBox { id: Id; block: StoredBlock; top: number; height: number; /** Where the words begin, after any bullet. */ x: number; look: Look; lines: Line[]; number: number }
export interface TextLayout { left: number; width: number; bottom: number; boxes: readonly TextBox[]; byId: ReadonlyMap<Id, TextBox> }

let ctx: CanvasRenderingContext2D | null = null;
const widths = new Map<string, number>();
/** Everything is measured on a canvas, so a page breaks its lines in the same places on every device. */
function measure(text: string, font: string): number {
  if (typeof document === 'undefined') return text.length * Number(/(\d+)px/.exec(font)![1]) * 0.45;
  const key = `${font}|${text}`;
  let w = widths.get(key);
  if (w === undefined) {
    if (!ctx) {
      ctx = document.createElement('canvas').getContext('2d')!;
      // Otherwise letters round to whole dots, and lines come out longer than the editor's.
      ctx.textRendering = 'geometricPrecision';
    }
    ctx.font = font;
    w = ctx.measureText(text).width;
    if (widths.size > 20000) widths.clear();
    widths.set(key, w);
  }
  return w;
}
/** Middle of the letters above where they stand, as a share of the size. Newsreader's own proportions. */
const MIDDLE = 0.235;
/** How far each typing font says it reaches, set in fonts.css, and where that puts letters on a line by themselves. */
const UP = 0.735, DOWN = 0.05, BY_ITSELF = (UP - DOWN) / 2;

export const fontOf = (look: Look, run: Pick<Run, 'bold' | 'italic' | 'font'>) =>
  `${run.italic ? 'italic ' : ''}${run.bold ? 700 : look.weight} ${look.size}px ${familyOf(run.font)}`;

export async function loadTextFonts(): Promise<void> {
  if (typeof document === 'undefined') return;
  const load = (look: string, font?: RunFont) => document.fonts.load(`${look} 32px ${familyOf(font)}`, 'aā');
  await Promise.all([...['400', '500', '700', 'italic 400', 'italic 700'].map((f) => load(f)), ...(Object.keys(FACES) as RunFont[]).map((f) => load('400', f))]).catch(() => {});
}

/** Where printed lines fall: every `step`, counted from `phase`. */
function rules(page: Sheet): { step: number; phase: number } | null {
  const step = LINE_STEPS[page.paper];
  if (!step) return null;
  const top = page.heading?.height ?? 0;
  // The meeting paper's lines begin at 328. A heading takes the place of its first 200.
  return { step, phase: page.paper !== 'meeting' ? top : top ? top + 128 : 328 };
}

const baseSize = (page: Sheet) => (page.width < 1200 ? 40 : 32);

export function lookOf(page: Sheet, style: BlockStyle): Look {
  const ruled = rules(page), base = baseSize(page), step = ruled?.step ?? Math.round(base * 1.5);
  const size = Math.round(base * (style === 'title' ? 1.75 : style === 'heading' ? 1.25 : 1));
  const line = step * Math.ceil((size * 1.05) / step);
  const middle = line / 2 + MIDDLE * size;
  const base0 = Math.round(ruled ? Math.max(middle, line - step * ABOVE_LINE) : middle);
  return { size, line, weight: style === 'title' || style === 'heading' ? 500 : 400, base: base0, drop: base0 - (line / 2 + BY_ITSELF * size) };
}

export function edges(page: Sheet): { left: number; width: number } {
  const margin = marginOf(page.width);
  // Words keep clear of the line down a page with a margin.
  const left = page.paper.startsWith('margin') ? marginLine(page.width) + 24 : Math.round(margin + (page.paper === 'checklist' ? 64 : page.paper === 'day' ? 128 : 0));
  return { left, width: Math.min(page.width - left - margin, MEASURE * baseSize(page)) };
}

/** The first line at or below `y` that sits on the paper's own lines. */
function onLine(page: Sheet, y: number): number {
  const r = rules(page);
  return Math.round(r ? r.phase + Math.ceil((y - r.phase) / r.step - 1e-6) * r.step : y);
}

export function usualTop(page: Sheet): number {
  const top = page.heading?.height ?? 0, r = rules(page);
  if (page.paper === 'meeting') return onLine(page, top ? top + 40 : 250);
  if (page.paper === 'day') return top + 112;
  return top + (r ? r.step : top ? 32 : 96);
}

/** Below ink that was there first, if there is any. */
export const topBelow = (page: Sheet, ink: number | null): number =>
  (ink === null || ink < usualTop(page) ? usualTop(page) : onLine(page, ink + 24));

export const indentOf = (style: BlockStyle, look: Look) => (style === 'bullet' || style === 'numbered' || style === 'checkbox' ? Math.round(look.size * INDENT) : 0);

/**
 * Breaks a paragraph into lines. Words that look alike are measured and drawn together, as a browser
 * does, because letters close up a little on either side of a space.
 */
function wrap(runs: readonly Run[], look: Look, x0: number, width: number, find: Measure): Piece[][] {
  type Part = Omit<Piece, 'x'>;
  const lines: Piece[][] = [[]];
  const add = (line: Piece[], { text, font, color, mark }: Part): void => {
    const last = line.at(-1);
    if (last?.font === font && last.color === color && last.mark === mark) last.text += text;
    else line.push({ text, font, color, ...(mark ? { mark } : {}), x: last ? last.x + find(last.text, last.font) : x0 });
  };
  const fits = (line: Piece[]) => { const last = line.at(-1); return !last || last.x - x0 + find(last.text, last.font) <= width; };
  // A word may be part bold, so it is gathered across runs before deciding where it goes.
  let word: Part[] = [];
  const flush = () => {
    if (word.length === 0) return;
    const line = lines.at(-1)!, trial = line.map((p) => ({ ...p }));
    for (const p of word) add(trial, p);
    if (fits(trial)) lines[lines.length - 1] = trial;
    else {
      const alone: Piece[] = [];
      for (const p of word) add(alone, p);
      if (fits(alone)) lines.push(alone);
      else {
        // Longer than a whole line, such as a web address.
        if (line.length > 0) lines.push([]);
        for (const { text, ...look } of word) {
          for (const letter of text) {
            const more = lines.at(-1)!.map((p) => ({ ...p }));
            add(more, { text: letter, ...look });
            if (fits(more) || lines.at(-1)!.length === 0) lines[lines.length - 1] = more;
            else { lines.push([]); add(lines.at(-1)!, { text: letter, ...look }); }
          }
        }
      }
    }
    word = [];
  };
  for (const run of runs) {
    const part = { font: fontOf(look, run), color: run.color ?? INK, ...(run.mark ? { mark: run.mark } : {}) };
    for (const text of run.text.match(/\n|[^\S\n]+|[^\s-]*-+|[^\s-]+/g) ?? []) {
      if (text === '\n') { flush(); lines.push([]); continue; }
      // Spaces hang past the edge and never start a line.
      if (!text.trim()) { flush(); add(lines.at(-1)!, { text, ...part }); continue; }
      word.push({ text, ...part });
      if (text.endsWith('-')) flush();
    }
  }
  flush();
  return lines;
}

let kept = new WeakMap<readonly StoredBlock[], { key: string; layout: TextLayout }>();

/** Where each paragraph goes. Null when there are none. The same list on the same page gives the same object. */
export function layoutText(page: Sheet, blocks: readonly StoredBlock[], find: Measure = measure): TextLayout | null {
  if (blocks.length === 0) return null;
  const key = [page.width, page.paper, page.textTop, page.heading?.height].join();
  const known = kept.get(blocks);
  if (known?.key === key) return known.layout;
  const { left, width } = edges(page), boxes: TextBox[] = [];
  let y = page.textTop ?? usualTop(page), number = 0;
  for (const block of blocks) {
    const look = lookOf(page, block.style), indent = indentOf(block.style, look);
    number = block.style === 'numbered' ? number + 1 : 0;
    const lines = wrap(block.runs, look, left + indent, width - indent, find).map((pieces, i) => ({ y: y + i * look.line + look.base, pieces }));
    const height = lines.length * look.line;
    boxes.push({ id: block.id, block, top: y, height, x: left + indent, look, lines, number });
    y += height;
  }
  const layout = { left, width, bottom: y, boxes, byId: new Map(boxes.map((b) => [b.id, b])) };
  kept.set(blocks, { key, layout });
  return layout;
}

/** For when the fonts arrive late. */
export function forgetWidths(): void {
  widths.clear();
  kept = new WeakMap();
}

export const tickBox = (box: TextBox) => {
  const side = Math.round(box.look.size * 0.8);
  return { x: box.x - Math.round(box.look.size * INDENT), y: box.top + box.look.base - side + Math.round(side * 0.1), side };
};

export function drawText(ctx: CanvasRenderingContext2D, layout: TextLayout, area: Bounds): void {
  ctx.save();
  ctx.textBaseline = 'alphabetic';
  ctx.textRendering = 'geometricPrecision';
  for (const box of layout.boxes) {
    if (box.top > area.y1 || box.top + box.height < area.y0) continue;
    const { block, look } = box, first = box.top + look.base;
    ctx.fillStyle = ctx.strokeStyle = INK;
    ctx.font = fontOf(look, {});
    const start = box.x - indentOf(block.style, look);
    if (block.style === 'bullet') ctx.fillText('•', start + look.size * 0.4, first);
    if (block.style === 'numbered') ctx.fillText(`${box.number}.`, start, first);
    if (block.style === 'checkbox') {
      const { x, y, side } = tickBox(box);
      ctx.lineWidth = 2.5;
      ctx.strokeRect(x, y, side, side);
      if (block.checked) {
        ctx.beginPath();
        ctx.moveTo(x + side * 0.2, y + side * 0.52);
        ctx.lineTo(x + side * 0.42, y + side * 0.75);
        ctx.lineTo(x + side * 0.82, y + side * 0.24);
        ctx.stroke();
      }
    }
    // Marks a paragraph that has another version.
    if (block.conflictWith) ctx.fillRect(layout.left - 24, box.top + 4, 6, box.height - 8);
    for (const line of box.lines) {
      if (line.y < area.y0 - 100 || line.y > area.y1 + 100) continue;
      for (const p of line.pieces) {
        ctx.font = p.font;
        if (p.mark) {
          ctx.fillStyle = p.mark;
          ctx.fillRect(p.x, line.y - UP * look.size, ctx.measureText(p.text).width, look.size);
        }
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, p.x, line.y);
      }
    }
  }
  ctx.restore();
}
