// Typing, tags, search and reading handwriting, against a pretend reader. Run after `npm run build`.
import assert from 'node:assert/strict';
import { allowed, check, context, dark, draw, fingers, finish, kill, launch, onDisk, page, pen, penAway, PHONE, settled, shot, tap, touch, url, usePen } from './harness.mjs';

// The browser's own styling of typed words is refused by the page's security rules. The editor reads what it wrote and uses its own marks.
allowed.push(/^Applying inline style violates/);
const more = async (name) => { await tap('More'); await page.getByRole('dialog').getByRole('button', { name, exact: true }).click(); };
const saved = () => page.waitForTimeout(700);
const rows = (table) => page.evaluate((t) => new Promise((r) => { const q = indexedDB.open('plainpage'); q.onsuccess = () => { const s = q.result.transaction(t).objectStore(t).getAll(); s.onsuccess = () => { q.result.close(); r(s.result); }; }; }), table);
/** Paragraphs on disk, in order, for the newest page that has any. */
const words = async () => (await rows('blocks')).flatMap((b) => b.versions.filter((v) => v.value).map((v) => v.value))
  .sort((a, b) => (a.page === b.page ? (a.order < b.order ? -1 : 1) : a.page < b.page ? 1 : -1))
  .filter((b, _, all) => b.page === all[0].page).map((b) => [b.style, b.runs.map((r) => (r.bold ? `*${r.text}*` : r.italic ? `_${r.text}_` : r.font || r.mark ? `<${r.font ?? ''}${r.mark ? '!' : ''}:${r.text}>` : r.text)).join(''), ...(b.checked ? ['ticked'] : [])]);
async function newNote(kind = 'Quick sheet') {
  await page.goto(url);
  await tap('New'); await tap(kind);
  if (kind === 'Notebook') await tap('Create');
  await page.waitForSelector('.document');
  await settled();
}
const type = (text) => page.keyboard.type(text);
/** A line in an open menu. */
const pick = (name) => page.locator('.menu button').filter({ has: page.locator('.label', { hasText: new RegExp(`^${name}$`) }) });
const enter = () => page.keyboard.press('Enter');
/** The middle of all dark marks on the page, and how many, from a picture of what is really on screen. */
async function marks(clip) {
  const png = (await page.screenshot({ clip, caret: 'hide' })).toString('base64');
  return page.evaluate(async (png) => {
    const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' })), c = new OffscreenCanvas(bmp.width, bmp.height), ctx = c.getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data, rows = [], cols = [];
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 300) { n++; const p = i / 4; rows[Math.floor(p / c.width)] = 1; cols[p % c.width] = 1; }
    return { n, rows: Object.keys(rows).map(Number), cols: Object.keys(cols).map(Number) };
  }, png);
}

await launch();

await check('typing: styles, bold, lists and ticks are saved, drawn where they were typed, and survive being killed', async () => {
  await newNote('Notebook');
  await tap('Type');
  await type('Site visit');
  await tap('Title');
  await enter();
  await type('Met with the roofer about the ');
  await page.keyboard.press('Control+b');
  await type('north gutter');
  await page.keyboard.press('Control+b');
  await type(', which leaks whenever the wind is from the south and will need new brackets all the way along to the corner.');
  await enter();
  await tap('Bullets');
  await type('Ladder'); await enter(); await type('Sealant'); await enter(); await enter();
  await tap('Numbers');
  await type('Measure'); await enter(); await type('Order'); await enter();
  await tap('Checkboxes');
  await type('Ring Sam'); await enter(); await type('Pay deposit');
  await saved();
  const want = [['title', 'Site visit'], ['body', 'Met with the roofer about the *north gutter*, which leaks whenever the wind is from the south and will need new brackets all the way along to the corner.'],
    ['bullet', 'Ladder'], ['bullet', 'Sealant'], ['body', ''], ['numbered', 'Measure'], ['numbered', 'Order'], ['checkbox', 'Ring Sam'], ['checkbox', 'Pay deposit']];
  // The line that ended the bullets became the first number.
  const got = await words();
  assert.deepEqual(got.filter(([, t]) => t), want.filter(([, t]) => t));
  await shot('typing');
  const clip = { x: 80, y: 0, width: 1100, height: 800 }, typed = await marks(clip);
  await page.keyboard.press('Escape');
  await settled();
  assert.equal(await page.locator('.typing').count(), 0);
  await shot('typed');
  const drawn = await marks(clip);
  // The same lines, to within a dot or two, whether the browser draws them or the page does.
  for (const side of ['rows', 'cols']) for (const end of [0, -1]) assert.ok(Math.abs(typed[side].at(end) - drawn[side].at(end)) <= 4, `${side} ${end}: ${typed[side].at(end)} and ${drawn[side].at(end)}`);
  assert.ok(Math.abs(typed.rows.length - drawn.rows.length) <= 12, `${typed.rows.length} rows and ${drawn.rows.length}`);
  assert.ok(Math.abs(typed.n / drawn.n - 1) < 0.12, `${typed.n} and ${drawn.n}`);
  await kill();
  await launch();
  await page.goto(url);
  await page.locator('.tile').first().click();
  await page.waitForSelector('.document');
  await settled();
  assert.deepEqual(await words(), got);
  assert.ok((await dark()) > 500);
});

