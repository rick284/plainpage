import { finished, inOrder, paintDrawn, type Drawn } from '../ink/drawn';
import { webLink } from '../ink/cards';
import { ready } from '../ink/pictures';
import type { Block, Page, Run } from '../model/types';
import type { Draft } from '../text/blocks';
import type { FlatPage } from './flat';
import type { ParagraphChild } from 'docx';

/** Word measures pictures in 96ths of an inch. This is A4 less its margins. */
const WIDE = 650, HIGH = 970;
/** Dots for each of those, so ink prints sharply. */
const SHARP = 2.5;
/** A step in from the left, half an inch as in Word. */
const STEP = 720;
const FONTS: Record<string, string> = { sans: 'Arial', hand: 'Segoe Print', mono: 'Consolas',
  // Each is laid out letter for letter like the one named here, so lines break in the same places.
  carlito: 'Calibri', arimo: 'Arial', tinos: 'Times New Roman', caladea: 'Cambria', gelasio: 'Georgia', garamond: 'Garamond', cousine: 'Courier New' };

const bytesOf = async (canvas: HTMLCanvasElement, type: string) => {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.88));
  if (!blob) throw new Error('A page could not be drawn');
  return new Uint8Array(await blob.arrayBuffer());
};

/** Ink and pictures on their own, cut to fit. */
async function inkPicture(page: Page, ink: readonly Drawn[]): Promise<{ data: Uint8Array; width: number; height: number; top: number }> {
  const x0 = Math.max(0, Math.min(...ink.map((d) => d.bounds.x0))), y0 = Math.max(0, Math.min(...ink.map((d) => d.bounds.y0)));
  const x1 = Math.min(page.width, Math.max(...ink.map((d) => d.bounds.x1))), y1 = Math.min(page.height, Math.max(...ink.map((d) => d.bounds.y1)));
  const w = Math.max(1, x1 - x0), high = Math.max(1, y1 - y0), k = Math.min(WIDE / page.width, HIGH / high), canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * k * SHARP);
  canvas.height = Math.ceil(high * k * SHARP);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(k * SHARP, 0, 0, k * SHARP, -x0 * k * SHARP, -y0 * k * SHARP);
  await ready({ width: page.width, height: page.height }, ink, k * SHARP, null);
  for (const d of inOrder(page, ink)) paintDrawn(ctx, d, { x0, y0, x1, y1 });
  return { data: await bytesOf(canvas, 'image/png'), width: Math.round(w * k), height: Math.round(high * k), top: y0 };
}

/** What both kinds of Word file are made with. */
async function maker() {
  const { Document, ExternalHyperlink, HeadingLevel, ImageRun, Packer, PageBreak, Paragraph, TextRun } = await import('docx');
  type Line = InstanceType<typeof Paragraph>;
  const picture = (type: 'png' | 'jpg', data: Uint8Array, width: number, height: number, alt: string) =>
    new Paragraph({ children: [new ImageRun({ type, data, transformation: { width, height }, altText: { name: alt, title: alt, description: alt } })] });
  const run = ({ text, bold, italic, underline, strike, color, font, mark, size, raise }: Run): ParagraphChild => new TextRun({
    text, ...(bold ? { bold } : {}), ...(italic ? { italics: true } : {}), ...(underline ? { underline: {} } : {}), ...(strike ? { strike: true } : {}), ...(raise === 'up' ? { superScript: true } : raise ? { subScript: true } : {}), ...(size ? { size: Math.round(size * 2) } : {}), ...(color ? { color: color.replace('#', '') } : {}), ...(font ? { font: FONTS[font]! } : {}), ...(mark ? { shading: { fill: mark.replace('#', '') } } : {}),
  });
  // Each list starts again from 1.
  let list = 0, was = '';
  const paragraph = ({ style, runs, checked, align, spacing, indent = 0 }: Pick<Block, 'style' | 'runs' | 'checked' | 'align' | 'spacing' | 'indent'>) => {
    if (style === 'numbered' && was !== 'numbered') list++;
    // What is set in further does not end the list it is under.
    if (style === 'numbered' || indent === 0) was = style;
    return new Paragraph({
      children: [...(style === 'checkbox' ? [new TextRun(checked ? '☑ ' : '☐ ')] : []), ...runs.map(run)],
      ...(align ? { alignment: align === 'justify' ? 'both' as const : align } : {}), ...(indent && style !== 'bullet' && style !== 'numbered' ? { indent: { left: indent * STEP } } : {}), ...(spacing ? { spacing: { line: Math.round(240 * spacing) } } : {}),
      ...(style === 'title' ? { heading: HeadingLevel.HEADING_1 } : style === 'heading' ? { heading: HeadingLevel.HEADING_2 } : {}),
      ...(style === 'bullet' ? { bullet: { level: indent } } : style === 'numbered' ? { numbering: { reference: 'numbers', level: indent, instance: list } } : {}),
    });
  };
  /** The next paragraph starts any list afresh. */
  const apart = () => { was = ''; };
  const margin = 1080;
  const file = (title: string, children: Line[]) => Packer.toBlob(new Document({
    title, creator: 'Plainpage', numbering: { config: [{ reference: 'numbers', levels: Array.from({ length: 9 }, (_, level) => ({ level, format: 'decimal' as const, text: `%${level + 1}.`, style: { paragraph: { indent: { left: 540 + level * STEP, hanging: 360 } } } })) }] },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: margin, bottom: margin, left: margin, right: margin } } }, children }],
  }));
  /** A picture cannot be followed, so the address of each card goes under it as words. */
  const links = (drawn: readonly Drawn[]) => drawn.flatMap(({ picture: o }) => {
    const link = o?.kind === 'card' ? webLink(o.url) : null;
    return o && link ? [new Paragraph({ children: [new ExternalHyperlink({ link, children: [new TextRun({ text: o.title, style: 'Hyperlink' })] })] })] : [];
  });
  return { links, HeadingLevel, PageBreak, Paragraph, TextRun, picture, paragraph, apart, file };
}

