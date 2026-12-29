import type { Bounds } from '../ink/brush';
import { LINE_STEPS, marginLine, marginOf } from '../ink/papers';
import { numbersOf } from './blocks';
import { readPlanner } from '../model/planner';
import type { StoredBlock } from '../model/reduce';
import { bareWidth } from '../model/make';
import type { Block, BlockStyle, Id, Page, Run, RunFont } from '../model/types';

const INK = '#1F1E1C';
/** The fonts typed words can have, all kept with the app. */
export const FACES: Readonly<Record<RunFont, string>> = { sans: 'Page Inter', hand: 'Caveat', mono: 'JetBrains Mono',
  carlito: 'Page Carlito', arimo: 'Page Arimo', tinos: 'Page Tinos', caladea: 'Page Caladea', gelasio: 'Page Gelasio', garamond: 'Page EB Garamond', cousine: 'Page Cousine' };
/** Wanted from the start. The others are loaded once a page uses them. */
const FIRST: readonly RunFont[] = ['sans', 'hand', 'mono'];
const familyOf = (font?: RunFont) => (font && FACES[font] ? `"${FACES[font]}", "Page Newsreader", serif` : '"Page Newsreader", serif');
/** Page units in a point, 72 to the inch: a page has 9 to the millimetre. */
export const POINT = (9 * 25.4) / 72;
/** The gap under the letters on ruled paper, as a share of their size, and the most it may be. Leaves room for an underline. */
const ABOVE_LINE = 0.16, MOST_ABOVE = 8;
/** Where an underline and a line through go, from where letters stand, and how thick they are, as shares of the size. The same in app.css. */
const UNDER = 0.07, THROUGH = -0.24, THICK = 0.05;
/** About 68 letters, in multiples of the size of the type. */
const MEASURE = 31;
export const INDENT = 1.5;

type Sheet = Pick<Page, 'width' | 'height' | 'paper' | 'heading' | 'textTop' | 'textWidth' | 'space'>;
export type Measure = (text: string, font: string) => number;
interface Piece { text: string; x: number; font: string; color: string; size: number; mark?: string; underline?: boolean; strike?: boolean; /** How far above the others it stands. */ rise?: number; /** Added to each space, to fill the line. */ space?: number }
interface Line { y: number; pieces: Piece[] }
export interface Look { size: number; weight: number; line: number; /** From the top of a line to where letters stand. */ base: number; /** How much lower that is than the middle of the line, to sit on the paper's rules. */ drop: number }
export interface TextBox { id: Id; block: StoredBlock; top: number; height: number; /** Where the words begin, after any bullet. */ x: number; look: Look; lines: Line[]; number: number }
export interface TextLayout { left: number; width: number; bottom: number; boxes: readonly TextBox[]; byId: ReadonlyMap<Id, TextBox> }