await check('ink beside a paragraph moves with it, and undo takes back typing and movement together', async () => {
  await newNote('Notebook');
  await tap('Type');
  await type('First'); await enter(); await type('Second');
  await saved();
  await usePen('A');
  const second = 135;
  await draw(700, second);
  await penAway();
  const clip = { x: 640, y: 0, width: 300, height: 700 };
  const before = (await marks(clip)).rows[0];
  await tap('Type');
  await page.keyboard.press('Control+Home');
  await type('New line above'); await enter();
  await saved();
  const after = (await marks(clip)).rows[0];
  assert.ok(after > before + 30, `${before} then ${after}`);
  assert.deepEqual((await words()).map((w) => w[1]), ['New line above', 'First', 'Second']);
  while ((await words()).length > 2) { await page.keyboard.press('Control+z'); await settled(); }
  assert.ok(Math.abs((await marks(clip)).rows[0] - before) <= 1);
  assert.equal(await page.locator('.typing > div').count(), 2);
  await tap('Redo'); await settled();
  assert.equal((await onDisk()).everMade >= 1, true);
});

await check('typing: pasted text is plain, Enter after a heading is plain, deleting back unmarks, and nothing typed saves nothing', async () => {
  await newNote('Notebook');
  const before = (await rows('blocks')).length;
  await tap('Type');
  await page.keyboard.press('Escape');
  await saved();
  assert.equal((await rows('blocks')).length, before);
  await tap('Type');
  await tap('Heading');
  await type('Plan'); await enter();
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text/plain', 'one\r\ntwo');
    data.setData('text/html', '<h1 style="color:red">one</h1><img src=x onerror="window.hacked=1">');
    document.querySelector('.typing').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await enter(); await tap('Checkboxes'); await page.keyboard.press('Backspace'); await type('three');
  await saved();
  assert.deepEqual(await words(), [['heading', 'Plan'], ['body', 'one'], ['body', 'two'], ['body', 'three']]);
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  await page.keyboard.press('Control+a'); await page.keyboard.press('Backspace');
  await saved();
  await tap('Undo'); await settled();
  assert.equal((await words()).length, 4);
  await page.keyboard.press('Control+End');
  // Twenty more lines run past the window, and the caret stays in sight.
  for (let i = 0; i < 60; i++) { await type(`line ${i}`); await enter(); }
  await saved();
  const caret = await page.evaluate(() => { const p = document.querySelector('.typing').lastElementChild.getBoundingClientRect(), s = document.querySelector('.stage').getBoundingClientRect(); return p.bottom <= s.bottom + 2 && p.top >= s.top; });
  assert.ok(caret);
  assert.ok((await rows('pages')).some((p) => p.fields.height.v > 2160), 'the page grew');
});

