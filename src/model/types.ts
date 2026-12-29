/** BUILD-SPEC 9.1. */
export type Id = string;
export type InputKind = 'pen' | 'touch' | 'mouse';
export type Tool =
  | 'fineliner' | 'ballpoint' | 'marker' | 'pencil' | 'mechanical' | 'brush' | 'calligraphy' | 'highlighter' | 'shader';

/** A Lamport number, then the device that made it. */
export interface Clock { n: number; device: Id }
export interface Rect { x: number; y: number; w: number; h: number }

/** One raw sample. x and y are in page units; t is milliseconds since the stroke began. */
export interface InkPoint {
  x: number;
  y: number;
  /** 0 to 1 */
  pressure: number;
  /** degrees, -90 to 90 */
  tiltX: number;
  tiltY: number;
  t: number;
}

export type ItemKind = 'folder' | 'notebook' | 'quick' | 'pdf';

export interface Item {
  id: Id;
  kind: ItemKind;
  parent: Id | null;
  title: string;
  tags: string[];
  favourite: boolean;
  trashedAt?: number;
  source?: { driveFileId: string; mime: string; checksum?: string };
  recognitionAllowed: boolean;
  doc?: DocLink;
}

/** A tab of a Google Doc that holds the same typed words as this note. */
export interface DocLink {
  id: string;
  tab: string;
  name: string;
  /** What both sides last agreed on (see text/link.ts). */
  base: [block: Id, note: string, doc?: string][];
  /** What they agreed on before, kept until the Doc is known to have been written. That write leaves `mark` in the Doc. */
  was?: [block: Id, note: string, doc?: string][];
  mark?: string;
}

export interface Layer { id: Id; name: string; visible: boolean }

/** Right across to the margin, or a column of about 68 letters. */
export type TextWidth = 'full' | 'column';

export interface Page {
  id: Id;
  item: Id;
  order: string;
  width: number;
  height: number;
  paper: string;
  layers: Layer[];
  background?: { file: string; page: number; crop?: Rect; rotate: 0 | 90 | 180 | 270 };
  /** Blank margins added round the page. `width` and `height` include them. Its paper, file and typed words keep to the rest. */
  space?: Space;
  /** The meeting this page is for. `series` is shared by every date of a repeating one. */
  event?: { calendar: string; id: string; series?: string };
  heading?: Heading;
  /** Where typed text begins, when it is not at the usual place: below ink that was there first. */
  textTop?: number;
  /** How far across typed words run. Pages from before there was a choice have none, and keep their column. */
  textWidth?: TextWidth;
  /** Handwriting on this page, turned into text and checked. The ink stays the master. */
  reading?: Reading;
}

export interface Space { left: number; top: number; right: number; bottom: number }

/** `version` says which ink was read, so a page written on since can be told apart. */
export interface Reading { text: string; model: string; version: string; at: number }

/** Words printed at the top of a page when it was made, already laid out, so nothing can later move them under the ink. */
export interface Heading { height: number; lines: { text: string; y: number; style: 'title' | 'detail' | 'body' }[] }

/** A place given by hand among the things on a page: the layer it lies in, and a key that sorts there. */
export interface Stacked { layer: Id; key: string }

/** A picture or card that sits on a page, under the ink. */
export interface Placed {
  id: Id;
  page: Id;
  layer: Id;
  order: string;
  kind: 'image' | 'card';
  file?: string;
  /** Which page of the file, from 1. Missing for a photo. */
  sheet?: number;
  url?: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  angle: number;
  crop?: Rect;
  z?: Stacked;
}

export interface Asset {
  sha256: string;
  mime: string;
  name: string;
  bytes: number;
  origin: { kind: 'drive' | 'device' | 'camera' | 'web'; ref?: string; fetchedAt: number };
  /** The original this was made from, such as the .docx behind a PDF. */
  derivedFrom?: string;
}

export interface Stroke {
  id: Id;
  page: Id;
  layer: Id;
  tool: Tool;
  color: string;
  size: number;
  /** How solid it is, up to 1. Left out for what is usual for the tool. */
  opacity?: number;
  brushVersion: number;
  seed: number;
  input: InputKind;
  anchor?: { block: Id; dx: number; dy: number };
  z?: Stacked;
  /** Raw input (see codec.ts), never computed widths. */
  points: Uint8Array;
}

export type BlockStyle = 'title' | 'heading' | 'body' | 'bullet' | 'numbered' | 'checkbox';
export type RunFont = 'sans' | 'hand' | 'mono' | 'carlito' | 'arimo' | 'tinos' | 'caladea' | 'gelasio' | 'garamond' | 'cousine';
/** No `font` means Newsreader. `mark` is the colour behind highlighted words. `size` is in points, and left out when it is the usual one for the paragraph's style. */
export interface Run { text: string; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; color?: string; font?: RunFont; mark?: string; size?: number; /** Small and raised, as in m², or small and lowered. */ raise?: 'up' | 'down' }
export type Align = 'center' | 'right' | 'justify';
export interface Block { id: Id; page: Id; order: string; style: BlockStyle; runs: Run[]; checked?: boolean; align?: Align; /** 1, 1.5 or 2. Left out for the usual spacing. */ spacing?: number; /** Steps in from the left, 1 to 8. */ indent?: number }

/** For each device, the newest clock number seen from it. */
export type Seen = Record<Id, number>;

export type Op =
  | { t: 'stroke.add'; s: Stroke }
  | { t: 'stroke.replace'; remove: Id[]; add: Stroke[] }
  | { t: 'block.put'; b: Block; seen?: Seen }
  | { t: 'block.remove'; id: Id; seen?: Seen }
  | { t: 'placed.put'; o: Placed }
  | { t: 'placed.remove'; id: Id }
  | { t: 'asset.put'; a: Asset }
  | { t: 'page.put'; p: Page }
  | { t: 'page.set'; id: Id; field: string; value: unknown }
  | { t: 'page.remove'; id: Id; seen: Seen }
  | { t: 'item.set'; id: Id; field: string; value: unknown };

export interface Envelope { v: 1; opId: Id; clock: Clock; op: Op }
