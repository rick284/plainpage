import type { Envelope } from '../model/types';

/*
 * A file of changes: JSON, with ink points as base64, then gzip. Gzip ends with a checksum, so a
 * file cut short or damaged is refused, never half read.
 */
export class NewerFormat extends Error {}

const FORMAT = 1;

function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function through(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

export async function encodeChanges(changes: readonly Envelope[]): Promise<Uint8Array> {
  const text = JSON.stringify({ plainpage: FORMAT, changes }, (_, v: unknown) =>
    (ArrayBuffer.isView(v) ? { $bytes: toBase64(v as Uint8Array) } : v));
  return through(new TextEncoder().encode(text), new CompressionStream('gzip'));
}

export async function decodeChanges(bytes: Uint8Array): Promise<Envelope[]> {
  const text = new TextDecoder().decode(await through(bytes, new DecompressionStream('gzip')));
  const file = JSON.parse(text, (_, v: unknown) =>
    (v && typeof v === 'object' && typeof (v as { $bytes?: unknown }).$bytes === 'string' ? fromBase64((v as { $bytes: string }).$bytes) : v),
  ) as { plainpage?: unknown; changes?: unknown };
  if (typeof file.plainpage !== 'number' || !Array.isArray(file.changes)) throw new Error('Not a Plainpage file');
  const changes = file.changes as Envelope[];
  if (file.plainpage > FORMAT || changes.some((e) => (e.v as number) > 1)) throw new NewerFormat();
  for (const e of changes) {
    const { clock } = e;
    if (typeof e.opId !== 'string' || typeof e.op?.t !== 'string' || !Number.isSafeInteger(clock?.n) || typeof clock.device !== 'string') {
      throw new Error('Not a Plainpage file');
    }
  }
  return changes;
}