await check('typing starts on any line tapped, above or below the words, and unused lines are not saved', async () => {
  await newNote('Notebook');
  await tap('Type');
  const rowOf = () => page.evaluate(() => { let p = getSelection().anchorNode; while (p.parentElement && !p.parentElement.classList.contains('typing')) p = p.parentElement; const r = p.getBoundingClientRect(); return [r.top, r.bottom]; });
  const at = async (y, x = 700) => { await page.mouse.click(x, y); const [t, b] = await rowOf(); assert.ok(t - 12 <= y && b + 4 >= y, `${y} is in ${t} to ${b}`); };
  await at(600); await at(420);
  await saved();
  assert.equal(await page.locator('.typing > div').count(), 1);
  await type('Middle');
  await saved();
  assert.deepEqual(await words(), [['body', 'Middle']]);
  await at(700); await at(560);
  await type('Lower');
  await at(200); await at(300, 150);
  await type('Upper');
  await at(850);
  await saved();
  const got = await words(), text = got.map((w) => w[1]);
  assert.deepEqual(text.filter(Boolean), ['Upper', 'Middle', 'Lower']);
  assert.ok(text[0] === 'Upper' && text.at(-1) === 'Lower' && text.length > 5, JSON.stringify(text));
  const clip = { x: 80, y: 0, width: 1100, height: 800 }, typed = await marks(clip);
  await page.keyboard.press('Escape'); await settled();
  await shot('anywhere');
  const drawn = await marks(clip);
  for (const end of [0, -1]) assert.ok(Math.abs(typed.rows.at(end) - drawn.rows.at(end)) <= 4, `${typed.rows.at(end)} and ${drawn.rows.at(end)}`);
  // Opened again by one finger tap below it all.
  await tap('Type');
  await touch('touchStart', [500, 760, 0]); await touch('touchEnd');
  await page.waitForTimeout(100);
  await type('Finger');
  await saved();
  assert.equal((await words()).at(-1)[1], 'Finger');
  for (let i = 0; i < 30 && (await page.locator('.typing').textContent()); i++) { await page.keyboard.press('Control+z'); await settled(); }
  assert.equal(await page.locator('.typing').textContent(), '');
});

await check('fonts and highlighting go on words chosen by dragging, and look the same once closed', async () => {
  await newNote('Notebook');
  await tap('Type');
  await type('Order the brackets today'); await enter(); await type('Second line of words');
  await saved();
  /** Where a word is on screen. */
  const word = (n, from, to) => page.evaluate(([n, from, to]) => { const t = document.querySelectorAll('.typing > div')[n].firstChild, r = document.createRange(); r.setStart(t, from); r.setEnd(t, to); const b = r.getBoundingClientRect(); return [b.left + 1, b.right - 1, (b.top + b.bottom) / 2]; }, [n, from, to]);
  const chosen = () => page.evaluate(() => getSelection().toString());
  const [x0, x1, y] = await word(0, 10, 18);
  await page.mouse.move(x0, y); await page.mouse.down(); await page.mouse.move((x0 + x1) / 2, y, { steps: 4 }); await page.mouse.move(x1, y, { steps: 4 }); await page.mouse.up();
  assert.equal(await chosen(), 'brackets');
  await tap('Highlight');
  await saved();
  assert.deepEqual(await words(), [['body', 'Order the <!:brackets> today'], ['body', 'Second line of words']]);
  await tap('Font'); await shot('fonts');
  await pick('Handwriting').click();
  await saved();
  assert.deepEqual((await words())[0], ['body', 'Order the <hand!:brackets> today']);
  assert.equal(await chosen(), 'brackets');
  await tap('Highlight'); await saved();
  assert.deepEqual((await words())[0], ['body', 'Order the <hand:brackets> today']);
  await tap('Highlight'); await saved();
  // One finger, sideways.
  const [a0, a1, b] = await word(1, 7, 11);
  await touch('touchStart', [a0, b, 0]);
  for (let i = 1; i <= 8; i++) await touch('touchMove', [a0 + ((a1 - a0) * i) / 8, b, 0]);
  await touch('touchEnd');
  await page.waitForTimeout(100);
  assert.equal(await chosen(), 'line');
  await tap('Font'); await pick('Typewriter').click(); await saved();
  assert.deepEqual((await words())[1], ['body', 'Second <mono:line> of words']);
  // With nothing chosen, it is for what is typed next, and for the next empty line tapped.
  await page.keyboard.press('Control+End');
  await tap('Font'); await pick('Inter').click(); await settled();
  await type(' more'); await saved();
  assert.deepEqual((await words())[1], ['body', 'Second <mono:line> of words<sans: more>']);
  await page.keyboard.press('Control+b'); await type('b'); await tap('Font'); await pick('Handwriting').click(); await settled(); await type('h'); await page.keyboard.press('Control+b'); await saved();
  assert.ok((await rows('blocks')).some((b) => b.versions[0].value?.runs.some((r) => r.text === 'h' && r.bold && r.font === 'hand') && b.versions[0].value.runs.some((r) => r.text === 'b' && r.bold && r.font === 'sans')));
  await tap('Font'); await pick('Inter').click(); await settled();
  await page.mouse.click(500, 500); await type('Far'); await saved();
  assert.deepEqual((await words()).at(-1), ['body', '<sans:Far>']);
  const heights = await page.evaluate(() => [...document.querySelectorAll('.typing > div')].map((p) => p.offsetHeight));
  assert.ok(heights.every((v) => v === 48), String(heights));
  await shot('fonts-typing');
  const clip = { x: 80, y: 0, width: 1100, height: 800 }, typed = await marks(clip);
  await page.keyboard.press('Escape'); await settled();
  await shot('fonts-drawn');
  const drawn = await marks(clip);
  for (const side of ['rows', 'cols']) for (const end of [0, -1]) assert.ok(Math.abs(typed[side].at(end) - drawn[side].at(end)) <= 4, `${side} ${end}: ${typed[side].at(end)} and ${drawn[side].at(end)}`);
  await tap('Type'); await tap('Font'); await pick('Newsreader').click();
});

