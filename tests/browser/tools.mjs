// Pens, papers, layers, lasso, pages, zoom and the phone's modes. Simulated input only: it cannot pass a hardware gate.
// Run after `npm run build`. Needs Playwright available to Node.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { encodePoints } from '../../src/model/codec.ts';
import { ulid } from '../../src/model/id.ts';
import {
  check, context, count, dark, draw, fingers, finish, launch, onDisk, page, pen, PHONE, settled, shot, tap, tapPen, penAway, published, touch, url, usePen,
} from './harness.mjs';

/** How many pixels of the page differ from plain paper, inside a box on screen. */
const inked = (x, y, w, h) => page.evaluate(([x, y, w, h]) => {
  const c = document.querySelector('.paper'), box = c.getBoundingClientRect(), k = devicePixelRatio;
  const d = c.getContext('2d').getImageData((x - box.left) * k, (y - box.top) * k, w * k, h * k).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 246) + Math.abs(d[i + 1] - 243) + Math.abs(d[i + 2] - 234) > 12) n++;
  return n;
}, [x, y, w, h]);
async function drag(points, hold = 0) {
  await pen('mousePressed', ...points[0]);
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1], [x1, y1] = points[i];
    for (let k = 1; k <= 6; k++) await pen('mouseMoved', x0 + ((x1 - x0) * k) / 6, y0 + ((y1 - y0) * k) / 6);
  }
  if (hold) await page.waitForTimeout(hold);
  await pen('mouseReleased', ...points.at(-1), 0);
}
const loop = (x, y, w, h) => drag([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y + 4]]);
const more = async (name) => { await tap('More'); await tap(name); };
const middle = async (selector) => { const b = await page.locator(selector).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
async function newNote(kind = 'Notebook') {
  await page.goto(url);
  await tap('New');
  await tap(kind);
  if (kind === 'Notebook') await page.getByRole('textbox', { name: 'Name' }).press('Enter');
  await page.waitForSelector('.document');
  await settled();
}

await launch();
/** Middle of the dark ink on screen, in screen pixels. */
const inkAt = () => page.evaluate(() => { const c = document.querySelector('.paper'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0, x = 0, y = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 90) { n++; x += (i / 4) % c.width; y += Math.floor(i / 4 / c.width); } const k = c.width / c.clientWidth; return { n, x: x / n / k, y: y / n / k }; });

await check('a new notebook asks for its paper, and the choice is kept for next time and for quick sheets', async () => {
  const paperOf = () => page.evaluate(() => new Promise((r) => { const q = indexedDB.open('plainpage'); q.onsuccess = () => { const g = q.result.transaction('pages').objectStore('pages').getAll(); g.onsuccess = () => { q.result.close(); r(g.result.sort((a, b) => (a.id < b.id ? 1 : -1))[0].fields.paper.v); }; }; }));
  const home = async () => { await page.goto(url); await page.locator('.files').waitFor(); };
  await home();
  await tap('New'); await tap('Notebook');
  assert.equal(await page.getByRole('button', { name: 'Plain', exact: true }).getAttribute('aria-pressed'), 'true');
  await tap('Ruled, wide');
  await shot('new-notebook');
  await tap('Create');
  await page.waitForSelector('.document'); await settled();
  assert.equal(await paperOf(), 'ruled-wide');
  await tap('New page'); await settled();
  assert.equal(await paperOf(), 'ruled-wide');
  await home();
  await tap('New'); await tap('Quick sheet');
  await page.waitForSelector('.document'); await settled();
  assert.equal(await paperOf(), 'ruled-wide');
  await home();
  await tap('New'); await tap('Notebook');
  assert.equal(await page.getByRole('button', { name: 'Ruled, wide', exact: true }).getAttribute('aria-pressed'), 'true');
  await tap('Plain'); await tap('Create');
  await page.waitForSelector('.document'); await settled();
  assert.equal(await paperOf(), 'plain');
});

await check('page sizes: chosen for a notebook, kept for added pages, and full page shows all of it', async () => {
  const sizes = () => page.evaluate(() => new Promise((r) => { const q = indexedDB.open('plainpage'); q.onsuccess = () => { const g = q.result.transaction('pages').objectStore('pages').getAll(); g.onsuccess = () => { q.result.close(); r(g.result.sort((a, b) => (a.id < b.id ? 1 : -1)).map((p) => [p.fields.width.v, p.fields.height.v].join())); }; }; }));
  const home = async () => { await page.goto(url); await page.locator('.files').waitFor(); };
  const pressed = (name) => page.getByRole('group', { name: 'Size' }).getByRole('button', { name, exact: true }).getAttribute('aria-pressed');
  const zoom = async () => Number.parseInt(await page.locator('.zoom').textContent(), 10);
  await home();
  await tap('New'); await tap('Notebook');
  assert.equal(await pressed('Notebook'), 'true');
  await page.getByRole('group', { name: 'Size' }).getByRole('button', { name: 'A5', exact: true }).click();
  await page.getByText('148 × 210 mm').waitFor();
  await shot('new-notebook-sizes');
  await tap('Create');
  await page.waitForSelector('.document'); await settled();
  assert.equal((await sizes())[0], '1332,1890');
  await more('Make page longer'); await settled();
  assert.equal((await sizes())[0], '1332,2835');
  await tap('New page'); await settled();
  assert.equal((await sizes())[0], '1332,1890');

  await usePen('A');
  await more('Full page'); await settled();
  const whole = await zoom();
  assert.ok(whole > 40 && whole < 60, String(whole));
  assert.ok(await page.getByRole('button', { name: 'Full page', exact: true }).isHidden());
  await shot('full-page');
  const before = (await onDisk()).shown;
  await draw(660, 860, 60);
  await settled();
  assert.equal((await onDisk()).shown, before + 1, 'the foot of the page is on screen and takes ink');
  await penAway();
  await tap('Previous page'); await settled();
  assert.ok(await zoom() < whole, 'the longer page is also shown whole');
  await tap('Next page'); await settled();
  assert.equal(await zoom(), whole);
  await fingers([[500, 400, 680, 400], [900, 400, 720, 400]]);
  await fingers([[500, 400, 680, 400], [900, 400, 720, 400]]);
  await settled();
  assert.equal(await zoom(), 25);
  await tap('Full page'); await settled();
  assert.equal(await zoom(), whole);
  await page.locator('.zoom').click();
  assert.ok(await page.locator('.zooms').isHidden());

  await home();
  await tap('New'); await tap('Quick sheet');
  await page.waitForSelector('.document'); await settled();
  assert.equal((await sizes())[0], '1620,2160');
  await home();
  await tap('New'); await tap('Notebook');
  assert.equal(await pressed('A5'), 'true');
  await tap('Landscape');
  assert.equal(await pressed('A5'), 'true');
  await page.getByText('210 × 148 mm').waitFor();
  await tap('Meeting');
  await tap('Create');
  await page.waitForSelector('.document'); await settled();
  assert.equal((await sizes())[0], '1891,1332');
  await shot('landscape');
  await more('Make page longer'); await more('Make page longer'); await settled();
  await tap('New page'); await settled();
  assert.equal((await sizes())[0], '1891,1332', 'a long landscape page is not mistaken for a taller paper');
  await home();
  await tap('New'); await tap('Notebook');
  assert.equal(await page.getByRole('button', { name: 'Landscape', exact: true }).getAttribute('aria-pressed'), 'true');
  await tap('Portrait'); await tap('Plain');
  await page.getByRole('group', { name: 'Size' }).getByRole('button', { name: 'Notebook', exact: true }).click();
  await tap('Create');
  await page.waitForSelector('.document');
});

await check('all nine pens draw, and a pen keeps its tool, thickness and colour', async () => {
  await newNote();
  await usePen('A');
  const names = ['Fineliner', 'Ballpoint', 'Marker', 'Pencil', 'Mechanical pencil', 'Brush', 'Calligraphy', 'Highlighter', 'Shader'];
  for (const [i, name] of names.entries()) {
    await tapPen('A');
    await tap(name);
    if (name === 'Brush') await tap('Blue');
    if (name === 'Highlighter') await tap('Yellow');
    const y = 60 + i * 90;
    assert.equal(await inked(600, y - 25, 420, 60), 0, name);
    await draw(620, y, 380);
    assert.equal(await page.locator('.panel').count(), 0);
    assert.ok(await inked(600, y - 25, 420, 60) > 800, name);
  }
  await shot('pens');
  await tapPen('A');
  await page.getByLabel('Thickness').fill('80');
  await tap('Red');
  await shot('pen-panel');
  await page.keyboard.press('Escape');
  await page.reload();
  await page.getByRole('button', { name: 'Pen A: Shader, 8.9 mm, red' }).waitFor();
  await page.getByRole('button', { name: 'Pen B: Ballpoint, 0.44 mm, black' }).waitFor();
  assert.equal((await onDisk()).shown, 9);
});

await check('the thickness slider changes the next line as it moves, and pens set before it keep their thickness', async () => {
  await newNote();
  await usePen('B');
  const lines = [];
  for (const [i, step] of ['0', '50', '100'].entries()) {
    await tapPen('B');
    const slider = page.getByLabel('Thickness');
    await slider.fill(step);
    if (i === 1) {
      // A drag along it, without letting the panel go or losing the slider.
      const b = await slider.boundingBox();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
      await page.mouse.move(b.x + b.width * 0.7, b.y + b.height / 2, { steps: 5 });
      assert.ok(Number(await slider.inputValue()) > 65);
      await shot('slider');
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 }); await page.mouse.up();
    }
    await page.keyboard.press('Escape');
    const y = 200 + i * 150;
    await draw(500, y, 380); await settled();
    lines.push(await inked(480, y - 40, 420, 80));
  }
  assert.ok(lines[1] > lines[0] * 1.8 && lines[2] > lines[1] * 1.8, String(lines));
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (/slots$/.test(k)) localStorage.setItem(k, JSON.stringify([{ tool: 'marker', size: 2, color: '#A9443F' }, { tool: 'pencil', size: 0, color: '#1F1E1C' }])); });
  await page.reload();
  await page.getByRole('button', { name: 'Pen A: Marker, 2.2 mm, red' }).waitFor();
  await page.getByRole('button', { name: 'Pen B: Pencil, 0.33 mm, black' }).waitFor();
});

