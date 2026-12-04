import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as dbModule from '../src/lib/db';
import * as storageModule from '../src/lib/neonStorage';
import { getDatabaseConnectionInfo, getFluidComputePoolConfig } from '../src/lib/db';
import {
  getNeonStorageClient,
  getNeonPresignedDownloadUrl,
  DEFAULT_BUCKET,
} from '../src/lib/neonStorage';
import { GET } from '../src/app/api/neon-health/route';
import { createSessionToken, SESSION_COOKIE_NAME } from '../src/lib/session';
import { NextRequest } from 'next/server';

describe('Neon Services End-to-End Suite (Postgres & Object Storage)', () => {
  const envKeys = [
    'DATABASE_URL',
    'DATABASE_URL_UNPOOLED',
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_ENDPOINT_URL_S3',
    'AWS_REGION',
    'NEON_OBJECT_STORAGE_BUCKET',
  ] as const;
  let previousEnv: Partial<Record<(typeof envKeys)[number], string | undefined>>;

  beforeEach(() => {
    vi.restoreAllMocks();
    previousEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
    process.env.DATABASE_URL =
      'postgresql://test:test@db.example.invalid/neondb?sslmode=require&pgbouncer=true';
    process.env.DATABASE_URL_UNPOOLED =
      'postgresql://test:test@db.example.invalid/neondb?sslmode=require';
    process.env.AWS_ACCESS_KEY_ID = 'test-access-key';
    process.env.AWS_SECRET_ACCESS_KEY = 'test-secret-key';
    process.env.AWS_ENDPOINT_URL_S3 = 'https://storage.example.invalid';
    process.env.AWS_REGION = 'ap-southeast-1';
    process.env.NEON_OBJECT_STORAGE_BUCKET = 'assets';
  });

  afterEach(() => {
    for (const key of envKeys) {
      const previousValue = previousEnv[key];
      if (previousValue === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = previousValue;
      }
    }
  });

  describe('Neon Lakebase Postgres Connection Configuration', () => {
    it('detects pooled connection with pgbouncer=true', () => {
      const info = getDatabaseConnectionInfo();
      expect(info.isConfigured).toBe(true);
      expect(info.isPooled).toBe(true);
      expect(info.sslModeRequired).toBe(true);
      expect(info.host).toBe('db.example.invalid');
    });

    it('returns fluid compute horizontal scale config', () => {
      const config = getFluidComputePoolConfig();
      expect(config.maxConnections).toBe(1);
      expect(config.connectionTimeoutMillis).toBe(5000);
    });
  });

  describe('Neon Object Storage (S3-Compatible) Configuration', () => {
    it('initializes S3 client with path-style addressing and Neon endpoint', () => {
      const client = getNeonStorageClient();
      expect(client).toBeDefined();
      expect(client.config.forcePathStyle).toBe(true);
    });

    it('uses declared assets bucket as default', () => {
      expect(DEFAULT_BUCKET).toBe('assets');
    });

    it('generates a valid presigned download URL with signature', async () => {
      const presignedUrl = await getNeonPresignedDownloadUrl({
        key: 'documents/cnic_sample.jpg',
        bucket: 'assets',
        expiresInSeconds: 1800,
      });

      expect(presignedUrl).toContain('https://');
      expect(presignedUrl).toContain('assets/documents/cnic_sample.jpg');
      expect(presignedUrl).toContain('X-Amz-Signature');
      expect(presignedUrl).toContain('X-Amz-Credential');
    });
  });

  describe('Neon Health Check API Route (/api/neon-health)', () => {
    it('returns staff-only service details without contacting live infrastructure', async () => {
      const dbHealthSpy = vi
        .spyOn(dbModule, 'testNeonDatabaseConnection')
        .mockResolvedValue({ connected: true, tablesCount: 12 });
      const storageHealthSpy = vi
        .spyOn(storageModule, 'testNeonStorageConnection')
        .mockResolvedValue({ connected: true, bucket: 'assets', objectCount: 4 });
      const token = await createSessionToken({
        id: '123e4567-e89b-12d3-a456-426614174000',
        phone: '+923001234567',
        name: 'Test Admin',
        role: 'SUPER_ADMIN',
      });
      const req = new NextRequest('http://localhost:3000/api/neon-health', {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
      });

      const res = await GET(req);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.status).toBe('healthy');
      expect(body.services.postgres.tablesCount).toBe(12);
      expect(body.services.objectStorage.bucket).toBe('assets');
      expect(body.services.objectStorage.objectCount).toBe(4);
      expect(dbHealthSpy).toHaveBeenCalledOnce();
      expect(storageHealthSpy).toHaveBeenCalledOnce();
    });
  });
});
