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
  hasStaffPermission,
  sanitizePlainText,
  validatePasswordStrength,
  normalizePakistaniPhone,
  parseEnum,
  parseNonNegativeNumber,
  parseIntInRange,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const VALID_USER_ROLES = ['CUSTOMER', 'LISTER', 'DRIVER', 'PROVIDER'] as const;
const VALID_SUBTYPES = ['PICK_AND_DROP', 'COMMERCIAL_CARGO', 'CITY_TO_CITY'] as const;
const VALID_KYC_STATUSES = ['UNVERIFIED', 'PENDING_APPROVAL', 'VERIFIED', 'REJECTED'] as const;

/**
 * GET /api/admin/users - Search/list platform users with subscription & agent assignment info
 */
export async function GET(req: NextRequest) {
  const auth = await requireRoles(req, ['SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const sql = getNeonSqlClient();
    await sql`
      ALTER TABLE users
      ADD COLUMN IF NOT EXISTS default_promo_code TEXT,
      ADD COLUMN IF NOT EXISTS default_promo_expires_at TIMESTAMPTZ;
    `.catch(() => { });

    const permitted = await hasStaffPermission(sql, session, ['customer.view', 'customer.search']);
    if (!permitted) {
      return jsonError('Forbidden: Staff account lacks user directory permission.', 403);
    }

    const { searchParams } = new URL(req.url);
    const roleFilter = searchParams.get('role');
    const cleanRole = roleFilter ? parseEnum(roleFilter, VALID_USER_ROLES) : null;

    const users = cleanRole
      ? await sql`
          SELECT
            u.id, u.phone, u.phone_verified, u.email, u.full_name, u.business_name,
            u.role, u.provider_subtype, u.city, u.country_code, u.kyc_status,
            u.is_blocked, u.is_deactivated, u.assigned_agent_id, u.assigned_agent_name,
            u.approved_services, COALESCE(u.listing_approval_mode, 'GLOBAL') as listing_approval_mode,
            u.default_promo_code, u.default_promo_expires_at,
            u.created_at, u.updated_at,
            (SELECT COUNT(*)::int FROM vehicle_listings v WHERE v.owner_id = u.id) as listing_count,
            s.id as subscription_id, s.status as subscription_status, s.plan_name as subscription_plan_name,
            s.max_quota as subscription_quota, s.expires_at as subscription_expires_at,
            s.amount_paid_pkr as subscription_amount_pkr, s.payment_mode as subscription_payment_mode,
            s.payment_reference as subscription_payment_reference, s.payment_slip_url as subscription_payment_slip_url
          FROM users u
          LEFT JOIN LATERAL (
            SELECT id, status, plan_name, max_quota, expires_at, amount_paid_pkr, payment_mode, payment_reference, payment_slip_url
            FROM user_subscriptions
            WHERE user_id = u.id
            ORDER BY created_at DESC
            LIMIT 1
          ) s ON true
          WHERE u.deleted_at IS NULL AND u.role = ${cleanRole}::user_role_enum
          ORDER BY u.created_at DESC
          LIMIT 250;
        `
      : await sql`
          SELECT
            u.id, u.phone, u.phone_verified, u.email, u.full_name, u.business_name,
            u.role, u.provider_subtype, u.city, u.country_code, u.kyc_status,
            u.is_blocked, u.is_deactivated, u.assigned_agent_id, u.assigned_agent_name,
            u.approved_services, COALESCE(u.listing_approval_mode, 'GLOBAL') as listing_approval_mode,
            u.default_promo_code, u.default_promo_expires_at,
            u.created_at, u.updated_at,
            (SELECT COUNT(*)::int FROM vehicle_listings v WHERE v.owner_id = u.id) as listing_count,
            s.id as subscription_id, s.status as subscription_status, s.plan_name as subscription_plan_name,
            s.max_quota as subscription_quota, s.expires_at as subscription_expires_at,
            s.amount_paid_pkr as subscription_amount_pkr, s.payment_mode as subscription_payment_mode,
            s.payment_reference as subscription_payment_reference, s.payment_slip_url as subscription_payment_slip_url
          FROM users u
          LEFT JOIN LATERAL (
            SELECT id, status, plan_name, max_quota, expires_at, amount_paid_pkr, payment_mode, payment_reference, payment_slip_url
            FROM user_subscriptions
            WHERE user_id = u.id
            ORDER BY created_at DESC
            LIMIT 1
          ) s ON true
          WHERE u.deleted_at IS NULL
          ORDER BY u.created_at DESC
          LIMIT 250;
        `;

    return NextResponse.json({ success: true, users, count: users.length }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to fetch users.');
  }
}

/**
 * POST /api/admin/users - Super Admin manual vendor/user creation with optional activated subscription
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
      name,
      businessName,
      phone,
      email,
      password,
      city = 'Lahore',
      countryCode = 'PK',
      role,
      providerSubtype,
      planId,
      planName,
      quota = 10,
      amountPaid = 0,
      paymentMode = 'Cash / Manual Desk',
      paymentRef,
      notes,
    } = body as Record<string, unknown>;

    const cleanName = sanitizePlainText(name, 100);
    const normPhone = normalizePakistaniPhone(phone);
    if (cleanName.length < 2 || !phone || !normPhone.isValid) {
      return jsonError('Valid name and phone number are required.', 400);
    }

    const cleanRole = parseEnum(role || 'LISTER', VALID_USER_ROLES);
    if (!cleanRole) {
      return jsonError('Invalid role. Must be CUSTOMER, LISTER, DRIVER, or PROVIDER.', 400);
    }

    const cleanSubtype =
      cleanRole === 'PROVIDER' && providerSubtype ? parseEnum(providerSubtype, VALID_SUBTYPES) : null;
    if (cleanRole === 'PROVIDER' && providerSubtype && !cleanSubtype) {
      return jsonError('Invalid providerSubtype.', 400);
    }

    const pwCheck = validatePasswordStrength(password);
    if (!pwCheck.valid) {
      return jsonError(pwCheck.error || 'A strong password (min 8 chars with letter & number) is required.', 400);
    }

    const cleanEmail = email && typeof email === 'string' && email.trim() ? email.trim().toLowerCase().slice(0, 150) : null;
    const passwordHash = hashPasswordV2(password as string);

    const sql = getNeonSqlClient();
    const insertedUser = await sql`
      INSERT INTO users (
        phone, phone_verified, phone_locked, email, password_hash, full_name,
        business_name, role, provider_subtype, city, country_code, kyc_status
      ) VALUES (
        ${normPhone.waStandard},
        true,
        true,
        ${cleanEmail},
        ${passwordHash},
        ${cleanName},
        ${businessName ? sanitizePlainText(businessName, 150) : `${cleanName} Fleet`},
        ${cleanRole}::user_role_enum,
        ${cleanSubtype}::provider_subtype_enum,
        ${sanitizePlainText(city, 50) || 'Lahore'},
        ${sanitizePlainText(countryCode, 5).toUpperCase() || 'PK'},
        'VERIFIED'::kyc_status_enum
      )
      RETURNING id, phone, email, full_name, business_name, role, provider_subtype, city, kyc_status, created_at;
    `;

    const newUser = insertedUser[0];

    let subscription = null;
    if (isValidUuid(planId)) {
      const parsedQuota = parseIntInRange(quota, 1, 10000) ?? 10;
      const parsedAmount = parseNonNegativeNumber(amountPaid, 10_000_000) ?? 0;
      const cleanRef = sanitizePlainText(paymentRef, 100) || `MANUAL-${Date.now().toString().slice(-6)}`;
      const cleanPlanName = sanitizePlainText(planName, 150) || 'Manual Partner Plan';

      const subRows = await sql`
        INSERT INTO user_subscriptions (
          user_id, plan_id, plan_name, status, max_quota, current_used_quota,
          started_at, expires_at, amount_paid_pkr, payment_mode, payment_reference, approved_by
        ) VALUES (
          ${newUser.id}::uuid,
          ${planId}::uuid,
          ${cleanPlanName},
          'ACTIVE'::subscription_status_enum,
          ${parsedQuota},
          0,
          NOW(),
          NOW() + INTERVAL '30 days',
          ${parsedAmount},
          ${sanitizePlainText(paymentMode, 80) || 'Manual Desk'},
          ${cleanRef},
          ${session.id}::uuid
        )
        RETURNING *;
      `;
      subscription = subRows[0];

      await sql`
        INSERT INTO subscription_payments (
          user_id, subscription_id, plan_id, plan_name, amount_pkr,
          payment_mode, payment_reference, status, recorded_by, verified_by, verified_at, notes
        ) VALUES (
          ${newUser.id}::uuid,
          ${subscription.id}::uuid,
          ${planId}::uuid,
          ${cleanPlanName},
          ${parsedAmount},
          ${sanitizePlainText(paymentMode, 80) || 'Manual Desk'},
          ${cleanRef},
          'CONFIRMED',
          ${session.id}::uuid,
          ${session.id}::uuid,
          NOW(),
          ${notes ? sanitizePlainText(notes, 500) : 'Manual vendor activation by Super Admin'}
        );
      `.catch(() => { });
    }

    await logAuditEvent({
      actorId: session.id,
      actorRole: session.role,
      actionType: 'MANUAL_USER_CREATED',
      targetResource: 'USER',
      resourceId: newUser.id,
      ipAddress: getClientIp(req),
      stateDelta: { role: cleanRole, city, withSubscription: Boolean(subscription) },
    }).catch(() => { });

    return NextResponse.json({ success: true, user: newUser, subscription }, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to create user.');
  }
}

/**
 * PATCH /api/admin/users - Block, deactivate, assign agent, update KYC or approvedServices
 */
export async function PATCH(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const {
      id,
      userId,
      isBlocked,
      isDeactivated,
      kycStatus,
      assignedAgentId,
      assignedAgentName,
      approvedServices,
      listingApprovalMode,
      defaultPromoCode,
      defaultPromoExpiresAt,
    } = body as Record<string, unknown>;

    const targetId = isValidUuid(id) ? id : isValidUuid(userId) ? userId : null;
    if (!targetId) {
      return jsonError('Valid user UUID is required.', 400);
    }

    const sql = getNeonSqlClient();
    const permitted = await hasStaffPermission(sql, session, ['customer.suspend', 'customer.verify_kyc', 'customer.view']);
    if (!permitted) {
      return jsonError('Forbidden: Staff account lacks user moderation permission.', 403);
    }

    let cleanKyc: string | null = null;
    if (kycStatus !== undefined) {
      cleanKyc = parseEnum(kycStatus, VALID_KYC_STATUSES);
      if (!cleanKyc) return jsonError('Invalid kycStatus.', 400);
    }

    if (assignedAgentId && !isValidUuid(assignedAgentId)) {
      return jsonError('Invalid assignedAgentId UUID.', 400);
    }

    const cleanServices = Array.isArray(approvedServices)
      ? approvedServices.map((s) => sanitizePlainText(s, 40)).filter(Boolean).slice(0, 10)
      : null;

    const cleanApprovalMode =
      session.role === 'SUPER_ADMIN' &&
        typeof listingApprovalMode === 'string' &&
        ['GLOBAL', 'MANUAL', 'AUTO'].includes(listingApprovalMode.toUpperCase())
        ? listingApprovalMode.toUpperCase()
        : null;

    await sql`
      ALTER TABLE users
      ADD COLUMN IF NOT EXISTS safety_warning_note TEXT,
      ADD COLUMN IF NOT EXISTS default_promo_code TEXT,
      ADD COLUMN IF NOT EXISTS default_promo_expires_at TIMESTAMPTZ;
    `.catch(() => { });

    const hasPromoUpdate = session.role === 'SUPER_ADMIN' && defaultPromoCode !== undefined;
    const cleanDefaultPromo = hasPromoUpdate
      ? (String(defaultPromoCode || '').trim().toUpperCase() || null)
      : null;
    const cleanPromoExpiry = hasPromoUpdate && defaultPromoExpiresAt
      ? String(defaultPromoExpiresAt).trim()
      : null;

    const updated = await sql`
      UPDATE users
      SET
        is_blocked = COALESCE(${typeof isBlocked === 'boolean' ? isBlocked : null}, is_blocked),
        is_deactivated = COALESCE(${typeof isDeactivated === 'boolean' ? isDeactivated : null}, is_deactivated),
        kyc_status = COALESCE(${cleanKyc}::kyc_status_enum, kyc_status),
        assigned_agent_id = COALESCE(${isValidUuid(assignedAgentId) ? assignedAgentId : null}::uuid, assigned_agent_id),
        assigned_agent_name = COALESCE(${assignedAgentName ? sanitizePlainText(assignedAgentName, 100) : null}, assigned_agent_name),
        approved_services = COALESCE(${cleanServices}, approved_services),
        listing_approval_mode = COALESCE(${cleanApprovalMode}, listing_approval_mode),
        safety_warning_note = CASE WHEN ${cleanApprovalMode === 'AUTO'} THEN NULL ELSE safety_warning_note END,
        default_promo_code = CASE WHEN ${hasPromoUpdate} THEN ${cleanDefaultPromo} ELSE default_promo_code END,
        default_promo_expires_at = CASE WHEN ${hasPromoUpdate} THEN ${cleanPromoExpiry}::timestamptz ELSE default_promo_expires_at END,
        updated_at = NOW()
      WHERE id = ${targetId}::uuid
      RETURNING id, phone, email, full_name, business_name, role, provider_subtype, city, kyc_status, is_blocked, is_deactivated, assigned_agent_id, assigned_agent_name, approved_services, listing_approval_mode, safety_warning_note, default_promo_code, default_promo_expires_at, updated_at;
    `;

    if (updated.length === 0) {
      return jsonError('User not found.', 404);
    }

    await logAuditEvent({
      actorId: session.id,
      actorRole: session.role,
      actionType: 'ADMIN_USER_UPDATED',
      targetResource: 'USER',
      resourceId: id,
      ipAddress: getClientIp(req),
      stateDelta: { isBlocked, isDeactivated, kycStatus: cleanKyc },
    }).catch(() => { });

    return NextResponse.json({ success: true, user: updated[0] }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to update user.');
  }
}
