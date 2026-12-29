import { finished, inOrder, paintDrawn, type Drawn } from '../ink/drawn';
import { webLink } from '../ink/cards';
import { lies, ready } from '../ink/pictures';
import { toScreen } from '../ink/place';
import { behindWords } from '../ink/stack';
import { drawText, type TextLayout } from '../text/layout';
import { bareHeight, bareWidth, printSize } from '../model/make';
import type { Page } from '../model/types';
import { spread } from './backdrops';
import type { PDFDocument as Source, PDFPage } from 'pdf-lib';

/** Pixels across a page. Enough to print sharply at A4. */
const WIDTH = 1654;
const TALLEST = 12000;
/** So that a page with very many things in turn does not make a huge file. */
const MOST_RUNS = 8;

export interface FlatPage { page: Page; ink: readonly Drawn[]; text: TextLayout | null }

const bytesOf = async (canvas: HTMLCanvasElement, type: string, quality?: number) => {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  if (!blob) throw new Error('A page could not be drawn');
  return new Uint8Array(await blob.arrayBuffer());
};

/** Ink on its own, see-through, or on white for the kinds that darken what is under them. */
function layer({ width, height }: Page, white: boolean, paint: (ctx: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const canvas = document.createElement('canvas'), k = Math.min(WIDTH / width, TALLEST / height);
  canvas.width = Math.round(width * k);
  canvas.height = Math.round(height * k);
  const ctx = canvas.getContext('2d')!;
  if (white) { ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
  ctx.setTransform(k, 0, 0, k, 0, 0);
  paint(ctx);
  return canvas;
}

/**
 * One PDF of a whole note, with the ink on the pages. Pages made from a PDF keep their own words and
 * drawings sharp, with the ink laid on top. `pages` gives one at a time, so a long note does not fill the memory.
 */
export async function flatPdf(title: string, pages: AsyncIterable<FlatPage>, read: (sha: string) => Promise<Blob | null>): Promise<Blob> {
  const { BlendMode, degrees, PDFDocument, PDFString, rgb } = await import('pdf-lib');
  const out = await PDFDocument.create();
  out.setTitle(title);
  out.setProducer('Plainpage');
  const originals = new Map<string, Promise<Source | null>>();
  const original = (sha: string) => {
    let doc = originals.get(sha);
    if (!doc) {
      doc = read(sha).then(async (blob) => {
        if (!blob) throw new Error('A file in this note is not on this device yet');
        // Some PDFs only PDF.js can read. Those pages are sent as pictures.
        return blob.type === 'application/pdf' ? PDFDocument.load(new Uint8Array(await blob.arrayBuffer()), { updateMetadata: false }).catch(() => null) : null;
      });
      originals.set(sha, doc);
    }
    return doc;
  };

  /** Cards for web pages can be followed from the PDF. `place` turns a spot on the page into points on the sheet. */
  const follow = (sheet: PDFPage, { layers }: Page, ink: readonly Drawn[], place: (x: number, y: number) => [number, number]) => {
    for (const { picture: o } of inOrder({ layers }, ink)) {
      const link = o?.kind === 'card' ? webLink(o.url) : null;
      if (!o || !link) continue;
      const spots = [[0, 0], [o.w, 0], [o.w, o.h], [0, o.h]].map(([x, y]) => { const p = toScreen(lies(o), { x: x!, y: y! }); return place(p.x, p.y); });
      const across = spots.map(([x]) => x), up = spots.map(([, y]) => y);
      const uri = PDFString.of(link.replace(/[()\\]/g, (c) => `%${c.charCodeAt(0).toString(16)}`));
      sheet.node.addAnnot(out.context.register(out.context.obj({
        Type: 'Annot', Subtype: 'Link', Rect: [Math.min(...across), Math.min(...up), Math.max(...across), Math.max(...up)], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: uri },
      })));
    }
  };

  for await (const { page, ink, text } of pages) {
    const b = page.background, from = b && (await original(b.file));
    if (!b || !from) {
      const width = Math.round(Math.min(WIDTH, (TALLEST * page.width) / page.height));
      const picture = await out.embedJpg(await bytesOf(await finished(page, ink, width, text), 'image/jpeg', 0.85));
      const { width: w, height: h } = printSize(page);
      const sheet = out.addPage([w, h]);
      sheet.drawImage(picture, { x: 0, y: 0, width: w, height: h });
      follow(sheet, page, ink, (x, y) => [(x * w) / page.width, h - (y * h) / page.height]);
      continue;
    }
    const [sheet] = await out.copyPages(from, [b.page - 1]);
    const box = sheet!.getCropBox(), own = ((sheet!.getRotation().angle % 360) + 360) % 360, turn = (own + b.rotate) % 360;
    const side = turn % 180 !== 0, wide = side ? box.height : box.width, high = side ? box.width : box.height;
    // From page units to points on the page as it is seen, then to the file's own directions.
    const at = spread(page, high / wide), k = wide / at.w;
    const place = (x: number, y: number): [number, number] => {
      const sx = (x - at.x) * k, sy = (y - at.y) * k;
      if (turn === 90) return [box.x + sy, box.y + sx];
      if (turn === 180) return [box.x + box.width - sx, box.y + sy];
      if (turn === 270) return [box.x + box.width - sy, box.y + box.height - sx];
      return [box.x + sx, box.y + box.height - sy];
    };
    const [x0, y0] = place(0, 0), [x1, y1] = place(page.width, page.height);
    const edge = [Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)] as const;
    sheet!.setMediaBox(...edge);
    sheet!.setCropBox(...edge);
    sheet!.setRotation(degrees(turn));
    out.addPage(sheet);
    if (page.space) {
      // What a printer trims off lies outside the page. It must not show in the margins.
      const { left, top } = page.space, right = left + bareWidth(page), foot = top + bareHeight(page);
      for (const [ax, ay, bx, by] of [[0, 0, page.width, top], [0, foot, page.width, page.height], [0, 0, left, page.height], [right, 0, page.width, page.height]] as const) {
        if (bx - ax < 1 || by - ay < 1) continue;
        const [px, py] = place(ax, ay), [qx, qy] = place(bx, by);
        sheet!.drawRectangle({ x: Math.min(px, qx), y: Math.min(py, qy), width: Math.abs(qx - px), height: Math.abs(qy - py), color: rgb(1, 1, 1) });
      }
    }
    follow(sheet!, page, ink, place);
    const ordered = inOrder(page, ink), darkens = (d: Drawn) => d.stroke.tool === 'highlighter' || d.stroke.tool === 'shader';
    // Its lower left corner as seen, and turned so that it is upright once the page is.
    const [x, y] = place(0, page.height), size = { x, y, width: page.width * k, height: page.height * k, rotate: degrees(turn) };
    const pictures = ordered.filter((d) => d.picture), whole = { x0: 0, y0: 0, x1: page.width, y1: page.height };
    if (pictures.length > 0) await ready({ width: page.width, height: page.height }, pictures, Math.min(WIDTH / page.width, TALLEST / page.height), null);
    const paint = async (list: readonly Drawn[], dark: boolean, words: TextLayout | null = null) => {
      if (list.length === 0 && !words) return;
      const picture = await out.embedPng(await bytesOf(layer(page, dark, (ctx) => { if (words) drawText(ctx, words, whole); for (const d of list) paintDrawn(ctx, d, whole); }), 'image/png'));
      sheet!.drawImage(picture, { ...size, ...(dark ? { blendMode: BlendMode.Multiply } : {}) });
    };
    const under = ordered.filter((d) => behindWords(page, d)), over = ordered.slice(under.length);
    if (!ordered.some((d) => (d.picture ?? d.stroke).z)) {
      await paint(pictures, false);
      await paint(ordered.filter(darkens), true);
      await paint(ordered.filter((d) => !d.picture && !darkens(d)), false, text);
      continue;
    }
    // Things were moved over and under each other, so each run that is laid down alike is a picture of its own.
    const runs = (list: readonly Drawn[]) => {
      const all: Drawn[][] = [];
      for (const d of list) { const last = all.at(-1); if (last && (darkens(last[0]!) === darkens(d) || all.length >= MOST_RUNS)) last.push(d); else all.push([d]); }
      return all;
    };
    for (const run of runs(under)) await paint(run, darkens(run[0]!));
    await paint([], false, text);
    for (const run of runs(over)) await paint(run, darkens(run[0]!));
  }
  return new Blob([(await out.save()) as BlobPart], { type: 'application/pdf' });
}
