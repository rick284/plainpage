/** A colour as its hue (0 to 360), how strong it is and how bright (0 to 1), which is how a colour box is laid out. */
export interface Hsv { h: number; s: number; v: number }

export function toHsv(color: string): Hsv {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255) as [number, number, number];
  const v = Math.max(r, g, b), d = v - Math.min(r, g, b);
  const h = d === 0 ? 0 : v === r ? ((g - b) / d + 6) % 6 : v === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: v === 0 ? 0 : d / v, v };
}

export function fromHsv({ h, s, v }: Hsv): string {
  const part = (n: number) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return `#${[5, 3, 1].map((n) => Math.round(part(n) * 255).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}
