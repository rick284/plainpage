import { HEADING_FONTS, LINE_STEPS, marginOf } from '../ink/papers';
import type { GoogleEvent, Person } from '../google/calendar';
import type { Heading } from '../model/types';
import { whenText } from './times';

export const nameOf = (p: Person) => p.displayName || p.email || 'Someone';
export const peopleOf = (e: GoogleEvent): Person[] => (e.attendees ?? []).filter((p) => !p.resource);
/** Everyone Google might email, which is everyone but the person using the app. */
export const guestsOf = (e: GoogleEvent): Person[] => peopleOf(e).filter((p) => !p.self);
export const titleOf = (e: GoogleEvent) => e.summary?.trim() || 'No title';

const BLOCKS = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'TR', 'H1', 'H2', 'H3', 'H4']);
export const hasMarkup = (text: string) => /<\/?[a-z][^>]*>/i.test(text);
/** Google keeps some agendas as HTML. Only the words are ever used. */
export function plainText(text: string): string {
  if (!hasMarkup(text)) return text.replace(/\r\n?/g, '\n').trim();
  const words = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
    const inside = [...node.childNodes].map(words).join('');
    if (node.nodeName === 'BR') return '\n';
    if (node.nodeName === 'LI') return `\n- ${inside.trim()}`;
    return BLOCKS.has(node.nodeName) ? `\n${inside}\n` : inside;
  };
  // Parsed apart from the page, so nothing in it loads or runs.
  return words(new DOMParser().parseFromString(text.replace(/\n/g, '<br>'), 'text/html').body).replace(/\u00a0/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export type Measure = (text: string, font: string) => number;

/** Breaks text into lines no wider than `width`. The last one allowed ends in a mark if there was more. */
export function wrap(text: string, font: string, width: number, most: number, measure: Measure): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (let word of paragraph.split(/[ \t]+/)) {
      while (word) {
        const longer = line ? `${line} ${word}` : word;
        if (measure(longer, font) <= width) { line = longer; break; }
        if (line) { lines.push(line); line = ''; continue; }
        // One word wider than the page, such as a web address.
        const letters = [...word];
        let fits = letters.length - 1;
        while (fits > 1 && measure(letters.slice(0, fits).join(''), font) > width) fits--;
        lines.push(letters.slice(0, fits).join(''));
        word = letters.slice(fits).join('');
      }
      if (lines.length > most) break;
    }
    lines.push(line);
    if (lines.length > most) break;
  }
  while (lines.at(-1) === '') lines.pop();
  if (lines.length <= most) return lines;
  const kept = lines.slice(0, most);
  let last = kept[most - 1]!;
  while (last && measure(`${last}…`, font) > width) last = [...last].slice(0, -1).join('');
  kept[most - 1] = `${last.trimEnd()}…`;
  return kept;
}

const HEIGHTS = { title: 54, detail: 38, body: 40 } as const;
const MOST_NAMES = 12;

/** Title, time, place, people and agenda, laid out for a page. */
export function headingFor(event: GoogleEvent, page: { width: number; height: number; paper: string }, measure: Measure): Heading {
  const width = page.width - 2 * marginOf(page.width), lines: Heading['lines'] = [];
  let y = 60;
  const print = (style: keyof typeof HEIGHTS, text: string, most: number) => {
    for (const line of wrap(text, HEADING_FONTS[style], width, most, measure)) {
      y += HEIGHTS[style];
      if (line) lines.push({ text: line, y, style });
    }
  };
  print('title', titleOf(event).replace(/\s+/g, ' '), 2);
  y += 8;
  print('detail', whenText(event), 2);
  if (event.location) print('detail', event.location.replace(/\s+/g, ' '), 2);
  const people = peopleOf(event);
  if (people.length > 0) {
    const names = people.slice(0, MOST_NAMES).map(nameOf).join(', '), more = people.length - MOST_NAMES;
    print('detail', `People: ${names}${more > 0 ? ` and ${more} more` : ''}`, 4);
  }
  const agenda = plainText(event.description ?? '');
  if (agenda) {
    y += 16;
    // At least half the page is left for writing.
    print('body', agenda, Math.max(2, Math.floor((page.height * 0.5 - y) / HEIGHTS.body)));
  }
  const step = LINE_STEPS[page.paper] ?? 1;
  return { height: Math.ceil((y + 32) / step) * step, lines };
}

/** Measures with the real fonts, once they are ready. */
export async function measurer(): Promise<Measure> {
  await Promise.all(Object.values(HEADING_FONTS).map((f) => document.fonts.load(f))).catch(() => {});
  const ctx = document.createElement('canvas').getContext('2d')!;
  return (text, font) => { ctx.font = font; return ctx.measureText(text).width; };
}
