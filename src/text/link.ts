import { ulid } from '../model/id';
import type { Block, BlockStyle, Id, Run } from '../model/types';
import { lookOfRun, numbered, sameBlock, textOf, tidyRuns, type Draft } from './blocks';

/*
 * Keeps a note's typed words and one tab of a Google Doc the same. Only words, and the kind of
 * paragraph, go across: bold, colours and fonts stay where they were put. What both sides last
 * agreed on is kept as one short code for each paragraph, so it can be seen which side has changed.
 */

/** One paragraph of the tab, as it stands in the Doc. */
export interface DocPara {
  text: string;
  style: BlockStyle;
  indent: number;
  checked?: boolean;
  /** One of Google's own checklists, which do not say what is ticked. */
  native?: true;
  /** All its characters, with where each one is in the Doc. */
  raw: string;
  at: number[];
  start: number;
  end: number;
  /** The last in the tab. Google never lets its end be deleted. */
  last: boolean;
  /** Something other than a paragraph follows, such as a table. The same goes for its end. */
  held: boolean;
}
export type DocRequest = Record<string, unknown>;

/** A paragraph both sides agreed on: which one, its code in the note, and its code in the Doc if that differs. */
export type BaseRow = [block: Id, note: string, doc?: string];

const isList = (style: BlockStyle) => style === 'bullet' || style === 'numbered';
/** Google drops these characters, so they are never sent. A new line inside a paragraph is another character there. */
const cleaned = (text: string) => text.replace(/\n/g, '\v').replace(/[\0-\x08\x0c-\x1f\ue000-\uf8ff]/g, '');
const words = (b: { runs: readonly Run[] }) => cleaned(textOf(b));

/** Short, and as good as never the same for two different paragraphs. */
function code(text: string): string {
  let a = 0x811c9dc5, b = 0x1b873593;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
    b ^= b >>> 13;
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
const key = (style: BlockStyle, indent: number, checked: string, text: string) => code(`${style}|${isList(style) ? indent : 0}|${style === 'checkbox' ? checked : ''}|${text}`);
export const noteKey = (b: Pick<Block, 'style' | 'indent' | 'checked' | 'runs'>) => key(b.style, b.indent ?? 0, b.checked ? '1' : '0', words(b));
export const docKey = (p: Pick<DocPara, 'style' | 'indent' | 'checked' | 'native' | 'text'>) => key(p.style, p.indent, p.native ? '?' : p.checked ? '1' : '0', p.text);

/** Google always keeps one empty paragraph at the end. It is not part of the words. */
const isFoot = (p: DocPara | undefined) => p !== undefined && p.last && p.raw === '' && p.style === 'body' && p.end - p.start === 1;
const withoutFoot = (paras: readonly DocPara[]) => (isFoot(paras.at(-1)) ? paras.slice(0, -1) : [...paras]);

/** How alike two texts are, from 0 to 1, by the words they share. */
function alike(a: string, b: string): number {
  const x = a.toLowerCase().split(/\s+/).filter(Boolean), y = new Set(b.toLowerCase().split(/\s+/).filter(Boolean));
  if (x.length + y.size === 0) return 1;
  const shared = new Set(x.filter((w) => y.has(w))).size;
  return (2 * shared) / (new Set(x).size + y.size);
}

/** Finds each agreed paragraph in the Doc: the same one, or failing that the one most like it, in order. */
function pairUp(base: readonly BaseRow[], texts: readonly (string | null)[], doc: readonly DocPara[]): Map<number, number> {
  const pairs = new Map<number, number>(), want = base.map(([, n, d]) => d ?? n), have = doc.map(docKey);
  let from = 0, a = base.length, b = doc.length;
  while (from < a && from < b && want[from] === have[from]) { pairs.set(from, from); from++; }
  while (a > from && b > from && want[a - 1] === have[b - 1]) pairs.set(--a, --b);
  const n = a - from, m = b - from;
  const gain = (i: number, j: number) => {
    if (want[from + i] === have[from + j]) return 3;
    const text = texts[from + i];
    if (text == null) return 0;
    const like = alike(text, doc[from + j]!.text);
    return like > 0.4 ? 1 + like : 0;
  };
  // Very long and all different: only what is exactly the same is looked for.
  const quick = n * m > 1_000_000, best = Array.from({ length: n + 1 }, () => new Float32Array(m + 1)), of = quick ? (i: number, j: number) => (want[from + i] === have[from + j] ? 3 : 0) : gain;
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    const g = of(i, j);
    best[i]![j] = Math.max(best[i + 1]![j]!, best[i]![j + 1]!, g > 0 ? Math.fround(g + best[i + 1]![j + 1]!) : 0);
  }
  let i = 0, j = 0, lastI = -1, lastJ = -1;
  // One changed past knowing, alone between two that match, is still the same paragraph.
  const lone = (toI: number, toJ: number) => { if (toI - lastI === 2 && toJ - lastJ === 2) pairs.set(from + lastI + 1, from + lastJ + 1); };
  while (i < n && j < m) {
    const g = of(i, j);
    if (g > 0 && best[i]![j] === Math.fround(g + best[i + 1]![j + 1]!)) { lone(i, j); pairs.set(from + i, from + j); lastI = i++; lastJ = j++; }
    else if (best[i]![j] === best[i + 1]![j]) i++;
    else j++;
  }
  lone(n, m);
  return pairs;
}

