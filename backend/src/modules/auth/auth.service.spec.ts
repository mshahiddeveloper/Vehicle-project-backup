import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../database/prisma.service.js';
import { AuthService } from './auth.service.js';

const activeCountry = {
  id: 'country-id',
  code: 'PK',
  name: 'Pakistan',
  phoneCode: '+92',
  status: 'ACTIVE',
  deletedAt: null,
};

describe('AuthService', () => {
  const findCountry = vi.fn();
  const findUser = vi.fn();
  const createUser = vi.fn();
  const prisma = {
    country: { findUnique: findCountry },
    user: { findUnique: findUser, create: createUser },
  } as unknown as PrismaService;
  const jwtService = { sign: vi.fn(() => 'signed-token') } as unknown as JwtService;
  const service = new AuthService(prisma, jwtService);

  beforeEach(() => {
    vi.clearAllMocks();
    findCountry.mockResolvedValue(activeCountry);
    findUser.mockResolvedValue(null);
    createUser.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: '00000000-0000-4000-8000-000000000001',
      phone: data.phone,
      email: data.email,
      userType: data.userType,
      accountStatus: data.accountStatus,
      countryId: data.countryId,
    }));
  });

  it('creates customer and profile atomically without marking an unverified phone verified', async () => {
    await service.register({
      phone: '+923001234567',
      email: 'customer@example.com',
      password: 'StrongPassword123!',
      userType: 'CUSTOMER',
      profileData: { firstName: 'Test', lastName: 'Customer', city: 'Lahore' },
    });

    const data = createUser.mock.calls[0][0].data;
    expect(data.phoneVerified).toBe(false);
    expect(data.customerProfile).toEqual({
      create: { firstName: 'Test', lastName: 'Customer', city: 'Lahore' },
    });
    expect(data).not.toHaveProperty('preferences');
  });

  it('persists a validated provider subtype in the lister profile', async () => {
    await service.register({
      phone: '+923001234568',
      password: 'StrongPassword123!',
      userType: 'BUSINESS_LISTER',
      profileData: {
        firstName: 'Test',
        lastName: 'Provider',
        providerSubtype: 'PICK_AND_DROP',
      },
    });

    const data = createUser.mock.calls[0][0].data;
    expect(data.accountStatus).toBe('PENDING_APPROVAL');
    expect(data.listerProfile).toEqual({
      create: expect.objectContaining({
        listerType: 'BUSINESS_LISTER',
        providerSubtype: 'PICK_AND_DROP',
      }),
    });
  });
});
