// Checks Word and Google files going in and coming out, against a pretend Google.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun } from 'docx';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { FakeDrive } from '../fakeDrive.ts';
import { pretendGoogle } from './google.mjs';
import { allowed, check, context, draw, finish, launch, page, pen, penAway, settled, shot, tap, url } from './harness.mjs';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', DOC = 'application/vnd.google-apps.document';
const P = (text, more = {}) => new Paragraph({ children: [new TextRun(text)], ...more });
const word = Buffer.from(await Packer.toBuffer(new Document({
  numbering: { config: [{ reference: 'n', levels: [{ level: 0, format: 'decimal', text: '%1.', alignment: AlignmentType.LEFT }] }] },
  sections: [{ children: [
    P('Site report', { heading: HeadingLevel.HEADING_1 }), new Paragraph({ children: [new TextRun('The bracket '), new TextRun({ text: 'must hold', bold: true }), new TextRun(' at Ōtaki.')] }),
    P('Check bolts', { bullet: { level: 0 } }), P('Paint', { numbering: { reference: 'n', level: 0 } }),
    new Table({ rows: [new TableRow({ children: [new TableCell({ children: [P('Steel')] }), new TableCell({ children: [P('12 m')] })] })] }),
    ...Array.from({ length: 60 }, (_, i) => P(`Paragraph ${i + 1} of the long part.`)),
  ] }],
})));
async function pdfOf(text, pages = 2) {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) doc.addPage([595, 842]).drawText(`${text} ${i}`, { x: 60, y: 760, size: 24, font });
  return new Uint8Array(await doc.save());
}
const cloud = new FakeDrive();
const converted = await pdfOf('Converted page');
cloud.writeOut = (file, mime) => (mime === DOCX ? new Uint8Array(word) : converted);
/** A file already in Drive, as if the person had made it there. */
const inDrive = (id, name, mimeType, bytes = new Uint8Array()) => cloud.files.set(id, { id, name, mimeType, parents: ['my-drive'], bytes, appProperties: {}, createdTime: '2026-01-01T00:00:00Z', modifiedTime: '2026-01-01T00:00:00Z', trashed: false });

await launch();
allowed.push(/ERR_FAILED/);
const google = await pretendGoogle(context, cloud);
const home = async () => { await page.goto(`${url}/#/`); await page.locator('.files').waitFor(); };
const give = async (name, buffer, press = () => page.getByRole('button', { name: 'File from this device' }).click()) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), press()]);
  await chooser.setFiles({ name, mimeType: 'application/octet-stream', buffer });
};
const fromHome = async (name, buffer) => { await home(); await tap('New'); await give(name, buffer); };
const pick = (name) => page.getByRole('dialog').getByRole('button', { name }).click();
const opened = async () => { await page.waitForSelector('.document'); await settled(); };
const table = (name, db = 'plainpage') => page.evaluate(async ([name, db]) => {
  const d = await new Promise((r) => { const q = indexedDB.open(db); q.onsuccess = () => r(q.result); });
  const all = await new Promise((r) => { const q = d.transaction(name).objectStore(name).getAll(); q.onsuccess = () => r(q.result); });
  d.close();
  return all.map((x) => (x.value ? x.value : x.put ? { ...x.put.v, ...x } : x));
}, [name, db]);
const words = async () => (await page.evaluate(() => new Promise((resolve) => {
  const q = indexedDB.open('plainpage');
  q.onsuccess = () => { const g = q.result.transaction('blocks').objectStore('blocks').getAll(); g.onsuccess = () => { q.result.close(); resolve(JSON.stringify(g.result)); }; };
})));
const saveAs = async (kind) => {
  await tap('Send');
  const [file] = await Promise.all([page.waitForEvent('download'), pick(kind)]);
  return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) };
};

