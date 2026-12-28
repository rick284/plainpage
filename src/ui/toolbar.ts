import { h } from './dom';

export type Edge = 'left' | 'right' | 'top' | 'bottom';

export interface ToolItem {
  el: HTMLElement;
  /** Lower goes first when there is no room. Without one it always stays. */
  fold?: number;
  name: string;
  run(): void;
}

const SIZE = 48;

/** The tools along one edge. Those that do not fit move into More. */
export class Toolbar {
  readonly el: HTMLElement;
  #folded: ToolItem[] = [];
  readonly #observer: ResizeObserver;

  constructor(private readonly items: readonly ToolItem[]) {
    this.el = h('nav', { class: 'tools', 'aria-label': 'Tools' }, ...items.map((i) => i.el));
    this.#observer = new ResizeObserver(() => this.#fit());
    this.#observer.observe(this.el);
  }

  /** The tools that only More can reach just now, in their usual order. */
  get folded(): readonly ToolItem[] { return this.#folded; }

  stop(): void { this.#observer.disconnect(); }

  #fit(): void {
    const room = Math.floor((Math.max(this.el.clientWidth, this.el.clientHeight) - 8) / SIZE);
    const extra = this.items.length - room;
    const gone = new Set(this.items.filter((i) => i.fold !== undefined).sort((a, b) => a.fold! - b.fold!).slice(0, Math.max(0, extra)));
    this.#folded = this.items.filter((i) => gone.has(i));
    for (const i of this.items) i.el.hidden = gone.has(i);
  }
}
