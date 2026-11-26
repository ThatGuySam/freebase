import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { AppError } from '../errors/app-error.js';

export const MAX_PASSWORD_BYTES = 256;

const SALT_BYTES = 16;
const KEY_LENGTH_BYTES = 64;
const HASH_PREFIX = 'scrypt';
const HEX_PATTERN = /^[0-9a-f]+$/i;

function deriveScryptKey(
  plainText: string,
  salt: Buffer,
  keyLength: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(plainText, salt, keyLength, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(derivedKey);
    });
  });
}

function isValidHexBytes(value: string): boolean {
  return value.length > 0 && value.length % 2 === 0 && HEX_PATTERN.test(value);
}

export async function hashPassword(plainText: string): Promise<string> {
  if (Buffer.byteLength(plainText, 'utf8') > MAX_PASSWORD_BYTES) {
    throw new AppError('VALIDATION_ERROR', 'Password must not exceed 256 bytes');
  }
  const salt = randomBytes(SALT_BYTES);
  const derivedKey = await deriveScryptKey(plainText, salt, KEY_LENGTH_BYTES);
  return `${HASH_PREFIX}$${salt.toString('hex')}$${derivedKey.toString('hex')}`;
}

export async function verifyPassword(
  plainText: string,
  storedHash: string,
): Promise<boolean> {
  if (
    plainText.length === 0 ||
    Buffer.byteLength(plainText, 'utf8') > MAX_PASSWORD_BYTES
  ) {
    return false;
  }

  const parts = storedHash.split('$');
  if (parts.length !== 3) {
    return false;
  }

  const [prefix, saltHex, derivedHex] = parts;
  if (
    prefix !== HASH_PREFIX ||
    !saltHex ||
    !derivedHex ||
    !isValidHexBytes(saltHex) ||
    !isValidHexBytes(derivedHex)
  ) {
    return false;
  }

  const salt = Buffer.from(saltHex, 'hex');
  const expectedKey = Buffer.from(derivedHex, 'hex');
  if (salt.length === 0 || expectedKey.length === 0) {
    return false;
  }

  const actualKey = await deriveScryptKey(plainText, salt, expectedKey.length);

  if (actualKey.length !== expectedKey.length) {
    return false;
  }

  return timingSafeEqual(actualKey, expectedKey);
}