await check('a dot as wide as the line shows where the pen is, the eraser keeps its ring, and the pointer has neither', async () => {
  await newNote(); await usePen('B');
  const tip = page.locator('.stage .tip'), box = async () => (await tip.isVisible()) ? tip.boundingBox() : null;
  await pen('mouseMoved', 700, 400);
  let b = await box();
  assert.ok(Math.abs(b.x + b.width / 2 - 700) < 1 && Math.abs(b.y + b.height / 2 - 400) < 1 && b.width <= 6, JSON.stringify(b));
  await tapPen('B'); await page.getByLabel('Thickness').fill('100'); await tap('Marker'); await page.keyboard.press('Escape');
  await pen('mouseMoved', 700, 400); b = await box(); assert.ok(b.width > 20, JSON.stringify(b)); await shot('dot');
  await pen('mousePressed', 700, 400); assert.equal(await box(), null, 'the line itself shows while writing'); await pen('mouseReleased', 700, 400, 0);
  await tap('Eraser'); await pen('mouseMoved', 700, 400); b = await box(); assert.equal(Math.round(b.width), 20); assert.match(await tip.getAttribute('class'), /ring/); await shot('ring');
  await tap('Pointer'); await pen('mouseMoved', 700, 420); assert.equal(await box(), null);
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.querySelector('.page')).cursor), 'none');
});

