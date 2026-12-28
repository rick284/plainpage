import type { Id } from '../model/types';

/** A file of changes, fixed before it is first sent, so sending it again can only repeat it. */
export interface Upload {
  /** The Drive file ID, chosen in advance. Drive refuses to make the same one twice. */
  id: string;
  from: number;
  to: number;
  /** Changes inside, for the count people see. */
  count: number;
  /** Kept until it has been joined into a larger file. */
  bytes: Uint8Array | null;
  sent: boolean;
  /** Smaller files this one takes the place of, not yet cleared from Drive. */
  replaces: string[];
}

export interface SyncState {
  connected: boolean;
  /** Names this device's files. New whenever its earlier files can no longer be continued. */
  stream: Id;
  /** The number of this device's next file. */
  next: number;
  /** The last file taken in from each other stream. Files are taken strictly in order. */
  applied: Record<Id, number>;
  /** Only files changed after this need listing. */
  since: string | null;
  folders: { root: string; ops: string; backups: string } | null;
  /** File IDs from Google, ready to use. */
  ids: string[];
  syncedAt: number | null;
  backedUpAt: number | null;
}

export const freshState = (stream: Id): SyncState => ({
  connected: false, stream, next: 1, applied: {}, since: null, folders: null, ids: [], syncedAt: null, backedUpAt: null,
});
