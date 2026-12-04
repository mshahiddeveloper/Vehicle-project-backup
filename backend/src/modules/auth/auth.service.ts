import {
  Injectable,
  BadRequestException,
  UnauthorizedException,
  NotFoundException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../database/prisma.service.js';
import bcrypt from 'bcrypt';
import { sanitizeUser } from '../../common/utils/sanitize.js';
import { ALLOWED_REGISTER_ROLES } from './dto/auth.dto.js';

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
  ) {}

  async register(dto: {
    phone: string;
    phoneCountryCode?: string;
    email?: string;
    password?: string;
    userType: string;
    countryCode?: string;
    profileData?: {
      firstName?: string;
      lastName?: string;
      displayName?: string;
      businessName?: string;
      taxNumber?: string;
      licenceNumber?: string;
      city?: string;
      providerSubtype?: string;
    };
  }) {
    const { phone, phoneCountryCode, email, password, userType, countryCode, profileData } = dto;

    if (!ALLOWED_REGISTER_ROLES.includes(userType as any)) {
      throw new ForbiddenException(
        `Self-registration for role '${userType}' is not permitted.`,
      );
    }

    if (!password || password.trim().length < 8) {
      throw new BadRequestException('A password of at least 8 characters is required.');
    }

    // 1. Verify country is active
    const targetCode = (countryCode || 'PK').toUpperCase();
    const country = await this.prisma.country.findUnique({
      where: { code: targetCode },
    });

    if (!country || country.deletedAt) {
      throw new BadRequestException(`Country code '${targetCode}' not supported.`);
    }

    if (country.status !== 'ACTIVE') {
      throw new BadRequestException(
        `Country ${country.name} (${targetCode}) is currently ${country.status}. Registrations are not active yet.`,
      );
    }

    // 2. Check existing user by phone and email
    const existingPhone = await this.prisma.user.findUnique({ where: { phone } });
    if (existingPhone) {
      throw new ConflictException(`An account with phone number ${phone} already exists.`);
    }

    const normalizedEmail = email?.trim().toLowerCase() || null;
    if (normalizedEmail) {
      const existingEmail = await this.prisma.user.findUnique({ where: { email: normalizedEmail } });
      if (existingEmail) {
        throw new ConflictException(`An account with email ${normalizedEmail} already exists.`);
      }
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const isCustomer = userType === 'CUSTOMER';

    // 3. Create User
    const isLister = userType === 'INDIVIDUAL_LISTER' || userType === 'BUSINESS_LISTER';
    const isDriver = userType === 'DRIVER';

    const user = await this.prisma.user.create({
      data: {
        phone,
        phoneCountryCode: phoneCountryCode || country.phoneCode || '+92',
        email: normalizedEmail,
        passwordHash,
        userType,
        countryId: country.id,
        accountStatus: isCustomer ? 'APPROVED' : 'PENDING_APPROVAL',
        phoneVerified: false,
        customerProfile: isCustomer
          ? {
              create: {
                firstName: profileData?.firstName || 'Customer',
                lastName: profileData?.lastName || 'User',
                city: profileData?.city || 'Lahore',
              },
            }
          : undefined,
        listerProfile: isLister
          ? {
              create: {
                listerType: userType,
                firstName: profileData?.firstName || 'Lister',
                lastName: profileData?.lastName || 'Owner',
                displayName:
                  profileData?.displayName ||
                  profileData?.businessName ||
                  `${profileData?.firstName || 'Owner'} Fleet`,
                businessName: profileData?.businessName || null,
                taxNumber: profileData?.taxNumber || null,
                city: profileData?.city || 'Lahore',
                providerSubtype: profileData?.providerSubtype || null,
              },
            }
          : undefined,
        driverProfile: isDriver
          ? {
              create: {
                firstName: profileData?.firstName || 'Driver',
                lastName: profileData?.lastName || 'Captain',
                licenceNumber: profileData?.licenceNumber || 'DL-PENDING',
                city: profileData?.city || 'Lahore',
              },
            }
          : undefined,
      },
    });

    // 4. Generate Access Token
    const payload = {
      sub: user.id,
      phone: user.phone,
      userType: user.userType,
      countryId: user.countryId,
    };
    const accessToken = this.jwtService.sign(payload);

    return {
      success: true,
      data: {
        user: {
          id: user.id,
          phone: user.phone,
          email: user.email,
          userType: user.userType,
          accountStatus: user.accountStatus,
          countryId: user.countryId,
        },
        accessToken,
      },
    };
  }

  async login(dto: { phone?: string; email?: string; password?: string }) {
    const { phone, email, password } = dto;
    const normalizedEmail = email?.trim().toLowerCase();

    if (!phone && !normalizedEmail) {
      throw new BadRequestException('Either phone or email is required to login.');
    }

    if (!password || !password.trim()) {
      throw new UnauthorizedException('Invalid credentials.');
    }

    const orClauses: Array<{ phone: string } | { email: string }> = [];
    if (phone) orClauses.push({ phone });
    if (normalizedEmail) orClauses.push({ email: normalizedEmail });

    const user = await this.prisma.user.findFirst({
      where: {
        OR: orClauses,
      },
      include: {
        customerProfile: true,
        listerProfile: true,
        driverProfile: true,
        agentProfile: true,
      },
    });

    if (!user || user.deletedAt !== null) {
      throw new UnauthorizedException('Invalid credentials.');
    }

    if (['BLOCKED', 'REJECTED'].includes(user.accountStatus)) {
      throw new ForbiddenException(
        `Your account status is ${user.accountStatus}. Please contact support.`,
      );
    }

    if (!user.passwordHash) {
      throw new UnauthorizedException('Invalid credentials.');
    }

    const match = await bcrypt.compare(password, user.passwordHash);
    if (!match) {
      throw new UnauthorizedException('Invalid credentials.');
    }

    const payload = {
      sub: user.id,
      phone: user.phone,
      userType: user.userType,
      countryId: user.countryId,
    };
    const accessToken = this.jwtService.sign(payload);

    return {
      success: true,
      data: {
        user: {
          id: user.id,
          phone: user.phone,
          email: user.email,
          userType: user.userType,
          accountStatus: user.accountStatus,
          countryId: user.countryId,
          profile:
            user.customerProfile ||
            user.listerProfile ||
            user.driverProfile ||
            user.agentProfile,
        },
        accessToken,
      },
    };
  }

  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        country: true,
        customerProfile: true,
        listerProfile: true,
        driverProfile: true,
        agentProfile: true,
        subscriptions: {
          include: { plan: true },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });

    if (!user || user.deletedAt !== null) {
      throw new NotFoundException('User not found');
    }

    if (['BLOCKED', 'REJECTED'].includes(user.accountStatus)) {
      throw new ForbiddenException(
        `Your account status is ${user.accountStatus}. Access denied.`,
      );
    }

    return { success: true, data: sanitizeUser(user) };
  }
}
