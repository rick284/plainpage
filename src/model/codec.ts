import type { InkPoint } from './types';

/*
 * Layout: version (1 byte), flags (1 byte, bit 0 = tilt), count (varint), then per point:
 *   x, y  zig-zag varint deltas at 1/16 page unit
 *   pressure  uint8
 *   tiltX, tiltY  int8, only when flagged
 *   time  varint delta in milliseconds
 */
const VERSION = 1;
const HAS_TILT = 1;
const UNIT = 16;

const zigzag = (n: number) => (n >= 0 ? n * 2 : -n * 2 - 1);
const unzigzag = (n: number) => (n % 2 === 0 ? n / 2 : -(n + 1) / 2);

function pushVarint(out: number[], value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Value cannot be encoded');
  while (value >= 128) {
    out.push((value % 128) | 128);
    value = Math.floor(value / 128);
  }
  out.push(value);
}

export function encodePoints(points: readonly InkPoint[]): Uint8Array {
  const tilt = points.some((p) => p.tiltX !== 0 || p.tiltY !== 0);
  const out = [VERSION, tilt ? HAS_TILT : 0];
  pushVarint(out, points.length);
  let px = 0, py = 0, pt = 0;
  for (const p of points) {
    const x = Math.round(p.x * UNIT), y = Math.round(p.y * UNIT);
    const t = Math.max(pt, Math.round(p.t));
    pushVarint(out, zigzag(x - px));
    pushVarint(out, zigzag(y - py));
    out.push(Math.round(Math.min(1, Math.max(0, p.pressure)) * 255));
    if (tilt) out.push(Math.round(p.tiltX) & 255, Math.round(p.tiltY) & 255);
    pushVarint(out, t - pt);
    px = x; py = y; pt = t;
  }
  return Uint8Array.from(out);
}

export function decodePoints(bytes: Uint8Array): InkPoint[] {
  let at = 0;
  const byte = (): number => {
    const b = bytes[at++];
    if (b === undefined) throw new RangeError('Stroke data is cut short');
    return b;
  };
  const varint = (): number => {
    let value = 0, scale = 1;
    for (let i = 0; i < 7; i++) {
      const b = byte();
      value += (b & 127) * scale;
      if (b < 128) return value;
      scale *= 128;
    }
    throw new RangeError('Stroke data has a bad number');
  };
  const int8 = (): number => (byte() << 24) >> 24;

  if (byte() !== VERSION) throw new RangeError('Unknown stroke version');
  const flags = byte();
  if (flags & ~HAS_TILT) throw new RangeError('Unknown stroke flags');
  const tilt = (flags & HAS_TILT) !== 0;
  const count = varint();
  if (count * (tilt ? 6 : 4) > bytes.length - at) throw new RangeError('Stroke data has a bad length');

  const points: InkPoint[] = [];
  let x = 0, y = 0, t = 0;
  for (let i = 0; i < count; i++) {
    x += unzigzag(varint());
    y += unzigzag(varint());
    const pressure = byte() / 255;
    const tiltX = tilt ? int8() : 0;
    const tiltY = tilt ? int8() : 0;
    t += varint();
    points.push({ x: x / UNIT, y: y / UNIT, pressure, tiltX, tiltY, t });
  }
  if (at !== bytes.length) throw new RangeError('Stroke data has a bad length');
  return points;
}
