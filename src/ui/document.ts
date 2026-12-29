import { behind } from '../ink/behind';
import { followWords, type Printed } from '../ink/follow';
import { Moon, Sun, CloudDownload, HardDriveDownload, ArrowDown, ArrowDownToLine, ArrowUp, BoxSelect, BringToFront, Camera, ChevronLeft, ChevronRight, ClipboardPaste, Cloud, CopyPlus, Ellipsis, Eraser, ExternalLink, FileText, Globe, Image, Lasso, Layers, Link2, Menu, MousePointer2, Paperclip, Plus, Expand, Redo2, Scan, Send, SendToBack, SlidersHorizontal, SquareArrowDown, SquareArrowUp, SquarePen, Trash2, Type, Undo2, X, type IconNode } from 'lucide';
import { inOrder, isInk, type Drawn } from '../ink/drawn';
import { Gestures } from '../ink/gestures';
import type { InkOptions, InkSurfaceEvents, PointedAt } from '../ink/InkSurface';
import { boxOnPage, toPage } from '../ink/place';
import { touches } from '../ink/pictures';
import { circled, lineAt, wordAround } from '../ink/select';
import { IDLE, View } from '../ink/View';
import { WebInkSurface } from '../ink/WebInkSurface';
import { trashedBy } from '../model/library';
import { bareHeight, bareWidth, itemOps, sizeOf, type PageSize } from '../model/make';
import type { Id, Item } from '../model/types';
import type { Touched } from '../store/idb';
import { isCard } from '../ink/cards';
import { capture } from './capture';
import { keepingOf, keepItems } from './keep';
import { offerNewer } from './newer';
import { night } from '../ink/dim';
import { setDim } from './dim';
import { askSpace } from './space';
import { openPlaced } from './cards';
import { askLink, choosePages, layOut, PHOTO, pickFile, placedCard, put, take, takeFromDrive, type Brought, type Card, type Got } from './bring';
import { assetOps, pagesFrom } from '../files/bring';
import { BOTH, lasting, linkProblem, linkToDoc } from './link';
import { sendAs } from './send';
import { pageSetup } from './setup';
import { overPages } from '../text/pages';
import { orderBetween } from '../model/order';
import { deviceSize, lastPaper, recall, remember, type App } from './context';
import { askName, choose } from './dialog';
import { button, h, icon, iconButton } from './dom';
import { eventDetails } from './event';
import { closeMenu, openMenu, type MenuEntry } from './menu';
import { pagesView, type PagesView } from './pages';
import { eraserPanel, Panel, penPanel, sheetPanel, type EraserKind } from './panels';
import { Selection } from './selection';
import { DocumentSession } from './session';
import { convert } from './convert';
import { Editor } from './editor';
import { askTags } from './tags';
import { tickBox } from '../text/layout';
import { brushOf, readSlots, saveSlots, slotName, TOOL_ICONS, type Slot } from './slots';
import { Strip } from './strip';
import { Toolbar, type Edge, type ToolItem } from './toolbar';

/** Point marks nothing: it chooses pictures and moves the page. */
type Mode = 'point' | 'a' | 'b' | 'eraser' | 'lasso' | 'type';
const CLASH = 'This paragraph changed on both devices. Both versions are kept.';
const DOUBLE_MS = 350, DOUBLE_NEAR = 24;
const LONGEST_PAGE = 20000;

/** Ink and pictures last cut or copied. Lasts until the app closes, so it can be pasted into another notebook. */
let clip: Drawn[] = [];

export interface DocumentScreen {
  readonly item: Id;
  el: HTMLElement;
  /** Call once it is on the page, because drawing needs its size. */
  start(): Promise<void>;
  /** Another device changed something that is already saved here. */
  arrived(touched: Touched): void;
  /** A file has come that pages here may be drawn on. */
  fileArrived(sha: string): void;
  /** A font some words use has come, so lines may break elsewhere. */
  fontsArrived(): void;
  /** The notes have just synced: a good moment to look at the Google Doc this one may be linked to. */
  synced(): void;
  /** Something from outside to put in this note: dropped, pasted or shared. */
  give(get: () => Promise<Got | null>): Promise<void>;
  /** Pastes ink copied in the app. */
  pasteInk(): void;
  stop(): void;
}

