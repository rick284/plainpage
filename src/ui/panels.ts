import { recall, remember } from './context';
import { askColour } from './dialog';
import { Eye, EyeOff, Trash2, Palette } from 'lucide';
import { colourName, COLOURS, PAPERS, SIZE_NAMES, TOOLS } from '../model/tools';
import type { Tool } from '../model/types';
import { button, h, iconButton, swatch } from './dom';
import type { DocumentSession } from './session';
import { TOOL_ICONS, type Slot } from './slots';

/** One small panel beside the toolbar. Opening another, or touching anything else, closes it. */
export class Panel {
  #el: HTMLElement | null = null;
  #from: HTMLElement | null = null;
  #draw: (() => HTMLElement[]) | null = null;

  constructor(private readonly host: HTMLElement) {}

  get open(): boolean { return this.#el !== null; }

  toggle(from: HTMLElement, name: string, draw: () => HTMLElement[]): void {
    const same = this.#from === from;
    this.close();
    if (same) return;
    this.#from = from;
    this.#draw = draw;
    this.#el = h('div', { class: 'panel', role: 'dialog', 'aria-label': name });
    this.host.append(this.#el);
    this.redraw();
    document.addEventListener('pointerdown', this.#outside, { capture: true });
    document.addEventListener('keydown', this.#key);
  }

  redraw(): void {
    const el = this.#el, from = this.#from;
    if (!el || !from) return;
    const focused = el.contains(document.activeElement) ? document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent : null;
    const scrolled = el.scrollTop;
    el.replaceChildren(...this.#draw!());
    el.scrollTop = scrolled;
    if (focused) [...el.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === focused)?.focus();
    this.#position(el, from);
  }

  close(): void {
    this.#el?.remove();
    this.#el = this.#from = this.#draw = null;
    document.removeEventListener('pointerdown', this.#outside, { capture: true });
    document.removeEventListener('keydown', this.#key);
  }

  #outside = (e: Event): void => {
    const at = e.target as Node;
    // The button that opened it closes it again by itself.
    if (!this.#el?.contains(at) && !this.#from?.contains(at)) this.close();
  };
  #key = (e: KeyboardEvent): void => { if (e.key === 'Escape') this.close(); };

  #position(el: HTMLElement, from: HTMLElement): void {
    const host = this.host.getBoundingClientRect(), at = from.getBoundingClientRect();
    const edge = this.host.dataset['edge'];
    const fit = (want: number, size: number, room: number) => Math.max(8, Math.min(want, room - size - 8));
    if (edge === 'left' || edge === 'right') {
      el.style.top = `${fit(at.top - host.top, el.offsetHeight, host.height)}px`;
      el.style[edge] = '57px';
    } else {
      el.style.left = `${fit(at.left - host.left, el.offsetWidth, host.width)}px`;
      el.style[edge === 'top' ? 'top' : 'bottom'] = '57px';
    }
  }
}

const pressed = (b: HTMLButtonElement, on: boolean) => { b.setAttribute('aria-pressed', String(on)); return b; };

export function penPanel(slot: Slot, phone: boolean, change: (part: Partial<Slot>) => void): HTMLElement[] {
  // Without pressure or tilt, these are the ones that work best with a finger.
  const first: Tool[] = phone ? ['fineliner', 'highlighter'] : [];
  const tools = [...first, ...(Object.keys(TOOLS) as Tool[]).filter((t) => !first.includes(t))];
  // One picked from More colours joins the nine while it is in use.
  const near = COLOURS.some(([, c]) => c === slot.color) ? COLOURS : [...COLOURS, [colourName(slot.color), slot.color] as const];
  const follow = pressed(button('Follow printed words', () => { const on = !recall('follow-words', true); remember('follow-words', on); pressed(follow, on); }), recall('follow-words', true));
  return [
    h('h2', {}, 'Pen'),
    h('div', { class: 'choices' }, ...tools.map((t) => pressed(button(TOOLS[t].name, () => change({ tool: t }), TOOL_ICONS[t]), t === slot.tool))),
    ...(slot.tool === 'highlighter' ? [h('div', { class: 'rows' }, follow)] : []),
    h('h2', {}, 'Thickness'),
    h('div', { class: 'choices three' }, ...SIZE_NAMES.map((name, i) => pressed(button(name, () => change({ size: i as Slot['size'] })), i === slot.size))),
    h('h2', {}, `Colour: ${colourName(slot.color).toLowerCase()}`),
    h('div', { class: 'choices colours' }, ...near.map(([name, c]) => pressed(
      h('button', { type: 'button', class: 'icon', 'aria-label': name, title: name, onclick: () => change({ color: c }) }, swatch(c)), c === slot.color))),
    h('div', { class: 'rows' }, button('More colours', () => void askColour(slot.color).then((color) => { if (color) change({ color }); }), Palette)),
  ];
}

export type EraserKind = 'part' | 'line' | 'circle';
const ERASERS: [EraserKind, string][] = [['part', 'What it touches'], ['line', 'Whole lines'], ['circle', 'What I circle']];

export function eraserPanel(kind: EraserKind, change: (kind: EraserKind) => void, clear: () => void): HTMLElement[] {
  return [
    h('h2', {}, 'Rub out'),
    h('div', { class: 'rows' }, ...ERASERS.map(([k, name]) => pressed(button(name, () => change(k)), k === kind)),
      button('Clear page', clear)),
  ];
}

export function sheetPanel(session: DocumentSession): HTMLElement[] {
  const { layers, paper } = session.page, active = session.layer.id;
  const shown = layers.filter((l) => l.visible).length;
  return [
    h('h2', {}, 'Layers'),
    // The top layer is at the top of the list.
    h('div', { class: 'rows' }, ...layers.toReversed().map((l) => {
      const eye = iconButton(l.visible ? Eye : EyeOff, `${l.visible ? 'Hide' : 'Show'} ${l.name}`, () => session.toggleLayer(l.id));
      eye.disabled = l.visible && shown === 1;
      const bin = iconButton(Trash2, `Delete ${l.name} and its ink`, () => session.removeLayer(l.id));
      bin.disabled = layers.length === 1;
      return h('div', { class: 'layer' }, pressed(button(l.name, () => session.chooseLayer(l.id)), l.id === active), eye, bin);
    }), button('Add layer', () => session.addLayer())),
    h('h2', {}, 'Paper'),
    h('div', { class: 'choices' }, ...PAPERS.map(([id, name]) => pressed(button(name, () => { if (id !== paper) session.setPage('paper', id); }), id === paper))),
  ];
}
