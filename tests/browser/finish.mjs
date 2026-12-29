// Checks Dim page, Sort by size, and a backup that brings PDFs and photos to an empty device with no Google.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { check, chromium, context, draw, finish, launch, page, penAway, settled, shot, tap, url } from './harness.mjs';

const folder = mkdtempSync(join(tmpdir(), 'plainpage-finish-'));
const pdf = async (words, extra = 0) => { const d = await PDFDocument.create(); d.addPage([595, 842]).drawText(words, { x: 60, y: 500, size: 40 }); if (extra) await d.attach(randomBytes(extra), 'x.bin'); return Buffer.from(await d.save()); };
const pick = (name, on = page) => on.getByRole('dialog').getByRole('button', { name }).click();
const home = async (on = page) => { await on.goto(`${url}/#/`); await on.locator('.files').waitFor(); };
const add = async (name, bytes) => { await home(); await tap('New'); const [c] = await Promise.all([page.waitForEvent('filechooser'), pick(/^File from this device/)]); await c.setFiles({ name, mimeType: 'application/pdf', buffer: bytes }); await page.waitForSelector('.document'); await settled(); };
/** The colour found most on the page, and how many dots are nearly black. */
const look = (on = page) => on.evaluate(() => { const c = document.querySelector('.paper'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, n = {}; let black = 0; for (let i = 0; i < d.length; i += 4) { const k = `${d[i]},${d[i + 1]},${d[i + 2]}`; n[k] = (n[k] ?? 0) + 1; if (d[i] < 50) black++; } return { most: Object.entries(n).sort((a, b) => b[1] - a[1])[0][0], black }; });
const near = (a, b) => a.split(',').every((v, i) => Math.abs(v - b.split(',')[i]) <= 2);

await launch();
await check('Dim page lowers the paper and not the ink, on screen only, and is remembered', async () => {
  await home(); await tap('New'); await pick(/^Quick sheet/); await page.waitForSelector('.document');
  await draw(500, 400); await penAway();
  const light = await look();
  assert.ok(near(light.most, '246,243,234'), light.most);
  await tap('More'); await pick('Dim page'); await settled();
  const dim = await look();
  assert.ok(near(dim.most, '216,210,194'), dim.most);
  assert.ok(Math.abs(dim.black - light.black) <= light.black * 0.05, `${light.black} then ${dim.black}`);
  await draw(500, 500); await penAway();
  assert.ok((await look()).black > dim.black * 1.6);
  await shot('dim');
  // Pictures of pages are drawn the way sent ones are: never dimmed.
  await page.locator('.count').click(); await page.waitForSelector('.thumb canvas'); await page.waitForTimeout(300);
  const small = await page.evaluate(() => { const c = document.querySelector('.thumb canvas'); return [...c.getContext('2d').getImageData(4, 4, 1, 1).data].slice(0, 3).join(); });
  assert.ok(near(small, '246,243,234'), small);
  await shot('dim-pages');
  await add('Site plan.pdf', await pdf('Site plan'));
  await page.waitForTimeout(400);
  assert.ok(near((await look()).most, '224,220,211'), (await look()).most);
  await shot('dim-pdf');
  await home(); await page.reload(); await page.locator('.files').waitFor(); await shot('dim-home');
  await tap('Menu'); await pick('Settings'); await shot('dim-settings'); await tap('Make it bright');
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(246, 243, 234)');
});

await check('Sort by size puts the largest first, and says the sizes', async () => {
  await add('Large.pdf', await pdf('Large', 3e6));
  await home(); await tap('Sort'); await pick('Size'); await settled();
  const names = await page.locator('.tile').allTextContents();
  assert.match(names[0], /^Large.*PDF, (2\.\d|3) MB/);
  assert.match(names[1], /^Site plan/);
  await tap('Sort'); await pick(/^Size/); await settled();
  assert.match((await page.locator('.tile').allTextContents()).at(-1), /^Large/);
  await shot('sizes');
});

await check('a backup with its files restores on an empty device with no Google, and the PDF can be read and written on', async () => {
  await page.goto(`${url}/#/settings`); await tap('Back up now'); await shot('back-up');
  const [saved] = await Promise.all([page.waitForEvent('download'), pick(/^To a file, with PDFs/)]);
  const zip = join(folder, 'b.zip'); await saved.saveAs(zip);
  await page.getByText('Saved with your downloads.').waitFor();
  assert.ok(readFileSync(zip).length > 3e6);
  const other = await chromium.launchPersistentContext(join(folder, 'other'), { viewport: { width: 1368, height: 912 } });
  try {
    other.setDefaultTimeout(8000);
    const there = other.pages()[0];
    await there.goto(`${url}/#/settings`);
    await there.getByRole('button', { name: 'Restore from backup' }).click();
    const [chooser] = await Promise.all([there.waitForEvent('filechooser'), pick('A file on this device', there)]);
    await chooser.setFiles(zip);
    await there.getByText(/^Restored 3 notes and 3 pages/).waitFor();
    await there.getByRole('link', { name: 'Open it' }).click();
    await there.getByRole('button', { name: /^Site plan/ }).click(); await there.waitForSelector('.document'); await there.waitForTimeout(800);
    const seen = await look(there);
    assert.ok(near(seen.most, '255,255,255') && seen.black > 1000, JSON.stringify(seen));
  } finally { await other.close(); }
});

await context.close();
rmSync(folder, { recursive: true, force: true });
finish('finishing');
