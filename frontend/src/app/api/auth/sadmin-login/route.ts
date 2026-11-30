import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
import { setSessionCookie } from '@/lib/session';
import { logAuditEvent } from '@/lib/auditLogServer';
import { hashPasswordV2, verifyPasswordServer } from '@/lib/passwordServer';
import { checkRateLimit, getClientIp, rateLimitExceededResponse } from '@/lib/rateLimit';
import { NO_STORE_HEADERS, jsonError, safeApiError, validateCsrfOrigin } from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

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

    if (!identifier || typeof identifier !== 'string' || !identifier.trim()) {
      return jsonError('Please enter staff username or email address.', 400);
    }

    if (!password || typeof password !== 'string' || password.length === 0) {
      return jsonError('Please enter staff password.', 400);
    }

    const cleanIdentifier = identifier.trim().toLowerCase();
    const sql = getNeonSqlClient();

    const staffMembers = await sql`
      SELECT
        id,
        username,
        email,
        phone,
        password_hash,
        role,
        full_name,
        permissions,
        ui_permissions,
        city,
        is_active
      FROM platform_staff
      WHERE
        LOWER(username) = ${cleanIdentifier}
        OR (email IS NOT NULL AND LOWER(email) = ${cleanIdentifier})
        OR phone = ${identifier.trim()}
      LIMIT 1;
    `;

    if (staffMembers.length === 0) {
      return jsonError('Invalid administrative credentials.', 401);
    }

    const staff = staffMembers[0];

    if (staff.role !== 'SUPER_ADMIN' && staff.role !== 'AGENT') {
      return jsonError('Forbidden: Invalid staff role.', 403);
    }

    if (!staff.is_active) {
      return jsonError('This administrative account has been deactivated.', 403);
    }

    const check = verifyPasswordServer(password, staff.password_hash);
    if (!check.valid) {
      await logAuditEvent({
        actorId: staff.id,
        actorRole: staff.role,
        actionType: 'STAFF_LOGIN_FAILED',
        targetResource: 'STAFF',
        resourceId: staff.id,
        ipAddress: clientIp,
        userAgent: req.headers.get('user-agent') || null,
        stateDelta: { reason: 'INVALID_STAFF_PASSWORD' },
      }).catch(() => {});

      return jsonError('Invalid administrative credentials.', 401);
    }

    if (check.needsUpgrade) {
      const upgradedHash = hashPasswordV2(password);
      await sql`
        UPDATE platform_staff
        SET password_hash = ${upgradedHash}, last_login_at = NOW(), updated_at = NOW()
        WHERE id = ${staff.id};
      `;
    } else {
      await sql`
        UPDATE platform_staff
        SET last_login_at = NOW(), updated_at = NOW()
        WHERE id = ${staff.id};
      `;
    }

    await logAuditEvent({
      actorId: staff.id,
      actorRole: staff.role,
      actionType: 'STAFF_LOGIN_SUCCESS',
      targetResource: 'STAFF',
      resourceId: staff.id,
      ipAddress: clientIp,
      userAgent: req.headers.get('user-agent') || null,
      stateDelta: { role: staff.role, username: staff.username },
    }).catch(() => {});

    const userPayload = {
      id: staff.id,
      username: staff.username,
      email: staff.email,
      phone: staff.phone,
      name: staff.full_name,
      role: staff.role as 'SUPER_ADMIN' | 'AGENT',
      permissions: staff.permissions || { all: staff.role === 'SUPER_ADMIN' },
      uiPermissions: staff.ui_permissions || {},
      city: staff.city || 'Islamabad',
      countryCode: 'PK',
      isStaff: true,
    };

    const res = NextResponse.json(
      {
        success: true,
        message: 'Administrative authentication successful',
        user: userPayload,
        redirectUrl: '/admin',
      },
      { headers: NO_STORE_HEADERS }
    );

    await setSessionCookie(res, {
      id: staff.id,
      role: staff.role,
      phone: staff.phone,
      email: staff.email,
      name: staff.full_name,
      city: staff.city || 'Islamabad',
    });

    return res;
  } catch (error) {
    return safeApiError(error, 'Server error occurred during administrative login.');
  }
}
