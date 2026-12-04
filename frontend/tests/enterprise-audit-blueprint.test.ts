import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { neon } from '@neondatabase/serverless';
import { createSessionToken, verifySessionToken } from '../src/lib/session';
import { logAuditEvent } from '../src/lib/auditLogServer';

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

function getTestDatabaseClient() {
  if (!testDatabaseUrl) {
    throw new Error('TEST_DATABASE_URL must point to an isolated test database.');
  }
  return neon(testDatabaseUrl, { disableWarningInBrowsers: true });
}

describe('Session cookie security', () => {
  it('creates and verifies an HMAC-signed session token', async () => {
    const user = {
      id: 'user-uuid-123',
      phone: '+923001234567',
      name: 'Test Customer',
      role: 'CUSTOMER' as const,
      city: 'Lahore',
    };

    const token = await createSessionToken(user);
    const verified = await verifySessionToken(token);

    expect(verified?.id).toBe(user.id);
    expect(verified?.phone).toBe(user.phone);
    expect(verified?.role).toBe(user.role);
  });

  it('rejects tampered, malformed, and empty session tokens', async () => {
    const token = await createSessionToken({
      id: 'user-uuid-123',
      phone: '+923001234567',
      name: 'Test Customer',
      role: 'CUSTOMER',
    });
    const [payload, signature] = token.split('.');
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    decoded.role = 'SUPER_ADMIN';
    const tampered = `${Buffer.from(JSON.stringify(decoded)).toString('base64url')}.${signature}`;

    expect(await verifySessionToken(tampered)).toBeNull();
    expect(await verifySessionToken('')).toBeNull();
    expect(await verifySessionToken('invalid.token.structure')).toBeNull();
  });
});

describe('Prisma PostgreSQL persistence', () => {
  it.skipIf(!testDatabaseUrl)('has the canonical tables and applied migrations', async () => {
    const sql = getTestDatabaseClient();
    const tables = await sql`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN (
          'User', 'Country', 'CustomerProfile', 'ListerProfile', 'VehicleListing',
          'Booking', 'ChatConversation', 'ChatMessage', 'Subscription',
          'AnalyticsEvent', 'Notification', 'AuditLog'
        );
    `;
    const names = new Set(tables.map((row) => String(row.table_name)));

    for (const name of [
      'User',
      'Country',
      'CustomerProfile',
      'ListerProfile',
      'VehicleListing',
      'Booking',
      'ChatConversation',
      'ChatMessage',
      'Subscription',
      'AnalyticsEvent',
      'Notification',
      'AuditLog',
    ]) {
      expect(names).toContain(name);
    }

    const migrations = await sql`
      SELECT migration_name
      FROM "_prisma_migrations"
      WHERE migration_name IN ('0002_lister_provider_subtype', '0003_audit_log_chain')
        AND finished_at IS NOT NULL;
    `;
    expect(migrations.map((row) => String(row.migration_name))).toEqual(
      expect.arrayContaining(['0002_lister_provider_subtype', '0003_audit_log_chain'])
    );
  });

  it.skipIf(!testDatabaseUrl)('chains audit records and rejects updates and deletes', async () => {
    const sql = getTestDatabaseClient();
    const first = await logAuditEvent({
      actorRole: 'TEST',
      actionType: 'DATABASE_INTEGRATION_TEST_FIRST',
      targetResource: 'TEST',
    });
    const second = await logAuditEvent({
      actorRole: 'TEST',
      actionType: 'DATABASE_INTEGRATION_TEST_SECOND',
      targetResource: 'TEST',
    });

    expect(first.success).toBe(true);
    expect(first.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(second.success).toBe(true);
    expect(second.hash).toMatch(/^[a-f0-9]{64}$/);

    const rows = await sql`
      SELECT id, "previousHash", "currentHash"
      FROM "AuditLog"
      WHERE "currentHash" IN (${first.hash}, ${second.hash});
    `;
    const secondRow = rows.find((row) => row.currentHash === second.hash);
    expect(secondRow?.previousHash).toBe(first.hash);

    await expect(
      sql`UPDATE "AuditLog" SET action = 'TAMPERED' WHERE "currentHash" = ${second.hash};`
    ).rejects.toThrow('AuditLog entries are immutable');
    await expect(
      sql`DELETE FROM "AuditLog" WHERE "currentHash" = ${second.hash};`
    ).rejects.toThrow('AuditLog entries are immutable');
  });

  it.skipIf(!testDatabaseUrl)('persists and updates notifications for a database user', async () => {
    const sql = getTestDatabaseClient();
    const countryId = randomUUID();
    const userId = randomUUID();
    const notificationId = randomUUID();
    const testSuffix = randomUUID().replaceAll('-', '').slice(0, 20);
    const countryCode = `T${testSuffix}`;
    const phone = `+999${testSuffix}`;

    try {
      await sql`
        INSERT INTO "Country" (
          id, code, name, "phoneCode", "currencyCode", "currencySymbol", status, "updatedAt"
        ) VALUES (
          ${countryId}, ${countryCode}, 'Integration Test Country', '+999',
          'TST', 'TST', 'ACTIVE', NOW()
        );
      `;
      await sql`
        INSERT INTO "User" (id, phone, "phoneCountryCode", "countryId", "updatedAt")
        VALUES (${userId}, ${phone}, '+999', ${countryId}, NOW());
      `;
      await sql`
        INSERT INTO "Notification" (
          id, "userId", role, type, title, message, "linkUrl"
        ) VALUES (
          ${notificationId}, ${userId}, 'CUSTOMER', 'SYSTEM',
          'Integration test', 'Notification persistence check', '/customer'
        );
      `;

      const created = await sql`
        SELECT "isRead" FROM "Notification"
        WHERE id = ${notificationId} AND "userId" = ${userId};
      `;
      expect(created).toHaveLength(1);
      expect(created[0].isRead).toBe(false);

      await sql`
        UPDATE "Notification" SET "isRead" = TRUE
        WHERE id = ${notificationId} AND "userId" = ${userId};
      `;
      const updated = await sql`
        SELECT "isRead" FROM "Notification"
        WHERE id = ${notificationId} AND "userId" = ${userId};
      `;
      expect(updated[0].isRead).toBe(true);
    } finally {
      await sql`DELETE FROM "Notification" WHERE id = ${notificationId};`;
      await sql`DELETE FROM "User" WHERE id = ${userId};`;
      await sql`DELETE FROM "Country" WHERE id = ${countryId};`;
    }
  });
});
