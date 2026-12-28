import type { AssetRecord, DeletedPage, StoredBlock, StoredItem, StoredPage } from '../model/reduce';
import type { Id, Op, Placed, Seen, Stroke } from '../model/types';

/**
 * An operation as the app makes it. The store adds the id and clock, and `seen` when deleting. Text
 * says for itself what its writer had seen, or typing would silently replace a change from the other
 * device that had arrived but was not on screen yet.
 */
type Unseen<T> = T extends { t: 'block.put' | 'block.remove' } ? T : T extends Op ? Omit<T, 'seen'> : never;
export type NewOp = Unseen<Op>;

export interface PageContent { strokes: Stroke[]; placed: Placed[]; blocks: StoredBlock[]; /** Everything heard of when the blocks were read. */ seen: Seen }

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
