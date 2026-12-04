import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
import { logAuditEvent } from '@/lib/auditLogServer';
import { getClientIp } from '@/lib/rateLimit';
import {
  jsonError,
  safeApiError,
  requireRoles,
  validateCsrfOrigin,
  isValidUuid,
  hasStaffPermission,
  parseEnum,
  parsePositiveNumber,
  sanitizePlainText,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, max-age=0',
  Pragma: 'no-cache',
};

const VALID_KYC_STATUSES = ['UNVERIFIED', 'PENDING_APPROVAL', 'VERIFIED', 'REJECTED'] as const;
const VALID_DISCOUNT_TYPES = ['PERCENT', 'FIXED'] as const;

const ACTION_PERMISSION_MAP: Record<string, string[]> = {
  update_kyc: ['customer.verify_kyc', 'driver.verify_docs', 'listing.approve'],
  toggle_block_user: ['customer.suspend', 'customer.block'],
  toggle_pause_vehicle: ['listing.suspend', 'listing.activate', 'listing.pause'],
  toggle_pause_driver: ['driver.suspend', 'driver.activate'],
  toggle_pause_shuttle: ['listing.suspend', 'listing.activate'],
  toggle_pause_mover: ['listing.suspend', 'listing.activate'],
  update_subscription: ['subscription.approve', 'subscription.reject', 'billing.manage'],
  create_promo: ['promo.manage', 'promo.create'],
};

/**
 * GET /api/admin/overview - Unified Neon DB telemetry, users, listings, subscriptions, KYC, and audit logs
 */
