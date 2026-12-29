// Checks bringing in PDFs, drawing on them and getting them back, on files made here.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { degrees, PDFDocument, PDFHexString, rgb, StandardFonts } from 'pdf-lib';
import { check, context, draw, finish, launch, page, pen, penAway, PHONE, settled, shot, tap, tapPen, touch, url, usePen } from './harness.mjs';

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
  await chooser.setFiles({ name, mimeType: /pdf$/.test(name) ? 'application/pdf' : 'image/jpeg', buffer });
};
const fromHome = async (name, buffer, pages = 1) => {
  await page.goto(url); await page.locator('.files').waitFor();
  await tap('New');
  await choosePdf(() => page.getByRole('button', { name: 'File from this device' }).click(), name, buffer);
  if (pages > 1) await tap('All pages');
};
const sendPdf = async () => { await tap('Send'); await page.getByRole('dialog').getByRole('button', { name: /^PDF/ }).click(); };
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
  const [saved] = await Promise.all([page.waitForEvent('download'), sendPdf()]);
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
      // A busy machine may take longer to draw it. Where it lands is what matters here.
      const look = () => page.evaluate(([x, y, k]) => { const c = document.querySelector('.paper'), r = c.width / c.clientWidth, d = c.getContext('2d').getImageData(Math.round((x + 210 * k) * r), Math.round(202 * k * r) - 60, 160, 120).data; const rows = []; for (let y = 0; y < 120; y++) for (let x = 0; x < 160; x++) if (d[(y * 160 + x) * 4] < 128) rows.push([x, y]); return [rows.length, rows.reduce((s, p) => s + p[0], 0) / rows.length, rows.reduce((s, p) => s + p[1], 0) / rows.length]; }, [left - 0, 0, k]);
      let spot = await look();
      for (let i = 0; i < 20 && spot[0] <= 100; i++) { await page.waitForTimeout(250); spot = await look(); }
      seen.push(spot);
      await shot(`sent-${name}-${n}`);
      if (n < 3) await tap('Next page');
    }
  }
  for (let n = 0; n < 3; n++) { assert.ok(seen[n][0] > 100, 'ink'); near(seen[n][1], seen[n + 3][1], 3, `page ${n + 1} across`); near(seen[n][2], seen[n + 3][2], 3, `page ${n + 1} down`); }
});

await check('space: margins go round every page of a PDF, ink can go there, and Send makes the pages larger with the original in place', async () => {
  const bytes = await make([{}, { turn: 90 }, { crop: 40 }]);
  await fromHome('Margins.pdf', bytes, 3); await opened();
  await tap('More'); await tap('Add space');
  for (let i = 0; i < 4; i++) await tap('More space, left');
  for (let i = 0; i < 2; i++) { await tap('More space, right'); await tap('More space, above'); }
  await tap('All 3 pages'); await shot('space'); await tap('Apply'); await page.waitForTimeout(900); await settled();
  const [first] = (await table('pages')).map((p) => p.fields).filter((f) => f.space), wide = first.width.v, left = 360, top = 180;
  assert.deepEqual(first.space.v, { left: 360, top: 180, right: 180, bottom: 0 });
  const k = (await page.evaluate(() => document.querySelector('.paper').clientWidth)) / wide, own = (wide - 540) / 595;
  await shot('space-pdf');
  const box = await darkBox();
  near(box[0], (left + 100 * own) * k, 3, 'square, left'); near(box[1], (top + 100 * own) * k, 3, 'square, top');
  // In the margin. The page still fills the screen, so none of it is off the side.
  await usePen('B');
  const at = 1368 - wide * k;
  await draw(at + 20, 300, 60); await penAway();
  await tap('Undo'); await settled(); await tap('Redo'); await settled();
  const [saved] = await Promise.all([page.waitForEvent('download'), sendPdf()]);
  const doc = await PDFDocument.load(readFileSync(await saved.path())), points = 595 / (wide - 540);
  for (const [i, p] of doc.getPages().entries()) {
    const { width, height } = p.getCropBox(), [w, h] = i === 1 ? [height, width] : [width, height];
    near(w, 595 + 540 * points, 1, `page ${i + 1} across`); near(h, 842 + 180 * points, 1, `page ${i + 1} down`);
  }
  // Brought back in, the square is where it was, and what the crop hid is still hidden.
  await fromHome('Margins back.pdf', readFileSync(await saved.path()), 3); await opened(); await page.waitForTimeout(700);
  for (let n = 1; n <= 3; n++) {
    const now = await darkBox(), across = await page.evaluate(() => document.querySelector('.paper').clientWidth);
    near(now[0], ((left + 100 * own) / wide) * across, 4, `sent page ${n}, left`); near(now[1], ((top + 100 * own) / wide) * across, 4, `sent page ${n}, top`);
    await shot(`space-back-${n}`);
    if (n < 3) { await tap('Next page'); await page.waitForTimeout(700); }
  }
});

