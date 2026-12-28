// Notebooks, saving and surviving being killed. Simulated input only: it cannot pass a hardware gate.
// Run after `npm run build`. Needs Playwright available to Node.
import assert from 'node:assert/strict';
import {
  check, context, count, dark, draw, fingers, finish, kill, launch, onDisk, page, pen, PHONE, rub, server, settled, shot, tap, tapPen, url,
} from './harness.mjs';

await launch();
await check('Phase 0 test ink is copied into a notebook, and the original is left alone', async () => {
  await page.goto(`${url}/ink.html`);
  for (let i = 0; i < 5; i++) await draw(100 + i * 120, 200);
  await page.waitForTimeout(400);
  await page.goto(url);
  await page.getByRole('button', { name: /^Ink test/ }).click();
  await page.waitForSelector('.document');
  await settled();
  assert.equal((await onDisk()).shown, 5);
  assert.ok(await dark() > 1000);
  await page.goto(url);
  await page.waitForSelector('.tile');
  assert.equal(await page.locator('.tile').count(), 1);
  await page.goto(`${url}/ink.html`);
  await page.waitForFunction(() => document.body.textContent.includes('5 strokes brought back'));
});

await check('a folder, a notebook inside it, and names with macrons', async () => {
  await page.goto(url);
  await tap('New');
  await tap('Folder');
  await page.getByRole('textbox', { name: 'Name' }).fill('Mahi ā-wiki');
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: 'Mahi ā-wiki' }).waitFor();
  await tap('New');
  await tap('Notebook');
  await page.getByRole('textbox', { name: 'Name' }).fill('Ten pages <b>');
  await tap('Create');
  await page.waitForSelector('.document');
  assert.equal(await count(), '1/1');
});

await check('both pens draw, with constant and changing width; undo and redo work across pages', async () => {
  await tapPen('A');
  await draw(120, 120);
  await tapPen('B');
  await draw(120, 180);
  await tap('New page');
  assert.equal(await count(), '2/2');
  await draw(120, 240);
  await settled();
  const full = (await onDisk()).shown;
  // Making the page is a step too.
  for (let i = 0; i < 3; i++) await tap('Undo');
  assert.equal(await count(), '1/1');
  await settled();
  assert.equal((await onDisk()).shown, full - 2);
  for (let i = 0; i < 3; i++) await tap('Redo');
  assert.equal(await count(), '2/2');
  await settled();
  assert.equal((await onDisk()).shown, full);
});

await check('the eraser cuts a line in two; undo and redo keep both states exact', async () => {
  await tap('Previous page');
  await draw(120, 400, 400);
  await settled();
  const whole = await dark(), before = (await onDisk()).shown;
  await tap('Eraser');
  await rub(320, 360, 440);
  await settled();
  const cut = await dark();
  assert.equal((await onDisk()).shown, before + 1);
  assert.ok(cut < whole);
  await tap('Undo');
  await settled();
  assert.equal(await dark(), whole);
  assert.equal((await onDisk()).shown, before);
  await tap('Redo');
  await settled();
  assert.equal(await dark(), cut);
  await shot('app-surface');
});

await check('closing returns to the folder, and reopening looks the same', async () => {
  const before = await dark();
  await tap('Close Ten pages <b>');
  await page.getByRole('heading', { name: 'Mahi ā-wiki' }).waitFor();
  await page.getByRole('button', { name: /^Ten pages <b>/ }).click();
  await page.waitForSelector('.document');
  await settled();
  assert.equal(await count(), '1/2');
  // It was closed with the eraser in hand, and must not reopen that way.
  assert.equal(await page.getByRole('button', { name: /^Pen B: Ballpoint/ }).getAttribute('aria-pressed'), 'true');
  assert.ok(Math.abs(await dark() - before) <= before * 0.002);
});

