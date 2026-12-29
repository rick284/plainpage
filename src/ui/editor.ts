import { AArrowDown, AArrowUp, ALargeSmall, Bold, BoxSelect, ChevronDown, ClipboardPaste, Copy, Heading1, Heading2, Highlighter, Italic, List, ListChevronsUpDown, ListIndentDecrease, ListIndentIncrease, ListOrdered, Palette, RemoveFormatting, Scissors, SquareCheck, Strikethrough, Subscript, Superscript, TextAlignCenter, TextAlignEnd, TextAlignJustify, TextAlignStart, Type, Underline } from 'lucide';
import { PAPER_COLOUR } from '../ink/drawn';
import type { Gestures } from '../ink/gestures';
import type { View } from '../ink/View';
import { ulid } from '../model/id';
import { MARKS } from '../model/tools';
import type { Align, BlockStyle, Id, Run, RunFont } from '../model/types';
import { numbered, numbersOf, relook, sameBlock, tidyRuns, type Draft } from '../text/blocks';
import { FACES, indentOf, insetOf, isRuled, layoutText, lookOf, POINT, usualSize, usualTop } from '../text/layout';
import { recall, remember } from './context';
import { askColour, askSize } from './dialog';
import { h, iconButton } from './dom';
import { openMenu, type MenuEntry, type MenuItem } from './menu';
import type { DocumentSession } from './session';

/** Typing is saved this long after the last key, and at least this often while it goes on. Each save is one undo. */
const PAUSE = 400, MOST_WAIT = 2000;
const INK = '#1F1E1C';
/** A finger held this long is choosing words, not moving the page. */
const HOLD_MS = 350;
/** How far a finger goes before it is plain whether it is choosing words or moving the page. */
const PULL = 8;
const isMark = (c: unknown): c is string => MARKS.some(([, m]) => m === c);
/** Steps in from the left that a paragraph can have. */
const DEEPEST = 8;
const STYLES: [BlockStyle, string, typeof Type][] = [
  ['title', 'Title', Heading1], ['heading', 'Heading', Heading2], ['body', 'Body', Type],
  ['bullet', 'Bullets', List], ['numbered', 'Numbers', ListOrdered], ['checkbox', 'Checkboxes', SquareCheck],
];
/** Those laid out like a font in Word say which. */
const FONTS: readonly (readonly [font: RunFont | 'serif', name: string, like?: string])[] = [
  ['serif', 'Newsreader'], ['sans', 'Inter'], ['carlito', 'Carlito', 'like Calibri'], ['arimo', 'Arimo', 'like Arial'], ['tinos', 'Tinos', 'like Times New Roman'],
  ['caladea', 'Caladea', 'like Cambria'], ['gelasio', 'Gelasio', 'like Georgia'], ['garamond', 'EB Garamond'], ['cousine', 'Cousine', 'like Courier New'], ['mono', 'Typewriter'], ['hand', 'Handwriting'],
];
const POINTS = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72];
const ALIGNS: readonly [Align | undefined, string, typeof Type, string][] = [[undefined, 'Left', TextAlignStart, 'Ctrl+L'], ['center', 'Centre', TextAlignCenter, 'Ctrl+E'], ['right', 'Right', TextAlignEnd, 'Ctrl+R'], ['justify', 'Justified', TextAlignJustify, 'Ctrl+J']];
const inPoints = (units: number) => Math.round((units / POINT) * 2) / 2;
/** The usual size of each style on the page being typed on, in page units. */
let usual: Readonly<Record<string, number>> = {};
/** One rule for each size in use. The page's security rules do not let words carry their own styles. */
const sheet = new CSSStyleSheet(), known = new Set<string>();
function rule(text: string): void {
  if (known.has(text)) return;
  known.add(text);
  sheet.insertRule(text);
}
const ruleFor = (size: number): void => rule(`.typing [data-size="${size}"] { font-size: ${Math.round(size * POINT)}px; }`);
const isList = (style: string | undefined) => style === 'bullet' || style === 'numbered' || style === 'checkbox';

export interface EditorHost {
  stage: HTMLElement;
  desk: HTMLElement;
  view: View;
  session: DocumentSession;
  phone: boolean;
  say(text: string): void;
  gestures: Gestures;
  /** The page moved under the editor. */
  moved(): void;
  undo(): void;
  redo(): void;
  close(): void;
  /** What was typed has been handed over to be saved. */
  saved(): void;
}
interface Spot { block: Id; at: number }

/**
 * The page's words while they are being typed. The browser does the editing, so the phone's keyboard,
 * its voice input and its suggestions all work as they do elsewhere. This reads back what it made.
 */