await check('the pointer marks nothing: a finger and the wheel button move the page, and other tools are let go', async () => {
  await newNote(); await usePen('B'); await draw(600, 400, 200); await settled();
  const before = await onDisk(), at = await inkAt();
  await tap('Lasso');
  await pen('mousePressed', 560, 340); for (const [x, y] of [[840, 340], [840, 460], [560, 460], [560, 340]]) await pen('mouseMoved', x, y); await pen('mouseReleased', 560, 340, 0);
  await page.locator('.selection').waitFor();
  await tap('Pointer');
  assert.equal(await page.locator('.selection').count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Pointer' }).getAttribute('aria-pressed'), 'true');
  for (const letter of ['A', 'B']) assert.equal(await page.getByRole('button', { name: new RegExp(`^Pen ${letter}: `) }).getAttribute('aria-pressed'), 'false');
  await page.mouse.move(700, 600); await page.mouse.down({ button: 'middle' }); await page.mouse.move(700, 480, { steps: 6 }); await page.mouse.up({ button: 'middle' }); await settled();
  const moved = await inkAt(); assert.ok(at.y - moved.y > 90, JSON.stringify([at, moved]));
  await page.mouse.move(700, 480); await page.mouse.down({ button: 'middle' }); await page.mouse.move(700, 600, { steps: 6 }); await page.mouse.up({ button: 'middle' }); await settled();
  assert.ok(Math.abs((await inkAt()).y - at.y) < 30);
  await penAway(); await fingers([[700, 600, 700, 500]]); await settled();
  assert.deepEqual(await onDisk(), before);
});

const chosenBox = async () => ((await page.locator('.selection').count()) ? page.locator('.selection').boundingBox() : null);
const item = (name) => page.getByRole('menuitem', { name, exact: true });
const rightClick = (x, y) => page.mouse.click(x, y, { button: 'right' });

await check('choosing handwriting with the pointer: a tap, a second tap for the word, Shift to add, and a dragged box', async () => {
  await newNote(); await usePen('B'); await tapPen('B'); await tap('Ballpoint'); await page.getByLabel('Thickness').fill('45'); await page.keyboard.press('Escape');
  // Two words of three lines each, and an arrow that touches the first.
  for (const x of [500, 540, 580, 900, 940, 980]) await draw(x, 300, 34);
  await draw(620, 300, 190); await draw(500, 600, 200); await settled();
  const start = await onDisk();
  await tap('Pointer');
  const click = async (x, y) => { await page.mouse.click(x, y); await settled(); return chosenBox(); };
  let b = await click(517, 300); assert.ok(b && b.width < 80, JSON.stringify(b)); await shot('one-line');
  b = await click(517, 300); assert.ok(b.x < 505 && b.x + b.width > 605 && b.x + b.width < 680, `word ${JSON.stringify(b)}`); await shot('word');
  await page.waitForTimeout(400);
  await page.keyboard.down('Shift'); b = await click(917, 300); await page.keyboard.up('Shift'); assert.ok(b.x < 505 && b.x + b.width > 930, 'added');
  assert.equal(await click(700, 750), null);
  // The pen, across the second word.
  await pen('mousePressed', 880, 240); await pen('mouseMoved', 950, 300); await pen('mouseMoved', 1040, 360); await shot('box'); await pen('mouseReleased', 1040, 360, 0); await settled();
  b = await chosenBox(); assert.ok(b.x > 880 && b.x + b.width < 1040 && b.width > 100, `box ${JSON.stringify(b)}`);
  assert.deepEqual(await onDisk(), start, 'choosing changes nothing');
  await page.keyboard.press('Delete'); await settled(); assert.equal((await onDisk()).shown, start.shown - 3);
  await tap('Undo'); await settled(); assert.equal((await onDisk()).shown, start.shown);
  // A finger moves the page, unless it holds still first.
  await penAway();
  await touch('touchStart', [460, 240, 0]); await page.waitForTimeout(600); assert.equal(await page.getByRole('menu').count(), 1);
  for (const [x, y] of [[520, 280], [600, 340], [660, 360]]) await touch('touchMove', [x, y, 0]);
  await touch('touchEnd'); await settled();
  assert.equal(await page.getByRole('menu').count(), 0);
  b = await chosenBox(); assert.ok(b && b.x < 505 && b.x + b.width > 605, `finger ${JSON.stringify(b)}`);
});

await check('several things: Shift, Ctrl or Select more add words and take them out, with any tool, a pen alone or a finger', async () => {
  await newNote(); await usePen('B'); await tapPen('B'); await tap('Ballpoint'); await page.getByLabel('Thickness').fill('45'); await page.keyboard.press('Escape');
  for (const x of [400, 700, 1000]) for (const by of [0, 40, 80]) await draw(x + by, 400, 34);
  await settled(); const start = await onDisk();
  const held = () => page.locator('.held').count(), click = async (x, key) => { if (key) await page.keyboard.down(key); await page.mouse.click(x, 400); if (key) await page.keyboard.up(key); await settled(); };
  const wide = async () => Math.round((await chosenBox())?.width ?? 0);
  await tap('Pointer');
  await page.mouse.dblclick(417, 400); await settled(); assert.ok(await wide() < 160); assert.equal(await held(), 0);
  await click(1017, 'Shift'); assert.equal(await held(), 2); assert.ok(await wide() > 680);
  // Between the two, inside the box around both.
  await click(717, 'Control'); assert.equal(await held(), 3); await shot('several');
  await click(1017, 'Shift'); assert.equal(await held(), 2); assert.ok(await wide() < 480, 'taken out');
  await click(717, 'Shift'); assert.ok(await wide() < 160); await click(417, 'Shift'); assert.equal(await chosenBox(), null, 'nothing left');
  // Lines first: a double click with Shift takes the whole word in, and again takes it out.
  await page.waitForTimeout(400); await click(417); await page.waitForTimeout(400);
  const twice = async (x) => { await page.keyboard.down('Shift'); await page.mouse.dblclick(x, 400); await page.keyboard.up('Shift'); await settled(); await page.waitForTimeout(400); };
  await twice(717); assert.ok(await wide() > 380 && await wide() < 460, String(await wide()));
  await click(717, 'Shift'); assert.ok(await wide() < 120);
  await tap('Deselect'); assert.equal(await chosenBox(), null);
  // A pen with no keyboard, and a box that adds.
  await page.waitForTimeout(400); const press = async (x, y = 400) => { await pen('mousePressed', x, y); await pen('mouseReleased', x, y, 0); await settled(); };
  await pen('mousePressed', 380, 340); await pen('mouseMoved', 550, 460); await pen('mouseReleased', 550, 460, 0); await settled();
  await tap('Select more'); await press(1017); assert.equal(await held(), 2); await shot('select-more');
  await pen('mousePressed', 680, 340); await pen('mouseMoved', 850, 460); await pen('mouseReleased', 850, 460, 0); await settled(); assert.equal(await held(), 3);
  await page.waitForTimeout(400); await press(417); assert.equal(await held(), 2);
  // Off again, it moves as before.
  await tap('Select more'); await tap('Deselect');
  // Chosen by lasso, and never drawn on while adding.
  await tap('Lasso'); await pen('mousePressed', 380, 340); for (const [x, y] of [[560, 340], [560, 460], [380, 460], [380, 340]]) await pen('mouseMoved', x, y); await pen('mouseReleased', 380, 340, 0); await settled();
  await click(717, 'Shift'); assert.equal(await held(), 2);
  // A finger.
  await tap('Pointer'); await penAway(); await fingers([[417, 400, 417, 400]], 0); await settled(); await tap('Select more'); await fingers([[757, 400, 757, 400]], 0); await settled(); assert.equal(await held(), 2);
  assert.deepEqual(await onDisk(), start);
  await page.keyboard.press('Delete'); await settled(); assert.equal((await onDisk()).shown, start.shown - 2, 'one line of each');
  // Pages, and notes.
  await tap('New page'); await tap('New page'); await settled(); await page.locator('.count').click();
  await page.getByRole('button', { name: 'Page 1', exact: true }).click({ modifiers: ['Control'] }); await page.getByRole('button', { name: 'Page 3', exact: true }).click({ modifiers: ['Shift'] });
  assert.equal(await page.locator('.thumb[aria-pressed=true]').count(), 3); await page.getByRole('button', { name: 'Page 2', exact: true }).click({ modifiers: ['Control'] }); assert.equal(await page.locator('.thumb[aria-pressed=true]').count(), 2);
  await newNote(); await page.goto(url); const tiles = page.locator('.tile'); await tiles.nth(1).waitFor();
  await tiles.nth(0).click({ modifiers: ['Control'] }); await tiles.nth(1).click({ modifiers: ['Shift'] }); assert.equal(await page.locator('.tile[aria-pressed=true]').count(), 2);
  await tiles.nth(0).click({ modifiers: ['Control'] }); assert.equal(await page.locator('.tile[aria-pressed=true]').count(), 1);
});

await check('right click: on ink, on the page, on a page in the overview and on a note, with a bin in each', async () => {
  await newNote(); await usePen('B'); await draw(500, 300, 200); await draw(500, 500, 200); await settled();
  const start = (await onDisk()).shown;
  // Also while a pen is in use, and it never marks.
  await rightClick(600, 300); await item('Delete').waitFor(); await shot('right-ink');
  await item('Copy').click(); await rightClick(900, 700); await item('Delete page').waitFor(); await shot('right-page');
  assert.ok(await item('Delete page').isDisabled(), 'the only page stays');
  await item('Paste').click(); await settled(); assert.equal((await onDisk()).shown, start + 1);
  await rightClick(1000, 720); assert.equal(await page.getByRole('menu', { name: 'Selected' }).count(), 1); await item('Delete').click(); await settled();
  assert.equal((await onDisk()).shown, start);
  await rightClick(600, 300); await item('Delete').click(); await settled(); assert.equal((await onDisk()).shown, start - 1);
  await rightClick(900, 700); await page.keyboard.press('Escape'); assert.equal(await page.getByRole('menu').count(), 0);
  await rightClick(900, 700); await item('New page').click(); await settled(); assert.equal(await count(), '2/2');
  await rightClick(900, 400); await item('Delete page').click(); await settled(); assert.equal(await count(), '1/1'); await tap('Undo'); await settled(); assert.match(await count(), /\/2$/);
  await page.locator('.count').click(); await page.getByRole('button', { name: 'Page 2', exact: true }).click({ button: 'right' }); await shot('right-pages');
  await item('Delete page').click(); await settled(); assert.equal(await page.locator('.thumb').count(), 1);
  await tap('Back to page'); await page.getByRole('button', { name: /^Close / }).click(); await page.waitForSelector('.tile');
  const tiles = page.locator('.tile'), many = await tiles.count(), name = await tiles.first().locator('.name').textContent();
  await tiles.first().click({ button: 'right' }); await shot('right-note'); await item('Rename').click(); await tap('Cancel');
  assert.equal(await page.locator('.files[data-choosing]').count(), 0);
  await tiles.first().click({ button: 'right' }); await item('Move to Trash').click(); await page.waitForTimeout(400);
  assert.equal(await tiles.count(), many - 1, name);
});

await check('more colours: shades, strong ones and any other, kept by the pen and used on lassoed ink', async () => {
  await newNote();
  await usePen('B'); await tapPen('B');
  await tap('More colours');
  await shot('colours');
  await tap('Bright red');
  const saved = () => page.evaluate(() => new Promise((r) => { const q = indexedDB.open('plainpage'); q.onsuccess = () => { const g = q.result.transaction('strokes').objectStore('strokes').getAll(); g.onsuccess = () => { q.result.close(); r(JSON.stringify(g.result)); }; }; }));
  await draw(300, 400); await settled();
  assert.match(await saved(), /#FF0000/);
  await penAway();
  await page.reload();
  await page.waitForSelector('.document'); await settled();
  assert.match(await page.getByRole('button', { name: /^Pen B: / }).getAttribute('aria-label'), /bright red/);
  await usePen('B'); await tapPen('B');
  assert.equal(await page.getByRole('button', { name: 'Bright red', exact: true }).getAttribute('aria-pressed'), 'true');
  await tap('More colours');
  await page.getByRole('button', { name: 'Bright red, used lately' }).waitFor();
  // By dragging: right and up is stronger and brighter, and the bar changes the hue.
  const code = page.getByLabel('Colour code'), slideTo = async (name, x, y) => { const b = await page.getByRole('slider', { name, exact: true }).boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + b.width * x, b.y + b.height * y, { steps: 5 }); await page.mouse.up(); };
  await slideTo('Hue', 1 / 3, 0.5); await slideTo('Shade', 2, -1); await shot('colour-box');
  assert.match(await code.inputValue(), /^#0[0-2]FF0[0-2]$/);
  await slideTo('Shade', 0.5, 0.5); const [r, g, v] = (await code.inputValue()).slice(1).match(/../g).map((x) => parseInt(x, 16));
  assert.ok(Math.abs(g - 128) < 4 && Math.abs(r - 64) < 6 && Math.abs(v - 64) < 6, `${r} ${g} ${v}`);
  await page.getByRole('slider', { name: 'Shade' }).press('ArrowUp'); assert.ok(parseInt((await code.inputValue()).slice(3, 5), 16) > g);
  await code.fill('12ab9f'); await tap('Use this colour');
  await page.locator('dialog').waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');
  await draw(300, 500); await settled();
  assert.match(await saved(), /#12AB9F/);
  await penAway();
  await usePen('B'); await tapPen('B'); await tap('Black');
  await page.keyboard.press('Escape');
});

await check('opacity: a slider for every tool, kept with the pen and the ink, and what lies under shows through', async () => {
  await newNote(); await usePen('B');
  const set = async (n) => { await tapPen('B'); await page.getByLabel('Opacity').fill(String(n)); await page.keyboard.press('Escape'); };
  const at = (x, y) => page.evaluate(([x, y]) => { const c = document.querySelector('.paper'), b = c.getBoundingClientRect(); return c.getContext('2d').getImageData((x - b.left) * devicePixelRatio, (y - b.top) * devicePixelRatio, 1, 1).data[0]; }, [x, y]);
  await tapPen('B'); await tap('Marker'); await tap('Black'); await page.getByLabel('Thickness').fill('60'); await page.keyboard.press('Escape');
  await drag([[300, 200], [600, 200]]); await settled(); const full = await at(450, 200), paper = await at(450, 260);
  await set(50); await drag([[300, 300], [600, 300], [600, 340], [450, 340], [450, 260]]); await settled();
  const half = await at(400, 300); assert.ok(Math.abs(half - (full + paper) / 2) < 4, `${full} ${half} ${paper}`);
  assert.equal(await at(450, 300), half, 'one line crossing itself is no darker');
  await drag([[350, 250], [350, 400]]); await settled(); assert.ok(await at(350, 300) < half - 20, 'another line over it is');
  assert.match(await page.getByRole('button', { name: /^Pen B: / }).getAttribute('aria-label'), /50%/);
  await page.reload(); await page.waitForSelector('.document'); await settled(); await page.waitForTimeout(400);
  assert.equal(await at(400, 300), half, 'kept');
  // Every tool has it, starting from its own.
  await usePen('B'); await tapPen('B');
  for (const [tool, usual] of [['Fineliner', 100], ['Ballpoint', 100], ['Marker', 100], ['Pencil', 100], ['Mechanical pencil', 100], ['Brush', 100], ['Calligraphy', 100], ['Highlighter', 45], ['Shader', 12]]) { await page.getByRole('button', { name: tool, exact: true }).click(); assert.equal(await page.getByLabel('Opacity').inputValue(), String(usual), tool); }
  await page.keyboard.press('Escape');
  await set(60); await drag([[700, 200], [1000, 200]]); await settled(); const strong = await at(850, 200); await set(12); await drag([[700, 300], [1000, 300]]); await settled(); assert.ok(strong < await at(850, 300) - 40);
  await tapPen('B'); await tap('Pencil'); await page.getByLabel('Thickness').fill('100'); await page.getByLabel('Opacity').fill('40'); await shot('opacity'); await page.keyboard.press('Escape');
  await drag([[700, 400], [1000, 400]]); await tapPen('B'); await page.getByLabel('Opacity').fill('100'); await page.keyboard.press('Escape'); await drag([[700, 460], [1000, 460]]); await penAway(); await shot('opacity-page');
  await usePen('B'); await tapPen('B'); await tap('Ballpoint'); await page.keyboard.press('Escape');
});

await check('highlighter goes under ink, and one stroke crossing itself does not darken', async () => {
  await newNote();
  await usePen('B');
  await drag([[300, 300], [700, 300]]);
  const before = await dark();
  await usePen('A');
  await tapPen('A');
  await tap('Highlighter');
  await tap('Yellow');
  await drag([[300, 300], [700, 300], [700, 340], [500, 340], [500, 260]]);
  const at = (x, y) => page.evaluate(([x, y]) => {
    const c = document.querySelector('.paper'), b = c.getBoundingClientRect();
    return [...c.getContext('2d').getImageData((x - b.left) * devicePixelRatio, (y - b.top) * devicePixelRatio, 1, 1).data].slice(0, 3);
  }, [x, y]);
  assert.deepEqual(await at(500, 310), await at(420, 310));
  assert.ok(await dark() >= before * 0.99);
});

await check('holding still turns a rough circle into a neat one, and a quick one is left alone', async () => {
  await newNote();
  await usePen('B');
  const rough = Array.from({ length: 14 }, (_, i) => [600 + 130 * Math.cos(i / 2.05) + 6 * Math.sin(i * 2), 300 + 130 * Math.sin(i / 2.05)]);
  await drag(rough);
  await tap('Undo');
  assert.equal(await inked(400, 100, 400, 400), 0);
  await drag(rough, 650);
  await settled();
  // Every inked spot is the same distance from the middle.
  const spread = await page.evaluate(() => {
    const c = document.querySelector('.paper'), d = c.getContext('2d').getImageData(0, 0, c.width, 1100).data, on = [];
    for (let i = 0; i < d.length; i += 4) if (d[i] < 100) on.push([(i / 4) % c.width, Math.floor(i / 4 / c.width)]);
    const mx = (Math.min(...on.map((p) => p[0])) + Math.max(...on.map((p) => p[0]))) / 2, my = (Math.min(...on.map((p) => p[1])) + Math.max(...on.map((p) => p[1]))) / 2;
    const r = on.map(([x, y]) => Math.hypot(x - mx, y - my));
    return Math.max(...r) - Math.min(...r);
  });
  assert.ok(spread < 16, String(spread));
});

await check('page setup: lines, margin and size from the menus, for one page or all, never losing ink', async () => {
  await newNote();
  await usePen('B'); await draw(300, 200); await penAway();
  await tap('New page'); await settled(); await draw(300, 200); await penAway();
  const pagesNow = () => page.evaluate(() => new Promise((resolve) => {
    const q = indexedDB.open('plainpage');
    q.onsuccess = () => { const g = q.result.transaction('pages').objectStore('pages').getAll(); g.onsuccess = () => { q.result.close(); resolve(JSON.stringify(g.result)); }; };
  }));
  await more('Page setup');
  await tap('Standard'); await tap('Margin line'); await tap('All 2 pages');
  await shot('page-setup');
  await tap('Apply'); await settled();
  assert.equal((await pagesNow()).split('margin-standard').length - 1 >= 2, true);
  assert.ok(await inked(200, 300, 900, 500) > 400);
  await shot('margin-standard');
  // One step back for all of them.
  await tap('Undo'); await settled();
  assert.equal(await inked(500, 400, 600, 300), 0);
  // From a right click, this page only, on its side. The line stays where it was.
  await page.mouse.click(700, 600, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Page setup' }).click();
  await tap('A4'); await tap('Landscape'); await tap('Apply'); await settled();
  assert.match(await pagesNow(), /2674/);
  await tap('Undo'); await settled();
  // Too small for what is on it.
  await draw(1100, 500, 120); await penAway();
  await more('Page setup'); await tap('A6'); await tap('Apply');
  await page.getByText(/This page kept its size/).waitFor();
});

await check('page setup: words run across an A3 page or down a column, and Undo puts it back', async () => {
  await newNote();
  await more('Page setup'); await tap('A3'); await tap('Standard'); await tap('Margin line'); await tap('Apply'); await settled();
  await more('Full page'); await settled();
  await tap('Type');
  await page.keyboard.type(`${'Steel arrives on Monday and the crane is booked for the day after. '.repeat(9)}`); await page.keyboard.press('Enter'); await page.keyboard.type('Second');
  await page.keyboard.press('Escape'); await settled();
  // How far across there are words, as a share of the page.
  const reach = () => page.evaluate(() => { const c = document.querySelector('.paper'), g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height).data; let left = c.width, right = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 250) { const x = (i / 4) % c.width; left = Math.min(left, x); right = Math.max(right, x); } return right - left; });
  const wide = await reach();
  await shot('text-wide');
  await more('Page setup');
  assert.equal(await page.getByRole('group', { name: 'Text width' }).getByRole('button', { name: 'Full page' }).getAttribute('aria-pressed'), 'true');
  await shot('text-width-setup');
  await tap('Column'); await tap('Apply'); await settled();
  await shot('text-column');
  const column = await reach();
  assert.ok(wide > column * 2.1 && wide < column * 2.5, `${wide} and ${column}`);
  await tap('New page'); await settled();
  await more('Page setup');
  assert.equal(await page.getByRole('group', { name: 'Text width' }).getByRole('button', { name: 'Column' }).getAttribute('aria-pressed'), 'true');
  await tap('Cancel');
  await tap('Undo'); await tap('Undo'); await settled();
  assert.ok(Math.abs(await reach() - wide) < 3);
});

await check('page setup: a planner has the hours and dates asked for, and each page added goes on from the last', async () => {
  const papers = () => page.evaluate(() => new Promise((resolve) => {
    const q = indexedDB.open('plainpage');
    q.onsuccess = () => { const g = q.result.transaction('pages').objectStore('pages').getAll(); g.onsuccess = () => { q.result.close(); const all = g.result.map((p) => ({ item: p.fields.item?.v, order: p.fields.order?.v, paper: p.fields.paper.v, id: p.id })).sort((a, b) => (a.id < b.id ? -1 : 1)), on = all.at(-1).item; resolve(all.filter((p) => p.item === on).sort((a, b) => (a.order < b.order ? -1 : 1)).map((p) => p.paper)); }; };
  }));
  await page.goto(url); await tap('New'); await tap('Notebook');
  await page.getByRole('group', { name: 'Paper' }).getByRole('button', { name: '5-day week' }).click();
  await page.getByLabel('First hour').selectOption('6:00'); await page.getByLabel('Last hour').selectOption('17:00');
  await page.getByLabel('Date', { exact: true }).fill('2026-12-30');
  assert.ok(await page.evaluate(() => document.querySelector('.planner').offsetHeight) < 400);
  await shot('planner-new');
  await tap('Create'); await page.waitForSelector('.document'); await settled();
  assert.deepEqual(await papers(), ['week5-6-17@2026-12-28']);
  await shot('planner-week5');
  await tap('New page'); await settled(); await tap('New page'); await settled();
  assert.deepEqual(await papers(), ['week5-6-17@2026-12-28', 'week5-6-17@2027-01-04', 'week5-6-17@2027-01-11']);
  // New hours for all of them, with every page keeping its own week.
  await more('Page setup'); await page.getByLabel('Last hour').selectOption('20:00'); await tap('All 3 pages'); await shot('planner-setup'); await tap('Apply'); await settled();
  assert.deepEqual(await papers(), ['week5-6-20@2026-12-28', 'week5-6-20@2027-01-04', 'week5-6-20@2027-01-11']);
  await tap('Undo'); await settled();
  assert.equal((await papers())[0], 'week5-6-17@2026-12-28');
  for (const [name, landscape] of [['Day plan'], ['7-day week', true], ['Month', true], ['Year'], ['Month']]) {
    await more('Page setup'); await tap(name); await tap(landscape ? 'Landscape' : 'Portrait'); await tap('Apply'); await settled(); await tap('Full page').catch(() => {}); await settled();
    await shot(`planner-${name.replaceAll(' ', '-')}${landscape ? '-wide' : ''}`);
  }
  await more('Page setup'); await tap('No dates'); await tap('Apply'); await settled();
  assert.equal((await papers()).at(-1), 'month');
});

await check('a hand on the page: what it moved before the pen came is put back, and a palm never moves it', async () => {
  await newNote();
  await more('Page setup'); await tap('Wide'); await tap('Apply'); await settled();
  await usePen('B'); await draw(400, 300); await penAway();
  const look = () => page.evaluate(() => { const c = document.querySelector('.paper'); return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.reduce((h, v, i) => (h * 31 + v * (i % 97)) % 1000000007, 7); });
  const fake = (steps) => page.evaluate(async (list) => {
    const host = document.querySelector('.page');
    host.setPointerCapture = () => {};
    for (const [type, id, pointerType, x, y, wait = 0, size = 20] of list) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      host.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType, clientX: x, clientY: y, buttons: /up|leave|cancel/.test(type) ? 0 : 1, pressure: 0.5, width: size, height: size, bubbles: true }));
    }
  }, steps);
  const slide = (id, x, y, to, size) => [['pointerdown', id, 'touch', x, y, 0, size], ...[1, 2, 3].map((k) => ['pointermove', id, 'touch', x, y + ((to - y) * k) / 3, 20, size])];
  const before = await look();
  const write = [['pointerdown', 9, 'pen', 500, 500, 20], ['pointermove', 9, 'pen', 540, 500, 20], ['pointerup', 9, 'pen', 540, 500, 20], ['pointerleave', 9, 'pen', 540, 500]];
  const undone = async () => { await settled(); await tap('Undo'); await settled(); return look(); };
  // A hand lands, slides, and the pen touches straight after. The page is back before the ink begins.
  await fake([...slide(30, 700, 700, 560), ['pointermove', 9, 'pen', 500, 500], ...write, ['pointerup', 30, 'touch', 700, 560]]);
  assert.equal(await undone(), before);
  await page.waitForTimeout(400);
  // The same with two parts of a hand.
  await fake([['pointerdown', 31, 'touch', 860, 760], ['pointerdown', 32, 'touch', 980, 700], ['pointermove', 31, 'touch', 860, 700, 20], ['pointermove', 32, 'touch', 1040, 640], ...write, ['pointerup', 31, 'touch', 860, 700], ['pointerup', 32, 'touch', 1040, 640]]);
  assert.equal(await undone(), before);
  await page.waitForTimeout(400);
  // Settling a little moves nothing at all.
  await fake([['pointerdown', 33, 'touch', 860, 760], ['pointermove', 33, 'touch', 870, 775, 20], ['pointermove', 33, 'touch', 875, 778, 20]]);
  assert.equal(await look(), before);
  await fake([['pointerup', 33, 'touch', 875, 778]]);
  // With the pen near, one touch is the hand, however far it slides. So it is until the pen has been gone a moment.
  await fake([['pointermove', 9, 'pen', 500, 500], ...slide(34, 700, 700, 560), ['pointerup', 34, 'touch', 700, 560], ['pointerleave', 9, 'pen', 500, 500], ...slide(35, 700, 700, 560), ['pointerup', 35, 'touch', 700, 560]]);
  assert.equal(await look(), before);
  await page.waitForTimeout(400);
  // A finger meant to move the page still does.
  await fake([...slide(37, 700, 700, 560), ['pointerup', 37, 'touch', 700, 560]]);
  assert.notEqual(await look(), before);
  await more('Ignore fingers while writing');
  const still = await look();
  await fake([...slide(38, 700, 560, 700), ['pointerup', 38, 'touch', 700, 700]]);
  assert.equal(await look(), still);
  await fake([['pointerdown', 40, 'touch', 600, 500], ['pointerdown', 41, 'touch', 800, 500], ['pointerup', 40, 'touch', 600, 500], ['pointerup', 41, 'touch', 800, 500]]);
  await page.getByText(/Fingers are being ignored/).waitFor();
  await tap('Pointer');
  await fake([...slide(39, 700, 560, 700), ['pointerup', 39, 'touch', 700, 700]]);
  assert.notEqual(await look(), still);
  await more('Let fingers move the page');
});

