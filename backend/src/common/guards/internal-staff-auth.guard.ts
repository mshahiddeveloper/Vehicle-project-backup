import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import { PrismaService } from '../../database/prisma.service.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';

const STAFF_TYPES = ['AGENT', 'SUPER_ADMIN'];

@Injectable()
export class InternalStaffAuthGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtGuard: JwtAuthGuard,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const presented = request.headers['x-internal-secret'];
    if (typeof presented !== 'string') {
      return this.jwtGuard.canActivate(context);
    }

    const expected = process.env.INTERNAL_API_SECRET;
    if (!expected || expected.length < 32 || !safeEqual(presented, expected)) {
      throw new UnauthorizedException('Invalid internal credentials.');
    }

    const phone = typeof request.headers['x-actor-phone'] === 'string' ? request.headers['x-actor-phone'] : '';
    const actor = phone
      ? await this.prisma.user.findFirst({
          where: { phone, userType: { in: STAFF_TYPES }, accountStatus: 'APPROVED', deletedAt: null },
          select: { id: true, userType: true },
        })
      : null;
    if (!actor) {
      throw new UnauthorizedException('Staff actor not recognised.');
    }

    request.user = { sub: actor.id, userType: actor.userType };
    return true;
  }
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