/** The longest list of entries that still stand in their old order. The rest have been moved. */
function inPlace(positions: readonly number[]): Set<number> {
  const tails: number[] = [], before: number[] = [];
  positions.forEach((p, i) => {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (positions[tails[mid]!]! < p) lo = mid + 1; else hi = mid; }
    before[i] = lo > 0 ? tails[lo - 1]! : -1;
    tails[lo] = i;
  });
  const kept = new Set<number>();
  for (let i = tails.at(-1) ?? -1; i >= 0; i = before[i]!) kept.add(i);
  return kept;
}

/** One paragraph as both sides will have it. `from` says whose words it takes, when they differ. */
interface Entry { block: Block | null; para: DocPara | null; from: 'note' | 'doc' | null }

function entriesOf(base: readonly BaseRow[], note: readonly Block[], doc: readonly DocPara[]): { entries: Entry[]; both: number } {
  const place = new Map(note.map((b, i) => [b.id, i]));
  const rows = base.map((r, i) => ({ i, at: place.get(r[0]) })).filter((r): r is { i: number; at: number } => r.at !== undefined);
  const still = inPlace(rows.map((r) => r.at)), kept = new Map(rows.filter((_, k) => still.has(k)).map((r) => [r.i, r.at]));
  const pairs = pairUp(base, base.map(([id]) => { const at = place.get(id); return at === undefined ? null : words(note[at]!); }), doc);
  const old = new Set(kept.values()), taken = new Set(pairs.values());
  const entries: Entry[] = [];
  let atNote = 0, atDoc = 0, both = 0;
  /** What is new on either side, up to here. The same words added to both are one paragraph. */
  const fill = (toNote: number, toDoc: number) => {
    const n: Block[] = [], d: DocPara[] = [];
    for (; atNote < toNote; atNote++) if (!old.has(atNote)) n.push(note[atNote]!);
    for (; atDoc < toDoc; atDoc++) if (!taken.has(atDoc)) d.push(doc[atDoc]!);
    let used = 0;
    for (const block of n) {
      const same = d.findIndex((p, k) => k >= used && docKey(p) === noteKey(block));
      if (same < 0) { entries.push({ block, para: null, from: 'note' }); continue; }
      for (; used < same; used++) entries.push({ block: null, para: d[used]!, from: 'doc' });
      entries.push({ block, para: d[used++]!, from: null });
    }
    for (; used < d.length; used++) entries.push({ block: null, para: d[used]!, from: 'doc' });
  };
  base.forEach(([, n, d], i) => {
    const at = kept.get(i), there = pairs.get(i), block = at === undefined ? null : note[at]!, para = there === undefined ? null : doc[there]!;
    fill(at ?? atNote, there ?? atDoc);
    if (at !== undefined) atNote = at + 1;
    if (there !== undefined) atDoc = there + 1;
    const noteNew = block !== null && noteKey(block) !== n, docNew = para !== null && docKey(para) !== (d ?? n);
    if (block && para) {
      if (noteNew && docNew && noteKey(block) !== docKey(para)) {
        both++;
        entries.push({ block, para: null, from: 'note' }, { block: null, para, from: 'doc' });
      } else entries.push({ block, para, from: noteNew && docNew ? null : noteNew ? 'note' : docNew ? 'doc' : null });
    // Deleted on one side: gone from both, unless the other side has changed it since.
    } else if (block ? noteNew : docNew) entries.push({ block, para, from: block ? 'note' : 'doc' });
  });
  fill(note.length, doc.length);
  return { entries, both };
}