await check('a pinch always counts where a pen is used: flat thumbs, right after the pen, fingers close together, and the pen near', async () => {
  const size = async () => { const t = await page.locator('.zooms').textContent(); return Number.parseInt(/(\d+)%/.exec(t)?.[1] ?? '100', 10); };
  const start = async () => { await newNote(); await usePen('B'); await draw(400, 300); };
  const fake = (steps) => page.evaluate(async (list) => {
    const host = document.querySelector('.page');
    host.setPointerCapture = () => {};
    for (const [type, id, pointerType, x, y, wait = 0, wide = 20] of list) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      host.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType, clientX: x, clientY: y, buttons: /up|leave|cancel/.test(type) ? 0 : 1, pressure: 0.5, width: wide, height: wide, bubbles: true }));
    }
  }, steps);
  /** Two fingers go from 40 apart to 200 apart. `mid` gives what happens after each step. */
  const spread = ({ wait = 0, gap = 0, wide = 20, mid = () => [], angle = 0 }) => [
    ['pointerdown', 50, 'touch', 680, 450, wait, wide], ['pointerdown', 51, 'touch', 720, 450, gap, wide],
    ...Array.from({ length: 16 }, (_, k) => { const r = 20 + (k + 1) * 5, a = (angle * (k + 1)) / 16; return [['pointermove', 50, 'touch', 700 - r * Math.cos(a), 450 - r * Math.sin(a), 20, wide], ['pointermove', 51, 'touch', 700 + r * Math.cos(a), 450 + r * Math.sin(a), 0, wide], ...mid(k)]; }).flat(),
    ['pointerup', 50, 'touch', 600, 450], ['pointerup', 51, 'touch', 800, 450]];
  const near = ['pointermove', 9, 'pen', 300, 300], gone = ['pointerleave', 9, 'pen', 300, 300], comesAndGoes = (k) => (k % 2 ? [near] : [near, gone]);
  /** The largest step the zoom takes, as a factor. A page that freezes and catches up shows here. */
  const watch = () => page.evaluate(() => {
    const el = document.querySelector('.zoom'), seen = window.zoomsSeen = [100];
    window.watcher?.disconnect();
    window.watcher = new MutationObserver(() => { const n = Number.parseInt(el.textContent, 10); if (n !== seen.at(-1)) seen.push(n); });
    window.watcher.observe(el, { childList: true, characterData: true, subtree: true });
  });
  const jump = () => page.evaluate(() => Math.max(...window.zoomsSeen.slice(1).map((z, i) => Math.max(z / window.zoomsSeen[i], window.zoomsSeen[i] / z))));
  for (const [name, how, first = []] of [
    ['flat thumbs', { wait: 1000, wide: 150 }], ['just after the pen', { wait: 100 }], ['the second finger late', { wait: 100, gap: 350 }], ['flat and late', { wait: 1000, gap: 500, wide: 150 }],
    ['the pen comes and goes', { wait: 1000, mid: comesAndGoes }], ['the pen near all along', { mid: () => [near] }, [near]], ['the pen near at first', { mid: (k) => (k === 3 ? [gone] : []) }, [near]],
  ]) {
    await start(); await watch();
    await fake([gone, ...first, ...spread(how)]); await settled();
    const now = await size(), most = await jump();
    assert.ok(now > 200 && most < 1.35, `${name}: ${now}%, steps up to ${most}`);
  }
  // Writing next leaves the zoom as it is.
  const kept = await size();
  await fake([['pointerdown', 9, 'pen', 300, 300, 50], ['pointermove', 9, 'pen', 340, 300, 20], ['pointerup', 9, 'pen', 340, 300], gone]); await settled();
  assert.equal(await size(), kept);
  // With both fingers, or only one, on something that is chosen: it is the page that grows.
  for (const [x, reach] of [[448, 24], [500, 60]]) {
    await start(); await penAway(); await tap('Lasso'); await loop(370, 250, 170, 100); await page.waitForSelector('.selection');
    await touch('touchStart', [x - reach, 300, 0]);
    await touch('touchStart', [x - reach, 300, 0], [x + reach, 300, 1]);
    for (let k = 1; k <= 12; k++) { await touch('touchMove', [x - reach - k * 9, 300, 0], [x + reach + k * 9, 300, 1]); await page.waitForTimeout(16); }
    await touch('touchEnd'); await settled();
    assert.ok(await size() > 150, `on a selection: ${await size()}`);
  }
  await start(); await fake([['pointerleave', 9, 'pen', 300, 300], ...spread({ wait: 1000, wide: 150, angle: 0.8 })]); await settled();
  assert.ok(Number.parseInt(await page.getByTitle('Straighten').textContent(), 10) > 25, 'turned');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await more('Copy a touch report');
  await page.getByText(/^Copied. It says where/).waitFor();
  const report = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(report, /touch move #50 \d+,\d+ 150x150 pinch/);
  assert.ok(!/ pen \w+ #?\d+,/.test(report), 'nothing of where the pen went');
});

