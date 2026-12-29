import { Pipette } from 'lucide';
import { fromHsv, toHsv } from '../model/hsv';
import { isColour } from '../model/tools';
import { button, h } from './dom';

const clamp = (n: number) => Math.min(1, Math.max(0, n));
/** Chrome and Edge on a computer can pick a colour from anywhere on the screen. */
type Dropper = new () => { open(): Promise<{ sRGBHex: string }> };

/** An area with a mark in it that follows the pointer. `x` and `y` are 0 to 1. The arrow keys move it too. */
function field(name: string, kind: string, tall: boolean, move: (x: number, y: number) => void, at: () => { x: number; y: number }) {
  const canvas = h('canvas', { 'aria-hidden': 'true' }), mark = h('span', { class: 'spot', 'aria-hidden': 'true' });
  const el = h('div', { class: `field ${kind}`, role: 'slider', tabindex: '0', 'aria-label': name }, canvas, mark);
  const follow = (e: PointerEvent) => { const b = el.getBoundingClientRect(); move(clamp((e.clientX - b.left) / b.width), clamp((e.clientY - b.top) / b.height)); };
  el.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; el.setPointerCapture(e.pointerId); follow(e); });
  el.addEventListener('pointermove', (e) => { if (el.hasPointerCapture(e.pointerId)) follow(e); });
  el.addEventListener('keydown', (e) => {
    const by = e.shiftKey ? 0.1 : 0.01, now = at();
    const step = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: tall ? [0, -by] : [by, 0], ArrowDown: tall ? [0, by] : [-by, 0] }[e.key];
    if (!step) return;
    e.preventDefault();
    move(clamp(now.x + step[0]!), clamp(now.y + step[1]!));
  });
  return { el, canvas, put: (text: string) => { const { x, y } = at(); mark.style.left = `${x * 100}%`; mark.style.top = `${y * 100}%`; el.setAttribute('aria-valuetext', text); el.setAttribute('aria-valuenow', String(Math.round(x * 100))); } };
}

/** Any colour at all: a bar for the hue, and a box to drag in for how strong and how bright it is. */
export function colourBox(start: string, done: (color: string) => void): HTMLElement {
  let now = toHsv(start), color = start;
  const box = field('Shade', 'shades', true, (x, y) => set({ ...now, s: x, v: 1 - y }), () => ({ x: now.s, y: 1 - now.v }));
  // The far end is a hair short of all the way round, where it would jump back to the start.
  const bar = field('Hue', 'hues', false, (x) => set({ ...now, h: x * 359.9 }), () => ({ x: now.h / 359.9, y: 0.5 }));
  const shown = h('span', { class: 'chosen-colour', role: 'img', 'aria-label': 'The colour chosen' });
  const code = h('input', { type: 'text', 'aria-label': 'Colour code', autocomplete: 'off', spellcheck: 'false', maxlength: '7' });

  const hues = bar.canvas.getContext('2d')!;
  bar.canvas.width = 360;
  bar.canvas.height = 1;
  for (let x = 0; x < 360; x++) { hues.fillStyle = fromHsv({ h: x, s: 1, v: 1 }); hues.fillRect(x, 0, 1, 1); }
  box.canvas.width = 256;
  box.canvas.height = 128;
  const ctx = box.canvas.getContext('2d')!;
  const shades = (x1: number, y1: number, from: string, to: string) => {
    const g = ctx.createLinearGradient(0, 0, x1, y1);
    g.addColorStop(0, from);
    g.addColorStop(1, to);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 128);
  };
  function draw(): void {
    ctx.fillStyle = fromHsv({ h: now.h, s: 1, v: 1 });
    ctx.fillRect(0, 0, 256, 128);
    shades(256, 0, '#FFFFFFFF', '#FFFFFF00');
    shades(0, 128, '#00000000', '#000000FF');
    shown.style.background = color;
    box.put(color);
    bar.put(`${Math.round(now.h)} degrees`);
  }
  function set(next: typeof now): void { now = next; color = fromHsv(now); code.value = color; draw(); }
  function typed(value: string): boolean {
    const c = `#${value.trim().replace(/^#/, '').toUpperCase()}`;
    if (!isColour(c)) return false;
    // A grey has no hue of its own, so the bar stays where it was.
    const next = toHsv(c);
    now = next.s === 0 ? { ...next, h: now.h } : next;
    color = c;
    draw();
    return true;
  }
  code.addEventListener('input', () => typed(code.value));
  code.addEventListener('change', () => { code.value = color; });
  code.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (typed(code.value)) done(color); else code.select(); } });
  code.value = color;
  draw();

  const Screen = (window as { EyeDropper?: Dropper }).EyeDropper;
  const pick = Screen && button('From the screen', () => void new Screen().open().then((got) => { if (typed(got.sRGBHex)) code.value = color; }, () => undefined), Pipette);
  const use = button('Use this colour', () => done(color));
  use.classList.add('main');
  return h('div', { class: 'colour-box' }, box.el, bar.el, h('div', { class: 'using' }, shown, code, ...(pick ? [pick] : []), use));
}
