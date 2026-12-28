import { ChevronLeft } from 'lucide';
import { Index, type Found } from '../search/search';
import { remember, type App } from './context';
import { h, iconButton } from './dom';
import { shape } from './shapes';

const FROM: Record<Found['from'], string> = { title: '', tag: 'Tags', typed: 'Typed', meeting: 'Meeting', handwriting: 'Handwriting', document: 'In the file' };
/** Kept until the app closes, so coming back from a note shows the same results. */
let last = '';

/** Finds notes by their titles, tags, typed words and converted handwriting. All on this device. */
export async function searchScreen(app: App): Promise<HTMLElement> {
  const [items, { pages, blocks, placed }, abouts] = await Promise.all([app.store.items(), app.store.written(), app.shelf.abouts()]);
  const index = new Index(items, pages, blocks, abouts, placed);
  const input = h('input', { type: 'search', 'aria-label': 'Search', placeholder: 'Search', autocomplete: 'off', enterkeyhint: 'search', oninput: () => { last = input.value; draw(); } });
  input.value = last;
  const count = h('p', { class: 'detail found', role: 'status' });
  const list = h('div', { class: 'items list results' });

  function row(f: Found): HTMLElement {
    const where = f.page ? `Page ${f.number}` : '';
    return h('button', {
      type: 'button', class: 'tile',
      onclick: () => {
        if (f.page) remember(`page:${f.item.id}`, f.page);
        app.go(f.item.kind === 'folder' ? `folder/${f.item.id}` : `item/${f.item.id}`);
      },
    }, shape(f.item.kind), h('span', { class: 'words' }, h('span', { class: 'name' }, f.item.title), f.from !== 'title' && h('span', { class: 'detail' }, `${FROM[f.from]}: ${f.text}`)),
    h('span', { class: 'detail' }, where));
  }

  function draw(): void {
    const found = index.find(input.value);
    list.replaceChildren(...found.map(row));
    count.textContent = input.value.trim() === '' ? 'Finds titles, tags, typed words, words in PDFs, and handwriting you have converted to text.'
      : found.length === 0 ? 'Nothing found. Handwriting is found only after Convert to text.' : `${found.length} found`;
  }
  draw();
  // Once it is on the page.
  setTimeout(() => { if (input.isConnected) input.select(); });
  return h('main', { class: 'files' },
    h('header', { class: 'bar' }, iconButton(ChevronLeft, 'Back', () => app.go('')), h('div', { class: 'title seeker' }, input)), count, list);
}