let ctx: CanvasRenderingContext2D | null = null;
const widths = new Map<string, number>();
/** Everything is measured on a canvas, so a page breaks its lines in the same places on every device. */
function measure(text: string, font: string): number {
  if (typeof document === 'undefined') return text.length * Number(/([\d.]+)px/.exec(font)![1]) * 0.45;
  const key = `${font}|${text}`;
  let w = widths.get(key);
  if (w === undefined) {
    want(font);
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

export const sizeIn = (look: Pick<Look, 'size'>, run: Pick<Run, 'size'>) => (run.size ? Math.round(run.size * POINT) : look.size);
/** Raised and lowered words are this much of the size. The same in app.css. */
const SMALL = 0.62;
/** How far a browser raises and lowers them. */
const riseOf = (raise: Run['raise'], size: number) => (raise === 'up' ? Math.trunc(size / 3 + 1) : raise ? -Math.trunc(size / 5 + 1) : 0);
export const fontOf = (look: Look, run: Pick<Run, 'bold' | 'italic' | 'font' | 'size' | 'raise'>) =>
  `${run.italic ? 'italic ' : ''}${run.bold ? 700 : look.weight} ${run.raise ? (sizeIn(look, run) * SMALL).toFixed(2) : sizeIn(look, run)}px ${familyOf(run.font)}`;

export async function loadTextFonts(): Promise<void> {
  if (typeof document === 'undefined') return;
  const load = (look: string, font?: RunFont) => document.fonts.load(`${look} 32px ${familyOf(font)}`, 'aā');
  await Promise.all([...['400', '500', '700', 'italic 400', 'italic 700'].map((f) => load(f)), ...FIRST.map((f) => load('400', f))]).catch(() => {});
}

/** Every font there is, for something that is about to be sent and cannot be drawn again. */
export async function loadEveryFont(): Promise<void> {
  if (typeof document === 'undefined') return;
  await Promise.all((Object.keys(FACES) as RunFont[]).flatMap((f) => ['400', '700', 'italic 400', 'italic 700'].map((look) => document.fonts.load(`${look} 32px "${FACES[f]}"`, 'aā')))).catch(() => {});
  forgetWidths();
}

let arrived = (): void => {};
/** Called when a font a page uses has come, so that the page can be laid out again. */
export const whenFontsArrive = (run: () => void): void => { arrived = run; };
const wanted = new Set<string>();
function want(font: string): void {
  const look = font.replace(/[\d.]+px/, '32px');
  if (wanted.has(look)) return;
  wanted.add(look);
  if (document.fonts.check(look, 'aā')) return;
  document.fonts.load(look, 'aā').then((faces) => { if (faces.length > 0) { forgetWidths(); arrived(); } }, () => { wanted.delete(look); });
}

/** Steps in from the left, of about 5 mm. */
export const insetOf = (page: Pick<Page, 'width' | 'space'>, indent = 0) => indent * Math.round((bareWidth(page) < 1200 ? 40 : 32) * INDENT);

/** Where printed lines fall: every `step`, counted from `phase`. */
function rules(page: Sheet): { step: number; phase: number } | null {
  const step = LINE_STEPS[page.paper];
  if (!step) return null;
  const top = page.heading?.height ?? 0, above = page.space?.top ?? 0;
  // The meeting paper's lines begin at 328. A heading takes the place of its first 200.
  return { step, phase: above + (page.paper !== 'meeting' ? top : top ? top + 128 : 328) };
}

const baseSize = (page: Sheet) => (bareWidth(page) < 1200 ? 40 : 32);

const SIZES: Partial<Record<BlockStyle, number>> = { title: 1.75, heading: 1.25 };
export const usualSize = (page: Pick<Page, 'width' | 'space'>, style: BlockStyle) => Math.round((bareWidth(page) < 1200 ? 40 : 32) * (SIZES[style] ?? 1));

/** How a paragraph is set. Its lines are as tall as its largest words need, and on ruled paper always a whole number of printed lines. */
export function lookOf(page: Sheet, style: BlockStyle, { runs = [], spacing }: { runs?: readonly Run[]; spacing?: number } = {}): Look {
  const ruled = rules(page), size = usualSize(page, style), sizes = runs.filter((r) => r.text).map((r) => sizeIn({ size }, r));
  const big = sizes.length > 0 ? Math.max(...sizes) : size;
  let line: number, base: number;
  if (ruled) {
    // With more space, the empty lines come below the words.
    const tall = ruled.step * Math.ceil((big * 1.05) / ruled.step);
    line = spacing && spacing > 1 ? tall * 2 : tall;
    base = tall - Math.min(big * ABOVE_LINE, MOST_ABOVE);
  } else {
    const step = Math.round(baseSize(page) * 1.5);
    // Sizes and spacing nobody has changed keep the lines they always had.
    line = spacing || sizes.some((s) => s !== size) ? Math.round(big * 1.2 * (spacing ?? 1.25)) : step * Math.ceil((size * 1.05) / step);
    base = line / 2 + MIDDLE * big;
  }
  base = Math.round(base);
  return { size, line, weight: style === 'title' || style === 'heading' ? 500 : 400, base, drop: base - (line / 2 + BY_ITSELF * size) };
}
/** Lines on this paper are printed, so words can only stand on them. */
export const isRuled = (page: Sheet): boolean => rules(page) !== null;

export function edges(page: Sheet): { left: number; width: number } {
  const across = bareWidth(page), margin = marginOf(across), beside = page.space?.left ?? 0;
  // Words keep clear of the line down a page with a margin.
  const left = page.paper.startsWith('margin') ? marginLine(across) + 24 : Math.round(margin + (page.paper === 'checklist' ? 64 : /^(day|week)/.test(page.paper) ? 128 : 0));
  const most = across - left - margin;
  return { left: left + beside, width: page.textWidth === 'full' ? most : Math.min(most, MEASURE * baseSize(page)) };
}

/** The first line at or below `y` that sits on the paper's own lines. */
function onLine(page: Sheet, y: number): number {
  const r = rules(page);
  return Math.round(r ? r.phase + Math.ceil((y - r.phase) / r.step - 1e-6) * r.step : y);
}

export function usualTop(page: Sheet): number {
  const top = page.heading?.height ?? 0, above = page.space?.top ?? 0, r = rules(page);
  if (page.paper === 'meeting') return onLine(page, above + (top ? top + 40 : 250));
  const plan = readPlanner(page.paper);
  if (plan) return above + top + (plan.kind === 'day' ? 112 : 168);
  return above + top + (r ? r.step : top ? 32 : 96);
}

/** Where the words on a page begin. The lines may have been printed differently when that was chosen, so it goes to the nearest there are now. */
export function startOf(page: Sheet): number {
  const r = rules(page), { textTop } = page;
  if (textTop === undefined) return usualTop(page);
  if (!r) return textTop;
  const least = (page.heading?.height ?? 0) + (page.space?.top ?? 0), near = r.phase + Math.round((textTop - r.phase) / r.step) * r.step;
  return Math.round(near < least ? near + r.step : near);
}

/** Below ink that was there first, if there is any. */
export const topBelow = (page: Sheet, ink: number | null): number =>
  (ink === null || ink < usualTop(page) ? usualTop(page) : onLine(page, ink + 24));

export const indentOf = (style: BlockStyle, look: Look) => (style === 'bullet' || style === 'numbered' || style === 'checkbox' ? Math.round(look.size * INDENT) : 0);

/**
 * Breaks a paragraph into lines. Words that look alike are measured and drawn together, as a browser
 * does, because letters close up a little on either side of a space.
 */
function wrap(runs: readonly Run[], look: Look, x0: number, width: number, find: Measure): { pieces: Piece[]; /** The paragraph or the person ended it, not the edge. */ ended: boolean }[] {
  type Part = Omit<Piece, 'x'>;
  const lines: Piece[][] = [[]], ended = new Set<Piece[]>();
  const add = (line: Piece[], part: Part): void => {
    const last = line.at(-1);
    if (last?.font === part.font && last.color === part.color && last.mark === part.mark && last.underline === part.underline && last.strike === part.strike && last.rise === part.rise) last.text += part.text;
    else line.push({ ...part, x: last ? last.x + find(last.text, last.font) : x0 });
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
    const part = { font: fontOf(look, run), size: sizeIn(look, run) * (run.raise ? SMALL : 1), color: run.color ?? INK, ...(run.mark ? { mark: run.mark } : {}), ...(run.underline ? { underline: true } : {}), ...(run.strike ? { strike: true } : {}), ...(run.raise ? { rise: riseOf(run.raise, sizeIn(look, run)) } : {}) };
    for (const text of run.text.match(/\n|[^\S\n]+|[^\s-]*-+|[^\s-]+/g) ?? []) {
      if (text === '\n') { flush(); ended.add(lines.at(-1)!); lines.push([]); continue; }
      // Spaces hang past the edge and never start a line.
      if (!text.trim()) { flush(); add(lines.at(-1)!, { text, ...part }); continue; }
      word.push({ text, ...part });
      if (text.endsWith('-')) flush();
    }
  }
  flush();
  return lines.map((pieces, i) => ({ pieces, ended: i === lines.length - 1 || ended.has(pieces) }));
}

/** Moves a line to the middle or the right, or widens its spaces to fill it. Spaces at its end do not count. */
function aligned({ pieces: line, ended }: { pieces: Piece[]; ended: boolean }, align: Block['align'], x0: number, width: number, find: Measure): Piece[] {
  if (!align) return line;
  const last = line.findLast((p) => p.text.trim()), spare = last ? width - (last.x - x0 + find(last.text.trimEnd(), last.font)) : width;
  if (align === 'justify') {
    if (ended || !last || spare <= 0) return line;
    const to = line.indexOf(last), spaces = line.slice(0, to + 1).map((p, i) => (i === to ? p.text.trimEnd() : p.text).split(/\s/).length - 1), all = spaces.reduce((a, b) => a + b, 0);
    if (all === 0) return line;
    let before = 0;
    return line.map((p, i) => { const x = p.x + (before * spare) / all; before += spaces[i] ?? 0; return { ...p, x, space: spare / all }; });
  }
  const by = Math.max(0, align === 'center' ? spare / 2 : spare);
  return line.map((p) => ({ ...p, x: p.x + by }));
}

let kept = new WeakMap<readonly StoredBlock[], { key: string; layout: TextLayout }>();

/** Where each paragraph goes. Null when there are none. The same list on the same page gives the same object. */
export function layoutText(page: Sheet, blocks: readonly StoredBlock[], find: Measure = measure): TextLayout | null {
  if (blocks.length === 0) return null;
  const key = [page.width, page.paper, page.textTop, page.textWidth, page.heading?.height, page.space?.left, page.space?.top, page.space?.right].join();
  const known = kept.get(blocks);
  if (known?.key === key) return known.layout;
  const { left, width } = edges(page), boxes: TextBox[] = [];
  const numbers = numbersOf(blocks);
  let y = startOf(page);
  for (const [i, block] of blocks.entries()) {
    const look = lookOf(page, block.style, block), indent = insetOf(page, block.indent) + indentOf(block.style, look);
    const lines = wrap(block.runs, look, left + indent, width - indent, find).map((line, n) => ({ y: y + n * look.line + look.base, pieces: aligned(line, block.align, left + indent, width - indent, find) }));
    const height = lines.length * look.line;
    boxes.push({ id: block.id, block, top: y, height, x: left + indent, look, lines, number: numbers[i]! });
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
        const y = line.y - (p.rise ?? 0);
        ctx.font = p.font;
        ctx.wordSpacing = `${p.space ?? 0}px`;
        if (p.mark) {
          ctx.fillStyle = p.mark;
          ctx.fillRect(p.x, y - UP * p.size, ctx.measureText(p.text).width, p.size);
        }
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, p.x, y);
        if (p.underline || p.strike) {
          const width = ctx.measureText(p.text).width, thick = Math.max(1, p.size * THICK);
          if (p.underline) ctx.fillRect(p.x, y + p.size * UNDER, width, thick);
          if (p.strike) ctx.fillRect(p.x, y + p.size * THROUGH, width, thick);
        }
      }
      ctx.wordSpacing = '0px';
    }
  }
  ctx.restore();
}