/** Where two texts begin and stop being different. Never between the two halves of one letter. */
function change(was: string, now: string): { from: number; to: number; put: string } {
  const half = (s: string, i: number) => i > 0 && i < s.length && /[\ud800-\udbff]/.test(s[i - 1]!) && /[\udc00-\udfff]/.test(s[i]!);
  let from = 0, end = 0;
  while (from < was.length && from < now.length && was[from] === now[from]) from++;
  while (half(was, from) || half(now, from)) from--;
  while (end < was.length - from && end < now.length - from && was[was.length - 1 - end] === now[now.length - 1 - end]) end++;
  while (half(was, was.length - end) || half(now, now.length - end)) end--;
  return { from, to: was.length - end, put: now.slice(from, now.length - end) };
}

/** Changes the words of a paragraph, and keeps the look of all that did not change. */
function reworded(runs: readonly Run[], text: string): Run[] {
  const { from, to, put } = change(textOf({ runs }), text), out: Run[] = [];
  let at = 0, done = false;
  const add = (look: Run) => { if (!done && put) out.push({ ...lookOfRun(look), text: put }); done = true; };
  for (const run of runs) {
    const end = at + run.text.length;
    if (at < from) out.push({ ...run, text: run.text.slice(0, from - at) });
    if (end >= from) add(run);
    if (end > to) out.push({ ...run, text: run.text.slice(Math.max(0, to - at)) });
    at = end;
  }
  if (!done && put) out.push({ text: put });
  return tidyRuns(out);
}

function taken(para: DocPara, was: Block | null): Draft {
  const { checked: _, indent, ...rest } = was ?? { id: ulid(), runs: [] as Run[], indent: undefined };
  const checked = para.style === 'checkbox' && (para.native ? was?.checked : para.checked);
  const inward = isList(para.style) ? para.indent : was && isList(was.style) ? 0 : indent;
  return { ...rest, style: para.style, runs: reworded(rest.runs, para.text.replace(/\v/g, '\n')), ...(checked ? { checked } : {}), ...(inward ? { indent: inward } : {}) };
}

export interface Merge {
  /** Paragraphs to save in the note, and those to take out of it. */
  puts: Block[];
  removes: { id: Id; page: Id }[];
  requests: DocRequest[];
  /** What both will have agreed on once the requests are done. */
  base: BaseRow[];
  /** The same, for as long as the Doc has not been written: the Doc as it was read, against the note as it is now saved. */
  was: BaseRow[];
  /** Paragraphs changed on both sides. Both versions are kept, one after the other. */
  both: number;
}

/** Works out what each side must change to have everything from both. `note` is in reading order, over `pages`. */
export function merge(base: readonly BaseRow[], pages: readonly Id[], note: readonly Block[], paras: readonly DocPara[], tab: string): Merge {
  const doc = withoutFoot(paras), { entries, both } = entriesOf(base, note, doc);
  // New paragraphs go on the page of the one before.
  let page = entries.find((e) => e.block)?.block?.page ?? pages[0]!;
  const lists = new Map<Id, { entry: Entry; draft: Draft }[]>(pages.map((p) => [p, []]));
  for (const entry of entries) {
    page = entry.block?.page ?? page;
    lists.get(page)!.push({ entry, draft: entry.from === 'doc' ? taken(entry.para!, entry.block) : entry.block! });
  }
  const puts: Block[] = [], finals = new Map<Entry, Block>(), was = new Map(note.map((b) => [b.id, b]));
  for (const [id, list] of lists) {
    numbered(id, list.map((l) => l.draft), note.filter((b) => b.page === id)).forEach((b, i) => {
      finals.set(list[i]!.entry, b);
      const old = was.get(b.id);
      if (!old || !sameBlock(old, b)) puts.push(b);
      was.delete(b.id);
    });
  }
  const rows = entries.map((e): BaseRow => {
    const b = finals.get(e)!, n = noteKey(b), d = e.para && e.from !== 'note' ? docKey(e.para) : n;
    return d === n ? [b.id, n] : [b.id, n, d];
  });
  const before: BaseRow[] = [];
  let next = 0;
  // An empty name is no paragraph's: it stands for one the note no longer has.
  const passOver = (to: number) => { for (; next < to; next++) before.push(['', docKey(doc[next]!)]); };
  entries.forEach((e, i) => {
    if (!e.para) return;
    passOver(doc.indexOf(e.para));
    next++;
    before.push(e.from === 'note' ? [finals.get(e)!.id, docKey(e.para)] : rows[i]!);
  });
  passOver(doc.length);
  return { puts, removes: [...was.values()].map(({ id, page: p }) => ({ id, page: p })), requests: requestsFor(entries, paras, tab), base: rows, was: before, both };
}

