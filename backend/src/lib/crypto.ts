import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';
import { ApiError } from '../middleware/error.js';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
/** GCM allows a shortened authentication tag unless told the length; a short one is far easier to forge. */
const AUTH_TAG_LENGTH = 16;

function requireKey(): Buffer {
  if (!env.tokenEncryptionKey) throw new ApiError(500, 'Shopify integration is not configured', 'SHOPIFY_NOT_CONFIGURED');
  const key = Buffer.from(env.tokenEncryptionKey, 'hex');
  if (key.length !== 32) throw new ApiError(500, 'TOKEN_ENCRYPTION_KEY must be a 32-byte hex string', 'SHOPIFY_NOT_CONFIGURED');
  return key;
}

/** Encrypts a Shopify access token for storage. Format: iv:authTag:ciphertext, all hex. */
export function encryptToken(plaintext: string): string {
  const key = requireKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${ciphertext.toString('hex')}`;
}

/** One answer for every way a stored token can fail to open, so none of them reaches a client as a raw OpenSSL message. */
const corrupt = () => new ApiError(
  500,
  'The saved Shopify connection could not be read. Reconnect the store to fix it.',
  'SHOPIFY_TOKEN_CORRUPT',
);

export function decryptToken(stored: string): string {
  const key = requireKey();
  const [ivHex, authTagHex, ciphertextHex] = stored.split(':');
  if (!ivHex || !authTagHex || !ciphertextHex) throw corrupt();
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  // Checked before the cipher is built: the tag length is part of what is being authenticated.
  if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) throw corrupt();
  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(Buffer.from(ciphertextHex, 'hex')), decipher.final()]);
    return plaintext.toString('utf8');
  } catch {
    // A value that was altered, or one written under a different TOKEN_ENCRYPTION_KEY. Nothing about the
    // value or the key goes into the error.
    throw corrupt();
  }
}
