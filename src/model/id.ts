const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

let lastTime = -1;
let lastRandom: number[] = [];

/** ULID. Ids made in the same millisecond still sort in the order they were made. */
export function ulid(now = Date.now()): string {
  if (now <= lastTime) {
    now = lastTime;
    let i = lastRandom.length - 1;
    while (i >= 0 && lastRandom[i] === 31) lastRandom[i--] = 0;
    if (i >= 0) lastRandom[i] = lastRandom[i]! + 1;
  } else {
    lastTime = now;
    lastRandom = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b & 31);
  }
  return timeText(now) + lastRandom.map((v) => ALPHABET[v]).join('');
}

function timeText(now: number): string {
  let time = '';
  for (let i = 0, n = now; i < 10; i++, n = Math.floor(n / 32)) time = ALPHABET[n % 32] + time;
  return time;
}

/** An id carrying a past time. Unlike `ulid`, these do not sort in the order they were made. */
export const ulidAt = (time: number): string =>
  timeText(time) + Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => ALPHABET[b & 31]).join('');

/** The time an id was made, in milliseconds. */
export function ulidTime(id: string): number {
  let time = 0;
  for (const c of id.slice(0, 10)) time = time * 32 + Math.max(0, ALPHABET.indexOf(c));
  return time;
}