await check('papers, layers and a longer page', async () => {
  await newNote();
  for (const name of ['Ruled, narrow', 'Ruled, standard', 'Ruled, wide', 'Margin, standard', 'Margin, narrow', 'Margin, wide', 'Grid', 'Dotted', 'Checklist', 'Day plan', '5-day week', '7-day week', 'Month', 'Year', 'Meeting']) {
    await tap('Layers and paper');
    await tap(name);
    assert.ok(await inked(200, 100, 900, 700) > 400, name);
    await tap('Layers and paper');
  }
  await shot('paper-meeting');
  await tap('Layers and paper');
  await tap('Plain');
  await tap('Layers and paper');
  await usePen('B');
  await draw(300, 200);
  await tap('Layers and paper');
  await tap('Add layer');
  await tap('Layers and paper');
  await draw(300, 400);
  await tap('Layers and paper');
  await tap('Hide Ink');
  assert.equal(await inked(280, 150, 200, 100), 0);
  assert.ok(await inked(280, 350, 200, 100) > 100);
  assert.ok(await page.getByRole('button', { name: 'Hide Layer 2' }).isDisabled());
  await shot('layers');
  await tap('Layers and paper');
  // Hidden ink cannot be rubbed out.
  await tap('Eraser');
  await drag([[340, 150], [340, 450]]);
  assert.equal((await onDisk()).shown >= 2, true);
  await tap('Undo');
  await tap('Layers and paper');
  await tap('Show Ink');
  await tap('Delete Layer 2 and its ink');
  assert.ok(await inked(280, 150, 200, 100) > 100);
  assert.equal(await inked(280, 350, 200, 100), 0);
  await tap('Layers and paper');
  await tap('Undo');
  assert.ok(await inked(280, 350, 200, 100) > 100);
  await more('Make page longer');
  await penAway();
  await fingers([[700, 800, 700, 100]]);
  await fingers([[700, 800, 700, 100]]);
  await fingers([[700, 800, 700, 100]]);
  await page.getByRole('button', { name: 'Make page longer' }).waitFor();
  await usePen('B');
  const before = (await onDisk()).shown;
  await draw(300, 700);
  await settled();
  assert.equal((await onDisk()).shown, before + 1);
});

await check('lasso: move, resize, turn, colour, duplicate, cut, paste and move to page', async () => {
  await newNote();
  await usePen('B');
  await draw(300, 300);
  await draw(300, 340);
  await draw(800, 300);
  await tap('Lasso');
  await loop(270, 250, 170, 130);
  await page.waitForSelector('.selection');
  await shot('lasso');
  await drag([await middle('.selection'), [500, 600]]);
  assert.equal(await inked(270, 270, 170, 100), 0);
  const small = await inked(400, 540, 200, 120);
  assert.ok(small > 200);
  const [x, y] = await middle('.handle.se');
  await drag([[x, y], [x + 100, y + 50]]);
  assert.ok(await inked(400, 500, 400, 250) > small * 2);
  const box = () => page.locator('.selection').boundingBox();
  const wide = await box();
  assert.ok(wide.width > wide.height);
  const [tx, ty] = await middle('.handle.turn');
  await drag([[tx, ty], [wide.x + wide.width + 60, wide.y], [wide.x + wide.width + 60, wide.y + wide.height / 2]]);
  const tall = await box();
  assert.ok(tall.height > tall.width);
  await tap('Colour');
  await tap('Red');
  await settled();
  const made = (await onDisk()).shown;
  await tap('Duplicate');
  await settled();
  assert.equal((await onDisk()).shown, made + 2);
  await tap('Cut');
  assert.equal(await page.locator('.selection').count(), 0);
  await tap('New page');
  await more('Paste');
  await page.waitForSelector('.selection');
  assert.ok(await inked(60, 20, 500, 700) > 200);
  await tap('Move to page');
  await tap('Page 1');
  await settled();
  assert.equal(await inked(60, 20, 1200, 800), 0);
  assert.equal((await onDisk()).shown, made + 2);
  // Back through every step to the first three lines.
  for (let i = 0; i < 9; i++) await tap('Undo');
  assert.equal(await count(), '1/1');
  await settled();
  assert.equal((await onDisk()).shown - made, 0);
  assert.ok(await inked(270, 270, 170, 100) > 200);
  // Copy as image.
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await loop(270, 250, 170, 130);
  await tap('Copy as image');
  await page.getByText('Copied as an image.').waitFor();
  assert.deepEqual(await page.evaluate(async () => (await navigator.clipboard.read())[0].types), ['image/png']);
  // Rub out by circling.
  await tap('Eraser');
  await tap('Eraser');
  await tap('What I circle');
  await loop(270, 250, 170, 130);
  assert.equal(await inked(270, 270, 170, 100), 0);
  assert.ok(await inked(780, 260, 170, 80) > 100);
});

