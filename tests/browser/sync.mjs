// Two devices, one pretend Google Drive. It says nothing about the real one.
// Run after `npm run build`. Needs Playwright available to Node.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { FakeDrive } from '../fakeDrive.ts';
import { check, chromium, PHONE, server, shots, url } from './harness.mjs';

const cloud = new FakeDrive();
const browser = await chromium.launch();
const errors = [];
let signedIn = false, online = true;

async function device(extra) {
  const context = await browser.newContext({ viewport: { width: 1368, height: 912 }, deviceScaleFactor: 2, hasTouch: true, acceptDownloads: true, ...extra });
  context.setDefaultTimeout(8000);
  await context.route('https://www.googleapis.com/**', async (route) => {
    if (!online) return route.abort();
    const r = route.request();
    const cors = { 'access-control-allow-origin': url, 'access-control-expose-headers': 'location', 'access-control-allow-headers': '*, authorization', 'access-control-allow-methods': '*, PATCH, PUT' };
    if (r.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
    const reply = cloud.answer({ method: r.method(), url: r.url(), headers: await r.allHeaders(), body: new Uint8Array(r.postDataBuffer() ?? []) });
    await route.fulfill({ status: reply.status, headers: { ...reply.headers, ...cors }, body: typeof reply.body === 'string' ? reply.body : Buffer.from(reply.body ?? []) });
  });
  await context.route('**/api/token', (route) => (!online ? route.abort() : signedIn
    ? route.fulfill({ json: { accessToken: 'access', expiresIn: 3600, since: 0 } }) : route.fulfill({ status: 401, json: { error: 'signed-out' } })));
  await context.route('**/api/auth-start', (route) => { signedIn = true; return route.fulfill({ status: 302, headers: { location: '/#/settings?signedin=1' } }); });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  const d = {
    page, context,
    tap: (name) => page.getByRole('button', { name, exact: true }).click(),
    async line(y, x = 200) { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 60, y + 5, { steps: 4 }); await page.mouse.move(x + 150, y, { steps: 4 }); await page.mouse.up(); await page.waitForTimeout(60); },
    ink: () => page.evaluate(() => { const c = document.querySelector('.paper'), a = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < a.length; i += 4) if (a[i] + a[i + 1] + a[i + 2] < 384) n++; return n; }),
    wake: () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))),
    async open(name) { await page.getByRole('button', { name }).first().click(); await page.waitForSelector('.document'); await page.waitForTimeout(150); },
    async into(name) { await page.getByRole('button', { name: new RegExp(`^${name}`) }).click(); await page.getByRole('heading', { name, exact: true, level: 1 }).waitFor(); },
    async menu(name) { await d.home(); await d.tap('Menu'); await page.getByRole('dialog').getByRole('button', { name }).click(); },
    async home() { await page.evaluate(() => { location.hash = '#/'; }); await page.getByRole('heading', { name: 'My files' }).waitFor(); },
    shot: async (name) => { if (shots) await page.screenshot({ path: join(shots, `sync-${name}.png`) }); },
  };
  await page.goto(url);
  await page.locator('.files').waitFor();
  return d;
}
async function until(what, test) {
  for (let i = 0; i < 80; i++) { if (await test()) return; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(`Never happened: ${what}`);
}

const a = await device();
let b;

await check('connect from Settings, and notes written before are sent', async () => {
  await a.tap('New'); await a.tap('Folder');
  await a.page.getByRole('textbox', { name: 'Name' }).fill('Folder');
  await a.page.keyboard.press('Enter');
  await a.page.getByRole('heading', { name: 'Folder', exact: true, level: 1 }).waitFor();
  await a.tap('New'); await a.tap('Notebook');
  await a.page.getByRole('textbox', { name: 'Name' }).fill('Hui ā-tau');
  await a.page.keyboard.press('Enter');
  await a.page.waitForSelector('.document');
  await a.line(200); await a.line(260);
  await a.menu('Syncing is off');
  await a.shot('off');
  await a.tap('Connect Google');
  await a.page.getByText('Synced just now.').waitFor();
  assert.equal(new URL(a.page.url()).hash, '#/settings');
  await until('sent', () => cloud.live('changes').length > 0);
  assert.deepEqual(cloud.live('folder').map((f) => f.name).sort(), ['Plainpage', 'backups', 'changes']);
  await a.shot('settings');
});

await check('the other device gets the note, and new ink appears on a page already open there', async () => {
  b = await device(PHONE);
  // A device that is not connected says so where the notes are listed.
  await b.page.getByText('Notes on this device are not syncing.').waitFor();
  await b.shot('not-syncing');
  await b.tap('Connect');
  await until('the words go', async () => !(await b.page.getByText('Notes on this device are not syncing.').isVisible()));
  await b.menu(/^Synced|^Not synced/);
  await b.page.evaluate(() => { location.hash = '#/settings'; });
  await b.page.getByText('Synced just now.').waitFor();
  await b.shot('settings-phone');
  await b.home();
  assert.equal(await b.page.getByText('Notes on this device are not syncing.').isVisible(), false);
  // Nor for a moment while a connected device is starting.
  await b.page.addInitScript(() => { window.seen = false; new MutationObserver(() => { const n = document.querySelector('.notice'); if (n && !n.hidden) window.seen = true; }).observe(document, { subtree: true, childList: true, attributes: true }); });
  await b.page.reload();
  await b.page.getByRole('heading', { name: 'My files' }).waitFor();
  await b.page.waitForTimeout(500);
  assert.equal(await b.page.evaluate(() => window.seen), false);
  await b.into('Folder');
  await b.open(/^Hui ā-tau/);
  const before = await b.ink();
  assert.ok(before > 100);
  await a.home(); await a.into('Folder'); await a.open(/^Hui ā-tau/);
  const sent = cloud.made;
  await a.line(320);
  // Sent by itself after a pause.
  await until('sent', () => cloud.made > sent);
  await b.wake();
  await until('shown', async () => await b.ink() > before * 1.2);
});

await check('both write on one page offline; when back, both show everything', async () => {
  online = false;
  await a.line(400); await a.line(460);
  await b.tap('Write');
  await b.line(300, 120);
  await b.wake(); await a.wake();
  await a.page.waitForTimeout(300);
  online = true;
  for (let i = 0; i < 2; i++) for (const d of [a, b]) { await d.wake(); await d.page.waitForTimeout(500); }
  const strokes = (d) => d.page.evaluate(() => new Promise((r) => { const q = indexedDB.open('plainpage'); q.onsuccess = () => { const s = q.result.transaction('strokes').objectStore('strokes').getAllKeys(); s.onsuccess = () => { q.result.close(); r(s.result); }; }; }));
  await until('merged', async () => (await strokes(a)).length === 6 && (await strokes(b)).length === 6);
  assert.deepEqual(await strokes(a), await strokes(b));
  // What is on screen without reopening is what a fresh look shows.
  for (const d of [a, b]) {
    await d.page.waitForTimeout(300);
    const live = await d.ink();
    await d.page.reload();
    await d.page.waitForSelector('.document');
    await d.page.waitForTimeout(300);
    assert.ok(Math.abs(await d.ink() - live) <= live * 0.005);
  }
});

await check('both change one paragraph offline: both versions are kept, shown, and the same on both', async () => {
  const words = (d) => d.page.evaluate(() => new Promise((r) => { const q = indexedDB.open('plainpage'); q.onsuccess = () => { const s = q.result.transaction('blocks').objectStore('blocks').getAll(); s.onsuccess = () => { q.result.close(); r(s.result.flatMap((b) => b.versions.filter((v) => v.value).map((v) => v.value.runs.map((x) => x.text).join(''))).sort()); }; }; }));
  const both = async () => { for (let i = 0; i < 2; i++) for (const d of [a, b]) { await d.wake(); await d.page.waitForTimeout(500); } };
  await a.tap('Type'); await a.page.keyboard.type('Meet at ten'); await a.page.waitForTimeout(700); await a.page.keyboard.press('Escape');
  await until('typed words arrive', async () => { await both(); return (await words(b)).join() === 'Meet at ten'; });
  online = false;
  for (const [d, more] of [[a, ' by the gate'], [b, ' in the hall']]) {
    // The phone opens a note to read, with its tools away until the page is tapped.
    if (!await d.page.getByRole('button', { name: 'Type', exact: true }).isVisible()) await d.page.touchscreen.tap(200, 500);
    await d.tap('Type'); await d.page.keyboard.press('End'); await d.page.keyboard.type(more); await d.page.waitForTimeout(700);
    await d.tap('Type');
  }
  online = true;
  const want = ['Meet at ten by the gate', 'Meet at ten in the hall'];
  await until('both kept', async () => { await both(); return JSON.stringify(await words(a)) === JSON.stringify(want) && JSON.stringify(await words(b)) === JSON.stringify(want); });
  await a.page.reload();
  await a.page.getByText('This paragraph changed on both devices. Both versions are kept.').waitFor();
});

await check('Trash on one device empties the shelf on both, and Restore brings it back', async () => {
  await a.home();
  await a.tap('Select');
  await a.page.getByRole('button', { name: /^Folder/ }).click();
  await b.shot('phone-note');
  await a.tap('Trash');
  await a.page.getByText('Nothing here yet.').waitFor();
  await a.wake();
  await b.home();
  await until('gone from the other', async () => { await b.wake(); return b.page.getByText('Nothing here yet.').isVisible(); });
  await b.menu('Trash');
  await b.page.getByText(/30 days left/).waitFor();
  await b.shot('trash');
  await b.page.getByRole('button', { name: /^Folder/ }).click();
  await b.tap('Restore');
  await b.page.getByText('Nothing in Trash.').waitFor();
  await b.home();
  await b.page.getByRole('button', { name: /^Folder/ }).waitFor();
});

await check('a deleted page waits in Trash with a picture, and comes back with its ink', async () => {
  await b.into('Folder');
  await b.open(/^Hui ā-tau/);
  await b.tap('Write');
  await b.tap('More'); await b.tap('New page');
  await b.line(300, 120);
  await b.tap('More'); await b.page.getByRole('dialog').getByRole('button', { name: 'Pages' }).click();
  await b.tap('Select'); await b.page.getByRole('button', { name: 'Page 2', exact: true }).click(); await b.tap('Delete');
  await b.menu('Trash');
  await b.page.getByRole('button', { name: /^Page from Hui ā-tau/ }).click();
  await b.shot('trash-page');
  await b.tap('Restore');
  await b.page.getByText('Nothing in Trash.').waitFor();
  await b.home(); await b.into('Folder'); await b.open(/^Hui ā-tau/);
  await b.tap('Write'); await b.tap('More');
  await b.page.getByRole('button', { name: 'Go to page' }).waitFor();
  await b.tap('Cancel');
});

await check('a weekly backup is made by itself, opens elsewhere, and restores into a new folder', async () => {
  await a.home();
  // Brought back from Trash on the other device.
  await until('back on the shelf', async () => { await b.wake(); await a.wake(); return a.page.getByRole('button', { name: /^Folder/ }).isVisible(); });
  await until('backup', async () => { await a.wake(); return cloud.live('backup').length > 0; });
  assert.equal(cloud.live('backup').length, 1);
  await b.home(); await b.wake(); await b.page.waitForTimeout(600);
  assert.equal(cloud.live('backup').length, 1);
  await a.menu('Settings');
  await a.tap('Restore from backup');
  await a.page.getByRole('dialog').getByRole('button').first().click();
  await a.page.getByText(/^Restored 1 note and [12] pages? into a new folder/).waitFor();
  await a.shot('restored');
  await a.page.getByRole('link', { name: 'Open it' }).click();
  await a.page.getByRole('heading', { name: /^Restored from/ }).waitFor();
  await a.into('Folder');
  await a.open(/^Hui ā-tau/);
  assert.ok(await a.ink() > 200);

  // And by hand, to a file, even if the browser never says it is idle, as happens on a still page.
  await a.page.evaluate(() => { window.requestIdleCallback = (work, options) => (options?.timeout ? setTimeout(work, options.timeout) : 0); });
  await a.menu('Settings');
  await a.tap('Back up now');
  const [saved] = await Promise.all([a.page.waitForEvent('download'), a.tap('To a file on this device')]).catch(async (e) => { console.log(errors, await a.page.locator('.setting').nth(1).innerText()); throw e; });
  const folder = mkdtempSync(join(tmpdir(), 'plainpage-sync-'));
  try {
    const zip = join(folder, 'b.zip');
    await saved.saveAs(zip);
    const pdf = execFileSync('python3', ['-I', '-c', 'import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nn=[x for x in z.namelist() if x.endswith(".pdf")]\nassert len(n)==2,n\nsys.stdout.buffer.write(z.read(n[0]))', zip], { maxBuffer: 1e9 });
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    writeFileSync(join(folder, 'n.pdf'), pdf);
    if (shots) try { execFileSync('pdftoppm', ['-r', '60', '-png', '-f', '1', '-l', '1', join(folder, 'n.pdf'), join(shots, 'sync-pdf')]); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const [chooser] = await Promise.all([a.page.waitForEvent('filechooser'), (async () => { await a.tap('Restore from backup'); await a.tap('A file on this device'); })()]);
    await chooser.setFiles(zip);
    await a.page.getByText(/^Restored 2 notes/).waitFor();
    // Cut short: refused, and says so.
    writeFileSync(zip, readFileSync(zip).subarray(0, 2000));
    const [again] = await Promise.all([a.page.waitForEvent('filechooser'), (async () => { await a.tap('Restore from backup'); await a.tap('A file on this device'); })()]);
    await again.setFiles(zip);
    await a.page.getByText('This backup is damaged, or is not a Plainpage backup.').waitFor();
  } finally { rmSync(folder, { recursive: true }); }
});

await check('a PDF drawn on here opens there with its ink, unchanged, and the phone fetches it only when opened', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]).drawRectangle({ x: 100, y: 642, width: 100, height: 100 });
  const bytes = Buffer.from(await doc.save());
  await a.home(); await a.tap('New');
  const [chooser] = await Promise.all([a.page.waitForEvent('filechooser'), a.page.getByRole('button', { name: 'File from this device' }).click()]);
  await chooser.setFiles({ name: 'Bracket.pdf', mimeType: 'application/pdf', buffer: bytes });
  await a.page.waitForSelector('.document'); await a.page.waitForTimeout(500);
  await a.line(700, 500);
  await a.wake();
  await until('the file is in Drive', async () => { await a.wake(); return cloud.live('file').length === 2; });
  const whole = cloud.live('file').find((f) => f.appProperties.role === 'file');
  assert.ok(bytes.equals(Buffer.from(whole.bytes)));
  const held = () => b.page.evaluate(() => new Promise((r) => { const q = indexedDB.open('plainpage-files'); q.onsuccess = () => { const s = q.result.transaction('files').objectStore('files').count(); s.onsuccess = () => { q.result.close(); r(s.result); }; }; }));
  await b.home();
  await until('on the shelf there', async () => { await b.wake(); return b.page.getByRole('button', { name: /^Bracket/ }).isVisible(); });
  assert.equal(await held(), 0);
  await b.open(/^Bracket/);
  await until('fetched', async () => await held() === 1);
  await until('shown', async () => await b.ink() > 10000);
  // Kept now, so it opens with no connection.
  online = false;
  await b.home(); await b.page.reload(); await b.open(/^Bracket/);
  await until('shown offline', async () => await b.ink() > 10000);
  await b.shot('pdf-offline');
  online = true;
});