export class Editor {
  readonly #root = h('div', {
    class: 'typing', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Typed text',
    spellcheck: 'true', autocapitalize: 'sentences',
  });
  readonly #bar: HTMLElement;
  readonly #styles: HTMLElement[];
  /** Buttons that show whether they are on, with how to tell. */
  readonly #marks: readonly (readonly [HTMLElement, () => boolean])[];
  readonly #face = h('span');
  readonly #points = h('span');
  /** The size for what is typed next, in points, until the caret moves. */
  #next: number | null = null;
  #nextAt: { node: Node; at: number } | null = null;
  readonly #fitted = new WeakMap<HTMLElement, string>();
  readonly #page: Id;
  #dirtySince = 0;
  #timer = 0;
  #composing = false;
  #entered = false;
  /** A finger or pen drawn along words, choosing them. */
  #pull: { id: number; x: number; y: number; from: Range; on: boolean } | null = null;
  #touch: { id: number; at: number; moved: boolean } | null = null;
  #stopped = false;
  /** Where the first line is, once a tap has moved it from where the page has it. */
  #top: number | null = null;
  /** Empty lines made to reach a tap. Those at either end are saved only once words need them. */
  readonly #pads = new Set<HTMLElement>();

  constructor(private readonly to: EditorHost) {
    if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets.push(sheet);
    this.#page = to.session.page.id;
    to.session.settleClashes();
    this.#styles = STYLES.map(([style, name, node]) => this.#button(name, node, () => this.#setStyle(style)));
    const mark = (name: string, node: typeof Type, run: () => void, on: () => boolean) => [this.#button(name, node, run), on] as const;
    this.#marks = [
      mark('Bold', Bold, () => this.#mark('bold'), () => document.queryCommandState('bold')),
      mark('Italic', Italic, () => this.#mark('italic'), () => document.queryCommandState('italic')),
      mark('Underline', Underline, () => this.#mark('underline'), () => document.queryCommandState('underline')),
      mark('Strikethrough', Strikethrough, () => this.#mark('strikeThrough'), () => document.queryCommandState('strikeThrough')),
      mark('Highlight', Highlighter, () => this.#marker(), () => this.#marked()),
      mark('Superscript', Superscript, () => this.#mark('superscript'), () => document.queryCommandState('superscript')),
      mark('Subscript', Subscript, () => this.#mark('subscript'), () => document.queryCommandState('subscript')),
    ];
    const gap = () => h('span', { class: 'gap' });
    this.#bar = h('div', { class: to.phone ? 'format' : 'format wraps', role: 'toolbar', 'aria-label': 'Typing' },
      this.#picker('Font', 'face', this.#face, () => this.#fonts()), this.#picker('Font size', 'points', this.#points, () => this.#sizes()),
      this.#button('Larger', AArrowUp, () => this.#grow(1)), this.#button('Smaller', AArrowDown, () => this.#grow(-1)),
      ...[0, 1, 2, 3, 5, 6, 4].map((i) => this.#marks[i]![0]), this.#opener('Highlight colour', ChevronDown, () => this.#markers()), this.#button('Text colour', Palette, () => void this.#colour()), gap(), ...this.#styles, gap(),
      this.#button('Less indent', ListIndentDecrease, () => this.#indent(-1)), this.#button('More indent', ListIndentIncrease, () => this.#indent(1)),
      this.#opener('Alignment', TextAlignStart, () => this.#aligns()), this.#opener('Line spacing', ListChevronsUpDown, () => this.#spacings()),
      this.#button('Clear formatting', RemoveFormatting, () => this.#clear()));
    const root = this.#root;
    this.#fill();
    root.addEventListener('beforeinput', this.#before);
    root.addEventListener('input', this.#input);
    root.addEventListener('compositionstart', () => { this.#composing = true; });
    root.addEventListener('compositionend', () => { this.#composing = false; this.#input(); });
    root.addEventListener('keydown', this.#key);
    root.addEventListener('paste', this.#paste);
    root.addEventListener('drop', (e) => e.preventDefault());
    root.addEventListener('click', this.#click);
    root.addEventListener('blur', () => this.flush());
    root.addEventListener('contextmenu', this.#menu);
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) root.addEventListener(type, this.#pointer);
    document.addEventListener('selectionchange', this.#chosen);
    document.addEventListener('visibilitychange', this.#hidden);
    addEventListener('pagehide', this.#hidden);
    to.stage.append(root);
    to.desk.append(this.#bar);
    this.place();
  }

  /** Being typed in at this moment, so its words must not be changed from outside. */
  get busy(): boolean { return this.#composing || this.#dirtySince > 0; }
  /** A finger that started on the words. */
  get touched(): boolean { return this.#touch !== null; }

  /** Puts the caret where the person tapped, or at the end. */
  focus(at?: { x: number; y: number }): void {
    this.#root.focus({ preventScroll: true });
    if (at && this.#reach(at.y)) return;
    const range = at && document.caretRangeFromPoint(at.x, at.y), choice = getSelection()!;
    if (range && this.#root.contains(range.startContainer)) choice.setBaseAndExtent(range.startContainer, range.startOffset, range.startContainer, range.startOffset);
    else { choice.selectAllChildren(this.#root.lastElementChild!); choice.collapseToEnd(); }
    this.#dress();
    this.#follow();
  }

  /** Puts the caret on an empty line above or below the words, wherever on the page was tapped. False if the tap was among the words. */
  #reach(clientY: number): boolean {
    const { session, view } = this.to, { page } = session, line = lookOf(page, 'body').line, root = this.#root;
    const y = (clientY - this.to.stage.getBoundingClientRect().top - view.place.y) / view.place.scale;
    const least = page.heading?.height ?? 0;
    // Lines passed over by an earlier tap and never used.
    const { list, top } = this.#used();
    let first = top, to: HTMLElement;
    if (session.text().length === 0 && list.every((p) => runsIn(p).length === 0)) {
      to = list[0] ?? this.#paragraphs()[0]!;
      root.replaceChildren(to);
      const usual = usualTop(page);
      first = usual + Math.floor((y - usual) / line) * line;
      while (first < least) first += line;
    } else {
      const end = top + list.reduce((sum, p) => sum + p.offsetHeight, 0);
      const below = y >= end ? Math.floor((y - end) / line) + 1 : 0, above = y < top ? Math.min(Math.ceil((top - y) / line), Math.floor((top - least) / line)) : 0;
      if (below + above <= 0) return false;
      root.replaceChildren(...list);
      const pads = Array.from({ length: below + above }, () => paragraph({ id: ulid(), style: 'body', runs: [] }));
      for (const p of pads) this.#pads.add(p);
      if (below) root.append(...pads); else root.prepend(...pads);
      first -= above * line;
      to = below ? pads.at(-1)! : pads[0]!;
    }
    this.#top = first;
    this.place();
    getSelection()!.collapse(to, 0);
    this.#dress();
    this.#follow();
    this.#chosen();
    return true;
  }

  /** The lines worth saving, without empty ones at either end that only a tap made, and where the first of them is. */
  #used(): { list: HTMLElement[]; top: number } {
    const list = this.#paragraphs(), spare = (p: HTMLElement | undefined) => p !== undefined && this.#pads.has(p) && runsIn(p).length === 0;
    let top = this.#top ?? this.to.session.textStart;
    while (spare(list.at(-1))) list.pop();
    while (spare(list[0])) top += list.shift()!.offsetHeight;
    return { list, top };
  }

  /** Lies exactly over where the page draws its words. In page units, then enlarged, so lines break in the same places at any zoom. */
  place(): void {
    const { session, view } = this.to, { page } = session, { scale, x, y } = view.place, style = this.#root.style;
    if (page.id !== this.#page) return;
    const top = this.#top ?? session.textStart, box = layoutText(page, [{ id: '', page: '', order: '', style: 'body', runs: [] }])!;
    style.width = `${page.width}px`;
    style.paddingLeft = `${box.left}px`;
    style.paddingRight = `${page.width - box.left - box.width}px`;
    // All of the page can be tapped, not only its words.
    style.paddingTop = `${top}px`;
    style.minHeight = `${page.height}px`;
    style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    usual = Object.fromEntries((['title', 'heading', 'body'] as const).map((name) => [name, usualSize(page, name)]));
    for (const [name, size] of Object.entries(usual)) style.setProperty(`--${name}-size`, `${size}px`);
    this.#fit();
    style.setProperty('--indent', `${indentOf('bullet', lookOf(page, 'body'))}px`);
  }

  /** Gives each paragraph lines as tall as the page will draw them. */
  #fit(): void {
    const { page } = this.to.session, list = this.#paragraphs(), inOf = (p: HTMLElement) => Number(p.dataset['indent']) || 0;
    const numbers = numbersOf(list.map((p) => ({ style: (p.dataset['style'] ?? 'body') as BlockStyle, indent: inOf(p) })));
    for (const [i, p] of list.entries()) {
      const style = (p.dataset['style'] ?? 'body') as BlockStyle, spacing = Number(p.dataset['spacing']) || undefined, sized = p.querySelector('[data-size]') !== null;
      const look = lookOf(page, style, { ...(sized ? { runs: runsIn(p) } : {}), ...(spacing ? { spacing } : {}) }), inset = insetOf(page, inOf(p)), now = `${look.line} ${look.drop} ${inset} ${numbers[i]}`;
      if (this.#fitted.get(p) === now) continue;
      this.#fitted.set(p, now);
      p.style.setProperty('--line', `${look.line}px`);
      p.style.setProperty('--drop', `${look.drop}px`);
      p.style.setProperty('--inset', `${inset}px`);
      p.dataset['number'] = String(numbers[i]);
    }
  }

  /** Takes in words changed elsewhere: by undo, or by the other device. */
  refresh(): void {
    const { session } = this.to;
    if (this.#stopped || this.busy || session.page.id !== this.#page) return;
    session.settleClashes();
    const saved = session.text(), shown = this.#drafts(this.#used().list);
    const same = saved.length === shown.length && saved.every((b, i) => b.id === shown[i]!.id && sameBlock(b, { page: b.page, order: b.order, ...shown[i]! }));
    if (!same && !(saved.length === 0 && shown.every((d) => d.runs.length === 0))) {
      const from = this.#spot('anchor'), to = this.#spot('focus');
      this.#fill();
      if (from && to) this.#choose(from, to);
    } else if (saved.length > 0 && this.#used().list[0] === this.#paragraphs()[0]) this.#top = null;
    this.place();
  }

  /** Saves what has been typed so far. */
  flush(): void {
    clearTimeout(this.#timer);
    if (this.#dirtySince === 0) return;
    this.#dirtySince = 0;
    const { session } = this.to;
    if (session.page.id !== this.#page) return;
    const height = session.page.height;
    const { list, top } = this.#used(), all = this.#drafts(list), drafts = all.every((d) => d.runs.length === 0) ? [] : all;
    session.setText(numbered(this.#page, drafts, session.text()), drafts.length > 0 ? top : undefined);
    // The page may only now be long enough for the caret to be brought into view.
    if (session.page.height !== height && document.activeElement === this.#root) this.#follow();
    this.to.saved();
  }

  stop(): void {
    if (this.#stopped) return;
    this.flush();
    this.#stopped = true;
    document.removeEventListener('selectionchange', this.#chosen);
    document.removeEventListener('visibilitychange', this.#hidden);
    removeEventListener('pagehide', this.#hidden);
    if (this.#touch) this.to.gestures.cancel();
    this.#root.remove();
    this.#bar.remove();
  }

  // Between the page's words and the browser's

  #fill(): void {
    const blocks = this.to.session.text();
    this.#pads.clear();
    if (blocks.length > 0) this.#top = null;
    this.#root.replaceChildren(...(blocks.length > 0 ? blocks : [{ id: ulid(), style: 'body' as const, runs: [] }]).map(paragraph));
  }

  #drafts(list: readonly HTMLElement[]): Draft[] {
    return list.map((p) => ({
      id: p.dataset['id']!, style: p.dataset['style'] as BlockStyle, runs: runsIn(p),
      ...(p.dataset['style'] === 'checkbox' && p.dataset['checked'] !== undefined ? { checked: true } : {}),
      ...(p.dataset['align'] ? { align: p.dataset['align'] as Align } : {}), ...(p.dataset['spacing'] ? { spacing: Number(p.dataset['spacing']) } : {}), ...(p.dataset['indent'] ? { indent: Number(p.dataset['indent']) } : {}),
    }));
  }

  #paragraphs(): HTMLElement[] { return [...this.#root.children] as HTMLElement[]; }

  /** Puts right whatever the browser made: every line a paragraph with its own name, and only our own markings. */
  #tidy(): void {
    const root = this.#root;
    const sized = root.querySelectorAll('font[size]');
    // The browser only knows seven sizes, so it marks the words and the size is written in here.
    for (const f of sized) {
      if (this.#next !== null) { ruleFor(this.#next); (f as HTMLElement).dataset['size'] = String(this.#next); }
      f.removeAttribute('size');
    }
    if (sized.length > 0) this.#next = null;
    if (!this.#composing) {
      if (root.childNodes.length === 0 || [...root.childNodes].some((n) => !(n instanceof HTMLDivElement))) {
        const from = this.#caretNode();
        for (const n of [...root.childNodes]) {
          if (n instanceof HTMLDivElement) continue;
          const p = h('div');
          n.replaceWith(p);
          p.append(n);
        }
        if (root.childNodes.length === 0) root.append(paragraph({ id: ulid(), style: 'body', runs: [] }));
        if (from && root.contains(from.node)) getSelection()!.collapse(from.node, from.at);
        else { getSelection()!.selectAllChildren(root.lastElementChild!); getSelection()!.collapseToEnd(); }
      }
    }
    const known = new Map<string, HTMLElement>();
    for (const p of this.#paragraphs()) {
      p.dataset['style'] ??= 'body';
      const id = p.dataset['id'], twin = id ? known.get(id) : undefined;
      if (!id) p.dataset['id'] = ulid();
      // Splitting a paragraph copies its name. The part with words keeps it, and the ink beside it.
      else if (twin) { const fresh = twin.textContent ? p : twin; fresh.dataset['id'] = ulid(); delete fresh.dataset['checked']; }
      known.set(p.dataset['id']!, p);
      if (twin) known.set(twin.dataset['id']!, twin);
      if (this.#composing || !p.querySelector(':not(b, i, u, s, strike, sup, sub, font, mark, br), [style]')) continue;
      const from = this.#spot('anchor'), to = this.#spot('focus');
      p.replaceChildren(...paragraph({ id: '', style: 'body', runs: runsIn(p) }).childNodes);
      if (from && to) this.#choose(from, to);
    }
  }

  #changed(): void {
    this.#tidy();
    this.#fit();
    const now = performance.now();
    this.#dirtySince ||= now;
    clearTimeout(this.#timer);
    this.#timer = window.setTimeout(() => this.flush(), Math.max(0, Math.min(PAUSE, this.#dirtySince + MOST_WAIT - now)));
    this.#follow();
    this.#chosen();
  }

  // The caret

  #caretNode(): { node: Node; at: number } | null {
    const { anchorNode, anchorOffset } = getSelection()!;
    return anchorNode ? { node: anchorNode, at: anchorOffset } : null;
  }

  #within(node: Node | null): HTMLElement | null {
    for (let n = node; n; n = n.parentNode) if (n.parentNode === this.#root) return n instanceof HTMLElement ? n : null;
    return null;
  }

  #spot(end: 'anchor' | 'focus'): Spot | null {
    const s = getSelection()!, node = s[`${end}Node`], p = this.#within(node);
    if (!node || !p) return null;
    const range = document.createRange();
    range.setStart(p, 0);
    range.setEnd(node, s[`${end}Offset`]);
    return { block: p.dataset['id']!, at: range.toString().length };
  }

  #choose(from: Spot, to: Spot): void {
    const find = ({ block, at }: Spot): [Node, number] => {
      const p = this.#paragraphs().find((x) => x.dataset['id'] === block) ?? this.#paragraphs().at(-1)!;
      const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      let last: [Node, number] = [p, 0];
      for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
        if (at <= n.length) return [n, at];
        at -= n.length;
        last = [n, n.length];
      }
      return last;
    };
    getSelection()!.setBaseAndExtent(...find(from), ...find(to));
  }

  /** Paragraphs the selection touches. */
  #picked(): HTMLElement[] {
    const s = getSelection()!;
    if (s.rangeCount === 0) return [];
    const range = s.getRangeAt(0);
    return this.#paragraphs().filter((p) => range.intersectsNode(p));
  }

  /** Keeps the caret in sight, above the keyboard. */
  #follow(): void {
    const s = getSelection()!, p = this.#within(s.focusNode);
    if (!p) return;
    const range = document.createRange();
    range.setStart(s.focusNode!, s.focusOffset);
    let box = range.getClientRects()[0] ?? null;
    if (!box) {
      const all = p.getBoundingClientRect(), high = lineOf(p) * this.to.view.place.scale;
      box = new DOMRect(all.left, all.top, 1, Math.min(all.height, high));
    }
    const stage = this.to.stage.getBoundingClientRect(), pad = 16;
    const by = box.top < stage.top + pad ? stage.top + pad - box.top : box.bottom > stage.bottom - pad ? stage.bottom - pad - box.bottom : 0;
    const zoomed = box.left < stage.left ? stage.left + pad - box.left : box.right > stage.right ? stage.right - pad - box.right : 0;
    if (by === 0 && zoomed === 0) return;
    this.to.view.moveBy(zoomed, by);
    this.to.moved();
  }
  /** The keyboard opened or closed. */
  resized(): void { if (document.activeElement === this.#root) this.#follow(); }

  // What the person does

  #before = (e: InputEvent): void => {
    const type = e.inputType;
    if (type === 'historyUndo') { e.preventDefault(); this.to.undo(); return; }
    if (type === 'historyRedo') { e.preventDefault(); this.to.redo(); return; }
    if ((type.startsWith('format') && type !== 'formatBold' && type !== 'formatItalic' && type !== 'formatUnderline' && type !== 'formatStrikeThrough' && type !== 'formatFontSize' && type !== 'formatSuperscript' && type !== 'formatSubscript' && type !== 'formatFontColor' && type !== 'formatFontName' && type !== 'formatBackColor') || type === 'insertFromDrop') { e.preventDefault(); return; }
    const s = getSelection()!, p = this.#within(s.anchorNode);
    if (!p || !s.isCollapsed || !e.cancelable) return;
    // Enter on an empty list item, or deleting back from the start of any marked line, makes it plain.
    const plain = (type === 'insertParagraph' && isList(p.dataset['style']) && !runsIn(p).length)
      || (type === 'deleteContentBackward' && p.dataset['style'] !== 'body' && this.#spot('anchor')?.at === 0);
    if (plain) { e.preventDefault(); this.#restyle([p], 'body'); return; }
    // From the start of a line that is set in, it goes back a step first.
    if (type === 'deleteContentBackward' && p.dataset['indent'] && this.#spot('anchor')?.at === 0) { e.preventDefault(); this.#indent(-1); return; }
    this.#entered = type === 'insertParagraph';
  };

  #input = (): void => {
    if (this.#stopped) return;
    if (this.#entered) {
      // The line after a heading is not another heading.
      const p = this.#within(getSelection()!.anchorNode);
      if (p && !p.textContent) {
        if (!isList(p.dataset['style'])) p.dataset['style'] = 'body';
        delete p.dataset['checked'];
      }
    }
    this.#entered = false;
    this.#changed();
  };

  #key = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') { e.preventDefault(); this.to.close(); return; }
    if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); this.#indent(e.shiftKey ? -1 : 1); return; }
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === 'z') { e.preventDefault(); if (e.shiftKey) this.to.redo(); else this.to.undo(); }
    if (key === 'y') { e.preventDefault(); this.to.redo(); }
    // As in Word.
    const grow = e.shiftKey ? { '>': 1, '.': 1, '<': -1, ',': -1 }[key] : undefined, step = { ']': 1, '[': -1 }[key], align = e.shiftKey ? undefined : ALIGNS.find(([, , , keys]) => keys === `Ctrl+${key.toUpperCase()}`);
    if (grow) { e.preventDefault(); this.#grow(grow); }
    if (step) { e.preventDefault(); this.#resize((now) => now + step); }
    if (align) { e.preventDefault(); this.#align(align[0]); }
    if (key === ' ') { e.preventDefault(); this.#clear(); }
  };

  /** Words only, never another app's fonts and sizes. */
  #paste = (e: ClipboardEvent): void => {
    e.preventDefault();
    this.#insert(e.clipboardData?.getData('text/plain') ?? '');
  };
  #insert(copied: string): void {
    const text = copied.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    if (text && !this.#stopped) document.execCommand('insertText', false, text);
  }

  #click = (e: MouseEvent): void => {
    const p = this.#within(e.target as Node);
    if (!p && getSelection()!.isCollapsed && this.#reach(e.clientY)) return;
    if (p?.dataset['style'] !== 'checkbox') return;
    const edge = p.getBoundingClientRect().left + parseFloat(getComputedStyle(p).paddingLeft) * this.to.view.place.scale;
    if (e.clientX > edge - 2) return;
    if (p.dataset['checked'] === undefined) p.dataset['checked'] = ''; else delete p.dataset['checked'];
    this.#changed();
  };

  /** A finger still moves and zooms the page. A finger held still first is choosing words. */
  #pointer = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' || this.#pulled(e) || e.pointerType !== 'touch') return;
    const { gestures, stage } = this.to, box = stage.getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top;
    if (e.type === 'pointerdown') {
      if (!this.#touch) this.#touch = { id: e.pointerId, at: e.timeStamp, moved: false };
      gestures.down(e.pointerId, x, y, e.timeStamp);
      return;
    }
    if (!this.#touch) return;
    if (e.type === 'pointermove') {
      if (!this.#touch.moved && e.timeStamp - this.#touch.at > HOLD_MS) { gestures.cancel(); this.#touch = null; return; }
      this.#touch.moved = true;
      gestures.move(e.pointerId, x, y, e.timeStamp);
      return;
    }
    if (e.type === 'pointerup') gestures.up(e.pointerId, e.timeStamp); else gestures.cancel();
    if (!gestures.active) this.#touch = null;
  };

  /** Drawing a finger sideways along words chooses them. Up and down still moves the page, and so does starting where there are no words. */
  #pulled(e: PointerEvent): boolean {
    if (e.type === 'pointerdown') {
      const p = this.#within(e.target as Node), from = p?.textContent ? document.caretRangeFromPoint(e.clientX, e.clientY) : null;
      // A second finger means the page is being moved.
      this.#pull = !this.#pull && !this.to.gestures.active && from && this.#root.contains(from.startContainer) ? { id: e.pointerId, x: e.clientX, y: e.clientY, from, on: false } : null;
      return false;
    }
    const pull = this.#pull;
    if (!pull || pull.id !== e.pointerId) return false;
    if (e.type !== 'pointermove') {
      this.#pull = null;
      if (pull.on) this.#touch = null;
      return pull.on;
    }
    if (!pull.on) {
      const dx = Math.abs(e.clientX - pull.x), dy = Math.abs(e.clientY - pull.y);
      if (Math.hypot(dx, dy) < PULL) return false;
      if (e.pointerType === 'touch' && dx < dy * 1.5) { this.#pull = null; return false; }
      pull.on = true;
      this.to.gestures.cancel();
      this.#root.focus({ preventScroll: true });
    }
    const now = document.caretRangeFromPoint(e.clientX, e.clientY);
    if (now && this.#within(now.startContainer)) {
      getSelection()!.setBaseAndExtent(pull.from.startContainer, pull.from.startOffset, now.startContainer, now.startOffset);
      this.#follow();
    }
    return true;
  }

  #hidden = (): void => { if (document.visibilityState === 'hidden') this.flush(); };

  // The bar

  /** Pressing one must not take the caret, or the phone's keyboard would close. */
  #button(name: string, node: typeof Type, run: () => void): HTMLElement {
    const b = iconButton(node, name, run);
    b.addEventListener('pointerdown', (e) => e.preventDefault());
    b.addEventListener('mousedown', (e) => e.preventDefault());
    return b;
  }

  #restyle(list: HTMLElement[], style: BlockStyle): void {
    for (const p of list) {
      p.dataset['style'] = style;
      if (style !== 'checkbox') delete p.dataset['checked'];
    }
    this.#changed();
  }

  /** Choosing a line's own style again makes it plain. */
  #setStyle(style: BlockStyle): void {
    if (document.activeElement !== this.#root) this.focus();
    const list = this.#picked();
    this.#restyle(list, list.every((p) => p.dataset['style'] === style) ? 'body' : style);
  }

  #mark(what: 'bold' | 'italic' | 'underline' | 'strikeThrough' | 'superscript' | 'subscript'): void {
    if (document.activeElement !== this.#root) this.focus();
    if (getSelection()!.isCollapsed) document.execCommand(what);
    else if (what === 'superscript') this.#raise('up');
    else if (what === 'subscript') this.#raise('down');
    else this.#toggle(what === 'strikeThrough' ? 'strike' : what);
    this.#chosen();
  }

  /** On for all the words chosen, or off if it is on for all of them already. */
  #toggle(what: 'bold' | 'italic' | 'underline' | 'strike'): void {
    let all = true;
    for (const { runs, from, to } of this.#parts()) relook(runs, from, to, (r) => { if (!r[what] && r.text.trim()) all = false; return r; });
    this.#relook(({ [what]: _, ...run }) => (all ? run : { ...run, [what]: true }));
  }

  #raise(to: 'up' | 'down'): void {
    let all = true;
    for (const { runs, from, to: end } of this.#parts()) relook(runs, from, end, (r) => { if (r.raise !== to && r.text.trim()) all = false; return r; });
    this.#relook(({ raise: _, ...run }) => (all ? run : { ...run, raise: to }));
  }

  #indent(by: number): void {
    if (document.activeElement !== this.#root) this.focus();
    for (const p of this.#picked()) {
      const now = Math.min(DEEPEST, Math.max(0, (Number(p.dataset['indent']) || 0) + by));
      if (now > 0) p.dataset['indent'] = String(now); else delete p.dataset['indent'];
    }
    this.#changed();
  }

  #picker(name: string, kind: string, label: HTMLElement, entries: () => MenuEntry[]): HTMLElement {
    const b = this.#opener(name, ChevronDown, entries);
    b.classList.add('pick', kind);
    b.prepend(label);
    return b;
  }

  /** A button that opens a list above itself. */
  #opener(name: string, node: typeof Type, entries: () => MenuEntry[]): HTMLElement {
    const b: HTMLElement = this.#button(name, node, () => {
      if (document.activeElement !== this.#root) this.focus();
      const { left, top } = b.getBoundingClientRect();
      this.#open({ x: left, y: top }, name, entries());
    });
    b.setAttribute('aria-haspopup', 'menu');
    return b;
  }
  #open(at: { x: number; y: number }, name: string, entries: readonly MenuEntry[]): void { openMenu(at, name, entries, () => {}, { typing: true }); }

  /** The chosen part of each paragraph, counted in letters. */
  #parts(): { p: HTMLElement; from: number; to: number; runs: Run[] }[] {
    const s = getSelection()!;
    if (s.rangeCount === 0) return [];
    const range = s.getRangeAt(0), upTo = (p: HTMLElement, node: Node, at: number) => { const r = document.createRange(); r.setStart(p, 0); r.setEnd(node, at); return r.toString().length; };
    return this.#picked().map((p) => {
      const runs = runsIn(p), all = runs.reduce((n, r) => n + r.text.length, 0);
      return { p, runs, from: p.contains(range.startContainer) ? upTo(p, range.startContainer, range.startOffset) : 0, to: p.contains(range.endContainer) ? upTo(p, range.endContainer, range.endOffset) : all };
    });
  }

  /** The looks of the words chosen, or of the caret, with sizes in points. */
  #looks(): { font: RunFont | 'serif'; size: number }[] {
    const of = (p: HTMLElement, run: Omit<Run, 'text'>) => ({ font: run.font ?? 'serif' as const, size: run.size ?? inPoints(sizeOfStyle(p)) });
    if (getSelection()!.isCollapsed) {
      const p = this.#within(getSelection()!.anchorNode);
      if (!p) return [];
      // What was picked for the next words is known only to the browser.
      const face = String(document.queryCommandValue('fontName')).split(',')[0]!.replace(/["']/g, '').trim(), now = of(p, runsIn(this.#pickedWords())[0] ?? {});
      return [{ font: (Object.keys(FACES) as RunFont[]).find((f) => FACES[f] === face) ?? 'serif', size: this.#next ?? now.size }];
    }
    return this.#parts().flatMap(({ p, runs, from, to }) => {
      const found: { font: RunFont | 'serif'; size: number }[] = [];
      relook(runs, from, to, (run) => { found.push(of(p, run)); return run; });
      return found;
    });
  }
  #shared<K extends 'font' | 'size'>(what: K): { font: RunFont | 'serif'; size: number }[K] | null {
    const all = this.#looks().map((l) => l[what]);
    return all.length > 0 && all.every((v) => v === all[0]) ? all[0]! : null;
  }

  /** Changes the looks of the words chosen and keeps them chosen. */
  #relook(change: (run: Run, p: HTMLElement) => Run): void {
    const from = this.#spot('anchor'), to = this.#spot('focus');
    for (const { p, from: a, to: b, runs } of this.#parts()) if (b > a) p.replaceChildren(...paragraph({ id: '', style: p.dataset['style'] as BlockStyle, runs: relook(runs, a, b, (r) => change(r, p)) }).childNodes);
    if (from && to) this.#choose(from, to);
    this.#changed();
  }

  /** With words chosen, it is for them. With only a caret, for what is typed next. */
  #resize(to: (now: number) => number): void {
    if (document.activeElement !== this.#root) this.focus();
    const size = (now: number) => Math.min(200, Math.max(4, to(now)));
    if (!getSelection()!.isCollapsed) { this.#relook((r, p) => withSize(r, size(r.size ?? inPoints(sizeOfStyle(p))), p)); return; }
    const p = this.#within(getSelection()!.anchorNode);
    if (!p) return;
    this.#nextSize(size(this.#looks()[0]!.size));
    remember('size', this.#next === inPoints(usual['body']!) ? 0 : this.#next);
  }
  #nextSize(size: number): void {
    this.#next = size;
    this.#nextAt = this.#caretNode();
    this.#root.style.setProperty('--next', `${Math.round(size * POINT)}px`);
    document.execCommand('fontSize', false, '7');
    this.#chosen();
  }

  /** The next size up or down in the list, each word from its own. */
  #grow(way: number): void {
    this.#resize((now) => (way > 0 ? POINTS.find((n) => n > now) ?? now + 12 : POINTS.findLast((n) => n < now) ?? now - 1));
  }

  #sizes(): MenuEntry[] {
    const now = this.#shared('size');
    return [...POINTS.map((n): MenuItem => ({ label: String(n), on: n === now, run: () => this.#resize(() => n) })), 'line',
      { label: 'Other size', run: () => void this.#after(askSize(now), (n) => this.#resize(() => n)) }];
  }

  #fonts(): MenuEntry[] {
    const now = this.#shared('font');
    return FONTS.map(([font, name, like]): MenuItem => ({ label: name, on: font === now, look: `font-${font}`, ...(like ? { keys: like } : {}), run: () => this.#setFont(font) }));
  }
  #setFont(font: RunFont | 'serif'): void {
    if (document.activeElement !== this.#root) this.focus();
    if (getSelection()!.isCollapsed) {
      document.execCommand('fontName', false, font === 'serif' ? 'Page Newsreader' : FACES[font]);
      remember('font', font);
      this.#chosen();
    } else this.#relook(({ font: _, ...run }) => (font === 'serif' ? run : { ...run, font }));
  }

  #aligns(): MenuEntry[] {
    const list = this.#picked();
    return ALIGNS.map(([align, label, node, keys]): MenuItem => ({ label, node, keys, on: list.length > 0 && list.every((p) => p.dataset['align'] === align), run: () => this.#align(align) }));
  }
  #align(align: Align | undefined): void { this.#block('align', align); }
  #block(name: 'align' | 'spacing', value: string | undefined): void {
    if (document.activeElement !== this.#root) this.focus();
    for (const p of this.#picked()) if (value) p.dataset[name] = value; else delete p.dataset[name];
    this.#changed();
  }

  #spacings(): MenuEntry[] {
    const list = this.#picked(), onLines = isRuled(this.to.session.page);
    return (onLines ? [[undefined, 'Every line'], ['2', 'Every second line']] as const : [['1', '1.0'], [undefined, '1.25'], ['1.5', '1.5'], ['2', '2.0']] as const).map(([value, label]): MenuItem => ({
      label, on: list.length > 0 && list.every((p) => p.dataset['spacing'] === value), run: () => this.#block('spacing', value),
    }));
  }

  /** Back to how the paragraph's style looks: the words chosen, or with only a caret the whole paragraph. */
  #clear(): void {
    if (document.activeElement !== this.#root) this.focus();
    const at = getSelection()!.isCollapsed ? this.#spot('anchor') : null, list = this.#picked();
    for (const p of list) { delete p.dataset['align']; delete p.dataset['spacing']; delete p.dataset['indent']; }
    if (!at) { this.#relook(({ text }) => ({ text })); return; }
    remember('font', 'serif');
    remember('size', 0);
    this.#next = null;
    for (const p of list) p.replaceChildren(...paragraph({ id: '', style: 'body', runs: [{ text: runsIn(p).map((r) => r.text).join('') }] }).childNodes);
    this.#choose(at, at);
    this.#changed();
  }

  /** Waits for an answer in a box, then puts the caret or the chosen words back first. */
  async #after<T>(answer: Promise<T | null>, then: (value: T) => void): Promise<void> {
    const from = this.#spot('anchor'), to = this.#spot('focus'), value = await answer;
    if (this.#stopped) return;
    this.#root.focus({ preventScroll: true });
    if (from && to) this.#choose(from, to);
    if (value !== null) then(value);
  }

  /** The menu of a right click. A phone keeps its own, which also moves the ends of what is chosen. */
  #menu = (e: MouseEvent): void => {
    // With Shift it is the browser's, for its spelling suggestions.
    if (this.to.phone || e.shiftKey) return;
    e.preventDefault();
    e.stopPropagation();
    const at = { x: e.clientX, y: e.clientY }, none = getSelection()!.isCollapsed;
    const within = (label: string, entries: () => MenuEntry[], node?: typeof Type): MenuItem => ({ label, run: () => this.#open(at, label, entries()), ...(node ? { node } : {}) });
    const same = (i: number, label: string, node: typeof Type, run: () => void, keys?: string): MenuItem => ({ label, node, run, on: this.#marks[i]![1](), ...(keys ? { keys } : {}) });
    this.#open(at, 'Text', [
      { row: [same(0, 'Bold', Bold, () => this.#mark('bold'), 'Ctrl+B'), same(1, 'Italic', Italic, () => this.#mark('italic'), 'Ctrl+I'), same(2, 'Underline', Underline, () => this.#mark('underline'), 'Ctrl+U'),
        same(3, 'Strikethrough', Strikethrough, () => this.#mark('strikeThrough')), same(4, 'Highlight', Highlighter, () => this.#marker())] },
      { row: [same(5, 'Superscript', Superscript, () => this.#mark('superscript')), same(6, 'Subscript', Subscript, () => this.#mark('subscript')),
        { label: 'Less indent', node: ListIndentDecrease, keys: 'Shift+Tab', run: () => this.#indent(-1) }, { label: 'More indent', node: ListIndentIncrease, keys: 'Tab', run: () => this.#indent(1) }] },
      'line',
      { label: 'Cut', run: () => document.execCommand('cut'), node: Scissors, keys: 'Ctrl+X', off: none },
      { label: 'Copy', run: () => document.execCommand('copy'), node: Copy, keys: 'Ctrl+C', off: none },
      { label: 'Paste', run: () => void this.#pasteIn(), node: ClipboardPaste, keys: 'Ctrl+V' },
      { label: 'Select all', run: () => getSelection()!.selectAllChildren(this.#root), node: BoxSelect, keys: 'Ctrl+A' },
      'line',
      within('Font', () => this.#fonts(), Type), within('Font size', () => this.#sizes(), ALargeSmall),
      { label: 'Text colour', run: () => void this.#colour(), node: Palette },
      within('Highlight colour', () => this.#markers(), Highlighter),
      within('Alignment', () => this.#aligns(), TextAlignStart), within('Line spacing', () => this.#spacings(), ListChevronsUpDown),
      { label: 'Clear formatting', run: () => this.#clear(), node: RemoveFormatting, keys: 'Ctrl+Space' },
      'line',
      { label: 'Spelling, emoji', run: () => {}, keys: 'Shift + right click', off: true },
    ]);
  };

  async #pasteIn(): Promise<void> {
    try { this.#insert(await navigator.clipboard.readText()); } catch { this.to.say('The browser would not let the app read what was copied. Press Ctrl+V to paste.'); }
  }

  #marked(): boolean { return this.#within(getSelection()!.focusNode) !== null && runsIn(this.#pickedWords()).every((r) => r.mark || !r.text.trim()); }

  /** A copy of the words chosen, or of the letter before the caret, with their looks. */
  #pickedWords(): HTMLElement {
    const box = h('div'), s = getSelection()!, node = s.focusNode, up = (n: Node | null) => (n instanceof Element ? n : n?.parentElement) ?? null;
    if (s.rangeCount === 0 || !node) return box;
    let part: Node = s.isCollapsed ? document.createTextNode('x') : s.getRangeAt(0).cloneContents();
    // What the whole of it sits inside is not in the copy.
    for (let e = up(s.isCollapsed ? node : s.getRangeAt(0).commonAncestorContainer); e && e !== this.#root && e.parentElement !== this.#root && this.#root.contains(e); e = e.parentElement) {
      const outer = e.cloneNode(false);
      outer.appendChild(part);
      part = outer;
    }
    box.append(part);
    return box;
  }

  /** The colour used last. */
  #ink(): string { const last = recall('mark', ''); return isMark(last) ? last : MARKS[0]![1]; }
  #markers(): MenuEntry[] {
    const now = runsIn(this.#pickedWords())[0]?.mark, one = ([label, colour]: readonly [string, string]): MenuItem => ({ label, swatch: colour, on: now === colour, run: () => { remember('mark', colour); this.#marker(colour); } });
    return [{ row: MARKS.slice(0, 6).map(one) }, { row: MARKS.slice(6).map(one) }, 'line', { label: 'No highlight', run: () => this.#marker(null) }];
  }
  /** With no colour given, turns it on or off. */
  #marker(to?: string | null): void {
    if (document.activeElement !== this.#root) this.focus();
    const on = to === undefined ? this.#marked() : to === null, MARK = to ?? this.#ink();
    if (!getSelection()!.isCollapsed) { this.#relook(({ mark: _, ...run }) => (on ? run : { ...run, mark: MARK })); return; }
    document.execCommand('hiliteColor', false, on ? PAPER_COLOUR : MARK);
    this.#changed();
  }

  /** An empty line takes the font and size last chosen for typing. */
  #dress(): void {
    const font = recall<string>('font', 'serif'), p = this.#within(getSelection()!.anchorNode);
    if (p && !p.textContent && Object.hasOwn(FACES, font)) document.execCommand('fontName', false, FACES[font as RunFont]);
    const size = Number(recall('size', 0));
    if (p && !p.textContent && p.dataset['style'] === 'body' && size >= 4 && size <= 200) this.#nextSize(size);
  }

  async #colour(): Promise<void> {
    await this.#after(askColour(rgbToHex(String(document.queryCommandValue('foreColor')))), (color) => document.execCommand('foreColor', false, color));
  }

  #chosen = (): void => {
    const { anchorNode, anchorOffset } = getSelection()!;
    if (!this.#within(anchorNode)) return;
    if (this.#nextAt && (this.#nextAt.node !== anchorNode || this.#nextAt.at !== anchorOffset)) this.#next = this.#nextAt = null;
    const list = this.#picked();
    for (const [i, b] of this.#styles.entries()) b.setAttribute('aria-pressed', String(list.length > 0 && list.every((p) => p.dataset['style'] === STYLES[i]![0])));
    for (const [b, on] of this.#marks) b.setAttribute('aria-pressed', String(on()));
    const font = this.#shared('font'), size = this.#shared('size');
    this.#face.textContent = FONTS.find(([f]) => f === font)?.[1] ?? '';
    this.#points.textContent = size === null ? '' : String(size);
  };
}

const lineOf = (p: HTMLElement) => parseFloat(getComputedStyle(p).lineHeight) || 48;

const sizeOfStyle = (p: HTMLElement) => usual[p.dataset['style'] ?? 'body'] ?? usual['body']!;
/** The usual size for the style is not kept with the words, so they follow the style when it changes. */
function withSize({ size: _, ...run }: Run, size: number, p: HTMLElement): Run { return size === inPoints(sizeOfStyle(p)) ? run : { ...run, size }; }

function rgbToHex(text: string): string {
  const n = /^rgba?\((\d+), (\d+), (\d+)/.exec(text);
  return n ? `#${n.slice(1, 4).map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`.toUpperCase() : '';
}

/** One paragraph as the browser edits it: words in `b`, `i`, `font` and the like, which are what its own commands make. */
function paragraph({ id, style, runs, checked, align, spacing, indent }: Draft): HTMLElement {
  const p = h('div', { 'data-id': id, 'data-style': style, 'data-checked': checked === true, ...(align ? { 'data-align': align } : {}), ...(spacing ? { 'data-spacing': String(spacing) } : {}), ...(indent ? { 'data-indent': String(indent) } : {}) });
  for (const run of tidyRuns(runs)) {
    let node: Node = document.createTextNode(run.text);
    if (run.strike) node = h('s', {}, node);
    if (run.underline) node = h('u', {}, node);
    if (run.mark) { rule(`.typing mark[data-mark="${run.mark}"] { background: ${run.mark}; }`); node = h('mark', { 'data-mark': run.mark }, node); }
    if (run.raise) node = h(run.raise === 'up' ? 'sup' : 'sub', {}, node);
    if (run.color || run.font || run.size) {
      const f = document.createElement('font');
      if (run.color) f.setAttribute('color', run.color);
      if (run.font && FACES[run.font]) f.setAttribute('face', FACES[run.font]);
      if (run.size) { ruleFor(run.size); f.dataset['size'] = String(run.size); }
      f.append(node);
      node = f;
    }
    if (run.italic) node = h('i', {}, node);
    if (run.bold) node = h('b', {}, node);
    p.append(node);
  }
  // A line with nothing on it, or nothing after its last break, needs this to be tall enough to type on.
  if (!p.textContent || p.textContent.endsWith('\n')) p.append(h('br'));
  return p;
}

function runsIn(p: HTMLElement): Run[] {
  const runs: Run[] = [];
  const walk = (node: Node, look: Omit<Run, 'text'>): void => {
    if (node instanceof Text) { runs.push({ ...look, text: node.data.replace(/\u00A0/g, ' ') }); return; }
    if (!(node instanceof HTMLElement)) return;
    if (node.tagName === 'BR') { runs.push({ ...look, text: '\n' }); return; }
    const now = { ...look };
    // The page's security rules stop the browser's own styles from applying, but what it wrote can still be read.
    const own = new Map((node.getAttribute('style') ?? '').split(';').map((part) => { const at = part.indexOf(':'); return [part.slice(0, at).trim(), part.slice(at + 1).trim()] as const; }));
    const weight = own.get('font-weight'), slant = own.get('font-style');
    if (node.tagName === 'B' || node.tagName === 'STRONG') now.bold = true;
    if (node.tagName === 'I' || node.tagName === 'EM') now.italic = true;
    if (node.tagName === 'U') now.underline = true;
    if (node.tagName === 'S' || node.tagName === 'STRIKE') now.strike = true;
    const drawn = own.get('text-decoration-line') ?? own.get('text-decoration');
    if (drawn) { if (drawn.includes('underline')) now.underline = true; if (drawn.includes('line-through')) now.strike = true; }
    const size = Number(node.dataset['size']), px = /^([\d.]+)px$/.exec(own.get('font-size') ?? '');
    if (size >= 4 && size <= 200) now.size = size;
    // Joining a line to one of another style, the browser writes in its old size. Only a size somebody chose is kept.
    else if (px && !Object.values(usual).includes(Number(px[1]))) now.size = inPoints(Number(px[1]));
    const high = own.get('vertical-align');
    if (node.tagName === 'SUP' || high === 'super') now.raise = 'up';
    else if (node.tagName === 'SUB' || high === 'sub') now.raise = 'down';
    else if (high === 'baseline') delete now.raise;
    if (weight) { if (weight === 'bold' || Number(weight) >= 600) now.bold = true; else delete now.bold; }
    if (slant) { if (slant === 'italic') now.italic = true; else delete now.italic; }
    const color = node.getAttribute('color')?.toUpperCase() ?? rgbToHex(own.get('color') ?? '');
    if (/^#[0-9A-F]{6}$/.test(color)) { if (color === INK) delete now.color; else now.color = color; }
    const face = (node.getAttribute('face') ?? own.get('font-family'))?.split(',')[0]!.replace(/["']/g, '').trim();
    if (face) { const font = (Object.keys(FACES) as RunFont[]).find((f) => FACES[f] === face); if (font) now.font = font; else delete now.font; }
    const behind = own.get('background-color');
    const mark = node.tagName === 'MARK' ? node.dataset['mark'] : rgbToHex(behind ?? '');
    if (isMark(mark)) now.mark = mark; else if (behind) delete now.mark;
    if (node.tagName === 'DIV' && runs.length > 0) runs.push({ text: '\n' });
    for (const child of node.childNodes) walk(child, now);
  };
  for (const child of p.childNodes) walk(child, {});
  // The usual size is not kept with the words.
  const plain = inPoints(sizeOfStyle(p));
  for (const r of p.dataset['style'] ? runs : []) if (r.size === plain) delete r.size;
  // The browser keeps one break at the end only to hold the line open.
  const last = runs.at(-1);
  if (last?.text.endsWith('\n')) last.text = last.text.slice(0, -1);
  return tidyRuns(runs);
}
