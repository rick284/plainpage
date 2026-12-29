import { kindOf } from './planner';
import type { Tool } from './types';

export interface ToolInfo { name: string; sizes: [number, number, number] }

/** Sizes are widths in page units: small, medium, large. */
export const TOOLS: Record<Tool, ToolInfo> = {
  fineliner: { name: 'Fineliner', sizes: [2, 3, 5] },
  ballpoint: { name: 'Ballpoint', sizes: [2.5, 4, 5.5] },
  marker: { name: 'Marker', sizes: [8, 12, 20] },
  pencil: { name: 'Pencil', sizes: [3, 5, 8] },
  mechanical: { name: 'Mechanical pencil', sizes: [2, 3, 4] },
  brush: { name: 'Brush', sizes: [6, 10, 16] },
  calligraphy: { name: 'Calligraphy', sizes: [6, 10, 16] },
  highlighter: { name: 'Highlighter', sizes: [24, 36, 56] },
  shader: { name: 'Shader', sizes: [24, 40, 64] },
};

/** The slider goes from half the small size to twice the large one. */
export const thinnest = (tool: Tool) => TOOLS[tool].sizes[0] / 2;
export const thickest = (tool: Tool) => TOOLS[tool].sizes[2] * 2;
/** Each step of the slider, 0 to 100, is the same change to the eye, so thin lines are as easy to set as thick ones. */
export const widthAt = (tool: Tool, step: number) => Math.round(thinnest(tool) * (thickest(tool) / thinnest(tool)) ** (step / 100) * 100) / 100;
export const stepOf = (tool: Tool, width: number) => Math.round((100 * Math.log(width / thinnest(tool))) / Math.log(thickest(tool) / thinnest(tool)));
/** How solid each tool is unless it is set otherwise, from 0 to 1. */
export const usualOpacity = (tool: Tool) => (tool === 'highlighter' ? 0.45 : tool === 'shader' ? 0.12 : 1);
export const opacityOf = (s: { tool: Tool; opacity?: number }) => s.opacity ?? usualOpacity(s.tool);
/** Fainter than this could not be found again on the page. */
export const FAINTEST = 0.05;
export const percent = (part: number) => `${Math.round(part * 100)}%`;
/** On paper, where nine page units are a millimetre. */
export const widthText = (width: number) => `${(width / 9).toFixed(width < 9 ? 2 : 1)} mm`;

export const COLOURS = [
  ['Black', '#1F1E1C'], ['Grey', '#85827A'], ['White', '#FFFFFF'],
  ['Blue', '#3F5F9E'], ['Red', '#A9443F'], ['Green', '#5F8250'],
  ['Yellow', '#C9A83A'], ['Cyan', '#4D8CA0'], ['Magenta', '#8E5A8C'],
] as const;

const HUES = [
  ['Grey', '#7F7F7F'], ['Brick', '#B23A32'], ['Orange', '#E07B28'], ['Gold', '#D9A400'], ['Leaf', '#5E9C3A'],
  ['Teal', '#2A9087'], ['Sky', '#3E94D1'], ['Navy', '#3A5BB5'], ['Violet', '#7A4FA8'], ['Pink', '#C9478A'],
] as const;
/** How far each row is mixed towards white, or towards black if below zero. */
const SHADES = [[0.8, ', palest'], [0.6, ', pale'], [0.4, ', light'], [0, ''], [-0.25, ', dark'], [-0.5, ', darkest']] as const;

function shade(color: string, by: number): string {
  const to = by > 0 ? 255 : 0;
  return `#${[1, 3, 5].map((i) => {
    const from = parseInt(color.slice(i, i + 2), 16);
    return Math.round(from + (to - from) * Math.abs(by)).toString(16).padStart(2, '0');
  }).join('')}`.toUpperCase();
}

/** Ten hues across, in six shades down. */
export const SHADED: readonly (readonly [string, string])[] = SHADES.flatMap(([by, suffix]) =>
  HUES.map(([name, c]) => [`${name}${suffix}`, shade(c, by)] as const));

/** Strong colours, close to the standard row in word processors. */
export const STRONG = [
  ['Deep red', '#C00000'], ['Bright red', '#FF0000'], ['Amber', '#FFC000'], ['Bright yellow', '#FFFF00'], ['Lime', '#92D050'],
  ['Bright green', '#00B050'], ['Bright cyan', '#00B0F0'], ['Bright blue', '#0070C0'], ['Midnight blue', '#002060'], ['Purple', '#7030A0'],
] as const;

/** Behind typed words: soft ones that suit this paper, then the bright ones of a word processor. */
export const MARKS: readonly (readonly [string, string])[] = [
  ['Yellow', '#DFCE99'], ['Orange', '#EBC79A'], ['Pink', '#E8BFBC'], ['Purple', '#CFC2E0'], ['Blue', '#B7CFDF'], ['Green', '#C5D6A8'],
  ['Bright yellow', '#FFFF00'], ['Bright orange', '#FFC000'], ['Bright pink', '#FF9BE6'], ['Bright blue', '#7DE3FF'], ['Bright green', '#8CF08C'], ['Grey', '#D0CCC1'],
];

export const isColour = (c: unknown): c is string => typeof c === 'string' && /^#[0-9A-F]{6}$/.test(c);

export function colourName(color: string): string {
  return [...COLOURS, ...STRONG, ...SHADED].find(([, c]) => c === color)?.[0] ?? color;
}

export const PAPERS = [
  ['plain', 'Plain'], ['ruled-narrow', 'Ruled, narrow'], ['ruled-standard', 'Ruled, standard'], ['ruled-wide', 'Ruled, wide'],
  ['grid', 'Grid'], ['margin-narrow', 'Margin, narrow'], ['margin-standard', 'Margin, standard'], ['margin-wide', 'Margin, wide'],
  ['dotted', 'Dotted'], ['checklist', 'Checklist'], ['day', 'Day plan'], ['meeting', 'Meeting'],
  ['week5', '5-day week'], ['week7', '7-day week'], ['month', 'Month'], ['year', 'Year'],
] as const;
export const paperName = (paper: string): string => PAPERS.find(([id]) => id === kindOf(paper))?.[1] ?? 'Plain';

/** What is printed on a page, and whether a line runs down its left side. Kept as one name, as pages always have been. */
export const LINES = [
  ['plain', 'None'], ['narrow', 'Narrow'], ['standard', 'Standard'], ['wide', 'Wide'], ['grid', 'Grid'], ['dotted', 'Dotted'],
  ['checklist', 'Checklist'], ['meeting', 'Meeting'], ['day', 'Day plan'],
  ['week5', '5-day week'], ['week7', '7-day week'], ['month', 'Month'], ['year', 'Year'],
] as const;
const RULED = ['narrow', 'standard', 'wide'], WITH_MARGIN = [...RULED, 'plain', 'grid', 'dotted'];
export const canHaveMargin = (lines: string) => WITH_MARGIN.includes(lines);
export function splitPaper(paper: string): { lines: string; margin: boolean } {
  const [, kind, lines] = /^(ruled|margin)-(.+)$/.exec(paper) ?? [];
  return { lines: lines ?? paper, margin: kind === 'margin' };
}
export const joinPaper = (lines: string, margin: boolean): string =>
  (margin && canHaveMargin(lines) ? `margin-${lines}` : RULED.includes(lines) ? `ruled-${lines}` : lines);