/** Paragraphs and pictures in order, under a title and a few lines about where they came from. */
export async function wordFrom(title: string, about: readonly string[], parts: readonly (Draft | { data: Uint8Array; width: number; height: number; alt: string })[]): Promise<Blob> {
  const { Paragraph, TextRun, picture, paragraph, apart, file } = await maker();
  return file(title, [
    paragraph({ style: 'title', runs: [{ text: title }] }),
    ...about.map((text) => new Paragraph({ children: [new TextRun({ text, color: '5B5952', size: 18 })] })),
    ...parts.map((p) => {
      if (!('data' in p)) return paragraph(p);
      apart();
      // No larger than it was, and never past the margins.
      const k = Math.min(1, WIDE / p.width, (HIGH * 0.7) / p.height);
      return picture('jpg', p.data, Math.round(p.width * k), Math.round(p.height * k), p.alt || 'Picture');
    }),
  ]);
}

/**
 * A new Word file. Typed words stay words. Ink goes in as a picture, after the paragraph it starts
 * beside. A page made from a file goes in whole, as a picture.
 */
export async function wordFile(title: string, pages: AsyncIterable<FlatPage>): Promise<Blob> {
  const { links, HeadingLevel, PageBreak, Paragraph, TextRun, picture, paragraph, apart, file } = await maker();
  const children: InstanceType<typeof Paragraph>[] = [];
  let first = true;
  for await (const { page, ink, text } of pages) {
    if (!first) children.push(new Paragraph({ children: [new PageBreak()] }));
    first = false;
    apart();
    const shown = inOrder(page, ink);
    if (page.background) {
      const k = Math.min(WIDE / page.width, HIGH / page.height), canvas = await finished(page, ink, Math.round(page.width * k * SHARP), text);
      children.push(picture('jpg', await bytesOf(canvas, 'image/jpeg'), Math.round(page.width * k), Math.round(page.height * k), 'A page with handwriting'), ...links(shown));
      continue;
    }
    for (const line of page.heading?.lines ?? []) children.push(new Paragraph({ children: [new TextRun(line.text)], ...(line.style === 'title' ? { heading: HeadingLevel.HEADING_1 } : {}) }));
    let drawn = shown.length > 0 ? await inkPicture(page, shown) : null;
    const put = () => { if (drawn) children.push(picture('png', drawn.data, drawn.width, drawn.height, 'Handwriting')); drawn = null; };
    for (const box of text?.boxes ?? []) {
      if (drawn && box.top > drawn.top) put();
      children.push(paragraph(box.block));
    }
    put();
    children.push(...links(shown));
  }
  return file(title, children);
}
