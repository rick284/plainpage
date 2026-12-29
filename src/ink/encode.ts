/**
 * A canvas as a picture file, at once. The browser's own `toBlob` waits for quiet moments, which was
 * seen to take 7 seconds a page, so it is only for work that nobody is waiting on.
 */
export function pictureBytes(canvas: HTMLCanvasElement, type: 'image/jpeg' | 'image/png', quality?: number): Uint8Array<ArrayBuffer> {
  const [head, data] = canvas.toDataURL(type, quality).split(',');
  // An empty or far too large canvas gives an empty answer.
  if (!data || !head!.includes(type)) throw new Error('No picture');
  const text = atob(data), bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}
export const pictureFile = (canvas: HTMLCanvasElement, type: 'image/jpeg' | 'image/png', quality?: number): Blob => new Blob([pictureBytes(canvas, type, quality)], { type });
/** Lets the screen catch up between pages. */
export const breathe = (): Promise<void> => new Promise((done) => { setTimeout(done); });