await check('stretching: each side of a selection pulls one way only, with undo', async () => {
  await newNote(); await usePen('B'); await draw(400, 300); await draw(400, 360); await penAway();
  await tap('Lasso'); await loop(370, 260, 170, 150);
  await page.waitForSelector('.selection');
  const box = () => page.locator('.selection').boundingBox(), near = (a, b, m) => assert.ok(Math.abs(a - b) < 3, `${m}: ${a}, ${b}`);
  const was = await box();
  await shot('stretch');
  const pull = async (name, dx, dy) => { const [x, y] = await middle(`.handle.${name}`); await drag([[x, y], [x + dx / 2, y + dy / 2], [x + dx, y + dy]]); await settled(); return box(); };
  const right = await pull('e', 200, 60);
  near(right.width, was.width + 200, 'wider'); near(right.height, was.height, 'no taller'); near(right.x, was.x, 'left stays');
  const down = await pull('s', 40, 120);
  near(down.height, was.height + 120, 'taller'); near(down.width, right.width, 'no wider'); near(down.y, was.y, 'top stays');
  const left = await pull('w', -100, 0);
  near(left.x, was.x - 100, 'left moves'); near(left.x + left.width, down.x + down.width, 'right stays');
  const up = await pull('n', 0, 50);
  near(up.y, was.y + 50, 'top moves'); near(up.y + up.height, left.y + left.height, 'foot stays');
  // The middle still moves it.
  const [mx, my] = await middle('.selection');
  await drag([[mx, my], [mx + 50, my + 30]]); await settled();
  const moved = await box();
  near(moved.width, up.width, 'moved, not stretched'); near(moved.x, up.x + 50, 'moved');
  for (let i = 0; i < 5; i++) await tap('Undo');
  await settled();
  assert.ok(await inked(390, 285, 120, 90) > 200);
});

await check('pages: reorder by dragging and by button, duplicate, move out, delete with undo', async () => {
  await newNote();
  await usePen('B');
  for (let i = 0; i < 4; i++) {
    if (i) await tap('New page');
    for (let k = 0; k <= i; k++) await draw(300 + k * 150, 300);
  }
  await page.getByRole('button', { name: /Show all pages/ }).click();
  const ids = () => page.locator('.thumb').evaluateAll((all) => all.map((t) => t.dataset.id));
  await page.waitForFunction(() => document.querySelectorAll('.thumb canvas').length === 4);
  await shot('pages');
  const [a, b, c, d] = await ids();
  const at = async (i) => { const box = await page.locator('.thumb').nth(i).boundingBox(); return [box.x + box.width / 2, box.y + 60, box]; };
  const [x, y] = await at(0), [, , box] = await at(2);
  await drag([[x, y], [box.x + box.width - 8, y]]);
  assert.deepEqual(await ids(), [b, c, a, d]);
  await tap('Select');
  await tap('Page 4');
  await tap('Earlier');
  assert.deepEqual(await ids(), [b, c, d, a]);
  await tap('Duplicate');
  await page.waitForFunction(() => document.querySelectorAll('.thumb').length === 5);
  await tap('Select');
  await tap('Page 1');
  await tap('Page 2');
  await tap('Delete');
  assert.deepEqual((await ids()).length, 3);
  await page.locator('.pages').getByRole('button', { name: 'Undo' }).click();
  assert.deepEqual((await ids()).slice(0, 3), [b, c, d]);
  await tap('Select');
  await tap('Page 1');
  await tap('Move');
  await page.getByRole('dialog').getByRole('button').first().click();
  await page.waitForFunction(() => document.querySelectorAll('.thumb').length === 4);
  await settled();
  await page.reload();
  await page.waitForSelector('.document');
  await page.getByRole('button', { name: /Show all pages/ }).click();
  assert.deepEqual((await ids()).slice(0, 2), [c, d]);
  assert.equal((await ids()).at(-1), a);
});

await check('fingers: pinch, reset, swipe, drawer, and nothing is ever marked', async () => {
  await newNote();
  await newNote();
  await usePen('B');
  await draw(300, 300);
  await settled();
  const before = (await onDisk()).everMade;
  await penAway();
  await fingers([[600, 400, 450, 400], [700, 400, 850, 400]]);
  await page.locator('.zoom').waitFor();
  const zoom = Number.parseInt(await page.locator('.zoom').textContent(), 10);
  assert.ok(zoom > 200 && zoom <= 500, String(zoom));
  await shot('zoomed');
  await page.locator('.zoom').click();
  assert.ok(await page.locator('.zoom').isHidden());
  await fingers([[800, 400, 500, 405]]);
  await page.getByText('This is the last page').waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'New page' }).click();
  await page.waitForFunction(() => document.querySelector('.count').textContent === '2/2');
  await fingers([[500, 400, 800, 405]]);
  await page.waitForFunction(() => document.querySelector('.count').textContent === '1/2');
  await fingers([[600, 50, 600, 200], [700, 50, 700, 200]]);
  await page.getByText('Recent notes').waitFor();
  await page.keyboard.press('Escape');
  await fingers([[600, 860, 600, 700]]);
  await page.getByRole('slider', { name: 'Page' }).fill('2');
  await page.waitForFunction(() => document.querySelector('.count').textContent === '2/2');
  await page.keyboard.press('Escape');
  assert.equal((await onDisk()).everMade, before);
  for (const edge of ['Right', 'Top', 'Bottom', 'Left']) {
    await more('Move toolbar');
    await tap(edge);
    const bar = await page.locator('.tools').boundingBox();
    assert.ok(bar.x >= 0 && bar.y >= 0 && bar.x + bar.width <= 1368 && bar.y + bar.height <= 912);
  }
  await more('Hide toolbar');
  await page.locator('.tools').waitFor({ state: 'hidden' });
  await tap('Show toolbar');
});

/** Two fingers round a middle, moved, spread and twisted. */
const twist = async (x, y, { dx = 0, dy = 0, spread = 1, angle = 0, reach = 70, steps = 14 }) => {
  const at = (k, side, id) => { const r = reach * (1 + (spread - 1) * k), a = angle * k; return [x + dx * k + side * r * Math.cos(a), y + dy * k + side * r * Math.sin(a), id]; };
  await touch('touchStart', at(0, -1, 0), at(0, 1, 1));
  for (let k = 1; k <= steps; k++) { await touch('touchMove', at(k / steps, -1, 0), at(k / steps, 1, 1)); await page.waitForTimeout(20); }
  await page.waitForTimeout(500);
  await touch('touchEnd'); await settled();
};

await check('just outside a corner of what is chosen turns it, with arrows; the corner itself resizes', async () => {
  await newNote(); await usePen('B'); await draw(500, 400); await draw(500, 440); await tap('Lasso'); await loop(470, 350, 170, 130);
  await page.waitForSelector('.selection'); await page.mouse.move(100, 700); await settled();
  const box = () => page.locator('.selection').boundingBox();
  const cursor = (x, y) => page.evaluate(([x, y]) => getComputedStyle(document.elementFromPoint(x, y)).cursor, [x, y]);
  let b = await box();
  const corners = [[b.x, b.y, -1, -1], [b.x + b.width, b.y, 1, -1], [b.x + b.width, b.y + b.height, 1, 1], [b.x, b.y + b.height, -1, 1]];
  for (const [x, y, h, v] of corners) {
    assert.match(await cursor(x, y), /resize/);
    assert.match(await cursor(x + h * 24, y + v * 24), /turn\.svg/);
    assert.equal(await cursor(x - h * 25, y - v * 25), 'move');
  }
  assert.equal(await page.evaluate(async () => (await fetch('/turn.svg')).headers.get('content-type')), 'image/svg+xml');
  // A quarter turn, held from outside the bottom right corner.
  const [cx, cy] = [b.x + b.width / 2, b.y + b.height / 2], r = [b.width / 2 + 24, b.height / 2 + 24];
  await page.mouse.move(cx + r[0], cy + r[1]); await page.mouse.down();
  for (let i = 1; i <= 9; i++) { const a = (i * Math.PI) / 18; await page.mouse.move(cx + r[0] * Math.cos(a) - r[1] * Math.sin(a), cy + r[0] * Math.sin(a) + r[1] * Math.cos(a)); if (i === 4) { assert.match(await page.locator('.selection').evaluate((e) => getComputedStyle(e).cursor), /turn\.svg/); await shot('corner-turning'); } }
  await page.mouse.up(); await settled();
  const now = await box();
  assert.ok(now.height > now.width, JSON.stringify([b, now]));
  assert.ok(Math.abs(now.x + now.width / 2 - cx) < 3 && Math.abs(now.y + now.height / 2 - cy) < 3, 'about its middle');
  // A finger a little way off a corner resizes, as before.
  const [fx, fy] = [now.x + now.width + 16, now.y + now.height + 16];
  await fingers([[fx, fy, fx + 60, fy + 60]]); await settled();
  const big = await box();
  assert.ok(big.height > now.height + 20 && big.height > big.width, JSON.stringify([now, big]));
  await shot('corner-after');
});