/** What was typed and what the page draws are in the same places. */
async function sameAsDrawn(clip) {
  const typed = await marks(clip);
  await page.keyboard.press('Escape'); await settled();
  const drawn = await marks(clip);
  for (const side of ['rows', 'cols']) for (const end of [0, -1]) assert.ok(Math.abs(typed[side].at(end) - drawn[side].at(end)) <= 4, `${side} ${end}: ${typed[side].at(end)} and ${drawn[side].at(end)}`);
  assert.ok(Math.abs(typed.n / drawn.n - 1) < 0.12, `${typed.n} and ${drawn.n}`);
}
const blocksNow = async () => { const all = (await rows('blocks')).flatMap((b) => b.versions.slice(0, 1).map((v) => v.value).filter(Boolean)), on = all.map((b) => b.page).sort().at(-1); return all.filter((b) => b.page === on).sort((a, b) => (a.order < b.order ? -1 : 1)); };

await check('sizes, underline, fonts, alignment and spacing work as in Word, and look the same once closed', async () => {
  await newNote('Notebook');
  await tap('Type');
  const label = (name) => page.getByRole('button', { name, exact: true }).textContent();
  // The bar fills in just after it appears.
  await page.getByRole('button', { name: 'Font size', exact: true }).filter({ hasText: '10' }).waitFor();
  // For what is typed next.
  await tap('Font size'); await shot('sizes'); await pick('24').click();
  assert.equal(await label('Font size'), '24');
  await type('Big'); await page.keyboard.press('Control+u'); await type(' under'); await page.keyboard.press('Control+u'); await type(' plain');
  await enter(); await type('Still big'); await enter();
  await tap('Font size'); await pick('10').click(); await type('Usual gypsy'); await saved();
  let b = await blocksNow();
  assert.deepEqual(b.map((x) => x.runs), [[{ text: 'Big', size: 24 }, { text: ' under', underline: true, size: 24 }, { text: ' plain', size: 24 }], [{ text: 'Still big', size: 24 }], [{ text: 'Usual gypsy' }]]);
  // For the words chosen, each from its own size.
  await page.keyboard.press('Control+a');
  assert.equal(await label('Font size'), '');
  await tap('Larger'); await saved();
  assert.deepEqual((await blocksNow()).map((x) => x.runs[0].size), [28, 28, 11]);
  await tap('Smaller'); await tap('Undo'); await settled(); await tap('Undo'); await settled();
  assert.deepEqual((await blocksNow()).map((x) => x.runs[0].size), [24, 24, undefined]);
  await page.keyboard.press('Control+End'); await page.keyboard.press('Shift+Home');
  await tap('Font'); await shot('font-menu'); await pick('Tinos').click();
  await tap('Strikethrough'); await tap('Alignment'); await pick('Right').click();
  await tap('Line spacing'); await pick('2.0').click(); await saved();
  b = await blocksNow();
  assert.deepEqual([b[2].runs, b[2].align, b[2].spacing], [[{ text: 'Usual gypsy', font: 'tinos', strike: true }], 'right', 2]);
  assert.equal(await page.evaluate(() => getSelection().toString()), 'Usual gypsy');
  await page.keyboard.press('Control+Home'); await page.keyboard.press('Control+e'); await saved();
  assert.equal((await blocksNow())[0].align, 'center');
  // Joining a sized line to a plain one keeps the size chosen.
  await page.keyboard.press('Control+End'); await enter(); await tap('Clear formatting'); await type('end'); await saved();
  b = await blocksNow();
  assert.deepEqual([b[3].runs, b[3].align, b[3].spacing], [[{ text: 'end' }], undefined, undefined]);
  await shot('formats');
  await page.mouse.move(5, 5);
  await sameAsDrawn({ x: 80, y: 0, width: 1160, height: 700 });
  await shot('formats-drawn');
  await tap('Type'); await page.keyboard.press('Control+a'); await tap('Clear formatting'); await saved();
  assert.ok((await blocksNow()).every((x) => !x.align && !x.spacing && x.runs.every((r) => Object.keys(r).length === 1)));
});

