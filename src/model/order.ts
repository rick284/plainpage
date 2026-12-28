const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/**
 * A text key that sorts between two others, so one page can move without renumbering the rest.
 * `null` means the very start or the very end. Keys never end in '0', so there is always room.
 */
export function orderBetween(before: string | null, after: string | null): string {
  const low = before ?? '';
  if (after !== null && low >= after) throw new RangeError('Keys are out of order');
  let key = '';
  let open = after === null;
  for (let i = 0; ; i++) {
    const a = i < low.length ? DIGITS.indexOf(low[i]!) : 0;
    const b = open ? DIGITS.length : DIGITS.indexOf(after![i] ?? '0');
    if (b - a > 1) {
      // At the end of a list step by one, so a long notebook keeps short keys.
      const step = after === null && before !== null ? a + 1 : (a + b) >> 1;
      return key + DIGITS[step];
    }
    key += DIGITS[a];
    if (b - a === 1) open = true;
  }
}
