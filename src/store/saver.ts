export interface SaverState {
  /** Changes not yet confirmed on disk. They stay in memory until they are. */
  waiting: number;
  failed: boolean;
}

/** Writes changes in order. A failed write is reported at once, kept, and retried until it works. */
export class Saver<T> {
  #queue: T[] = [];
  #running = false;
  #failed = false;
  #idle: (() => void)[] = [];

  constructor(
    private readonly write: (change: T) => Promise<void>,
    private readonly onState: (state: SaverState) => void,
    private readonly retryMs = 1000,
  ) {}

  save(change: T): void {
    this.#queue.push(change);
    this.#report();
    void this.#run();
  }

  /** Resolves when everything handed over so far, and since, is on disk. */
  idle(): Promise<void> {
    return this.#queue.length === 0 ? Promise.resolve() : new Promise((resolve) => this.#idle.push(resolve));
  }

  #report(): void {
    this.onState({ waiting: this.#queue.length, failed: this.#failed });
  }

  async #run(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    while (this.#queue.length > 0) {
      try {
        await this.write(this.#queue[0]!);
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
    for (const resolve of this.#idle.splice(0)) resolve();
  }
}
