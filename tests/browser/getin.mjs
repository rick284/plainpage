// Checks web pages, and things shared, dropped and pasted into the app, against a pretend Google.
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';
import { FakeDrive } from '../fakeDrive.ts';
import { pretendGoogle } from './google.mjs';
import { allowed, check, context, draw, finish, launch, page, penAway, settled, shot, tap, url } from './harness.mjs';

const pdf = async (pages) => { const d = await PDFDocument.create(); for (let i = 0; i < pages; i++) d.addPage([595, 842]).drawText(`Page ${i + 1}`, { x: 60, y: 760 }); return Buffer.from(await d.save()); };
const PNG = Buffer.from(await (async () => { await launch(); return page.evaluate(() => { const c = document.createElement('canvas'); c.width = 400; c.height = 300; const x = c.getContext('2d'); x.fillStyle = '#c33'; x.fillRect(0, 0, 400, 300); return c.toDataURL().split(',')[1]; }); })(), 'base64');
const cloud = new FakeDrive(), sent = [];
const converted = await pdf(2);
cloud.writeOut = (file) => { sent.push(file); return new Uint8Array(converted); };
allowed.push(/ERR_FAILED|ERR_INTERNET_DISCONNECTED|502/);
const google = await pretendGoogle(context, cloud);
const para = (n) => `<p>Paragraph ${n}. The bracket holds the beam, and the beam holds the roof, whatever the weather does in Ōtaki that week.</p>`;
const site = new Map([
  ['https://news.example/story', ['text/html; charset=utf-8', `<!doctype html><html><head><title>Bracket holds</title><meta property="og:site_name" content="The News"><script>window.top.hacked = 1</script></head><body><nav>Home About</nav><article><h1>Bracket holds</h1>${Array.from({ length: 12 }, (_, i) => para(i)).join('')}<img src="/p.png" onerror="window.top.hacked=1" alt="The bracket"><h2>Later</h2>${para(13)}<img src="javascript:1"></article></body></html>`]],
  ['https://news.example/p.png', ['image/png', PNG]],
  ['https://news.example/empty', ['text/html', '<!doctype html><title>App</title><div id=root></div>']],
  ['https://news.example/plan.pdf', ['application/pdf', await pdf(1)]],
]);
await context.route('**/api/fetch-page', (route) => {
  if (!google.online) return route.abort();
  const asked = route.request().postDataJSON().url, found = site.get(asked);
  return found ? route.fulfill({ status: 200, contentType: 'application/octet-stream', headers: { 'x-page-url': asked, 'x-page-type': found[0] }, body: found[1] }) : route.fulfill({ status: 502, json: { error: 'unreachable' } });
});
const home = async () => { await page.goto(`${url}/#/`); await page.locator('.files').waitFor(); };
const pick = (name) => page.getByRole('dialog').getByRole('button', { name }).click();
const opened = async () => { await page.waitForSelector('.document'); await settled(); };
const all = (name, db = 'plainpage') => page.evaluate(([name, db]) => new Promise((resolve) => {
  const q = indexedDB.open(db);
  q.onsuccess = () => { const g = q.result.transaction(name).objectStore(name).getAll(); g.onsuccess = () => { q.result.close(); resolve(g.result.map((x) => JSON.stringify(x))); }; };
}), [name, db]);
const ask = async (address) => { await tap('New'); await pick(/^Web page/); await page.getByRole('textbox').fill(address); await tap('Fetch'); };

await check('a web page says it needs Google, then comes in as pages with its title, address, date and pictures', async () => {
  await home();
  await ask('news.example/story');
  await page.getByText(/need Google connected/).waitFor(); await tap('Cancel');
  await page.goto(`${url}/#/settings`); await page.evaluate(() => { location.href = '/api/auth-start'; });
  await page.waitForTimeout(1500);
  await home(); await ask('news.example/story');
  await pick(/^Write on it/); await pick('All pages'); await opened();
  await draw(300, 300); await penAway();
  const docx = await JSZip.loadAsync(sent.at(-1).bytes), xml = await docx.file('word/document.xml').async('string');
  for (const text of ['Bracket holds', 'The News. Saved', 'https://news.example/story', 'Later', 'Ōtaki']) assert.ok(xml.includes(text), text);
  assert.equal(xml.split('>Bracket holds<').length, 2);
  assert.ok(!xml.includes('Home About'));
  assert.equal(Object.keys(docx.files).filter((f) => f.startsWith('word/media/') && !docx.files[f].dir).length, 1);
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  assert.equal([...cloud.files.values()].filter((f) => f.appProperties?.plainpage === 'temp').length, 0);
  await tap('More'); await page.getByRole('button', { name: 'Open original' }).waitFor(); await tap('Cancel');
});

