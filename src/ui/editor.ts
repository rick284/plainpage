import { Bold, Heading1, Heading2, Italic, List, ListOrdered, Palette, SquareCheck, Type } from 'lucide';
import type { Gestures } from '../ink/gestures';
import type { View } from '../ink/View';
import { ulid } from '../model/id';
import type { BlockStyle, Id, Run } from '../model/types';
import { numbered, sameBlock, tidyRuns, type Draft } from '../text/blocks';
import { indentOf, layoutText, lookOf } from '../text/layout';
import { askColour } from './dialog';
import { h, iconButton } from './dom';
import type { DocumentSession } from './session';

/** Typing is saved this long after the last key, and at least this often while it goes on. Each save is one undo. */
const PAUSE = 400, MOST_WAIT = 2000;
const INK = '#1F1E1C';
/** A finger held this long is choosing words, not moving the page. */
const HOLD_MS = 350;
const STYLES: [BlockStyle, string, typeof Type][] = [
  ['title', 'Title', Heading1], ['heading', 'Heading', Heading2], ['body', 'Body', Type],
  ['bullet', 'Bullets', List], ['numbered', 'Numbers', ListOrdered], ['checkbox', 'Checkboxes', SquareCheck],
];
const isList = (style: string | undefined) => style === 'bullet' || style === 'numbered' || style === 'checkbox';

export interface EditorHost {
  stage: HTMLElement;
  desk: HTMLElement;
  view: View;
  session: DocumentSession;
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
  readonly #bold: HTMLElement;
  readonly #italic: HTMLElement;
  readonly #page: Id;
  #dirtySince = 0;
  #timer = 0;
  #composing = false;
  #entered = false;
  #touch: { id: number; at: number; moved: boolean } | null = null;
  #stopped = false;