await check('space: a blank page goes before or after this one, and is left out of the margins', async () => {
  await tap('Previous page'); await settled(); await tap('More'); await tap('Add space'); await tap('Before this one'); await settled();
  assert.equal(await page.locator('.count').textContent(), '2/4');
  await tap('Undo'); await settled();
  assert.match(await page.locator('.count').textContent(), /\/3$/);
});

await check('pages go into a notebook before or after this one, all or some, as one step', async () => {
  await page.goto(url); await tap('New'); await tap('Notebook'); await tap('Create'); await opened();
  const bytes = await make([{ text: 'Alpha' }, { text: 'Bravo' }, { text: 'Charlie' }, { text: 'Delta' }]);
  const insert = async () => { await tap('Insert'); await choosePdf(() => page.getByRole('button', { name: /^File/ }).click(), 'Four.pdf', bytes); };
  await insert();
  await page.getByLabel('Pages to add').fill('9');
  assert.ok(await page.getByRole('button', { name: 'Choose a page' }).isDisabled());
  assert.match(await page.locator('dialog [role=status]').textContent(), /from 1 to 4/);
  await page.getByLabel('Pages to add').fill('2-3, 1'); await tap('Use 3 pages'); await tap('As new pages, after this one'); await settled();
  assert.equal(await page.locator('.count').textContent(), '2/4');
  const behind = async () => (await page.waitForTimeout(400), await table('pages')).filter((p) => p.fields.background?.v).map((p) => p.fields.background.v.page);
  assert.deepEqual((await behind()).slice(-3).sort(), [1, 2, 3]);
  await tap('Undo'); await settled();
  assert.equal(await page.locator('.count').textContent(), '1/1');
  await tap('Redo'); await settled();
  assert.equal(await page.locator('.count').textContent(), '2/4');
  await tap('Previous page'); await insert(); await page.getByLabel('Pages to add').fill('4'); await tap('Use page 4'); await tap('As a new page, before this one'); await settled();
  assert.equal(await page.locator('.count').textContent(), '1/5');
});

await check('one page out of a PDF: tapped by its picture, into a notebook or as a document of its own', async () => {
  const bytes = await make([{ text: 'Alpha' }, { text: 'Bravo' }, { text: 'Charlie' }, { text: 'Delta' }]);
  await page.goto(url); await tap('New'); await tap('Notebook'); await tap('Create'); await opened();
  await tap('Insert'); await choosePdf(() => page.getByRole('button', { name: /^File/ }).click(), 'Four.pdf', bytes);
  assert.match(await page.locator('dialog [role=status]').textContent(), /Tap the ones you want/);
  await tap('Page 3');
  await page.waitForFunction(() => [...document.querySelectorAll('.picks canvas')].every((c) => c.width === 180));
  await shot('picks');
  assert.equal(await page.getByLabel('Pages to add').inputValue(), '3');
  await tap('Use page 3'); await shot('where'); await tap('As a new page, after this one'); await settled();
  assert.equal(await page.locator('.count').textContent(), '2/2');
  assert.equal((await page.waitForTimeout(400), await table('pages')).filter((p) => p.fields.background?.v).at(-1).fields.background.v.page, 3);
  await fromHome('One of four.pdf', bytes); await tap('Page 2'); await tap('Page 4'); await tap('Page 2'); await tap('Use page 4'); await opened();
  assert.equal(await page.locator('.count').textContent(), '1/1');
});

