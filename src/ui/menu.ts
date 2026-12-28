import type { IconNode } from 'lucide';
import { h, icon } from './dom';

export interface MenuItem { label: string; run(): void; node?: IconNode; /** The keys that do the same. */ keys?: string; off?: boolean }
/** A line keeps groups apart. */
export type MenuEntry = MenuItem | 'line';

let shut: (() => void) | null = null;

export const closeMenu = (): void => shut?.();

/** Opens a menu at a spot in the window, as a right click does. Touching anything else closes it. */
export function openMenu(at: { x: number; y: number }, name: string, entries: readonly MenuEntry[], closed: () => void = () => {}): void {
  closeMenu();
  const from = document.activeElement as HTMLElement | null;
  const close = (): void => {
    if (shut !== close) return;
    shut = null;
    el.remove();
    document.removeEventListener('pointerdown', outside, { capture: true });
    document.removeEventListener('keydown', key, { capture: true });
    window.removeEventListener('blur', close);
    window.removeEventListener('resize', close);
    window.removeEventListener('hashchange', close);
    document.removeEventListener('wheel', outside, { capture: true });
    from?.focus({ preventScroll: true });
    closed();
  };
  const el = h('div', { class: 'menu', role: 'menu', 'aria-label': name, tabindex: '-1', oncontextmenu: (e) => e.preventDefault() },
    // No line first, last, or next to another.
    ...entries.filter((e, i) => e !== 'line' || (i > 0 && i < entries.length - 1 && entries[i - 1] !== 'line')).map((e) => {
      if (e === 'line') return h('div', { class: 'line', role: 'separator' });
      const b = h('button', { type: 'button', role: 'menuitem', onclick: () => { close(); e.run(); } },
        e.node ? icon(e.node) : h('span', { class: 'no-icon' }), h('span', { class: 'label' }, e.label), e.keys && h('span', { class: 'detail', 'aria-hidden': 'true' }, e.keys));
      b.disabled = e.off === true;
      return b;
    }));
  const outside = (e: Event): void => { if (!el.contains(e.target as Node)) close(); };
  const key = (e: KeyboardEvent): void => {
    const all = [...el.querySelectorAll<HTMLButtonElement>('button:enabled')], now = all.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: now + 1, ArrowUp: now < 0 ? -1 : now - 1, Home: 0, End: -1 }[e.key];
    if (to !== undefined) all.at(to % all.length)?.focus();
    else if (e.key === 'Escape' || e.key === 'Tab') close();
    else if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); return; }
    e.preventDefault();
    e.stopPropagation();
  };
  document.body.append(el);
  // Beside the spot, or on its other side when there is no room.
  const fit = (want: number, size: number, room: number) => Math.max(0, want + size <= room ? want : want - size >= 0 ? want - size : room - size);
  el.style.left = `${fit(at.x, el.offsetWidth, innerWidth)}px`;
  el.style.top = `${fit(at.y, el.offsetHeight, innerHeight)}px`;
  shut = close;
  document.addEventListener('pointerdown', outside, { capture: true });
  document.addEventListener('keydown', key, { capture: true });
  document.addEventListener('wheel', outside, { capture: true, passive: true });
  window.addEventListener('blur', close);
  window.addEventListener('resize', close);
  window.addEventListener('hashchange', close);
  el.focus({ preventScroll: true });
}

/** A right click, or the keyboard's menu key. Holding a finger still is left to whoever asks. */
export function onRightClick(el: HTMLElement, open: (at: { x: number; y: number }) => void): void {
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if ((e as PointerEvent).pointerType !== 'touch') open({ x: e.clientX, y: e.clientY });
  });
}
