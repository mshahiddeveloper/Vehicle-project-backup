import { describe, expect, it } from 'vitest';
import { extractSlip, matchPaymentToPrice } from '../src/lib/paymentSlipOcr';

describe('payment slip OCR parsing', () => {
  it('reads amount and transaction id from a wallet receipt', () => {
    const text = 'JazzCash\nAmount Sent: Rs. 4,500.00\nTransaction ID: TRX982144\nStatus: Successful';
    expect(extractSlip(text)).toEqual({ amountPkr: 4500, reference: 'TRX982144', referenceConfidence: 'HIGH' });
  });

  it('ignores balances and reads the transferred amount', () => {
    const text = 'Balance 120,000\nTransfer Amount PKR 2,500\nMobile 03001234567\nRef No: RAAST882910';
    const result = extractSlip(text);
    expect(result.amountPkr).toBe(2500);
    expect(result.reference).toBe('RAAST882910');
  });

  it('falls back to a mixed alphanumeric token with low confidence', () => {
    const text = 'Bank transfer successful\nTotal 1200\nK8J2M9QX7L';
    expect(extractSlip(text)).toEqual({ amountPkr: 1200, reference: 'K8J2M9QX7L', referenceConfidence: 'LOW' });
  });

  it('returns nulls for unreadable text', () => {
    expect(extractSlip('hello world')).toEqual({ amountPkr: null, reference: null, referenceConfidence: null });
  });
});

describe('payment vs package price', () => {
  it('marks exact payment as matched', () => {
    expect(matchPaymentToPrice(4500, 4500)).toEqual({ status: 'MATCHED', shortByPkr: 0 });
  });

  it('marks overpayment as over without a shortfall', () => {
    expect(matchPaymentToPrice(5000, 4500)).toEqual({ status: 'OVER', shortByPkr: 0 });
  });

  it('reports the shortfall when underpaid', () => {
    expect(matchPaymentToPrice(3000, 4500)).toEqual({ status: 'SHORT', shortByPkr: 1500 });
  });

  it('reports unreadable when no amount was found', () => {
    expect(matchPaymentToPrice(null, 4500)).toEqual({ status: 'UNREADABLE', shortByPkr: 0 });
  });
});
