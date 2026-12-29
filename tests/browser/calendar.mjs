// The calendar, against a pretend Google. It says nothing about the real one.
// Run after `npm run build`. Needs Playwright available to Node.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { FakeCalendar } from '../fakeCalendar.ts';
import { FakeDrive } from '../fakeDrive.ts';
import { check, chromium, PHONE, server, shots, url } from './harness.mjs';

process.env.TZ = 'Pacific/Auckland';
const ME = 'me@example.com', cloud = new FakeDrive(), google = new FakeCalendar();
const time = (day, from, to) => ({ start: { dateTime: new Date(`${day}T${from}:00`).toISOString(), timeZone: 'Pacific/Auckland' }, end: { dateTime: new Date(`${day}T${to}:00`).toISOString(), timeZone: 'Pacific/Auckland' } });
const guests = [{ email: ME, self: true, displayName: 'Me' }, { email: 'aroha@example.com', displayName: 'Aroha Example' }, { email: 'sam@example.com' }];
google.calendars.push({ id: 'hols', summary: 'Holidays', selected: true, backgroundColor: '#a33b2e', accessRole: 'reader' });
google.put(ME, { id: 'site', summary: 'Site meeting', location: 'Hall, Tāmaki', attendees: guests, description: '<b>Welcome</b><br><ul><li>Budget</li><li>Drainage</li></ul><img src="https://evil.example/x.png" onerror="window.hacked=1">', ...time('2026-12-28', '09:00', '10:00') });
google.put(ME, { id: 'call', summary: 'Phone call', ...time('2026-12-28', '09:30', '10:30') });
google.put(ME, { id: 'week', summary: 'Weekly catch-up', weeks: 4, attendees: guests, ...time('2026-12-29', '13:00', '14:00') });
google.put('hols', { id: 'boxing', summary: 'Boxing Day observed', start: { date: '2026-12-28' }, end: { date: '2026-12-29' } });

