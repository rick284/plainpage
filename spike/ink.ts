import type { InkOptions } from '../src/ink/InkSurface';
import { WebInkSurface } from '../src/ink/WebInkSurface';
import { encodePoints } from '../src/model/codec';
import { ulid } from '../src/model/id';
import type { InkPoint, InputKind } from '../src/model/types';
import { prepareOffline } from '../src/offline';
import { Saver, type SaverState } from '../src/store/saver';
import { Meter } from './meter';
import { PageView, toItem, type Item } from './pageView';
import { sampleStrokes } from './sample';
import { TestStore, type Stroke, type StrokeChange } from './store';

const PAGE = 'phase-0';
const COLOR = '#1F1E1C';
const ERASER_REACH = 10;
const HISTORY = 200;
const SETTINGS = 'phase-0-settings';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const isPhone = /Android/i.test(navigator.userAgent);
// The phone's page is two screens tall here, so two-finger scrolling can be tested.
const [pageWidth, pageHeight] = isPhone ? [954, 3392] : [1620, 2160];
// A finger line on the phone starts one size heavier than the pen on the Surface.
const penSize = isPhone ? 5 : 4;

type Switch = 'desynchronized' | 'prediction' | 'inkApi' | 'fingerDraws';
const options: InkOptions = {
  desynchronized: false, prediction: false, inkApi: false, fingerDraws: isPhone, eraser: false,
  ...readSettings(),
};

const host = $('page');
const meter = new Meter();
const view = new PageView($<HTMLCanvasElement>('paper'), pageWidth, pageHeight);
const history: { added: Item[]; removed: Item[] }[] = [];
let saverState: SaverState = { waiting: 0, failed: false };
let loaded: number | null = null;
let loadFailed = false;
let persisted: boolean | null = null;
let offlineReady: boolean | null = null;
let device = 'Not reported';
let eraserAt = { x: 0, y: 0 };

const store = new TestStore('plainpage-phase-0');
const saver = new Saver<StrokeChange>((change) => store.apply(change), (state) => {
  saverState = state;
  showWarning();
});

const surface = new WebInkSurface(host, {
  started() {},
  stroke(points, input) {
    const item = toItem(makeStroke(points, input));
    // Saving is queued first. Showing it comes second.
    change([item], []);
    meter.finished++;
  },
  dropped(reason) {
    if (reason === 'cancelled') meter.cancelled++;
    else meter.secondFinger++;
  },
  erase(x, y, first) {
    if (first) history.push({ added: [], removed: [] });
    // Follow the whole path, so a quick flick does not skip ink between two samples.
    const from = first ? { x, y } : eraserAt;
    eraserAt = { x, y };
    const steps = Math.max(1, Math.ceil(Math.hypot(x - from.x, y - from.y) / ERASER_REACH));
    const found = new Set<Item>();
    for (let i = 1; i <= steps; i++) {
      const k = i / steps;
      for (const item of view.at(from.x + (x - from.x) * k, from.y + (y - from.y) * k, ERASER_REACH)) found.add(item);
    }
    const hit = [...found];
    if (hit.length === 0) return;
    history.at(-1)!.removed.push(...hit);
    save([], hit);
    view.remove(hit);
  },
  eraseEnd() {},
  undo,
  scroll(dy) {
    view.scrollTo(view.scrollY + dy, host.clientHeight);
    surface.setView(view.scale, view.scrollY);
  },
  touchIgnored() { meter.touchIgnored++; },
  input(e, samples) { meter.input(e, samples); },
  drawn(ms) { meter.drawn(ms); },
}, { tool: 'ballpoint', color: COLOR, size: penSize, brushVersion: 1 });

function makeStroke(points: readonly InkPoint[], input: InputKind): Stroke {
  return {
    id: ulid(), page: PAGE, tool: 'ballpoint', color: COLOR, size: penSize, brushVersion: 1, input,
    points: encodePoints(points),
  };
}

function save(add: readonly Item[], remove: readonly Item[]): void {
  const real = (items: readonly Item[]) => items.filter((i) => !i.sample).map((i) => i.stroke);
  const added = real(add), removed = real(remove).map((s) => s.id);
  if (added.length > 0 || removed.length > 0) saver.save({ add: added, remove: removed });
}

function apply(added: readonly Item[], removed: readonly Item[]): void {
  save(added, removed);
  if (removed.length > 0) view.remove(removed);
  if (added.length > 0) view.add(added);
}

