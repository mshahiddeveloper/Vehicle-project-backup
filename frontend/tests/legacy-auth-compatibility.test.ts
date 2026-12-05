import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { hashPasswordV2 } from '../src/lib/passwordServer';

const mocks = vi.hoisted(() => ({
  sql: vi.fn(),
  postBackendJson: vi.fn(),
  logAuditEvent: vi.fn(),
}));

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

import { POST as login } from '../src/app/api/auth/login/route';
import { POST as staffLogin } from '../src/app/api/auth/sadmin-login/route';
import { GET as me } from '../src/app/api/auth/me/route';
import { createSessionToken, SESSION_COOKIE_NAME } from '../src/lib/session';

const userId = 'c65ab936-5e23-4fd8-86f3-38a3ad6cc001';
const password = 'ExamplePassword123!';
const passwordHash = hashPasswordV2(password);

function request(path: string, identifier: string, suppliedPassword: string) {
  return new NextRequest(`http://localhost:3000${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password: suppliedPassword }),
  });
}

describe('legacy authentication compatibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.logAuditEvent.mockResolvedValue({ success: true });
    mocks.sql.mockReset();
    mocks.sql.mockResolvedValueOnce([{ has_users: true, has_staff: true }]);
  });

  it('authenticates a legacy account and restores its original session ID', async () => {
    const row = {
      id: userId, phone: '923001234567', email: 'user@example.test', password_hash: passwordHash,
      full_name: 'Example User', role: 'LISTER', city: 'Karachi',
      is_blocked: false, is_deactivated: false, deleted_at: null,
    };
    mocks.sql.mockResolvedValueOnce([row])
      .mockResolvedValueOnce([{ has_users: true, has_staff: true }])
      .mockResolvedValueOnce([row]);
    const response = await login(request('/api/auth/login', 'user@example.test', password));
    expect(response.status).toBe(200);
    expect((await response.json()).user.id).toBe(userId);
    expect(mocks.postBackendJson).not.toHaveBeenCalled();

    const cookie = response.headers.get('set-cookie');
    expect(cookie).toBeTruthy();
    const session = await me(new NextRequest('http://localhost:3000/api/auth/me', {
      headers: { cookie: cookie! },
    }));
    expect(session.status).toBe(200);
    expect((await session.json()).user.id).toBe(userId);
  });

  it('does not fall back to another identity on an incorrect legacy password', async () => {
    mocks.sql.mockResolvedValueOnce([{
      id: userId, role: 'CUSTOMER', password_hash: passwordHash,
      is_blocked: false, is_deactivated: false, deleted_at: null,
    }]);
    const response = await login(request('/api/auth/login', 'user@example.test', 'wrong'));
    expect(response.status).toBe(401);
    expect(mocks.postBackendJson).not.toHaveBeenCalled();
  });

  it('rejects blocked legacy users', async () => {
    mocks.sql.mockResolvedValueOnce([{ id: userId, is_blocked: true }]);
    const response = await login(request('/api/auth/login', 'user@example.test', password));
    expect(response.status).toBe(403);
    expect(mocks.postBackendJson).not.toHaveBeenCalled();
  });

  it('invalidates an existing session when a legacy account becomes blocked', async () => {
    mocks.sql.mockResolvedValueOnce([{ id: userId, role: 'CUSTOMER', is_blocked: true }]);
    const token = await createSessionToken({
      id: userId, phone: '923001234567', name: 'Example User', role: 'CUSTOMER',
    });
    const response = await me(new NextRequest('http://localhost:3000/api/auth/me', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
    }));
    expect(response.status).toBe(401);
  });

  it('authenticates active legacy staff through the admin endpoint', async () => {
    mocks.sql.mockResolvedValueOnce([{
      id: userId, phone: '923001234567', full_name: 'Staff',
      role: 'SUPER_ADMIN', password_hash: passwordHash, is_active: true,
    }]);
    const response = await staffLogin(request('/api/auth/sadmin-login', 'admin@example.test', password));
    expect(response.status).toBe(200);
    expect((await response.json()).user.role).toBe('SUPER_ADMIN');
    expect(mocks.postBackendJson).not.toHaveBeenCalled();
  });

  it('keeps the Prisma backend path for accounts absent from both legacy tables', async () => {
    mocks.sql.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    mocks.postBackendJson.mockResolvedValueOnce({
      success: true,
      data: { user: { id: userId, phone: '923001234567', userType: 'CUSTOMER', accountStatus: 'APPROVED' } },
    });
    const response = await login(request('/api/auth/login', 'new@example.test', password));
    expect(response.status).toBe(200);
    expect(mocks.postBackendJson).toHaveBeenCalledOnce();
  });

  it('keeps the Prisma backend path when legacy tables do not exist', async () => {
    mocks.sql.mockReset().mockResolvedValueOnce([{ has_users: false, has_staff: false }]);
    mocks.postBackendJson.mockResolvedValueOnce({
      success: true,
      data: { user: { id: userId, phone: '923001234567', userType: 'CUSTOMER', accountStatus: 'APPROVED' } },
    });
    const response = await login(request('/api/auth/login', 'new@example.test', password));
    expect(response.status).toBe(200);
    expect(mocks.postBackendJson).toHaveBeenCalledOnce();
  });
});
