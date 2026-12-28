import { ChevronLeft, Tag } from 'lucide';
import { trashedBy } from '../model/library';
import type { StoredItem } from '../model/reduce';
import type { App } from './context';
import { show } from './dialog';
import { button, h, icon, iconButton } from './dom';

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/** Every tag in use, and how many notes have it. Trash does not count. */
export function tagsIn(items: readonly StoredItem[]): Map<string, number> {
  const all = new Map(items.map((i) => [i.id, i])), out = new Map<string, number>();
  for (const i of items) if (!trashedBy(i, all)) for (const t of new Set(i.tags ?? [])) out.set(t, (out.get(t) ?? 0) + 1);
  return new Map([...out].sort((a, b) => byName(a[0], b[0])));
}

/**
 * Asks which tags the chosen things should have. Returns a change to make to each one's own tags, so a
 * tag that only some of them have is left alone unless it was touched.
 */
export async function askTags(chosen: readonly StoredItem[], all: readonly StoredItem[]): Promise<((tags: readonly string[]) => string[]) | null> {
  const has = (t: string) => chosen.every((i) => (i.tags ?? []).includes(t));
  const names = [...new Set([...tagsIn(all).keys(), ...chosen.flatMap((i) => i.tags ?? [])])].sort(byName);
  const on = new Map(names.map((t) => [t, has(t)])), touched = new Set<string>();
  const list = h('div', { class: 'tags', role: 'group', 'aria-label': 'Tags' });
  const draw = () => list.replaceChildren(...[...on].map(([t, yes]) => {
    const b = button(t, () => { on.set(t, !on.get(t)); touched.add(t); draw(); });
    b.setAttribute('aria-pressed', String(yes));
    return b;
  }));
  const input = h('input', { type: 'text', 'aria-label': 'New tag', placeholder: 'New tag', autocomplete: 'off', maxlength: '40', enterkeyhint: 'done' });
  const add = () => {
    const name = input.value.trim().replace(/\s+/g, ' ').replace(/^#/, '');
    if (!name) return;
    // The same word in other capitals is the same tag.
    const known = [...on.keys()].find((t) => t.toLowerCase() === name.toLowerCase()) ?? name;
    on.set(known, true);
    touched.add(known);
    input.value = '';
    draw();
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  draw();
  const ok = await show<boolean>('Tags', [list, h('div', { class: 'adding' }, input, button('Add', add))], (close) => {
    const save = button('Save', () => { add(); close(true); });
    save.classList.add('main');
    return [button('Cancel', () => close(null)), save];
  });
  if (!ok || touched.size === 0) return null;
  return (tags) => [...tags.filter((t) => !touched.has(t) || on.get(t)), ...[...touched].filter((t) => on.get(t) && !tags.includes(t))];
}

export async function tagsScreen(app: App): Promise<HTMLElement> {
  const tags = tagsIn(await app.store.items());
  return h('main', { class: 'files' },
    h('header', { class: 'bar' }, iconButton(ChevronLeft, 'Back', () => app.go('')), h('h1', { class: 'title' }, 'Tags')),
    tags.size === 0
      ? h('p', { class: 'empty' }, 'No tags yet. Hold a note, then tap Tag.')
      : h('div', { class: 'items list' }, ...[...tags].map(([t, n]) => h('button', { type: 'button', class: 'tile', onclick: () => app.go(`tag/${encodeURIComponent(t)}`) },
        h('span', { class: 'tag-mark' }, icon(Tag)), h('span', { class: 'name' }, t), h('span', { class: 'detail' }, `${n} ${n === 1 ? 'note' : 'notes'}`)))));
}
