import { ChevronLeft } from 'lucide';
import type { App } from './context';
import { h, iconButton } from './dom';

const line = (name: string, text: string) => h('div', { class: 'setting' }, h('h2', {}, name), h('p', {}, text));
const link = (href: string, text: string) => h('li', {}, h('a', { href }, text));

export function settingsScreen(app: App): HTMLElement {
  return h('main', { class: 'settings' },
    h('header', { class: 'bar' }, iconButton(ChevronLeft, 'Back', () => app.go('')), h('h1', { class: 'title' }, 'Settings')),
    h('div', { class: 'sheet' },
      line('Saved notes', app.persisted
        ? 'Protected. This browser will not clear your notes to make room.'
        : 'This browser may clear saved notes if space runs low. Install the app and stay synced.'),
      line('Flight mode', app.offlineReady
        ? 'Ready. The app opens with no connection.'
        : 'Not ready. Open the app once with a connection.'),
      line('Syncing', 'Not built yet. Notes are saved on this device only.'),
      h('div', { class: 'setting' }, h('h2', {}, 'Phase 0 tests'), h('ul', {}, link('/ink.html', 'Ink test'), link('/google.html', 'Google test'))),
      h('div', { class: 'setting' }, h('h2', {}, 'Licences'), h('ul', {},
        link('/licences/inter.txt', 'Inter'), link('/licences/newsreader.txt', 'Newsreader'), link('/licences/lucide.txt', 'Lucide icons'))),
      h('p', { class: 'detail' }, `Built ${__BUILD__}`)));
}
