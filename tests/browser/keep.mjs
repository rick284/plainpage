// Checks keeping files on a device, letting them go, a newer version in Drive, and Send from My files, against a pretend Google.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { FakeDrive } from '../fakeDrive.ts';
import { pretendGoogle } from './google.mjs';
import { allowed, check, context, draw, finish, launch, page, penAway, PHONE, settled, shot, tap, url } from './harness.mjs';

const pdf = async (words) => { const d = await PDFDocument.create(); d.addPage([595, 842]).drawText(words, { x: 60, y: 760 }); return Buffer.from(await d.save()); };
const cloud = new FakeDrive();
allowed.push(/ERR_FAILED|ERR_INTERNET_DISCONNECTED/);
await launch(process.env.ONPHONE ? PHONE : {});
const google = await pretendGoogle(context, cloud);
const pick = (name) => page.getByRole('dialog').getByRole('button', { name }).click();
const home = async () => { await page.goto(`${url}/#/`); await page.locator('.files').waitFor(); };
const opened = async () => { await page.waitForSelector('.document'); await settled(); };
const held = () => page.evaluate(() => new Promise((r) => { const q = indexedDB.open('plainpage-files'); q.onsuccess = () => { const s = q.result.transaction('files').objectStore('files').getAllKeys(); s.onsuccess = () => { q.result.close(); r(s.result); }; }; }));
const wake = async () => { await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await page.waitForTimeout(250); };
const until = async (what, test) => { for (let i = 0; i < 60; i++) { if (await test()) return; await page.waitForTimeout(150); } assert.fail(what); };
const add = async (name, bytes) => { await home(); await tap('New'); const [c] = await Promise.all([page.waitForEvent('filechooser'), pick(/^File from this device/)]); await c.setFiles({ name, mimeType: 'application/pdf', buffer: bytes }); await opened(); };
const more = async () => { if (!(await page.getByRole('button', { name: 'More', exact: true }).isVisible())) await page.locator('.opener').click(); await tap('More'); };
const inDrive = () => cloud.live('file').filter((f) => f.appProperties.role === 'file');

await check('not kept, a file leaves only once Drive surely has it, and comes back whole when its note is opened', async () => {
  await add('Beam.pdf', await pdf('Beam'));
  // The phone keeps nothing until told to.
  if (process.env.ONPHONE) { await more(); await pick('Keep on this device'); await page.getByText(/opens with no connection/).waitFor(); }
  // With no Drive there is nowhere for it to go.
  await more(); await pick('Do not keep on this device'); await page.getByText(/once Google Drive is sure/).waitFor();
  assert.equal((await held()).length, 1);
  await page.goto(`${url}/#/settings`); await page.evaluate(() => { location.href = '/api/auth-start'; }); await page.waitForTimeout(1500);
  await home(); await until('sent', async () => { await wake(); return inDrive().length === 1; });
  const [file] = inDrive(), whole = file.bytes;
  await page.getByRole('button', { name: /^Beam/ }).click(); await opened();
  await more(); await pick('Keep on this device'); await page.getByText(/opens with no connection/).waitFor();
  // Damaged there: the one here must stay.
  file.bytes = whole.slice(0, 100);
  await more(); await pick('Do not keep on this device'); await page.getByText(/once Google Drive is sure/).waitFor();
  assert.equal((await held()).length, 1);
  file.bytes = whole;
  await more(); await pick('Keep on this device'); await page.waitForTimeout(200);
  await more(); await shot('keep-more'); await pick('Do not keep on this device'); await page.getByText(/come from Google Drive when you open it/).waitFor();
  assert.equal((await held()).length, 0);
  assert.equal(inDrive().length, 1, 'Drive keeps its copy');
  // Gone and offline: it says so. Kept again from My files, it opens with no connection.
  await home(); await page.reload(); await page.locator('.files').waitFor(); await page.waitForTimeout(500);
  assert.equal((await held()).length, 0, 'not fetched again by itself');
  await tap('Select'); await page.getByRole('button', { name: /^Beam/ }).click(); await shot('keep-home');
  await tap('Keep on this device'); await page.getByText(/opens with no connection/).waitFor();
  assert.equal((await held()).length, 1);
  await tap('Done');
  google.online = false;
  await page.getByRole('button', { name: /^Beam/ }).click(); await opened(); await page.waitForTimeout(500);
  const dark = await page.evaluate(() => { const c = document.querySelector('.paper'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 90) n++; return n; });
  assert.ok(dark > 50, `${dark} dark dots`);
  google.online = true;
});

await check('a newer version in Drive is offered once, opens beside the old one, and the ink stays where it was', async () => {
  const at = (t) => new Date(t).toISOString();
  cloud.files.set('picked', { id: 'picked', name: 'Plan.pdf', mimeType: 'application/pdf', parents: ['my-drive'], appProperties: {}, createdTime: at(0), modifiedTime: at(Date.now() - 3600_000), trashed: false, bytes: new Uint8Array(await pdf('First issue')) });
  google.chosen = 'picked';
  await context.unroute('**/api/picker'); await context.route('**/api/picker', (r) => r.fulfill({ contentType: 'text/html', body: `<script>addEventListener('message', () => parent.postMessage({ from: 'picker', picked: { id: 'picked' } }, location.origin)); parent.postMessage({ from: 'picker', ready: true }, location.origin);</script>` }));
  await home(); await tap('New'); await pick(/^File from Google Drive/); await opened();
  if (!process.env.ONPHONE) { await draw(500, 500); await penAway(); }
  await home(); await page.getByRole('button', { name: /^Plan/ }).click(); await opened(); await page.waitForTimeout(400);
  assert.equal(await page.locator('.newer').count(), 0);
  Object.assign(cloud.files.get('picked'), { modifiedTime: at(Date.now() + 3600_000), bytes: new Uint8Array(await pdf('Second issue')) });
  await home(); await page.getByRole('button', { name: /^Plan/ }).click(); await opened();
  await page.getByText('A newer version of Plan.pdf is available.').waitFor(); await shot('newer');
  const old = page.url();
  await tap('Open it'); await page.waitForURL((u) => u.href !== old); await opened();
  await home();
  assert.equal(await page.getByRole('button', { name: /^Plan/ }).count(), 2);
  await page.goto(old); await opened(); await page.waitForTimeout(500);
  assert.equal(await page.locator('.newer').count(), 0, 'said once');
});

await check('Send from My files gives the PDF without opening the note', async () => {
  await home(); await tap('Select'); await page.getByRole('button', { name: /^Beam/ }).click(); await tap('Send');
  const [saved] = await Promise.all([page.waitForEvent('download'), pick(/^PDF/)]);
  assert.equal(saved.suggestedFilename(), 'Beam.pdf');
  assert.equal((await PDFDocument.load(readFileSync(await saved.path()))).getPageCount(), 1);
  await page.getByText('Saved with your downloads.').waitFor();
});

await context.close();
finish('keeping');