await check('rename, move, sort, list, and hold + for a quick sheet', async () => {
  await tap('Close Ten pages <b>');
  await tap('Select');
  await page.getByRole('button', { name: /^Ten pages/ }).click();
  await tap('Rename');
  await page.getByRole('textbox', { name: 'Name' }).fill('Ten pages');
  await page.keyboard.press('Enter');
  await page.locator('.tile .name[title="Ten pages"]').waitFor();
  await tap('Select');
  await page.getByRole('button', { name: /^Ten pages/ }).click();
  await tap('Move');
  await tap('My files');
  await page.getByText('Nothing in this folder yet.').waitFor();
  await tap('Back');
  await page.getByRole('button', { name: /^Ten pages/ }).waitFor();
  await tap('Sort');
  await tap('Name');
  await settled();
  assert.deepEqual(await page.locator('.tile .name').allTextContents(), ['Mahi ā-wiki', 'Ink test', 'Ten pages']);
  await tap('Sort');
  await tap('Name (now)');
  await settled();
  assert.deepEqual(await page.locator('.tile .name').allTextContents(), ['Mahi ā-wiki', 'Ten pages', 'Ink test']);
  await shot('app-files');
  await tap('Show as list');
  await page.waitForSelector('.items.list');
  await tap('Show as grid');
  await page.getByRole('button', { name: 'New', exact: true }).click({ delay: 650 });
  await page.waitForSelector('.document');
});

await check('a full disk is reported at once, and nothing written meanwhile is lost', async () => {
  const before = (await onDisk()).shown;
  await page.evaluate(() => {
    window.realAdd = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = () => { throw new DOMException('full', 'QuotaExceededError'); };
  });
  for (let i = 0; i < 4; i++) await draw(150, 100 + i * 50);
  await page.getByRole('alert').waitFor();
  assert.match(await page.getByRole('alert').textContent(), /^\d not saved|^\d changes not saved yet/);
  assert.equal((await onDisk()).shown, before);
  await page.evaluate(() => { IDBObjectStore.prototype.add = window.realAdd; });
  await page.getByRole('alert').waitFor({ state: 'hidden' });
  const after = await onDisk();
  assert.equal(after.shown, before + 4);
  assert.equal(after.clocks, after.outbox);
});

await check('killed mid-page ten times, with no network: every finished stroke is there', async () => {
  await page.goto(url);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.waitForTimeout(500);
  await new Promise((r) => { server.close(r); server.closeAllConnections(); });
  await page.getByRole('button', { name: /^Ten pages/ }).click();
  await page.waitForSelector('.document');
  let expected = (await onDisk()).shown;
  for (let round = 0; round < 10; round++) {
    for (let i = 0; i < 5; i++) {
      await draw(700, 100 + i * 40);
      await page.waitForTimeout(40); // about the quickest a hand can start the next stroke
    }
    expected += 5;
    // Die part way through a sixth stroke.
    await pen('mousePressed', 700, 500);
    await pen('mouseMoved', 760, 500);
    await kill();
    await launch();
    await page.goto(url);
    await page.getByRole('button', { name: /^Ten pages/ }).click();
    await page.waitForSelector('.document');
    assert.equal((await onDisk()).shown, expected, `round ${round + 1}`);
  }
});
await context.close();

await check('phone: finger draws, two fingers scroll and undo without marks, tools fit', async () => {
  await launch(PHONE);
  await page.goto(url);
  await page.waitForSelector('.tile');
  await shot('app-phone-files');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await tap('Quick sheet');
  await page.waitForSelector('.document');
  const before = (await onDisk()).shown;
  for (let row = 0; row < 3; row++) await fingers([[60, 120 + row * 80, 340, 140 + row * 80]], 24);
  await settled();
  assert.equal((await onDisk()).shown, before + 3);
  await fingers([[100, 300, 100, 180], [200, 300, 200, 180]]);
  await settled();
  assert.equal((await onDisk()).shown, before + 3);
  await fingers([[100, 300, 100, 300], [200, 300, 200, 300]], 0);
  await settled();
  assert.equal((await onDisk()).shown, before + 2);
  const bar = await page.locator('.tools').boundingBox();
  assert.ok(bar.x >= 0 && bar.x + bar.width <= 424);
  for (const b of await page.locator('.tools button:visible').all()) {
    const box = await b.boundingBox();
    assert.ok(box.x + box.width <= 424 && box.height >= 48 && box.width >= 48);
  }
  await shot('app-phone');
  await context.close();
});
finish('app');
