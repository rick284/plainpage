import type { Bounds } from './brush';

const RULE = '#C9C4B6';
const TEXT = '#5E5B54';
const MARGIN = 96;

/** Draws a page's printed lines, in page units. Only what falls inside `area` is drawn. */
export function drawPaper(ctx: CanvasRenderingContext2D, paper: string, width: number, height: number, area: Bounds): void {
  // The pocket page is narrower, so its lines sit closer to the edge.
  const small = width < 1200;
  const margin = small ? MARGIN / 2 : MARGIN;
  ctx.save();
  ctx.strokeStyle = RULE;
  ctx.fillStyle = TEXT;
  ctx.lineWidth = 1.5;
  ctx.font = '400 24px Inter, sans-serif';
  ctx.beginPath();
  const across = (y: number, x0 = 0, x1 = width) => {
    if (y < area.y0 - 2 || y > area.y1 + 2) return;
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
  };
  const down = (x: number, y0 = 0, y1 = height) => { ctx.moveTo(x, y0); ctx.lineTo(x, y1); };
  const label = (text: string, x: number, y: number) => { if (y > area.y0 - 40 && y < area.y1 + 40) ctx.fillText(text, x, y); };

  switch (paper) {
    case 'ruled-narrow': case 'ruled-wide': {
      const step = paper === 'ruled-narrow' ? 56 : 80;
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
    case 'day': {
      label('Day', margin, 88);
      across(112, margin, width - margin);
      const step = Math.floor((height - 160) / 15);
      for (let hour = 7; hour <= 20; hour++) {
        const y = 112 + (hour - 6) * step;
        label(`${hour}:00`, margin, y - 12);
        across(y, margin + 104, width - margin);
      }
      down(margin + 104, 112, 112 + 14 * step);
      break;
    }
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
