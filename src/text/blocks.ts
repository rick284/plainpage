import { ulid } from '../model/id';
import { orderBetween } from '../model/order';
import type { StoredBlock } from '../model/reduce';
import type { Align, Block, BlockStyle, Id, Run } from '../model/types';

/** In reading order. The other version of a clash comes straight after the first. */
export function sortBlocks<T extends Block>(blocks: readonly T[]): T[] {
  return [...blocks].sort((a, b) => (a.order === b.order ? (a.id < b.id ? -1 : 1) : a.order < b.order ? -1 : 1));
}

export const textOf = (block: { runs: readonly Run[] }) => block.runs.map((r) => r.text).join('');

export function sameBlock(a: Block, b: Block): boolean {
  return a.order === b.order && a.style === b.style && !a.checked === !b.checked && a.align === b.align && a.spacing === b.spacing && a.indent === b.indent && JSON.stringify(tidyRuns(a.runs)) === JSON.stringify(tidyRuns(b.runs));
}

/** How words look, always with fields in one order, and without those that say nothing. */
export const lookOfRun = ({ bold, italic, underline, strike, color, font, mark, size, raise }: Omit<Run, 'text'>): Omit<Run, 'text'> => ({
  ...(bold ? { bold } : {}), ...(italic ? { italic } : {}), ...(underline ? { underline } : {}), ...(strike ? { strike } : {}),
  ...(color ? { color } : {}), ...(font ? { font } : {}), ...(mark ? { mark } : {}), ...(size ? { size } : {}), ...(raise ? { raise } : {}),
});

/** Joins runs that look alike and drops empty ones, always with fields in one order. */
export function tidyRuns(runs: readonly Run[]): Run[] {
  const out: Run[] = [];
  let was = '';
  for (const run of runs) {
    if (!run.text) continue;
    const look = lookOfRun(run), now = JSON.stringify(look), last = out.at(-1);
    if (last && was === now) last.text += run.text;
    else out.push({ text: run.text, ...look });
    was = now;
  }
  return out;
}

/** Changes the look of the letters from `from` up to `to`, counted from the start of the paragraph. */
export function relook(runs: readonly Run[], from: number, to: number, change: (run: Run) => Run): Run[] {
  let at = 0;
  return tidyRuns(runs.flatMap((run) => {
    const a = Math.min(Math.max(from - at, 0), run.text.length), b = Math.min(Math.max(to - at, a), run.text.length);
    at += run.text.length;
    const part = (text: string): Run => ({ ...run, text });
    return [part(run.text.slice(0, a)), ...(b > a ? [change(part(run.text.slice(a, b)))] : []), part(run.text.slice(b))];
  }));
}

export interface Draft { id: Id; style: BlockStyle; runs: Run[]; checked?: boolean; align?: Align; spacing?: number; indent?: number }

/** Gives paragraphs, in the order they stand, keys that sort that way. Keys already right are kept. */
export function numbered(page: Id, drafts: readonly Draft[], was: readonly Block[]): Block[] {
  const old = new Map(was.map((b) => [b.id, b.order]));
  let last: string | null = null;
  return drafts.map(({ id, style, runs, checked, align, spacing, indent }, i) => {
    let order = old.get(id);
    if (order === undefined || (last !== null && order <= last)) {
      const next = drafts.slice(i + 1).map((d) => old.get(d.id)).find((o) => o !== undefined && (last === null || o > last));
      order = orderBetween(last, next ?? null);
    }
    last = order;
    return { id, page, order, style, runs: tidyRuns(runs), ...(checked ? { checked } : {}), ...(align ? { align } : {}), ...(spacing ? { spacing } : {}), ...(indent ? { indent } : {}) };
  });
}

/** What each numbered paragraph is called. Each step in counts for itself, and anything else at the same step or further out starts it again. */
export function numbersOf(list: readonly { style: BlockStyle; indent?: number | undefined }[]): number[] {
  const counts: number[] = [];
  return list.map(({ style, indent = 0 }) => {
    counts.length = Math.min(counts.length, style === 'numbered' ? indent + 1 : indent);
    return style === 'numbered' ? (counts[indent] = (counts[indent] ?? 0) + 1) : 0;
  });
}

/** Both versions of a paragraph changed on two devices, made into ordinary paragraphs. */
export function settled(page: Id, blocks: readonly StoredBlock[]): Block[] {
  return numbered(page, blocks.map((b) => ({ ...b, id: b.conflictWith ? ulid() : b.id })), blocks);
}

/** Reads the marks people make at the start of a line. Used for converted handwriting and pasted text. */
export function draftsFrom(text: string): Draft[] {
  return text.replace(/\r\n?/g, '\n').split('\n').map((line): Draft => {
    const list = /^\s*(?:(\[[ xX]?\]|[☐☑])|([-*•])|(\d{1,3})[.)])\s+(?=\S)/.exec(line);
    if (!list) return { id: ulid(), style: 'body', runs: line.trim() ? [{ text: line.trimEnd() }] : [] };
    const runs = [{ text: line.slice(list[0].length).trimEnd() }];
    if (list[1]) return { id: ulid(), style: 'checkbox', runs, ...(/[xX☑]/.test(list[1]) ? { checked: true } : {}) };
    return { id: ulid(), style: list[2] ? 'bullet' : 'numbered', runs };
  });
}
