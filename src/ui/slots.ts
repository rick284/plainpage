import { Feather, Highlighter, PaintbrushVertical, Pen, PenLine, PenTool, Pencil, PencilLine, SprayCan, type IconNode } from 'lucide';
import { BRUSH_VERSION, type Brush } from '../ink/brush';
import { colourName, COLOURS, FAINTEST, isColour, percent, stepOf, thickest, thinnest, TOOLS, usualOpacity, widthAt, widthText } from '../model/tools';
import type { Tool } from '../model/types';
import { recall, remember } from './context';

export const TOOL_ICONS: Record<Tool, IconNode> = {
  fineliner: PenLine, ballpoint: Pen, marker: PenTool, pencil: Pencil, mechanical: PencilLine,
  brush: PaintbrushVertical, calligraphy: Feather, highlighter: Highlighter, shader: SprayCan,
};

export interface Slot { tool: Tool; /** In page units. */ width: number; color: string; /** Left out for what is usual for the tool. */ opacity?: number }

const isSlot = (s: Slot | undefined): s is Slot =>
  !!s && s.tool in TOOLS && s.width >= thinnest(s.tool) && s.width <= thickest(s.tool) && isColour(s.color)
  && (s.opacity === undefined || (s.opacity >= FAINTEST && s.opacity <= 1));

/** Before there was a slider, a pen kept 0, 1 or 2 for thin, medium or thick. */
function upToDate(s: Slot & { size?: number } | undefined): Slot | undefined {
  if (!s || s.width !== undefined || !(s.tool in TOOLS)) return s;
  return { tool: s.tool, width: TOOLS[s.tool].sizes[s.size ?? 1] ?? 0, color: s.color };
}

/** Another tool, just as far along its own slider. A marker as thin as a fineliner would not be a marker, and a fineliner as faint as a shader could not be read. */
export const withTool = (s: Slot, tool: Tool): Slot => ({ tool, width: widthAt(tool, stepOf(s.tool, s.width)), color: s.color });
export function withOpacity({ opacity: _, ...s }: Slot, to: number): Slot { return to === usualOpacity(s.tool) ? s : { ...s, opacity: to }; }

/** Two pens, each remembering its own tool, thickness and colour. */
export function readSlots(phone: boolean): [Slot, Slot] {
  const saved = recall<Slot[]>('slots', []).map(upToDate);
  // A finger line on the phone starts one size heavier than the pen on the Surface.
  const size = phone ? 2 : 1, color = COLOURS[0][1];
  return [
    isSlot(saved[0]) ? saved[0] : { tool: 'fineliner', width: TOOLS.fineliner.sizes[size], color },
    isSlot(saved[1]) ? saved[1] : { tool: 'ballpoint', width: TOOLS.ballpoint.sizes[size], color },
  ];
}
export const saveSlots = (slots: readonly Slot[]) => remember('slots', slots);

export const brushOf = (s: Slot): Brush =>
  ({ tool: s.tool, color: s.color, size: s.width, brushVersion: BRUSH_VERSION, ...(s.opacity === undefined ? {} : { opacity: s.opacity }) });

export const slotName = (s: Slot) => `${TOOLS[s.tool].name}, ${widthText(s.width)}, ${colourName(s.color).toLowerCase()}${s.opacity === undefined ? '' : `, ${percent(s.opacity)}`}`;
