import { Feather, Highlighter, PaintbrushVertical, Pen, PenLine, PenTool, Pencil, PencilLine, SprayCan, type IconNode } from 'lucide';
import { BRUSH_VERSION, type Brush } from '../ink/brush';
import { COLOURS, SIZE_NAMES, TOOLS } from '../model/tools';
import type { Tool } from '../model/types';
import { recall, remember } from './context';

export const TOOL_ICONS: Record<Tool, IconNode> = {
  fineliner: PenLine, ballpoint: Pen, marker: PenTool, pencil: Pencil, mechanical: PencilLine,
  brush: PaintbrushVertical, calligraphy: Feather, highlighter: Highlighter, shader: SprayCan,
};

export interface Slot { tool: Tool; size: 0 | 1 | 2; color: string }

const isSlot = (s: Slot | undefined): s is Slot =>
  !!s && s.tool in TOOLS && [0, 1, 2].includes(s.size) && COLOURS.some(([, c]) => c === s.color);

/** Two pens, each remembering its own tool, thickness and colour. */
export function readSlots(phone: boolean): [Slot, Slot] {
  const saved = recall<Slot[]>('slots', []);
  // A finger line on the phone starts one size heavier than the pen on the Surface.
  const size = phone ? 2 : 1, color = COLOURS[0][1];
  return [
    isSlot(saved[0]) ? saved[0] : { tool: 'fineliner', size, color },
    isSlot(saved[1]) ? saved[1] : { tool: 'ballpoint', size, color },
  ];
}
export const saveSlots = (slots: readonly Slot[]) => remember('slots', slots);

export const brushOf = (s: Slot): Brush =>
  ({ tool: s.tool, color: s.color, size: TOOLS[s.tool].sizes[s.size], brushVersion: BRUSH_VERSION });

export const colourName = (color: string) => COLOURS.find(([, c]) => c === color)?.[0] ?? 'Colour';
export const slotName = (s: Slot) => `${TOOLS[s.tool].name}, ${SIZE_NAMES[s.size].toLowerCase()}, ${colourName(s.color).toLowerCase()}`;
