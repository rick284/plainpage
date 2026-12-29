import './ui/app.css';
import { prepareOffline, whenUpdated } from './offline';
import { IdbStore } from './store/idb';
import { Calendar } from './calendar/calendar';
import { measurer } from './calendar/note';
import { CalendarStore } from './calendar/store';
import { Account } from './google/account';
import { CalendarApi } from './google/calendar';
import { Drive } from './google/drive';
import { copyPhase0 } from './store/phase0';
import { Saver } from './store/saver';
import type { NewOp } from './store/store';
import { Sync } from './sync/sync';
import { FileSync } from './sync/files';
import { DocLinks } from './sync/docs';
import { Docs } from './google/docs';
import { heightFor } from './ui/session';
import { Shelf } from './files/shelf';
import { Backdrops } from './files/backdrops';
import { describe } from './files/bring';
import { putBehind } from './ink/behind';
import { Backups } from './ui/backups';
import { startDim } from './ui/dim';
import { documentScreen, type DocumentScreen } from './ui/document';
import { deviceSize, lastSize, recall, remember, type App } from './ui/context';
import { mayGo, toHold } from './files/uses';
import { lookAtUses } from './ui/keep';
import { choose } from './ui/dialog';
import { h } from './ui/dom';
import { calendarScreen } from './ui/calendar';
import { Receiver } from './ui/receive';
import { FAVOURITES, filesScreen, NOTEBOOKS, PDFS, tagged } from './ui/files';
import { searchScreen } from './ui/search';
import { settingsScreen } from './ui/settings';
import { tagsScreen } from './ui/tags';
import { trashScreen } from './ui/trash';
import { forgetWidths, loadTextFonts, whenFontsArrive } from './text/layout';

startDim();
const root = document.querySelector<HTMLElement>('#app')!;
const warning = h('div', { class: 'warning', role: 'alert', hidden: true });
document.body.append(warning);

const store = new IdbStore();
let waiting = 0;
const saver = new Saver<NewOp[]>((ops) => store.commit(ops).then(() => sync.changed()), (state) => {
  waiting = state.waiting;
  warn(state.failed ? `${waiting} ${waiting === 1 ? 'change' : 'changes'} not saved yet. Keep the app open. Trying again.` : '');
});

