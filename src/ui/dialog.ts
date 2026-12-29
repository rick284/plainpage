import { LANDSCAPE, PAGE_SIZES, type PageSize } from '../model/make';
import { paperSample } from '../ink/drawn';
import { kindOf } from '../model/planner';
import { colourName, COLOURS, isColour, PAPERS, SHADED, STRONG } from '../model/tools';
import { recall, remember } from './context';
import { button, h, swatch } from './dom';
import { PlannerOptions } from './planner';

/** Opens a square box over the page. Resolves with what was chosen, or null. */
export function show<T>(title: string, body: HTMLElement[], actions: (close: (value: T | null) => void) => HTMLElement[]): Promise<T | null> {
  return new Promise((resolve) => {
    let result: T | null = null;
    const close = (value: T | null) => { result = value; dialog.close(); };
    const form = h('form', { method: 'dialog', onsubmit: (e) => e.preventDefault() },
      h('h2', {}, title), ...body, h('div', { class: 'actions' }, ...actions(close)));
    const dialog = h('dialog', { 'aria-label': title }, form);
    // Also runs when Escape or Android's back closes it.
    dialog.addEventListener('close', () => { dialog.remove(); resolve(result); });
    document.body.append(dialog);
    dialog.showModal();
  });
}

export async function askName(title: string, start: string, action: string): Promise<string | null> {
  const input = h('input', { type: 'text', value: start, 'aria-label': 'Name', autocomplete: 'off', maxlength: '200' });
  const answer = show<string>(title, [input], (close) => {
    const submit = h('button', { type: 'submit', class: 'main' }, action);
    submit.addEventListener('click', () => close(input.value.trim() || start));
    return [button('Cancel', () => close(null)), submit];
  });
  input.select();
  return answer;
}

export function choose<T>(title: string, options: { label: string; value: T; node?: Parameters<typeof button>[2]; swatch?: string; note?: string }[]): Promise<T | null> {
  return show<T>(title, [], (close) => [
    ...options.map((o) => {
      const b = button(o.label, () => close(o.value), o.node);
      b.classList.add('row');
      if (o.swatch) b.prepend(swatch(o.swatch));
      if (o.note) b.append(h('span', { class: 'detail', 'aria-hidden': 'true' }, o.note));
      return b;
    }),
    button(options.length > 0 ? 'Cancel' : 'OK', () => close(null)),
  ]);
}

export interface NotebookChoice { title: string; paper: string; size: PageSize }

/** A name, a paper and a size. On the phone the name is not chosen first, or the keyboard would cover the rest. */
export async function askNotebook(name: string, paper: string, size: PageSize, phone: boolean): Promise<NotebookChoice | null> {
  const input = h('input', { type: 'text', value: name, 'aria-label': 'Name', autocomplete: 'off', maxlength: '200' });
  const mark = (buttons: HTMLElement[], chosen: number) => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === chosen)));
  const papers = PAPERS.map(([id, label], i) => h('button', {
    type: 'button', onclick: () => { plan.choose(id); mark(papers, i); },
  }, paperSample(id, size, Math.round(64 * devicePixelRatio)), label));
  const plan = new PlannerOptions(paper, () => {});
  const measure = h('span', { class: 'detail', role: 'status' });
  let landscape = LANDSCAPE.includes(size);
  const setSize = (i: number) => {
    size = (landscape ? LANDSCAPE : PAGE_SIZES)[i]!;
    mark(sizes, i);
    mark(ways, landscape ? 1 : 0);
    measure.textContent = `${size.mm[0]} × ${size.mm[1]} mm`;
  };
  const sizes = PAGE_SIZES.map((s, i) => h('button', { type: 'button', onclick: () => setSize(i) }, s.name));
  const ways = ['Portrait', 'Landscape'].map((way, i) => h('button', {
    type: 'button',
    onclick: () => {
      const at = (landscape ? LANDSCAPE : PAGE_SIZES).indexOf(size);
      landscape = i === 1;
      setSize(at);
    },
  }, way));
  mark(papers, PAPERS.findIndex(([id]) => id === kindOf(paper)));
  setSize((landscape ? LANDSCAPE : PAGE_SIZES).indexOf(size));
  const answer = show<NotebookChoice>('New notebook', [
    input,
    h('div', { class: 'papers', role: 'group', 'aria-label': 'Paper' }, ...papers),
    plan.el,
    h('div', { class: 'size-name' }, h('h2', {}, 'Size'), measure),
    h('div', { class: 'sizes', role: 'group', 'aria-label': 'Size' }, ...sizes),
    h('div', { class: 'ways', role: 'group', 'aria-label': 'Which way up' }, ...ways),
  ], (close) => {
    const submit = h('button', { type: 'submit', class: 'main' }, 'Create');
    submit.addEventListener('click', () => close({ title: input.value.trim() || name, paper: plan.paper, size }));
    return [button('Cancel', () => close(null)), submit];
  });
  if (phone) papers.find((b) => b.getAttribute('aria-pressed') === 'true')?.focus();
  else input.select();
  return answer;
}

/** A size for typed words, in points, for one that is not in the list. */
export async function askSize(now: number | null): Promise<number | null> {
  const input = h('input', { type: 'text', inputmode: 'decimal', value: now ? String(now) : '', 'aria-label': 'Size in points', autocomplete: 'off', maxlength: '5' });
  const answer = show<number>('Size in points', [input], (close) => {
    const submit = h('button', { type: 'submit', class: 'main' }, 'Set');
    submit.addEventListener('click', () => { const n = Math.round(Number(input.value.replace(',', '.')) * 2) / 2; if (n >= 4 && n <= 200) close(n); else input.select(); });
    return [button('Cancel', () => close(null)), submit];
  });
  input.select();
  return answer;
}

/** Every colour there is: the nine for paper, shades, strong ones, those used lately, and any other. */
export async function askColour(now: string): Promise<string | null> {
  const recent = recall<unknown[]>('colours', []);
  const lately = (Array.isArray(recent) ? recent : []).filter(isColour).slice(0, 10);
  const picked = await show<string>('Colour', [], (close) => {
    const grid = (name: string, colours: readonly (readonly [string, string])[]) => [
      h('h3', {}, name),
      h('div', { class: 'palette', role: 'group', 'aria-label': name }, ...colours.map(([label, c]) => {
        const b = h('button', { type: 'button', 'aria-label': label, title: label, 'aria-pressed': String(c === now), onclick: () => close(c) });
        b.style.background = c;
        return b;
      })),
    ];
    const other = h('input', { type: 'color', value: isColour(now) ? now.toLowerCase() : '#000000' });
    other.addEventListener('change', () => close(other.value.toUpperCase()));
    return [
      h('div', { class: 'palettes' },
        ...grid('For paper', COLOURS), ...grid('Shades', SHADED), ...grid('Strong', STRONG),
        ...(lately.length > 0 ? grid('Used lately', lately.map((c) => [`${colourName(c)}, used lately`, c] as const)) : [])),
      h('label', { class: 'other' }, 'Any other colour', other),
      button('Cancel', () => close(null)),
    ];
  });
  if (picked && !COLOURS.some(([, c]) => c === picked)) remember('colours', [picked, ...lately.filter((c) => c !== picked)].slice(0, 10));
  return picked;
}
