import type { Placed } from '../model/types';

/** A card is laid out at this height, then drawn at whatever height it has. Pulling its side shows more of the name. */
const HIGH = 144;
const PAPER = '#F6F3EA', INK = '#1F1E1C', QUIET = '#5B5952';
/** Addresses inside the app: the page a picture was taken from. */
const PAGE = '#/page/';

type Card = Pick<Placed, 'w' | 'h' | 'title' | 'url' | 'file'>;
export const isCard = (o?: Pick<Placed, 'kind'>): boolean => o?.kind === 'card';
export const pageLink = (page: string): string => PAGE + page;
export const pageIn = (url?: string): string | null => (url?.startsWith(PAGE) ? url.slice(PAGE.length) : null);
/** An address on the web, or null. Anything else in a card, such as a script, is never followed. */
export function webLink(url?: string): string | null {
  return url && /^https?:/i.test(url) && URL.canParse(url) ? new URL(url).href : null;
}
/** What kind of thing it is, under its name. */
export function cardDetail({ url, title }: Pick<Card, 'url' | 'title'>): string {
  const link = webLink(url);
  if (link) return new URL(link).hostname.replace(/^www\./, '');
  const ending = /\.([a-z0-9]{1,8})$/i.exec(title)?.[1];
  return ending ? `${ending.toUpperCase()} file` : 'File';
}
export const cardSize = (page: { width: number }): { w: number; h: number } => ({ w: Math.min(760, page.width * 0.6), h: page.width < 1200 ? 112 : HIGH });

/** Painted at its own top left corner. */
export function paintCard(ctx: CanvasRenderingContext2D, o: Card): void {
  const k = o.h / HIGH, wide = o.w / k, link = webLink(o.url) !== null;
  ctx.save();
  ctx.scale(k, k);
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, wide, HIGH);
  ctx.strokeStyle = QUIET;
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, wide - 2, HIGH - 2);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3;
  ctx.beginPath();
  // An arrow out of a box for a link, and a sheet with its corner folded for a file.
  for (const [x, y, first] of link
    ? [[56, 56, 1], [34, 56], [34, 100], [78, 100], [78, 78], [54, 80, 1], [82, 52], [64, 52, 1], [82, 52], [82, 70]] as const
    : [[64, 42, 1], [36, 42], [36, 102], [80, 102], [80, 58], [64, 42], [64, 58], [80, 58]] as const) if (first) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  ctx.stroke();
  const room = wide - 108 - 20, line = (text: string, y: number, font: string, color: string) => {
    ctx.font = font;
    ctx.fillStyle = color;
    if (room > 20) ctx.fillText(fitted(ctx, text, room), 108, y);
  };
  line(o.title, 68, '500 34px Inter, sans-serif', INK);
  line(cardDetail(o), 110, '26px Inter, sans-serif', QUIET);
  ctx.restore();
}

function fitted(ctx: CanvasRenderingContext2D, text: string, room: number): string {
  if (ctx.measureText(text).width <= room) return text;
  const letters = [...text.slice(0, 400)];
  let low = 0, high = letters.length;
  while (low < high) { const mid = (low + high + 1) >> 1; if (ctx.measureText(`${letters.slice(0, mid).join('')}…`).width <= room) low = mid; else high = mid - 1; }
  return `${letters.slice(0, low).join('').trimEnd()}…`;
}
