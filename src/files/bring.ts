import { ulid } from '../model/id';
import { itemOps } from '../model/make';
import { orderBetween } from '../model/order';
import type { Asset, Id, Page } from '../model/types';
import type { NewOp } from '../store/store';
import { Pdf, PdfProblem, textOf } from './pdfs';
import { openPhoto, sized } from './photos';
import { MOST_BYTES, shaOf, sizeText, type Shelf } from './shelf';

/** Page units in a point. The same scale as our own paper, so A4 is A4. */
const PER_POINT = (25.4 / 72) * 9;
/** As narrow as A6 and as wide as A3 on its side. Outside that, pens would look far too thick or thin. */
const NARROWEST = 945, WIDEST = 3780;
const THUMB = 200;

/** Something to tell the person, in plain words. */
export class Refused extends Error {}

export interface Brought { asset: Asset; /** The Word file or the like that it was made from. */ from?: Asset; /** The size of each page, in page units. */ sizes: { width: number; height: number }[] }

export function pageSize({ width, height }: { width: number; height: number }): { width: number; height: number } {
  const w = Math.round(Math.min(WIDEST, Math.max(NARROWEST, width * PER_POINT)));
  return { width: w, height: Math.round((w * height) / width) };
}

/** Photos have no true size, so the long side is made as long as A4. */
export function photoSize({ width, height }: { width: number; height: number }): { width: number; height: number } {
  const w = Math.max(NARROWEST, Math.round((2673 * width) / Math.max(width, height)));
  return { width: w, height: Math.round((w * height) / width) };
}

const starts = (bytes: Uint8Array, text: string, within = 0) => {
  for (let at = 0; at <= within; at++) if ([...text].every((c, i) => bytes[at + i] === c.charCodeAt(0))) return true;
  return false;
};
/** Goes by what is inside, because names and types given by other apps are often wrong. */
export function kindOf(bytes: Uint8Array): string | null {
  // The heading may be a little way in.
  if (starts(bytes, '%PDF-', 1024)) return 'application/pdf';
  if (starts(bytes, '\u00ff\u00d8\u00ff')) return 'image/jpeg';
  if (starts(bytes, '\u0089PNG')) return 'image/png';
  if (starts(bytes, 'RIFF') && starts(bytes.subarray(8), 'WEBP')) return 'image/webp';
  if (starts(bytes.subarray(4), 'ftyp') && /^(hei[cfmsx]|hev[cx]|mif1|msf1)/.test(String.fromCharCode(...bytes.subarray(8, 12)))) return 'image/heic';
  return null;
}

/** Whether a file says by its name that it is one of the kinds the app can use. If it is not one inside, it is damaged. */
export const shouldOpen = (name: string): boolean => /\.(pdf|jpe?g|png|webp|hei[cf]|docx?|pptx?|xlsx?)$/i.test(name);

export function checkSize(bytes: number, name: string): void {
  if (bytes > MOST_BYTES) throw new Refused(`${name} is ${sizeText(bytes)}. The most a file can be is ${sizeText(MOST_BYTES)}.`);
}

/** Puts a file of any kind safely on this device, as it is. */
export async function store(shelf: Shelf, file: Blob, name: string, mime: string, origin: Asset['origin']): Promise<Asset> {
  checkSize(file.size, name);
  const bytes = new Uint8Array(await file.arrayBuffer()), sha256 = await shaOf(bytes);
  if (!(await shelf.has(sha256))) await shelf.put(sha256, new Blob([bytes as BlobPart], { type: mime }));
  return { sha256, mime, name, bytes: bytes.length, origin };
}

export const assetOps = ({ asset, from }: Brought): NewOp[] => [...(from ? [{ t: 'asset.put' as const, a: from }] : []), { t: 'asset.put', a: asset }];

/** Checks a file, reads its pages and puts it safely on this device. Nothing refers to it yet. */
export async function bringIn(shelf: Shelf, file: Blob, name: string, origin: Asset['origin'], from?: Asset): Promise<Brought> {
  checkSize(file.size, name);
  const bytes = new Uint8Array(await file.arrayBuffer()), mime = kindOf(bytes);
  if (!mime) throw new Refused(`${name} is not a PDF or a photo.`);
  const sizes = mime === 'application/pdf' ? await pagesIn(bytes, name) : [await photoIn(new Blob([bytes as BlobPart], { type: mime }), name)];
  const asset = await store(shelf, new Blob([bytes as BlobPart]), name, mime, origin);
  return { asset: { ...asset, ...(from ? { derivedFrom: from.sha256 } : {}) }, ...(from ? { from } : {}), sizes };
}