await check('arrange: to the front and back, a step at a time, by menu and keys, and choosing what lies underneath', async () => {
  await newNote(); await usePen('B'); await tapPen('B'); await tap('Marker'); await page.getByLabel('Thickness').fill('45'); await page.keyboard.press('Escape');
  const colour = async (name) => { await tapPen('B'); await tap(name); await page.keyboard.press('Escape'); };
  // Red across, then blue down over it, then black across below both.
  await colour('Red'); await drag([[400, 400], [500, 400], [700, 400]]);
  await colour('Blue'); await drag([[550, 250], [550, 400], [550, 600]]);
  await drag([[900, 300], [1000, 300]]); await penAway(); await tap('Pointer'); await settled();
  const at = (x, y) => page.evaluate(([x, y]) => { const c = document.querySelector('.paper'), b = c.getBoundingClientRect(); const [r, , v] = c.getContext('2d').getImageData((x - b.left) * devicePixelRatio, (y - b.top) * devicePixelRatio, 1, 1).data; return r > v ? 'red' : 'blue'; }, [x, y]);
  assert.equal(await at(550, 400), 'blue');
  // Taps that come soon after each other would choose a word.
  const only = async (x, y) => { await page.keyboard.press('Escape'); await page.waitForTimeout(450); await page.mouse.click(x, y); await settled(); return chosenBox(); };
  await only(450, 400);
  await rightClick(450, 400); await item('Arrange').click(); await shot('arrange');
  await page.getByRole('menuitem', { name: 'Bring to front' }).click(); await settled();
  assert.equal(await at(550, 400), 'red');
  assert.equal(await page.locator('.selection').count(), 1, 'still chosen');
  await page.keyboard.press('Control+BracketLeft'); await settled(); assert.equal(await at(550, 400), 'blue');
  await page.keyboard.press('Control+BracketLeft'); await page.getByText('Nothing that touches it is behind it.').waitFor();
  await page.keyboard.press('Control+BracketRight'); await settled(); assert.equal(await at(550, 400), 'red');
  await page.keyboard.press('Control+Shift+BracketLeft'); await settled(); assert.equal(await at(550, 400), 'blue');
  await tap('Undo'); await settled(); assert.equal(await at(550, 400), 'red');
  // Down to the one underneath, and back.
  let b = await only(450, 400); assert.ok(b.width > b.height);
  await page.keyboard.press('Alt+BracketLeft'); await settled(); b = await chosenBox(); assert.ok(b.height > b.width, 'the one below');
  await tap('Arrange'); await page.getByRole('menuitem', { name: 'Select item above' }).click(); await settled(); b = await chosenBox(); assert.ok(b.width > b.height, 'the one above');
  // New ink goes over what was brought to the front.
  await page.keyboard.press('Escape'); await usePen('B'); await drag([[650, 300], [650, 400], [650, 500]]); await settled(); assert.equal(await at(650, 400), 'blue');
  // It is kept.
  const { shown } = await onDisk(); await page.reload(); await page.waitForSelector('.paper'); await page.waitForTimeout(700);
  assert.equal(await at(550, 400), 'red'); assert.equal(await at(650, 400), 'blue'); assert.equal((await onDisk()).shown, shown);
});

await check('turning: any amount, ink lands under the pen, circling works there, and it straightens', async () => {
  await newNote(); await usePen('B');
  await penAway();
  await twist(700, 450, { angle: 0.7 });
  const label = async () => Number.parseInt(await page.getByTitle('Straighten').textContent(), 10);
  const turned = await label();
  assert.ok(turned > 25 && turned <= 41, String(turned));
  // Nobody writes sooner than this after turning a page.
  await page.waitForTimeout(450);
  const left = (await page.locator('.stage').boundingBox()).x;
  await draw(600, 400, 200); await settled();
  const lands = await inkAt();
  assert.ok(lands.n > 200 && Math.abs(lands.x + left - 700) < 15 && Math.abs(lands.y - 400) < 15, JSON.stringify(lands));
  await shot('turned');
  // Circled and dragged while turned: it follows the finger, not the page.
  await tap('Lasso');
  await pen('mousePressed', 560, 340);
  for (const [x, y] of [[840, 340], [840, 460], [560, 460], [560, 340]]) await pen('mouseMoved', x, y);
  await pen('mouseReleased', 560, 340, 0);
  await page.locator('.selection').waitFor(); await shot('turned-lasso');
  await page.mouse.move(700, 400); await page.mouse.down(); await page.mouse.move(740, 480, { steps: 4 }); await page.mouse.up(); await settled();
  await page.keyboard.press('Escape'); await tap('Eraser'); await settled();
  const moved = await inkAt();
  assert.ok(Math.abs(moved.x - lands.x - 40) < 4 && Math.abs(moved.y - lands.y - 80) < 4, JSON.stringify([lands, moved]));
  await page.getByTitle('Straighten').click();
  assert.ok(await page.locator('.zooms').isHidden());
  // Nearly straight counts as straight.
  await penAway();
  await more('Turn page right'); await settled(); assert.equal(await label(), 90);
  await twist(700, 450, { angle: 0.2 }); assert.equal(await label(), 90);
  await tap('Type'); assert.ok(await page.getByTitle('Straighten').isHidden(), 'typing is on a straight page');
});

await check('moving: a zoomed or shrunk page goes anywhere, also at 100%, and the wheel works', async () => {
  await newNote(); await usePen('B'); await draw(700, 400, 60); await penAway(); await settled();
  const start = await inkAt();
  const went = async (from, x, y, by, what) => { const now = await inkAt(); assert.ok(Math.abs(now.x - from.x - x) < by && Math.abs(now.y - from.y - y) < by, `${what}: ${JSON.stringify([from, now])}`); return now; };
  await twist(700, 450, { dx: 200, dy: 100 });
  let at = await went(start, 170, 95, 40, 'at 100%');
  await fingers([[600, 600, 500, 700]]);
  at = await went(at, -90, 90, 25, 'one finger, once free');
  await page.locator('.zoom').click(); await settled();
  await went(start, 0, 0, 2, 'back');
  await twist(700, 450, { spread: 0.6 }); at = await inkAt();
  await twist(700, 450, { dx: -150, dy: 120 });
  await went(at, -145, 116, 25, 'shrunk');
  await page.locator('.zoom').click(); await settled();
  await page.mouse.move(700, 450);
  // This browser reports only part of the turn when the screen is made sharper, so it is asked.
  await page.evaluate(() => { window.turned = 0; addEventListener('wheel', (e) => { window.turned += e.deltaY; }, true); });
  await page.mouse.wheel(0, 40); await settled();
  const wheel = await page.evaluate(() => window.turned);
  assert.ok(wheel > 0);
  await went(start, 0, -wheel, 2, 'wheel');
  await page.keyboard.down('Control'); await page.mouse.wheel(0, -60); await page.mouse.wheel(0, -60); await page.keyboard.up('Control'); await page.waitForTimeout(400);
  assert.ok(Number.parseInt(await page.locator('.zoom').textContent(), 10) > 120);
});

await check('a page of 2,000 strokes: pen delay and page turns', async () => {
  const item = ulid(), blank = ulid(), full = ulid(), layer = { id: ulid(), name: 'Ink', visible: true };
  const base = { item, width: 1620, height: 2160, paper: 'ruled-wide', layers: [layer] };
  const tools = [['ballpoint', 4], ['fineliner', 3], ['pencil', 5], ['highlighter', 36]];
  const ops = [
    ...Object.entries({ kind: 'notebook', parent: null, title: 'Heavy' }).map(([field, value]) => ({ t: 'item.set', id: item, field, value })),
    { t: 'page.put', p: { ...base, id: blank, order: 'V' } }, { t: 'page.put', p: { ...base, id: full, order: 'W' } },
    ...Array.from({ length: 2000 }, (_, i) => {
      const [tool, size] = tools[i % 20 === 0 ? 3 : i % 3], x = 40 + (i % 25) * 62, y = 60 + Math.floor(i / 25) * 26;
      const points = Array.from({ length: 24 }, (_, k) => ({ x: x + k * 2.2, y: y + 9 * Math.sin(k / 1.6 + i), pressure: 0.3 + 0.4 * Math.abs(Math.sin(k / 5)), tiltX: 0, tiltY: 0, t: k * 6 }));
      return { t: 'stroke.add', s: { id: ulid(), page: full, layer: layer.id, tool, color: '#1F1E1C', size, brushVersion: 3, seed: 0, input: 'pen', points: [...encodePoints(points)] } };
    }),
  ].map((op) => ({ opId: ulid(), op }));
  await page.goto(url);
  await page.waitForSelector('.files');
  await page.evaluate(async (entries) => {
    for (const { op } of entries) if (op.s) op.s.points = Uint8Array.from(op.s.points);
    const db = await new Promise((r) => { const q = indexedDB.open('plainpage'); q.onsuccess = () => r(q.result); });
    await new Promise((r) => { const tx = db.transaction('journal', 'readwrite'); tx.objectStore('journal').add(entries); tx.oncomplete = r; });
    db.close();
  }, ops);
  await page.goto(`${url}/#/item/${item}`);
  await page.reload();
  await page.waitForSelector('.document');
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    window.took = { move: [], up: [] };
    // From the event being made to the end of the frame that shows it.
    for (const [type, key] of [['pointermove', 'move'], ['pointerup', 'up']]) {
      addEventListener(type, (e) => requestAnimationFrame(() => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => window.took[key].push(performance.now() - e.timeStamp);
        channel.port2.postMessage(0);
      }));
    }
  });
  const measure = async () => {
    await page.evaluate(() => { window.took.move.length = window.took.up.length = 0; });
    for (let i = 0; i < 30; i++) await draw(150 + (i % 6) * 160, 120 + Math.floor(i / 6) * 120, 110);
    return page.evaluate(() => Object.fromEntries(Object.entries(window.took).map(([k, v]) => { v.sort((a, b) => a - b); return [k, [v[v.length >> 1], v[Math.floor(v.length * 0.95)]]]; })));
  };
  await usePen('B');
  const light = await measure();
  const turn = () => page.evaluate(() => new Promise((r) => {
    const from = document.querySelector('.count').textContent, start = performance.now();
    document.querySelector('.tools [title="Next page"], .tools [title="Previous page"]:not(:disabled)').click();
    const look = () => (document.querySelector('.count').textContent === from ? setTimeout(look, 0) : requestAnimationFrame(() => r(performance.now() - start)));
    look();
  }));
  const turns = [await turn()];
  const heavy = await measure();
  await shot('heavy');
  const scroll = await page.evaluate(() => { window.took.move.length = 0; }).then(penAway).then(() => fingers([[600, 800, 600, 100]], 20))
    .then(() => page.evaluate(() => Math.max(...window.took.move)));
  for (let i = 0; i < 6; i++) { await page.waitForTimeout(500); turns.push(await turn()); }
  const show = (n) => n.toFixed(1);
  console.log(`    ms, middle/95th: moving ${light.move.map(show).join('/')} empty, ${heavy.move.map(show).join('/')} full; lifting ${light.up.map(show).join('/')} empty, ${heavy.up.map(show).join('/')} full`);
  console.log(`    ms: page turns ${turns.map(show).join(', ')}; slowest scroll step ${show(scroll)}`);
  assert.ok(heavy.move[1] - light.move[1] <= 10 && heavy.up[1] - light.up[1] <= 10, 'pen delay');
  assert.ok(Math.max(...turns) < 100, 'page turn');
});
await context.close();