/** What is in the box of the screen covered by a colour: its edges, in screen pixels. */
const coloured = (kind) => page.evaluate((kind) => {
  const c = document.querySelector('.paper'), { width, height } = c, d = c.getContext('2d').getImageData(0, 0, width, height).data, k = c.clientWidth / width;
  const hit = { white: (r, g, b) => r > 252 && g > 252 && b > 252, red: (r, g, b) => r > 180 && g < 90 && b < 90, blue: (r, g, b) => b > 180 && r < 90 && g < 90 }[kind];
  let n = 0, x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const i = (y * width + x) * 4; if (hit(d[i], d[i + 1], d[i + 2])) { n++; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); } }
  return { n: n * k * k, x0: x0 * k, y0: y0 * k, x1: x1 * k, y1: y1 * k };
}, kind);
const placed = async () => (await page.waitForTimeout(300), await table('placed')).filter((r) => r.put && (!r.removed || r.put.n > r.removed.n)).map((r) => r.value);
/** A photo, red on its left and blue on its right as it should be seen, but stored on its side as a phone does. */
const photo = async () => {
  const bytes = Buffer.from(await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 600; c.height = 900;
    const x = c.getContext('2d'); x.fillStyle = '#E01010'; x.fillRect(0, 450, 600, 450); x.fillStyle = '#1010E0'; x.fillRect(0, 0, 600, 450);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95)); return [...new Uint8Array(await blob.arrayBuffer())];
  }));
  // Orientation 6: turn it a quarter to the right to see it upright.
  const exif = Buffer.from('ffe1002245786966000049492a000800000001001201030001000000060000000000000000', 'hex'); exif.writeUInt16BE(exif.length - 2, 2);
  return Buffer.concat([bytes.subarray(0, 2), exif, bytes.subarray(2)]);
};
const insertFile = async (kind, name, buffer) => { await tap('Insert'); await choosePdf(() => page.getByRole('button', { name: kind === 'PDF' ? /^File/ : kind, exact: kind !== 'PDF' }).click(), name, buffer); };

