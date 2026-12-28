import { paperSample } from '../ink/drawn';
import { PAPERS } from '../model/tools';
import { button, h, swatch } from './dom';

function show<T>(title: string, body: HTMLElement[], actions: (close: (value: T | null) => void) => HTMLElement[]): Promise<T | null> {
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
    button('Cancel', () => close(null)),
  ]);
}

/** A name and a paper. On the phone the name is not chosen first, or the keyboard would cover the papers. */
export async function askNotebook(name: string, paper: string, page: { width: number; height: number }, phone: boolean): Promise<{ title: string; paper: string } | null> {
  const input = h('input', { type: 'text', value: name, 'aria-label': 'Name', autocomplete: 'off', maxlength: '200' });
  const papers = PAPERS.map(([id, label]) => h('button', {
    type: 'button', 'aria-pressed': String(id === paper),
    onclick: () => {
      paper = id;
      papers.forEach((b, i) => b.setAttribute('aria-pressed', String(PAPERS[i]![0] === id)));
    },
  }, paperSample(id, page, Math.round(64 * devicePixelRatio)), label));
  const answer = show<{ title: string; paper: string }>('New notebook', [input, h('div', { class: 'papers', role: 'group', 'aria-label': 'Paper' }, ...papers)], (close) => {
    const submit = h('button', { type: 'submit', class: 'main' }, 'Create');
    submit.addEventListener('click', () => close({ title: input.value.trim() || name, paper }));
    return [button('Cancel', () => close(null)), submit];
  });
  if (phone) papers.find((b) => b.getAttribute('aria-pressed') === 'true')?.focus();
  else input.select();
  return answer;
}
