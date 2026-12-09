import { beforeAll, describe, expect, it } from 'vitest';
import { decryptPii, encryptPii } from '../src/lib/piiCrypto';

describe('PII field encryption', () => {
  beforeAll(() => {
    process.env.PII_ENCRYPTION_KEY = 'test-pii-key-0123456789abcdef';
  });

  it('round-trips a CNIC without storing plaintext', () => {
    const stored = encryptPii('35202-8172910-3');
    expect(stored).toMatch(/^enc:v1:/);
    expect(stored).not.toContain('35202');
    expect(decryptPii(stored)).toBe('35202-8172910-3');
  });

  it('uses a fresh IV so equal values never produce equal ciphertext', () => {
    expect(encryptPii('LHR-DL-449102')).not.toBe(encryptPii('LHR-DL-449102'));
  });

  it('rejects tampered ciphertext', () => {
    const stored = encryptPii('12345') as string;
    const tampered = stored.slice(0, -2) + (stored.endsWith('AA') ? 'BB' : 'AA');
    expect(decryptPii(tampered)).toBeNull();
  });

  it('passes through legacy plaintext values and handles empty input', () => {
    expect(decryptPii('35202-8172910-3')).toBe('35202-8172910-3');
    expect(encryptPii('')).toBeNull();
    expect(decryptPii(null)).toBeNull();
  });
});
