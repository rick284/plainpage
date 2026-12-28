import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** AES-256-GCM. `context` ties a sealed value to its use, so it cannot be swapped for another. */
export function seal(key: Buffer, text: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

/** Returns null when the value was altered, or sealed with another key or context. */
export function open(key: Buffer, sealed: string, context: string): string | null {
  const bytes = Buffer.from(sealed, 'base64url');
  if (bytes.length < 28) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

const mac = (key: Buffer, text: string) => createHmac('sha256', key).update(text).digest();

export function sign(key: Buffer, text: string): string {
  return `${Buffer.from(text).toString('base64url')}.${mac(key, text).toString('base64url')}`;
}

export function unsign(key: Buffer, signed: string): string | null {
  const [body, tag, extra] = signed.split('.');
  if (!body || !tag || extra !== undefined) return null;
  const text = Buffer.from(body, 'base64url').toString('utf8');
  const given = Buffer.from(tag, 'base64url'), wanted = mac(key, text);
  return given.length === wanted.length && timingSafeEqual(given, wanted) ? text : null;
}