  constructor(private readonly to: EditorHost) {
    this.#page = to.session.page.id;
    to.session.settleClashes();
    this.#styles = STYLES.map(([style, name, node]) => this.#button(name, node, () => this.#setStyle(style)));
    this.#bold = this.#button('Bold', Bold, () => this.#mark('bold'));
    this.#italic = this.#button('Italic', Italic, () => this.#mark('italic'));
    this.#bar = h('div', { class: 'format', role: 'toolbar', 'aria-label': 'Typing' },
      ...this.#styles, this.#bold, this.#italic, this.#button('Text colour', Palette, () => void this.#colour()));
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
    const range = at && document.caretRangeFromPoint(at.x, at.y), choice = getSelection()!;
    if (range && this.#root.contains(range.startContainer)) choice.setBaseAndExtent(range.startContainer, range.startOffset, range.startContainer, range.startOffset);
    else { choice.selectAllChildren(this.#root.lastElementChild!); choice.collapseToEnd(); }
    this.#follow();
  }

  /** Lies exactly over where the page draws its words. In page units, then enlarged, so lines break in the same places at any zoom. */
  place(): void {
    const { session, view } = this.to, { page } = session, { scale, x, y } = view.place, style = this.#root.style;
    if (page.id !== this.#page) return;
    const top = session.textStart, box = layoutText(page, [{ id: '', page: '', order: '', style: 'body', runs: [] }])!;
    style.width = `${page.width}px`;
    style.paddingLeft = `${box.left}px`;
    style.paddingRight = `${page.width - box.left - box.width}px`;
    style.minHeight = `${Math.max(0, page.height - top)}px`;
    style.transform = `translate(${x}px, ${y + top * scale}px) scale(${scale})`;
    for (const name of ['title', 'heading', 'body'] as const) {
      const look = lookOf(page, name);
      style.setProperty(`--${name}-size`, `${look.size}px`);
      style.setProperty(`--${name}-line`, `${look.line}px`);
      style.setProperty(`--${name}-drop`, `${look.drop}px`);
    }
    style.setProperty('--indent', `${indentOf('bullet', lookOf(page, 'body'))}px`);
  }

  /** Takes in words changed elsewhere: by undo, or by the other device. */
  refresh(): void {
    const { session } = this.to;
    if (this.#stopped || this.busy || session.page.id !== this.#page) return;
    session.settleClashes();
    const saved = session.text(), shown = this.#drafts();
    const same = saved.length === shown.length && saved.every((b, i) => b.id === shown[i]!.id && sameBlock(b, { ...b, checked: false, ...shown[i]! }));
    if (!same && !(saved.length === 0 && shown.every((d) => d.runs.length === 0))) {
      const from = this.#spot('anchor'), to = this.#spot('focus');
      this.#fill();
      if (from && to) this.#choose(from, to);
    }
    this.place();
  }

  /** Saves what has been typed so far. */
  flush(): void {
    clearTimeout(this.#timer);
    if (this.#dirtySince === 0) return;
    this.#dirtySince = 0;
    const { session } = this.to;
    if (session.page.id !== this.#page) return;
    const all = this.#drafts(), drafts = all.every((d) => d.runs.length === 0) ? [] : all;
    session.setText(numbered(this.#page, drafts, session.text()));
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
    this.#root.replaceChildren(...(blocks.length > 0 ? blocks : [{ id: ulid(), style: 'body' as const, runs: [] }]).map(paragraph));
  }

  #drafts(): Draft[] {
    return this.#paragraphs().map((p) => ({
      id: p.dataset['id']!, style: p.dataset['style'] as BlockStyle, runs: runsIn(p),
      ...(p.dataset['style'] === 'checkbox' && p.dataset['checked'] !== undefined ? { checked: true } : {}),
    }));
  }

  #paragraphs(): HTMLElement[] { return [...this.#root.children] as HTMLElement[]; }

  /** Puts right whatever the browser made: every line a paragraph with its own name, and only our own markings. */
  #tidy(): void {
    const root = this.#root;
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
      if (this.#composing || !p.querySelector(':not(b, i, font, br)')) continue;
      const from = this.#spot('anchor'), to = this.#spot('focus');
      p.replaceChildren(...paragraph({ id: '', style: 'body', runs: runsIn(p) }).childNodes);
      if (from && to) this.#choose(from, to);
    }
  }

  #changed(): void {
    this.#tidy();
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
    if ((type.startsWith('format') && type !== 'formatBold' && type !== 'formatItalic' && type !== 'formatFontColor') || type === 'insertFromDrop') { e.preventDefault(); return; }
    const s = getSelection()!, p = this.#within(s.anchorNode);
    if (!p || !s.isCollapsed || !e.cancelable) return;
    // Enter on an empty list item, or deleting back from the start of any marked line, makes it plain.
    const plain = (type === 'insertParagraph' && isList(p.dataset['style']) && !runsIn(p).length)
      || (type === 'deleteContentBackward' && p.dataset['style'] !== 'body' && this.#spot('anchor')?.at === 0);
    if (plain) { e.preventDefault(); this.#restyle([p], 'body'); return; }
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
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === 'z') { e.preventDefault(); if (e.shiftKey) this.to.redo(); else this.to.undo(); }
    if (key === 'y') { e.preventDefault(); this.to.redo(); }
  };

  /** Words only, never another app's fonts and sizes. */
  #paste = (e: ClipboardEvent): void => {
    e.preventDefault();
    const text = e.clipboardData?.getData('text/plain').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    if (text) document.execCommand('insertText', false, text);
  };

  #click = (e: MouseEvent): void => {
    const p = this.#within(e.target as Node);
    if (p?.dataset['style'] !== 'checkbox') return;
    const edge = p.getBoundingClientRect().left + parseFloat(getComputedStyle(p).paddingLeft) * this.to.view.place.scale;
    if (e.clientX > edge - 2) return;
    if (p.dataset['checked'] === undefined) p.dataset['checked'] = ''; else delete p.dataset['checked'];
    this.#changed();
  };

  /** A finger still moves and zooms the page. A finger held still first is choosing words. */
  #pointer = (e: PointerEvent): void => {
    if (e.pointerType !== 'touch') return;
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
      gestures.move(e.pointerId, x, y);
      return;
    }
    if (e.type === 'pointerup') gestures.up(e.pointerId, e.timeStamp); else gestures.cancel();
    if (!gestures.active) this.#touch = null;
  };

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

  #mark(what: 'bold' | 'italic'): void {
    if (document.activeElement !== this.#root) this.focus();
    document.execCommand(what);
    this.#chosen();
  }

  async #colour(): Promise<void> {
    const from = this.#spot('anchor'), to = this.#spot('focus');
    const color = await askColour(rgbToHex(String(document.queryCommandValue('foreColor'))));
    if (this.#stopped) return;
    this.#root.focus({ preventScroll: true });
    if (from && to) this.#choose(from, to);
    if (color) document.execCommand('foreColor', false, color);
  }

  #chosen = (): void => {
    if (!this.#within(getSelection()!.anchorNode)) return;
    const list = this.#picked();
    for (const [i, b] of this.#styles.entries()) b.setAttribute('aria-pressed', String(list.length > 0 && list.every((p) => p.dataset['style'] === STYLES[i]![0])));
    this.#bold.setAttribute('aria-pressed', String(document.queryCommandState('bold')));
    this.#italic.setAttribute('aria-pressed', String(document.queryCommandState('italic')));
  };
}

const lineOf = (p: HTMLElement) => parseFloat(getComputedStyle(p).lineHeight) || 48;

function rgbToHex(text: string): string {
  const n = /^rgba?\((\d+), (\d+), (\d+)/.exec(text);
  return n ? `#${n.slice(1, 4).map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`.toUpperCase() : '';
}

/** One paragraph as the browser edits it: words in `b`, `i` and `font`, which are what its own commands make. */
function paragraph({ id, style, runs, checked }: Draft): HTMLElement {
  const p = h('div', { 'data-id': id, 'data-style': style, 'data-checked': checked === true });
  for (const run of tidyRuns(runs)) {
    let node: Node = document.createTextNode(run.text);
    if (run.color) { const f = document.createElement('font'); f.setAttribute('color', run.color); f.append(node); node = f; }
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
    const weight = node.style.fontWeight;
    if (node.tagName === 'B' || node.tagName === 'STRONG' || weight === 'bold' || Number(weight) >= 600) now.bold = true;
    if (node.tagName === 'I' || node.tagName === 'EM' || node.style.fontStyle === 'italic') now.italic = true;
    const color = node.getAttribute('color')?.toUpperCase();
    if (color && /^#[0-9A-F]{6}$/.test(color)) { if (color === INK) delete now.color; else now.color = color; }
    if (node.tagName === 'DIV' && runs.length > 0) runs.push({ text: '\n' });
    for (const child of node.childNodes) walk(child, now);
  };
  for (const child of p.childNodes) walk(child, {});
  // The browser keeps one break at the end only to hold the line open.
  const last = runs.at(-1);
  if (last?.text.endsWith('\n')) last.text = last.text.slice(0, -1);
  return tidyRuns(runs);
}
