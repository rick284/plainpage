import { behind } from '../ink/behind';
import { sheetOf } from '../ink/pictures';
import type { Placed, Rect } from '../model/types';
import { show } from './dialog';
import { button, h } from './dom';

const ACROSS = 720;
const LEAST = 0.05;
const within = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

/** Shows the whole picture with a box to pull in or move. Resolves to the part to keep. */
export async function askCrop(o: Placed): Promise<Rect | null> {
  const crop = o.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const whole = { w: o.w / crop.w, h: o.h / crop.h }, sheet = sheetOf({ ...whole, file: o.file!, ...(o.sheet ? { sheet: o.sheet } : {}) }), k = ACROSS / whole.w;
  const canvas = h('canvas', {});
  canvas.width = ACROSS;
  canvas.height = Math.round(whole.h * k);
  await behind.want(sheet, k, null);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(k, 0, 0, k, 0, 0);
  behind.draw(ctx, sheet, { x0: 0, y0: 0, x1: whole.w, y1: whole.h });

  let at: Rect = { ...crop };
  const box = h('div', { class: 'crop-box', role: 'group', 'aria-label': 'Part to keep' }, ...['nw', 'ne', 'se', 'sw'].map((c) => h('div', { class: `handle ${c}`, 'data-handle': c })));
  const place = () => {
    for (const [side, v] of [['left', at.x], ['top', at.y], ['width', at.w], ['height', at.h]] as const) box.style[side] = `${v * 100}%`;
  };
  place();
  const frame = h('div', { class: 'crop' }, canvas, box);
  // As large as fits, in the picture's own shape.
  frame.style.width = `min(100%, ${(55 * whole.w) / whole.h}dvh)`;
  let drag: { id: number; handle: string; x: number; y: number; from: Rect } | null = null;
  box.addEventListener('pointerdown', (e) => {
    if (drag) return;
    e.preventDefault();
    box.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, handle: (e.target as HTMLElement).dataset['handle'] ?? '', x: e.clientX, y: e.clientY, from: at };
  });
  box.addEventListener('pointermove', (e) => {
    if (drag?.id !== e.pointerId) return;
    const dx = (e.clientX - drag.x) / canvas.clientWidth, dy = (e.clientY - drag.y) / canvas.clientHeight, { from: f, handle } = drag;
    if (!handle) at = { ...f, x: within(f.x + dx, 0, 1 - f.w), y: within(f.y + dy, 0, 1 - f.h) };
    else {
      const x0 = handle.includes('w') ? within(f.x + dx, 0, f.x + f.w - LEAST) : f.x, x1 = handle.includes('e') ? within(f.x + f.w + dx, f.x + LEAST, 1) : f.x + f.w;
      const y0 = handle.includes('n') ? within(f.y + dy, 0, f.y + f.h - LEAST) : f.y, y1 = handle.includes('s') ? within(f.y + f.h + dy, f.y + LEAST, 1) : f.y + f.h;
      at = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
    place();
  });
  for (const end of ['pointerup', 'pointercancel']) box.addEventListener(end, () => { drag = null; });
  return show<Rect>('Crop', [frame], (close) => {
    const done = button('Crop', () => close(at));
    done.classList.add('main');
    return [button('Cancel', () => close(null)), button('Whole picture', () => close({ x: 0, y: 0, w: 1, h: 1 })), done];
  });
}
