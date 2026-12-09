import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { hashPasswordV2 } from '../src/lib/passwordServer';

const mocks = vi.hoisted(() => ({
  sql: vi.fn(),
  postBackendJson: vi.fn(),
  logAuditEvent: vi.fn(),
  ensureLegacyUserRow: vi.fn(async () => undefined),
}));

vi.mock('@/lib/legacyUserMirror', () => ({ ensureLegacyUserRow: mocks.ensureLegacyUserRow }));

vi.mock('@/lib/db', () => ({ getNeonSqlClient: () => mocks.sql }));
vi.mock('@/lib/backendApi', () => ({
  BackendApiError: class BackendApiError extends Error {
    constructor(message: string, readonly status: number) {
      super(message);
    }
  },
  postBackendJson: mocks.postBackendJson,
}));
vi.mock('@/lib/auditLogServer', () => ({ logAuditEvent: mocks.logAuditEvent }));

import { POST as register } from '../src/app/api/auth/register/route';
import { POST as login } from '../src/app/api/auth/login/route';
import { GET as me } from '../src/app/api/auth/me/route';

const prismaId = 'c65ab936-5e23-4fd8-86f3-38a3ad6cc001';
const legacyId = 'c65ab936-5e23-4fd8-86f3-38a3ad6cc002';
const phone = '923001234567';
const email = 'identity@example.test';
const newPassword = 'NewPassword123!';
const oldPassword = 'OldPassword123!';
const oldHash = hashPasswordV2(oldPassword);

function post(path: string, body: object) {
  return new NextRequest(`http://localhost:3000${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function registerCustomer() {
  return register(post('/api/auth/register', {
    name: 'Example User', phone, email, password: newPassword,
    role: 'CUSTOMER', city: 'Lahore',
  }));
}

describe('registration identity mismatch characterization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.sql.mockReset();
    mocks.logAuditEvent.mockResolvedValue(undefined);
    mocks.postBackendJson.mockResolvedValue({
      success: true,
      data: { user: { id: prismaId, phone, email } },
    });
  });

  it('creates a session for a Prisma-only ID and mirrors it into the legacy users table', async () => {
    mocks.sql.mockResolvedValueOnce([{ has_users: true, has_staff: true }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{
        id: prismaId, phone, email, user_type: 'CUSTOMER', account_status: 'APPROVED',
        country_code: 'PK', first_name: 'Example', last_name: 'User', city: 'Lahore',
      }]);

    const response = await registerCustomer();
    expect(response.status).toBe(201);
    expect((await response.json()).user.id).toBe(prismaId);
    expect(mocks.sql).not.toHaveBeenCalled();
    expect(mocks.ensureLegacyUserRow).toHaveBeenCalledWith(expect.objectContaining({ id: prismaId, phone }));

    const restored = await me(new NextRequest('http://localhost:3000/api/auth/me', {
      headers: { cookie: response.headers.get('set-cookie')! },
    }));
    expect(restored.status).toBe(200);
    expect((await restored.json()).user.id).toBe(prismaId);
    expect(mocks.sql.mock.calls[1][0].join(' ')).toContain('FROM users WHERE id');
  });

  it.each(['phone', 'email'] as const)(
    'accepts a registration colliding with a legacy user by %s, then rejects the new password',
    async (identifierType) => {
      const legacyUser = {
        id: legacyId, phone, email, password_hash: oldHash, full_name: 'Legacy User',
        role: 'LISTER', is_blocked: false, is_deactivated: false, deleted_at: null,
      };
      mocks.sql.mockResolvedValueOnce([{ has_users: true, has_staff: true }])
        .mockResolvedValueOnce([legacyUser])
        .mockResolvedValueOnce([{ has_users: true, has_staff: true }])
        .mockResolvedValueOnce([legacyUser]);

      const response = await registerCustomer();
      expect(response.status).toBe(201);
      expect(mocks.sql).not.toHaveBeenCalled();

      const identifier = identifierType === 'phone' ? phone : email;
      const denied = await login(post('/api/auth/login', { identifier, password: newPassword }));
      expect(denied.status).toBe(401);
      expect(mocks.postBackendJson).toHaveBeenCalledTimes(1);

      const original = await login(post('/api/auth/login', { identifier, password: oldPassword }));
      expect(original.status).toBe(200);
      expect((await original.json()).user).toMatchObject({ id: legacyId, role: 'LISTER' });
    }
  );

  it('accepts a registration colliding with staff and continues authenticating the original staff identity', async () => {
    const staff = {
      id: legacyId, phone, email, password_hash: oldHash, full_name: 'Staff User',
      role: 'SUPER_ADMIN', is_active: true,
    };
    mocks.sql.mockResolvedValueOnce([{ has_users: true, has_staff: true }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([staff])
      .mockResolvedValueOnce([{ has_users: true, has_staff: true }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([staff]);

    const response = await registerCustomer();
    expect(response.status).toBe(201);
    const denied = await login(post('/api/auth/login', { identifier: email, password: newPassword }));
    expect(denied.status).toBe(401);
    expect(mocks.postBackendJson).toHaveBeenCalledTimes(1);

    const original = await login(post('/api/auth/login', { identifier: email, password: oldPassword }));
    expect(original.status).toBe(200);
    expect((await original.json()).user).toMatchObject({ id: legacyId, role: 'SUPER_ADMIN' });
  });

  it('resolves a same-ID same-role session to legacy data without proving the identities match', async () => {
    mocks.sql.mockResolvedValueOnce([{ has_users: true, has_staff: true }])
      .mockResolvedValueOnce([{
        id: prismaId, phone: '923009999999', email: 'other@example.test',
        full_name: 'Other Legacy User', role: 'CUSTOMER',
        is_blocked: false, is_deactivated: false, deleted_at: null,
      }]);

    const response = await registerCustomer();
    expect(response.status).toBe(201);
    const restored = await me(new NextRequest('http://localhost:3000/api/auth/me', {
      headers: { cookie: response.headers.get('set-cookie')! },
    }));
    expect(restored.status).toBe(200);
    expect((await restored.json()).user).toMatchObject({
      id: prismaId, email: 'other@example.test', name: 'Other Legacy User',
    });
    expect(mocks.sql).toHaveBeenCalledTimes(2);
  });
});