await check('phone: opens to read, writes on request, and the writing strip lands small on the page', async () => {
  await launch(PHONE);
  await newNote('Quick sheet');
  // Along the bottom of a narrow phone it folds into More. On the left there is room.
  await more('Move toolbar'); await tap('Left'); await settled();
  assert.ok(await page.getByRole('button', { name: 'Stop writing' }).isVisible());
  await fingers([[60, 120, 300, 160]]);
  await settled();
  const before = (await onDisk()).shown;
  await page.reload();
  await tap('Write', { timeout: 100 }).then(() => tap('Stop writing'));
  await settled();
  assert.ok(await page.locator('.tools').isHidden());
  await fingers([[60, 300, 300, 340]], 3);
  await page.keyboard.press('Escape');
  await fingers([[60, 300, 70, 200]]);
  await settled();
  assert.equal((await onDisk()).shown, before);
  await fingers([[200, 300, 200, 300]], 0);
  assert.ok(await page.locator('.tools').isVisible());
  await shot('phone-read');
  await tap('Write');
  await more('Writing strip');
  await page.waitForSelector('.strip');
  for (const edge of ['Left', 'Bottom']) {
    await more('Move toolbar');
    await tap(edge);
    await settled();
    const box = await page.locator('.strip').boundingBox();
    assert.ok(box.y > 500 && box.width > 350 && box.height === 209, edge);
  }
  await page.waitForTimeout(200);
  const strip = await page.locator('.strip-page').boundingBox(), marker = await page.locator('.marker').boundingBox();
  assert.ok(Math.abs(strip.width / marker.width - 3) < 0.05);
  const y = strip.y + strip.height / 2;
  await fingers([[80, y, 160, y + 20]]);
  await fingers([[200, y, 370, y - 20]]);
  await settled();
  assert.equal((await onDisk()).shown, before + 2);
  assert.ok(await inked(marker.x, marker.y, marker.width, marker.height) > 50);
  await shot('phone-strip');
  await page.waitForTimeout(900);
  assert.ok((await page.locator('.marker').boundingBox()).x > marker.x + 20, 'the strip moves on');
  await tap('Next line');
  assert.ok((await page.locator('.marker').boundingBox()).y > marker.y + 20);
  await tap('Close writing strip');
  await usePen('A');
  await tapPen('A');
  assert.deepEqual((await page.locator('.panel .choices button').allTextContents()).slice(0, 2), ['Fineliner', 'Highlighter']);
  await shot('phone-panel');
  await tap('More colours'); await shot('phone-colours');
  { const b = await page.locator('dialog').boundingBox(), box = await page.getByRole('slider', { name: 'Shade' }).boundingBox(); assert.ok(box.x >= b.x && box.x + box.width <= b.x + b.width && b.width <= 412); }
  await page.keyboard.press('Escape');
  await context.close();
});

await check('phone: the eraser is as wide as a fingertip at any zoom, and a ring shows what it covers', async () => {
  await launch(PHONE);
  await page.goto(url);
  await tap('New'); await tap('Quick sheet');
  await page.waitForSelector('.document');
  const ring = () => page.evaluate(() => {
    const c = document.querySelector('canvas.live');
    return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v) => v > 0);
  });
  const none = (await onDisk()).shown;
  const wipe = async (off) => { await fingers([[70, 300 + off, 350, 300 + off]]); await settled(); return (await onDisk()).shown - none; };
  for (const zoomed of [false, true]) {
    if (zoomed) { await fingers([[190, 450, 130, 450], [230, 450, 290, 450]]); await settled(); }
    await usePen('A');
    await fingers([[80, 300, 340, 300]]);
    await settled();
    await tap('Eraser');
    assert.equal(await wipe(30), 1, 'well clear of the line');
    assert.equal(await wipe(10), 0, 'a near miss still rubs out');
  }
  await usePen('A');
  await fingers([[80, 300, 340, 300]]);
  await settled();
  await tap('Eraser');
  await touch('touchStart', [200, 280, 0]);
  await touch('touchMove', [200, 300, 0]);
  await settled();
  assert.ok(await ring());
  await shot('phone-eraser');
  await touch('touchEnd');
  await settled();
  assert.ok(!(await ring()));
  assert.equal((await onDisk()).shown, none + 2, 'one line cut in two');
  await context.close();
});

await check('phone: a pinch zooms the page, however slowly the second finger lands, and never marks or rubs out', async () => {
  await launch(PHONE);
  await page.goto(url);
  await tap('New'); await tap('Quick sheet');
  await page.waitForSelector('.document');
  await usePen('A');
  await fingers([[80, 420, 340, 420]]);
  await settled();
  const before = await onDisk(), looks = await dark();
  const pinch = async (y, gap, move) => {
    await touch('touchStart', [180, y, 0]);
    if (move) await touch('touchMove', [180 - move, y, 0]);
    await page.waitForTimeout(gap);
    await touch('touchStart', [180 - move, y, 0], [240, y, 1]);
    for (let k = 1; k <= 8; k++) await touch('touchMove', [180 - move - k * 8, y, 0], [240 + k * 8, y, 1]);
    await touch('touchEnd');
    await settled();
    assert.equal(await page.evaluate(() => visualViewport.scale), 1, 'the app itself never zooms');
  };
  for (const tool of ['pen', 'eraser']) {
    if (tool === 'eraser') await tap('Eraser');
    for (const [gap, move] of [[0, 0], [50, 3], [150, 0], [200, 6]]) {
      await pinch(420, gap, move);
      const zoom = Number.parseInt(await page.locator('.zoom').textContent(), 10);
      assert.ok(zoom > 200, `${tool}, ${gap} ms: ${zoom}`);
      if (tool === 'pen' && gap === 150) await shot('phone-zoomed');
      await page.locator('.zoom').click();
      await settled();
      assert.deepEqual(await onDisk(), before, `${tool}, ${gap} ms`);
      assert.equal(await dark(), looks);
    }
  }
  await pinch(785, 0, 0);
  await pinch(896, 0, 0);
  // A finger that has clearly begun writing is not cut short by a stray touch.
  await usePen('A');
  await touch('touchStart', [100, 520, 0]);
  await touch('touchMove', [160, 520, 0]);
  await page.waitForTimeout(150);
  await touch('touchStart', [160, 520, 0], [300, 640, 1]);
  await touch('touchMove', [260, 520, 0], [300, 640, 1]);
  await touch('touchEnd');
  await settled();
  assert.equal((await onDisk()).shown, before.shown + 1);
  await context.close();
});

await check('phone: turning the phone refits the page, moves the toolbar aside, and keeps every mark', async () => {
  await launch(PHONE);
  await newNote('Quick sheet'); await usePen('A');
  await fingers([[80, 80, 340, 80]]); await settled();
  const before = await onDisk();
  await shot('upright');
  await page.setViewportSize({ width: 924, height: 424 }); await page.waitForTimeout(400);
  const bar = await page.locator('.tools').boundingBox(), stage = await page.locator('.stage').boundingBox();
  assert.ok(bar.height > 400 && bar.x === 0, JSON.stringify(bar));
  assert.equal(stage.height, 424);
  assert.ok(await dark() > 500, 'ink still shown');
  assert.ok(await page.locator('.zooms').isHidden(), 'as wide as the window');
  await shot('sideways');
  await page.setViewportSize({ width: 424, height: 924 }); await page.waitForTimeout(400);
  assert.ok((await page.locator('.tools').boundingBox()).width > 400);
  assert.deepEqual(await onDisk(), before);
  await context.close();
});

await check('a new version starts by itself, but never while a note is open', async () => {
  await launch(PHONE);
  await page.goto(url);
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  const publish = (name) => {
    published.set('/', readFileSync('dist/index.html', 'utf8').replace('<head>', `<head><meta name="edition" content="${name}">`));
    published.set('/index.html', published.get('/'));
    published.set('/sw.js', readFileSync('dist/sw.js', 'utf8').replace(/VERSION = "[^"]*"/, `VERSION = "${name}"`));
  };
  const back = () => page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  const edition = (name) => page.locator(`meta[name=edition][content=${name}]`).waitFor({ state: 'attached' });
  publish('second');
  await back();
  await edition('second');
  await page.locator('.files').waitFor();
  await tap('New'); await tap('Quick sheet');
  await page.waitForSelector('.document');
  const before = (await onDisk()).shown;
  publish('third');
  await back();
  await page.waitForFunction(async () => (await caches.keys()).join() === 'shell-third');
  await usePen('A');
  await fingers([[80, 300, 340, 300]]);
  await page.waitForTimeout(500);
  assert.equal(await page.locator('meta[content=second]').count(), 1);
  assert.equal((await onDisk()).shown, before + 1);
  await page.getByRole('button', { name: /^Close / }).click();
  await edition('third');
  await page.locator('.files').waitFor();
  assert.equal((await onDisk()).shown, before + 1);
  published.clear();
  await context.close();
});
finish('tool');
