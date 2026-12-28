import type { IdbStore } from '../store/idb';
import type { Saver } from '../store/saver';
import type { NewOp } from '../store/store';

export interface App {
  store: IdbStore;
  saver: Saver<NewOp[]>;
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
