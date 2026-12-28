import type { InkPoint } from '../src/model/types';

/** The same loops of pretend handwriting every time, so runs can be compared. */
export function sampleStrokes(count: number, width: number, height: number): InkPoint[][] {
  let seed = 7;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  const columns = Math.ceil(Math.sqrt((count * width) / height / 1.6));
  const rows = Math.ceil(count / columns);
  const stepX = (width * 0.9) / columns, stepY = (height * 0.96) / rows;
  return Array.from({ length: count }, (_, i) => {
    const x0 = width * 0.05 + (i % columns) * stepX;
    const y0 = height * 0.02 + (Math.floor(i / columns) + 0.5) * stepY;
    const loops = 1 + random() * 2, tall = stepY * (0.2 + random() * 0.2), phase = random() * 6;
    return Array.from({ length: 40 }, (_, n) => {
      const k = n / 39;
      return {
        x: x0 + k * stepX * 0.85 + Math.cos(phase + k * loops * 6.28) * stepX * 0.08,
        y: y0 + Math.sin(phase + k * loops * 6.28) * tall,
        pressure: 0.3 + 0.4 * Math.sin(k * 3.14),
        tiltX: 0, tiltY: 0, t: n * 8,
      };
    });
  });
}
