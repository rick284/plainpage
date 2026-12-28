// Drives the built app in Chromium. Simulated input only: it cannot pass a hardware gate.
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
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain' };
const server = createServer((req, res) => {
  const name = new URL(req.url, 'http://x').pathname;
  const path = join('dist', name === '/' ? 'index.html' : name);
  if (!existsSync(path)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/json', 'content-security-policy': csp }).end(readFileSync(path));
});
await new Promise((r) => server.listen(0, r));
const url = `http://localhost:${server.address().port}`;
const profile = mkdtempSync(join(tmpdir(), 'plainpage-app-'));
const errors = [];
let context, page, cdp;

const PHONE = { viewport: { width: 424, height: 924 }, isMobile: true, userAgent: 'Mozilla/5.0 (Linux; Android 16) Chrome/145 Mobile' };
async function launch(extra = {}) {
  context = await chromium.launchPersistentContext(profile, { viewport: { width: 1368, height: 912 }, deviceScaleFactor: 2, hasTouch: true, ...extra });
  context.setDefaultTimeout(8000);
  page = context.pages()[0] ?? await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  cdp = await context.newCDPSession(page);
}
async function kill() {
  const closed = new Promise((r) => context.once('close', r));
  execFileSync('pkill', ['-9', '-f', '--', `--user-data-dir=${profile}`]);
  await closed;
}
const pen = (type, x, y, force = 0.6) => cdp.send('Input.dispatchMouseEvent',
  { type, x, y, pointerType: 'pen', button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, force, clickCount: 1 });
async function draw(x, y, length = 96) {
  await pen('mousePressed', x, y, 0.3);
  for (let i = 1; i <= 8; i++) await pen('mouseMoved', x + (i * length) / 8, y + Math.sin(i) * 8, 0.3 + i / 20);
  await pen('mouseReleased', x + length, y, 0);
}
async function rub(x, y0, y1) {
  await pen('mousePressed', x, y0);
  await pen('mouseMoved', x, y1);
  await pen('mouseReleased', x, y1, 0);
}
const tap = (name) => page.getByRole('button', { name, exact: true }).click();
const count = async () => (await page.locator('.count').textContent());
/** Reads the disk directly, with the app's own rules for what shows. */
const onDisk = () => page.evaluate(async () => {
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
const settled = () => page.waitForTimeout(150);
const dark = () => page.evaluate(() => {
  const c = document.querySelector('.paper');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 128) n++;
  return n;
});
let passed = 0;
async function check(name, work) {
  const start = Date.now();
  await work();
  passed++;
  console.log(`ok  ${name} (${((Date.now() - start) / 1000).toFixed(1)} s)`);
}

await launch();
await check('Phase 0 test ink is copied into a notebook, and the original is left alone', async () => {
  await page.goto(`${url}/ink.html`);
  for (let i = 0; i < 5; i++) await draw(100 + i * 120, 200);
  await page.waitForTimeout(400);
  await page.goto(url);
  await page.getByRole('button', { name: /^Ink test/ }).click();
  await page.waitForSelector('.document');
  await settled();
  assert.equal((await onDisk()).shown, 5);
  assert.ok(await dark() > 1000);
  await page.goto(url);
  await page.waitForSelector('.tile');
  assert.equal(await page.locator('.tile').count(), 1);
  await page.goto(`${url}/ink.html`);
  await page.waitForFunction(() => document.body.textContent.includes('5 strokes brought back'));
});

await check('a folder, a notebook inside it, and names with macrons', async () => {
  await page.goto(url);
  await tap('New');
  await tap('Folder');
  await page.getByRole('textbox', { name: 'Name' }).fill('Mahi ā-wiki');
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: 'Mahi ā-wiki' }).waitFor();
  await tap('New');
  await tap('Notebook');
  await page.getByRole('textbox', { name: 'Name' }).fill('Ten pages <b>');
  await tap('Create');
  await page.waitForSelector('.document');
  assert.equal(await count(), '1/1');
});

await check('both pens draw, with constant and changing width; undo and redo work across pages', async () => {
  await tap('Fineliner');
  await draw(120, 120);
  await tap('Ballpoint');
  await draw(120, 180);
  await tap('New page');
  assert.equal(await count(), '2/2');
  await draw(120, 240);
  await settled();
  const full = (await onDisk()).shown;
  await tap('Undo');
  await tap('Undo');
  assert.equal(await count(), '1/2');
  await settled();
  assert.equal((await onDisk()).shown, full - 2);
  await tap('Redo');
  await tap('Redo');
  assert.equal(await count(), '2/2');
  await settled();
  assert.equal((await onDisk()).shown, full);
});

await check('the eraser cuts a line in two; undo and redo keep both states exact', async () => {
  await tap('Previous page');
  await draw(120, 400, 400);
  await settled();
  const whole = await dark(), before = (await onDisk()).shown;
  await tap('Eraser');
  await rub(320, 360, 440);
  await settled();
  const cut = await dark();
  assert.equal((await onDisk()).shown, before + 1);
  assert.ok(cut < whole);
  await tap('Undo');
  await settled();
  assert.equal(await dark(), whole);
  assert.equal((await onDisk()).shown, before);
  await tap('Redo');
  await settled();
  assert.equal(await dark(), cut);
  if (shots) await page.screenshot({ path: join(shots, 'app-surface.png') });
});

await check('closing returns to the folder, and reopening looks the same', async () => {
  const before = await dark();
  await tap('Close Ten pages <b>');
  await page.getByRole('heading', { name: 'Mahi ā-wiki' }).waitFor();
  await page.getByRole('button', { name: /^Ten pages <b>/ }).click();
  await page.waitForSelector('.document');
  await settled();
  assert.equal(await count(), '1/2');
  // It was closed with the eraser in hand, and must not reopen that way.
  assert.equal(await page.getByRole('button', { name: 'Ballpoint' }).getAttribute('aria-pressed'), 'true');
  assert.ok(Math.abs(await dark() - before) <= before * 0.002);
});

