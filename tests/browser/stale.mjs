// Does random things to a page, and after each compares the screen with the same page drawn afresh. SEED and STEPS can be set.
import assert from 'node:assert/strict';
import { check, context, draw, finish, launch, page, pen, penAway, settled, shot, tap, url, usePen } from './harness.mjs';

let seed = Number(process.env.SEED ?? 1);
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647, n = (a, b) => a + random() * (b - a);
const picture = () => page.evaluate(() => { const c = document.querySelector('.paper'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; window.was = d; });
/** The box around what differs from the picture kept before. Rounding of soft edges is allowed for. */
const differs = () => page.evaluate(() => {
  const c = document.querySelector('.paper'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, w = window.was;
  let count = 0, x0 = 1e9, y0 = 1e9, x1 = 0, y1 = 0;
  for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - w[i]) > 40) { const x = (i / 4) % c.width, y = Math.floor(i / 4 / c.width); count++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return count > 12 ? { count, x0, y0, x1, y1 } : null;
});
await launch();

await check('whatever is done to a page, the screen shows what a fresh drawing of it would', async () => {
  await page.goto(url); await tap('New'); await tap('Quick sheet'); await page.waitForSelector('.document'); await settled();
  const spot = () => [n(120, 1250), n(80, 830)];
  const drag = async (from, to, type = 'mouse') => {
    if (type === 'pen') { await pen('mousePressed', ...from); for (let k = 1; k <= 4; k++) await pen('mouseMoved', from[0] + ((to[0] - from[0]) * k) / 4, from[1] + ((to[1] - from[1]) * k) / 4); await pen('mouseReleased', ...to, 0); await penAway(); return; }
    await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(...to, { steps: 4 }); await page.mouse.up();
  };
  const lasso = async () => { await page.keyboard.press('Escape'); await tap('Lasso'); const [x, y] = spot(), w = n(100, 500), h = n(100, 400); await pen('mousePressed', x, y); for (const p of [[x + w, y], [x + w, y + h], [x, y + h], [x, y + 4]]) await pen('mouseMoved', ...p); await pen('mouseReleased', x, y, 0); await penAway(); };
  const key = (k) => () => page.keyboard.press(k);
  const actions = [
    ['line', async () => { await usePen(random() < 0.5 ? 'A' : 'B'); await drag(spot(), spot(), 'pen'); }], ['word', async () => { await usePen('A'); await draw(...spot(), n(40, 300)); await penAway(); }],
    ['lasso', lasso], ['lasso', lasso], ['all', key('Control+a')],
    ['front', key('Control+Shift+BracketRight')], ['back', key('Control+Shift+BracketLeft')], ['forward', key('Control+BracketRight')], ['backward', key('Control+BracketLeft')],
    ['above', key('Alt+BracketRight')], ['below', key('Alt+BracketLeft')], ['duplicate', key('Control+d')], ['delete', key('Delete')],
    ['undo', key('Control+z')], ['undo', key('Control+z')], ['redo', key('Control+y')], ['let go', key('Escape')],
    ['move', async () => { const b = await page.locator('.selection').boundingBox({ timeout: 100 }).catch(() => null); if (b) { const m = [Math.min(1300, Math.max(80, b.x + b.width / 2)), Math.min(850, Math.max(60, b.y + b.height / 2))]; await drag(m, [m[0] + n(-200, 200), m[1] + n(-200, 200)]); } }],
    ['rub', async () => { await tap('Eraser'); await drag(spot(), spot(), 'pen'); }],
    ['scroll', async () => { await page.mouse.move(700, 450); await page.mouse.wheel(0, n(-500, 500)); }], ['zoom', async () => { await page.mouse.move(...spot()); await page.keyboard.down('Control'); await page.mouse.wheel(0, n(-200, 200)); await page.keyboard.up('Control'); }],
  ];
  const did = [];
  for (let i = 0; i < Number(process.env.STEPS ?? 60); i++) {
    const [name, run] = i < 8 ? actions[i % 2] : actions[Math.floor(random() * actions.length)];
    await run(); did.push(name);
    await page.waitForTimeout(i % 5 === 0 ? 350 : 30);
    if (i % 3 !== 2) continue;
    await settled(); await page.waitForTimeout(250); await picture();
    // A change of size by one pixel and back draws every tile again.
    await page.evaluate(() => { const s = document.querySelector('.stage') ?? document.querySelector('.paper').parentElement; s.style.maxHeight = `${s.clientHeight - 1}px`; });
    await page.waitForTimeout(60);
    await page.evaluate(() => { const s = document.querySelector('.stage') ?? document.querySelector('.paper').parentElement; s.style.maxHeight = ''; });
    await page.waitForTimeout(120);
    const off = await differs();
    if (off) { await shot('stale'); assert.fail(`step ${i}, after ${did.slice(-8).join(', ')}: ${JSON.stringify(off)}`); }
  }
  console.log(`    ${did.length} steps`);
});
await context.close();
finish('stale screen');