export async function GET(req: NextRequest) {
  const auth = await requireRoles(req, ['SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const sql = getNeonSqlClient();
    const canView = await hasStaffPermission(sql, session, [
      'reports.view_dashboard',
      'customer.view',
      'listing.view',
      'booking.view',
      'driver.view',
    ]);
    if (!canView) {
      return jsonError('Forbidden: Staff account lacks dashboard permissions or is inactive.', 403);
    }

    const [
      users,
      vehicles,
      drivers,
      intercity,
      shuttles,
      movers,
      bookings,
      leads,
      subscriptions,
      plans,
      auditLogs,
      promoCodes,
    ] = await Promise.all([
            sql`SELECT id, phone, email, full_name, business_name, role, provider_subtype, city, kyc_status, is_blocked, is_deactivated, phone_verified, assigned_agent_id, assigned_agent_name, approved_services, created_at FROM users WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 200`,
      sql`SELECT id, owner_id, title, category, city, daily_rate_pkr, is_paused, pause_reason, is_featured, approval_status, created_at FROM vehicle_listings ORDER BY created_at DESC LIMIT 100`,
      sql`SELECT id, user_id, COALESCE(full_name, 'Driver') as full_name, city, daily_12h_rate_pkr, duty_status, verified_chauffeur, COALESCE(is_paused, false) as is_paused, created_at FROM chauffeur_profiles ORDER BY created_at DESC LIMIT 100`,
      sql`SELECT id, provider_id, origin_city, destination_city, vehicle_type, per_seat_fare_pkr, available_seats, status, COALESCE(is_paused, false) as is_paused, created_at FROM intercity_trips ORDER BY created_at DESC LIMIT 100`,
      sql`SELECT id, provider_id, route_name, city, monthly_fare_pkr, available_seats, is_active, created_at FROM shuttle_routes ORDER BY created_at DESC LIMIT 100`,
      sql`SELECT id, provider_id, company_name, city, base_rate_pkr, per_km_rate_pkr, is_paused, created_at FROM mover_listings ORDER BY created_at DESC LIMIT 100`,
      sql`SELECT id, booking_reference, service_type, pickup_location, total_amount_pkr, booking_status, created_at FROM bookings ORDER BY created_at DESC LIMIT 100`,
      sql`SELECT id, listing_title, category, provider_name, customer_name, customer_phone, action_type, city, status, assigned_agent_id, assigned_agent_name, created_at FROM leads ORDER BY created_at DESC LIMIT 100`,
            sql`SELECT s.*, u.full_name, u.phone, u.role, p.plan_name, p.price_pkr FROM user_subscriptions s INNER JOIN users u ON u.id = s.user_id AND u.deleted_at IS NULL LEFT JOIN subscription_plans p ON p.id = s.plan_id ORDER BY s.created_at DESC LIMIT 100`,
      sql`SELECT * FROM subscription_plans ORDER BY display_order ASC, price_pkr ASC`,
      sql`SELECT id, actor_id, actor_role, action_type, target_resource, resource_id, created_at FROM audit_logs ORDER BY created_at DESC LIMIT 50`,
      sql`SELECT * FROM promo_codes ORDER BY created_at DESC LIMIT 50`,
    ]);

    return NextResponse.json(
      {
        success: true,
        stats: {
          totalUsers: users.length,
          totalVehicles: vehicles.length,
          totalDrivers: drivers.length,
          totalIntercity: intercity.length,
          totalShuttles: shuttles.length,
          totalMovers: movers.length,
          totalBookings: bookings.length,
          totalLeads: leads.length,
          pendingKyc: users.filter((u: any) => u.kyc_status !== 'VERIFIED' && u.role !== 'CUSTOMER').length,
          pendingSubscriptions: subscriptions.filter((s: any) => s.status === 'PENDING_APPROVAL').length,
        },
        users,
        vehicles,
        drivers,
        intercity,
        shuttles,
        movers,
        bookings,
        leads,
        subscriptions,
        plans,
        auditLogs,
        promoCodes,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to load admin overview.');
  }
}

/**
 * PATCH /api/admin/overview - Perform permission-checked Neon DB admin actions with audit logging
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

    const { action, targetId, value } = body as Record<string, unknown>;
    if (!action || typeof action !== 'string' || !ACTION_PERMISSION_MAP[action]) {
      return jsonError('Unsupported admin action.', 400);
    }

    const sql = getNeonSqlClient();
    const permitted = await hasStaffPermission(sql, session, ACTION_PERMISSION_MAP[action]);
    if (!permitted) {
      return jsonError(`Forbidden: Staff account lacks permission for ${action}.`, 403);
    }

    if (action !== 'create_promo' && !isValidUuid(targetId)) {
      return jsonError('Valid targetId UUID is required.', 400);
    }

    let updatedCount = 0;

    if (action === 'update_kyc') {
      const cleanKyc = parseEnum(value || 'VERIFIED', VALID_KYC_STATUSES);
      if (!cleanKyc) return jsonError('Invalid KYC status.', 400);
      const res = await sql`
        UPDATE users SET kyc_status = ${cleanKyc}::kyc_status_enum, updated_at = NOW()
        WHERE id = ${targetId as string}::uuid
        RETURNING id;
      `;
      updatedCount = res.length;
    } else if (action === 'toggle_block_user') {
      const res = await sql`
        UPDATE users SET is_blocked = ${Boolean(value)}, updated_at = NOW()
        WHERE id = ${targetId as string}::uuid
        RETURNING id;
      `;
      updatedCount = res.length;
    } else if (action === 'toggle_pause_vehicle') {
      const res = await sql`
        UPDATE vehicle_listings SET is_paused = ${Boolean(value)}, updated_at = NOW()
        WHERE id = ${targetId as string}::uuid
        RETURNING id;
      `;
      updatedCount = res.length;
    } else if (action === 'toggle_pause_driver') {
      const res = await sql`
        UPDATE chauffeur_profiles SET is_paused = ${Boolean(value)}, updated_at = NOW()
        WHERE id = ${targetId as string}::uuid
        RETURNING id;
      `;
      updatedCount = res.length;
    } else if (action === 'toggle_pause_shuttle') {
      const res = await sql`
        UPDATE shuttle_routes SET is_active = ${!Boolean(value)}, updated_at = NOW()
        WHERE id = ${targetId as string}::uuid
        RETURNING id;
      `;
      updatedCount = res.length;
    } else if (action === 'toggle_pause_mover') {
      const res = await sql`
        UPDATE mover_listings SET is_paused = ${Boolean(value)}, updated_at = NOW()
        WHERE id = ${targetId as string}::uuid
        RETURNING id;
      `;
      updatedCount = res.length;
    } else if (action === 'update_subscription') {
      const status = value === 'APPROVE' ? 'ACTIVE' : 'REJECTED';
      const res = await sql`
        UPDATE user_subscriptions
        SET status = ${status}::subscription_status_enum,
            approved_by = ${session.id}::uuid,
            started_at = CASE WHEN ${status} = 'ACTIVE' THEN NOW() ELSE started_at END,
            expires_at = CASE WHEN ${status} = 'ACTIVE' THEN NOW() + INTERVAL '30 days' ELSE expires_at END,
            updated_at = NOW()
        WHERE id = ${targetId as string}::uuid
        RETURNING id;
      `;
      updatedCount = res.length;
    } else if (action === 'create_promo') {
      const cleanCode = sanitizePlainText(body.code, 50).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      if (!cleanCode) return jsonError('Valid promo code is required.', 400);
      const discountType = parseEnum(body.discountType || 'PERCENT', VALID_DISCOUNT_TYPES);
      if (!discountType) return jsonError('Invalid discountType.', 400);
      const discountValue = parsePositiveNumber(body.discountValue ?? 100, discountType === 'PERCENT' ? 100 : 1_000_000);
      if (discountValue === null) return jsonError('Invalid discountValue.', 400);

      await sql`
        INSERT INTO promo_codes (code, discount_type, discount_value, target_role, is_active)
        VALUES (${cleanCode}, ${discountType}, ${discountValue}, ${sanitizePlainText(body.targetRole, 30) || 'ALL'}, true)
        ON CONFLICT (code) DO UPDATE SET discount_value = EXCLUDED.discount_value, discount_type = EXCLUDED.discount_type, is_active = true;
      `;
      updatedCount = 1;
    }

    if (updatedCount === 0) {
      return jsonError('Target record not found.', 404);
    }

    await logAuditEvent({
      actorId: session.id,
      actorRole: session.role,
      actionType: `ADMIN_${action.toUpperCase()}`,
      targetResource: 'ADMIN_OVERVIEW',
      resourceId: typeof targetId === 'string' ? targetId : null,
      ipAddress: getClientIp(req),
      userAgent: req.headers.get('user-agent') || null,
      stateDelta: { action, value: value ?? null },
    }).catch(() => {});

    return NextResponse.json({ success: true, action, targetId }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Admin action failed.');
  }
}
