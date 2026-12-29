import type { CalendarEvent } from '../calendar/store';
import { dragged, STEP, type Hold } from '../calendar/move';
import { clock, dayOf, type Day } from '../calendar/times';
import { h } from './dom';

export interface Held { event: CalendarEvent; day: Day }
interface Where { x: number; y: number }
export interface DragEvents {
  /** The event a button on screen is for. */
  heldBy(el: HTMLElement): Held | undefined;
  mayMove(event: CalendarEvent): boolean;
  moved(event: CalendarEvent, to: { start: Date; end: Date }): Promise<void>;
  movedDays(event: CalendarEvent, days: number): Promise<void>;
  /** Drawn over empty time: from so many minutes past midnight, for so many. */
  drawn(day: Day, from: number, length: number): Promise<void>;
  menu(at: Where, el: HTMLElement): void;
  /** The screen may be drawn again. */
  done(): void;
}

/** How long a finger rests before it takes hold, and how far it may stray while it does. */
const REST = 400, STRAY = 8;
/** How far a mouse or pen goes before it is dragging and not clicking. */
const PULL = 4;
/** This near its top or bottom, an event is stretched. */
const EDGE = 8;

interface Press { id: number; touch: boolean; from: Where; scrolled: number; el: HTMLElement; timer: number; lifted: boolean; act: Act | null }

/** Moving, stretching and drawing events by hand. A finger must rest first, so that it can still scroll. */
export class CalendarDrag {
  /** From taking hold until the change is saved or dropped, so nothing is redrawn under the hand. */
  busy = false;
  #press: Press | null = null;
  #clickAt = 0;
  #at: Where = { x: 0, y: 0 };
  #frame = 0;

