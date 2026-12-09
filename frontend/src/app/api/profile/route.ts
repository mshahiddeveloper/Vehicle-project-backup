import { NextRequest, NextResponse } from 'next/server';
import { decryptPii } from '@/lib/piiCrypto';
import { getNeonSqlClient } from '@/lib/db';
import { clearSessionCookie } from '@/lib/session';
import { hashPasswordV2, verifyPasswordServer } from '@/lib/passwordServer';
import { logAuditEvent } from '@/lib/auditLogServer';
import { getClientIp } from '@/lib/rateLimit';
import {
  NO_STORE_HEADERS,
  jsonError,
  safeApiError,
  requireSession,
  validateCsrfOrigin,
  sanitizePlainText,
  sanitizeSafeUrl,
  validatePasswordStrength,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/profile - Fetch authenticated user's profile & preferences (no password_hash)
 */
function revealProfileIdentity(row: Record<string, unknown>) {
  return { ...row, cnic_number: decryptPii(row.cnic_number as string | null), license_number: decryptPii(row.license_number as string | null) };
}

export async function GET(req: NextRequest) {
  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const sql = getNeonSqlClient();
    const rows = await sql`
      SELECT
        id, phone, phone_verified, phone_locked, email, email_verified,
        full_name, business_name, role, provider_subtype, city, country_code,
        kyc_status, is_blocked, is_deactivated, avatar_url, bio,
        showroom_address, gps_location, currency, language,
        approved_services, role_preferences, cnic_number, cnic_locked,
        license_number, license_category, license_locked, ntn_number,
        created_at, updated_at
      FROM users
      WHERE id = ${session.id}::uuid AND deleted_at IS NULL
      LIMIT 1;
    `;

    if (rows.length === 0) {
      return jsonError('User profile not found.', 404);
    }

    return NextResponse.json({ success: true, profile: revealProfileIdentity(rows[0]) }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to fetch user profile.');
  }
}

/**
 * PATCH /api/profile - Authenticated user updates own safe profile fields, password, or self-deactivates
 */
export async function PATCH(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const {
      fullName,
      businessName,
      city,
      avatarUrl,
      bio,
      showroomAddress,
      gpsLocation,
      currency,
      language,
      rolePreferences,
      currentPassword,
      newPassword,
      deactivateAccount,
    } = body as Record<string, unknown>;

    const sql = getNeonSqlClient();

    // Password change flow
    if (newPassword !== undefined) {
      if (!currentPassword || typeof currentPassword !== 'string') {
        return jsonError('currentPassword is required to change password.', 400);
      }
      const pwCheck = validatePasswordStrength(newPassword);
      if (!pwCheck.valid) {
        return jsonError(pwCheck.error || 'New password is not strong enough.', 400);
      }

      const userRows = await sql`SELECT password_hash FROM users WHERE id = ${session.id}::uuid LIMIT 1;`;
      if (userRows.length === 0) {
        return jsonError('Account not found.', 404);
      }
      const check = verifyPasswordServer(currentPassword, userRows[0].password_hash);
      if (!check.valid) {
        return jsonError('Current password is incorrect.', 401);
      }

      const nextHash = hashPasswordV2(newPassword as string);
      await sql`UPDATE users SET password_hash = ${nextHash}, updated_at = NOW() WHERE id = ${session.id}::uuid;`;

      await logAuditEvent({
        actorId: session.id,
        actorRole: session.role,
        actionType: 'USER_PASSWORD_CHANGED',
        targetResource: 'USER',
        resourceId: session.id,
        ipAddress: getClientIp(req),
      }).catch(() => {});
    }

    if (deactivateAccount === true) {
      await sql`
        UPDATE users
        SET is_deactivated = true, updated_at = NOW()
        WHERE id = ${session.id}::uuid;
      `;
      const res = NextResponse.json(
        { success: true, deactivated: true, message: 'Account deactivated.' },
        { headers: NO_STORE_HEADERS }
      );
      clearSessionCookie(res);
      return res;
    }

    const hasAvatarUrl = avatarUrl !== undefined && avatarUrl !== null && String(avatarUrl).trim() !== '';
    let cleanAvatarUrl: string | null = null;
    if (hasAvatarUrl) {
      cleanAvatarUrl = sanitizeSafeUrl(avatarUrl, 500);
      if (!cleanAvatarUrl) {
        return jsonError('Invalid avatarUrl. Only https:// or relative / paths are allowed.', 400);
      }
    }

    const updated = await sql`
      UPDATE users
      SET
        full_name = COALESCE(${fullName ? sanitizePlainText(fullName, 100) : null}, full_name),
        business_name = COALESCE(${businessName !== undefined ? sanitizePlainText(businessName, 150) : null}, business_name),
        city = COALESCE(${city ? sanitizePlainText(city, 50) : null}, city),
        avatar_url = COALESCE(${cleanAvatarUrl}, avatar_url),
        bio = COALESCE(${bio !== undefined ? sanitizePlainText(bio, 1000) : null}, bio),
        showroom_address = COALESCE(${showroomAddress !== undefined ? sanitizePlainText(showroomAddress, 300) : null}, showroom_address),
        gps_location = COALESCE(${gpsLocation !== undefined ? sanitizePlainText(gpsLocation, 120) : null}, gps_location),
        currency = COALESCE(${currency ? sanitizePlainText(currency, 10).toUpperCase() : null}, currency),
        language = COALESCE(${language ? sanitizePlainText(language, 20) : null}, language),
        role_preferences = COALESCE(${rolePreferences && typeof rolePreferences === 'object' ? JSON.stringify(rolePreferences) : null}::jsonb, role_preferences),
        updated_at = NOW()
      WHERE id = ${session.id}::uuid
      RETURNING
        id, phone, email, full_name, business_name, role, provider_subtype,
        city, country_code, kyc_status, avatar_url, bio, showroom_address,
        gps_location, currency, language, approved_services, role_preferences, updated_at;
    `;

    if (updated.length === 0) {
      return jsonError('User profile not found.', 404);
    }

    return NextResponse.json({ success: true, profile: revealProfileIdentity(updated[0]) }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to update user profile.');
  }
}
