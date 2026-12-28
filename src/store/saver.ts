import type { Store, StrokeChange } from './store';

export interface SaverState {
  /** Changes not yet confirmed on disk. They stay in memory until they are. */
  waiting: number;
  failed: boolean;
}

/** Writes changes in order. A failed write is reported at once, kept, and retried until it works. */
export class Saver {
  #queue: StrokeChange[] = [];
  #running = false;
  #failed = false;

  constructor(
    private readonly store: Store,
    private readonly onState: (state: SaverState) => void,
    private readonly retryMs = 1000,
  ) {}

  save(change: StrokeChange): void {
    this.#queue.push(change);
    this.#report();
    void this.#run();
  }

  #report(): void {
    this.onState({ waiting: this.#queue.length, failed: this.#failed });
  }

  async #run(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    while (this.#queue.length > 0) {
      try {
        await this.store.apply(this.#queue[0]!);
        this.#queue.shift();
        this.#failed = false;
        this.#report();
      } catch {
        this.#failed = true;
        this.#report();
        await new Promise((resolve) => setTimeout(resolve, this.retryMs));
      }
    }
    this.#running = false;
  }
}
