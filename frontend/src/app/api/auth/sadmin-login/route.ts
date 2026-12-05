import { NextRequest, NextResponse } from 'next/server';
import { BackendApiError, postBackendJson } from '@/lib/backendApi';
import { authenticateLegacyAccount } from '@/lib/legacyAuth';
import { getSessionRoleForAccount, setSessionCookie } from '@/lib/session';
import { logAuditEvent } from '@/lib/auditLogServer';
import { checkRateLimit, getClientIp, rateLimitExceededResponse } from '@/lib/rateLimit';
import {
  NO_STORE_HEADERS,
  jsonError,
  validateCsrfOrigin,
  normalizePakistaniPhone,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface StaffLoginResponse {
  success: boolean;
  data: {
    user: {
      id: string;
      phone: string;
      email?: string | null;
      userType: string;
      accountStatus: string;
      profile?: {
        firstName?: string | null;
        lastName?: string | null;
        city?: string | null;
        assignedCountries?: string | null;
      } | null;
    };
  };
}

export async function POST(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`sadmin:${clientIp}`, 5, 15 * 60_000);
  if (!rl.allowed) {
    return rateLimitExceededResponse(rl.retryAfterSec, 'Too many administrative login attempts. Please wait 15 minutes.');
  }

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON request payload.', 400);
    }

    const { identifier, password } = body as { identifier?: unknown; password?: unknown };
    if (typeof identifier !== 'string' || !identifier.trim()) {
      return jsonError('Please enter staff email or phone number.', 400);
    }
    if (typeof password !== 'string' || password.length === 0 || password.length > 128) {
      return jsonError('Please enter a valid staff password.', 400);
    }

    const cleanIdentifier = identifier.trim();
    const legacy = await authenticateLegacyAccount(cleanIdentifier, password, true);
    if (legacy.kind === 'blocked') {
      return jsonError('This administrative account has been deactivated.', 403);
    }
    if (legacy.kind === 'invalid') {
      return jsonError('Invalid administrative credentials.', 401);
    }
    if (legacy.kind === 'success') {
      const res = NextResponse.json(
        { success: true, message: 'Administrative authentication successful', user: legacy.user, redirectUrl: '/admin' },
        { headers: NO_STORE_HEADERS }
      );
      await setSessionCookie(res, legacy.user);
      void logAuditEvent({
        actorId: legacy.user.id, actorRole: legacy.user.role, actionType: 'STAFF_LOGIN_SUCCESS',
        targetResource: 'STAFF', resourceId: legacy.user.id, ipAddress: clientIp,
        userAgent: req.headers.get('user-agent') || null,
      });
      return res;
    }

    const credentials = cleanIdentifier.includes('@')
      ? { email: cleanIdentifier.toLowerCase(), password }
      : { phone: normalizePakistaniPhone(cleanIdentifier).waStandard, password };

    let result: StaffLoginResponse;
    try {
      result = await postBackendJson<StaffLoginResponse>('/auth/login', credentials);
    } catch (error) {
      if (error instanceof BackendApiError) {
        if (error.status >= 500) {
          return jsonError('Administrative authentication is temporarily unavailable.', 503);
        }
        return jsonError('Invalid administrative credentials.', error.status);
      }
      console.error('Administrative login backend unavailable.');
      return jsonError('Administrative authentication is temporarily unavailable.', 503);
    }

    const staff = result.data.user;
    const role = getSessionRoleForAccount(staff.userType);
    if (role !== 'SUPER_ADMIN' && role !== 'AGENT') {
      return jsonError('Invalid administrative credentials.', 401);
    }

    const profile = staff.profile || undefined;
    const name = [profile?.firstName, profile?.lastName].filter(Boolean).join(' ') || staff.phone;
    const userPayload = {
      id: staff.id,
      email: staff.email || undefined,
      phone: staff.phone,
      name,
      role,
      permissions: role === 'SUPER_ADMIN' ? { all: true } : {},
      uiPermissions: {},
      city: profile?.city || 'Islamabad',
      countryCode: 'PK',
      isStaff: true,
    };

    await logAuditEvent({
      actorId: staff.id,
      actorRole: role,
      actionType: 'STAFF_LOGIN_SUCCESS',
      targetResource: 'STAFF',
      resourceId: staff.id,
      ipAddress: clientIp,
      userAgent: req.headers.get('user-agent') || null,
    });

    const res = NextResponse.json(
      {
        success: true,
        message: 'Administrative authentication successful',
        user: userPayload,
        redirectUrl: '/admin',
      },
      { headers: NO_STORE_HEADERS }
    );

    try {
      await setSessionCookie(res, {
        id: staff.id,
        role,
        phone: staff.phone,
        email: staff.email || undefined,
        name,
        city: userPayload.city,
      });
    } catch {
      console.error('Administrative session could not be established.');
      return jsonError('Administrative authentication could not establish a secure session.', 503);
    }

    return res;
  } catch {
    console.error('Administrative authentication request failed.');
    return jsonError('Administrative authentication failed. Please try again.', 500);
  }
}