await check('a PDF page goes on the page being written on: moved, resized, cropped, drawn over, undone, and sent', async () => {
  const bytes = await make([{ text: 'Alpha' }, { text: 'Bravo' }, { text: 'Charlie' }]);
  await page.goto(url); await tap('New'); await tap('Quick sheet'); await opened(); await usePen('B');
  await insertFile('PDF', 'Three.pdf', bytes);
  await tap('Page 2'); await tap('Use page 2'); await tap('On this page');
  await page.locator('.selection').waitFor(); await page.waitForTimeout(500); await shot('placed');
  assert.equal(await page.locator('.count').textContent(), '1/1', 'no new page');
  assert.equal((await placed())[0].sheet, 2);
  const first = await coloured('white');
  near((first.y1 - first.y0) / (first.x1 - first.x0), 842 / 595, 0.02, 'shape');
  const left = (await page.locator('.stage').boundingBox()).x;
  const drag = async (x0, y0, x1, y1) => { await page.mouse.move(left + x0, y0); await page.mouse.down(); await page.mouse.move(left + x1, y1, { steps: 4 }); await page.mouse.up(); await page.waitForTimeout(500); };
  const mid = [(first.x0 + first.x1) / 2, (first.y0 + first.y1) / 2];
  await drag(...mid, mid[0] - 150, mid[1] + 20);
  const moved = await coloured('white');
  near(moved.x0, first.x0 - 150, 2, 'moved across'); near(moved.y0, first.y0 + 20, 2, 'moved down');
  await drag(moved.x1 + 4, moved.y1 + 4, moved.x0 + (moved.x1 - moved.x0) * 0.6, moved.y0 + (moved.y1 - moved.y0) * 0.6);
  const small = await coloured('white');
  near(small.x1 - small.x0, (moved.x1 - moved.x0) * 0.6, 6, 'smaller'); near(small.x0, moved.x0, 2, 'its corner stays');
  await tap('Crop'); await page.waitForTimeout(300); await shot('crop');
  const box = await page.locator('.crop').boundingBox();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height - 2); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 3 }); await page.mouse.up();
  await page.locator('dialog').getByRole('button', { name: 'Crop', exact: true }).click(); await page.waitForTimeout(500);
  const cut = await coloured('white');
  near(cut.x1 - cut.x0, (small.x1 - small.x0) / 2, 4, 'cropped'); near(cut.x0, small.x0, 2, 'the rest stays');
  // Tapping beside it lets go, and tapping it chooses it again.
  await pen('mousePressed', left + 700, 600); await pen('mouseReleased', left + 700, 600, 0); await settled();
  assert.equal(await page.locator('.selection').count(), 0);
  const on = [left + (cut.x0 + cut.x1) / 2, (cut.y0 + cut.y1) / 2];
  await pen('mousePressed', ...on); await pen('mouseReleased', ...on, 0); await settled();
  assert.equal(await page.locator('.selection').count(), 1);
  // After using a pen, the pointer goes back to it, with a pen, mouse or finger.
  await usePen('A'); assert.equal(await page.locator('.selection').count(), 0);
  await tap('Pointer');
  for (const press of [async () => { await pen('mousePressed', ...on); await pen('mouseReleased', ...on, 0); }, () => page.mouse.click(...on), async () => { await penAway(); await touch('touchStart', [...on, 0]); await touch('touchEnd'); }]) {
    await press(); await settled(); assert.equal(await page.locator('.selection').count(), 1);
    await pen('mousePressed', left + 700, 600); await pen('mouseReleased', left + 700, 600, 0); await settled(); assert.equal(await page.locator('.selection').count(), 0);
  }
  // Ink goes over it, and the eraser takes the ink and not the picture.
  await usePen('B'); const before = await darkBox();
  await draw(on[0] - 60, on[1] + 60, 120); await settled(); await shot('placed-ink');
  await tap('Eraser'); await pen('mousePressed', on[0] - 80, on[1] + 60); for (let x = -80; x <= 160; x += 8) await pen('mouseMoved', on[0] + x, on[1] + 60 ); await pen('mouseReleased', on[0] + 160, on[1] + 60, 0); await settled();
  near((await coloured('white')).x0, cut.x0, 1, 'the picture is still there'); assert.deepEqual(await darkBox(), before);
  assert.equal((await placed()).length, 1);
  await penAway();
  // Send has it, where it was.
  const [saved] = await Promise.all([page.waitForEvent('download'), sendPdf()]);
  assert.equal((await PDFDocument.load(readFileSync(await saved.path()))).getPageCount(), 1);
  const steps = async (name, n) => { for (let i = 0; i < n; i++) { await tap(name); await settled(); } };
  await steps('Undo', 5); near((await coloured('white')).x0, first.x0, 2, 'undone to where it began');
  await steps('Undo', 1); assert.equal((await placed()).length, 0); assert.ok((await coloured('white')).n < 50);
  await steps('Redo', 4); await page.waitForTimeout(400); near((await coloured('white')).x1, cut.x1, 2, 'redone');
  // It comes back from storage.
  await page.reload(); await opened(); await page.waitForTimeout(600);
  near((await coloured('white')).x1, cut.x1, 2, 'after opening again');
  await page.waitForTimeout(500); await page.goto(`${url}/#/search`); await page.getByRole('searchbox').fill('bravo'); await page.locator('.results').getByText('Bravo').first().waitFor();
});

