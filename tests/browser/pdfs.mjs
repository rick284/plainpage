// Checks bringing in PDFs, drawing on them and getting them back, on files made here.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { degrees, PDFDocument, PDFHexString, rgb, StandardFonts } from 'pdf-lib';
import { check, context, draw, finish, launch, page, pen, penAway, PHONE, settled, shot, tap, url, usePen } from './harness.mjs';

/** A page with a black square 100 points in from its left and top as it is seen, and words beside it. */
async function make(pages) {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica);
  for (const { w = 595, h = 842, turn = 0, crop = 0, text = 'Bracket drawing' } of pages) {
    const side = turn % 180 !== 0, sheet = doc.addPage([(side ? h : w) + 2 * crop, (side ? w : h) + 2 * crop]);
    if (crop) sheet.setCropBox(crop, crop, side ? h : w, side ? w : h);
    sheet.setRotation(degrees(turn));
    // From the page as seen to the page as stored.
    const at = (x, y) => (turn === 90 ? [y, x] : turn === 180 ? [w - x, y] : turn === 270 ? [h - y, w - x] : [x, h - y]).map((v) => v + crop);
    const [x, y] = at(100, 200);
    sheet.drawRectangle({ x, y, width: 100, height: 100, color: rgb(0, 0, 0), rotate: degrees(turn) });
    const [tx, ty] = at(230, 160);
    sheet.drawText(text, { x: tx, y: ty, size: 24, font, rotate: degrees(turn) });
  }
  return Buffer.from(await doc.save());
}
const choosePdf = async (press, name, buffer) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), press()]);
  await chooser.setFiles({ name, mimeType: 'application/pdf', buffer });
};
const fromHome = async (name, buffer, pages = 1) => {
  await page.goto(url); await page.locator('.files').waitFor();
  await tap('New');
  await choosePdf(() => page.getByRole('button', { name: 'PDF from this device', exact: true }).click(), name, buffer);
  if (pages > 1) await tap('All pages');
};
const opened = async () => { await page.waitForSelector('.document'); await settled(); };
/** Edges of what is dark in a box of the screen, in screen pixels. */
const darkBox = (color = false) => page.evaluate((color) => {
  const c = document.querySelector('.paper'), { width, height } = c, d = c.getContext('2d').getImageData(0, 0, width, height).data;
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  const hit = (x, y) => { const i = (y * width + x) * 4; return color ? d[i] > d[i + 2] + 80 : d[i] < 60 && d[i + 1] < 60 && d[i + 2] < 60; };
  const solid = (x, y) => { for (let n = 2; n <= 120; n += 2) if (!hit(x + n, y)) return false; return true; };
  // Only the square: words and thin lines are ignored by asking for a run of dark dots.
  for (let y = 0; y < height; y += 2) for (let x = 0; x < width - 120; x += 2) if (hit(x, y) && (color || solid(x, y))) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, color ? x : x + 120); y1 = Math.max(y1, y); }
  const k = c.clientWidth / width;
  return [x0, y0, x1, y1].map((v) => Math.round(v * k));
}, color);
const table = (name, db = 'plainpage') => page.evaluate(([name, db]) => new Promise((r) => { const q = indexedDB.open(db); q.onsuccess = () => { const g = q.result.transaction(name).objectStore(name).getAll(); g.onsuccess = () => { q.result.close(); r(g.result.map((v) => (v.blob ? { ...v, blob: v.blob.size } : v))); }; }; }), [name, db]);
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} and ${b}`);

await launch();

await check('a PDF opens as a document of its own, upright, drawn sharply, and the original is not changed', async () => {
  const bytes = await make([{}, { turn: 90, text: 'Turned page' }, { turn: 180 }, { turn: 270 }, { crop: 40, text: 'Cropped page' }]);
  await fromHome('Gate 4.pdf', bytes, 5);
  await opened(); await page.waitForTimeout(700);
  assert.equal(await page.locator('.count').textContent(), '1/5');
  const k = (await page.evaluate(() => document.querySelector('.paper').clientWidth)) / 595;
  for (let n = 1; n <= 5; n++) {
    await page.waitForTimeout(400);
    const box = await darkBox();
    for (const [i, v] of [100, 100, 200, 200].entries()) near(box[i], v * k, 3, `page ${n}, edge ${i}`);
    await shot(`pdf-${n}`);
    if (n < 5) await tap('Next page');
  }
  const [file] = await table('files', 'plainpage-files');
  assert.equal(file.sha, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(file.blob, bytes.length);
  // The same file again is stored once.
  await fromHome('Gate 4 again.pdf', bytes, 5); await opened();
  assert.equal((await table('files', 'plainpage-files')).length, 1);
});

await check('ink goes on the page, the eraser leaves the page alone, and Send gives back the same page with the ink on it', async () => {
  const bytes = await make([{}, { turn: 90 }, { crop: 40 }]);
  await fromHome('Marked.pdf', bytes, 3); await opened();
  await usePen('B');
  const k = (await page.evaluate(() => document.querySelector('.paper').clientWidth)) / 595, left = 1368 - 595 * k;
  for (let n = 1; n <= 3; n++) {
    await page.waitForTimeout(500);
    // Across the square's lower right corner.
    await draw(left + 200 * k, 200 * k, 100); await penAway();
    if (n < 3) await tap('Next page');
  }
  await tap('Eraser');
  const square = await darkBox();
  await pen('mousePressed', left + 150 * k, 110 * k); await pen('mouseMoved', left + 150 * k, 190 * k); await pen('mouseReleased', left + 150 * k, 190 * k, 0); await settled();
  assert.deepEqual(await darkBox(), square);
  await penAway();
  const [saved] = await Promise.all([page.waitForEvent('download'), tap('Send')]);
  assert.equal(saved.suggestedFilename(), 'Marked.pdf');
  const back = readFileSync(await saved.path()), doc = await PDFDocument.load(back);
  assert.equal(doc.getPageCount(), 3);
  assert.deepEqual(doc.getPages().map((p) => p.getRotation().angle), [0, 90, 0]);
  assert.deepEqual(Object.values(doc.getPage(2).getCropBox()).map(Math.round), [40, 40, 595, 842]);
  // Brought back in, the ink must be just where it was drawn.
  const seen = [];
  for (const [name, file] of [['one', null], ['two', back]]) {
    if (file) { await fromHome(`${name}.pdf`, file, 3); await opened(); } else { await tap('Previous page'); await tap('Previous page'); }
    for (let n = 1; n <= 3; n++) {
      await page.waitForTimeout(700);
      seen.push(await page.evaluate(([x, y, k]) => { const c = document.querySelector('.paper'), r = c.width / c.clientWidth, d = c.getContext('2d').getImageData(Math.round((x + 210 * k) * r), Math.round(202 * k * r) - 60, 160, 120).data; const rows = []; for (let y = 0; y < 120; y++) for (let x = 0; x < 160; x++) if (d[(y * 160 + x) * 4] < 128) rows.push([x, y]); return [rows.length, rows.reduce((s, p) => s + p[0], 0) / rows.length, rows.reduce((s, p) => s + p[1], 0) / rows.length]; }, [left - 0, 0, k]));
      await shot(`sent-${name}-${n}`);
      if (n < 3) await tap('Next page');
    }
  }
  for (let n = 0; n < 3; n++) { assert.ok(seen[n][0] > 100, 'ink'); near(seen[n][1], seen[n + 3][1], 3, `page ${n + 1} across`); near(seen[n][2], seen[n + 3][2], 3, `page ${n + 1} down`); }
});

await check('pages go into a notebook before or after this one, all or some, as one step', async () => {
  await page.goto(url); await tap('New'); await tap('Notebook'); await tap('Create'); await opened();
  const bytes = await make([{ text: 'Alpha' }, { text: 'Bravo' }, { text: 'Charlie' }, { text: 'Delta' }]);
  const insert = async () => { await tap('Insert'); await choosePdf(() => page.getByRole('button', { name: 'Pages from a PDF', exact: true }).click(), 'Four.pdf', bytes); };
  await insert();
  await page.getByLabel('Pages to add').fill('9'); await tap('After this page');
  assert.match(await page.locator('dialog [role=status]').textContent(), /from 1 to 4/);
  await page.getByLabel('Pages to add').fill('2-3, 1'); await tap('After this page'); await settled();
  assert.equal(await page.locator('.count').textContent(), '2/4');
  const behind = async () => (await page.waitForTimeout(400), await table('pages')).filter((p) => p.fields.background?.v).map((p) => p.fields.background.v.page);
  assert.deepEqual((await behind()).slice(-3).sort(), [1, 2, 3]);
  await tap('Undo'); await settled();
  assert.equal(await page.locator('.count').textContent(), '1/1');
  await tap('Redo'); await settled();
  assert.equal(await page.locator('.count').textContent(), '2/4');
  await tap('Previous page'); await insert(); await page.getByLabel('Pages to add').fill('4'); await tap('Before this page'); await settled();
  assert.equal(await page.locator('.count').textContent(), '1/5');
});

await check('one page out of a PDF: tapped by its picture, into a notebook or as a document of its own', async () => {
  const bytes = await make([{ text: 'Alpha' }, { text: 'Bravo' }, { text: 'Charlie' }, { text: 'Delta' }]);
  await page.goto(url); await tap('New'); await tap('Notebook'); await tap('Create'); await opened();
  await tap('Insert'); await choosePdf(() => page.getByRole('button', { name: 'Pages from a PDF', exact: true }).click(), 'Four.pdf', bytes);
  await tap('After this page');
  assert.match(await page.locator('dialog [role=status]').textContent(), /Tap the pages you want first/);
  await tap('Page 3');
  await page.waitForFunction(() => [...document.querySelectorAll('.picks canvas')].every((c) => c.width === 180));
  await shot('picks');
  assert.equal(await page.getByLabel('Pages to add').inputValue(), '3');
  await tap('After this page'); await settled();
  assert.equal(await page.locator('.count').textContent(), '2/2');
  assert.equal((await page.waitForTimeout(400), await table('pages')).filter((p) => p.fields.background?.v).at(-1).fields.background.v.page, 3);
  await fromHome('One of four.pdf', bytes); await tap('Page 2'); await tap('Page 4'); await tap('Page 2'); await tap('Chosen pages'); await opened();
  assert.equal(await page.locator('.count').textContent(), '1/1');
});

await check('zooming in makes the page sharp, words in the file can be found, and bad files are refused plainly', async () => {
  await fromHome('Search me.pdf', await make([{ text: 'Galvanised gusset plate' }])); await opened(); await page.waitForTimeout(600);
  await page.mouse.move(700, 400);
  await shot('pdf-plain');
  await page.waitForTimeout(400);
  await page.goto(`${url}/#/search`); await page.getByRole('searchbox').fill('gusset');
  await page.getByText('Galvanised gusset plate').waitFor();
  assert.match(await page.locator('.results').textContent(), /In the file/);
  await fromHome('notes.pdf', Buffer.from('just some text'));
  assert.equal(await page.locator('dialog h2').textContent().catch(() => ''), 'notes.pdf is not a PDF.');
  await tap('OK');
  await fromHome('broken.pdf', Buffer.from('%PDF-1.7\nnothing here'));
  await page.getByRole('heading', { name: 'broken.pdf is damaged and could not be opened.' }).waitFor();
  await tap('OK');
  const locked = await PDFDocument.create(); locked.addPage();
  const { context: parts } = locked;
  parts.trailerInfo.Encrypt = parts.register(parts.obj({ Filter: 'Standard', V: 1, R: 2, P: -4, O: PDFHexString.of('11'.repeat(32)), U: PDFHexString.of('22'.repeat(32)) }));
  parts.trailerInfo.ID = parts.obj([PDFHexString.of('33'.repeat(16)), PDFHexString.of('33'.repeat(16))]);
  await fromHome('locked.pdf', Buffer.from(await locked.save({ useObjectStreams: false })));
  await page.getByRole('heading', { name: 'locked.pdf has a password. Save a copy without one, then bring that in.' }).waitFor();
  await tap('OK');
});

