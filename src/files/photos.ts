/** Photos are held no larger than this once opened. The file itself is kept whole. */
const MOST_PIXELS = 8e6;

/** Opens a photo the right way up. Fails if this browser cannot read that kind. */
export async function openPhoto(blob: Blob): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  try { return sized(bitmap, Math.min(bitmap.width, Math.sqrt((MOST_PIXELS * bitmap.width) / bitmap.height))); } finally { bitmap.close(); }
}

/** A copy, `across` pixels wide. */
export function sized(from: ImageBitmap | HTMLCanvasElement, across: number, part = { x: 0, y: 0, w: 1, h: 1 }): HTMLCanvasElement {
  const canvas = document.createElement('canvas'), k = across / from.width;
  canvas.width = Math.max(1, Math.round(from.width * part.w * k));
  canvas.height = Math.max(1, Math.round(from.height * part.h * k));
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(from, from.width * part.x, from.height * part.y, from.width * part.w, from.height * part.h, 0, 0, canvas.width, canvas.height);
  return canvas;
}