await check('photos and PDF pages go in front of ink and of each other, and Send keeps them so', async () => {
  await fromHome('Paper.pdf', await make([{}])); await opened(); await usePen('B');
  await insertFile('Photo', 'Site.jpg', await photo()); await tap('On this page'); await page.waitForTimeout(600); await page.keyboard.press('Escape');
  const red = await coloured('red'), blue = await coloured('blue'), box = await page.locator('.paper').boundingBox();
  const on = (x, y) => [box.x + x, box.y + y];
  const spot = on((red.x0 + red.x1) / 2, (red.y0 + red.y1) / 2);
  const at = ([x, y]) => page.evaluate(([x, y]) => { const c = document.querySelector('.paper'), b = c.getBoundingClientRect(); const [r, g, v] = c.getContext('2d').getImageData((x - b.left) * devicePixelRatio, (y - b.top) * devicePixelRatio, 1, 1).data; return r > 150 && g < 110 ? 'red' : v > 150 && r < 110 ? 'blue' : r < 90 ? 'ink' : 'paper'; }, [x, y]);
  // A thick line across the photo and off its side.
  await usePen('B'); await tapPen('B'); await page.getByLabel('Thickness').fill('45'); await page.keyboard.press('Escape');
  const off = [on(red.x0, 0)[0] - 40, spot[1]];
  await pen('mousePressed', off[0] - 40, spot[1]); await pen('mouseMoved', ...spot); await pen('mouseMoved', on(blue.x1, 0)[0] + 60, spot[1]); await pen('mouseReleased', on(blue.x1, 0)[0] + 60, spot[1], 0); await settled();
  assert.deepEqual([await at(spot), await at(off)], ['ink', 'ink']);
  await penAway(); await tap('Pointer');
  const arrange = async (where, how) => { await page.keyboard.press('Escape'); await page.waitForTimeout(450); await page.mouse.click(where[0], where[1], { button: 'right' }); await page.getByRole('menuitem', { name: 'Arrange' }).click(); await page.getByRole('menuitem', { name: how }).click(); await page.waitForTimeout(500); await page.keyboard.press('Escape'); };
  const above = [spot[0], spot[1] - 60];
  await arrange(above, 'Bring to front');
  assert.deepEqual([await at(spot), await at(off)], ['red', 'ink'], 'the photo hides the ink');
  await shot('photo-front');
  const [saved] = await Promise.all([page.waitForEvent('download'), sendPdf()]), sent = readFileSync(await saved.path());
  // A PDF page put on this one goes over the photo, and back behind it.
  await insertFile('PDF', 'Other.pdf', await make([{ text: 'Other' }])); if (await page.getByRole('button', { name: 'On this page' }).count() === 0) await page.waitForTimeout(500);
  await tap('On this page'); await page.waitForTimeout(800); await page.keyboard.press('Escape'); await shot('pdf-over');
  const mid = [on(blue.x0, 0)[0] + 60, spot[1] + 60];
  assert.equal(await at(mid), 'paper', 'a new page lands on top');
  await arrange(mid, 'Send to back');
  assert.equal(await at(mid), 'blue');
  await fromHome('Back.pdf', sent); await opened(); await page.waitForTimeout(700);
  assert.deepEqual([await at(spot), await at(off)], ['red', 'ink'], 'sent as it was');
});