await check('words from a Word file, with no Google at all', async () => {
  await page.goto(url);
  await fromHome('Site report.docx', word);
  await pick(/^Use the text/);
  await page.getByText('Tables and nested lists became plain lines.').waitFor();
  await pick('OK');
  await opened();
  await shot('word-text');
  assert.match(await page.locator('.count').textContent(), /^1\/[2-9]$/);
  const all = await words();
  for (const part of ['"title"', 'must hold', '"bold":true', 'Ōtaki', '"bullet"', '"numbered"', 'Steel', '12 m', 'Paragraph 60']) assert.ok(all.includes(part), part);
  // Its words inside a note already open, and undone in one step.
  await home(); await tap('New'); await pick(/^Quick sheet/); await opened();
  await tap('Insert');
  await give('Site report.docx', word, () => pick(/^File/));
  await pick(/^Use the text/); await pick(/after this one/); await settled();
  assert.match(await page.locator('.count').textContent(), /^2\/[3-9]$/);
  await tap('Undo'); await settled();
  assert.equal(await page.locator('.count').textContent(), '1/1');
});

await check('a file that is not what it says, or that nothing can read, is refused with a reason', async () => {
  await fromHome('Fake.docx', Buffer.from('not a zip'));
  await page.getByText(/Fake.docx/).waitFor(); await pick('OK');
  await fromHome('Broken.docx', Buffer.from([0x50, 0x4b, 3, 4, 1, 2, 3]));
  await pick(/^Use the text/);
  await page.getByText(/damaged or has a password/).waitFor(); await pick('OK');
  await fromHome('Site report.docx', word);
  await pick(/^Write on it/);
  await page.getByText(/This needs Google connected/).waitFor(); await pick('OK');
});

await check('sent as Word: words stay words, ink is a picture, lists and ticks survive', async () => {
  await home(); await page.getByRole('button', { name: /^Site report/ }).first().click(); await opened();
  // Formatted as in Word, and still so in Word.
  const inMenu = (name) => page.locator('.menu button').filter({ hasText: new RegExp(`^${name}`) }).click();
  await tap('Type'); await page.keyboard.press('Control+End'); await page.keyboard.type(' formatted'); await page.keyboard.press('Control+Shift+ArrowLeft');
  await tap('Underline'); await tap('Font size'); await inMenu('18'); await tap('Font'); await inMenu('Carlito'); await tap('Alignment'); await inMenu('Right');
  await tap('Superscript'); await tap('More indent'); await page.keyboard.press('Control+Home'); await page.keyboard.press('Control+j');
  await page.waitForTimeout(700); await page.keyboard.press('Escape'); await settled();
  await draw(500, 700); await penAway();
  const { name, bytes } = await saveAs(/^Word/);
  assert.equal(name, 'Site report.docx');
  const zip = await JSZip.loadAsync(bytes), xml = await zip.file('word/document.xml').async('string');
  for (const part of ['must hold', 'Heading1', 'Ōtaki', 'w:numPr', 'Paragraph 60', '<w:drawing>', 'w:type="page"', '<w:u ', '<w:sz w:val="36"/>', 'Calibri', '<w:jc w:val="right"/>', '<w:jc w:val="both"/>', '<w:vertAlign w:val="superscript"/>', '<w:ind w:left="720"/>']) assert.ok(xml.includes(part), part);
  assert.equal(Object.keys(zip.files).filter((f) => /media\/.*png/.test(f)).length, 1);
});

