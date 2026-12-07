import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { isManualPaymentMethodsInput, publicPaymentMethods } from '../src/lib/publicPaymentMethods';

const mocks = vi.hoisted(() => ({ sql: vi.fn(), session: vi.fn() }));
vi.mock('@/lib/db', () => ({ getNeonSqlClient: () => mocks.sql }));
vi.mock('@/lib/session', () => ({ getSessionFromRequest: mocks.session }));
import { GET, POST } from '../src/app/api/settings/route';

const legacySettings = {
  bankName: 'Bank',
  iban: 'PK00EXAMPLE',
  customMethods: [{ id: 'one', label: 'Wallet', accountNumber: '123', secretKey: 'nested-secret' }],
  onlineGateways: { jazzcashDirect: { secretKey: 'gateway-secret', enabled: true } },
  apiSecret: 'top-level-secret',
};

describe('payment settings boundaries', () => {
  beforeEach(() => {
    mocks.sql.mockReset();
    mocks.session.mockReset();
  });

  it('only exposes explicitly allowed receiving details, including nested fields', () => {
    const result = publicPaymentMethods(legacySettings);
    expect(result).toEqual({
      bankName: 'Bank',
      iban: 'PK00EXAMPLE',
      customMethods: [{ id: 'one', label: 'Wallet', accountNumber: '123' }],
    });
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(isManualPaymentMethodsInput(legacySettings)).toBe(false);
    expect(isManualPaymentMethodsInput({ bankName: 'Bank', customMethods: [{ id: 'one', isActive: true }] })).toBe(true);
    expect(isManualPaymentMethodsInput({ customMethods: [{ id: 'one', secretKey: 'bad' }] })).toBe(false);
  });

  it('redacts legacy credentials from the unauthenticated settings endpoint', async () => {
    mocks.sql.mockResolvedValueOnce([{ key: 'payment_methods', value: legacySettings }]);
    const response = await GET();
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(body.settings.paymentMethods).toEqual(publicPaymentMethods(legacySettings));
    expect(JSON.stringify(body)).not.toContain('gateway-secret');
    expect(JSON.stringify(body)).not.toContain('nested-secret');
  });

  it('rejects credentials without writing settings, and restricts writes to super admins', async () => {
    const request = (paymentMethods: unknown) => new NextRequest('http://localhost:3000/api/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ paymentMethods }),
    });
    mocks.session.mockResolvedValue({ id: 'c65ab936-5e23-4fd8-86f3-38a3ad6cc001', role: 'SUPER_ADMIN' });
    expect((await POST(request(legacySettings))).status).toBe(400);
    expect(mocks.sql).not.toHaveBeenCalled();
    mocks.session.mockResolvedValue({ id: 'c65ab936-5e23-4fd8-86f3-38a3ad6cc001', role: 'AGENT' });
    expect((await POST(request({ bankName: 'Bank' }))).status).toBe(403);
    expect(mocks.sql).not.toHaveBeenCalled();
  });

  it('saves manual receiving details without copying legacy gateway credentials into the request', async () => {
    mocks.session.mockResolvedValue({ id: 'c65ab936-5e23-4fd8-86f3-38a3ad6cc001', role: 'SUPER_ADMIN' });
    mocks.sql.mockResolvedValue([]);
    const response = await POST(new NextRequest('http://localhost:3000/api/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ paymentMethods: { bankName: 'Bank', iban: 'PK00EXAMPLE' } }),
    }));
    expect(response.status).toBe(200);
    expect(mocks.sql).toHaveBeenCalledTimes(1);
    const submitted = mocks.sql.mock.calls[0].slice(1);
    expect(submitted).toContain(JSON.stringify({ bankName: 'Bank', iban: 'PK00EXAMPLE' }));
    expect(JSON.stringify(submitted)).not.toContain('secret');
  });
});