await check('superscript, indents, justified text and highlighter colours, the same once closed', async () => {
  await newNote('Notebook');
  await tap('Type');
  await type('Area 24 m'); await tap('Superscript'); await type('2'); await tap('Superscript'); await type(' of H'); await tap('Subscript'); await type('2'); await tap('Subscript'); await type('O'); await saved();
  let b = await blocksNow();
  assert.deepEqual(b[0].runs, [{ text: 'Area 24 m' }, { text: '2', raise: 'up' }, { text: ' of H' }, { text: '2', raise: 'down' }, { text: 'O' }]);
  await enter(); await type('The gutters along the north side were cleared in the spring and will need to be looked at again before the winter rain sets in, together with the two downpipes at the corner that were leaking when the roofer last came by.');
  await page.keyboard.press('Control+j');
  await enter(); await page.keyboard.press('Control+l'); await tap('Numbers'); await type('one'); await enter(); await page.keyboard.press('Tab'); await type('inner'); await enter(); await type('second'); await enter(); await page.keyboard.press('Shift+Tab'); await type('two'); await enter(); await enter();
  await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await type('set in'); await page.keyboard.press('Home'); await page.keyboard.press('Backspace'); await page.keyboard.press('End');
  await saved();
  b = await blocksNow();
  assert.deepEqual(b.map((x) => [x.style, x.align, x.indent]), [['body', undefined, undefined], ['body', 'justify', undefined], ['numbered', undefined, undefined], ['numbered', undefined, 1], ['numbered', undefined, 1], ['numbered', undefined, undefined], ['body', undefined, 1]]);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.typing [data-style=numbered]')].map((p) => p.dataset.number)), ['1', '1', '2', '2']);
  await page.keyboard.press('Shift+Home');
  await tap('Highlight colour'); await shot('marks'); await page.getByRole('menuitemcheckbox', { name: 'Bright blue' }).click(); await saved();
  assert.equal((await blocksNow()).at(-1).runs[0].mark, '#7DE3FF');
  // The button beside it uses the same colour from then on.
  await tap('Highlight'); await saved(); assert.equal((await blocksNow()).at(-1).runs[0].mark, undefined);
  await tap('Highlight'); await saved(); assert.equal((await blocksNow()).at(-1).runs[0].mark, '#7DE3FF');
  await page.keyboard.press('Control+Home');
  await shot('extras');
  await page.mouse.move(5, 5);
  await sameAsDrawn({ x: 80, y: 0, width: 1160, height: 640 });
  await shot('extras-drawn');
  // Each line of the justified words ends at the same place in both.
  await tap('Type'); await page.keyboard.press('Control+a'); await tap('Clear formatting'); await saved();
  assert.ok((await blocksNow()).every((x) => !x.align && !x.indent && x.runs.every((r) => Object.keys(r).length === 1)));
});