function change(added: Item[], removed: Item[]): void {
  apply(added, removed);
  history.push({ added, removed });
  if (history.length > HISTORY) history.shift();
}

function undo(): void {
  let step = history.pop();
  // An eraser stroke that touched nothing is not a step worth undoing.
  while (step && step.added.length === 0 && step.removed.length === 0) step = history.pop();
  if (step) apply(step.removed, step.added);
}

function layout(): void {
  view.layout(host.clientWidth, host.clientHeight);
  surface.setView(view.scale, view.scrollY);
}

function showWarning(): void {
  const box = $('warning');
  box.hidden = !saverState.failed && !loadFailed;
  box.textContent = saverState.failed
    ? `${saverState.waiting} not saved yet. Keep this page open. Trying again.`
    : 'Saved ink could not be read. Nothing has been deleted. Reload to try again.';
}

function readSettings(): Partial<Record<Switch, boolean>> {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS) ?? '{}') as Partial<Record<Switch, boolean>>;
  } catch {
    return {};
  }
}

function applyOptions(): void {
  surface.setOptions(options);
  const { desynchronized, prediction, inkApi, fingerDraws } = options;
  try {
    localStorage.setItem(SETTINGS, JSON.stringify({ desynchronized, prediction, inkApi, fingerDraws }));
  } catch { /* Only the switches are forgotten. */ }
  const press = (id: string, on: boolean) => $(id).setAttribute('aria-pressed', String(on));
  press('plain', !desynchronized && !prediction && !inkApi);
  press('desynchronized', desynchronized);
  press('prediction', prediction);
  press('inkApi', inkApi);
  press('fingerDraws', fingerDraws);
  press('eraser', options.eraser);
}

for (const name of ['desynchronized', 'prediction', 'inkApi', 'fingerDraws', 'eraser'] as const) {
  $(name).onclick = () => { options[name] = !options[name]; applyOptions(); };
}
$('plain').onclick = () => {
  options.desynchronized = options.prediction = options.inkApi = false;
  applyOptions();
};
$('undo').onclick = undo;
$('clear').onclick = () => {
  const all = [...view.items.values()].filter((i) => !i.sample);
  if (all.length > 0) change([], all);
};
$('sample').onclick = () => {
  const samples = [...view.items.values()].filter((i) => i.sample);
  if (samples.length > 0) {
    view.remove(samples);
  } else {
    view.add(sampleStrokes(2000, pageWidth, pageHeight).map((points) => toItem(makeStroke(points, 'pen'), true)));
  }
  const on = samples.length === 0;
  $('sample').textContent = on ? 'Remove 2,000 strokes' : 'Load 2,000 strokes';
  $('sample').setAttribute('aria-pressed', String(on));
};
const showPanel = (show: boolean) => { $('panel').hidden = !show; $('show').hidden = show; layout(); };
$('hide').onclick = () => showPanel(false);
$('show').onclick = () => showPanel(true);
$('fullscreen').onclick = () => {
  void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
};
$('reset').onclick = () => meter.reset();
$('copy').onclick = async () => {
  const text = ['Plainpage ink test', ...readings().map(([name, value]) => `${name}: ${value}`)].join('\n');
  const box = $<HTMLTextAreaElement>('report');
  box.value = text;
  try {
    await navigator.clipboard.writeText(text);
    $('copy').textContent = 'Copied';
  } catch {
    box.hidden = false;
    box.select();
    $('copy').textContent = 'Select and copy';
  }
  setTimeout(() => { $('copy').textContent = 'Copy readings'; }, 2000);
};

const BUTTONS: Record<number, string> = { 0: 'none', 1: 'tip', 2: 'barrel', 3: 'tip + barrel', 32: 'flipped' };
const buttonName = (b: number) => `${b} (${BUTTONS[b] ?? 'other'})`;
const range = (r: [number, number] | null, digits: number) =>
  r ? `${r[0].toFixed(digits)} to ${r[1].toFixed(digits)}` : 'none yet';