await check('rename, move, sort, list, and hold + for a quick sheet', async () => {
  await tap('Close Ten pages <b>');
  await tap('Select');
  await page.getByRole('button', { name: /^Ten pages/ }).click();
  await tap('Rename');
  await page.getByRole('textbox', { name: 'Name' }).fill('Ten pages');
  await page.keyboard.press('Enter');
  await page.locator('.tile .name[title="Ten pages"]').waitFor();
  await tap('Select');
  await page.getByRole('button', { name: /^Ten pages/ }).click();
  await tap('Move');
  await tap('My files');
  await page.getByText('Nothing in this folder yet.').waitFor();
  await tap('Back');
  await page.getByRole('button', { name: /^Ten pages/ }).waitFor();
  await tap('Sort');
  await tap('Name');
  await settled();
  assert.deepEqual(await page.locator('.tile .name').allTextContents(), ['Mahi ā-wiki', 'Ink test', 'Ten pages']);
  await tap('Sort');
  await tap('Name (now)');
  await settled();
  assert.deepEqual(await page.locator('.tile .name').allTextContents(), ['Mahi ā-wiki', 'Ten pages', 'Ink test']);
  if (shots) await page.screenshot({ path: join(shots, 'app-files.png') });
  await tap('Show as list');
  await page.waitForSelector('.items.list');
  await tap('Show as grid');
  await page.getByRole('button', { name: 'New', exact: true }).click({ delay: 650 });
  await page.waitForSelector('.document');
});

await check('a full disk is reported at once, and nothing written meanwhile is lost', async () => {
  const before = (await onDisk()).shown;
  await page.evaluate(() => {
    window.realAdd = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = () => { throw new DOMException('full', 'QuotaExceededError'); };
  });
  for (let i = 0; i < 4; i++) await draw(150, 100 + i * 50);
  await page.getByRole('alert').waitFor();
  assert.match(await page.getByRole('alert').textContent(), /^\d not saved|^\d changes not saved yet/);
  assert.equal((await onDisk()).shown, before);
  await page.evaluate(() => { IDBObjectStore.prototype.add = window.realAdd; });
  await page.getByRole('alert').waitFor({ state: 'hidden' });
  const after = await onDisk();
  assert.equal(after.shown, before + 4);
  assert.equal(after.clocks, after.outbox);
});

await check('killed mid-page ten times, with no network: every finished stroke is there', async () => {
  await page.goto(url);
  await page.waitForFunction(async () => (await caches.keys()).length > 0 && navigator.serviceWorker.controller);
  await page.waitForTimeout(500);
  await new Promise((r) => { server.close(r); server.closeAllConnections(); });
  await page.getByRole('button', { name: /^Ten pages/ }).click();
  await page.waitForSelector('.document');
  let expected = (await onDisk()).shown;
  for (let round = 0; round < 10; round++) {
    for (let i = 0; i < 5; i++) {
      await draw(700, 100 + i * 40);
      await page.waitForTimeout(40); // about the quickest a hand can start the next stroke
    }
    expected += 5;
    // Die part way through a sixth stroke.
    await pen('mousePressed', 700, 500);
    await pen('mouseMoved', 760, 500);
    await kill();
    await launch();
    await page.goto(url);
    await page.getByRole('button', { name: /^Ten pages/ }).click();
    await page.waitForSelector('.document');
    assert.equal((await onDisk()).shown, expected, `round ${round + 1}`);
  }
});
await context.close();

await check('phone: finger draws, two fingers scroll and undo without marks, tools fit', async () => {
  await launch(PHONE);
  await page.goto(url);
  await page.waitForSelector('.tile');
  if (shots) await page.screenshot({ path: join(shots, 'app-phone-files.png') });
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await tap('Quick sheet');
  await page.waitForSelector('.document');
  const before = (await onDisk()).shown;
  const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y, id]) => ({ x, y, id })) });
  for (let row = 0; row < 3; row++) {
    await touch('touchStart', [60, 120 + row * 80, 1]);
    for (let i = 1; i < 25; i++) await touch('touchMove', [60 + i * 12, 120 + row * 80 + Math.sin(i / 1.5) * 18, 1]);
    await touch('touchEnd');
  }
  await settled();
  assert.equal((await onDisk()).shown, before + 3);
  await touch('touchStart', [100, 300, 1], [200, 300, 2]);
  for (let i = 1; i < 8; i++) await touch('touchMove', [100, 300 - i * 15, 1], [200, 300 - i * 15, 2]);
  await touch('touchEnd');
  await settled();
  assert.equal((await onDisk()).shown, before + 3);
  await touch('touchStart', [100, 300, 1], [200, 300, 2]);
  await touch('touchEnd');
  await settled();
  assert.equal((await onDisk()).shown, before + 2);
  const bar = await page.locator('.tools').boundingBox();
  assert.ok(bar.x >= 0 && bar.x + bar.width <= 424);
  for (const b of await page.locator('.tools button').all()) {
    const box = await b.boundingBox();
    assert.ok(box.x + box.width <= 424 && box.height >= 48);
  }
  if (shots) await page.screenshot({ path: join(shots, 'app-phone.png') });
  await context.close();
});
rmSync(profile, { recursive: true, force: true });
assert.deepEqual(errors.filter((e) => !/ERR_CONNECTION_REFUSED|Failed to load resource/.test(e)), []);
console.log(`${passed} app checks passed`);
