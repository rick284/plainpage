// Checks a note linked to a Google Doc, against a pretend Google. It says nothing about the real one.
import assert from 'node:assert/strict';
import { FakeDocs } from '../fakeDocs.ts';
import { FakeDrive } from '../fakeDrive.ts';
import { pretendGoogle } from './google.mjs';
import { allowed, check, context, finish, launch, page, PHONE, settled, shot, tap, url } from './harness.mjs';

const cloud = new FakeDrive(), docs = new FakeDocs(), ID = 'plan-doc';
cloud.files.set(ID, { id: ID, name: 'Tender plan', mimeType: 'application/vnd.google-apps.document', parents: ['my-drive'], bytes: new Uint8Array(), appProperties: {}, createdTime: '2026-01-01T00:00:00Z', modifiedTime: '2026-01-01T00:00:00Z', trashed: false });
docs.add(ID, 'Tender plan');
docs.type(ID, 0, 'Somebody else’s words', {}, 'Tab 1');
await launch(process.env.ONPHONE ? PHONE : {});
allowed.push(/ERR_FAILED|401|404|400/);
const google = await pretendGoogle(context, cloud, { online: true, signedIn: true, chosen: ID, docs });
/** The phone opens a note to read, with its tools away until the page is tapped. ONPHONE=1 runs all this at its size. */
const tools = async (name) => { if (process.env.ONPHONE && !await page.getByRole('button', { name, exact: true }).isVisible()) await page.touchscreen.tap(200, 600); await tap(name); };
const type = () => tools('Type');
const pick = (name) => page.getByRole('dialog').getByRole('button', { name }).click();
const more = async (name) => { await page.keyboard.press('Escape'); await tools('More'); await pick(name); };
const until = async (what, test) => { for (let i = 0; i < 90; i++) { if (await test()) return; await page.waitForTimeout(100); } assert.fail(`Never happened: ${what}`); };
const words = () => page.evaluate(() => new Promise((r) => { const q = indexedDB.open('plainpage'); q.onsuccess = () => { const s = q.result.transaction('blocks').objectStore('blocks').getAll(); s.onsuccess = () => { q.result.close(); r(s.result.flatMap((b) => b.versions.filter((v) => v.value).map((v) => v.value)).sort((a, b) => (a.order < b.order ? -1 : 1)).map((b) => b.runs.map((x) => x.text).join(''))); }; }; }));

await check('without Google, linking says what is needed', async () => {
  await page.goto(url);
  await tap('New'); await tap('Quick sheet');
  await page.waitForSelector('.document');
  await more('Link to a Google Doc');
  await page.getByText('This needs Google connected.').waitFor();
});

await check('typed words go into a tab of a Doc already in Drive, and nothing else there is touched', async () => {
  await page.evaluate(() => { location.hash = '#/'; });
  await tap('Connect');
  await page.getByText('Notes on this device are not syncing.').waitFor({ state: 'hidden' });
  await page.goBack();
  await page.waitForSelector('.document');
  await type();
  await page.keyboard.type('Order steel\nCall Ōtaki\nBolts\nNuts');
  await page.waitForTimeout(900);
  await more('Link to a Google Doc');
  await shot('link-start');
  await pick('One I already have');
  await page.getByRole('heading', { name: 'Linked to Tender plan' }).waitFor();
  await shot('link-made');
  assert.deepEqual(docs.lines(ID), ['Order steel', 'Call Ōtaki', 'Bolts', 'Nuts']);
  assert.deepEqual(docs.lines(ID, 'Tab 1'), ['Somebody else’s words']);
  const to = await page.getByRole('link', { name: 'Open in Google Docs' }).getAttribute('href');
  assert.match(to, /^https:\/\/docs\.google\.com\/document\/d\/plan-doc\/edit\?tab=t\.\d+$/);
  await tap('Close');
});

await check('changed in the Doc: the open note shows it. Changed on both sides: both versions show', async () => {
  docs.retype(ID, 0, 'Order steel on Monday');
  docs.type(ID, 4, 'Washers');
  await more('Linked Google Doc');
  await pick('Sync now');
  await page.getByText('now have the same words').waitFor();
  await until('saved', async () => (await words()).join() === 'Order steel on Monday,Call Ōtaki,Bolts,Nuts,Washers');
  await settled();
  await shot('link-changed');
  // Reading what is on screen: the page is painted, so a fresh drawing must match it.
  const look = () => page.evaluate(() => { const c = document.querySelector('.paper'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 384) n++; return n; });
  const live = await look();
  await page.reload();
  await page.waitForSelector('.document');
  await page.waitForTimeout(600);
  assert.ok(live > 100 && Math.abs(await look() - live) <= live * 0.01, `${live} on screen, ${await look()} drawn afresh`);
  // Offline, so that nothing goes across by itself in between.
  google.online = false;
  await type();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' M12');
  await page.waitForTimeout(900);
  await more('Linked Google Doc');
  await pick('Sync now');
  await page.getByText('Offline. This needs a connection.').waitFor();
  await tap('Close');
  docs.retype(ID, 4, 'Washers and pins');
  google.online = true;
  await more('Linked Google Doc');
  await pick('Sync now');
  await page.getByText('Both versions are kept').waitFor();
  assert.deepEqual(docs.lines(ID).slice(3), ['Nuts', 'Washers M12', 'Washers and pins']);
  await shot('link-both');
});

await check('typing goes to the Doc by itself, also when the note is closed straight after', async () => {
  await type();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' today');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Close / }).click();
  await page.locator('.files').waitFor();
  await until('sent', () => docs.lines(ID).at(-1) === 'Washers and pins today');
});

await check('an emptied tab does not empty the note, and the words can be put back; then unlinked', async () => {
  await page.getByRole('button', { name: /, \d/ }).first().click();
  await page.waitForSelector('.document');
  const before = await words();
  docs.edit(ID, (tab) => { tab.units.splice(0, tab.units.length - 1); });
  await more('Linked Google Doc');
  await pick('Sync now');
  await page.getByText('Everything in the Plainpage tab was deleted.').waitFor();
  await shot('link-emptied');
  assert.deepEqual(await words(), before);
  await pick('Put the words back in the Doc');
  await page.getByText('now have the same words').waitFor();
  assert.equal(docs.lines(ID).length, before.length);
  await more('Linked Google Doc');
  await pick('Unlink');
  await pick('Unlink');
  await page.getByText('Unlinked. The words stay in both.').waitFor();
  await tap('More');
  await page.getByRole('dialog').getByRole('button', { name: 'Link to a Google Doc' }).waitFor();
});

await context.close();
finish('linked Doc');
