import type { Id } from '../model/types';
import type { Calendar } from '../calendar/calendar';
import { ALL_SIZES, PHONE_PAGE, SURFACE_PAGE, type PageSize } from '../model/make';
import { fromToday, kindOf } from '../model/planner';
import { PAPERS } from '../model/tools';
import type { Shelf } from '../files/shelf';
import type { FileSync } from '../sync/files';
import type { IdbStore } from '../store/idb';
import type { Saver } from '../store/saver';
import type { NewOp } from '../store/store';
import type { Sync, SyncStatus } from '../sync/sync';
import type { Drive } from '../google/drive';
import type { DocLinks } from '../sync/docs';
import type { Backups } from './backups';

export interface App {
  store: IdbStore;
  saver: Saver<NewOp[]>;
  sync: Sync;
  drive: Drive;
  /** Notes whose typed words are also in a Google Doc. */
  links: DocLinks;
  backups: Backups;
  calendar: Calendar;
  /** Whole files kept on this device, and the copying of them to and from Drive. */
  shelf: Shelf;
  files: FileSync;
  /** A note just made, which opens ready to write on. */
  fresh: Id | null;
  /** Set by the screen being shown, to follow syncing as it happens. */
  watch: ((status: SyncStatus) => void) | null;
  phone: boolean;
  go(route: string): void;
  /** Whether the browser has promised not to clear saved notes. Null while asking. */
  persisted: boolean | null;
  offlineReady: boolean | null;
}

/** Choices that belong to this device only. Losing them loses no notes. */
export function remember(key: string, value: unknown): void {
  try { localStorage.setItem(`plainpage:${key}`, JSON.stringify(value)); } catch { /* Not worth a warning. */ }
}
export function recall<T>(key: string, otherwise: T): T {
  try {
    const text = localStorage.getItem(`plainpage:${key}`);
    return text === null ? otherwise : (JSON.parse(text) as T);
  } catch {
    return otherwise;
  }
}

/** The paper last chosen for a new notebook. Quick sheets use it too. */
export function lastPaper(): string {
  const paper = recall('paper', 'plain');
  return typeof paper === 'string' && PAPERS.some(([id]) => id === kindOf(paper)) ? fromToday(paper) : 'plain';
}

/** The size last chosen for a new notebook, or else the one that suits this device. */
export function lastSize(phone: boolean): PageSize {
  const id = recall('size', '');
  return ALL_SIZES.find((s) => s.id === id) ?? deviceSize(phone);
}
export const deviceSize = (phone: boolean): PageSize => (phone ? PHONE_PAGE : SURFACE_PAGE);
