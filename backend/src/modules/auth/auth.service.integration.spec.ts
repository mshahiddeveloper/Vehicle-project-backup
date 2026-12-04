import { randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service.js';
import { AuthService } from './auth.service.js';

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!testDatabaseUrl)('AuthService PostgreSQL integration', () => {
  const prisma = new PrismaService();
  const service = new AuthService(
    prisma,
    new JwtService({ secret: 'integration-test-secret-only' }),
  );

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('registers and authenticates a real user without marking their phone verified', async () => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 20);
    const countryCode = `IT${suffix.slice(0, 8).toUpperCase()}`;
    const phone = `+999${suffix}`;
    const email = `auth-${suffix}@integration.invalid`;
    let userId: string | undefined;
    let countryId: string | undefined;

    try {
      const country = await prisma.country.create({
        data: {
          code: countryCode,
          name: 'Integration Test Country',
          phoneCode: '+999',
          currencyCode: 'TST',
          currencySymbol: 'TST',
          status: 'ACTIVE',
        },
      });
      countryId = country.id;

      const registered = await service.register({
        phone,
        phoneCountryCode: '+999',
        email,
        password: 'StrongPassword123!',
        userType: 'CUSTOMER',
        countryCode,
        profileData: {
          firstName: 'Integration',
          lastName: 'Customer',
          city: 'Test City',
        },
      });
      userId = registered.data.user.id;

      const storedUser = await prisma.user.findUnique({
        where: { id: userId },
        include: { customerProfile: true },
      });
      expect(storedUser?.phoneVerified).toBe(false);
      expect(storedUser?.customerProfile?.city).toBe('Test City');

      const login = await service.login({ email, password: 'StrongPassword123!' });
      expect(login.success).toBe(true);
      expect(login.data.user.id).toBe(userId);
      expect(login.data.accessToken).toBeTruthy();
    } finally {
      if (userId) {
        await prisma.user.delete({ where: { id: userId } });
      }
      if (countryId) {
        await prisma.country.delete({ where: { id: countryId } });
      }
    }
  });
});