await check('a right click on words opens our own menu', async () => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await newNote('Notebook');
  await tap('Type'); await type('Order brackets'); await saved();
  await page.keyboard.press('Control+Shift+ArrowLeft');
  const at = await page.evaluate(() => { const r = getSelection().getRangeAt(0).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  const open = () => page.mouse.click(...at, { button: 'right' });
  await open(); await shot('text-menu');
  await page.locator('.menu').getByRole('menuitemcheckbox', { name: 'Underline' }).click(); await saved();
  assert.deepEqual((await blocksNow())[0].runs, [{ text: 'Order ' }, { text: 'brackets', underline: true }]);
  await open(); await pick('Font size').click(); await pick('18').click(); await saved();
  assert.deepEqual((await blocksNow())[0].runs[1], { text: 'brackets', underline: true, size: 18 });
  await open(); await pick('Cut').click(); await saved();
  assert.deepEqual((await blocksNow())[0].runs, [{ text: 'Order ' }]);
  await open(); await pick('Paste').click(); await saved();
  assert.equal((await blocksNow())[0].runs.map((r) => r.text).join(''), 'Order brackets');
});

await check('words typed on plain paper stand on the lines once the page is ruled', async () => {
  await newNote('Notebook');
  await tap('Type'); await page.mouse.click(700, 45);
  await tap('Title'); await type('Hut'); await enter(); await tap('Heading'); await type('Hut'); await enter(); await type('Hut'); await saved();
  await more('Page setup');
  await page.getByRole('dialog').getByRole('button', { name: 'Standard', exact: true }).click();
  await page.getByRole('dialog').locator('button.main').click(); await settled();
  await shot('ruled-later');
  const { rows: r } = await marks({ x: 90, y: 0, width: 160, height: 500 });
  const feet = r.filter((v, i) => r[i + 1] !== v + 1), step = 64 * 0.809259 * 2;
  assert.equal(feet.length, 3, String(feet));
  for (const f of feet) { const under = Math.ceil(f / step) * step - f; assert.ok(under > 1 && under < 14, `${f} is ${under} above its line`); }
});

await check('titles and words stand on the printed lines', async () => {
  for (const [paper, x] of [['Ruled, narrow', 90], ['Margin, narrow', 192]]) {
  await page.goto(url);
  await tap('New'); await tap('Notebook');
  await page.getByRole('group', { name: 'Paper' }).getByRole('button', { name: paper }).click();
  await tap('Create'); await page.waitForSelector('.document'); await settled();
  await tap('Type'); await tap('Title'); await type('Hut'); await enter(); await tap('Heading'); await type('Hut'); await enter(); await type('Hut');
  await page.keyboard.press('Escape'); await settled();
  await shot('on-lines');
  const { rows: r } = await marks({ x, y: 0, width: 160, height: 500 });
  const feet = r.filter((v, i) => r[i + 1] !== v + 1), step = 56 * 0.809259 * 2;
  assert.equal(feet.length, 3, String(feet));
  for (const f of feet) { const under = Math.ceil(f / step) * step - f; assert.ok(under > 1 && under < 14, `${f} is ${under} above its line`); }
  }
});

await check('a finger double tap edits typed words, and a tap on a box ticks it', async () => {
  await newNote('Notebook');
  await tap('Type');
  await tap('Checkboxes');
  await type('Milk');
  await saved();
  const at = await page.evaluate(() => { const r = document.querySelector('.typing > div').getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2 }; });
  await usePen('A');
  await touch('touchStart', [at.x + 8, at.y, 0]); await touch('touchEnd');
  await saved();
  assert.deepEqual(await words(), [['checkbox', 'Milk', 'ticked']]);
  await shot('ticked');
  for (let i = 0; i < 2; i++) { await touch('touchStart', [at.x + 60, at.y, 0]); await touch('touchEnd'); }
  await page.waitForSelector('.typing');
  await page.keyboard.press('End'); await type(' and bread');
  await saved();
  assert.deepEqual(await words(), [['checkbox', 'Milk and bread', 'ticked']]);
});

const PAGE_TEXT = 'Roof quote due\n- call Weatherby[?]\nzebra crossing';
let asked = [], answer = { status: 200, json: { text: PAGE_TEXT, model: 'pretend' } };
async function reader() {
  await context.route('**/api/recognise', async (route) => { asked.push(route.request().postDataJSON()); await route.fulfill(answer); });
}