export async function documentScreen(app: App, item: Id, title: string, parent: Id | null, size: PageSize): Promise<DocumentScreen> {
  const { phone } = app;
  const session = await DocumentSession.open(app.store, (ops) => app.saver.save(ops), item, { ...size, paper: lastPaper() });
  session.index = Math.max(0, session.indexOf(recall<Id>(`page:${item}`, '')));

  const canvas = h('canvas', { class: 'paper' });
  const host = h('div', { class: 'page', role: 'img', 'aria-label': 'Page to write on' }, canvas);
  const stage = h('div', { class: 'stage' }, host);
  // The writing strip goes under the page, wherever the toolbar is.
  const desk = h('div', { class: 'desk' }, stage);
  const el = h('main', { class: 'document' });
  const view = new View(canvas);
  const panel = new Panel(el);

  const slots = readSlots(phone);
  // Always opens with a pen, never the eraser, so the first mark cannot rub anything out.
  let pen: 0 | 1 = recall<number>('slot', 1) === 0 ? 0 : 1;
  let mode: Mode = pen === 0 ? 'a' : 'b';
  let eraser: EraserKind = 'part';
  // On the phone a note opens for reading, so nothing is marked by accident. A new one opens for writing.
  let writing = !phone || session.isNew || app.fresh === item;
  app.fresh = null;
  let barOpen = phone ? writing : recall('bar', true);
  let edge = recall<Edge>('edge', phone ? 'bottom' : 'left');
  let shown: Id | null = null;
  // While a pen or eraser is down, nothing may change page: the mark would land on the wrong one.
  let busy = false;
  let selection: Selection | null = null;
  /** Select more is on: every tap and box adds to what is chosen, or takes away from it. */
  let gathering = false;
  /** Shift or Ctrl is down, which does the same for as long as it is held. */
  let keyHeld = false;
  /** One choice is being replaced by another, not given up. */
  let swapping = false;
  /** Adding goes by single lines, or by words, as the choice itself was made. */
  let byWord = true;
  const adding = () => selection !== null && (gathering || keyHeld);
  /** The next loop drawn is a part of the page to take a picture of. */
  let capturing = false;
  let editor: Editor | null = null;
  let strip: Strip | null = null;
  let pages: PagesView | null = null;
  let stopped = false;

  /** Pages another device changed, waiting for the pen to lift or a selection to be put down. */
  let incoming = new Set<Id>();
  let merging = false;
  async function takeIn(): Promise<void> {
    const free = () => !busy && !selection && !editor?.busy && !stopped;
    if (merging || incoming.size === 0 || !free()) return;
    merging = true;
    const touched = incoming;
    incoming = new Set();
    try {
      if (!(await session.merge(touched, () => app.saver.idle(), free))) for (const id of touched) incoming.add(id);
    } finally { merging = false; }
    refresh();
    if (incoming.size > 0) setTimeout(() => void takeIn(), 100);
  }

  /** For anything that changes the page or its ink from a button. */
  const act = (work: () => void) => () => { if (!busy) { selection?.close(); editor?.flush(); work(); } };

  // Marks

  let printed: { page: Id | null; words: readonly Printed[] } = { page: null, words: [] };

  const ink: InkSurfaceEvents = {
    penFound: () => remember('pen', true),
    ignored: () => say('Fingers are being ignored. To change that, open More, then Let fingers move the page.'),
    started() { busy = true; selection?.close(); },
    stroke(points, input) {
      busy = false;
      const brush = brushOf(slots[pen]);
      const along = brush.tool === 'highlighter' && printed.page === session.page.id && recall('follow-words', true) ? followWords(points, printed.words) : null;
      session.addStroke(along?.points ?? points, input, along ? { ...brush, size: along.size } : brush);
      refresh();
      void takeIn();
    },
    dropped() { busy = false; if (kept.length > 0) { select(kept); kept = []; } void takeIn(); },
    erase(x, y, first, reach) { session.erase(x, y, first, eraser === 'line' ? 'line' : 'part', reach); },
    eraseEnd() { busy = false; session.eraseEnd(); refresh(); void takeIn(); },
    eraseDropped() { busy = false; session.eraseDrop(); void takeIn(); },
    boxing(add) {
      kept = add || gathering ? [...(selection?.items ?? [])] : [];
      busy = true;
      closeMenu();
      swapping = true;
      selection?.close();
      swapping = false;
    },
    boxed(corners) {
      busy = false;
      const caught = new Set([...kept, ...circled(session.visible(), corners)]);
      kept = [];
      if (caught.size > 0) select([...caught]); else void takeIn();
    },
    pointed: (at, add) => tapped(at, add),
    menu: (at) => pageMenu(at),
    lasso(loop) {
      busy = false;
      if (capturing) { stopCapture(); void capture(app, session, title, loop).then((said) => { if (said && !stopped) say(said); if (!stopped) void takeIn(); }, () => { if (!stopped) say('The picture could not be made. Nothing was changed.'); }); return; }
      const caught = loop.length > 2 ? circled(session.visible(), loop) : [];
      if (mode === 'eraser') { session.remove(caught.filter(isInk)); refresh(); void takeIn(); return; }
      if (caught.length > 0) { select(caught); return; }
      void takeIn();
      const first = loop[0]!;
      if (!loop.every((p) => Math.hypot(p.x - first.x, p.y - first.y) * view.place.scale < 12)) return;
      const picture = pictureAt(first);
      if (picture) select([picture]); else if (clip.length > 0) void offerPaste(first);
    },
  };
  function startCapture(): void {
    closeEditor();
    closeStrip();
    capturing = true;
    refresh();
    say('Circle the part of the page to capture. To stop, choose any tool.');
  }
  function stopCapture(): void { capturing = false; refresh(); }
  /** The topmost picture at a spot on the page. */
  const pictureAt = (at: { x: number; y: number }) => inOrder(session.page, session.visible()).findLast((d) => touches(d, at));
  /** What was chosen before a box that adds to it. */
  let kept: Drawn[] = [];
  /** The line or picture at a spot. A line is easily missed, so it counts unless a picture hides it. */
  function thingAt(at: PointedAt): Drawn | null {
    const all = inOrder(session.page, session.visible()), line = lineAt(all, at, at.reach), over = all.findLast((d) => touches(d, at)) ?? null;
    return line && over ? (all.indexOf(over) > all.indexOf(line) ? over : line) : line ?? over;
  }
  let lastTap = { x: 0, y: 0, time: 0 };
  /** Two taps close together, wherever they were noticed. */
  function second({ x, y }: { x: number; y: number }): boolean {
    const now = performance.now(), twice = now - lastTap.time < DOUBLE_MS && Math.hypot(x - lastTap.x, y - lastTap.y) < DOUBLE_NEAR;
    lastTap = { x, y, time: now };
    return twice;
  }

  /** A tap with the pointer, a finger, or on what is already chosen. */
  function tapped(at: PointedAt, key = false): void {
    if (editor?.touched) return;
    const add = key || adding();
    const { scale } = view.place, twice = second(at.client), had = selection?.items ?? [], held = selection?.covers(at.client) === true;
    const box = session.layout()?.boxes.find((b) => at.y >= b.top && at.y < b.top + b.height);
    const tick = box?.block.style === 'checkbox' && !busy ? tickBox(box) : null, near = 16 / scale;
    const ticked = tick !== null && at.x > tick.x - near && at.x < box!.x && at.y > tick.y - near;
    const found = (mode === 'point' || adding()) && writing && !busy && !ticked ? thingAt(at) : null;
    if (found) {
      const on = had.some((d) => d.stroke.id === found.stroke.id);
      if (add) {
        // The second of two taps gives the rest of the word whatever the first gave its line.
        const rest = twice && isInk(found);
        if (rest && byWord) return;
        const group = isInk(found) && (rest || byWord) ? wordAround(session.visible(), found) : [found], ids = new Set(group.map((d) => d.stroke.id));
        const others = had.filter((d) => !ids.has(d.stroke.id)), next = on === rest ? [...others, ...group] : others;
        if (rest) byWord = true;
        if (next.length > 0) select(next, byWord); else selection?.close();
      } else if (twice && isInk(found)) select(wordAround(session.visible(), found));
      else if (twice && isCard(found.picture)) { lastTap.time = 0; void openThing(found); }
      else if (!on || had.length > 1) select([found], !isInk(found));
      return;
    }
    if (selection) { if (!held && !add) selection.close(); return; }
    // While reading there is nothing to choose, so one tap opens a card.
    const card = phone && !writing && !busy ? thingAt(at) : null;
    if (card && isCard(card.picture)) { lastTap.time = 0; void openThing(card); return; }
    const spot = () => { const b = stage.getBoundingClientRect(); return { x: at.client.x - b.left, y: at.client.y - b.top }; };
    if (mode === 'type' && writing) { openEditor(spot()); return; }
    if (ticked) { lastTap.time = 0; session.toggleTick(box!.id); return; }
    // The first tap may have shown or hidden the bar. Typing shows it either way.
    if (twice && box && !busy) { useMode('type'); openEditor(spot()); return; }
    if (phone && !writing) { barOpen = !barOpen; refresh(); }
  }

  /** The menu of a right click, or of holding still with the pointer. */
  function pageMenu(at: PointedAt): void {
    if (busy || !writing || !shown) return;
    panel.close();
    if (!selection?.covers(at.client)) {
      const found = thingAt(at);
      if (found) select([found]); else selection?.close();
    }
    const pasting: MenuEntry = { label: 'Paste', run: act(() => paste(at)), node: ClipboardPaste, keys: 'Ctrl+V', off: clip.length === 0 };
    const chosen = selection;
    if (chosen) {
      const [only] = chosen.items, one = chosen.items.length === 1 && isInk(only!) ? only! : null;
      const word = one && wordAround(session.visible(), one);
      chosen.quiet = true;
      openMenu(at.client, 'Selected', chosen.entries(at.client, [pasting], word && word.length > 1 ? () => select(word) : null), () => { if (selection === chosen) chosen.quiet = false; });
      return;
    }
    openMenu(at.client, 'Page', [
      pasting,
      { label: 'Select all', run: selectAll, node: BoxSelect, keys: 'Ctrl+A', off: session.visible().length === 0 },
      { label: 'Insert photo or file', run: () => void insert(), node: Paperclip },
      { label: 'Capture part of the page', run: startCapture, node: Scan },
      'line',
      { label: 'Undo', run: () => void step('undo'), node: Undo2, off: !session.canUndo },
      { label: 'Redo', run: () => void step('redo'), node: Redo2, off: !session.canRedo },
      'line',
      { label: 'Page setup', run: () => void setup(), node: SlidersHorizontal },
      { label: 'Add space', run: () => void space(), node: Expand },
      { label: 'New page', run: act(() => session.addPage()), node: Plus },
      { label: 'Duplicate page', run: act(() => void session.duplicatePages(new Set([session.page.id]))), node: CopyPlus },
      { label: 'Delete page', run: act(deletePage), node: Trash2, off: session.pages.length < 2 },
    ]);
  }

  function arrangeMenu(at: { x: number; y: number }): void {
    const chosen = selection;
    if (!chosen || busy) return;
    chosen.quiet = true;
    openMenu(at, 'Arrange', [
      { label: 'Bring to front', run: () => chosen.arrange('front'), node: BringToFront, keys: 'Ctrl+Shift+]' },
      { label: 'Bring forward', run: () => chosen.arrange('forward'), node: ArrowUp, keys: 'Ctrl+]' },
      { label: 'Send backward', run: () => chosen.arrange('backward'), node: ArrowDown, keys: 'Ctrl+[' },
      { label: 'Send to back', run: () => chosen.arrange('back'), node: SendToBack, keys: 'Ctrl+Shift+[' },
      'line',
      { label: 'Select item above', run: () => selectNext('above'), node: SquareArrowUp, keys: 'Alt+]' },
      { label: 'Select item below', run: () => selectNext('below'), node: SquareArrowDown, keys: 'Alt+[' },
    ], () => { if (selection === chosen) chosen.quiet = false; });
  }

  /** Steps through things that lie over each other, such as one hidden under another. */
  function selectNext(way: 'above' | 'below'): void {
    const next = selection && session.nextTo(selection.items, way);
    if (next) select([next], false);
    else if (selection) say(`Nothing that touches it is ${way === 'above' ? 'in front of' : 'behind'} it.`);
  }

  function selectAll(): void {
    const all = session.visible();
    if (busy || all.length === 0) return;
    useMode('point');
    select(all);
  }

  /** Lines, margin, size and which way up, for this page or all of them. */
  async function setup(): Promise<void> {
    if (busy) return;
    selection?.close();
    closeEditor();
    panel.close();
    const said = await pageSetup(session, null);
    if (said) say(said);
  }

  async function space(): Promise<void> {
    if (busy) return;
    selection?.close();
    closeEditor();
    panel.close();
    const said = await askSpace(session);
    if (said && !stopped) say(said);
  }

  function deletePage(): void {
    if (session.pages.length < 2) { say('A note keeps at least one page. To delete the note, use its menu in My files.'); return; }
    session.removePages(new Set([session.page.id]));
    say('Page deleted. Undo brings it back.');
  }

  let before = view.hold();
  const gestures = new Gestures({
    begin() { before = view.hold(); },
    takeBack() { view.putBack(before); moved(); },
    move(dx, dy) { view.moveBy(dx, dy); moved(); },
    zoom(factor, x, y) { view.zoomBy(factor, x, y); moved(); },
    // Words are typed on a straight page.
    turn(angle, x, y) { if (editor) return; view.turnBy(angle, x, y); moved(); },
    loosen: () => view.loosen(),
    end() { view.settle(); moved(); },
    tap(x, y) { const b = stage.getBoundingClientRect(); tapped(spotAt({ x: x + b.left, y: y + b.top }, true)); },
    undo: () => void step('undo'),
    redo: () => void step('redo'),
    swipe(direction) {
      if (busy) return;
      // It may have been pulled sideways a little on the way.
      if (view.isFree) { view.resetZoom(); moved(); }
      if (direction === 'previous') { if (session.index > 0) void showPage(session.index - 1); return; }
      if (session.index + 1 < session.pages.length) void showPage(session.index + 1);
      else void offerPage();
    },
    drawer: () => void recent(),
    scrubber: () => scrub(),
    canMove: (dx) => view.canMove(dx),
  }, () => ({ width: stage.clientWidth, height: stage.clientHeight }));
  const surface = new WebInkSurface(host, ink, gestures, brushOf(slots[pen]));
  surface.penKnown = recall('pen', false);
  // Two fingers are a pinch wherever they land, also with one or both on something chosen.
  stage.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' || !selection) return;
    const first = selection.release(), on = (e.target as Element).closest('.selection');
    if (!first && !(on && surface.touched)) return;
    e.stopPropagation();
    surface.join(e, first);
  }, { capture: true });

  const spotAt = (client: { x: number; y: number }, finger = false): PointedAt => {
    const box = stage.getBoundingClientRect();
    return { ...toPage(view.place, { x: client.x - box.left, y: client.y - box.top }), reach: (finger ? 18 : 10) / view.place.scale, client };
  };

  function gather(on: boolean): void {
    gathering = on;
    refresh();
    if (on) say('Tap things to add them or take them out. Tap Select more again when done.');
  }

  function select(caught: Drawn[], words = true): void {
    swapping = true;
    selection?.close();
    swapping = false;
    byWord = words;
    selection = new Selection({ phone,
      stage, view, session, moved, say,
      copy(list) {
        clip = [...list];
        // So that Ctrl+V means this, and not a picture copied somewhere else before it.
        void navigator.clipboard?.writeText('Handwriting').catch(() => {});
      },
      tapped: (at, add, finger) => { if (mode === 'point') tapped(spotAt(at, finger), add); },
      menu: (at) => pageMenu(spotAt(at)), arrange: arrangeMenu, open: (d) => void openThing(d),
      convert: (list) => void toText(list),
      gather: () => gather(!gathering),
      closed: () => { selection = null; if (!swapping) gathering = false; refresh(); if (!swapping) void takeIn(); },
    }, caught);
    refresh();
  }

  // Typing

  /** While they are being typed, the words are drawn by the editor and not by the page. */
  const words = () => (editor ? null : session.layout());

  function openEditor(at?: { x: number; y: number }): void {
    if (busy || !shown || session.page.id !== shown) return;
    selection?.close();
    const box = stage.getBoundingClientRect(), spot = at && { x: at.x + box.left, y: at.y + box.top };
    if (!editor) {
      if (view.place.angle !== 0) { view.straighten(); moved(); }
      closeStrip();
      editor = new Editor({
        stage, desk, view, session, gestures, phone, say, moved, close: () => { closeEditor(); useMode(pen === 0 ? 'a' : 'b'); }, saved: () => { refresh(); void takeIn(); },
        undo: () => void step('undo'), redo: () => void step('redo'),
      });
      view.update(session.page, null);
    }
    editor.focus(spot);
  }

  function closeEditor(): void {
    if (!editor) return;
    editor.stop();
    editor = null;
    if (session.page.id === shown) view.update(session.page, session.layout());
    void takeIn();
  }

  function tapType(): void {
    if (busy) return;
    panel.close();
    if (mode === 'type' && writing && editor) { closeEditor(); refresh(); return; }
    useMode('type');
    openEditor();
  }

  /** Reads handwriting: some that was circled, or the whole page. */
  async function toText(caught?: Drawn[]): Promise<void> {
    const page = session.page;
    selection?.close();
    await convert({ app, session, page, ink: caught ?? session.visible().filter(isInk), whole: !caught, say });
    refresh();
  }

  // What is on screen

  const zoomed = h('button', { type: 'button', class: 'zoom', title: 'Back to 100%', onclick: () => { view.resetZoom(); moved(); } });
  const whole = button('Full page', () => { view.showWhole(); moved(); });
  const turned = h('button', { type: 'button', title: 'Straighten', onclick: () => { view.straighten(); moved(); } });
  const zooms = h('div', { class: 'zooms' }, whole, turned, zoomed);
  const longer = button('Make page longer', act(() => lengthen()), ArrowDownToLine);
  longer.classList.add('longer');
  const note = h('div', { class: 'note', role: 'status', hidden: true });
  stage.append(longer, zooms, note);

  let noteTimer = 0;
  function say(text: string): void {
    clearTimeout(noteTimer);
    note.textContent = text;
    note.hidden = false;
    noteTimer = window.setTimeout(() => { note.hidden = true; }, 4000);
  }

  /** Everything laid over the page follows it here. */
  function moved(): void {
    const { page } = session, { place } = view;
    surface.setView({ ...place, width: page.width, height: page.height });
    selection?.place();
    editor?.place();
    strip?.place();
    const foot = place.y + page.height * place.scale;
    longer.hidden = place.angle !== 0 || !writing || page.height >= LONGEST_PAGE || foot > stage.clientHeight - 20;
    longer.style.top = `${foot + 8}px`;
    zooms.hidden = !view.isFree && Math.abs(view.zoom - 1) < 0.01;
    const degrees = Math.round((place.angle * 180) / Math.PI);
    turned.hidden = place.angle === 0;
    turned.textContent = `${degrees}°`;
    turned.setAttribute('aria-label', `Turned ${degrees} degrees, straighten`);
    whole.hidden = view.isWhole;
    zoomed.textContent = `${Math.round(view.zoom * 100)}%`;
    zoomed.setAttribute('aria-label', `Zoom ${zoomed.textContent}, reset`);
  }

  function quarter(way: 1 | -1): void {
    closeEditor();
    view.turnBy((way * Math.PI) / 2, stage.clientWidth / 2, stage.clientHeight / 2);
    view.settle();
    moved();
  }

  /** A phone on its side has little height to spare, so the toolbar goes down the side. */
  const side = (): Edge => (phone && (edge === 'top' || edge === 'bottom') && innerWidth > innerHeight && screen.orientation.type.startsWith('landscape') ? 'left' : edge);

  // The wheel moves the page. With Ctrl, or a pinch on a trackpad, it zooms.
  let wheelTimer = 0;
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (!shown || busy) return;
    const step = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? stage.clientHeight : 1, box = stage.getBoundingClientRect();
    if (e.ctrlKey) view.zoomBy(Math.exp(-Math.max(-60, Math.min(60, e.deltaY * step)) / 200), e.clientX - box.left, e.clientY - box.top);
    else view.moveBy(-(e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * step, e.shiftKey && !e.deltaX ? 0 : -e.deltaY * step);
    moved();
    clearTimeout(wheelTimer);
    if (e.ctrlKey) wheelTimer = window.setTimeout(() => { if (!stopped) { view.settle(); moved(); } }, 200);
  }, { passive: false });

  const observer = new ResizeObserver(() => {
    if (el.dataset['edge'] !== side()) refresh();
    if (!shown || stage.clientWidth === 0) return;
    view.resize(stage.clientWidth, stage.clientHeight);
    moved();
    editor?.resized();
  });

  /** Read ahead of time, because a line must be saved the moment the pen lifts. */
  async function readPrinted(): Promise<void> {
    const { page } = session;
    if (!page.background || printed.page === page.id || !slots.some((s) => s.tool === 'highlighter')) return;
    const words = await behind.words(page);
    if (page.id === session.page.id) printed = { page: page.id, words };
  }

  let turning = 0;
  async function showPage(index: number): Promise<void> {
    const turn = ++turning;
    selection?.close();
    closeEditor();
    // No pen marks while a page loads: they would land on the wrong one.
    host.inert = true;
    if (strip) strip.el.inert = true;
    const list = await session.ink(session.pages[index]!);
    if (turn !== turning) return;
    session.index = index;
    shown = session.page.id;
    view.resize(stage.clientWidth, stage.clientHeight);
    view.show(session.page, list, session.layout());
    strip?.show(session.page, list, session.layout());
    if (session.text().some((b) => b.conflictWith)) say(CLASH);
    moved();
    host.inert = false;
    if (strip) strip.el.inert = false;
    remember(`page:${item}`, shown);
    refresh();
    pages?.draw();
    void readPrinted();
    // Ready before they are asked for, so a turn is instant.
    for (const near of [session.pages[index + 1], session.pages[index - 1]]) {
      if (near) requestIdleCallback(() => { if (turn === turning) void session.ink(near).then((list) => { if (turn === turning) view.prepare(near, list, session.layout(near)); }); }, IDLE);
    }
  }

  session.events = {
    ink(remove, add) { view.change(remove, add); strip?.change(remove, add); },
    pages() {
      if (session.page.id !== shown) { void showPage(session.index); return; }
      editor?.refresh();
      view.update(session.page, words());
      strip?.update(session.page, session.layout());
      moved();
      refresh();
      pages?.draw();
    },
  };

  async function step(direction: 'undo' | 'redo'): Promise<void> {
    if (busy) return;
    selection?.close();
    editor?.flush();
    const page = session.stepPage(direction);
    if (page >= 0 && page !== session.index) await showPage(page);
    session[direction]();
    refresh();
    // What a step puts back may since have been changed on the other device. Storage has the answer.
    if (session.merged) { incoming.add('*'); void takeIn(); }
  }

  // Tools

  function useMode(next: Mode): void {
    selection?.close();
    capturing = false;
    if (next !== 'type') closeEditor();
    mode = next;
    if (next === 'a' || next === 'b') {
      pen = next === 'a' ? 0 : 1;
      remember('slot', pen);
    }
    writing = true;
    refresh();
  }

  function setSlot(slot: Slot): void {
    slots[pen] = slot;
    saveSlots(slots);
    void readPrinted();
    refresh();
    panel.redraw();
  }

  function tapPen(which: 'a' | 'b'): void {
    if (busy) return;
    if (mode !== which || !writing) { panel.close(); useMode(which); return; }
    panel.toggle(tools[which], 'Pen', () => penPanel(slots[pen], phone, view.place.scale, setSlot, (slot) => { slots[pen] = slot; saveSlots(slots); }));
  }

  function tapEraser(): void {
    if (busy) return;
    if (mode !== 'eraser' || !writing) { panel.close(); useMode('eraser'); return; }
    panel.toggle(tools.eraser, 'Eraser', () => eraserPanel(eraser, (kind) => { eraser = kind; panel.close(); refresh(); },
      () => { panel.close(); session.remove(session.visible().filter(isInk)); refresh(); }));
  }

  /** The phone's Read and Write. */
  function toggleWriting(): void {
    if (busy) return;
    selection?.close();
    closeEditor();
    panel.close();
    writing = !writing;
    capturing = false;
    barOpen = writing;
    if (!writing) closeStrip();
    refresh();
  }

  function nextPage(): void {
    if (session.index + 1 === session.pages.length) session.addPage();
    else void showPage(session.index + 1);
  }

  function lengthen(): void {
    const { page } = session;
    session.setPage('height', Math.min(LONGEST_PAGE, page.height + Math.round((sizeOf(page) ?? deviceSize(phone)).height / 2)));
  }

  async function offerPage(): Promise<void> {
    if (await choose('This is the last page', [{ label: 'New page', value: true, node: Plus }])) act(() => session.addPage())();
  }

  async function offerPaste(at: { x: number; y: number }): Promise<void> {
    if (await choose('Paste', [{ label: 'Paste here', value: true }])) paste(at);
  }

  function paste(at?: { x: number; y: number }): void {
    const x0 = Math.min(...clip.map((d) => d.bounds.x0)), y0 = Math.min(...clip.map((d) => d.bounds.y0));
    const seen = boxOnPage(view.place, { x0: 0, y0: 0, x1: stage.clientWidth, y1: stage.clientHeight });
    const to = at ?? { x: Math.max(0, seen.x0) + 80, y: Math.max(0, seen.y0) + 80 };
    select(session.paste(clip, to.x - x0, to.y - y0));
    refresh();
  }

  async function recent(): Promise<void> {
    const notes = (await app.store.items()).filter((i, _, all) => i.kind !== 'folder' && i.id !== item && !trashedBy(i, new Map(all.map((x) => [x.id, x]))))
      .sort((a, b) => Number(b.favourite) - Number(a.favourite) || b.changedAt - a.changedAt).slice(0, 12);
    if (notes.length === 0) { say('There are no other notes yet.'); return; }
    const to = await choose<Id>('Recent notes', notes.map((i) => ({ label: i.favourite ? `${i.title} (favourite)` : i.title, value: i.id })));
    if (to && !busy) app.go(`item/${to}`);
  }

  function scrub(): void {
    if (session.pages.length < 2) { say('This note has one page.'); return; }
    panel.toggle(anchor(tools.count), 'Go to page', () => {
      const text = (n: number) => `Page ${n} of ${session.pages.length}`;
      const where = h('output', {}, text(session.index + 1));
      const range = h('input', {
        type: 'range', min: '1', max: String(session.pages.length), value: String(session.index + 1), 'aria-label': 'Page',
        oninput: () => { where.textContent = text(range.valueAsNumber); if (!busy) void showPage(range.valueAsNumber - 1); },
      });
      return [h('div', { class: 'scrubber' }, where, range)];
    });
  }

  /** Where this page came from, if that can still be opened: a web page, or a file in Drive. */
  async function original(): Promise<string | null> {
    const file = session.page.background?.file, origin = file && (await app.store.assets()).find((a) => a.id === file)?.value?.origin;
    if (!origin || !origin.ref) return null;
    return origin.kind === 'web' && /^https?:/i.test(origin.ref) ? origin.ref : origin.kind === 'drive' ? `https://drive.google.com/open?id=${encodeURIComponent(origin.ref)}` : null;
  }

  async function insert(): Promise<void> {
    if (busy) return;
    selection?.close();
    editor?.flush();
    panel.close();
    const what = await choose<'photo' | 'camera' | 'file' | 'drive' | 'web'>('Insert', [
      { label: 'Photo', value: 'photo', node: Image },
      ...(phone ? [{ label: 'Take a photo', value: 'camera' as const, node: Camera }] : []),
      { label: 'File', value: 'file', node: FileText, note: 'PDF, Word or any other' },
      { label: 'From Google Drive', value: 'drive', node: Cloud },
      { label: 'Web page', value: 'web', node: Globe },
    ]);
    if (!what) return;
    const file = what === 'drive' || what === 'web' ? null : await pickFile(what === 'file' ? '' : PHOTO, what === 'camera');
    const got = what === 'web' ? await askLink(app) : what === 'drive' ? await takeFromDrive(app) : file && (await take(app, file, { kind: what === 'camera' ? 'camera' : 'device', fetchedAt: Date.now() }));
    if (got && !stopped) await add(got);
    void app.files.run();
  }

  async function add(got: Got): Promise<void> {
    if ('pages' in got) return bring(got.pages);
    if ('card' in got) { putCard(got.card); return; }
    const where = await choose<'before' | 'after'>('Where should the words go?', [{ label: 'New pages, after this one', value: 'after' }, { label: 'New pages, before this one', value: 'before' }]);
    if (!where || stopped) return;
    const { page } = session, made = overPages(item, { width: bareWidth(page), height: sizeOf(page)?.height ?? bareHeight(page), paper: page.background ? 'plain' : page.paper, ...(page.textWidth ? { textWidth: page.textWidth } : {}) }, got.words);
    session.insertPages((after, before) => { let order = after; return made.map((m) => ({ ...m.page, order: (order = orderBetween(order, before)) })); }, where === 'before', made.flatMap((m) => m.blocks));
    if (got.note) say(got.note);
  }

  /** The part of the page in view. */
  function inView() {
    const { page } = session, seen = boxOnPage(view.place, { x0: 0, y0: 0, x1: stage.clientWidth, y1: stage.clientHeight });
    return { x0: Math.max(0, seen.x0), y0: Math.max(0, seen.y0), x1: Math.min(page.width, seen.x1), y1: Math.min(page.height, seen.y1) };
  }

  function putCard(card: Card): void {
    if (card.asset) app.saver.save([{ t: 'asset.put', a: card.asset }]);
    const o = placedCard(card, session.page), seen = inView();
    useMode('point');
    select(session.place([{ ...o, x: Math.max(0, (seen.x0 + seen.x1 - o.w) / 2), y: (seen.y0 + seen.y1 - o.h) / 2 }]));
    refresh();
    say(card.only ? `${card.title} cannot be drawn on, so it is a small card. Double tap it to open it.` : 'Drag to move. Double tap to open it.');
  }

  async function openThing(d: Drawn): Promise<void> {
    if (!d.picture || busy) return;
    const said = await openPlaced(app, d.picture, (id) => { const at = session.indexOf(id); if (at >= 0) void showPage(at); return at >= 0; });
    if (said && !stopped) say(said);
  }

  async function bring(brought: Brought): Promise<void> {
    const numbers = await choosePages(app, brought);
    const where = numbers && !stopped && (await put(brought, numbers));
    if (!numbers || !where || stopped) return;
    if (where === 'card') { const asset = brought.from ?? brought.asset; putCard({ title: asset.name, asset }); return; }
    app.saver.save(assetOps(brought));
    if (where !== 'here') { session.insertPages((after, before) => pagesFrom(brought, session.item, numbers, after, before), where === 'before'); return; }
    const pictures = layOut(brought, numbers, inView());
    // With the pointer, a tap beside the picture lets go of it and marks nothing.
    useMode('point');
    select(session.place(pictures));
    refresh();
    say('Drag to move, pull a corner to resize. Tap beside it when done.');
  }

  async function send(): Promise<void> {
    if (busy) return;
    editor?.flush();
    async function* each() { for (const page of session.pages) { const { ink, text } = await session.glance(page); yield { page, ink: [...ink], text }; } }
    const said = await sendAs(app, title, each);
    if (said) say(said);
  }

  function openPages(): void {
    if (pages) return;
    panel.close();
    pages = pagesView(app, session, parent, (index) => {
      pages?.stop();
      pages?.el.remove();
      pages = null;
      bar.el.inert = desk.inert = false;
      if (index !== session.index) void showPage(index);
    }, () => void step('undo'));
    el.append(pages.el);
    bar.el.inert = desk.inert = true;
    pages.draw();
  }

  function openStrip(): void {
    if (strip) return;
    closeEditor();
    if (mode === 'type' || mode === 'point') mode = pen === 0 ? 'a' : 'b';
    writing = true;
    strip = new Strip(view, ink, brushOf(slots[pen]), () => void step('undo'), () => void step('redo'), moved, closeStrip);
    stage.append(strip.marker);
    desk.append(strip.el);
    const { page } = session;
    void session.ink(page).then((list) => { if (session.page === page) strip?.show(page, list, session.layout()); refresh(); });
  }
  function closeStrip(): void {
    strip?.stop();
    strip = null;
  }

  async function rename(): Promise<void> {
    const next = await askName('Rename', title, 'Rename');
    if (next === null || next === title) return;
    title = next;
    app.saver.save(itemOps(item, { title }));
    refresh();
  }

  async function link(): Promise<void> {
    const words = await linkToDoc(app, item, title);
    if (words && !stopped) say(words);
  }
  let told: string | null = null;
  function lookAtDoc(): void {
    // Words come in when nobody is typing. Until then there is no point in fetching them.
    if (editor?.busy || busy) return;
    app.links.look(item).then((done) => {
      if (!done) return;
      told = null;
      if (done.both > 0 && !stopped) say(BOTH);
    }, (error) => {
      const words = linkProblem(error);
      // Said once, and not every minute.
      if (lasting(error) && !stopped && told !== words) { told = words; say(words); }
    });
  }

  async function details(): Promise<Item | undefined> { return (await app.store.items()).find((i) => i.id === item); }
  async function tag(): Promise<void> {
    await app.saver.idle();
    const all = await app.store.items(), tags = await askTags(all.filter((i) => i.id === item), all);
    if (tags) app.saver.save(itemOps(item, { tags: tags(all.find((i) => i.id === item)?.tags ?? []) }));
  }

  async function moveBar(): Promise<void> {
    const to = await choose<Edge>('Move toolbar to', [
      { label: 'Left', value: 'left' }, { label: 'Right', value: 'right' }, { label: 'Top', value: 'top' }, { label: 'Bottom', value: 'bottom' },
    ]);
    if (!to) return;
    edge = to;
    remember('edge', edge);
    refresh();
  }

  /** For finding out why a pinch went wrong. It says where fingers were, and nothing about the note. */
  async function touchReport(): Promise<void> {
    const about = `Plainpage ${__BUILD__}, ${innerWidth}x${innerHeight} at ${devicePixelRatio}, ${phone ? 'phone' : 'computer'}, ${mode}, ${writing ? 'write' : 'read'}${recall('still', false) ? ', fingers ignored' : ''}`;
    try { await navigator.clipboard.writeText(`${about}\n${surface.report}`); say('Copied. It says where fingers touched, and nothing about the note. Paste it to whoever is helping.'); } catch { say('This browser would not copy it.'); }
  }

  async function linkedEvent(): Promise<void> {
    const { calendar, id } = session.page.event!, event = app.calendar.events.find((e) => e.id === id && e.calendar === calendar);
    if (event) await eventDetails(app, event, true);
    else await choose('This event is not among those held on this device. It may be too old, removed, or in a calendar that is not shown.', []);
  }

  async function more(): Promise<void> {
    panel.close();
    editor?.flush();
    await app.saver.idle();
    const about = await details(), favourite = about?.favourite === true, source = await original(), keeping = await keepingOf(app), kept = keeping.kept(item);
    const options: { label: string; value: () => void; node?: IconNode }[] = [
      ...bar.folded.filter((i) => !(i.el as HTMLButtonElement).disabled).map((i) => ({ label: i.el === tools.write ? tools.write.title : i.name, value: i.run })),
      ...(clip.length > 0 ? [{ label: 'Paste', value: () => paste() }] : []),
      { label: 'New page', value: () => session.addPage(), node: Plus },
      ...(session.pages.length > 1 ? [{ label: 'Delete page', value: deletePage, node: Trash2 }] : []),
      { label: 'Page setup', value: () => void setup(), node: SlidersHorizontal },
      { label: 'Add space', value: () => void space(), node: Expand },
      ...(source ? [{ label: 'Open original', value: () => { window.open(source, '_blank', 'noopener,noreferrer'); }, node: ExternalLink }] : []),
      ...(keeping.files.has(item) ? [{ label: kept ? 'Do not keep on this device' : 'Keep on this device', value: () => void keepItems(app, [item], !kept, say).then((said) => { if (!stopped) say(said); }), node: kept ? CloudDownload : HardDriveDownload }] : []),
      { label: 'Capture part of the page', value: startCapture, node: Scan },
      { label: 'Go to page', value: scrub },
      ...(phone ? [{ label: strip ? 'Close writing strip' : 'Writing strip', value: strip ? closeStrip : openStrip }] : []),
      ...(view.isWhole ? [] : [{ label: 'Full page', value: () => { view.showWhole(); moved(); } }]),
      { label: 'Turn page left', value: () => quarter(-1) },
      { label: 'Turn page right', value: () => quarter(1) },
      { label: 'Make page longer', value: lengthen },
      { label: 'Recent notes', value: () => void recent() },
      ...(session.page.event ? [{ label: 'Event', value: () => void linkedEvent() }] : []),
      { label: 'Convert to text', value: () => void toText() },
      { label: about?.doc ? 'Linked Google Doc' : 'Link to a Google Doc', value: () => void link(), node: Link2 },
      { label: 'Rename', value: () => void rename() },
      { label: 'Tags', value: () => void tag() },
      { label: favourite ? 'Remove from favourites' : 'Add to favourites', value: () => app.saver.save(itemOps(item, { favourite: !favourite })) },
      ...(phone ? [] : [{ label: recall('still', false) ? 'Let fingers move the page' : 'Ignore fingers while writing', value: () => { remember('still', !recall('still', false)); refresh(); say(recall('still', false) ? 'Fingers and your hand now do nothing while a pen or eraser is chosen. With the Pointer, fingers still move the page.' : 'Fingers move the page again.'); } }]),
      { label: night.on ? 'Bright page' : 'Dim page', value: () => { setDim(!night.on); view.redraw(); strip?.redraw(); }, node: night.on ? Sun : Moon },
      { label: 'Copy a touch report', value: () => void touchReport() },
      { label: 'Move toolbar', value: () => void moveBar() },
      { label: 'Hide toolbar', value: () => { closeStrip(); barOpen = false; if (!phone) remember('bar', false); refresh(); } },
    ];
    const run = await choose('More', options);
    if (run) act(run)();
  }

  const tools = {
    close: iconButton(X, 'Close', act(() => app.go(parent ? `folder/${parent}` : ''))),
    write: iconButton(SquarePen, 'Write', toggleWriting),
    point: iconButton(MousePointer2, 'Pointer', () => { if (!busy) { panel.close(); useMode('point'); } }),
    a: iconButton(TOOL_ICONS.fineliner, 'Pen A', () => tapPen('a')),
    b: iconButton(TOOL_ICONS.ballpoint, 'Pen B', () => tapPen('b')),
    eraser: iconButton(Eraser, 'Eraser', tapEraser),
    lasso: iconButton(Lasso, 'Lasso', () => { if (!busy) { panel.close(); useMode('lasso'); } }),
    type: iconButton(Type, 'Type', tapType),
    insert: iconButton(Paperclip, 'Insert', () => void insert()),
    send: iconButton(Send, 'Send', () => void send()),
    undo: iconButton(Undo2, 'Undo', () => void step('undo')),
    redo: iconButton(Redo2, 'Redo', () => void step('redo')),
    back: iconButton(ChevronLeft, 'Previous page', act(() => void showPage(session.index - 1))),
    count: h('button', { type: 'button', class: 'icon count', onclick: act(openPages) }),
    forward: iconButton(ChevronRight, 'Next page', act(nextPage)),
    sheet: iconButton(Layers, 'Layers and paper', () => { if (!busy) panel.toggle(anchor(tools.sheet), 'Layers and paper', () => sheetPanel(session, () => { panel.close(); void setup(); })); }),
    more: iconButton(Ellipsis, 'More', () => { if (!busy) void more(); }),
  };
  const entry = (b: HTMLElement, name: string, fold?: number): ToolItem => ({ el: b, name, run: () => b.click(), ...(fold === undefined ? {} : { fold }) });
  const bar = new Toolbar([
    entry(tools.close, 'Close'),
    ...(phone ? [entry(tools.write, 'Write', 6)] : []),
    entry(tools.point, 'Pointer'), entry(tools.a, 'Pen A'), entry(tools.b, 'Pen B'), entry(tools.eraser, 'Eraser'), entry(tools.lasso, 'Lasso', 9), entry(tools.type, 'Type'), entry(tools.insert, 'Insert', 4.5), entry(tools.undo, 'Undo'),
    entry(tools.redo, 'Redo', 5), entry(tools.back, 'Previous page', 1), entry(tools.count, 'Pages', 4),
    entry(tools.forward, 'Next page', 2), entry(tools.sheet, 'Layers and paper', 3), entry(tools.send, 'Send', 0), entry(tools.more, 'More'),
  ]);
  // Closed, the bar leaves this. On the phone it is the pen button, which goes straight to writing.
  const opener = h('button', { type: 'button', class: 'icon opener', onclick: () => {
    if (phone && !writing) { toggleWriting(); return; }
    barOpen = true;
    if (!phone) remember('bar', true);
    refresh();
  } });

  /** A panel opens from its own button, or from whatever stands in for it. */
  const anchor = (b: HTMLElement) => [b, tools.more].find((x) => x.offsetParent) ?? opener;

  const press = (b: HTMLElement, on: boolean) => b.setAttribute('aria-pressed', String(on));
  const label = (b: HTMLElement, name: string) => { b.title = name; b.setAttribute('aria-label', name); };

  function refresh(): void {
    const options: InkOptions = {
      mode: capturing ? 'lasso' : mode === 'eraser' ? (eraser === 'circle' ? 'lasso' : 'erase') : mode === 'lasso' ? 'lasso' : 'draw',
      fingerDraws: phone, reading: !capturing && (!writing || mode === 'type' || mode === 'point' || adding()), pointing: !capturing && writing && (mode === 'point' || adding()), still: !phone && recall('still', false),
    };
    if (selection) { selection.adding = adding(); selection.gathering = gathering; }
    for (const s of [surface, strip]) {
      s?.setOptions(options);
      s?.setBrush(brushOf(slots[pen]));
    }
    for (const [i, name] of (['a', 'b'] as const).entries()) {
      const slot = slots[i as 0 | 1], b = tools[name];
      press(b, writing && mode === name);
      if (b.dataset['tool'] !== slot.tool) { b.replaceChildren(icon(TOOL_ICONS[slot.tool])); b.dataset['tool'] = slot.tool; }
      label(b, `Pen ${name.toUpperCase()}: ${slotName(slot)}`);
    }
    press(tools.write, writing);
    label(tools.write, writing ? 'Stop writing' : 'Write');
    press(tools.point, writing && mode === 'point');
    press(tools.eraser, writing && mode === 'eraser');
    press(tools.lasso, writing && mode === 'lasso');
    press(tools.type, writing && mode === 'type');
    tools.undo.disabled = !session.canUndo;
    tools.redo.disabled = !session.canRedo;
    tools.back.disabled = session.index === 0;
    tools.count.textContent = `${session.index + 1}/${session.pages.length}`;
    tools.count.setAttribute('aria-label', `Page ${session.index + 1} of ${session.pages.length}. Show all pages`);
    const atEnd = session.index === session.pages.length - 1;
    if (tools.forward.title !== (atEnd ? 'New page' : 'Next page')) {
      tools.forward.replaceChildren(icon(atEnd ? Plus : ChevronRight));
      label(tools.forward, atEnd ? 'New page' : 'Next page');
    }
    label(tools.close, `Close ${title}`);
    el.dataset['edge'] = side();
    bar.el.hidden = !barOpen;
    opener.hidden = barOpen;
    opener.replaceChildren(icon(phone && !writing ? SquarePen : Menu));
    label(opener, phone && !writing ? 'Write' : 'Show toolbar');
    panel.redraw();
    if (shown) moved();
  }

  /** Keys for what is chosen, unless words are being typed or a box is open. */
  function key(e: KeyboardEvent): void {
    const at = e.target as HTMLElement;
    if (editor || busy || pages || !writing || at.closest('input, textarea, select, dialog, [contenteditable]') || document.querySelector('dialog')) return;
    if (capturing && e.key === 'Escape') { e.preventDefault(); stopCapture(); return; }
    const name = e.key.toLowerCase(), up = e.code === 'BracketRight', ctrl = e.ctrlKey || e.metaKey;
    const work = selection && (up || e.code === 'BracketLeft') && ctrl !== e.altKey
      ? () => { if (e.altKey) selectNext(up ? 'above' : 'below'); else selection?.arrange(e.shiftKey ? (up ? 'front' : 'back') : up ? 'forward' : 'backward'); }
      : e.ctrlKey || e.metaKey
      ? e.shiftKey || e.altKey ? null : { a: selectAll, ...(selection && { x: () => selection?.cut(), c: () => selection?.copy(), d: () => selection?.duplicate() }) }[name]
      : selection && { delete: () => selection?.remove(), backspace: () => selection?.remove(), escape: () => selection?.close() }[name];
    if (!work) return;
    e.preventDefault();
    work();
  }
  document.addEventListener('keydown', key);
  const holding = (e: KeyboardEvent | FocusEvent) => {
    const on = e instanceof KeyboardEvent && (e.shiftKey || e.ctrlKey || e.metaKey);
    if (on === keyHeld) return;
    keyHeld = on;
    if (selection && !busy) refresh();
  };
  document.addEventListener('keydown', holding);
  document.addEventListener('keyup', holding);
  window.addEventListener('blur', holding);

  el.append(bar.el, desk, opener);
  refresh();
  observer.observe(stage);

  return {
    el, item,
    async start() { await showPage(session.index); void offerNewer(app, session.pages, parent, (el) => { if (!stopped) desk.prepend(el); }).catch(() => { /* Asked again next time it opens. */ }); void document.fonts.ready.then(() => { if (shown && !busy) view.redraw(); }); },
    arrived(touched) {
      for (const id of touched.pages) incoming.add(id);
      void takeIn();
      if (touched.items.has(item)) {
        void app.store.items().then((items) => { title = items.find((i) => i.id === item)?.title ?? title; refresh(); });
      }
    },
    synced: lookAtDoc,
    async give(get) {
      if (busy) return;
      selection?.close();
      editor?.flush();
      panel.close();
      const got = await get();
      if (got && !stopped) await add(got);
      void app.files.run();
    },
    pasteInk() { if (clip.length > 0) act(() => paste())(); },
    fontsArrived() { if (editor) editor.place(); else if (session.page.id === shown) view.update(session.page, session.layout()); strip?.update(session.page, session.layout()); pages?.draw(); },
    fileArrived(sha) {
      const page = session.page;
      void session.ink(page).then((list) => { if (!stopped && page.id === shown && [...list.values()].some((d) => d.picture?.file === sha)) { view.redraw(); strip?.redraw(); } });
      if (session.page.background?.file === sha) { printed = { page: null, words: [] }; void readPrinted(); view.redraw(); strip?.redraw(); }
      pages?.draw();
    },
    stop() {
      editor?.stop();
      editor = null;
      stopped = true;
      closeMenu();
      document.removeEventListener('keydown', key);
      document.removeEventListener('keydown', holding);
      document.removeEventListener('keyup', holding);
      window.removeEventListener('blur', holding);
      selection?.close();
      closeStrip();
      pages?.stop();
      panel.close();
      observer.disconnect();
      surface.stop();
      view.stop();
      bar.stop();
      clearTimeout(noteTimer);
    },
  };
}
