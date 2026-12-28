import { createElement, type IconNode } from 'lucide';

type Child = Node | string | null | false | undefined;
type Props = Record<string, string | boolean | ((e: Event) => void) | undefined>;

/** Makes an element. Functions become listeners; text is always text, never HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (typeof value === 'function') el.addEventListener(name.replace(/^on/, ''), value);
    else if (value === true) el.setAttribute(name, '');
    else if (typeof value === 'string') el.setAttribute(name, value);
  }
  for (const child of children) if (child) el.append(child);
  return el;
}

export const icon = (node: IconNode): SVGElement =>
  createElement(node, { 'stroke-width': 1.5, width: 24, height: 24, 'aria-hidden': 'true' });

/** A square button showing only an icon. Its name is read aloud and shown on hover. */
export function iconButton(node: IconNode, name: string, onclick: () => void): HTMLButtonElement {
  return h('button', { type: 'button', class: 'icon', 'aria-label': name, title: name, onclick }, icon(node));
}
export function button(name: string, onclick: () => void, node?: IconNode): HTMLButtonElement {
  return h('button', { type: 'button', onclick }, node && icon(node), name);
}

/** A small square of ink colour. */
export function swatch(color: string): HTMLElement {
  const el = h('span', { class: 'swatch' });
  el.style.background = color;
  return el;
}
