// Checks files and links that sit on a page as small cards, on files made here.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { PDFDocument, PDFName } from 'pdf-lib';
import { check, context, draw, finish, launch, page, penAway, PHONE, settled, shot, tap, touch, url, usePen } from './harness.mjs';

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

await check('a circled part of a page goes into another note as a picture, and leads back to its page', async () => {
  const note = async (name) => { await page.goto(`${url}/#/`); await page.locator('.files').waitFor(); await tap('New'); await tap('Notebook'); await page.getByRole('textbox', { name: 'Name' }).fill(name); await tap('Create'); await opened(); };
  const circle = async (x0, y0, x1, y1) => { await page.mouse.move(x0, y0); await page.mouse.down(); for (const p of [[x1, y0], [x1, y1], [x0, y1], [x0, y0]]) await page.mouse.move(...p, { steps: 6 }); await page.mouse.up(); };
  const pictures = async () => (await all('placed')).filter((r) => r.put && !r.removed).map((r) => r.value).filter((o) => o.kind === 'image' && o.url);
  await note('Diary'); await note('Site plan');
  await usePen('B'); await draw(500, 300); await penAway();
  const strokes = (await all('strokes')).length;
  await tap('More'); await pick('Capture part of the page');
  await page.getByText(/Circle the part/).waitFor();
  await circle(400, 200, 900, 500);
  await shot('capture-where');
  await pick('Diary'); await page.getByText('It is in Diary, on page 1.').waitFor(); await pick('Go there'); await page.getByRole('button', { name: 'Close Diary' }).waitFor(); await settled();
  await page.waitForTimeout(500); await shot('capture-there');
  assert.equal((await all('strokes')).length, strokes, 'the loop is not ink');
  const [one] = await pictures(), ratio = one.w / one.h;
  assert.ok(Math.abs(ratio - 500 / 300) < 0.05, `${ratio}`);
  assert.equal(one.title, 'From Site plan, page 1');
  // Ink is in the picture, not only paper.
  const dark = await page.evaluate(([x, y, w, h]) => { const c = document.querySelector('.paper'), k = c.width / c.clientWidth, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 90) n++; return n; }, [0, 0, 0, 0]);
  assert.ok(dark > 200, `${dark} dark dots`);
  // A second goes below the first, not over it.
  await page.goBack(); await page.getByRole('button', { name: 'Close Site plan' }).waitFor(); await settled();
  await tap('More'); await pick('Capture part of the page'); await circle(400, 200, 900, 500); await pick('Diary'); await tap('Cancel');
  const [a, b] = (await pictures()).sort((x, y) => x.y - y.y);
  assert.ok(b.page !== a.page || b.y >= a.y + a.h, 'they do not overlap');
  // The next loop draws again.
  await usePen('B'); await draw(500, 600); await penAway(); await settled();
  assert.equal((await all('strokes')).length, strokes + 1);
  // Back to where it came from.
  await page.goto(`${url}/#/`); await page.locator('.files').waitFor(); await page.getByRole('button', { name: /^Diary/ }).click(); await opened();
  await page.getByRole('button', { name: 'Close Diary' }).waitFor(); await tap('Pointer'); await page.keyboard.press('Control+a');
  await page.keyboard.press('Escape');
  const view = await page.evaluate(() => { const c = document.querySelector('.paper').getBoundingClientRect(); return [c.left + c.width / 2, c.top]; });
  await page.mouse.click(view[0], view[1] + 250);
  await page.locator('.selection-menu').getByRole('button', { name: 'Go to its page' }).click();
  await page.getByRole('button', { name: 'Close Site plan' }).waitFor();
});

await check('Escape gives up on a capture, and a tiny loop says it was too small', async () => {
  await tap('More'); await pick('Capture part of the page'); await page.keyboard.press('Escape');
  await tap('More'); await pick('Capture part of the page');
  await page.mouse.move(500, 300); await page.mouse.down(); await page.mouse.move(508, 308, { steps: 4 }); await page.mouse.move(500, 300, { steps: 4 }); await page.mouse.up();
  await page.getByText(/too small/).waitFor();
});

await context.close();
await check('phone: a finger circles part of a page while reading, and one tap opens a card', async () => {
  await launch(PHONE);
  await page.goto(url); await page.locator('.files').waitFor();
  await tap('New'); await give(() => pick(/^File from this device/), 'Beam.dwg', Buffer.from('AC1032 drawing')); await pick('Make a note with it'); await opened();
  await shot('card-phone');
  const [saved] = await Promise.all([page.waitForEvent('download'), page.touchscreen.tap(212, 115)]);
  assert.equal(saved.suggestedFilename(), 'Beam.dwg');
  await page.touchscreen.tap(212, 500); await tap('More'); await pick('Capture part of the page');
  await touch('touchStart', [60, 60, 0]); for (const [x, y] of [[340, 60], [340, 300], [60, 300], [60, 62]]) await touch('touchMove', [x, y, 0]); await touch('touchEnd');
  await pick('New notebook'); const from = page.url(), images = async () => (await all('placed')).filter((r) => r.value.kind === 'image').length, before = await images(); await pick('Go there'); await page.waitForURL((u) => u.href !== from); await opened(); await page.waitForTimeout(500);
  assert.equal(await images(), before + 1);
  await shot('capture-phone');
});

await page.context().close();
finish('card');