function readings(): [string, string][] {
  const e = meter.last, s = surface.status();
  const asked = (on: boolean, got: boolean) => (on ? (got ? 'on' : 'asked for, not available') : 'off');
  const ink = [...view.items.values()].filter((i) => !i.sample).length;
  const delay = meter.delay();
  return [
    ['Pointer', e ? e.pointerType : 'none yet'],
    ['Pressure', e ? `${e.pressure.toFixed(3)}, range ${range(meter.pressure, 3)}` : 'none yet'],
    ['Tilt', e ? `${e.tiltX}, ${e.tiltY}; range ${range(meter.tilt, 0)}` : 'none yet'],
    ['Buttons', e ? buttonName(e.buttons) : 'none yet'],
    ['Seen', `${[...meter.types].join(', ') || 'nothing'}; buttons ${[...meter.buttons].sort((a, b) => a - b).map(buttonName).join(', ') || 'none'}`],
    ['Events a second', `${meter.rate()}, best ${meter.bestRate}`],
    ['Dropped frames', `${meter.droppedFrames}${meter.refreshHz() ? ` at ${meter.refreshHz()} Hz` : ''}`],
    ['Event to draw', delay === null ? 'none yet' : `${delay.toFixed(1)} ms, middle. Not the full pen delay`],
    ['Strokes', `${meter.finished} finished, ${meter.cancelled} cancelled by the system`],
    ['Finger marks', `${meter.secondFinger} removed by a second finger`],
    ['Touch ignored', `${meter.touchIgnored}`],
    ['On this page', `${ink}. ${saverState.waiting === 0 ? 'All saved' : `${saverState.waiting} waiting`}`],
    ['When opened', loadFailed ? 'could not be read' : loaded === null ? 'loading' : `${loaded} strokes brought back`],
    ['Drawing', `desynchronized ${asked(options.desynchronized, s.desynchronized)}; prediction ${asked(options.prediction, s.prediction)}; Ink API ${asked(options.inkApi, s.inkApi)}`],
    ['Flight mode', offlineReady === null ? 'getting ready' : offlineReady ? 'ready' : 'not ready'],
    ['Storage', persisted === null ? 'checking' : persisted ? 'protected' : 'not protected; install the app'],
    ['Device', device],
    ['Screen', `${screen.width} × ${screen.height} at ${devicePixelRatio.toFixed(2)}, ${navigator.maxTouchPoints} touch points`],
    ['Build', __BUILD__],
  ];
}

const cells = new Map<string, HTMLElement>();
function showReadings(): void {
  if ($('panel').hidden) return;
  for (const [name, value] of readings()) {
    let cell = cells.get(name);
    if (!cell) {
      const term = document.createElement('dt');
      term.textContent = name;
      cell = document.createElement('dd');
      cells.set(name, cell);
      $('readings').append(term, cell);
    }
    if (cell.textContent !== value) cell.textContent = value;
  }
}

async function describeDevice(): Promise<string> {
  interface UaData { getHighEntropyValues(hints: string[]): Promise<Record<string, unknown>> }
  const data = (navigator as { userAgentData?: UaData }).userAgentData;
  if (!data) return navigator.userAgent;
  const v = await data.getHighEntropyValues(['model', 'platform', 'platformVersion', 'architecture', 'fullVersionList']);
  const browsers = (v['fullVersionList'] as { brand: string; version: string }[] | undefined) ?? [];
  const browser = browsers.filter((b) => !/not.?a.?brand/i.test(b.brand)).map((b) => `${b.brand} ${b.version}`).join(', ');
  return [v['model'] || 'model not given', `${v['platform']} ${v['platformVersion']}`, v['architecture'], browser].filter(Boolean).join('; ');
}

new ResizeObserver(layout).observe(host);
layout();
applyOptions();

store.strokes(PAGE).then((strokes) => {
  loaded = strokes.length;
  const items: Item[] = [];
  for (const stroke of strokes) {
    try {
      items.push(toItem(stroke));
    } catch {
      loadFailed = true;
    }
  }
  view.add(items);
  showWarning();
}, () => { loadFailed = true; showWarning(); });

void prepareOffline().then((ready) => { offlineReady = ready; });
void (navigator.storage?.persist?.() ?? Promise.resolve(false)).then((ok) => { persisted = ok; }, () => { persisted = false; });
void describeDevice().then((text) => { device = text; }, () => { device = navigator.userAgent; });

// Figures refresh four times a second, so reading them does not slow the ink being measured.
setInterval(showReadings, 250);
requestAnimationFrame(function tick(now) {
  meter.frame(now);
  requestAnimationFrame(tick);
});
showReadings();
