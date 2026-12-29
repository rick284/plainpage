import { ulid } from '../model/id';
import type { BlockStyle, Run } from '../model/types';
import { tidyRuns, type Draft } from './blocks';

/** A paragraph, or a picture between two. */
export type Part = { draft: Draft } | { picture: string; alt: string };
export interface Read { parts: Part[]; /** Something was made simpler: tables, or lists inside lists. */ simpler: boolean }

const BREAKS = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER', 'FOOTER', 'ASIDE', 'NAV', 'FIGURE', 'FIGCAPTION', 'BLOCKQUOTE', 'UL', 'OL', 'DL', 'DT', 'DD', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'PRE', 'HR', 'ADDRESS', 'CAPTION', 'DETAILS', 'SUMMARY', 'BODY']);
const NEVER = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'FORM', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'VIDEO', 'AUDIO', 'CANVAS', 'HEAD', 'TITLE', 'LINK', 'META']);
const LONGEST = 200_000;

type Look = Omit<Run, 'text'>;

/**
 * Takes the words out of a page of HTML as our own paragraphs. The HTML itself is never shown or
 * passed on, so nothing in it can run. `from` must be a parsed document that is not on screen.
 */
export function partsOf(from: Element): Read {
  const parts: Part[] = [];
  let runs: Run[] = [], style: BlockStyle = 'body', simpler = false, left = LONGEST;
  const end = () => {
    const tidy = trimmed(runs);
    if (tidy.length > 0) parts.push({ draft: { id: ulid(), style, runs: tidy } });
    runs = [];
  };
  const within = (next: BlockStyle, node: Element, look: Look) => { end(); const was = style; style = next; walk(node, look); end(); style = was; };
  const walk = (node: Element, look: Look): void => {
    for (const child of node.childNodes) {
      if (left <= 0) { simpler = true; return; }
      if (child.nodeType === 3) {
        const text = child.textContent ?? '';
        left -= text.length;
        if (look.font === 'mono' && text.includes('\n')) text.split('\n').forEach((line, i) => { if (i > 0) end(); if (line) runs.push({ ...look, text: line }); });
        else runs.push({ ...look, text: text.replace(/\s+/g, ' ') });
        continue;
      }
      if (child.nodeType !== 1) continue;
      const el = child as Element, tag = el.tagName.toUpperCase();
      if (NEVER.has(tag)) continue;
      if (tag === 'IMG') { const src = el.getAttribute('src'); if (src) { end(); parts.push({ picture: src, alt: el.getAttribute('alt') ?? '' }); } }
      else if (tag === 'BR') { if (style === 'body') end(); else runs.push({ ...look, text: ' ' }); }
      else if (tag === 'H1') within('title', el, look);
      else if (/^H[2-6]$/.test(tag)) within('heading', el, look);
      else if (tag === 'LI') { if (/^LI$/i.test(el.parentElement?.closest('li')?.tagName ?? '')) simpler = true; within(el.parentElement?.tagName.toUpperCase() === 'OL' ? 'numbered' : 'bullet', el, look); }
      else if (tag === 'TD' || tag === 'TH') { simpler = true; if (runs.length > 0) runs.push({ text: ' | ' }); for (const p of el.querySelectorAll('p + p')) p.prepend(' '); inline(el, look); }
      else if (tag === 'STRONG' || tag === 'B') walk(el, { ...look, bold: true });
      else if (tag === 'EM' || tag === 'I') walk(el, { ...look, italic: true });
      else if (tag === 'U') walk(el, { ...look, underline: true });
      else if (tag === 'SUP') walk(el, { ...look, raise: 'up' });
      else if (tag === 'SUB') walk(el, { ...look, raise: 'down' });
      else if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') walk(el, { ...look, strike: true });
      else if (tag === 'PRE') { end(); walk(el, { ...look, font: 'mono' }); end(); }
      else if (tag === 'CODE') walk(el, { ...look, font: 'mono' });
      else if (BREAKS.has(tag)) { const own = style !== 'body' && runs.length === 0; if (!own) end(); walk(el, look); end(); }
      else walk(el, look);
    }
  };
  /** The words of a table cell, on the line of its row. */
  const inline = (el: Element, look: Look) => { const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim(); left -= text.length; if (text) runs.push({ ...look, text }); };
  walk(from, {});
  end();
  return { parts, simpler };
}

/** Joined up, with one space between words and none at the ends. */
function trimmed(runs: readonly Run[]): Run[] {
  const out: Run[] = [];
  for (const run of tidyRuns(runs)) {
    let { text } = run;
    if (run.font !== 'mono' && (out.length === 0 || out.at(-1)!.text.endsWith(' '))) text = text.trimStart();
    if (text) out.push({ ...run, text });
  }
  while (out.length > 0) {
    const last = out.at(-1)!, text = last.text.trimEnd();
    if (text) { last.text = text; break; }
    out.pop();
  }
  return out;
}

export const parsed = (html: string): Document => new DOMParser().parseFromString(html, 'text/html');
export const draftsIn = (parts: readonly Part[]): Draft[] => parts.flatMap((p) => ('draft' in p ? [p.draft] : []));

/** The words of a Word file. It follows structure, not looks. */
export async function wordsOf(docx: Blob): Promise<{ drafts: Draft[]; simpler: boolean; pictures: number }> {
  const { default: mammoth } = await import('mammoth/mammoth.browser.js');
  const { value } = await mammoth.convertToHtml({ arrayBuffer: await docx.arrayBuffer() }, { convertImage: mammoth.images.imgElement(async () => ({ src: 'picture' })), styleMap: ['u => u'], externalFileAccess: false });
  const { parts, simpler } = partsOf(parsed(value).body);
  return { drafts: draftsIn(parts), simpler, pictures: parts.length - draftsIn(parts).length };
}
