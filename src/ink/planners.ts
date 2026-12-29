import { addDays } from '../calendar/times';
import { DAYS, daysIn, MONTHS, titleOfPlanner, weeksOf, type Planner } from '../model/planner';

/** What a paper is drawn with. Lines gather into one path; words are drawn at once. */
export interface Print {
  across(y: number, x0?: number, x1?: number): void;
  down(x: number, y0?: number, y1?: number): void;
  label(text: string, x: number, y: number, size?: number): void;
}
/** Room at the left for the hours. */
const GUTTER = 104;
const TOP = 112, FOOT = 48;

export function drawPlanner({ across, down, label }: Print, planner: Planner, width: number, height: number, margin: number): void {
  const { kind, from, to, date } = planner, right = width - margin;
  label(titleOfPlanner(planner), margin, 88);
  if (kind === 'day') {
    across(TOP, margin, right);
    const step = Math.floor((height - TOP - FOOT) / (to - from + 2));
    for (let hour = from; hour <= to; hour++) {
      const y = TOP + (hour - from + 1) * step;
      label(`${hour}:00`, margin, y - 12);
      across(y, margin + GUTTER, right);
    }
    down(margin + GUTTER, TOP, TOP + (to - from + 1) * step);
  } else if (kind === 'week5' || kind === 'week7') {
    const days = daysIn(kind), left = margin + (width < 1200 ? 80 : GUTTER), wide = (right - left) / days, head = TOP + 56, step = (height - head - FOOT) / (to - from + 1), foot = height - FOOT;
    const short = wide < 170;
    for (let d = 0; d < days; d++) {
      const name = short ? DAYS[d]!.slice(0, 3) : DAYS[d]!, n = date ? ` ${Number(addDays(date, d).slice(8))}` : '';
      label(name + n, left + d * wide + 8, head - 18, wide < 110 ? 20 : 24);
      down(left + d * wide, TOP, foot);
    }
    down(right, TOP, foot);
    across(TOP, left, right);
    // Each hour's name is just under the line where it begins.
    for (let hour = from; hour <= to; hour++) {
      const y = head + (hour - from) * step;
      across(y, margin, right);
      label(`${hour}:00`, margin, y + 28);
    }
    across(foot, margin, right);
  } else if (kind === 'month') {
    const weeks = date ? weeksOf(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1) : Array.from({ length: 6 }, () => Array<number>(7).fill(0));
    const wide = (right - margin) / 7, head = TOP + 48, step = (height - head - FOOT) / weeks.length, foot = height - FOOT;
    for (let d = 0; d < 7; d++) label(wide < 170 ? DAYS[d]!.slice(0, 3) : DAYS[d]!, margin + d * wide + 8, head - 14);
    for (let d = 0; d <= 7; d++) down(margin + d * wide, head, foot);
    for (let w = 0; w <= weeks.length; w++) across(head + w * step, margin, right);
    weeks.forEach((week, w) => week.forEach((n, d) => { if (n) label(String(n), margin + d * wide + 8, head + w * step + 30); }));
  } else {
    // Three months across, or four when it is on its side. Dates at the top of each and room to write below.
    const columns = width > height ? 4 : 3, rows = 12 / columns, wide = (right - margin) / columns, step = (height - TOP - FOOT) / rows, foot = height - FOOT;
    for (let c = 0; c <= columns; c++) down(margin + c * wide, TOP, foot);
    for (let r = 0; r <= rows; r++) across(TOP + r * step, margin, right);
    for (let m = 0; m < 12; m++) {
      const x = margin + (m % columns) * wide + 12, y = TOP + Math.floor(m / columns) * step, cell = (wide - 24) / 7, size = Math.min(20, cell * 0.5), line = Math.min(size * 1.6, (step - 48) / 7);
      label(MONTHS[m]!, x, y + 34);
      if (!date) continue;
      DAYS.forEach((name, d) => label(name[0]!, x + d * cell, y + 40 + line, size));
      weeksOf(Number(date.slice(0, 4)), m).forEach((week, w) => week.forEach((n, d) => { if (n) label(String(n), x + d * cell, y + 40 + (w + 2) * line, size); }));
    }
  }
}