await check('handwriting: asks first, shows the words beside the ink, and only then keeps or adds them', async () => {
  await reader();
  await newNote('Notebook');
  await more('Convert to text');
  await page.getByText('There is no handwriting here to read.').waitFor();
  await usePen('A');
  await draw(300, 200); await draw(300, 260); await draw(300, 320);
  await penAway();
  const ink = (await onDisk()).shown;
  await more('Convert to text');
  await page.getByText('sent to Anthropic').waitFor();
  assert.equal(asked.length, 0);
  await tap('Cancel');
  await settled();
  assert.equal(asked.length, 0);
  await more('Convert to text');
  await tap('Go on');
  const area = page.getByRole('textbox', { name: 'What was read' });
  assert.equal(await area.inputValue(), PAGE_TEXT);
  assert.ok(asked[0].pictures.length === 1 && atob(asked[0].pictures[0]).startsWith('\xFF\xD8'));
  await page.getByText('1 word was unclear').waitFor();
  await shot('convert');
  await area.fill(PAGE_TEXT.replace('Weatherby[?]', 'Weatherly'));
  await tap('Keep for search');
  await settled();
  assert.equal((await onDisk()).shown, ink);
  assert.ok((await rows('pages')).some((p) => p.fields.reading?.v.text.includes('Weatherly')));
  await more('Convert to text');
  await tap('Add as typed text');
  await saved();
  assert.deepEqual(await words(), [['body', 'Roof quote due'], ['bullet', 'call Weatherby[?]'], ['body', 'zebra crossing']]);
  assert.equal((await onDisk()).shown, ink);
  await shot('converted');
  answer = { status: 402, json: { error: 'cap', cap: 5 } };
  await more('Convert to text');
  await page.getByText('spending cap').waitFor();
  answer = { status: 503, json: { error: 'reading-settings', missing: ['ANTHROPIC_API_KEY'] } };
  await more('Convert to text');
  await page.getByText('ANTHROPIC_API_KEY').waitFor();
  await page.goto(`${url}/#/settings`);
  await page.getByText('1 of 20 pages checked').waitFor();
});

await check('handwriting: circled ink can be replaced with its words, and undo brings the ink back', async () => {
  answer = { status: 200, json: { text: 'short note', model: 'pretend' } };
  await newNote('Notebook');
  await usePen('A');
  await draw(300, 200); await draw(300, 600);
  await penAway();
  const ink = (await onDisk()).shown;
  await tap('Lasso');
  await pen('mousePressed', 260, 150);
  for (const [x, y] of [[450, 150], [450, 260], [260, 260], [260, 155]]) await pen('mouseMoved', x, y);
  await pen('mouseReleased', 260, 150, 0);
  await tap('Convert to text');
  await tap('Replace the ink');
  await saved();
  assert.equal((await onDisk()).shown, ink - 1);
  assert.deepEqual(await words(), [['body', 'short note']]);
  await tap('Undo'); await settled();
  assert.equal((await onDisk()).shown, ink);
});

await check('tags, favourites and copies', async () => {
  await newNote();
  await tap('Type'); await type('Gutter leaks'); await saved();
  await page.goto(url);
  await page.waitForSelector('.tile');
  const hold = async (i) => { const b = await page.locator('.tile').nth(i).boundingBox(); await page.mouse.move(b.x + 40, b.y + 40); await page.mouse.down(); await page.waitForTimeout(650); await page.mouse.up(); };
  const title = await page.locator('.tile .name').first().textContent(), n = await page.locator('.tile').count();
  await hold(0);
  await shot('chosen');
  await tap('Tag');
  await page.getByRole('textbox', { name: 'New tag' }).fill('Roofing');
  await tap('Save');
  await settled();
  await hold(0); await tap('Favourite'); await settled();
  const menu = async (name) => { await tap('Menu'); await page.getByRole('dialog').getByRole('button', { name, exact: true }).click(); await settled(); };
  await menu('Favourites');
  assert.equal(await page.locator('.tile').count(), 1);
  await tap('Back');
  await menu('Tags');
  await shot('tags');
  await page.getByRole('button', { name: /Roofing/ }).click();
  await settled();
  assert.deepEqual(await page.locator('.tile .name').allTextContents(), [title]);
  await tap('Back'); await tap('Back'); await settled();
  await hold(0); await tap('Duplicate'); await settled();
  assert.equal(await page.locator('.tile').count(), n + 1);
  await page.locator('.tile', { hasText: `${title} copy` }).click();
  await page.waitForSelector('.document');
  await settled();
  assert.ok((await dark()) > 50);
  assert.equal((await rows('blocks')).filter((b) => b.versions[0].value?.runs[0]?.text === 'Gutter leaks').length, 2);
  await more('Tags');
  assert.equal(await page.getByRole('button', { name: 'Roofing' }).getAttribute('aria-pressed'), 'true');
  await tap('Cancel');
});

