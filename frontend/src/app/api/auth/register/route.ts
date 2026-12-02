import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
import { setSessionCookie, SessionRole } from '@/lib/session';
import { logAuditEvent } from '@/lib/auditLogServer';
import { hashPasswordV2 } from '@/lib/passwordServer';
import { checkRateLimit, getClientIp, rateLimitExceededResponse } from '@/lib/rateLimit';
import {
  NO_STORE_HEADERS,
  jsonError,
  safeApiError,
  validateCsrfOrigin,
  sanitizePlainText,
  validatePasswordStrength,
  normalizePakistaniPhone,
  parseEnum,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ALLOWED_REGISTER_ROLES = ['CUSTOMER', 'LISTER', 'DRIVER', 'PROVIDER'] as const;
const PRIVILEGED_ROLES = ['SUPER_ADMIN', 'AGENT', 'ADMIN'] as const;
const ALLOWED_PROVIDER_SUBTYPES = ['PICK_AND_DROP', 'COMMERCIAL_CARGO', 'CITY_TO_CITY'] as const;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function GET() {
  return NextResponse.json({ status: 'healthy', route: 'auth/register' }, { headers: NO_STORE_HEADERS });
}

export async function POST(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`reg:${clientIp}`, 10, 15 * 60_000);
  if (!rl.allowed) {
    return rateLimitExceededResponse(rl.retryAfterSec, 'Too many registration attempts. Please try again later.');
  }

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON request payload.', 400);
    }

    const {
      name,
      phone,
      email,
      password,
      role,
      city,
      businessName,
      cnic,
      licenseNumber,
      providerSubtype,
    } = body as Record<string, unknown>;

    const cleanName = sanitizePlainText(name, 100);
    if (cleanName.length < 2) {
      return jsonError('Full name (at least 2 characters) and phone number are required.', 400);
    }

    const normPhone = normalizePakistaniPhone(phone);
    if (!phone || !normPhone.isValid) {
      return jsonError('Please provide a valid phone number (e.g. 03001234567).', 400);
    }

    let cleanEmail: string | null = null;
    if (email !== undefined && email !== null && String(email).trim() !== '') {
      const candidateEmail = String(email).trim().toLowerCase();
      if (candidateEmail.length > 150 || !EMAIL_REGEX.test(candidateEmail)) {
        return jsonError('Please provide a valid email address.', 400);
      }
      cleanEmail = candidateEmail;
    }

    // Strict role allowlist — prevent privilege escalation
    const requestedRole = role ? String(role).trim().toUpperCase() : 'CUSTOMER';
    if ((PRIVILEGED_ROLES as readonly string[]).includes(requestedRole)) {
      return jsonError('Forbidden: Privileged roles cannot be self-registered.', 403);
    }
    const cleanRole = parseEnum(requestedRole, ALLOWED_REGISTER_ROLES);
    if (!cleanRole) {
      return jsonError('Invalid account role selected.', 400);
    }

    // Require strong password (never fall back to default password)
    const pwCheck = validatePasswordStrength(password);
    if (!pwCheck.valid) {
      return jsonError(pwCheck.error || 'A strong password (min 8 chars with letter & number) is required.', 400);
    }

    let cleanSubtype: (typeof ALLOWED_PROVIDER_SUBTYPES)[number] | null = null;
    if (cleanRole === 'PROVIDER') {
      cleanSubtype = parseEnum(providerSubtype || 'PICK_AND_DROP', ALLOWED_PROVIDER_SUBTYPES);
      if (!cleanSubtype) {
        return jsonError('Invalid providerSubtype.', 400);
      }
    }

    const cleanCity = sanitizePlainText(city, 50) || 'Karachi';
    const cleanBusiness = businessName ? sanitizePlainText(businessName, 150) : null;
    const cleanCnic = cnic ? sanitizePlainText(cnic, 30) : null;
    const cleanLicense = licenseNumber ? sanitizePlainText(licenseNumber, 50) : null;

    const sql = getNeonSqlClient();

    // Enforce Admin Partner City Policy on server-side for non-Customer roles
    if (cleanRole !== 'CUSTOMER') {
      try {
        const policyRows = await sql`
          SELECT value FROM system_settings WHERE key = 'partner_city_policy' LIMIT 1;
        `;
        if (policyRows.length > 0 && policyRows[0].value?.partnerCityMode === 'SELECTED') {
          const allowed: string[] = Array.isArray(policyRows[0].value.allowedPartnerCities)
            ? policyRows[0].value.allowedPartnerCities
            : [];
          if (allowed.length > 0 && !allowed.some((c) => String(c).toLowerCase() === cleanCity.toLowerCase())) {
            return jsonError(
              `Partner registration in ${cleanCity} is currently disabled by Admin. Allowed cities: ${allowed.join(', ')}.`,
              403
            );
          }
        }
      } catch {}
    }

    // Strict Registration Duplicate Guard
    const existing = await sql`
      SELECT id, email
      FROM users
      WHERE phone = ${normPhone.waStandard}
         OR phone = ${normPhone.local}
         OR phone = ${normPhone.plusStandard}
         OR phone = ${normPhone.clean}
         OR (${cleanEmail}::text IS NOT NULL AND email IS NOT NULL AND LOWER(email) = ${cleanEmail})
      LIMIT 1;
    `;

    if (existing.length > 0) {
      const match = existing[0];
      const matchType =
        match.email && cleanEmail && String(match.email).toLowerCase() === cleanEmail
          ? 'email address'
          : 'phone number';

      return NextResponse.json(
        {
          success: false,
          alreadyExists: true,
          error: `An account with this ${matchType} is already registered. Please sign in instead.`,
        },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }

    const passwordHash = hashPasswordV2(password as string);
    const kmsKey = process.env.KMS_ENCRYPTION_KEY?.trim() || '';

    // Check whether OTP was verified for this phone in otp_verifications (without blocking if OTP wasn't requested)
    let isPhoneVerified = false;
    try {
      const verifiedOtpRows = await sql`
        DELETE FROM otp_verifications
        WHERE phone = ${normPhone.waStandard}
          AND otp_hash = 'VERIFIED'
          AND expires_at > NOW()
        RETURNING phone;
      `;
      isPhoneVerified = verifiedOtpRows.length > 0;
    } catch {}

    const insertRows = await sql`
      INSERT INTO users (
        phone,
        phone_verified,
        phone_locked,
        email,
        email_verified,
        password_hash,
        full_name,
        business_name,
        role,
        provider_subtype,
        city,
        country_code,
        kyc_status,
        cnic_number,
        license_number,
        encrypted_cnic,
        encrypted_license
      ) VALUES (
        ${normPhone.waStandard},
        ${isPhoneVerified},
        TRUE,
        ${cleanEmail},
        FALSE,
        ${passwordHash},
        ${cleanName},
        ${cleanBusiness},
        ${cleanRole}::user_role_enum,
        ${cleanSubtype}::provider_subtype_enum,
        ${cleanCity},
        'PK',
        'UNVERIFIED',
        ${cleanCnic},
        ${cleanLicense},
        CASE WHEN ${Boolean(cleanCnic && kmsKey)} THEN pgp_sym_encrypt(${cleanCnic || ''}, ${kmsKey}) ELSE NULL END,
        CASE WHEN ${Boolean(cleanLicense && kmsKey)} THEN pgp_sym_encrypt(${cleanLicense || ''}, ${kmsKey}) ELSE NULL END
      )
      RETURNING id;
    `;

    const userId: string = insertRows[0].id;

    logAuditEvent({
      actorId: userId,
      actorRole: cleanRole,
      actionType: 'USER_REGISTERED',
      targetResource: 'USER',
      resourceId: userId,
      ipAddress: clientIp,
      userAgent: req.headers.get('user-agent') || null,
      stateDelta: { role: cleanRole, city: cleanCity },
    }).catch((e) => console.warn('Audit log error:', e));

    const userPayload = {
      id: userId,
      phone: normPhone.waStandard,
      email: cleanEmail || undefined,
      name: cleanName,
      role: cleanRole as SessionRole,
      providerSubtype: cleanSubtype || undefined,
      city: cleanCity,
    };

    const res = NextResponse.json(
      {
        success: true,
        userId,
        user: {
          ...userPayload,
          businessName: cleanBusiness || undefined,
          kycStatus: 'UNVERIFIED',
        },
        message: 'Account successfully registered.',
      },
      { status: 201, headers: NO_STORE_HEADERS }
    );

    try {
      await setSessionCookie(res, userPayload);
    } catch (cookieErr) {
      console.error('Register setSessionCookie error:', cookieErr);
    }
    return res;
  } catch (error) {
    return safeApiError(error, 'Registration failed. Please try again.');
  }
}
