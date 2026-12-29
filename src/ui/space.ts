import { Minus, Plus } from 'lucide';
import { finished, PAPER_COLOUR } from '../ink/drawn';
import { bareHeight, bareWidth, PER_MM } from '../model/make';
import type { Space } from '../model/types';
import { show } from './dialog';
import { button, h, iconButton } from './dom';
import { NO_SPACE, type DocumentSession } from './session';

const STEP = 10 * PER_MM, MOST = 200 * PER_MM, SHOWN = 180;
const SIDES: [keyof Space, string][] = [['left', 'Left'], ['right', 'Right'], ['top', 'Above'], ['bottom', 'Below']];
type Answer = { space: Space; all: boolean } | 'before' | 'after';

/** Asks for blank margins round a page, or an empty page beside it. Returns something to say, if anything needs saying. */
export async function askSpace(session: DocumentSession): Promise<string | null> {
  const { page } = session, was = page.space ?? NO_SPACE, spare = await session.spare(page), space = { ...was };
  const now = await finished(page, session.visible(), SHOWN * 2, session.layout()), k = now.width / page.width;
  let all = false, close: (answer: Answer | null) => void = () => {};
  const canvas = h('canvas', { 'aria-hidden': 'true' }), said = new Map<keyof Space, HTMLElement>(), fewer = new Map<keyof Space, HTMLButtonElement>(), more = new Map<keyof Space, HTMLButtonElement>();
  const least = (side: keyof Space) => was[side] - spare[side];
  const draw = () => {
    canvas.width = Math.round((bareWidth(page) + space.left + space.right) * k);
    canvas.height = Math.round((bareHeight(page) + space.top + space.bottom) * k);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = PAPER_COLOUR;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(now, (space.left - was.left) * k, (space.top - was.top) * k);
    // Where the page itself ends.
    ctx.strokeStyle = '#8A867B';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 8]);
    ctx.strokeRect(space.left * k, space.top * k, bareWidth(page) * k, bareHeight(page) * k);
    for (const [side] of SIDES) {
      said.get(side)!.textContent = `${Math.round(space[side] / PER_MM)} mm`;
      fewer.get(side)!.disabled = space[side] <= least(side);
      more.get(side)!.disabled = space[side] >= MOST;
    }
    whom.forEach((b, i) => b.setAttribute('aria-pressed', String((i === 1) === all)));
  };
  const rows = SIDES.map(([side, name]) => {
    const by = (d: number) => () => { space[side] = Math.min(MOST, Math.max(least(side), space[side] + d)); draw(); };
    const less = iconButton(Minus, `Less space, ${name.toLowerCase()}`, by(-STEP)), plus = iconButton(Plus, `More space, ${name.toLowerCase()}`, by(STEP)), size = h('span', { class: 'size', role: 'status' });
    fewer.set(side, less);
    more.set(side, plus);
    said.set(side, size);
    return h('div', { class: 'step' }, h('span', { class: 'name' }, name), less, size, plus);
  });
  const whom = ['This page', `All ${session.pages.length} pages`].map((name, i) => button(name, () => { all = i === 1; draw(); }));
  draw();
  const answer = await show<Answer>('Add space', [
    h('div', { class: 'preview' }, canvas), h('h3', {}, 'Blank margins'), h('div', { class: 'steps' }, ...rows),
    ...(session.pages.length > 1 ? [h('h3', {}, 'For'), h('div', { class: 'ways', role: 'group', 'aria-label': 'For' }, ...whom)] : []),
    h('h3', {}, 'Or a blank page'), h('div', { class: 'ways' }, button('Before this one', () => close('before')), button('After this one', () => close('after'))),
  ], (done) => {
    close = done;
    const apply = button('Apply', () => done({ space, all }));
    apply.classList.add('main');
    return [button('Cancel', () => done(null)), apply];
  });
  if (!answer) return null;
  if (typeof answer === 'string') { session.addBeside(answer === 'before'); return null; }
  const kept = await session.setSpace(new Set(answer.all ? session.pages.map((p) => p.id) : [page.id]), answer.space);
  return kept > 0 ? `${kept} ${kept === 1 ? 'page' : 'pages'} kept more space than that, because something is drawn on it.` : null;
}
