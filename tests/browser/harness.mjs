// Shared by the browser checks: serves dist/, starts Chromium, and draws with a pen or fingers.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

export const { chromium } = createRequire(import.meta.url)('playwright');
export const shots = process.env.SHOTS;
const csp = /Content-Security-Policy = "(.*)"/.exec(readFileSync('netlify.toml', 'utf8'))[1];
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain' };
/** Files to serve in place of the built ones, as if a newer version had been published. */
export const published = new Map();
export const server = createServer((req, res) => {
  const name = new URL(req.url, 'http://x').pathname;
  const path = join('dist', name === '/' ? 'index.html' : name);
  if (!existsSync(path)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/json', 'content-security-policy': csp }).end(published.get(name) ?? readFileSync(path));
});
await new Promise((r) => server.listen(0, r));
export const url = `http://localhost:${server.address().port}`;
export const profile = mkdtempSync(join(tmpdir(), 'plainpage-app-'));
const errors = [];
/** Messages a set of checks expects. */
export const allowed = [];
export let context, page, cdp;

export const PHONE = { viewport: { width: 424, height: 924 }, isMobile: true, userAgent: 'Mozilla/5.0 (Linux; Android 16) Chrome/145 Mobile' };
export async function launch(extra = {}) {
  context = await chromium.launchPersistentContext(profile, { viewport: { width: 1368, height: 912 }, deviceScaleFactor: 2, hasTouch: true, ...extra });
  context.setDefaultTimeout(8000);
  page = context.pages()[0] ?? await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  cdp = await context.newCDPSession(page);
}
export async function kill() {
  const closed = new Promise((r) => context.once('close', r));
  execFileSync('pkill', ['-9', '-f', '--', `--user-data-dir=${profile}`]);
  await closed;
}
export const pen = (type, x, y, force = 0.6) => cdp.send('Input.dispatchMouseEvent',
  { type, x, y, pointerType: 'pen', button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, force, clickCount: 1 });
export async function draw(x, y, length = 96) {
  await pen('mousePressed', x, y, 0.3);
  for (let i = 1; i <= 8; i++) await pen('mouseMoved', x + (i * length) / 8, y + Math.sin(i) * 8, 0.3 + i / 20);
  await pen('mouseReleased', x + length, y, 0);
}
export async function rub(x, y0, y1) {
  await pen('mousePressed', x, y0);
  await pen('mouseMoved', x, y1);
  await pen('mouseReleased', x, y1, 0);
}
export const tap = (name) => page.getByRole('button', { name, exact: true }).click();
export const count = async () => (await page.locator('.count').textContent());
/** Reads the disk directly, with the app's own rules for what shows. */
export const onDisk = () => page.evaluate(async () => {
  const db = await new Promise((r) => { const q = indexedDB.open('plainpage'); q.onsuccess = () => r(q.result); });
  const all = (t) => new Promise((r) => { const q = db.transaction(t).objectStore(t).getAll(); q.onsuccess = () => r(q.result); });
  const strokes = await all('strokes');
  const out = {
    shown: strokes.filter((s) => s.put && (!s.removed || s.put.n > s.removed.n)).length,
    everMade: strokes.length, outbox: (await all('outbox')).length,
    clocks: new Set((await all('outbox')).map((e) => e.clock.n)).size,
  };
  db.close();
  return out;
});
export const settled = () => page.waitForTimeout(150);
export const dark = () => page.evaluate(() => {
  const c = document.querySelector('.paper');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 384) n++;
  return n;
});
let passed = 0;
export async function check(name, work) {
  // ONLY=lasso runs just the checks whose names match. Each one in tools.mjs stands alone.
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) return;
  const start = Date.now();
  await work();
  passed++;
  console.log(`ok  ${name} (${((Date.now() - start) / 1000).toFixed(1)} s)`);
}

/** Pen A and Pen B carry their tool in their names, which change. */
export const tapPen = (letter) => page.getByRole('button', { name: new RegExp(`^Pen ${letter}: `) }).click();
/** Picks a pen without opening its panel, which tapping the one in use would do. */
export async function usePen(letter) {
  const b = page.getByRole('button', { name: new RegExp(`^Pen ${letter}: `) });
  if (await b.getAttribute('aria-pressed') !== 'true') await b.click();
}
/** Lifts the pen right away from the page, and waits out the palm guard. */
export async function penAway() {
  await pen('mouseMoved', 20, 20);
  await page.waitForTimeout(850);
}
export const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y, id]) => ({ x, y, id })) });
/** Moves fingers in straight lines. Each is [x0, y0, x1, y1]. */
export async function fingers(list, steps = 8) {
  await touch('touchStart', ...list.map(([x, y], id) => [x, y, id]));
  for (let k = 1; k <= steps; k++) await touch('touchMove', ...list.map(([x0, y0, x1, y1], id) => [x0 + ((x1 - x0) * k) / steps, y0 + ((y1 - y0) * k) / steps, id]));
  await touch('touchEnd');
}
export const shot = async (name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
export function finish(what) {
  rmSync(profile, { recursive: true, force: true });
  server.closeAllConnections();
  server.close();
  assert.deepEqual(errors.filter((e) => !/ERR_CONNECTION_REFUSED|Failed to load resource/.test(e) && !allowed.some((a) => a.test(e))), []);
  console.log(`${passed} ${what} checks passed`);
}
