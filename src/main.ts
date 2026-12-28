import './ui/app.css';
import { prepareOffline } from './offline';
import { IdbStore } from './store/idb';
import { copyPhase0 } from './store/phase0';
import { Saver } from './store/saver';
import type { NewOp } from './store/store';
import { documentScreen, type DocumentScreen } from './ui/document';
import type { App } from './ui/context';
import { h } from './ui/dom';
import { filesScreen } from './ui/files';
import { settingsScreen } from './ui/settings';

const root = document.querySelector<HTMLElement>('#app')!;
const warning = h('div', { class: 'warning', role: 'alert', hidden: true });
document.body.append(warning);

const store = new IdbStore();
let waiting = 0;
const saver = new Saver<NewOp[]>((ops) => store.commit(ops), (state) => {
  waiting = state.waiting;
  warn(state.failed ? `${waiting} ${waiting === 1 ? 'change' : 'changes'} not saved yet. Keep the app open. Trying again.` : '');
});

const app: App = {
  store, saver, persisted: null, offlineReady: null,
  phone: /Android/i.test(navigator.userAgent),
  go(route) {
    if (location.hash === `#/${route}`) void show();
    else location.hash = `/${route}`;
  },
};

function warn(text: string): void {
  warning.textContent = text;
  warning.hidden = text === '';
}

async function screenFor(route: string): Promise<HTMLElement | DocumentScreen> {
  const [kind, id] = route.split('/');
  if (kind === 'settings') return settingsScreen(app);
  if (kind === 'folder' && id) return filesScreen(app, id);
  if (kind === 'item' && id) {
    const item = (await store.items()).find((i) => i.id === id);
    if (item && item.kind !== 'folder') return documentScreen(app, item.id, item.title, item.parent);
  }
  return filesScreen(app, null);
}

let showing = 0;
let open: DocumentScreen | null = null;
async function show(): Promise<void> {
  const turn = ++showing;
  // The old screen stays up until its ink is safe, so nothing unsaved is ever out of sight.
  await saver.idle();
  try {
    const screen = await screenFor(location.hash.slice(2));
    if (turn !== showing) return;
    open?.stop();
    open = screen instanceof HTMLElement ? null : screen;
    root.replaceChildren(screen instanceof HTMLElement ? screen : screen.el);
    await open?.start();
  } catch {
    if (turn !== showing) return;
    root.replaceChildren(h('main', { class: 'sheet' },
      h('p', {}, 'Your notes could not be opened. Nothing has been deleted.'),
      h('button', { type: 'button', onclick: () => location.reload() }, 'Try again')));
  }
}

addEventListener('hashchange', () => void show());
addEventListener('beforeunload', (e) => { if (waiting > 0) e.preventDefault(); });

void prepareOffline().then((ready) => { app.offlineReady = ready; });
void (navigator.storage?.persist?.() ?? Promise.resolve(false)).then((ok) => { app.persisted = ok; }, () => { app.persisted = false; });
// Test ink that cannot be read stays where it is, and is tried again next time.
void copyPhase0(store, app.phone).catch(() => 0).then(show);