await check('Write on it: the file becomes pages, the original is kept as it was, and no copy stays in Drive', async () => {
  await page.goto(`${url}/#/settings`); await tap('Connect Google');
  await page.getByText(/Synced just now/).first().waitFor();
  await fromHome('Site report.docx', word);
  await pick(/^Write on it/); await tap('All pages'); await opened();
  assert.equal(await page.locator('.count').textContent(), '1/2');
  await shot('word-pages');
  assert.equal(cloud.live('temp').length, 0);
  assert.equal(cloud.deleted.length, 1);
  assert.deepEqual(Buffer.from(cloud.deleted[0].bytes), word);
  const kept = await page.evaluate(() => new Promise((resolve) => {
    const q = indexedDB.open('plainpage-files');
    q.onsuccess = () => { const g = q.result.transaction('files').objectStore('files').getAll(); g.onsuccess = async () => { q.result.close(); resolve(await Promise.all(g.result.map(async (f) => [f.blob.type, [...new Uint8Array(await f.blob.arrayBuffer())]]))); }; };
  }));
  assert.deepEqual(Buffer.from(kept.find(([type]) => type === DOCX)[1]), word);
  await draw(400, 400); await penAway();
  const pdf = await PDFDocument.load((await saveAs(/^PDF/)).bytes);
  assert.equal(pdf.getPageCount(), 2);
});

await check('slides and sheets go the same way, and a sheet warns that it is cut up', async () => {
  await fromHome('Costs.xlsx', Buffer.from([0x50, 0x4b, 3, 4, 9]));
  await page.getByText(/Wide sheets are cut across several pages/).waitFor(); await pick('Go on');
  await tap('All pages'); await opened();
  assert.equal(cloud.deleted.at(-1).mimeType, 'application/vnd.google-apps.spreadsheet');
  await fromHome('Talk.pptx', Buffer.from([0x50, 0x4b, 3, 4, 8]));
  await tap('All pages'); await opened();
  assert.equal(cloud.deleted.at(-1).mimeType, 'application/vnd.google-apps.presentation');
});

await check('a Google Doc chosen in Drive: to draw on, or for its words, and one too large says so', async () => {
  inDrive('own-doc', 'Minutes', DOC);
  google.chosen = 'own-doc';
  const choose = async () => { await context.unroute('**/api/picker'); await pretendPicker(); await home(); await tap('New'); await pick('File from Google Drive'); };
  const pretendPicker = () => context.route('**/api/picker', (route) => route.fulfill({ contentType: 'text/html', body: `<script>
    addEventListener('message', () => parent.postMessage({ from: 'picker', picked: { id: ${JSON.stringify(google.chosen)} } }, location.origin));
    parent.postMessage({ from: 'picker', ready: true }, location.origin);</script>` }));
  await choose(); await pick(/^Write on it/); await tap('All pages'); await opened();
  assert.match(await page.title() + await page.locator('.document').innerHTML(), /Close Minutes/);
  await choose(); await pick(/^Use the text/); await page.getByText(/became plain lines/).waitFor(); await pick('OK'); await opened();
  const was = cloud.writeOut;
  cloud.writeOut = () => 'too-big';
  await choose(); await pick(/^Write on it/);
  await page.getByText(/more than 10 MB/).waitFor();
  await page.getByRole('button', { name: 'Open in Google' }).waitFor(); await pick('Cancel');
  cloud.writeOut = was;
  // A PDF in Drive is only read.
  inDrive('own-pdf', 'Plan.pdf', 'application/pdf', converted);
  google.chosen = 'own-pdf';
  await choose(); await tap('All pages'); await opened();
  assert.deepEqual(cloud.files.get('own-pdf').bytes, converted);
  assert.equal(cloud.files.get('own-pdf').modifiedTime, '2026-01-01T00:00:00Z');
});

await check('sent as a new Google Doc each time', async () => {
  await home(); await page.getByRole('button', { name: /^Site report/ }).first().click(); await opened();
  for (let i = 1; i <= 2; i++) {
    await tap('Send'); await pick(/^Google Doc/);
    await page.getByRole('link', { name: 'Open in Google Docs' }).waitFor();
    await shot('sent-doc');
    await pick('Close');
    assert.equal(cloud.live('export').length, i);
  }
  assert.equal(cloud.live('export')[0].mimeType, DOC);
  google.online = false;
  await tap('Send'); await pick(/^Google Doc/);
  await page.getByText('This needs a connection. Nothing was changed.').waitFor();
  google.online = true;
});
await context.close();
finish('Office');
