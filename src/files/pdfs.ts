import type { PDFDocumentProxy } from 'pdfjs-dist';

/** Pieces of PDF.js that are copied beside the app by vite.config.ts. */
const PARTS = '/pdf/';

/** A line or part of a line of words. Its place is a share of the page's width and height. */
export interface Words { text: string; x: number; y: number; w: number; h: number; end: boolean }
export type Turn = 0 | 90 | 180 | 270;
export interface Area { x: number; y: number; w: number; h: number }

export class PdfProblem extends Error { constructor(readonly kind: 'locked' | 'broken') { super(kind); } }

let library: Promise<typeof import('pdfjs-dist')> | null = null;
function load(): Promise<typeof import('pdfjs-dist')> {
  library ??= import('pdfjs-dist/legacy/build/pdf.min.mjs').then((lib) => {
    lib.GlobalWorkerOptions.workerSrc = `${PARTS}worker.js`;
    // Drawing happens in a worker too, so a heavy page cannot hold up the pen.
    lib.GlobalWorkerOptions.rendererSrc = `${PARTS}renderer.js`;
    return lib;
  }).catch((error: unknown) => { library = null; throw error; });
  return library;
}

/** One open PDF. Nothing here can change the file. */
export class Pdf {
  private constructor(private readonly doc: PDFDocumentProxy) {}

  static async open(bytes: Uint8Array): Promise<Pdf> {
    const lib = await load();
    // The bytes are handed over to the worker, so it gets a copy. Scripts inside a PDF are never run.
    const task = lib.getDocument({
      data: bytes.slice(), standardFontDataUrl: `${PARTS}fonts/`, cMapUrl: `${PARTS}cmaps/`, wasmUrl: `${PARTS}codecs/`,
      // The page's security rules do not allow WebAssembly. PDF.js has plain versions of the parts that use it.
      useWasm: false, enableXfa: false, useSystemFonts: false, verbosity: 0,
    });
    try { return new Pdf(await task.promise); } catch (error) {
      void task.destroy();
      throw new PdfProblem((error as Error).name === 'PasswordException' ? 'locked' : 'broken');
    }
  }

  get count(): number { return this.doc.numPages; }

  /** In points, 72 to the inch, the right way up and cropped as the file says. */
  async size(page: number): Promise<{ width: number; height: number }> {
    const { width, height } = (await this.doc.getPage(page)).getViewport({ scale: 1 });
    return { width, height };
  }

  /** Draws part of a page, `across` pixels for its whole width. `turn` is on top of the file's own. */
  async draw(page: number, turn: Turn, across: number, area: Area): Promise<HTMLCanvasElement> {
    const sheet = await this.doc.getPage(page), rotation = (sheet.rotate + turn) % 360;
    const scale = across / sheet.getViewport({ scale: 1, rotation }).width;
    const whole = sheet.getViewport({ scale, rotation });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(whole.width * area.w));
    canvas.height = Math.max(1, Math.round(whole.height * area.h));
    const viewport = sheet.getViewport({ scale, rotation, offsetX: -whole.width * area.x, offsetY: -whole.height * area.y });
    await sheet.render({ canvas, viewport }).promise;
    return canvas;
  }

  async words(page: number, turn: Turn = 0): Promise<Words[]> {
    const sheet = await this.doc.getPage(page), view = sheet.getViewport({ scale: 1, rotation: (sheet.rotate + turn) % 360 });
    const { items } = await sheet.getTextContent();
    const [a, b, c, d, e, f] = view.transform as [number, number, number, number, number, number];
    return items.flatMap((item) => {
      if (!('str' in item)) return [];
      const [ia, ib, ic, id, x, y] = item.transform as [number, number, number, number, number, number];
      const long = Math.hypot(ia, ib) || 1, high = Math.hypot(ic, id) || 1, h = item.height || high;
      // From just under the letters to just over them, along the way they run.
      const corners = [[0, -0.22], [1, -0.22], [1, 0.8], [0, 0.8]].map(([along, up]) => {
        const px = x + (ia / long) * item.width * along! + (ic / high) * h * up!, py = y + (ib / long) * item.width * along! + (id / high) * h * up!;
        return [(a * px + c * py + e) / view.width, (b * px + d * py + f) / view.height] as const;
      });
      const xs = corners.map((p) => p[0]), ys = corners.map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys);
      return [{ text: item.str, x: x0, y: y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0, end: item.hasEOL }];
    });
  }

  close(): void { void this.doc.loadingTask.destroy(); }
}

export const textOf = (words: readonly Words[]) => words.map((w) => w.text + (w.end ? '\n' : '')).join('').trim();
