import { getStore } from '@netlify/blobs';
import type { Deps, TokenRecord } from './auth';

export function liveDeps(): Deps {
  const store = getStore({ name: 'google-tokens', consistency: 'strong' });
  return {
    env: process.env,
    fetch,
    now: Date.now,
    tokens: {
      get: async (key) => (await store.get(key, { type: 'json' })) as TokenRecord | null,
      set: async (key, value) => { await store.setJSON(key, value); },
      delete: async (key) => { await store.delete(key); },
      keys: async () => (await store.list()).blobs.map((blob) => blob.key),
    },
  };
}