const account = new Account();
const drive = new Drive(account);
const calendar = new Calendar(new CalendarApi(account), new CalendarStore(), async () => (await store.syncState()).connected);
const sync = new Sync(store, drive, {
  status(status) {
    app.watch?.(status);
    if (status.kind === 'ok' && !status.working && status.waiting === 0) { void files.run(); void backups.weekly(); open?.synced(); }
  },
  arrived(touched) {
    if (open) open.arrived(touched);
    // Not while something is being chosen: the list would change under the finger.
    else if (!/^#\/(settings|calendar|search)/.test(location.hash) && !document.querySelector('dialog, [data-choosing]')) void show(true);
  },
  async alone(work) {
    return navigator.locks.request('plainpage-sync', { ifAvailable: true }, async (lock) => {
      if (lock) await work();
      return lock !== null;
    });
  },
  awake: () => document.visibilityState === 'visible',
});
const links = new DocLinks(store, new Docs(account), drive, sync, {
  arrived(touched) { if (open) open.arrived(touched); },
  saved: () => saver.idle(),
  async alone(item, work) {
    return navigator.locks.request(`plainpage-doc-${item}`, { ifAvailable: true }, async (lock) => { if (lock) await work(); return lock !== null; });
  },
  height: heightFor,
});
const backups = new Backups(store, drive, async () => {
  do await new Promise((resolve) => requestIdleCallback(resolve, { timeout: 20 })); while (open && (await new Promise((resolve) => setTimeout(resolve, 1000)), true));
}, {
  phone: () => app.phone,
  async needed() {
    const { all } = await lookAtUses(app);
    return (await store.assets()).filter((a) => all.has(a.id)).map((a) => a.value);
  },
  get: (sha) => files.get(sha), has: (sha) => shelf.has(sha), put: (sha, blob) => shelf.put(sha, blob),
});

const shelf = new Shelf();
let tidied = 0;
const files = new FileSync(store, shelf, drive, {
  arrived(sha) { backdrops.forget(sha); open?.fileArrived(sha); },
  describe: (sha) => describe(shelf, sha),
  // The Surface keeps every file unless told not to. The phone fetches one when it is opened, or told to keep it.
  async wanted() {
    const keep = await shelf.keeping();
    return app.phone && ![...keep.values()].includes(true) ? new Set() : toHold(await lookAtUses(app), keep, app.phone);
  },
  async spare() {
    // It means reading through every note, and nothing leaves in a hurry.
    if (Date.now() - tidied < 3600_000) return [];
    tidied = Date.now();
    const [uses, keep, held] = await Promise.all([lookAtUses(app), shelf.keeping(), shelf.ages()]), since = recall<Record<string, number>>('unused', {});
    const spare = mayGo(held, uses, keep, app.phone, since);
    remember('unused', since);
    return spare;
  },
  async alone(work) {
    return navigator.locks.request('plainpage-files', { ifAvailable: true }, async (lock) => { if (lock) await work(); return lock !== null; });
  },
});
const backdrops = new Backdrops((sha) => files.get(sha), /Android/i.test(navigator.userAgent) ? 50e6 : 90e6);
putBehind(backdrops);
whenFontsArrive(() => open?.fontsArrived());

const app: App = {
  store, saver, sync, drive, links, backups, calendar, shelf, files, fresh: null, watch: null, persisted: null, offlineReady: null,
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

/** Another app has just handed something over. */
let shared: 'here' | 'lost' | null = null;
async function screenFor(route: string): Promise<HTMLElement | DocumentScreen> {
  const [path, query] = route.split('?');
  const [kind, id] = path!.split('/');
  if (kind === 'settings') return settings(new URLSearchParams(query));
  if (kind === 'trash') return trashScreen(app);
  if (kind === 'calendar') return calendarScreen(app, id);
  if (kind === 'search') return searchScreen(app);
  if (kind === 'notebooks') return filesScreen(app, null, NOTEBOOKS);
  if (kind === 'pdfs') return filesScreen(app, null, PDFS);
  if (kind === 'favourites') return filesScreen(app, null, FAVOURITES);
  if (kind === 'tags') return tagsScreen(app);
  if (kind === 'tag' && id) return filesScreen(app, null, tagged(decodeURIComponent(id)));
  if (kind === 'folder' && id) return filesScreen(app, id);
  if (kind === 'item' && id) {
    const item = (await store.items()).find((i) => i.id === id);
    if (item && item.kind !== 'folder') return documentScreen(app, item.id, item.title, item.parent, item.kind === 'quick' ? deviceSize(app.phone) : lastSize(app.phone));
  }
  if (kind === 'shared') {
    history.replaceState(null, '', '#/');
    shared = id === 'lost' ? 'lost' : 'here';
  }
  return filesScreen(app, null);
}

function settings(signIn: URLSearchParams): Promise<HTMLElement> {
  if (signIn.size > 0) {
    // Shown once, and not again if the page is reloaded.
    history.replaceState(null, '', '#/settings');
    if (signIn.get('signedin')) void sync.connect().then(() => calendar.refresh());
  }
  return settingsScreen(app, signIn);
}

/** A newer version is waiting. It starts between screens, never while a note is open or something is being chosen. */
let newer = false;
async function restart(): Promise<void> {
  const free = () => !open && !location.hash.startsWith('#/settings') && !document.querySelector('dialog, [data-choosing]');
  if (!free()) return;
  await saver.idle();
  if (free()) location.reload();
}
whenUpdated(() => { newer = true; void restart(); });

const receiver = new Receiver(app, () => open);
receiver.listen();
const finish = () => void receiver.finish((id) => { if (open?.item === id) open.arrived({ pages: new Set(['*']), items: new Set() }); else if (!open && !document.querySelector('dialog, [data-choosing]')) void show(true); });

let showing = 0;
let open: DocumentScreen | null = null;
async function show(again = false): Promise<void> {
  const turn = ++showing;
  const scrolled = again ? root.querySelector('.items')?.scrollTop : undefined;
  // The old screen stays up until its ink is safe, so nothing unsaved is ever out of sight.
  await saver.idle();
  if (newer && turn === showing) { location.reload(); return; }
  app.watch = calendar.watch = null;
  try {
    const screen = await screenFor(location.hash.slice(2));
    if (turn !== showing) return;
    const left = open?.item;
    open?.stop();
    // Whatever was typed last goes to its Google Doc after the note is closed.
    if (left && (!('item' in screen) || screen.item !== left)) void links.look(left, 0).catch(() => {});
    open = screen instanceof HTMLElement ? null : screen;
    root.replaceChildren(screen instanceof HTMLElement ? screen : screen.el);
    if (scrolled) root.querySelector('.items')?.scrollTo(0, scrolled);
    await open?.start();
    const was = shared;
    shared = null;
    if (was === 'here') void receiver.ask();
    else if (was) void choose('What was shared could not be kept. Share it again.', []);
  } catch {
    if (turn !== showing) return;
    root.replaceChildren(h('main', { class: 'sheet' },
      h('p', {}, 'Your notes could not be opened. Nothing has been deleted.'),
      h('button', { type: 'button', onclick: () => location.reload() }, 'Try again')));
  }
}

addEventListener('hashchange', () => void show());
addEventListener('beforeunload', (e) => { if (waiting > 0) e.preventDefault(); });

// Hiding the app may be the last chance to send for a while. Coming back is the time to fetch.
document.addEventListener('visibilitychange', () => { void sync.now(); lookAtCalendar(); });
const lookAtCalendar = () => { if (document.visibilityState === 'visible') void calendar.refresh(); };
setInterval(lookAtCalendar, 5 * 60_000);
addEventListener('online', () => { void sync.now(); lookAtCalendar(); finish(); });

void prepareOffline().then((ready) => { app.offlineReady = ready; });
void (navigator.storage?.persist?.() ?? Promise.resolve(false)).then((ok) => { app.persisted = ok; }, () => { app.persisted = false; });
// Test ink that cannot be read stays where it is, and is tried again next time.
void copyPhase0(store, app.phone).catch(() => 0).then(() => calendar.start())
  // Printed headings and typed words need the app's own fonts. Not waited for long.
  .then(() => Promise.race([Promise.all([measurer(), loadTextFonts().then(forgetWidths)]), new Promise((resolve) => setTimeout(resolve, 1500))])).then(() => show()).then(() => { void calendar.refresh(); return sync.start(); }).then(finish);

// Turns with the phone. Only an installed app may ask, and only some devices listen.
if (matchMedia('(display-mode: standalone)').matches) {
  const { orientation } = screen as { orientation?: { lock?(to: string): Promise<void> } };
  orientation?.lock?.('any').catch(() => {});
}
