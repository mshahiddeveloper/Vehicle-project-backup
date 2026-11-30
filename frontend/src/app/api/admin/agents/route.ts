import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
import { hashPasswordV2 } from '@/lib/passwordServer';
import { logAuditEvent } from '@/lib/auditLogServer';
import { getClientIp } from '@/lib/rateLimit';
import {
  NO_STORE_HEADERS,
  jsonError,
  safeApiError,
  requireRoles,
  validateCsrfOrigin,
  isValidUuid,
  sanitizePlainText,
  validatePasswordStrength,
  normalizePakistaniPhone,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/admin/agents - List platform_staff accounts (SUPER_ADMIN only, never returns password_hash)
 */
export async function GET(req: NextRequest) {
  const auth = await requireRoles(req, ['SUPER_ADMIN']);
  if (auth.error) return auth.error;

  try {
    const sql = getNeonSqlClient();
    const agents = await sql`
      SELECT
        id, username, email, phone, role, full_name,
        permissions, ui_permissions, is_active, employee_id, desk, city,
        last_login_at, created_at, updated_at
      FROM platform_staff
      ORDER BY created_at DESC;
    `;
    return NextResponse.json({ success: true, agents, count: agents.length }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to fetch staff agents.');
  }
}

/**
 * POST /api/admin/agents - Create a new AGENT staff account with strong hashed password (SUPER_ADMIN only)
 */
export async function POST(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['SUPER_ADMIN']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const {
      username,
      email,
      phone,
      password,
      fullName,
      employeeId,
      desk,
      city = 'Lahore',
      permissions,
      uiPermissions,
    } = body as Record<string, unknown>;

    const cleanName = sanitizePlainText(fullName, 150);
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase().slice(0, 150) : '';
    const normPhone = normalizePakistaniPhone(phone);

    if (cleanName.length < 2 || !cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      return jsonError('Valid fullName and email are required.', 400);
    }
    if (!phone || !normPhone.isValid) {
      return jsonError('Valid phone number is required.', 400);
    }

    const pwCheck = validatePasswordStrength(password);
    if (!pwCheck.valid) {
      return jsonError(pwCheck.error || 'A strong password (min 8 chars with letter & number) is required.', 400);
    }

    const cleanUsername = sanitizePlainText(username || cleanEmail.split('@')[0], 60)
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '_');

    const passwordHash = hashPasswordV2(password as string);
    const sql = getNeonSqlClient();

    const defaultPerms = Array.isArray(permissions)
      ? permissions.map((p) => sanitizePlainText(p, 80)).filter(Boolean)
      : permissions && typeof permissions === 'object'
      ? permissions
      : ['customer.view', 'listing.view', 'booking.view', 'driver.verify_docs'];

    const inserted = await sql`
      INSERT INTO platform_staff (
        username, email, phone, password_hash, role, full_name,
        permissions, ui_permissions, is_active, employee_id, desk, city
      ) VALUES (
        ${cleanUsername},
        ${cleanEmail},
        ${normPhone.waStandard},
        ${passwordHash},
        'AGENT',
        ${cleanName},
        ${JSON.stringify(defaultPerms)}::jsonb,
        ${JSON.stringify(uiPermissions && typeof uiPermissions === 'object' ? uiPermissions : {})}::jsonb,
        true,
        ${employeeId ? sanitizePlainText(employeeId, 50) : `AG-${Math.floor(100 + Math.random() * 900)}`},
        ${desk ? sanitizePlainText(desk, 100) : 'Headquarters Desk'},
        ${sanitizePlainText(city, 50) || 'Lahore'}
      )
      RETURNING id, username, email, phone, role, full_name, permissions, ui_permissions, is_active, employee_id, desk, city, created_at;
    `;

    await logAuditEvent({
      actorId: session.id,
      actorRole: session.role,
      actionType: 'STAFF_AGENT_CREATED',
      targetResource: 'PLATFORM_STAFF',
      resourceId: inserted[0].id,
      ipAddress: getClientIp(req),
      stateDelta: { username: cleanUsername, email: cleanEmail, role: 'AGENT' },
    }).catch(() => {});

    return NextResponse.json({ success: true, agent: inserted[0] }, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to create agent account.');
  }
}

/**
 * PATCH /api/admin/agents - Update agent status, profile, permissions, or reset password (SUPER_ADMIN only)
 */
export async function PATCH(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['SUPER_ADMIN']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const { id, isActive, fullName, desk, city, permissions, uiPermissions, newPassword } =
      body as Record<string, unknown>;

    if (!isValidUuid(id)) {
      return jsonError('Valid staff agent UUID is required.', 400);
    }

    let nextHash: string | null = null;
    if (newPassword !== undefined) {
      const pwCheck = validatePasswordStrength(newPassword);
      if (!pwCheck.valid) {
        return jsonError(pwCheck.error || 'New password must meet strength requirements.', 400);
      }
      nextHash = hashPasswordV2(newPassword as string);
    }

    const sql = getNeonSqlClient();
    const updated = await sql`
      UPDATE platform_staff
      SET
        is_active = COALESCE(${typeof isActive === 'boolean' ? isActive : null}, is_active),
        full_name = COALESCE(${fullName ? sanitizePlainText(fullName, 150) : null}, full_name),
        desk = COALESCE(${desk ? sanitizePlainText(desk, 100) : null}, desk),
        city = COALESCE(${city ? sanitizePlainText(city, 50) : null}, city),
        permissions = COALESCE(${permissions !== undefined ? JSON.stringify(permissions) : null}::jsonb, permissions),
        ui_permissions = COALESCE(${uiPermissions !== undefined ? JSON.stringify(uiPermissions) : null}::jsonb, ui_permissions),
        password_hash = COALESCE(${nextHash}, password_hash),
        updated_at = NOW()
      WHERE id = ${id}::uuid
      RETURNING id, username, email, phone, role, full_name, permissions, ui_permissions, is_active, employee_id, desk, city, updated_at;
    `;

    if (updated.length === 0) {
      return jsonError('Staff agent not found.', 404);
    }

    await logAuditEvent({
      actorId: session.id,
      actorRole: session.role,
      actionType: 'STAFF_AGENT_UPDATED',
      targetResource: 'PLATFORM_STAFF',
      resourceId: id,
      ipAddress: getClientIp(req),
      stateDelta: { isActive: updated[0].is_active, passwordReset: Boolean(nextHash) },
    }).catch(() => {});

    return NextResponse.json({ success: true, agent: updated[0] }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to update agent account.');
  }
}
