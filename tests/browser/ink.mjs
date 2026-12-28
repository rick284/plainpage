// Drives the built ink page in Chromium. Simulated input only: it cannot pass a hardware gate.
// Run after `npm run build`. Needs Playwright available to Node.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const shots = process.env.SHOTS;
const csp = /Content-Security-Policy = "(.*)"/.exec(readFileSync('netlify.toml', 'utf8'))[1];
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = createServer((req, res) => {
  const path = join('dist', new URL(req.url, 'http://x').pathname);
  if (!existsSync(path) || !extname(path)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream', 'content-security-policy': csp }).end(readFileSync(path));
});
await new Promise((r) => server.listen(0, r));
const url = `http://localhost:${server.address().port}/ink.html`;
const profile = mkdtempSync(join(tmpdir(), 'plainpage-'));
const errors = [];
let context, page, cdp;

async function launch(extra = {}) {
  context = await chromium.launchPersistentContext(profile, { viewport: { width: 1368, height: 912 }, deviceScaleFactor: 2, hasTouch: true, ...extra });
  page = context.pages()[0] ?? await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  cdp = await context.newCDPSession(page);
}
const reading = async (name) => {
  await page.waitForTimeout(350);
  return page.evaluate((n) => [...document.querySelectorAll('dt')].find((d) => d.textContent === n).nextSibling.textContent, name);
};
const onPage = async () => Number.parseInt(await reading('On this page'));
const pen = (type, x, y, more = {}) => cdp.send('Input.dispatchMouseEvent', { type, x, y, pointerType: 'pen', button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, force: 0.6, tiltX: 20, tiltY: -10, clickCount: 1, ...more });
async function penStroke(x, y) {
  await pen('mousePressed', x, y, { force: 0.2 });
  for (let i = 1; i <= 12; i++) await pen('mouseMoved', x + i * 8, y + Math.sin(i) * 14, { force: 0.2 + i / 20 });
  await pen('mouseReleased', x + 96, y, { force: 0 });
}
const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y, id]) => ({ x, y, id })) });
const darkPixels = () => page.evaluate(() => {
  const c = document.querySelector('.paper');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 128) n++;
  return n;
});
// Input that Chromium's test tools cannot make for real: pen erasers, hover and exact timing.
const fake = (steps) => page.evaluate(async (list) => {
  const host = document.querySelector('#page');
  host.setPointerCapture = () => {};
  for (const [type, id, pointerType, x, y, buttons = 1, wait = 0] of list) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    host.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType, clientX: x, clientY: y, buttons, pressure: 0.5, bubbles: true }));
  }
}, steps);
let passed = 0;
async function check(name, work) {
  await work();
  passed++;
  console.log(`ok  ${name}`);
}

await launch();
await page.goto(url);
await page.waitForFunction(() => [...document.querySelectorAll('dd')].some((d) => d.textContent === 'ready'));