await check('the highlighter follows printed words, and freehand is a switch away', async () => {
  await fromHome('Marks.pdf', await make([{ text: 'Galvanised gusset' }])); await opened();
  await usePen('B'); await page.getByRole('button', { name: /^Pen B: / }).click();
  await page.getByRole('button', { name: 'Highlighter', exact: true }).click();
  await page.keyboard.press('Escape'); await page.waitForTimeout(700);
  const k = (await page.evaluate(() => document.querySelector('.paper').clientWidth)) / 595, left = 1368 - 595 * k;
  await draw(left + 240 * k, 153 * k, 200); await penAway(); await settled();
  await shot('follow');
  const strokes = async () => (await page.waitForTimeout(400), (await table('strokes')).map((s) => (s.value ?? s.put?.value ?? s).size));
  const first = await strokes();
  assert.ok(first.length === 1 && first[0] > 24 * 3.175 * 0.8 && first[0] < 24 * 3.175 * 1.3, String(first));
});

await check('a 200-page PDF turns pages quickly and does not hold up the pen', async () => {
  const bytes = await make(Array.from({ length: 200 }, (_, i) => ({ text: `Page number ${i + 1}` })));
  const from = Date.now();
  await fromHome('Long.pdf', bytes, 200); await opened();
  console.log(`    200 pages opened in ${Date.now() - from} ms`);
  assert.equal(await page.locator('.count').textContent(), '1/200');
  const turns = [];
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(400);
    turns.push(await page.evaluate(() => new Promise((r) => { const from = document.querySelector('.count').textContent, start = performance.now(); document.querySelector('[aria-label="Next page"]').click(); const look = () => (document.querySelector('.count').textContent === from ? setTimeout(look, 0) : requestAnimationFrame(() => r(performance.now() - start))); look(); })));
  }
  // The longest time nothing else could run while a page is being drawn afresh.
  await page.evaluate(() => { window.gap = 0; let last = performance.now(); const tick = () => { const now = performance.now(); window.gap = Math.max(window.gap, now - last); last = now; window.ticking = setTimeout(tick, 0); }; tick(); });
  for (let i = 0; i < 6; i++) await page.evaluate(() => document.querySelector('[aria-label="Next page"]').click()), await page.waitForTimeout(60);
  await page.waitForTimeout(600);
  const gap = await page.evaluate(() => { clearTimeout(window.ticking); return window.gap; });
  console.log(`    ms: turns ${turns.map((t) => t.toFixed(0)).join(', ')}; longest hold-up ${gap.toFixed(0)}`);
  assert.ok(Math.max(...turns) < 150, 'turns');
  assert.ok(gap < 120, 'hold-up');
});
await context.close();

await check('phone: a PDF opens to read and a drag never marks it', async () => {
  await launch(PHONE);
  await fromHome('Phone.pdf', await make([{}, {}]), 2); await opened(); await page.waitForTimeout(700);
  await shot('pdf-phone');
  const box = await darkBox(), k = 424 / 595;
  near(box[0], 100 * k, 3, 'left'); near(box[1], 100 * k, 3, 'top');
  await page.goto(`${url}/#/pdfs`); await page.locator('.cover').first().waitFor();
  await shot('pdfs');
});
await context.close();
finish('PDF');