await check('search finds titles, tags, typed words and converted handwriting with no connection, and opens at the page', async () => {
  await newNote('Notebook');
  await tap('Next page').catch(() => tap('New page'));
  await settled();
  await tap('Type');
  await type('Café booking for Whānau dinner');
  await saved();
  await tap('Previous page'); await settled();
  await page.goto(url);
  await page.waitForSelector('.files');
  await context.setOffline(true);
  await tap('Search');
  const box = page.getByRole('searchbox');
  await box.fill('dinner cafe');
  assert.equal(await page.locator('.results .tile').count(), 1);
  await shot('search');
  const start = Date.now();
  await page.locator('.results .tile').click();
  await page.waitForSelector('.document');
  await settled();
  assert.ok(Date.now() - start < 2000);
  assert.equal(await page.locator('.count').textContent(), '2/2');
  await page.evaluate(() => { location.hash = '#/search'; });
  await box.waitFor();
  assert.equal(await box.inputValue(), 'dinner cafe');
  for (const [q, from] of [['weatherby', 'Handwriting'], ['roofing', 'Tags'], ['gutter leaks', 'Typed']]) {
    await box.fill(q);
    await page.locator('.results .tile', { hasText: from }).first().waitFor();
  }
  await box.fill('nothing like this');
  await page.getByText('Nothing found').waitFor();
  await context.setOffline(false);
});

await check('phone: typing opens with one tap, the tools fit, and a finger scrolls the page without typing', async () => {
  await context.close().catch(() => {});
  await launch(PHONE);
  await newNote();
  await tap('Type');
  await page.waitForSelector('.typing');
  assert.ok(await page.evaluate(() => document.activeElement.classList.contains('typing')));
  for (let i = 0; i < 30; i++) { await type(`Phone line ${i}`); await enter(); }
  await saved();
  for (const b of await page.locator('.tools button:visible').all()) {
    const box = await b.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 424.5 && box.height >= 48, JSON.stringify(box));
  }
  for (const b of await page.locator('.format button').all()) { const box = await b.boundingBox(); assert.ok(box.width >= 48 && box.height >= 48, JSON.stringify(box)); }
  await shot('phone-typing');
  // There is more than fits, so the bar slides under a finger.
  const bar = await page.locator('.format').boundingBox(), y = bar.y + 24;
  for (let i = 0; i < 4; i++) await fingers([[380, y, 40, y]]);
  await settled();
  const last = await page.getByRole('button', { name: 'Clear formatting' }).boundingBox();
  assert.ok(last.x + last.width <= 424.5, JSON.stringify(last));
  assert.ok(await page.evaluate(() => document.activeElement.classList.contains('typing')), 'still typing');
  for (let i = 0; i < 4; i++) await fingers([[40, y, 380, y]]);
  await settled();
  const size = await page.getByRole('button', { name: 'Font size', exact: true }).boundingBox();
  await touch('touchStart', [size.x + 20, size.y + 20, 0]); await touch('touchEnd');
  await page.waitForSelector('.menu'); await shot('phone-sizes');
  assert.ok(await page.evaluate(() => document.activeElement.classList.contains('typing')), 'the keyboard stays open');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.menu').count(), 0);
  // The keyboard takes half the screen.
  await page.setViewportSize({ width: 424, height: 500 });
  await settled();
  await shot('phone-keyboard');
  const seen = await page.evaluate(() => { const p = document.querySelector('.typing').lastElementChild.getBoundingClientRect(), s = document.querySelector('.stage').getBoundingClientRect(); return p.bottom <= s.bottom + 2; });
  assert.ok(seen, 'the line being typed is above the keyboard');
  const top = () => page.evaluate(() => document.querySelector('.typing').getBoundingClientRect().top);
  const before = await top();
  await fingers([[200, 150, 200, 300]]);
  await settled();
  assert.ok((await top()) > before + 80);
  const list = await words();
  assert.equal(list.length, 31);
  await page.setViewportSize({ width: 424, height: 924 });
  await tap('Type'); await settled();
  assert.equal(await page.locator('.typing').count(), 0);
  const ink = (await onDisk()).shown;
  await fingers([[60, 300, 300, 340]]);
  await settled();
  assert.equal((await onDisk()).shown, ink, 'no marks while the typing tool is chosen, only editing');
  await usePen('A');
  await tap('More');
  for (const name of ['Stop writing', 'Convert to text', 'Tags', 'Add to favourites']) await page.getByRole('dialog').getByRole('button', { name, exact: true }).waitFor();
  await shot('phone-more');
  await tap('Cancel');
  await context.close();
});
await context.close().catch(() => {});
finish('typing');
