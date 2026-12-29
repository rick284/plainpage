import { randomBytes } from 'node:crypto';
import { expect, test } from 'vitest';
import { sign } from '../netlify/lib/secrets';
import { pickerPage } from '../netlify/lib/picker';
import type { Deps } from '../netlify/lib/auth';
import { officeOf, whyNot } from '../src/files/office';
import { GoogleError } from '../src/google/client';
import { joinPaper, LINES, PAPERS, splitPaper } from '../src/model/tools';
import { overPages } from '../src/text/pages';
import { draftsFrom } from '../src/text/blocks';

const key = randomBytes(32), now = Date.UTC(2026, 11, 29);
const deps = (more = {}) => ({ now: () => now, env: { GOOGLE_CLIENT_ID: '12345-abc.apps', GOOGLE_CLIENT_SECRET: 's3cret', OWNER_GOOGLE_SUB: 'me', TOKEN_KEY: key.toString('base64'), SESSION_KEY: key.toString('base64'), GOOGLE_PICKER_KEY: 'k</script>', ...more } }) as unknown as Deps;
const ask = (sub: string | null, d = deps()) => pickerPage(new Request('https://notes.example/api/picker', { headers: sub ? { cookie: `pp_session=${sign(key, JSON.stringify({ sid: 'a', sub, exp: now + 1000 }))}` } : {} }), d);

test('Google’s chooser is given only to the owner, in a page with rules of its own', async () => {
  const good = ask('me'), text = await good.text(), rules = good.headers.get('content-security-policy')!;
  expect(good.status).toBe(200);
  expect(text).toContain('"app":"12345"');
  expect(text).not.toContain('s3cret');
  expect(text).not.toContain('k</script>');
  expect(rules).toContain("frame-ancestors 'self'");
  expect(rules).not.toMatch(/script-src[^;]*unsafe/);
  const nonce = /nonce-([^']+)/.exec(rules)![1]!;
  expect(text.split(`nonce="${nonce}"`).length).toBe(4);
  for (const [sub, status] of [['someone', 401], [null, 401]] as const) {
    const r = ask(sub);
    expect(r.status).toBe(status);
    expect(await r.text()).not.toContain('12345');
  }
  const none = ask('me', deps({ GOOGLE_PICKER_KEY: '' }));
  expect(none.status).toBe(503);
  expect(await none.text()).toContain('picker-key');
});

test('Office files are known by name and by what is inside, both', () => {
  const zip = new Uint8Array([0x50, 0x4b, 3, 4]), old = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]);
  expect(officeOf(zip, 'A b.DOCX')?.what).toBe('Word');
  expect(officeOf(old, 'a.xls')?.what).toBe('Excel');
  for (const [bytes, name] of [[zip, 'a.zip'], [old, 'a.docx'], [zip, 'a.doc'], [new Uint8Array(), 'a.docx'], [zip, 'docx'], [zip, 'constructor']] as const) expect(officeOf(bytes, name)).toBeNull();
  expect(whyNot(new GoogleError('too-big'))).toContain('10 MB');
  expect(whyNot(new Error('x'))).toBeNull();
});

test('paper names come apart and go back together, and old ones are kept', () => {
  for (const [id] of PAPERS) { const { lines, margin } = splitPaper(id); expect(joinPaper(lines, margin)).toBe(id); expect(LINES.some(([l]) => l === lines)).toBe(true); }
  expect(joinPaper('grid', true)).toBe('margin-grid');
  expect(splitPaper('margin-plain')).toEqual({ lines: 'plain', margin: true });
  expect(joinPaper('meeting', true)).toBe('meeting');
});

test('long text goes over as many pages as it needs, in order, with nothing lost or past the foot', () => {
  const drafts = draftsFrom(Array.from({ length: 300 }, (_, i) => `Line ${i}`).join('\n'));
  drafts.splice(50, 0, { id: 'x', style: 'body', runs: [{ text: 'word '.repeat(4000) }] });
  const pages = overPages('item', { width: 1620, height: 2160, paper: 'ruled-wide' }, drafts);
  expect(pages.length).toBeGreaterThan(5);
  expect(pages.flatMap((p) => p.blocks.map((b) => b.runs[0]?.text))).toEqual(drafts.map((d) => d.runs[0]?.text.trimEnd() === '' ? undefined : d.runs[0]!.text));
  expect(pages.filter((p) => p.page.height > 2160).length).toBe(1);
  expect(pages.map((p) => p.page.order)).toEqual(pages.map((p) => p.page.order).toSorted());
  expect(overPages('item', { width: 1620, height: 2160 }, []).length).toBe(1);
});
