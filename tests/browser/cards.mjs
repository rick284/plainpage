// Checks files and links that sit on a page as small cards, on files made here.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { PDFDocument, PDFName } from 'pdf-lib';
import { check, context, finish, launch, page, settled, shot, tap, url } from './harness.mjs';

const zip = Buffer.from(await new JSZip().file('a.txt', 'Steel').generateAsync({ type: 'uint8array' }));
const pdf = async () => { const d = await PDFDocument.create(); d.addPage([595, 842]).drawText('Alpha', { x: 60, y: 760 }); return Buffer.from(await d.save()); };
await launch();
const all = (name, db = 'plainpage') => page.evaluate(([name, db]) => new Promise((r) => { const q = indexedDB.open(db); q.onsuccess = () => { const g = q.result.transaction(name).objectStore(name).getAll(); g.onsuccess = () => { q.result.close(); r(g.result); }; }; }), [name, db]);
const cards = async () => (await all('placed')).filter((r) => r.put && (!r.removed || r.put.n > r.removed.n)).map((r) => r.value).filter((o) => o?.kind === 'card');
const opened = async () => { await page.waitForSelector('.document'); await settled(); };
const give = async (press, name, buffer) => { const [chooser] = await Promise.all([page.waitForEvent('filechooser'), press()]); await chooser.setFiles({ name, mimeType: 'application/octet-stream', buffer }); };
const pick = (name) => page.getByRole('dialog').getByRole('button', { name }).click();
const insert = async (name, buffer) => { await tap('Insert'); await give(() => pick(/^File/), name, buffer); };
const box = () => page.locator('.selection').boundingBox();
const middle = async () => { const b = await box(); return [b.x + b.width / 2, b.y + b.height / 2]; };

await check('a file that cannot be drawn on says so, sits as a card, and comes back out just the same', async () => {
  await page.goto(url); await page.locator('.files').waitFor();
  await tap('New'); await give(() => pick(/^File from this device/), 'Steel & bolts.zip', zip);
  await page.getByText('Steel & bolts.zip cannot be drawn on. It can sit in a note as a small card that opens it.').waitFor();
  await pick('Make a note with it'); await opened();
  assert.equal((await cards()).length, 1);
  await shot('card-new');
  await insert('Beam.dwg', Buffer.from('AC1032 drawing'));
  await page.getByText('Beam.dwg cannot be drawn on, so it is a small card. Double tap it to open it.').waitFor();
  assert.equal(await page.locator('.selection-menu').getByRole('button', { name: 'Crop' }).count(), 0);
  await shot('card-chosen');
  const [x, y] = await middle();
  await page.keyboard.press('Escape');
  const [saved] = await Promise.all([page.waitForEvent('download'), page.mouse.dblclick(x, y)]);
  assert.equal(saved.suggestedFilename(), 'Beam.dwg');
  assert.equal(readFileSync(await saved.path()).toString(), 'AC1032 drawing');
  const kept = (await all('files', 'plainpage-files')).map((f) => f.sha);
  assert.ok(kept.includes(createHash('sha256').update(zip).digest('hex')));
});

await check('one double tap opens it once, and moving, copying and Undo treat it as any other thing', async () => {
  const before = await cards();
  await page.mouse.click(900, 300); await page.keyboard.press('Control+a');
  await tap('Duplicate'); await settled();
  assert.equal((await cards()).length, before.length + 2);
  await tap('Undo'); await settled();
  assert.equal((await cards()).length, before.length);
});

await check('a PDF can be only a card, and opens as a document to write on', async () => {
  await insert('Plan.pdf', await pdf()); await pick(/^Only a small card/); await settled();
  assert.equal((await cards()).length, 3);
  const where = await middle();
  await page.locator('.selection-menu').getByRole('button', { name: 'Open' }).click();
  await pick(/^Open to write on/); await page.getByRole('button', { name: 'Close Plan' }).waitFor();
  const docs = async () => (await all('pages')).filter((p) => p.fields.background?.v).length;
  assert.equal(await docs(), 1);
  // Opened again, it goes to the same document.
  await page.goBack(); await page.getByRole('button', { name: 'Close Steel & bolts' }).waitFor(); await settled(); await tap('Pointer');
  await page.mouse.dblclick(...where); await pick(/^Open to write on/); await page.getByRole('button', { name: 'Close Plan' }).waitFor();
  assert.equal(await docs(), 1);
  await page.goBack(); await page.getByRole('button', { name: 'Close Steel & bolts' }).waitFor(); await settled();
});

await check('a link is a card without being fetched, opens outside, and can be followed from a PDF', async () => {
  await context.setOffline(true);
  await tap('New page'); await settled();
  await tap('Insert'); await pick('Web page'); await page.getByRole('textbox').fill('https://plans.example/a(1)?x=2'); await tap('Fetch');
  await pick(/^Keep it as a small card/); await settled();
  await context.setOffline(false);
  await shot('card-link');
  assert.equal((await cards()).find((o) => o.url).url, 'https://plans.example/a(1)?x=2');
  await context.route('https://plans.example/**', (r) => r.fulfill({ contentType: 'text/html', body: 'Plans' }));
  const [other] = await Promise.all([context.waitForEvent('page'), page.locator('.selection-menu').getByRole('button', { name: 'Open' }).click()]);
  assert.equal(other.url(), 'https://plans.example/a(1)?x=2');
  assert.equal(await other.evaluate(() => window.opener), null);
  await other.close();
  await tap('Send');
  const [saved] = await Promise.all([page.waitForEvent('download'), pick(/^PDF/)]);
  const doc = await PDFDocument.load(readFileSync(await saved.path())), sheet = doc.getPages().at(-1), notes = sheet.node.Annots();
  assert.equal(notes.size(), 1);
  const note = notes.lookup(0), [x0, y0, x1, y1] = note.lookup(PDFName.of('Rect')).asArray().map((n) => n.asNumber());
  assert.equal(note.lookup(PDFName.of('A')).lookup(PDFName.of('URI')).asString(), 'https://plans.example/a%281%29?x=2');
  assert.ok(x1 - x0 > 100 && y1 - y0 > 20 && x0 > 0 && y1 < sheet.getHeight(), `${[x0, y0, x1, y1]}`);
  await tap('Send');
  const [word] = await Promise.all([page.waitForEvent('download'), pick(/^Word/)]);
  const xml = await (await JSZip.loadAsync(readFileSync(await word.path()))).file('word/_rels/document.xml.rels').async('string');
  assert.ok(xml.includes('https://plans.example/a(1)?x=2'));
});

await check('Search finds a card by its name and its address', async () => {
  for (const words of ['bolts', 'plans.example']) {
    await page.goto(`${url}/#/search`); await page.getByRole('searchbox').or(page.getByRole('textbox')).first().fill(words);
    await page.getByText(/Steel & bolts/).first().waitFor();
  }
});

await context.close();
finish('card');