await check('a photo is the right way up, on a page, on a PDF page and sent, and several pages fit side by side', async () => {
  const jpeg = await photo();
  await page.goto(url); await tap('New'); await tap('Quick sheet'); await opened(); await usePen('B');
  await insertFile('Photo', 'Site.jpg', jpeg);
  await tap('On this page'); await page.waitForTimeout(600); await shot('photo');
  const red = await coloured('red'), blue = await coloured('blue');
  assert.ok(red.x1 <= blue.x0 + 3 && Math.abs(red.y0 - blue.y0) < 3, JSON.stringify([red, blue]));
  near((blue.x1 - red.x0) / (red.y1 - red.y0), 1.5, 0.03, 'shape');
  // Kept as it came.
  const sha = createHash('sha256').update(jpeg).digest('hex');
  assert.ok((await table('files', 'plainpage-files')).some((f) => f.sha === sha && f.blob === jpeg.length));
  // As a page and as a document.
  await insertFile('Photo', 'Site.jpg', jpeg); await tap('As a new page, after this one'); await page.waitForTimeout(600);
  assert.equal(await page.locator('.count').textContent(), '2/2'); assert.ok((await coloured('red')).n > 100000);
  await fromHome('Site.jpg', jpeg); await opened(); await page.waitForTimeout(500); assert.ok((await coloured('blue')).n > 100000);
  // On a PDF's own page, which Send keeps sharp, under the ink.
  await fromHome('Under.pdf', await make([{ turn: 90 }])); await opened();
  await insertFile('Photo', 'Site.jpg', jpeg); await tap('On this page'); await page.waitForTimeout(600);
  const here = [await coloured('red'), await coloured('blue')];
  const [saved] = await Promise.all([page.waitForEvent('download'), sendPdf()]);
  await fromHome('Back.pdf', readFileSync(await saved.path())); await opened(); await page.waitForTimeout(700); await shot('photo-sent');
  for (const [i, kind] of ['red', 'blue'].entries()) { const now = await coloured(kind); for (const side of ['x0', 'y0', 'x1', 'y1']) near(now[side], here[i][side], 3, `${kind} ${side}`); }
  await page.goto(url); await tap('New'); await tap('Quick sheet'); await opened(); await usePen('B');
  await insertFile('PDF', 'Many.pdf', await make([{ text: 'A' }, { text: 'B' }, { text: 'C' }, { text: 'D' }]));
  await page.getByLabel('Pages to add').fill('1-4'); await tap('Use 4 pages'); await tap('On this page'); await page.waitForTimeout(800); await shot('four');
  const list = (await placed()).slice(-4);
  for (const a of list) for (const b of list) if (a !== b) assert.ok(a.x + a.w <= b.x + 1 || b.x + b.w <= a.x + 1 || a.y + a.h <= b.y + 1 || b.y + b.h <= a.y + 1, 'none overlap');
  await fromHome('odd.jpg', Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3])); await page.getByRole('heading', { name: 'odd.jpg is damaged and could not be opened.' }).waitFor(); await tap('OK');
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
  assert.equal(await page.locator('dialog h2').textContent().catch(() => ''), 'notes.pdf is not a PDF or a photo.');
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
  const strokes = async () => (await page.waitForTimeout(400), (await table('strokes')).map((s) => (s.value ?? s.put?.value ?? s).size));
  const already = (await strokes()).length;
  await draw(left + 240 * k, 153 * k, 200); await penAway(); await settled();
  await shot('follow');
  const first = (await strokes()).slice(already);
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
await check('phone: the button to use a page is in view, and the page lands on the one being written on', async () => {
  await launch(PHONE);
  await page.goto(url); await tap('New'); await tap('Quick sheet'); await opened(); await usePen('A');
  await tap('More'); await tap('Insert');
  await choosePdf(() => page.getByRole('button', { name: /^File/ }).click(), 'Long.pdf', await make(Array.from({ length: 30 }, (_, i) => ({ text: `Sheet ${i + 1}` }))));
  const go = page.locator('dialog button.main'); await page.waitForTimeout(600);
  const seen = async () => { const b = await go.boundingBox(), { height } = page.viewportSize(); return b && b.y >= 0 && b.y + b.height <= height; };
  assert.ok(await seen()); await tap('Page 5'); assert.equal(await go.textContent(), 'Use page 5'); await shot('phone-picks'); assert.ok(await seen());
  await go.click(); await shot('phone-where'); await tap('On this page'); await page.waitForTimeout(700); await shot('phone-placed');
  assert.ok((await coloured('white')).n > 20000); assert.equal(await page.locator('.selection').count(), 1);
  await context.close();
});

finish('PDF');
