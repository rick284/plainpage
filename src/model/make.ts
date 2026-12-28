import { ulid } from './id';
import { orderBetween } from './order';
import type { Id, Item, Layer, Page } from './types';

/** Chosen from the device that makes the page, and stored on it. */
export const SURFACE_PAGE = { width: 1620, height: 2160 };
export const PHONE_PAGE = { width: 954, height: 1696 };

/** What a new note's first page is like. */
export interface PageStyle { width: number; height: number; paper?: string }

export function newPage(item: Id, { width, height, paper = 'plain' }: PageStyle, after: Page | null): Page {
  const layer: Layer = { id: ulid(), name: 'Ink', visible: true };
  return { id: ulid(), item, order: orderBetween(after?.order ?? null, null), width, height, paper, layers: [layer] };
}

/** An item is made one field at a time, so later changes to different fields never clash. */
export function itemOps(id: Id, fields: Partial<Omit<Item, 'id'>>) {
  return Object.entries(fields).map(([field, value]) => ({ t: 'item.set' as const, id, field, value }));
}
