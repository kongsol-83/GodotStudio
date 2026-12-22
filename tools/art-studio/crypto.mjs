import crypto from 'node:crypto';

export const KDF_ITERATIONS = 200_000;
export const SALT_BYTES = 16;
export const IV_BYTES = 12;
export const KEY_BYTES = 32;

export function createSalt() {
  return crypto.randomBytes(SALT_BYTES);
}

export function deriveKey(password, salt, iterations = KDF_ITERATIONS) {
  if (!password || typeof password !== 'string') {
    throw new Error('암호화 비밀번호(ART_STUDIO_PASSWORD)가 비어 있습니다');
  }
  return crypto.pbkdf2Sync(Buffer.from(password, 'utf8'), salt, iterations, KEY_BYTES, 'sha256');
}

// Output layout: [12-byte IV][ciphertext][16-byte GCM authTag] — matches Web Crypto AES-GCM directly
export function encryptBuffer(plainBuf, key) {
  const input = Buffer.isBuffer(plainBuf) ? plainBuf : Buffer.from(plainBuf);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(input), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, enc, tag]);
}

export function decryptBuffer(encBuf, key) {
  const input = Buffer.isBuffer(encBuf) ? encBuf : Buffer.from(encBuf);
  if (input.length < IV_BYTES + 16) {
    throw new Error('암호화된 데이터가 손상되었습니다');
  }
  const iv = input.subarray(0, IV_BYTES);
  const tag = input.subarray(input.length - 16);
  const ciphertext = input.subarray(IV_BYTES, input.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function timingSafePasswordEqual(expected, given) {
  const a = crypto.createHash('sha256').update(String(expected ?? ''), 'utf8').digest();
  const b = crypto.createHash('sha256').update(String(given ?? ''), 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

export function generateInitialPassword() {
  // Clean, human-typable high-entropy password (e.g. crow-7k3m-9p2x-4n8q)
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(12);
  let out = '';
  for (let i = 0; i < 12; i++) {
    if (i > 0 && i % 4 === 0) out += '-';
    out += alphabet[bytes[i] % alphabet.length];
  }
  return `art-${out}`;
}
