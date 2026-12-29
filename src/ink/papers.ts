import type { Page } from '../model/types';
import { bareHeight, bareWidth } from '../model/make';
import { readPlanner } from '../model/planner';
import type { Bounds } from './brush';
import { drawPlanner } from './planners';

const RULE = '#C9C4B6';
const TEXT = '#5E5B54';
const MARGIN = 96;
const RED = '#D29C94';

/** Spacing of printed lines, for anything that must land on them. */
export const LINE_STEPS: Readonly<Record<string, number>> = { 'ruled-narrow': 56, 'ruled-standard': 64, 'ruled-wide': 80, 'margin-narrow': 56, 'margin-standard': 64, 'margin-wide': 80, grid: 54, dotted: 54, 'margin-grid': 54, 'margin-dotted': 54, checklist: 80, meeting: 72 };

export const marginOf = (width: number) => (width < 1200 ? MARGIN / 2 : MARGIN);
/** Where the line down the left of a page with a margin falls: 25 mm in, or 14 mm on a pocket page. */
export const marginLine = (width: number) => (width < 1200 ? 126 : 225);
export const HEADING_FONTS = {
  title: '500 44px Newsreader, serif', detail: '400 26px Inter, sans-serif', body: '400 28px Inter, sans-serif',
} as const;
/** The meeting paper's own lines for a title and people, which a printed heading takes the place of. */
const MEETING_TOP = 200;

/** Everything printed on a page: its heading, if it has one, then its paper below. */
export function drawPrint(ctx: CanvasRenderingContext2D, page: Pick<Page, 'paper' | 'width' | 'height' | 'heading' | 'space'>, area: Bounds): void {
  const { space } = page;
  if (space) {
    // Margins added to it stay blank.
    const { space: _, ...rest } = page, bare = { ...rest, width: bareWidth(page), height: bareHeight(page) };
    ctx.save();
    ctx.translate(space.left, space.top);
    ctx.beginPath();
    ctx.rect(0, 0, bare.width, bare.height);
    ctx.clip();
    drawPrint(ctx, bare, { x0: area.x0 - space.left, x1: area.x1 - space.left, y0: area.y0 - space.top, y1: area.y1 - space.top });
    ctx.restore();
    return;
  }
  const { paper, width, height, heading } = page;
  if (!heading) { drawPaper(ctx, paper, width, height, area); return; }
  const top = heading.height, up = paper === 'meeting' ? MEETING_TOP : 0;
  ctx.save();
  for (const { text, y, style } of heading.lines) {
    if (y < area.y0 - 60 || y > area.y1 + 60) continue;
    ctx.font = HEADING_FONTS[style];
    ctx.fillStyle = style === 'detail' ? TEXT : '#1F1E1C';
    ctx.fillText(text, marginOf(width), y);
  }
  ctx.beginPath();
  ctx.rect(0, top - 1, width, height - top + 1);
  ctx.clip();
  ctx.strokeStyle = RULE;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, top);
  ctx.lineTo(width, top);
  ctx.stroke();
  ctx.translate(0, top - up);
  drawPaper(ctx, paper, width, height - top + up, { x0: area.x0, x1: area.x1, y0: area.y0 - top + up, y1: area.y1 - top + up });
  ctx.restore();
}

/** Draws a page's printed lines, in page units. Only what falls inside `area` is drawn. */
export function drawPaper(ctx: CanvasRenderingContext2D, paper: string, width: number, height: number, area: Bounds): void {
  // The pocket page is narrower, so its lines sit closer to the edge.
  const margin = marginOf(width);
  ctx.save();
  if (paper.startsWith('margin-')) {
    ctx.beginPath();
    ctx.strokeStyle = RED;
    ctx.lineWidth = 2.5;
    ctx.moveTo(marginLine(width), 0);
    ctx.lineTo(marginLine(width), height);
    ctx.stroke();
    if (/plain|grid|dotted/.test(paper)) paper = paper.slice('margin-'.length);
  }
  ctx.strokeStyle = RULE;
  ctx.fillStyle = TEXT;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  const across = (y: number, x0 = 0, x1 = width) => {
    if (y < area.y0 - 2 || y > area.y1 + 2) return;
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
  };
  const down = (x: number, y0 = 0, y1 = height) => { ctx.moveTo(x, y0); ctx.lineTo(x, y1); };
  const label = (text: string, x: number, y: number, size = 24) => {
    if (y <= area.y0 - 40 || y >= area.y1 + 40) return;
    ctx.font = `400 ${size}px Inter, sans-serif`;
    ctx.fillText(text, x, y);
  };
  const planner = readPlanner(paper);
  if (planner) drawPlanner({ across, down, label }, planner, width, height, margin);

  switch (paper) {
    case 'ruled-narrow': case 'ruled-standard': case 'ruled-wide': case 'margin-narrow': case 'margin-standard': case 'margin-wide': {
      const step = LINE_STEPS[paper]!;
      for (let y = step * 2; y < height; y += step) across(y);
      break;
    }
    case 'grid':
      for (let y = 54; y < height; y += 54) across(y);
      for (let x = 54; x < width; x += 54) down(x);
      break;
    case 'dotted': {
      ctx.fillStyle = RULE;
      const step = 54;
      for (let y = Math.max(step, Math.floor(area.y0 / step) * step); y < Math.min(height, area.y1 + step); y += step) {
        for (let x = Math.max(step, Math.floor(area.x0 / step) * step); x < Math.min(width, area.x1 + step); x += step) {
          ctx.rect(x - 2, y - 2, 4, 4);
        }
      }
      ctx.fill();
      ctx.restore();
      return;
    }
    case 'checklist':
      for (let y = 160; y < height; y += 80) {
        across(y, margin + 64, width - margin);
        if (y > area.y0 - 80 && y < area.y1 + 80) ctx.rect(margin, y - 44, 36, 36);
      }
      break;
    case 'meeting': {
      const actions = Math.round(height * 0.68);
      label('Meeting', margin, 88);
      across(112, margin, width - margin);
      label('People', margin, 168);
      across(192, margin, width - margin);
      label('Notes', margin, 248);
      for (let y = 328; y < actions - 60; y += 72) across(y, margin, width - margin);
      label('Actions', margin, actions);
      for (let y = actions + 80; y < height - 40; y += 80) {
        across(y, margin + 64, width - margin);
        ctx.rect(margin, y - 44, 36, 36);
      }
      break;
    }
  }
  ctx.stroke();
  ctx.restore();
}
