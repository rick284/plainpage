import { getStore } from '@netlify/blobs';
import type { Purse } from './recognise';

/** Keeps the month's spending. Written only if nobody else has since it was read, so two devices cannot both slip under the cap. */
export function livePurse(): Purse {
  const store = getStore({ name: 'reading', consistency: 'strong' });
  return {
    async add(month, amount, most) {
      for (let tries = 0; tries < 8; tries++) {
        const now = await store.getWithMetadata(month, { type: 'json' });
        const spent = Math.max(0, ((now?.data as { spent: number } | undefined)?.spent ?? 0) + amount);
        if (spent > most) return false;
        const { modified } = await store.setJSON(month, { spent }, now?.etag ? { onlyIfMatch: now.etag } : { onlyIfNew: true });
        if (modified) return true;
      }
      throw new Error('The spending record is busy');
    },
  };
}