const NAMED: Partial<Record<BlockStyle, string>> = { title: 'HEADING_1', heading: 'HEADING_2' };
const rawOf = (b: Block) => (b.style === 'checkbox' ? `${b.checked ? '☑' : '☐'} ` : '') + words(b);

function requestsFor(entries: readonly Entry[], paras: readonly DocPara[], tabId: string): DocRequest[] {
  const foot = paras.at(-1), hasFoot = isFoot(foot), doc = withoutFoot(paras);
  const range = (startIndex: number, endIndex: number) => ({ startIndex, endIndex, tabId });
  const insert = (index: number, text: string) => ({ insertText: { location: { index, tabId }, text } });
  const plain = (from: number, to: number, style: BlockStyle) => [
    { deleteParagraphBullets: { range: range(from, to) } },
    { updateParagraphStyle: { range: range(from, to), paragraphStyle: { namedStyleType: NAMED[style] ?? 'NORMAL_TEXT' }, fields: 'namedStyleType,indentStart,indentFirstLine' } },
  ];

  // From the top: what happens to each paragraph in the Doc, and what goes in before it.
  type Step = { at: number; para: DocPara | null; block: Block | null };
  const steps: Step[] = [], end = hasFoot ? foot!.start : foot?.end ?? 1;
  let next = 0;
  const passOver = (to: number) => { for (; next < to; next++) steps.push({ at: doc[next]!.start, para: doc[next]!, block: null }); };
  for (const { block, para, from } of entries) {
    if (para) {
      passOver(doc.indexOf(para));
      next++;
      if (from === 'note') steps.push({ at: para.start, para, block });
    } else steps.push({ at: doc[next]?.start ?? end, para: null, block });
  }
  passOver(doc.length);
  if (steps.length === 0) return [];

  const first: DocRequest[] = [], edits: DocRequest[][] = [], styles: DocRequest[] = [];
  // Room to add after the last paragraph.
  if (!hasFoot) first.push(insert(end - 1, '\n'), ...plain(end, end + 1, 'body'));
  let shift = 0;
  for (const { at, para, block } of steps) {
    const edit: DocRequest[] = [];
    edits.push(edit);
    if (!block) {
      const to = para!.held ? para!.end - 1 : para!.end;
      if (to > para!.start) edit.push({ deleteContentRange: { range: range(para!.start, to) } });
      shift -= to - para!.start;
      continue;
    }
    const raw = rawOf(block), start = at + shift;
    let length = raw.length + 1;
    if (!para) {
      edit.push(insert(at, `${raw}\n`));
      shift += length;
    } else {
      const { from, to, put } = change(para.raw, raw);
      // Pictures between the letters are stepped around.
      for (let e = to; e > from;) {
        let s = e - 1;
        while (s > from && para.at[s - 1] === para.at[s]! - 1) s--;
        edit.push({ deleteContentRange: { range: range(para.at[s]!, para.at[e - 1]! + 1) } });
        e = s;
      }
      if (put) edit.push(insert(from > 0 ? para.at[from - 1]! + 1 : para.at[0] ?? para.start, put));
      shift += raw.length - para.raw.length;
      length = para.end - para.start + raw.length - para.raw.length;
      // A checkbox is an ordinary paragraph with a box typed in front.
      const kind = (style: BlockStyle) => (style === 'checkbox' ? 'body' : style);
      if (!para.native && kind(para.style) === kind(block.style) && (!isList(block.style) || para.indent === (block.indent ?? 0))) continue;
    }
    styles.push(...plain(start, start + length, block.style));
    // Whatever it was put beside must not lend it its look.
    if (!para && raw) styles.push({ updateTextStyle: { range: range(start, start + raw.length), textStyle: {}, fields: '*' } });
    if (isList(block.style)) {
      // Google counts the tabs in front, then takes them out again.
      const indent = block.indent ?? 0;
      if (indent) styles.push(insert(start, '\t'.repeat(indent)));
      styles.push({ createParagraphBullets: { range: range(start, start + length + indent), bulletPreset: block.style === 'bullet' ? 'BULLET_DISC_CIRCLE_SQUARE' : 'NUMBERED_DECIMAL_ALPHA_ROMAN' } });
    }
  }
  // From the bottom up, so that no change moves the place of one still to come.
  return [...first, ...edits.reverse().flat(), ...styles];
}
