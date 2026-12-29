/** Steps of pencil darkness. */
export const LEVELS = 8;
const SIZE = 256;
const patterns = new Map<string, CanvasPattern>();
let noise: Float32Array | null = null;

/** Smooth-edged speckle that repeats without a visible join. The same on every device. */
function makeNoise(): Float32Array {
  let seed = 41;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const raw = Float32Array.from({ length: SIZE * SIZE }, random);
  const at = (x: number, y: number) => raw[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)]!;
  const soft = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      soft[y * SIZE + x] = at(x, y) * 0.5 + (at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1)) * 0.125;
    }
  }
  // Even out the spread, so a level's darkness is the share of paper it covers.
  const order = [...soft.keys()].sort((a, b) => soft[a]! - soft[b]!);
  order.forEach((index, rank) => { soft[index] = rank / order.length; });
  return soft;
}

/** Grain fixed to the page. A darker level covers everything a lighter one does, and more. */
export function grain(ctx: CanvasRenderingContext2D, color: string, level: number): CanvasPattern {
  const key = `${color}/${level}`;
  const known = patterns.get(key);
  if (known) return known;
  noise ??= makeNoise();
  const cover = 0.22 + (0.72 * level) / (LEVELS - 1);
  const image = new ImageData(SIZE, SIZE);
  const rgb = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));
  for (let i = 0; i < noise.length; i++) {
    image.data.set(rgb, i * 4);
    image.data[i * 4 + 3] = 255 * Math.min(1, Math.max(0, (cover - noise[i]!) * 8 + 0.5));
  }
  const tile = document.createElement('canvas');
  tile.width = tile.height = SIZE;
  tile.getContext('2d')!.putImageData(image, 0, 0);
  const pattern = ctx.createPattern(tile, 'repeat')!;
  patterns.set(key, pattern);
  return pattern;
}

/** Coats of graphite. The first covers the whole line, and each after it only where the pencil presses harder. */
export const COATS = 5;
const DENSITY = [0.34, 0.28, 0.3, 0.32, 0.36];
/** Dots of grain to a page unit, so it stays fine on a sharp screen. */
const FINE = 2;
let tooth: Float32Array | null = null;

/** The paper's roughness: fine grain over gentle unevenness, 0 to 1. Repeats without a visible join, and is the same on every device. */
function makeTooth(): Float32Array {
  const fine = makeNoise(), out = new Float32Array(SIZE * SIZE), step = 4, cells = SIZE / step;
  const cell = (x: number, y: number) => fine[(y % cells) * 7 * SIZE % (SIZE * SIZE) + (x % cells) * 3]!, ease = (k: number) => k * k * (3 - 2 * k);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const cx = Math.floor(x / step), cy = Math.floor(y / step), kx = ease((x % step) / step), ky = ease((y % step) / step);
      const broad = (cell(cx, cy) * (1 - kx) + cell(cx + 1, cy) * kx) * (1 - ky) + (cell(cx, cy + 1) * (1 - kx) + cell(cx + 1, cy + 1) * kx) * ky;
      out[y * SIZE + x] = 0.55 * fine[y * SIZE + x]! + 0.45 * broad;
    }
  }
  return out;
}

/** One coat, see-through, thin on the paper's low spots. Harder coats reach further into them. */
export function graphite(ctx: CanvasRenderingContext2D, color: string, coat: number): CanvasPattern {
  const key = `${color}/coat ${coat}`;
  const known = patterns.get(key);
  if (known) return known;
  tooth ??= makeTooth();
  const image = new ImageData(SIZE, SIZE), rgb = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));
  const reach = 0.62 + 0.09 * coat;
  for (let i = 0; i < tooth.length; i++) {
    image.data.set(rgb, i * 4);
    image.data[i * 4 + 3] = 255 * DENSITY[coat]! * Math.min(1.2, Math.max(0.3, (reach - tooth[i]!) * 2.1 + 0.42));
  }
  const tile = document.createElement('canvas');
  tile.width = tile.height = SIZE;
  tile.getContext('2d')!.putImageData(image, 0, 0);
  const pattern = ctx.createPattern(tile, 'repeat')!;
  pattern.setTransform(new DOMMatrix().scale(1 / FINE));
  patterns.set(key, pattern);
  return pattern;
}
