/**
 * Server-only Node.js PBKDF2-SHA256 Password Hashing & Legacy Hash Migration
 * (Do NOT import from Edge middleware — use in Node.js Route Handlers only.)
 */

import crypto from 'crypto';

const PBKDF2_V2_ITERATIONS = 120000;
const LEGACY_SEED_SALT = 'safarpk_sec_v2_9f83b1c8e2d4a7f05b19e6c384d2a1f7';

function timingSafeEqualHex(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Hashes a password with a pure per-user 16-byte CSPRNG salt and 120,000 PBKDF2-SHA256 iterations.
 */
export function hashPasswordV2(plainPassword: string): string {
  if (!plainPassword || typeof plainPassword !== 'string') {
    throw new Error('Password must be a non-empty string.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.pbkdf2Sync(plainPassword, salt, PBKDF2_V2_ITERATIONS, 32, 'sha256');
  return `pbkdf2_sha256_v2$${PBKDF2_V2_ITERATIONS}$${salt}$${derived.toString('hex')}`;
}

/**
 * Verifies a password against `pbkdf2_sha256_v2` or legacy `pbkdf2_sha256` DB hashes.
 * Rejects plaintext and unsalted SHA-256 hashes.
 */
export function verifyPasswordServer(
  plainPassword: string,
  storedHash: string | null | undefined
): { valid: boolean; needsUpgrade: boolean } {
  if (!plainPassword || !storedHash || typeof storedHash !== 'string') {
    return { valid: false, needsUpgrade: false };
  }

  const parts = storedHash.split('$');
  if (parts.length !== 4) {
    return { valid: false, needsUpgrade: false };
  }

  const [scheme, iterStr, salt, expectedHex] = parts;
  const iterations = parseInt(iterStr, 10);
  if (!Number.isFinite(iterations) || iterations < 10000 || iterations > 1000000 || !salt || !expectedHex) {
    return { valid: false, needsUpgrade: false };
  }

  if (scheme === 'pbkdf2_sha256_v2') {
    const derived = crypto.pbkdf2Sync(plainPassword, salt, iterations, 32, 'sha256');
    return {
      valid: timingSafeEqualHex(derived.toString('hex'), expectedHex),
      needsUpgrade: false,
    };
  }

  if (scheme === 'pbkdf2_sha256') {
    // 1. Try pure per-user salt
    const pureDerived = crypto.pbkdf2Sync(plainPassword, salt, iterations, 32, 'sha256');
    if (timingSafeEqualHex(pureDerived.toString('hex'), expectedHex)) {
      return { valid: true, needsUpgrade: true };
    }

    // 2. Try configured LEGACY_VAULT_SALT or seeded deploy_real_accounts migration salt
    const legacyPepper = process.env.LEGACY_VAULT_SALT || LEGACY_SEED_SALT;
    const legacyDerived = crypto.pbkdf2Sync(plainPassword, salt + legacyPepper, iterations, 32, 'sha256');
    if (timingSafeEqualHex(legacyDerived.toString('hex'), expectedHex)) {
      return { valid: true, needsUpgrade: true };
    }
  }

  return { valid: false, needsUpgrade: false };
}
