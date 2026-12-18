// ─── Stored tokens: what happens when one cannot be opened (npm test) ───

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

process.env.TOKEN_ENCRYPTION_KEY ??= '0'.repeat(64);

await import('./helpers/database.js');
const { ApiError } = await import('../middleware/error.js');
const { decryptToken, encryptToken } = await import('../lib/crypto.js');

const corrupt = (error: unknown) => {
  assert.ok(error instanceof ApiError, 'a named error, not a raw crypto failure');
  assert.equal(error.code, 'SHOPIFY_TOKEN_CORRUPT');
  assert.equal(error.statusCode, 500);
  // Nothing about the cipher, the key or the value reaches a client.
  assert.doesNotMatch(error.message, /authenticate|unsupported state|OpenSSL|0000/i);
  return true;
};

describe('decryptToken', () => {
  it('opens what encryptToken wrote', () => {
    assert.equal(decryptToken(encryptToken('shpat_abc')), 'shpat_abc');
  });

  it('refuses a shortened authentication tag instead of accepting it', () => {
    const [iv, tag, ciphertext] = encryptToken('shpat_abc').split(':') as [string, string, string];
    // GCM will verify a truncated tag if it is not told the length; a short tag is far easier to forge.
    assert.throws(() => decryptToken(`${iv}:${tag.slice(0, 8)}:${ciphertext}`), corrupt);
    assert.throws(() => decryptToken(`${iv}:${tag}00:${ciphertext}`), corrupt);
  });

  it('refuses an initialisation vector of the wrong length', () => {
    const [iv, tag, ciphertext] = encryptToken('shpat_abc').split(':') as [string, string, string];
    assert.throws(() => decryptToken(`${iv.slice(2)}:${tag}:${ciphertext}`), corrupt);
  });

  it('answers a tampered value, a malformed one and an empty one the same way', () => {
    const [iv, tag, ciphertext] = encryptToken('shpat_abc').split(':') as [string, string, string];
    const flip = (hex: string) => `${hex.slice(0, -1)}${hex.endsWith('0') ? '1' : '0'}`;
    assert.throws(() => decryptToken(`${iv}:${tag}:${flip(ciphertext)}`), corrupt);
    assert.throws(() => decryptToken(`${iv}:${flip(tag)}:${ciphertext}`), corrupt);
    assert.throws(() => decryptToken(`${flip(iv)}:${tag}:${ciphertext}`), corrupt);
    assert.throws(() => decryptToken('only-one-part'), corrupt);
    assert.throws(() => decryptToken(''), corrupt);
  });
});
