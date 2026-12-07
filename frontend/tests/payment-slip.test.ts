import { describe, expect, it } from 'vitest';
import { getPaymentSlipError } from '../src/lib/paymentSlip';

describe('payment slip validation', () => {
  it.each(['image/jpeg', 'image/png', 'image/webp'])('accepts a valid %s slip at the size limit', (type) => {
    expect(getPaymentSlipError({ type, size: 5 * 1024 * 1024 })).toBeNull();
  });

  it.each([
    { type: 'image/png', size: 0 },
    { type: 'image/png', size: 5 * 1024 * 1024 + 1 },
    { type: 'image/gif', size: 100 },
    { type: '', size: 100 },
  ])('rejects invalid files: $type, $size bytes', (file) => {
    expect(getPaymentSlipError(file)).not.toBeNull();
  });
});