const browser = await chromium.launch(), errors = [];
let online = true, lose = false;
async function device(extra) {
  const context = await browser.newContext({ viewport: { width: 1368, height: 912 }, deviceScaleFactor: 2, hasTouch: true, timezoneId: 'Pacific/Auckland', locale: 'en-NZ', ...extra });
  context.setDefaultTimeout(8000);
  let signedIn = false;
  await context.route('https://www.googleapis.com/**', async (route) => {
    if (!online) return route.abort();
    const r = route.request();
    const cors = { 'access-control-allow-origin': url, 'access-control-expose-headers': 'location', 'access-control-allow-headers': '*, authorization', 'access-control-allow-methods': '*, PATCH, PUT, DELETE' };
    if (r.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
    const asked = { method: r.method(), url: r.url(), headers: await r.allHeaders(), body: new Uint8Array(r.postDataBuffer() ?? []) };
    const reply = new URL(r.url()).pathname.startsWith('/calendar/') ? google.answer(asked) : cloud.answer(asked);
    if (lose && r.method() === 'PATCH') return route.abort();
    await route.fulfill({ status: reply.status, headers: { ...reply.headers, ...cors }, body: typeof reply.body === 'string' ? reply.body : Buffer.from(reply.body ?? []) });
  });
  await context.route('**/api/token', (route) => (!online ? route.abort() : signedIn
    ? route.fulfill({ json: { accessToken: 'access', expiresIn: 3600, since: 0 } }) : route.fulfill({ status: 401, json: { error: 'signed-out' } })));
  await context.route('**/api/auth-start', (route) => { signedIn = true; return route.fulfill({ status: 302, headers: { location: '/#/settings?signedin=1' } }); });
  await context.route('**/api/disconnect', (route) => { signedIn = false; return route.fulfill({ json: { revoked: true } }); });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date('2026-12-28T08:00:00'));
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  const d = {
    page, tap: (name) => page.getByRole('button', { name, exact: true }).click(),
    dialog: page.getByRole('dialog'),
    event: (name, i = 0) => page.locator('.event', { hasText: name }).nth(i),
    async go(route) { await page.evaluate((r) => { location.hash = `#/${r}`; }, route); await page.waitForTimeout(150); },
    async view(name) { await page.locator('.calendar footer').getByRole('button', { name: /^(Day|Week|Agenda)$/ }).click(); await d.dialog.getByRole('button', { name, exact: true }).click(); },
    wake: () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))),
    shot: async (name) => { if (shots) await page.screenshot({ path: join(shots, `calendar-${name}.png`) }); },
    pages: () => page.evaluate(() => new Promise((r) => { const q = indexedDB.open('plainpage'); q.onsuccess = () => { const s = q.result.transaction('pages').objectStore('pages').getAll(); s.onsuccess = () => { q.result.close(); r(s.result.map((p) => ({ item: p.fields.item.v, event: p.fields.event?.v, heading: p.fields.heading?.v }))); }; }; })),
  };
  await page.goto(url);
  await page.locator('.files').waitFor();
  return d;
}
async function connect(d) { await d.go('settings'); await d.tap('Connect Google'); await d.page.getByText('Synced just now.').waitFor(); }
async function until(what, test) {
  for (let i = 0; i < 80; i++) { if (await test()) return; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(`Never happened: ${what}`);
}
const a = await device();

await check('before connecting, the calendar says what to do, and there is no strip', async () => {
  assert.equal(await a.page.locator('.today').isVisible(), false);
  await a.tap('Menu'); await a.dialog.getByRole('button', { name: 'Calendar' }).click();
  await a.page.getByText('Connect Google in Settings').waitFor();
  await connect(a);
});

await check('the strip shows the next event only; day and week show everything', async () => {
  await a.go('');
  await a.page.locator('.today').getByText('Site meeting').waitFor();
  assert.equal(await a.page.locator('.today .name').count(), 1);
  await a.shot('strip');
  await a.go('calendar');
  for (const n of ['Site meeting', 'Phone call', 'Boxing Day observed']) await a.event(n).waitFor();
  const [x, y] = [await a.event('Site meeting').boundingBox(), await a.event('Phone call').boundingBox()];
  assert.ok(x.x + x.width <= y.x + 1, 'overlapping events sit side by side');
  await a.shot('day');
  await a.view('Week');
  await a.event('Weekly catch-up').waitFor();
  assert.equal(await a.page.locator('.column').count(), 7);
  await a.shot('week');
  await a.view('Day');
});

await check('details show the agenda as plain words, and nothing in it runs', async () => {
  await a.event('Site meeting').click();
  await a.dialog.getByText('- Drainage').waitFor();
  await a.dialog.getByText('Me, Aroha Example, sam@example.com').waitFor();
  assert.equal(await a.page.evaluate(() => window.hacked), undefined);
  await a.shot('details');
});

await check('make a note: title, date, people and agenda are on the page; Google is told, guests are not', async () => {
  await a.tap('Make note');
  await a.page.waitForSelector('.document');
  await a.page.waitForTimeout(400);
  await a.shot('note');
  const [p] = (await a.pages()).filter((q) => q.event);
  assert.equal(p.event.id, 'site');
  const words = p.heading.lines.map((l) => l.text).join('\n');
  for (const w of ['Site meeting', '28 December 2026', 'Hall, Tāmaki', 'Aroha Example', 'Welcome', '- Budget']) assert.ok(words.includes(w), w);
  await until('marked in Google', () => google.find(ME, 'site').extendedProperties?.private?.plainpageNote === p.item);
  await a.tap('More'); await a.dialog.getByRole('button', { name: 'Event', exact: true }).click();
  await a.dialog.getByText('Aroha Example').waitFor();
  assert.equal(await a.dialog.getByRole('button', { name: /note$/ }).filter({ hasText: /Open|Make/ }).count(), 0);
  await a.tap('Close');
  await a.go('calendar');
  await a.event('Site meeting').click();
  await a.tap('Open note');
  await a.page.waitForSelector('.document');
  assert.equal((await a.pages()).filter((q) => q.event).length, 1);
});

await check('a repeating event keeps one notebook, with a page for each date', async () => {
  for (const day of ['2026-12-29', '2027-01-05']) {
    await a.go(`calendar/${day}`);
    await a.event('Weekly catch-up').click();
    await a.tap('Make note');
    await a.page.waitForSelector('.document');
    await a.page.waitForTimeout(200);
  }
  const series = (await a.pages()).filter((p) => p.event?.series === 'week');
  assert.equal(series.length, 2);
  assert.equal(new Set(series.map((p) => p.item)).size, 1);
  assert.equal(await a.page.locator('.count').textContent(), '2/2');
});

await check('an edit asks about guests, and closing that question saves nothing', async () => {
  await a.go('calendar/2026-12-28');
  await a.event('Site meeting').click(); await a.tap('Edit');
  await a.shot('edit');
  await a.dialog.getByLabel('Title').fill('Site walk');
  await a.tap('Save');
  await a.page.getByText('2 people invited. Email them').waitFor();
  await a.shot('guests');
  await a.page.keyboard.press('Escape');
  await a.page.waitForTimeout(200);
  assert.equal(google.find(ME, 'site').summary, 'Site meeting');
  await a.tap('Save'); await a.tap('Save without emailing');
  await a.event('Site walk').waitFor();
  assert.equal(google.find(ME, 'site').summary, 'Site walk');
  assert.deepEqual(google.emails, []);
});

await check('Google changed first: Google wins, and the app says what was not saved', async () => {
  await a.event('Site walk').click(); await a.tap('Edit');
  google.change(ME, 'site', { summary: 'From Google' });
  await a.dialog.getByLabel('Place').fill('My place');
  await a.tap('Save'); await a.tap('Save and email them');
  await a.page.getByText('Not saved: place "My place".').waitFor();
  await a.shot('changed');
  await a.tap('OK');
  await a.event('From Google').waitFor();
  assert.equal(google.find(ME, 'site').location, 'Hall, Tāmaki');
  assert.deepEqual(google.emails, []);
});

await check('a lost answer keeps what was typed; saving again neither asks nor emails twice', async () => {
  await a.event('From Google').click(); await a.tap('Edit');
  await a.dialog.getByLabel('Title').fill('Final');
  lose = true;
  await a.tap('Save'); await a.tap('Save and email them');
  await a.page.getByText('What you typed is still here').waitFor();
  lose = false;
  await a.tap('Save');
  await a.event('Final').waitFor();
  assert.equal(await a.dialog.count(), 0);
  assert.deepEqual(google.emails, ['aroha@example.com', 'sam@example.com']);
  google.emails.length = 0;
});

await check('repeating: this event, or all events', async () => {
  await a.go('calendar/2026-12-29');
  await a.event('Weekly catch-up').click(); await a.tap('Edit');
  await a.dialog.getByLabel('Title').fill('Fortnightly');
  await a.tap('Save'); await a.tap('This event'); await a.tap('Save without emailing');
  await a.event('Fortnightly').waitFor();
  assert.equal(google.find(ME, 'week_1').summary, 'Weekly catch-up');
  await a.go('calendar/2027-01-05');
  await a.event('Weekly catch-up').click(); await a.tap('Edit');
  await a.dialog.getByLabel('Starts at').fill('14:30');
  assert.equal(await a.dialog.getByLabel('Ends at').inputValue(), '15:30');
  await a.tap('Save'); await a.tap('All events'); await a.tap('Save without emailing');
  await until('moved', () => google.find(ME, 'week_3').start.dateTime === new Date('2027-01-19T14:30').toISOString());
  assert.deepEqual(google.emails, []);
});

await check('a new event, by tapping the day; the end cannot come before the start', async () => {
  await a.go('calendar/2026-12-30');
  await until('one day', async () => (await a.page.locator('.column').count()) === 1);
  const box = await a.page.locator('.column').boundingBox();
  await a.page.mouse.click(box.x + 200, box.y + 11 * 48 + 10);
  assert.equal(await a.dialog.getByLabel('Starts at').inputValue(), '11:00');
  await a.dialog.getByLabel('Title').fill('Lunch');
  await a.dialog.getByLabel('Ends at').fill('10:00');
  await a.tap('Save');
  await a.page.getByText('It ends before it starts.').waitFor();
  await a.dialog.getByLabel('Ends at').fill('12:15');
  await a.tap('Save');
  await a.event('Lunch').waitFor();
  assert.equal(google.all(ME).filter((e) => e.summary === 'Lunch').length, 1);
});

await check('attach a PDF of the note, warned about guests first, emailing nobody', async () => {
  await a.go('calendar/2026-12-28');
  await a.event('Final').click(); await a.tap('Attach note');
  await a.page.getByText('2 people invited may see its name').waitFor();
  await a.tap('Attach PDF');
  await a.page.getByText('Attached to the event.').waitFor();
  const [file] = google.find(ME, 'site').attachments;
  assert.equal(file.mimeType, 'application/pdf');
  assert.equal(cloud.live('export').length, 1);
  assert.ok(file.fileUrl.includes(cloud.live('export')[0].id));
  assert.deepEqual(google.emails, []);
  await a.tap('Close');
});

const held = (id) => { const e = google.find(ME, id), at = (w) => new Date(w.dateTime).toTimeString().slice(0, 5); return `${new Date(e.start.dateTime).toDateString()} ${at(e.start)}-${at(e.end)}`; };
/** Drags with a mouse, by so many pixels. */
async function pull(d, where, dx, dy) {
  const [x, y] = where;
  await d.page.mouse.move(x, y); await d.page.mouse.down();
  for (let i = 1; i <= 8; i++) await d.page.mouse.move(x + (dx * i) / 8, y + (dy * i) / 8);
  return () => d.page.mouse.up();
}
/** Where to take hold of an event, once the screen has stopped scrolling to its hour. */
async function spot(d, name, part = 0.5) {
  let b, was;
  await until(`${name} in view`, async () => { was = b; b = await d.event(name).boundingBox({ timeout: 1000 }).catch(() => null); await d.page.waitForTimeout(40); return b && was && b.y === was.y; });
  return [b.x + 60, b.y + b.height * part];
}

await check('dragging moves and stretches an event, with a way back, and a click still opens it', async () => {
  google.put(ME, { id: 'dragme', summary: 'Drag me', ...time('2026-12-31', '09:00', '10:00') });
  await a.go('calendar/2026-12-31'); await a.wake(); await a.event('Drag me').waitFor();
  let drop = await pull(a, await spot(a, 'Drag me'), 0, 72);
  await a.shot('dragging');
  await drop();
  await until('moved', () => held('dragme') === 'Thu Dec 31 2026 10:30-11:30');
  await a.page.getByText('is now Thu').waitFor();
  assert.equal(await a.dialog.count(), 0);
  await a.shot('moved');
  drop = await pull(a, await spot(a, 'Drag me', 0.97), 0, 36); await drop();
  await until('stretched', () => held('dragme') === 'Thu Dec 31 2026 10:30-12:15');
  await a.tap('Undo');
  await until('undone', () => held('dragme') === 'Thu Dec 31 2026 10:30-11:30');
  drop = await pull(a, await spot(a, 'Drag me', 0.03), 0, -24); await drop();
  await until('stretched up', () => held('dragme') === 'Thu Dec 31 2026 10:00-11:30');
  // Escape drops it where it was.
  drop = await pull(a, await spot(a, 'Drag me'), 0, 96); await a.page.keyboard.press('Escape'); await drop();
  await a.page.waitForTimeout(150);
  assert.equal(held('dragme'), 'Thu Dec 31 2026 10:00-11:30');
  assert.equal(await a.dialog.count(), 0);
  await a.page.waitForTimeout(350);
  await a.event('Drag me').click(); await a.dialog.getByText('Drag me').waitFor(); await a.tap('Close');
  // To another day.
  await a.view('Week');
  await until('the week', async () => (await a.page.locator('.column').count()) === 7);
  const wide = (await a.page.locator('.column').first().boundingBox()).width;
  drop = await pull(a, await spot(a, 'Drag me'), wide, 0); await drop();
  await until('another day', () => held('dragme') === 'Fri Jan 01 2027 10:00-11:30');
  await a.page.getByText('is now Fri').waitFor();
  await a.page.keyboard.press('Control+z');
  await until('back', () => held('dragme') === 'Thu Dec 31 2026 10:00-11:30');
  await a.view('Day');
});

await check('dragging over empty time makes an event that long; guests and repeats are asked about first', async () => {
  await until('one day', async () => (await a.page.locator('.column').count()) === 1);
  const box = await a.page.locator('.column').boundingBox();
  const drop = await pull(a, [box.x + 300, box.y + 13 * 48 + 2], 0, 90); await a.shot('drawing'); await drop();
  await a.dialog.getByLabel('Title').waitFor();
  assert.deepEqual([await a.dialog.getByLabel('Starts at').inputValue(), await a.dialog.getByLabel('Ends at').inputValue()], ['13:00', '15:00']);
  await a.dialog.getByLabel('Title').fill('Drawn'); await a.dialog.getByRole('button', { name: 'Basil' }).click();
  await a.shot('form-colour');
  await a.tap('Save'); await a.event('Drawn').waitFor();
  assert.equal(google.all(ME).find((e) => e.summary === 'Drawn').colorId, '10');
  await a.go('calendar/2026-12-28');
  const was = held('site');
  const let2 = await pull(a, await spot(a, 'Final'), 0, 48); await let2();
  await a.page.getByText('2 people invited. Email them').waitFor();
  await a.tap('Cancel'); await a.page.waitForTimeout(150);
  assert.equal(held('site'), was);
  assert.equal(await a.page.locator('.ghost, .leaving').count(), 0);
});

await check('a right click has a menu for events and for empty time, with colours', async () => {
  await a.event('Final').click({ button: 'right' });
  await a.shot('menu');
  await a.page.getByRole('menuitemcheckbox', { name: 'Tomato' }).click();
  await until('coloured', () => google.find(ME, 'site').colorId === '11');
  await until('shown', async () => (await a.event('Final').evaluate((e) => getComputedStyle(e).borderLeftColor)) === 'rgb(213, 0, 0)');
  assert.deepEqual(google.emails, []);
  await a.tap('Undo');
  await until('plain again', () => (google.find(ME, 'site').colorId ?? null) === null);
  await a.event('Boxing Day observed').click({ button: 'right' });
  assert.deepEqual(await a.page.getByRole('menuitem').allTextContents(), ['Details', 'Note']);
  await a.page.keyboard.press('Escape');
  await until('one day', async () => (await a.page.locator('.column').count()) === 1);
  const box = await a.page.locator('.column').boundingBox();
  await a.page.mouse.click(box.x + 300, box.y + 14 * 48 + 30, { button: 'right' });
  await a.shot('menu-empty');
  await a.page.getByRole('menuitem', { name: 'New event at 14:30' }).click();
  assert.equal(await a.dialog.getByLabel('Starts at').inputValue(), '14:30');
  await a.tap('Cancel');
  await a.go('calendar/2026-12-31');
  await a.event('Drag me').click({ button: 'right' }); await a.page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await until('two', async () => (await a.page.locator('.event', { hasText: 'Drag me' }).count()) === 2);
  await a.event('Drag me').first().click({ button: 'right' }); await a.page.getByRole('menuitem', { name: 'Delete' }).click(); await a.tap('Delete event');
  await until('one', async () => (await a.page.locator('.event', { hasText: 'Drag me' }).count()) === 1);
});

await check('delete asks first, can be backed out of, and keeps the note', async () => {
  await a.go('calendar/2026-12-30');
  await a.event('Lunch').click(); await a.tap('Delete');
  await a.shot('delete');
  await a.tap('Cancel');
  assert.notEqual(google.all(ME).find((e) => e.summary === 'Lunch').status, 'cancelled');
  await a.event('Lunch').click(); await a.tap('Delete'); await a.tap('Delete event');
  await until('gone', async () => (await a.event('Lunch').count()) === 0);
  assert.equal(google.all(ME).find((e) => e.summary === 'Lunch').status, 'cancelled');
  await a.go('calendar/2027-01-05');
  await a.event('Weekly catch-up').click(); await a.shot('actions'); await a.tap('Delete');
  await a.tap('All events, past ones too');
  await a.page.getByText('Its note is kept. 2 people invited.').waitFor();
  await a.tap('Delete without emailing');
  await until('gone', async () => (await a.event('Weekly catch-up').count()) === 0);
  await a.go('calendar/2026-12-29');
  await a.page.waitForTimeout(200);
  assert.equal(await a.page.locator('.event').filter({ hasText: /Fortnightly|Weekly/ }).count(), 0);
  assert.deepEqual(google.emails, []);
  assert.equal((await a.pages()).filter((p) => p.event?.series === 'week').length, 2);
  await a.go('calendar/2026-12-28');
});

await check('a read-only calendar offers no Edit, and a calendar can be hidden', async () => {
  await a.event('Boxing Day observed').click();
  assert.equal(await a.dialog.getByRole('button', { name: /Edit|Delete/ }).count(), 0);
  await a.tap('Close');
  await a.tap('Calendars');
  await a.dialog.getByText('Holidays').click();
  await a.tap('Done');
  await until('hidden', async () => (await a.event('Boxing Day observed').count()) === 0);
});

await check('phone: agenda first, the same note opens there, and offline still shows it', async () => {
  const b = await device(PHONE);
  await connect(b);
  await b.go('calendar');
  await b.event('Final').waitFor();
  await b.shot('phone-agenda');
  const wide = await b.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(wide <= 0, 'nothing runs off the side');
  await b.event('Final').click();
  await b.shot('phone-details');
  await b.tap('Open note');
  await b.page.waitForSelector('.document');
  await b.page.waitForTimeout(400);
  await b.shot('phone-note');
  await b.go('calendar');
  await b.event('Final').click(); await b.tap('Edit');
  await b.shot('phone-edit');
  await b.tap('Cancel');
  online = false;
  await b.wake();
  await b.page.getByText('Offline. Showing your calendar as it was at').waitFor();
  await b.event('Final').waitFor();
  online = true;
});

await check('phone: a finger scrolls the day; held still first it moves an event, or opens the menu', async () => {
  const c = await device(PHONE);
  await connect(c);
  google.put(ME, { id: 'finger', summary: 'Finger', ...time('2026-12-28', '14:00', '15:00') });
  await c.go('calendar/2026-12-28'); await c.view('Day'); await c.wake(); await c.event('Finger').waitFor();
  await spot(c, 'Finger');
  await c.page.evaluate(() => { document.querySelector('.scroll').scrollTop = 6 * 48; });
  const cdp = await c.page.context().newCDPSession(c.page), touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const scrolled = () => c.page.evaluate(() => document.querySelector('.scroll').scrollTop);
  let [x, y] = await spot(c, 'Finger');
  const before = await scrolled();
  await touch('touchStart', x, y); for (let i = 1; i <= 8; i++) await touch('touchMove', x, y - i * 12); await touch('touchEnd');
  await c.page.waitForTimeout(500);
  assert.ok((await scrolled()) > before + 40, 'scrolls');
  assert.equal(held('finger'), 'Mon Dec 28 2026 14:00-15:00');
  [x, y] = await spot(c, 'Finger');
  await touch('touchStart', x, y); await c.page.waitForTimeout(550);
  const still = await scrolled();
  for (let i = 1; i <= 8; i++) await touch('touchMove', x, y + i * 6);
  assert.equal(await scrolled(), still);
  await touch('touchEnd');
  await until('moved by finger', () => held('finger') === 'Mon Dec 28 2026 15:00-16:00');
  await c.page.getByText('is now').waitFor();
  await c.shot('phone-moved');
  await c.page.waitForTimeout(350);
  [x, y] = await spot(c, 'Finger');
  await touch('touchStart', x, y); await c.page.waitForTimeout(550); await touch('touchEnd');
  await c.page.getByRole('menuitem', { name: 'Delete' }).waitFor();
  await c.shot('phone-menu');
  await c.page.keyboard.press('Escape');
});

await check('disconnecting takes the calendar off this device', async () => {
  await a.go('settings');
  await a.page.getByRole('button', { name: /^Disconnect/ }).first().click();
  const sure = a.dialog.getByRole('button', { name: /^Disconnect/ });
  if (await sure.count()) await sure.first().click();
  await a.page.waitForTimeout(500);
  await a.go('calendar');
  await a.page.getByText('Connect Google in Settings').waitFor();
  assert.equal(await a.page.locator('.event').count(), 0);
});

await browser.close();
server.closeAllConnections(); server.close();
assert.deepEqual(errors, []);
console.log('calendar checks passed');