await check('its words can be used instead, a PDF at an address is a PDF, and an empty page says what to do', async () => {
  await home(); await ask('https://news.example/story'); await pick(/^Use the text/); await opened();
  assert.ok((await all('blocks')).join().includes('Paragraph 11'));
  await home(); await ask('https://news.example/plan.pdf'); await opened();
  await home(); await ask('https://news.example/empty');
  await page.getByText(/Save as PDF/).waitFor(); await tap('Cancel');
  await ask('not an address'); await page.getByText(/not a web address/).waitFor(); await tap('OK');
});

const share = async (fields, files = []) => {
  await context.route('http://other.test/', (r) => r.fulfill({ contentType: 'text/html', body: `<form method=post enctype="multipart/form-data" action="${url}/share">${Object.entries(fields).map(([k, v]) => `<textarea name=${k}>${v}</textarea>`).join('')}<input type=file name=files multiple></form>` }));
  await page.goto('http://other.test/');
  if (files.length > 0) await page.locator('input[type=file]').setInputFiles(files);
  await page.evaluate(() => document.forms[0].submit());
  await page.waitForURL(/#\/$/);
};

await check('shared from another app: a PDF, a photo and a link ask where to go, and none is lost', async () => {
  await home(); await page.evaluate(() => navigator.serviceWorker.ready);
  await share({}, [{ name: 'Shared.pdf', mimeType: 'application/pdf', buffer: await pdf(1) }]);
  await page.getByRole('dialog', { name: 'Where should Shared.pdf go?' }).waitFor();
  await shot('shared');
  // Given up on for now: it waits in the menu.
  await tap('Cancel');
  assert.equal((await all('waiting', 'plainpage-inbox')).length, 1);
  await tap('Menu'); await pick('Shared, waiting (1)');
  await pick('New document'); await opened();
  assert.equal((await all('waiting', 'plainpage-inbox')).length, 0);
  await share({}, [{ name: 'photo.png', mimeType: 'image/png', buffer: PNG }]);
  await pick('Add to Shared'); await pick(/^On this page/); await page.locator('.selection').waitFor(); await settled();
  await share({ title: 'Bracket holds', text: 'Look at this https://news.example/story' });
  await pick('New document'); await pick(/^Write on it/); await pick('All pages'); await opened();
  await share({ text: 'Ring the crane firm' }); await pick('New document'); await opened();
  assert.ok((await all('blocks')).join().includes('Ring the crane firm'));
});

await check('a link shared offline is kept, and finishes when the connection is back', async () => {
  const pages = async () => (await all('pages')).length;
  const before = await pages();
  google.online = false; await context.setOffline(true);
  await page.goto(`${url}/#/`); await page.locator('.files').waitFor();
  await page.evaluate(() => new Promise((r) => { const q = indexedDB.open('plainpage-inbox'); q.onsuccess = () => { const t = q.result.transaction('waiting', 'readwrite'); t.objectStore('waiting').put({ id: 'x', at: 1, text: 'https://news.example/story' }); t.oncomplete = () => { q.result.close(); r(); }; }; }));
  await page.evaluate(() => { location.hash = '#/shared'; });
  await pick(/^Add to Shared/); await page.getByText(/back online/).waitFor(); await tap('OK');
  assert.equal((await all('waiting', 'plainpage-inbox')).length, 1);
  google.online = true; await context.setOffline(false);
  for (let i = 0; i < 40 && (await all('waiting', 'plainpage-inbox')).length > 0; i++) await page.waitForTimeout(200);
  assert.equal((await all('waiting', 'plainpage-inbox')).length, 0);
  assert.equal(await pages(), before + 2);
});

await check('dropped and pasted: a picture on the open page, a PDF among my files, and a link; copied ink still pastes', async () => {
  const send = (type, { files = [], text = '' }) => page.evaluate(([type, files, text]) => {
    const data = new DataTransfer();
    for (const f of files) data.items.add(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name, { type: f.type }));
    if (text) data.setData('text/plain', text);
    document.body.dispatchEvent(type === 'paste' ? new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }) : new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  }, [type, files, text]);
  const picture = { name: 'image.png', type: 'image/png', data: PNG.toString('base64') };
  await home();
  await send('drop', { files: [{ name: 'Dropped.pdf', type: 'application/pdf', data: (await pdf(1)).toString('base64') }] }); await opened();
  await send('drop', { files: [picture] }); await pick(/^On this page/); await page.locator('.selection').waitFor();
  await page.keyboard.press('Escape');
  await send('paste', { files: [picture] }); await pick(/^On this page/); await page.locator('.selection').waitFor(); await settled();
  const placed = (await all('placed')).length;
  await page.keyboard.press('Control+c'); await page.waitForTimeout(100); await page.keyboard.press('Escape');
  await page.keyboard.press('Control+v'); await page.locator('.selection').waitFor(); await settled();
  assert.equal((await all('placed')).length, placed + 1);
  await page.keyboard.press('Escape');
  await send('paste', { text: 'https://news.example/story' }); await pick(/^Use the text/); await page.getByRole('dialog', { name: 'Where should the words go?' }).waitFor(); await tap('Cancel');
});

await context.close();
finish('getting-in');
