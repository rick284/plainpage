import { expect, test } from 'vitest';
import { kindOf, numbersText, pageNumbers, pageSize, photoSize } from '../src/files/bring';
import { driveName, shaOf, sizeText } from '../src/files/shelf';
import { followWords } from '../src/ink/follow';

test('page numbers are read as people write them, and nonsense is refused', () => {
  expect(pageNumbers('1-3, 7', 9)).toEqual([1, 2, 3, 7]);
  expect(numbersText([1, 2, 3, 7, 9, 10])).toBe('1-3, 7, 9-10');
  expect(numbersText([])).toBe('');
  expect(pageNumbers('7 1 – 2;7', 9)).toEqual([7, 1, 2]);
  for (const bad of ['', '0', '10', '3-1', 'a', '1-', '1..3', '1-99999999999']) expect(pageNumbers(bad, 9)).toBeNull();
});

test('a file is known by what is in it, and A4 stays A4', () => {
  const bytes = (s: string) => new TextEncoder().encode(s);
  expect(kindOf(bytes('%PDF-1.7'))).toBe('application/pdf');
  expect(kindOf(bytes(`${' '.repeat(900)}%PDF-1.7`))).toBe('application/pdf');
  expect(kindOf(bytes('PK'))).toBeNull();
  expect(kindOf(new Uint8Array([0xff, 0xd8, 0xff, 0xe1]))).toBe('image/jpeg');
  expect(kindOf(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe('image/png');
  expect(kindOf(bytes('RIFF....WEBPVP8 '))).toBe('image/webp');
  expect(kindOf(bytes('RIFF....WAVE'))).toBeNull();
  expect(kindOf(bytes('....ftypheic'))).toBe('image/heic');
  expect(kindOf(bytes('....ftypisom'))).toBeNull();
  expect(photoSize({ width: 4000, height: 3000 })).toEqual({ width: 2673, height: 2005 });
  expect(kindOf(bytes(''))).toBeNull();
  const { width, height } = pageSize({ width: 595.276, height: 841.89 });
  expect([Math.round(width / 9), Math.round(height / 9)]).toEqual([210, 297]);
});

test('files are named by fingerprint', async () => {
  const sha = await shaOf(new TextEncoder().encode('abc'));
  expect(sha).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const about = { sha256: sha, bytes: 3, origin: { kind: 'device', fetchedAt: 0 } } as const;
  expect(driveName({ ...about, mime: 'application/pdf', name: 'x' })).toBe(`${sha}.pdf`);
  expect(driveName({ ...about, mime: 'x/y', name: '../../a b.DWG' })).toBe(`${sha}.dwg`);
  expect(sizeText(100 * 1024 * 1024)).toBe('100 MB');
});

test('a highlighter line follows words only when it was drawn along them', () => {
  const words = [{ x: 100, y: 100, w: 300, h: 40 }, { x: 410, y: 100, w: 200, h: 40 }, { x: 100, y: 160, w: 500, h: 40 }];
  const line = (x0: number, y0: number, x1: number, y1: number) => Array.from({ length: 10 }, (_, i) => ({ x: x0 + ((x1 - x0) * i) / 9, y: y0 + ((y1 - y0) * i) / 9, pressure: 0.3, tiltX: 0, tiltY: 0, t: i * 10 }));
  const along = followWords(line(150, 112, 500, 130), words)!;
  expect(along.size).toBe(40);
  expect(new Set(along.points.map((p) => p.y))).toEqual(new Set([120]));
  // Its round ends stop where the pen did.
  expect(along.points[0]!.x - 20).toBeCloseTo(150);
  expect(along.points.at(-1)!.x + 20).toBeCloseTo(500);
  // Backwards, and past the end of the words.
  const back = followWords(line(700, 120, 300, 120), words)!;
  expect(back.points[0]!.x + 20).toBeCloseTo(610);
  expect(back.points.at(-1)!.x).toBeLessThan(back.points[0]!.x);
  expect(followWords(line(150, 300, 500, 300), words)).toBeNull();
  expect(followWords(line(150, 100, 200, 220), words)).toBeNull();
  expect(followWords(line(150, 120, 155, 120), words)).toBeNull();
  expect(followWords(line(560, 120, 1200, 120), words)).toBeNull();
});
