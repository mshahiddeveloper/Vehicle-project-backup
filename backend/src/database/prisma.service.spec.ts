import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from './prisma.service.js';

describe('PrismaService', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalRequireDbOnBoot = process.env.REQUIRE_DB_ON_BOOT;

  afterEach(() => {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalRequireDbOnBoot === undefined) delete process.env.REQUIRE_DB_ON_BOOT;
    else process.env.REQUIRE_DB_ON_BOOT = originalRequireDbOnBoot;
    vi.restoreAllMocks();
  });

  it('fails production startup on a database connection error without logging credentials', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.REQUIRE_DB_ON_BOOT;

    const service = new PrismaService();
    vi.spyOn(service, '$connect').mockRejectedValue(
      new Error('connection failed for postgresql://user:secret@example.invalid/db'),
    );
    const errorLogger = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    await expect(service.onModuleInit()).rejects.toThrow(
      'Database connection failed; verify DATABASE_URL and database availability.',
    );

    const loggedOutput = errorLogger.mock.calls.flat().join(' ');
    expect(loggedOutput).not.toContain('secret');
    expect(loggedOutput).not.toContain('example.invalid');
  });
});
