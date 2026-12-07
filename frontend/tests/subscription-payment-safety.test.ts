import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const readSource = (path: string) => readFileSync(resolve(__dirname, '..', path), 'utf8');

describe('subscription payment safety', () => {
  it('routes dashboard subscription requests to the server-backed payment page', () => {
    const source = readSource('src/components/SubscriptionPricingSection.tsx');
    expect(source).toContain("window.location.href = '/subscription'");
    expect(source).not.toContain('submitSubscriptionPayment(');
    expect(source).not.toContain("setShowPaymentModal(true)");
  });

  it('does not simulate receipt OCR or card payment confirmation', () => {
    const source = readSource('src/app/subscription/page.tsx');
    const billing = readSource('src/components/BillingHistoryManager.tsx');
    expect(source).not.toContain('Math.random()');
    expect(source).not.toContain('Auto-detected');
    expect(source).not.toContain("setPaymentMethod('card')");
    expect(source).toContain("status: isActive ? 'CONFIRMED' : 'PENDING'");
    expect(source).toContain("confirmedSubscription.status === 'ACTIVE'");
    expect(source).toContain("u.subscription?.status !== 'ACTIVE'");
    expect(source).toContain('Please wait for the payment slip upload to finish.');
    expect(billing).not.toContain('Math.random()');
    expect(billing).not.toContain('Instant Card payment confirmed');
    expect(billing).not.toContain('Auto-detected from slip');
  });
});