async function photoIn(blob: Blob, name: string): Promise<{ width: number; height: number }> {
  try { return photoSize(await openPhoto(blob)); } catch {
    throw new Refused(blob.type === 'image/heic' ? `${name} is a HEIC photo, which this browser cannot open. Save or share it as a JPG, then bring that in.` : `${name} is damaged and could not be opened.`);
  }
}

async function pagesIn(bytes: Uint8Array, name: string): Promise<Brought['sizes']> {
  let pdf: Pdf;
  try { pdf = await Pdf.open(bytes); } catch (error) {
    if (!(error instanceof PdfProblem)) throw error;
    throw new Refused(error.kind === 'locked' ? `${name} has a password. Save a copy without one, then bring that in.` : `${name} is damaged and could not be opened.`);
  }
  try {
    const sizes: Brought['sizes'] = [];
    for (let n = 1; n <= pdf.count; n++) sizes.push(pageSize(await pdf.size(n)));
    return sizes;
  } finally { pdf.close(); }
}

/** Pages with the file behind them. `numbers` count from 1. */
export function pagesFrom({ asset, sizes }: Brought, item: Id, numbers: readonly number[], after: string | null = null, before: string | null = null): Page[] {
  let order = after;
  return numbers.map((page) => {
    order = orderBetween(order, before);
    return { id: ulid(), item, order, ...sizes[page - 1]!, paper: 'plain', textWidth: 'full', layers: [{ id: ulid(), name: 'Ink', visible: true }], background: { file: asset.sha256, page, rotate: 0 } };
  });
}

/** A document of its own, with some or all pages of the file. */
export function documentOf(brought: Brought, parent: Id | null, numbers: readonly number[], name?: string): { id: Id; ops: NewOp[] } {
  const id = ulid(), title = name || brought.asset.name.replace(/\.[a-z0-9]{1,5}$/i, '').trim() || 'PDF';
  const pages = pagesFrom(brought, id, numbers);
  return { id, ops: [...assetOps(brought), ...itemOps(id, { kind: 'pdf', parent, title }), ...pages.map((p): NewOp => ({ t: 'page.put', p }))] };
}

/** "1-3, 7" as page numbers, in that order. Null when it makes no sense. */
export function pageNumbers(text: string, count: number): number[] | null {
  const out: number[] = [];
  for (const part of text.replace(/\s*[-–]\s*/g, '-').split(/[,;\s]+/).filter(Boolean)) {
    const match = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!match) return null;
    const from = Number(match[1]), to = Number(match[2] ?? match[1]);
    if (from < 1 || to < from || to > count) return null;
    for (let n = from; n <= to; n++) if (!out.includes(n)) out.push(n);
  }
  return out.length > 0 ? out : null;
}

/** The other way: 1, 2, 3, 7 as "1-3, 7". */
export function numbersText(numbers: readonly number[]): string {
  const runs: [number, number][] = [];
  for (const n of numbers) { const run = runs.at(-1); if (run && run[1] === n - 1) run[1] = n; else runs.push([n, n]); }
  return runs.map(([a, b]) => (a === b ? String(a) : `${a}-${b}`)).join(', ');
}

/** Reads the words and makes a small picture, for searching and for lists. */
export async function describe(shelf: Shelf, sha: string): Promise<void> {
  const blob = await shelf.get(sha);
  if (!blob || (await shelf.about(sha))) return;
  const small = async (picture: HTMLCanvasElement) => {
    const thumb = await new Promise<Blob | null>((resolve) => picture.toBlob(resolve, 'image/jpeg', 0.8));
    return thumb && new Uint8Array(await thumb.arrayBuffer());
  };
  if (blob.type.startsWith('image/')) {
    await shelf.putAbout({ sha, pages: 1, text: [''], thumb: await small(sized(await openPhoto(blob), THUMB)) });
    return;
  }
  if (blob.type !== 'application/pdf') { await shelf.putAbout({ sha, pages: 0, text: [], thumb: null }); return; }
  const pdf = await Pdf.open(new Uint8Array(await blob.arrayBuffer()));
  try {
    const text: string[] = [];
    for (let n = 1; n <= pdf.count; n++) text.push(textOf(await pdf.words(n).catch(() => [])));
    await shelf.putAbout({ sha, pages: pdf.count, text, thumb: await small(await pdf.draw(1, 0, THUMB, { x: 0, y: 0, w: 1, h: 1 })) });
  } finally { pdf.close(); }
}
