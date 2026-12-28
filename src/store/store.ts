import type { AssetRecord, DeletedPage, StoredBlock, StoredItem, StoredPage } from '../model/reduce';
import type { Id, Op, Placed, Stroke } from '../model/types';

/** An operation as the app makes it. The store adds the id and clock, and `seen` when deleting. */
type Unseen<T> = T extends Op ? Omit<T, 'seen'> : never;
export type NewOp = Unseen<Op>;

export interface PageContent { strokes: Stroke[]; placed: Placed[]; blocks: StoredBlock[] }

export interface Store {
  /** Saves every operation, and queues it for syncing, together or not at all. Resolves once on disk. */
  commit(ops: readonly NewOp[]): Promise<void>;
  items(): Promise<StoredItem[]>;
  /** Pages of one item, in order. */
  pages(item: Id): Promise<StoredPage[]>;
  content(page: Id): Promise<PageContent>;
  assets(): Promise<AssetRecord[]>;
  /** Deleted pages, newest first. */
  deletedPages(): Promise<DeletedPage[]>;
}
