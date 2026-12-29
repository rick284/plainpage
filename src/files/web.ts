import { Readability } from '@mozilla/readability';
import { parsed, partsOf, type Part } from '../text/html';
import { Refused } from './bring';
import { wordFrom } from './word';

const MOST_PICTURES = 30, AT_ONCE = 4;
/** Smaller than this is an icon or a counter, not a picture. */
const SMALLEST = 60;
const WIDEST = 1400;
/** An article shorter than this is probably only a heading or a notice. */
const SHORT = 500;

export const PRINT = 'Open it in the browser, choose Print, then Save as PDF, and bring that in.';
const SAYS: Record<string, string> = {
  'signed-out': 'Web pages need Google connected. Go to Settings, then Connect Google.',
  settings: 'Web pages need Google connected. Go to Settings, then Connect Google.',
  address: 'That address cannot be fetched.',
  large: 'That page is larger than 10 MB.',
  refused: `That site would not hand over the page. ${PRINT}`,
};

/** The one web address in some text, such as what a browser shares. */
export function linkIn(text: string): string | null {
  const found = /https?:\/\/[^\s<>"]+/i.exec(text)?.[0]?.replace(/[.,;:!?'\u201d\u2019]+$/, '');
  const link = found?.endsWith(')') && !found.includes('(') ? found.slice(0, -1) : found;
  return link && URL.canParse(link) ? link : null;
}
/** Text that is one address and nothing else. `www.` counts too. */
export function onlyLink(text: string): string | null {
  const one = text.trim();
  if (/\s/.test(one)) return null;
  return linkIn(one) === one ? one : /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(one) && URL.canParse(`https://${one}`) ? `https://${one}` : null;
}

interface Reply { url: string; type: string; bytes: Uint8Array }
async function get(url: string): Promise<Reply> {
  let reply: Response;
  try {
    reply = await fetch('/api/fetch-page', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url }), signal: AbortSignal.timeout(40_000) });
  } catch { throw new Refused(navigator.onLine ? 'That page did not answer. Try again.' : 'Offline. Fetching a web page needs a connection.'); }
  if (!reply.ok) {
    const { error } = await reply.json().catch(() => ({})) as { error?: string };
    throw new Refused(SAYS[error ?? ''] ?? 'That page did not answer. Check the address and try again.');
  }
  return { url: reply.headers.get('x-page-url') || url, type: reply.headers.get('x-page-type') ?? '', bytes: new Uint8Array(await reply.arrayBuffer()) };
}

function textOf({ bytes, type }: Reply): string {
  const named = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(new TextDecoder('latin1').decode(bytes.subarray(0, 4096)))?.[1] ?? 'utf-8';
  try { return new TextDecoder(named).decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

export interface Article { url: string; title: string; from: string; parts: Part[]; simpler: boolean; short: boolean }

/** Finds the article in a page. The page is only ever parsed off screen: nothing in it runs or loads. */
export function articleIn(html: string, url: string): Article {
  const doc = parsed(html);
  // Its own addresses are written out in full while it is still known where it came from.
  for (const img of doc.querySelectorAll('img')) {
    const src = ['data-src', 'data-original', 'data-lazy-src', 'src'].map((n) => img.getAttribute(n)).find((v) => v && !v.startsWith('data:'));
    const full = src ? URL.parse(src.trim(), url) : null;
    for (const { name } of [...img.attributes]) if (name !== 'alt') img.removeAttribute(name);
    if (full && /^https?:$/.test(full.protocol)) img.setAttribute('src', full.href); else img.remove();
  }
  const name = doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content');
  const found = new Readability(doc, { maxElemsToParse: 60_000 }).parse(), title = (found?.title || doc.title || new URL(url).hostname).replace(/\s+/g, ' ').trim().slice(0, 200);
  const { parts, simpler } = found?.content ? partsOf(parsed(found.content).body) : { parts: [], simpler: false };
  // The title is written above, once.
  const first = parts[0];
  if (first && 'draft' in first && first.draft.runs.map((r) => r.text).join('').trim() === title) parts.shift();
  const words = parts.reduce((n, p) => n + ('draft' in p ? p.draft.runs.reduce((m, r) => m + r.text.length, 0) : 0), 0);
  return { url, title, from: (name || new URL(url).hostname.replace(/^www\./, '')).trim().slice(0, 100), parts, simpler, short: words < SHORT };
}

/** What is at an address: an article, or a file such as a PDF or a picture. */
export async function fetchLink(link: string): Promise<Article | File> {
  const reply = await get(link), start = new TextDecoder('latin1').decode(reply.bytes.subarray(0, 1024));
  if (/html/i.test(reply.type) || /^\s*(<!--[\s\S]*?-->\s*)*<(!doctype html|html|head)/i.test(start)) return articleIn(textOf(reply), reply.url);
  let name = new URL(reply.url).pathname.split('/').at(-1) || 'File';
  try { name = decodeURIComponent(name); } catch { /* Left as it is. */ }
  return new File([reply.bytes as BlobPart], name);
}

/** A picture from the page, drawn again here, so only its dots go any further. */
async function pictureAt(src: string): Promise<{ data: Uint8Array; width: number; height: number } | null> {
  try {
    const { bytes } = await get(src), bitmap = await createImageBitmap(new Blob([bytes as BlobPart]));
    if (bitmap.width < SMALLEST || bitmap.height < SMALLEST) return null;
    const k = Math.min(1, WIDEST / bitmap.width), canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * k);
    canvas.height = Math.round(bitmap.height * k);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    return blob && { data: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height };
  } catch { return null; }
}

/** The article as a Word file, for Google to turn into pages. Its title, address and today's date go at the top. */
export async function articleFile({ title, url, from, parts }: Article): Promise<{ file: Blob; missing: number }> {
  const wanted = [...new Set(parts.flatMap((p) => ('picture' in p ? [p.picture] : [])))], pictures = new Map<string, Awaited<ReturnType<typeof pictureAt>>>();
  const queue = wanted.slice(0, MOST_PICTURES);
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let src = queue.shift(); src; src = queue.shift()) pictures.set(src, await pictureAt(src)); }));
  const day = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  const file = await wordFrom(title, [`${from}. Saved ${day}.`, url], parts.flatMap((p): Parameters<typeof wordFrom>[2][number][] => {
    if ('draft' in p) return [p.draft];
    const picture = pictures.get(p.picture);
    return picture ? [{ ...picture, alt: p.alt }] : [];
  }));
  return { file, missing: wanted.filter((w) => !pictures.get(w)).length };
}
