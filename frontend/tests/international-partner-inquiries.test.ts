import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ sql: vi.fn(), session: vi.fn() }));
vi.mock('@/lib/db', () => ({ getNeonSqlClient: () => mocks.sql }));
vi.mock('@/lib/session', () => ({ getSessionFromRequest: mocks.session }));

import { GET, POST, PATCH } from '../src/app/api/partner-inquiries/route';
import { submitPartnerInquiry, fetchPartnerInquiries, setPartnerInquiryStatus } from '../src/lib/partnerInquiries';

const id = 'c65ab936-5e23-4fd8-86f3-38a3ad6cc001';
const inquiry = {
  name: 'Test Partner', phone: '+49 12345678', email: 'owner@example.test',
  countryCode: 'DE', countryName: 'Germany', city: 'Potsdam',
  serviceType: 'Car Rental (Self-Drive)', fleetDetails: 'Two cars', notes: 'Airport service',
};
const admin = { id, role: 'SUPER_ADMIN', name: 'Admin' };
const makeRequest = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new NextRequest('http://localhost:3000/api/partner-inquiries', {
    method, headers: { 'Content-Type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

describe('international partner inquiries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session.mockResolvedValue(null);
    mocks.sql.mockReset();
    (globalThis as any).__safarpkRateLimitMap = new Map();
    vi.unstubAllGlobals();
  });

  it('stores the actual location and details and exposes them only to a super admin', async () => {
    mocks.sql.mockResolvedValueOnce([{ id }]);
    const response = await POST(makeRequest('POST', inquiry));
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ success: true });
    expect(mocks.sql.mock.calls[0].slice(1)).toEqual([
      inquiry.name, inquiry.phone, inquiry.email, 'DE', 'Germany', 'Potsdam',
      inquiry.serviceType, inquiry.fleetDetails, inquiry.notes,
    ]);

    expect((await GET(makeRequest('GET'))).status).toBe(401);
    mocks.session.mockResolvedValue({ ...admin, role: 'AGENT' });
    expect((await GET(makeRequest('GET'))).status).toBe(403);
    mocks.session.mockResolvedValue(admin);
    const row = { ...inquiry, id, status: 'NEW', createdAt: '2026-01-01' };
    mocks.sql.mockResolvedValueOnce([row]);
    const adminResponse = await GET(makeRequest('GET'));
    expect(adminResponse.headers.get('cache-control')).toContain('no-store');
    expect((await adminResponse.json()).inquiries).toEqual([row]);
  });

  it('rejects invalid data, cross-origin submissions, and excess requests', async () => {
    expect((await POST(makeRequest('POST', { ...inquiry, city: '  ' }))).status).toBe(400);
    expect((await POST(makeRequest('POST', { ...inquiry, email: 'bad' }))).status).toBe(400);
    expect((await POST(makeRequest('POST', { ...inquiry, city: 'x'.repeat(101) }))).status).toBe(400);
    expect((await POST(makeRequest('POST', { ...inquiry, city: {} }))).status).toBe(400);
    expect((await POST(makeRequest('POST', inquiry, { origin: 'https://evil.example' }))).status).toBe(403);
    (globalThis as any).__safarpkRateLimitMap = new Map();
    mocks.sql.mockResolvedValue([{ id }]);
    for (let i = 0; i < 10; i++) expect((await POST(makeRequest('POST', inquiry))).status).toBe(201);
    expect((await POST(makeRequest('POST', inquiry))).status).toBe(429);
  });

  it('surfaces database failure and protects status updates', async () => {
    mocks.sql.mockRejectedValueOnce(new Error('database unavailable'));
    expect((await POST(makeRequest('POST', inquiry))).status).toBe(500);
    expect((await PATCH(makeRequest('PATCH', { id, status: 'CONTACTED' }))).status).toBe(401);
    mocks.session.mockResolvedValue({ ...admin, role: 'AGENT' });
    expect((await PATCH(makeRequest('PATCH', { id, status: 'CONTACTED' }))).status).toBe(403);
    mocks.session.mockResolvedValue(admin);
    expect((await PATCH(makeRequest('PATCH', { id, status: 'ONBOARDED' }))).status).toBe(400);
    mocks.sql.mockResolvedValueOnce([{ id }]);
    expect((await PATCH(makeRequest('PATCH', { id, status: 'PARTNERED' }))).status).toBe(200);
    expect(mocks.sql.mock.calls.at(-1)?.slice(1)).toEqual(['PARTNERED', id]);
  });

  it('client waits for server success, propagates errors, and reads and updates the admin list', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: false, error: 'Please retry' }), { status: 500 }))
      .mockRejectedValueOnce(new Error('Network failed'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true, inquiries: [{ ...inquiry, id }] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true })));
    vi.stubGlobal('fetch', fetchMock);
    await expect(submitPartnerInquiry(inquiry)).rejects.toThrow('Please retry');
    await expect(submitPartnerInquiry(inquiry)).rejects.toThrow('Network failed');
    await expect(submitPartnerInquiry(inquiry)).resolves.toBeUndefined();
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).city).toBe('Potsdam');
    expect((await fetchPartnerInquiries())[0].id).toBe(id);
    await setPartnerInquiryStatus(id, 'CONTACTED');
    expect(JSON.parse(fetchMock.mock.calls[4][1].body)).toEqual({ id, status: 'CONTACTED' });
    expect(localStorage.length).toBe(0);
  });
});
