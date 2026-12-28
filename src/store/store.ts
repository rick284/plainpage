import type { AssetRecord, StoredItem, StoredPage } from '../model/reduce';
import type { Block, Id, Op, Placed, Stroke } from '../model/types';

/** An operation as the app makes it. The store adds the id and clock, and `seen` when deleting. */
export type NewOp = Exclude<Op, { t: 'page.remove' }> | { t: 'page.remove'; id: Id };

export interface PageContent { strokes: Stroke[]; placed: Placed[]; blocks: Block[] }

export interface Store {
  /** Saves every operation, and queues it for syncing, together or not at all. Resolves once on disk. */
  commit(ops: readonly NewOp[]): Promise<void>;
  items(): Promise<StoredItem[]>;
  /** Pages of one item, in order. */
  pages(item: Id): Promise<StoredPage[]>;
  content(page: Id): Promise<PageContent>;
  assets(): Promise<AssetRecord[]>;
}