  constructor(private readonly root: HTMLElement, private readonly hour: number, private readonly to: DragEvents) {
    root.addEventListener('pointerdown', this.#down);
    // What the browser may do with a pen is settled before it touches, so it is asked while the pen is still above.
    root.addEventListener('pointerover', (e) => { root.classList.toggle('by-pen', e.pointerType === 'pen'); });
    root.addEventListener('touchmove', (e) => { if (this.#press?.lifted && e.cancelable) e.preventDefault(); }, { passive: false });
    // The click that ends a drag is not a tap.
    root.addEventListener('click', (e) => { if (e.timeStamp - this.#clickAt < 300) { e.stopPropagation(); e.preventDefault(); } this.#clickAt = 0; }, { capture: true });
    root.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      // A resting finger brings this too, but it may yet drag.
      if (this.#press?.touch) return;
      this.#stop();
      this.to.menu({ x: e.clientX, y: e.clientY }, e.target as HTMLElement);
    });
  }

  get #scroll(): HTMLElement | null { return this.root.querySelector('.scroll'); }

  #down = (e: PointerEvent): void => {
    this.#clickAt = 0;
    if (this.#press) { this.#stop(); return; }
    if (e.button !== 0 || this.busy) return;
    const el = e.target as HTMLElement, touch = e.pointerType === 'touch', from = { x: e.clientX, y: e.clientY };
    if (!el.closest('.event, .column')) return;
    this.#at = from;
    const press: Press = { id: e.pointerId, touch, from, scrolled: this.#scroll?.scrollTop ?? 0, el, lifted: false, act: null, timer: touch ? window.setTimeout(() => { press.lifted = true; navigator.vibrate?.(10); this.#begin(); }, REST) : 0 };
    this.#press = press;
    document.addEventListener('pointermove', this.#move);
    document.addEventListener('pointerup', this.#up);
    document.addEventListener('pointercancel', this.#cancel);
    document.addEventListener('keydown', this.#key, { capture: true });
  };

  #begin(): void {
    const p = this.#press!;
    // The screen may have been drawn again since the press.
    if (!p.el.isConnected) p.el = document.elementFromPoint(p.from.x, p.from.y) as HTMLElement | null ?? p.el;
    const chip = p.el.closest<HTMLElement>('.event'), held = chip && this.to.heldBy(chip);
    if (chip) {
      if (held && this.to.mayMove(held.event)) p.act = chip.closest('.column') ? new Moving(chip, held, p.from, this.hour, this.root, p.touch) : chip.closest('.head') ? new Days(chip, held, this.root) : null;
    } else {
      const column = p.el.closest<HTMLElement>('.column');
      if (column) p.act = new Drawing(column, p.from, this.hour);
    }
    if (p.act) this.busy = true;
  }

  #move = (e: PointerEvent): void => {
    const p = this.#press;
    if (!p || e.pointerId !== p.id) return;
    this.#at = { x: e.clientX, y: e.clientY };
    const far = Math.hypot(this.#at.x - p.from.x, this.#at.y - p.from.y);
    if (!p.lifted) {
      if (far <= (p.touch ? STRAY : PULL)) return;
      if (p.touch) { this.#stop(); return; }
      p.lifted = true;
      this.#begin();
    }
    if (!p.act) return;
    if (far > PULL) p.act.started = true;
    if (!p.act.started) return;
    this.#follow();
    cancelAnimationFrame(this.#frame);
    this.#frame = requestAnimationFrame(this.#edge);
  };
  #follow(): void { const p = this.#press!; p.act!.follow(this.#at, (this.#scroll?.scrollTop ?? 0) - p.scrolled); }

  /** Near the top or bottom, the hours scroll by. */
  #edge = (): void => {
    const scroll = this.#scroll;
    if (!this.#press?.act?.started || !scroll || this.#press.act instanceof Days) return;
    const { top, bottom } = scroll.getBoundingClientRect(), { y } = this.#at, near = 32, was = scroll.scrollTop;
    scroll.scrollTop += y < top + near ? -8 : y > bottom - near ? 8 : 0;
    if (scroll.scrollTop === was) return;
    this.#follow();
    this.#frame = requestAnimationFrame(this.#edge);
  };

  #up = (e: PointerEvent): void => {
    const p = this.#press;
    if (!p || e.pointerId !== p.id) return;
    const { act } = p;
    if (p.lifted) this.#clickAt = e.timeStamp;
    if (act?.started) {
      this.#let();
      void act.finish(this.to).catch(() => {}).finally(() => { act.clear(); this.busy = false; this.to.done(); });
      return;
    }
    this.#stop();
    if (p.touch && p.lifted) this.to.menu(p.from, p.el);
  };
  #cancel = (e: PointerEvent): void => { if (e.pointerId === this.#press?.id) this.#stop(); };
  #key = (e: KeyboardEvent): void => { if (e.key === 'Escape' && this.#press?.act) { e.preventDefault(); e.stopPropagation(); this.#clickAt = e.timeStamp; this.#stop(); } };

  #let(): void {
    if (this.#press) clearTimeout(this.#press.timer);
    cancelAnimationFrame(this.#frame);
    this.#press = null;
    document.removeEventListener('pointermove', this.#move);
    document.removeEventListener('pointerup', this.#up);
    document.removeEventListener('pointercancel', this.#cancel);
    document.removeEventListener('keydown', this.#key, { capture: true });
  }
  #stop(): void {
    const act = this.#press?.act;
    this.#let();
    if (!act) return;
    act.clear();
    this.busy = false;
    this.to.done();
  }
}

interface Act { started: boolean; follow(at: Where, scrolled: number): void; finish(to: DragEvents): Promise<void>; clear(): void }

const place = (el: HTMLElement, top: number, height: number, hour: number) => { el.style.top = `${(top * hour) / 60}px`; el.style.height = `${(Math.max(STEP, height) * hour) / 60}px`; };
const columnAt = (columns: readonly HTMLElement[], x: number) => { const i = columns.findIndex((c) => x < c.getBoundingClientRect().right); return i < 0 ? columns.length - 1 : i; };

class Moving implements Act {
  started = false;
  readonly #ghost: HTMLElement;
  readonly #columns: HTMLElement[];
  readonly #from: number;
  readonly #hold: Hold;
  #to: { start: Date; end: Date };

  constructor(private readonly chip: HTMLElement, private readonly held: Held, private readonly at: Where, private readonly hour: number, root: HTMLElement, touch: boolean) {
    this.#columns = [...root.querySelectorAll<HTMLElement>('.column')];
    this.#from = this.#columns.indexOf(chip.closest<HTMLElement>('.column')!);
    const box = chip.getBoundingClientRect(), edge = Math.min(touch ? EDGE * 2 : EDGE, box.height / 4);
    this.#to = dragged(held.event, 'all', 0, 0);
    // Only an end that is on this day can be stretched here.
    this.#hold = at.y > box.bottom - edge && dayOf(new Date(+this.#to.end - 1)) === held.day ? 'bottom' : at.y < box.top + edge && dayOf(this.#to.start) === held.day ? 'top' : 'all';
    this.#ghost = chip.cloneNode(true) as HTMLElement;
    this.#ghost.classList.add('ghost');
    this.#ghost.style.left = '0';
    this.#ghost.style.width = '100%';
  }

  follow(at: Where, scrolled: number): void {
    const { event, day } = this.held, columns = this.#columns, first = dragged(event, 'all', 0, 0);
    let minutes = Math.round((((at.y - this.at.y + scrolled) / this.hour) * 60) / STEP) * STEP;
    // It cannot be dragged off the day it is over.
    if (this.#hold !== 'bottom' && dayOf(first.start) === day) { const was = first.start.getHours() * 60 + first.start.getMinutes(); minutes = Math.min(Math.max(minutes, -was), 1440 - STEP - was); }
    if (this.#hold === 'bottom') { const was = +first.end === +new Date(first.end).setHours(0, 0, 0, 0) ? 1440 : first.end.getHours() * 60 + first.end.getMinutes(); minutes = Math.min(minutes, 1440 - was); }
    const column = this.#hold === 'all' ? columnAt(columns, at.x) : this.#from;
    this.#to = dragged(event, this.#hold, column - this.#from, minutes);
    const { start, end } = this.#to, from = dayOf(start) === columns[column]!.dataset['day'] ? start.getHours() * 60 + start.getMinutes() : 0;
    const till = dayOf(end) === columns[column]!.dataset['day'] ? end.getHours() * 60 + end.getMinutes() : 1440;
    place(this.#ghost, from, till - from, this.hour);
    const said = this.#ghost.querySelector('.detail');
    if (said) said.textContent = `${clock(start)} to ${clock(end)}`;
    if (this.#ghost.parentElement !== columns[column]) columns[column]!.append(this.#ghost);
    this.chip.classList.add('leaving');
  }
  async finish(to: DragEvents): Promise<void> {
    const was = dragged(this.held.event, 'all', 0, 0);
    if (+was.start !== +this.#to.start || +was.end !== +this.#to.end) await to.moved(this.held.event, this.#to);
  }
  clear(): void { this.#ghost.remove(); this.chip.classList.remove('leaving'); }
}

/** An event for whole days, dragged along the days above a week. */
class Days implements Act {
  started = false;
  readonly #heads: HTMLElement[];
  readonly #from: number;
  readonly #ghost: HTMLElement;
  #to: number;
  constructor(private readonly chip: HTMLElement, private readonly held: Held, root: HTMLElement) {
    this.#heads = [...root.querySelectorAll<HTMLElement>('.head')];
    this.#from = this.#to = this.#heads.indexOf(chip.closest<HTMLElement>('.head')!);
    this.#ghost = chip.cloneNode(true) as HTMLElement;
    this.#ghost.classList.add('ghost');
  }
  follow(at: Where): void {
    this.#to = columnAt(this.#heads, at.x);
    if (this.#to === this.#from) this.#ghost.remove(); else if (this.#ghost.parentElement !== this.#heads[this.#to]) this.#heads[this.#to]!.append(this.#ghost);
    this.chip.classList.toggle('leaving', this.#to !== this.#from);
  }
  async finish(to: DragEvents): Promise<void> { if (this.#to !== this.#from) await to.movedDays(this.held.event, this.#to - this.#from); }
  clear(): void { this.#ghost.remove(); this.chip.classList.remove('leaving'); }
}

/** A new event, drawn over the time it is for. */
class Drawing implements Act {
  started = false;
  readonly #ghost = h('div', { class: 'event ghost' }, h('span', { class: 'detail' }));
  readonly #begun: number;
  #from = 0;
  #till = 0;
  constructor(private readonly column: HTMLElement, at: Where, private readonly hour: number) { this.#begun = Math.floor(this.#minutes(at.y) / STEP) * STEP; }
  #minutes(y: number): number { return Math.min(1440, Math.max(0, ((y - this.column.getBoundingClientRect().top) / this.hour) * 60)); }
  follow(at: Where): void {
    const now = this.#minutes(at.y);
    this.#from = Math.min(this.#begun, Math.floor(now / STEP) * STEP, 1440 - STEP);
    this.#till = Math.max(this.#begun + STEP, Math.ceil(now / STEP) * STEP);
    if (now < this.#begun) this.#till = this.#begun + STEP;
    place(this.#ghost, this.#from, this.#till - this.#from, this.hour);
    const time = (m: number) => clock(new Date(2026, 0, 1, 0, m));
    this.#ghost.firstElementChild!.textContent = `${time(this.#from)} to ${time(this.#till)}`;
    if (!this.#ghost.isConnected) this.column.append(this.#ghost);
  }
  finish(to: DragEvents): Promise<void> { return to.drawn(this.column.dataset['day']!, this.#from, this.#till - this.#from); }
  clear(): void { this.#ghost.remove(); }
}