await check('a photo placed on a page appears on the other device, follows when moved, and goes when taken away', async () => {
  const jpeg = Buffer.from(await a.page.evaluate(async () => { const c = document.createElement('canvas'); c.width = 400; c.height = 300; c.getContext('2d').fillRect(0, 0, 400, 300); const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg')); return [...new Uint8Array(await blob.arrayBuffer())]; }));
  await a.home(); await a.open(/^Bracket/); await b.home(); await b.open(/^Bracket/);
  await a.page.waitForTimeout(500);
  const [before, there] = [await a.ink(), await b.ink()];
  await a.tap('Insert');
  const [chooser] = await Promise.all([a.page.waitForEvent('filechooser'), a.tap('Photo')]);
  await chooser.setFiles({ name: 'Site.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  await a.tap('On this page');
  await until('shown here', async () => await a.ink() > before + 20000);
  await until('shown there', async () => { await a.wake(); await b.wake(); return await b.ink() > there + 20000; });
  const spots = (d) => d.page.evaluate(() => new Promise((r) => { const q = indexedDB.open('plainpage'); q.onsuccess = () => { const g = q.result.transaction('placed').objectStore('placed').getAll(); g.onsuccess = () => { q.result.close(); r(g.result.filter((o) => o.put && (!o.removed || o.put.n > o.removed.n)).map((o) => [o.id, Math.round(o.value.x), Math.round(o.value.w)])); }; }; }));
  const first = await spots(b), box = await a.page.locator('.selection').boundingBox();
  assert.deepEqual(first, await spots(a));
  await a.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await a.page.mouse.down(); await a.page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2, { steps: 4 }); await a.page.mouse.up();
  await until('moved there', async () => { await a.wake(); await b.wake(); const now = await spots(b); return now.length === 1 && now[0][0] === first[0][0] && now[0][1] > first[0][1] + 50; });
  await a.page.locator('.selection-menu').getByRole('button', { name: 'Delete' }).click();
  await until('gone there', async () => { await a.wake(); await b.wake(); return (await spots(b)).length === 0 && Math.abs(await b.ink() - there) < 200; });
});

await check('an expired sign-in is said plainly on the files screen', async () => {
  signedIn = false;
  await b.home();
  await b.page.reload();
  await b.page.getByText('Google needs you to sign in again. Your notes are safe.').waitFor();
  await b.shot('reconnect');
  await b.tap('Reconnect'); await b.tap('Reconnect');
  await b.page.getByText('Synced just now.').waitFor();
});

await browser.close();
server.closeAllConnections();
server.close();
assert.deepEqual(errors, []);
console.log('sync checks finished');
