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

export const SIZE_NAMES = ['Thin', 'Medium', 'Thick'] as const;

export const COLOURS = [
  ['Black', '#1F1E1C'], ['Grey', '#85827A'], ['White', '#FFFFFF'],
  ['Blue', '#3F5F9E'], ['Red', '#A9443F'], ['Green', '#5F8250'],
  ['Yellow', '#C9A83A'], ['Cyan', '#4D8CA0'], ['Magenta', '#8E5A8C'],
] as const;

export const PAPERS = [
  ['plain', 'Plain'], ['ruled-narrow', 'Ruled, narrow'], ['ruled-wide', 'Ruled, wide'], ['grid', 'Grid'],
  ['dotted', 'Dotted'], ['checklist', 'Checklist'], ['day', 'Day plan'], ['meeting', 'Meeting'],
] as const;
