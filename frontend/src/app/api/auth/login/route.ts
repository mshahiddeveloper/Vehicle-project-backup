import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
import { setSessionCookie, SessionRole } from '@/lib/session';
import { logAuditEvent } from '@/lib/auditLogServer';
import { hashPasswordV2, verifyPasswordServer } from '@/lib/passwordServer';
import { checkRateLimit, getClientIp, rateLimitExceededResponse } from '@/lib/rateLimit';
import {
  NO_STORE_HEADERS,
  jsonError,
  safeApiError,
  validateCsrfOrigin,
  normalizePakistaniPhone,
  isValidUuid,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  return NextResponse.json({ status: 'healthy', route: 'auth/login' }, { headers: NO_STORE_HEADERS });
}

export async function POST(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const clientIp = getClientIp(req);
  const ipLimit = checkRateLimit(`login_ip:${clientIp}`, 25, 15 * 60_000);
  if (!ipLimit.allowed) {
    return rateLimitExceededResponse(ipLimit.retryAfterSec, 'Too many login attempts. Please wait and try again.');
  }

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON request payload.', 400);
    }

    const { identifier, password } = body as { identifier?: unknown; password?: unknown };

    if (!identifier || typeof identifier !== 'string' || !identifier.trim()) {
      return jsonError('Please enter your phone number or email address.', 400);
    }

    if (!password || typeof password !== 'string' || password.length === 0) {
      return jsonError('Please enter your account password.', 400);
    }

    const trimmed = identifier.trim();
    if (trimmed.length > 150 || password.length > 128) {
      return jsonError('Invalid credential length.', 400);
    }

    const cleanEmail = trimmed.toLowerCase();
    const idLimit = checkRateLimit(`login_id:${clientIp}:${cleanEmail}`, 10, 15 * 60_000);
    if (!idLimit.allowed) {
      return rateLimitExceededResponse(idLimit.retryAfterSec, 'Too many failed login attempts for this account. Please try again later.');
    }

    const normPhone = normalizePakistaniPhone(trimmed);
    const hasPhoneDigits = normPhone.clean.length >= 7;

    const sql = getNeonSqlClient();

    // 1. Check canonical `users` table (exact normalized phone candidates or exact email)
    const users = await sql`
      SELECT
        id,
        phone,
        email,
        password_hash,
        full_name,
        business_name,
        role,
        provider_subtype,
        city,
        country_code,
        kyc_status,
        is_blocked,
        is_deactivated,
        deleted_at
      FROM users
      WHERE
        (email IS NOT NULL AND LOWER(email) = ${cleanEmail})
        OR (${hasPhoneDigits} AND (
          phone = ${normPhone.waStandard}
          OR phone = ${normPhone.local}
          OR phone = ${normPhone.plusStandard}
          OR phone = ${normPhone.clean}
        ))
      LIMIT 1;
    `;

    let matchedUser: {
      id: string;
      phone: string;
      email?: string;
      name: string;
      businessName?: string;
      role: SessionRole;
      providerSubtype?: 'PICK_AND_DROP' | 'COMMERCIAL_CARGO' | 'CITY_TO_CITY' | null;
      city?: string;
      countryCode?: string;
      kycStatus?: string;
    } | null = null;

    if (users.length > 0) {
      const u = users[0];
      if (u.is_blocked || u.is_deactivated || u.deleted_at) {
        return jsonError('This account has been suspended or deactivated. Please contact SafarPK support.', 403);
      }

      const check = verifyPasswordServer(password, u.password_hash);
      if (!check.valid) {
        logAuditEvent({
          actorId: u.id,
          actorRole: u.role,
          actionType: 'USER_LOGIN_FAILED',
          targetResource: 'USER',
          resourceId: u.id,
          ipAddress: clientIp,
          userAgent: req.headers.get('user-agent') || null,
          stateDelta: { reason: 'INVALID_CREDENTIALS' },
        }).catch(() => {});

        return jsonError('Invalid credentials. Please verify your phone/email and password.', 401);
      }

      // Transparently upgrade legacy PBKDF2 hashes to pure-salt v2
      if (check.needsUpgrade) {
        const upgradedHash = hashPasswordV2(password);
        await sql`UPDATE users SET password_hash = ${upgradedHash}, updated_at = NOW() WHERE id = ${u.id};`.catch(() => {});
      }

      matchedUser = {
        id: u.id,
        phone: u.phone,
        email: u.email || undefined,
        name: u.full_name,
        businessName: u.business_name || undefined,
        role: u.role as SessionRole,
        providerSubtype: u.provider_subtype || undefined,
        city: u.city,
        countryCode: u.country_code || 'PK',
        kycStatus: u.kyc_status,
      };
    } else {
      // 2. Check platform_staff table (agents/admins logging in)
      const staffRows = await sql`
        SELECT id, username, email, phone, password_hash, role, full_name, is_active, city
        FROM platform_staff
        WHERE
          LOWER(username) = ${cleanEmail}
          OR (email IS NOT NULL AND LOWER(email) = ${cleanEmail})
          OR (${hasPhoneDigits} AND (
            phone = ${normPhone.waStandard}
            OR phone = ${normPhone.local}
            OR phone = ${normPhone.plusStandard}
            OR phone = ${normPhone.clean}
          ))
        LIMIT 1;
      `;

      if (staffRows.length > 0) {
        const staff = staffRows[0];
        if (!staff.is_active) {
          return jsonError('This administrative account has been deactivated.', 403);
        }

        const staffCheck = verifyPasswordServer(password, staff.password_hash);
        if (!staffCheck.valid) {
          return jsonError('Invalid credentials. Please verify your email/phone and password.', 401);
        }

        if (staffCheck.needsUpgrade) {
          const upgradedHash = hashPasswordV2(password);
          await sql`UPDATE platform_staff SET password_hash = ${upgradedHash}, updated_at = NOW() WHERE id = ${staff.id};`.catch(() => {});
        }

        await sql`UPDATE platform_staff SET last_login_at = NOW(), updated_at = NOW() WHERE id = ${staff.id};`.catch(() => {});

        matchedUser = {
          id: staff.id,
          phone: staff.phone,
          email: staff.email || undefined,
          name: staff.full_name,
          role: staff.role as SessionRole,
          city: staff.city || 'Islamabad',
          countryCode: 'PK',
        };
      } else {
        // 3. Legacy "User" table fallback: validate status & migrate into canonical `users` UUID
        const legacyUsers = await sql`
          SELECT
            u.id, u.phone, u.email, u."passwordHash", u."userType", u."accountStatus", u.metadata,
            cp.city as cp_city, lp."businessName" as lp_business_name
          FROM "User" u
          LEFT JOIN "CustomerProfile" cp ON cp."userId" = u.id
          LEFT JOIN "ListerProfile" lp ON lp."userId" = u.id
          WHERE
            (u.email IS NOT NULL AND LOWER(u.email) = ${cleanEmail})
            OR (${hasPhoneDigits} AND (
              u.phone = ${normPhone.waStandard}
              OR u.phone = ${normPhone.local}
              OR u.phone = ${normPhone.plusStandard}
              OR u.phone = ${normPhone.clean}
            ))
          LIMIT 1;
        `;

        if (legacyUsers.length === 0) {
          return jsonError('Invalid credentials. Please verify your phone/email and password.', 401);
        }

        const lu = legacyUsers[0];
        const statusUpper = String(lu.accountStatus || '').toUpperCase();
        if (!['ACTIVE', 'APPROVED'].includes(statusUpper)) {
          return jsonError('This account is suspended or pending approval.', 403);
        }

        const legacyCheck = verifyPasswordServer(password, lu.passwordHash || '');
        if (!legacyCheck.valid) {
          return jsonError('Invalid credentials. Please verify your phone/email and password.', 401);
        }

        const meta = typeof lu.metadata === 'string' ? JSON.parse(lu.metadata || '{}') : (lu.metadata || {});
        const role = (['CUSTOMER', 'LISTER', 'DRIVER', 'PROVIDER'].includes(String(lu.userType).toUpperCase())
          ? String(lu.userType).toUpperCase()
          : 'CUSTOMER') as SessionRole;
        const name = meta.name || 'SafarPK Member';
        const city = meta.city || lu.cp_city || 'Lahore';
        const businessName = meta.businessName || lu.lp_business_name || null;
        const luNormPhone = normalizePakistaniPhone(lu.phone).waStandard || lu.phone;
        const upgradedHash = hashPasswordV2(password);

        let canonicalId = isValidUuid(lu.id) ? lu.id : '';
        if (!canonicalId) {
          const insertedCanonical = await sql`
            INSERT INTO users (
              phone, phone_verified, email, password_hash, full_name, business_name,
              role, city, country_code, kyc_status
            ) VALUES (
              ${luNormPhone},
              TRUE,
              ${lu.email ? String(lu.email).toLowerCase() : null},
              ${upgradedHash},
              ${name},
              ${businessName},
              ${role}::user_role_enum,
              ${city},
              'PK',
              'UNVERIFIED'
            )
            ON CONFLICT (phone) DO UPDATE SET password_hash = EXCLUDED.password_hash
            RETURNING id;
          `;
          canonicalId = insertedCanonical[0].id;
        }

        matchedUser = {
          id: canonicalId,
          phone: luNormPhone,
          email: lu.email || undefined,
          name,
          businessName: businessName || undefined,
          role,
          city,
          countryCode: 'PK',
        };
      }
    }

    logAuditEvent({
      actorId: matchedUser.id,
      actorRole: matchedUser.role,
      actionType: 'USER_LOGIN_SUCCESS',
      targetResource: 'USER',
      resourceId: matchedUser.id,
      ipAddress: clientIp,
      userAgent: req.headers.get('user-agent') || null,
    }).catch((e) => console.warn('Login audit log note:', e));

    const res = NextResponse.json(
      {
        success: true,
        user: matchedUser,
        message: 'Authentication successful.',
      },
      { headers: NO_STORE_HEADERS }
    );

    try {
      await setSessionCookie(res, {
        id: matchedUser.id,
        phone: matchedUser.phone,
        email: matchedUser.email,
        name: matchedUser.name,
        role: matchedUser.role,
        providerSubtype: matchedUser.providerSubtype,
        city: matchedUser.city,
      });
    } catch (cookieErr) {
      console.error('Login setSessionCookie error:', cookieErr);
    }
    return res;
  } catch (error) {
    return safeApiError(error, 'Authentication failed. Please try again.');
  }
}
