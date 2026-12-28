import { ChevronLeft, ChevronRight, Eraser, Pen, PenLine, Plus, Redo2, Undo2, X } from 'lucide';
import { BRUSH_VERSION, type Brush } from '../ink/brush';
import { PageView } from '../ink/PageView';
import { WebInkSurface } from '../ink/WebInkSurface';
import { PHONE_PAGE, SURFACE_PAGE } from '../model/make';
import type { Id } from '../model/types';
import { recall, remember, type App } from './context';
import { h, icon, iconButton } from './dom';
import { DocumentSession } from './session';

const INK = '#1F1E1C';
type Mode = 'fineliner' | 'ballpoint' | 'eraser';

export async function documentScreen(app: App, item: Id, title: string, parent: Id | null): Promise<HTMLElement> {
  const size = app.phone ? PHONE_PAGE : SURFACE_PAGE;
  const session = await DocumentSession.open(app.store, (ops) => app.saver.save(ops), item, size);
  const last = recall<Id | null>(`page:${item}`, null);
  session.index = Math.max(0, session.pages.findIndex((p) => p.id === last));

  const canvas = h('canvas', { class: 'paper' });
  const host = h('div', { class: 'page', role: 'img', 'aria-label': 'Page to write on' }, canvas);
  const stage = h('div', { class: 'stage' }, host);
  const view = new PageView(canvas);

  // A finger line on the phone starts one size heavier than the pen on the Surface.
  const brushFor = (tool: Brush['tool']): Brush => ({
    tool, color: INK, brushVersion: BRUSH_VERSION, size: (tool === 'fineliner' ? 3 : 4) + (app.phone ? 1 : 0),
  });
  // Always opens with a pen, never the eraser, so the first mark cannot rub anything out.
  let pen: 'fineliner' | 'ballpoint' = recall<string>('pen', 'ballpoint') === 'fineliner' ? 'fineliner' : 'ballpoint';
  let mode: Mode = pen;
  let ready = false;
  // While a pen or eraser is down, nothing may change page: the mark would land on the wrong one.
  let busy = false;

  const surface = new WebInkSurface(host, {
    started() { busy = true; },
    stroke(points, input) {
      busy = false;
      session.addStroke(points, input, brushFor(pen));
      refresh();
    },
    dropped() { busy = false; },
    erase(x, y, first) { busy = true; session.erase(x, y, first); },
    eraseEnd() { busy = false; session.eraseEnd(); refresh(); },
    undo() { void step('undo'); },
    scroll(dy) {
      view.scrollTo(view.scrollY + dy);
      surface.setView(view.scale, view.scrollY);
    },
    touchIgnored() {},
    input() {},
    drawn() {},
  }, brushFor(pen));

  function layout(): void {
    if (!ready || stage.clientWidth === 0) return;
    const height = view.layout(stage.clientWidth, stage.clientHeight);
    // The writing area stops where the page does, so no ink can land outside it.
    host.style.height = `${Math.min(stage.clientHeight, height)}px`;
    surface.setView(view.scale, view.scrollY);
  }

  let turning = 0;
  async function showPage(index: number): Promise<void> {
    const turn = ++turning;
    // No pen marks while a page loads: they would land on the wrong one.
    host.inert = true;
    const ink = await session.ink(session.pages[index]!);
    if (turn !== turning) return;
    session.index = index;
    session.show = (remove, add) => view.change(remove, add);
    view.show(session.page, ink);
    ready = true;
    layout();
    host.inert = false;
    remember(`page:${item}`, session.page.id);
    refresh();
  }

  async function step(direction: 'undo' | 'redo'): Promise<void> {
    const page = session.stepPage(direction);
    if (page < 0 || busy) return;
    if (page !== session.index) await showPage(page);
    session[direction]();
    refresh();
  }

  function setMode(next: Mode): void {
    mode = next;
    if (next !== 'eraser') {
      pen = next;
      remember('pen', pen);
    }
    surface.setBrush(brushFor(pen));
    surface.setOptions({ desynchronized: false, prediction: false, inkApi: false, fingerDraws: app.phone, eraser: mode === 'eraser' });
    refresh();
  }

  const modes: Record<Mode, HTMLButtonElement> = {
    fineliner: iconButton(PenLine, 'Fineliner', () => setMode('fineliner')),
    ballpoint: iconButton(Pen, 'Ballpoint', () => setMode('ballpoint')),
    eraser: iconButton(Eraser, 'Eraser', () => setMode('eraser')),
  };
  const undo = iconButton(Undo2, 'Undo', () => void step('undo'));
  const redo = iconButton(Redo2, 'Redo', () => void step('redo'));
  const back = iconButton(ChevronLeft, 'Previous page', () => { if (!busy) void showPage(session.index - 1); });
  const count = h('span', { class: 'count', role: 'status' });
  const forward = iconButton(ChevronRight, 'Next page', () => {
    if (busy) return;
    const next = session.index + 1;
    if (next === session.pages.length) session.addPage();
    void showPage(next);
  });

  function refresh(): void {
    for (const [name, b] of Object.entries(modes)) b.setAttribute('aria-pressed', String(name === mode));
    undo.disabled = !session.canUndo;
    redo.disabled = !session.canRedo;
    back.disabled = session.index === 0;
    count.textContent = `${session.index + 1}/${session.pages.length}`;
    count.setAttribute('aria-label', `Page ${session.index + 1} of ${session.pages.length}`);
    const atEnd = session.index === session.pages.length - 1;
    const name = atEnd ? 'New page' : 'Next page';
    if (forward.title !== name || !forward.firstChild) {
      forward.replaceChildren(icon(atEnd ? Plus : ChevronRight));
      forward.title = name;
      forward.setAttribute('aria-label', name);
    }
  }

  const close = iconButton(X, `Close ${title}`, () => { if (!busy) app.go(parent ? `folder/${parent}` : ''); });
  const tools = h('nav', { class: 'tools', 'aria-label': 'Tools' },
    close, modes.fineliner, modes.ballpoint, modes.eraser, undo, redo, back, count, forward);
  setMode(mode);
  new ResizeObserver(layout).observe(stage);
  await showPage(session.index);
  return h('main', { class: 'document' }, tools, stage);
}
