/* Writes and reads plain ZIP files. Contents are stored as they are: everything we put in is already compressed. */
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = TABLE[(c ^ b) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50;
const UTF8 = 0x0800;

/** Little-endian numbers, each [size in bytes, value]. */
function record(...fields: [2 | 4, number][]): Uint8Array {
  const out = new DataView(new ArrayBuffer(fields.reduce((sum, [size]) => sum + size, 0)));
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) out.setUint16(at, value, true); else out.setUint32(at, value, true);
    at += size;
  }
  return new Uint8Array(out.buffer);
}

export class ZipWriter {
  readonly #parts: BlobPart[] = [];
  readonly #index: Uint8Array[] = [];
  #at = 0;
  constructor(private readonly time: Date) {}

  #push(...parts: Uint8Array[]): void {
    for (const p of parts) { this.#parts.push(p as BlobPart); this.#at += p.length; }
  }

  /** `kept` is the same content as a file on the disk, so that large ones need not all be in memory at once. */
  add(name: string, bytes: Uint8Array, kept?: Blob): void {
    const label = new TextEncoder().encode(name), t = this.time;
    const clock = (t.getHours() << 11) | (t.getMinutes() << 5) | (t.getSeconds() >> 1);
    const day = ((t.getFullYear() - 1980) << 9) | ((t.getMonth() + 1) << 5) | t.getDate();
    const about: [2 | 4, number][] = [[2, 20], [2, UTF8], [2, 0], [2, clock], [2, day], [4, crc32(bytes)], [4, bytes.length], [4, bytes.length], [2, label.length], [2, 0]];
    this.#index.push(record([4, CENTRAL], [2, 20], ...about, [2, 0], [2, 0], [2, 0], [4, 0], [4, this.#at]), label);
    this.#push(record([4, LOCAL], ...about), label);
    this.#parts.push(kept ?? (bytes as BlobPart));
    this.#at += bytes.length;
  }

  finish(): Blob {
    const start = this.#at, count = this.#index.length / 2;
    this.#push(...this.#index);
    this.#push(record([4, END], [2, 0], [2, 0], [2, count], [2, count], [4, this.#at - start], [4, start], [2, 0]));
    return new Blob(this.#parts, { type: 'application/zip' });
  }
}

/** Reads one file out. Null when it is not there. Throws when the ZIP is damaged. */
export async function unzip(zip: Uint8Array, name: string): Promise<Uint8Array | null> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== END) end--;
  if (end < 0) throw new Error('Not a ZIP file');
  let at = view.getUint32(end + 16, true);
  for (let i = view.getUint16(end + 10, true); i > 0; i--) {
    if (view.getUint32(at, true) !== CENTRAL) throw new Error('Damaged ZIP file');
    const length = view.getUint16(at + 28, true);
    if (new TextDecoder().decode(zip.subarray(at + 46, at + 46 + length)) === name) {
      const from = view.getUint32(at + 42, true);
      const start = from + 30 + view.getUint16(from + 26, true) + view.getUint16(from + 28, true);
      let bytes = zip.slice(start, start + view.getUint32(at + 20, true));
      // Someone may have unpacked it and zipped it up again.
      if (view.getUint16(at + 10, true) === 8) {
        bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
      }
      if (crc32(bytes) !== view.getUint32(at + 16, true)) throw new Error('Damaged ZIP file');
      return bytes;
    }
    at += 46 + length + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return null;
}
