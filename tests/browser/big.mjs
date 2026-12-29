// Checks the app with years of notes in it: opening, going between screens, and starting to write.
import assert from 'node:assert/strict';
import { cdp, check, context, draw, finish, launch, onDisk, page, penAway, tap, url } from './harness.mjs';

const NOTES = 300, PAGES = 5, STROKES = 200;
const slow = (rate) => cdp.send('Emulation.setCPUThrottlingRate', { rate });
const took = {};
const time = async (name, work, most) => { const t = Date.now(); await work(); took[name] = Date.now() - t; assert.ok(took[name] < most, `${name}: ${took[name]} ms`); };

await launch();
await page.goto(url);
await page.locator('.files').waitFor();
await tap('New'); await page.getByRole('button', { name: /^Quick sheet/ }).click(); await page.waitForSelector('.document');
await draw(400, 300); await penAway();
await tap('Close'.concat(' ', (await page.locator('[aria-label^="Close "]').first().getAttribute('aria-label')).slice(6)));
await page.locator('.files').waitFor();
// The one real note is copied many times, straight onto the disk, in the app's own form.
await page.evaluate(async ([notes, pages, strokes]) => {
  const db = await new Promise((r) => { const q = indexedDB.open('plainpage'); q.onsuccess = () => r(q.result); });
  const all = (t) => new Promise((r) => { const q = db.transaction(t).objectStore(t).getAll(); q.onsuccess = () => r(q.result); });
  const [[item], [sheet], [ink]] = [await all('items'), await all('pages'), await all('strokes')];
  const id = (k, n) => `01A${k}${String(n).padStart(22, '0')}`, swap = (v, change) => ({ ...structuredClone(v), ...change });
  for (let n = 0; n < notes; n++) {
    const tx = db.transaction(['items', 'pages', 'strokes'], 'readwrite'), i = id('N', n);
    const it = swap(item, { id: i }); it.fields.title.v = `Note ${n}`; tx.objectStore('items').put(it);
    for (let p = 0; p < pages; p++) {
      const pid = id('P', n * pages + p), pg = swap(sheet, { id: pid }); pg.fields.item.v = i; pg.fields.order.v = `a${p}`; tx.objectStore('pages').put(pg);
      for (let s = 0; s < strokes; s++) { const sid = id('S', (n * pages + p) * strokes + s), st = swap(ink, { id: sid, page: pid }); st.value = { ...st.value, id: sid, page: pid }; tx.objectStore('strokes').put(st); }
    }
    await new Promise((r, j) => { tx.oncomplete = r; tx.onerror = () => j(tx.error); });
  }
  db.close();
}, [NOTES, PAGES, STROKES]);

await check('opens and is ready to write in under two seconds, on a device four times slower', async () => {
  await page.goto('about:blank'); await slow(4);
  await time('open the app', async () => { await page.goto(url); await page.getByRole('button', { name: 'New', exact: true }).waitFor(); }, 2000);
  await time('new quick sheet', async () => { await tap('New'); await page.getByRole('button', { name: /^Quick sheet/ }).click(); await page.waitForSelector('.document .paper'); }, 1700);
  assert.ok(took['open the app'] + took['new quick sheet'] < 2000, JSON.stringify(took));
  await slow(1);
  const before = (await onDisk()).everMade;
  await draw(400, 300); await page.waitForTimeout(300);
  assert.equal((await onDisk()).everMade, before + 1);
  await penAway(); await slow(4);
  await time('close it', async () => { await page.locator('[aria-label^="Close "]').first().click(); await page.locator('.files').waitFor(); }, 1500);
  await time('open an old note', async () => { await page.getByRole('button', { name: /^Note 7,|^Note 7 |^Note 7Quick|^Note 7N/ }).first().click(); await page.waitForSelector('.document .paper'); }, 1500);
  await time('its More menu', async () => { await tap('More'); await page.getByRole('button', { name: 'Add space' }).waitFor(); }, 1500);
  await page.keyboard.press('Escape');
  await time('search', async () => { await page.goto(`${url}/#/search`); await page.getByRole('searchbox').fill('Note 299'); await page.getByRole('button', { name: /Note 299/ }).first().waitFor(); }, 3000);
  await slow(1);
}).finally(() => console.log(JSON.stringify(took)));
await check('a backup goes through hundreds of pages quickly', async () => {
  // The notes past the first 60 are put in Trash, which a backup leaves out of its PDFs.
  await page.evaluate(async () => {
    const db = await new Promise((r) => { const q = indexedDB.open('plainpage'); q.onsuccess = () => r(q.result); });
    const tx = db.transaction('items', 'readwrite'), s = tx.objectStore('items'), all = await new Promise((r) => { const q = s.getAll(); q.onsuccess = () => r(q.result); });
    for (const i of all.slice(60)) { i.fields.trashedAt = { ...i.fields.title, v: Date.now() }; s.put(i); }
    await new Promise((r) => { tx.oncomplete = r; }); db.close();
  });
  await page.goto(`${url}/#/settings`); await page.reload(); await tap('Back up now');
  context.setDefaultTimeout(60000);
  const t = Date.now();
  await Promise.all([page.waitForEvent('download'), page.getByRole('dialog').getByRole('button', { name: /^To a file/ }).click()]);
  console.log(`${60 * PAGES} pages in ${((Date.now() - t) / 1000).toFixed(1)} s`);
  assert.ok(Date.now() - t < 45000);
});
await context.close();
finish('big library');
