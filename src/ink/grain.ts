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
