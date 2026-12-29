import { dayOf, isDay } from '../calendar/times';
import { hasHours, isPlanner, readPlanner, starting, writePlanner, type Planner } from '../model/planner';
import { button, h } from './dom';

const HOURS = Array.from({ length: 24 }, (_, i) => `${i}:00`);

/** The hours and dates of a planner, shown only while the paper chosen is one. */
export class PlannerOptions {
  readonly el = h('div', { class: 'planner' });
  readonly #hours = h('div', { class: 'ways between', role: 'group', 'aria-label': 'Hours' });
  readonly #from = this.#select('First hour', (n) => { this.#set({ from: n, to: Math.max(this.#now!.to, Math.min(23, n + 1)) }); });
  readonly #to = this.#select('Last hour', (n) => { this.#set({ to: n, from: Math.min(this.#now!.from, Math.max(0, n - 1)) }); });
  readonly #dates = [button('No dates', () => this.#set({ date: null })), button('With dates', () => this.#set({ date: dayOf(new Date()) }))];
  readonly #day = h('input', { type: 'date', 'aria-label': 'Date', onchange: () => { if (isDay(this.#day.value)) this.#set({ date: this.#day.value }); } });
  readonly #said = h('p', { class: 'detail' });
  readonly #hoursTitle = h('h3', {}, 'Hours');
  #now: Planner | null = null;
  #others = '';

  constructor(paper: string, private readonly changed: () => void) {
    this.#hours.append(h('label', {}, 'From', this.#from), h('label', {}, 'To', this.#to));
    this.el.append(this.#hoursTitle, this.#hours, h('h3', {}, 'Dates'), h('div', { class: 'ways', role: 'group', 'aria-label': 'Dates' }, ...this.#dates), this.#day, this.#said);
    this.#others = paper;
    this.#now = readPlanner(paper);
    this.#draw();
  }

  /** The paper as it is set up now. */
  get paper(): string { return this.#now ? writePlanner(this.#now) : this.#others; }

  /** Another kind of paper was chosen. A planner begins with today. */
  choose(paper: string): void {
    const { date } = this.#now ?? { date: dayOf(new Date()) };
    if (isPlanner(paper)) { if (this.#now?.kind !== paper) this.#now = { ...readPlanner(paper)!, date: date && starting(paper, date) }; } else { this.#now = null; this.#others = paper; }
    this.#draw();
    // On a small screen they would be hidden under the buttons.
    if (this.#now) this.el.scrollIntoView({ block: 'center' });
  }

  #select(name: string, chosen: (n: number) => void): HTMLSelectElement {
    const el = h('select', { 'aria-label': name, onchange: () => chosen(Number(el.value)) }, ...HOURS.map((hour, i) => h('option', { value: String(i) }, hour)));
    return el;
  }
  #set(change: Partial<Planner>): void {
    const next = { ...this.#now!, ...change };
    // One hour at the very end of the day still needs one after it.
    if (next.from >= next.to) next.from = next.to - 1;
    if (next.from < 0) { next.from = 0; next.to = 1; }
    this.#now = { ...next, date: next.date && starting(next.kind, next.date) };
    this.#draw();
    this.changed();
  }
  #draw(): void {
    const now = this.#now;
    this.el.hidden = now === null;
    if (!now) return;
    this.#hours.hidden = this.#hoursTitle.hidden = !hasHours(now.kind);
    this.#from.value = String(now.from);
    this.#to.value = String(now.to);
    this.#dates.forEach((b, i) => b.setAttribute('aria-pressed', String((i === 1) === (now.date !== null))));
    this.#day.hidden = this.#said.hidden = now.date === null;
    if (now.date) this.#day.value = now.date;
    this.#said.textContent = { day: 'Each page added is the next day.', week5: 'Weeks begin on Monday. Each page added is the next week.', week7: 'Weeks begin on Monday. Each page added is the next week.', month: 'Any day of the month will do. Each page added is the next month.', year: 'Any day of the year will do. Each page added is the next year.' }[now.kind];
  }
}