await check('pen strokes are drawn and saved, with pressure and tilt read', async () => {
  for (let i = 0; i < 20; i++) await penStroke(60 + (i % 5) * 150, 80 + Math.floor(i / 5) * 60);
  assert.equal(await reading('On this page'), '20. All saved');
  assert.match(await reading('Pressure'), /range 0\.2\d* to 0\.[78]/);
  assert.match(await reading('Tilt'), /to 20$/);
  assert.ok(await darkPixels() > 5000);
});
await check('every way of drawing keeps the ink', async () => {
  for (const id of ['desynchronized', 'prediction', 'inkApi']) {
    await page.click(`#${id}`);
    await penStroke(80, 400);
  }
  console.log(`    ${await reading('Drawing')}`);
  assert.equal(await onPage(), 23);
  await page.click('#plain');
  for (let i = 0; i < 3; i++) await page.click('#undo');
  assert.equal(await onPage(), 20);
});
await check('on the Surface, touch never draws', async () => {
  // Lift the pen away first, or its hover rightly blocks the finger.
  await pen('mouseMoved', 1300, 880, { buttons: 0, button: 'none', force: 0 });
  await page.waitForTimeout(350);
  await touch('touchStart', [300, 300, 1]);
  for (let i = 1; i < 10; i++) await touch('touchMove', [300, 300 - i * 15, 1]);
  await touch('touchEnd');
  assert.equal(await onPage(), 20);
  assert.notEqual(await page.evaluate(() => document.querySelector('.paper').style.transform), 'translateY(0px)');
  await touch('touchStart', [300, 100, 1]);
  for (let i = 1; i < 30; i++) await touch('touchMove', [300, 100 + i * 15, 1]);
  await touch('touchEnd');
});
await check('a palm is ignored while the pen is near, and for 300 ms after', async () => {
  await page.click('#fingerDraws');
  await fake([
    ['pointermove', 9, 'pen', 200, 500, 0], ['pointerdown', 20, 'touch', 300, 600], ['pointerup', 20, 'touch', 300, 600, 0],
    ['pointerleave', 9, 'pen', 200, 500, 0], ['pointerdown', 21, 'touch', 300, 600, 1, 200], ['pointerup', 21, 'touch', 300, 600, 0],
  ]);
  assert.equal(await onPage(), 20);
  await fake([['pointerdown', 22, 'touch', 300, 600, 1, 350], ['pointermove', 22, 'touch', 340, 620], ['pointerup', 22, 'touch', 340, 620, 0]]);
  assert.equal(await onPage(), 21);
  await page.click('#undo');
});
await check('a second finger inside 100 ms leaves no mark; two-finger tap undoes', async () => {
  await fake([
    ['pointerdown', 30, 'touch', 300, 500], ['pointermove', 30, 'touch', 302, 480], ['pointerdown', 31, 'touch', 400, 500, 1, 40],
    ['pointermove', 30, 'touch', 300, 440], ['pointermove', 31, 'touch', 400, 440], ['pointerup', 30, 'touch', 300, 440, 0], ['pointerup', 31, 'touch', 400, 440, 0],
  ]);
  assert.equal(await onPage(), 20);
  await fake([
    ['pointerdown', 32, 'touch', 300, 500], ['pointerdown', 33, 'touch', 400, 500, 1, 30],
    ['pointerup', 32, 'touch', 300, 500, 0, 30], ['pointerup', 33, 'touch', 400, 500, 0],
  ]);
  assert.equal(await onPage(), 19);
});
await check('a cancelled stroke is removed and counted', async () => {
  await fake([['pointerdown', 40, 'pen', 300, 500], ['pointermove', 40, 'pen', 340, 500], ['pointercancel', 40, 'pen', 340, 500, 0], ['pointerleave', 40, 'pen', 340, 500, 0]]);
  assert.equal(await onPage(), 19);
  assert.match(await reading('Strokes'), /1 cancelled/);
});
await check('the flipped pen erases, and undo brings the ink back', async () => {
  await fake([['pointerdown', 41, 'pen', 60, 40, 32], ['pointermove', 41, 'pen', 62, 120, 32], ['pointerup', 41, 'pen', 62, 120, 0], ['pointerleave', 41, 'pen', 62, 120, 0]]);
  assert.equal(await onPage(), 18);
  await page.click('#undo');
  assert.equal(await onPage(), 19);
});
await check('undo leaves no trace of a stroke', async () => {
  const before = await darkPixels();
  await penStroke(80, 90);
  await page.click('#undo');
  assert.ok(Math.abs(await darkPixels() - before) <= before * 0.001);
});
await check('2,000 strokes load, the pen still works, and they are not saved', async () => {
  await page.click('#sample');
  const before = await onPage();
  await page.click('#reset');
  await penStroke(100, 450);
  console.log(`    with 2,000 strokes: event to draw ${await reading('Event to draw')}`);
  assert.equal(await onPage(), before + 1);
});
if (shots) {
  await page.screenshot({ path: join(shots, 'surface.png') });
}
await check('killed straight after a stroke, then reopened with no network: all ink is there', async () => {
  await page.click('#sample');
  await penStroke(120, 470);
  const before = await onPage();
  assert.equal(await reading('On this page'), `${before}. All saved`);
  const closed = new Promise((r) => context.once('close', r));
  execFileSync('pkill', ['-9', '-f', '--', `--user-data-dir=${profile}`]);
  await closed;
  await new Promise((r) => server.close(r) && server.closeAllConnections());
  await launch();
  await page.goto(url);
  await page.waitForFunction(() => document.body.textContent.includes('brought back'));
  assert.equal(await reading('When opened'), `${before} strokes brought back`);
  assert.equal(await onPage(), before);
});
await context.close();

await check('phone: one finger draws, the page is two screens tall', async () => {
  await launch({ viewport: { width: 424, height: 924 }, isMobile: true, userAgent: 'Mozilla/5.0 (Linux; Android 16) Chrome/145 Mobile' });
  await page.goto(url);
  // Switch choices are remembered, and this profile was last a Surface.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => document.body.textContent.includes('brought back'));
  const before = await onPage();
  await touch('touchStart', [100, 200, 1]);
  for (let i = 1; i < 12; i++) await touch('touchMove', [100 + i * 12, 200 + Math.sin(i) * 20, 1]);
  await touch('touchEnd');
  assert.equal(await onPage(), before + 1);
  if (shots) await page.screenshot({ path: join(shots, 'phone.png') });
  await context.close();
});
rmSync(profile, { recursive: true, force: true });
assert.deepEqual(errors.filter((e) => !/ERR_CONNECTION_REFUSED|Failed to load resource/.test(e)), []);
console.log(`${passed} browser checks passed`);
