import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
import { publicPaymentMethods } from '@/lib/publicPaymentMethods';
import {
  NO_STORE_HEADERS,
  jsonError,
  safeApiError,
  requireRoles,
  validateCsrfOrigin,
  isValidUuid,
  sanitizePlainText,
  parseNonNegativeNumber,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const VALID_UPSELL_STATUSES = [
  'NEW',
  'CONTACTED',
  'HIGH_MONTHLY_SUBSCRIPTION',
  'RANDOM_CHECKS',
  'NOT_INTERESTED',
  'FAKE_ACCOUNT',
  'WILL_PAY_LATER',
  'NEED_DISCOUNT_TRIAL',
  'CONVERTED',
] as const;

async function ensureUpsellTable(sql: ReturnType<typeof getNeonSqlClient>) {
  await sql`
    CREATE TABLE IF NOT EXISTS partner_upsell_leads (
      user_id UUID PRIMARY KEY,
      assigned_agent_id TEXT,
      assigned_agent_name TEXT,
      assigned_at TIMESTAMPTZ,
      contacted_at TIMESTAMPTZ,
      status TEXT NOT NULL DEFAULT 'NEW',
      notes TEXT,
      follow_up_date TEXT,
      updated_by_name TEXT,
      converted_by_agent_id TEXT,
      converted_by_agent_name TEXT,
      converted_at TIMESTAMPTZ,
      converted_amount_pkr NUMERIC DEFAULT 0,
      converted_plan_name TEXT,
      payment_mode TEXT,
      transaction_ref TEXT,
      revenue_recorded BOOLEAN DEFAULT false,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`
    ALTER TABLE partner_upsell_leads
    ADD COLUMN IF NOT EXISTS converted_by_agent_id TEXT,
    ADD COLUMN IF NOT EXISTS converted_by_agent_name TEXT,
    ADD COLUMN IF NOT EXISTS converted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS converted_amount_pkr NUMERIC DEFAULT 0,
    ADD COLUMN IF NOT EXISTS converted_plan_name TEXT,
    ADD COLUMN IF NOT EXISTS payment_mode TEXT,
    ADD COLUMN IF NOT EXISTS transaction_ref TEXT,
    ADD COLUMN IF NOT EXISTS revenue_recorded BOOLEAN DEFAULT false;
  `.catch(() => {});
}

/**
 * GET /api/admin/upsell-leads - Unsubscribed + Converted partners, SLA, plans, payment modes & agents
 */
export async function GET(req: NextRequest) {
  const auth = await requireRoles(req, ['SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const sql = getNeonSqlClient();
    await ensureUpsellTable(sql);

    const rows = await sql`
      SELECT
        u.id,
        u.full_name,
        u.business_name,
        u.phone,
        u.email,
        u.city,
        u.role,
        u.provider_subtype,
        u.created_at,
        COALESCE(l_stats.listing_count, 0)::int AS listing_count,
        l_stats.latest_listing_title,
        l_stats.latest_listing_at,
        s.status AS subscription_status,
        s.plan_name AS subscription_plan_name,
        s.amount_paid_pkr AS subscription_amount_pkr,
        s.payment_mode AS subscription_payment_mode,
        s.payment_reference AS subscription_payment_reference,
        s.expires_at AS subscription_expires_at,
        s.created_at AS subscription_created_at,
        pul.assigned_agent_id,
        pul.assigned_agent_name,
        pul.assigned_at,
        pul.contacted_at,
        COALESCE(pul.status, CASE WHEN s.status::text = 'ACTIVE' THEN 'CONVERTED' ELSE 'NEW' END) AS upsell_status,
        pul.notes AS upsell_notes,
        pul.follow_up_date,
        pul.updated_by_name,
        pul.converted_by_agent_id,
        pul.converted_by_agent_name,
        pul.converted_at,
        COALESCE(pul.converted_amount_pkr, s.amount_paid_pkr, 0)::numeric AS converted_amount_pkr,
        COALESCE(pul.converted_plan_name, s.plan_name) AS converted_plan_name,
        COALESCE(pul.payment_mode, s.payment_mode) AS payment_mode,
        COALESCE(pul.transaction_ref, s.payment_reference) AS transaction_ref,
        COALESCE(pul.revenue_recorded, s.status::text = 'ACTIVE', false) AS revenue_recorded,
        pul.updated_at AS upsell_updated_at
      FROM users u
      LEFT JOIN LATERAL (
        SELECT status, plan_name, amount_paid_pkr, payment_mode, payment_reference, expires_at, created_at
        FROM user_subscriptions
        WHERE user_id = u.id
        ORDER BY created_at DESC
        LIMIT 1
      ) s ON true
      LEFT JOIN LATERAL (
        SELECT
          COUNT(*)::int AS listing_count,
          MAX(title) AS latest_listing_title,
          MAX(created_at) AS latest_listing_at
        FROM vehicle_listings
        WHERE owner_id = u.id
      ) l_stats ON true
      LEFT JOIN partner_upsell_leads pul ON pul.user_id = u.id
      WHERE u.deleted_at IS NULL
        AND u.role IN ('LISTER', 'DRIVER', 'PROVIDER')
        AND (
          s.status IS NULL
          OR s.status::text <> 'ACTIVE'
          OR (s.expires_at IS NOT NULL AND s.expires_at <= NOW())
          OR pul.status = 'CONVERTED'
        )
      ORDER BY
        (CASE WHEN COALESCE(pul.status, '') = 'CONVERTED' THEN 2 WHEN COALESCE(l_stats.listing_count, 0) > 0 THEN 0 ELSE 1 END) ASC,
        u.created_at DESC
      LIMIT 350;
    `;

    const [agents, plans, paymentSettings] = await Promise.all([
      sql`
        SELECT id, full_name, username, email, phone, desk, city, is_active
        FROM platform_staff
        WHERE is_active = true
        ORDER BY full_name ASC;
      `.catch(() => []),
      sql`
        SELECT id, plan_name, price_pkr, max_quota, duration_days
        FROM subscription_plans
        WHERE is_active = true
        ORDER BY display_order ASC, price_pkr ASC;
      `.catch(() => []),
      sql`
        SELECT value FROM system_settings WHERE key = 'payment_methods' LIMIT 1;
      `.catch(() => []),
    ]);

    return NextResponse.json(
      {
        success: true,
        leads: rows,
        agents,
        plans,
        paymentMethodsConfig: paymentSettings[0]?.value ? publicPaymentMethods(paymentSettings[0].value) : null,
        viewerRole: session.role,
        viewerId: session.id,
        viewerName: session.name || session.email || 'Staff',
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to fetch upsell follow-up leads.');
  }
}

/**
 * PATCH /api/admin/upsell-leads - Assign agent or update call outcome / conversion with duplicate-safe revenue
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
      userId,
      assignedAgentId,
      assignedAgentName,
      status,
      notes,
      followUpDate,
      paymentMode,
      transactionRef,
      planId,
      planName,
      amountPkr,
    } = body as Record<string, unknown>;

    if (!isValidUuid(userId)) {
      return jsonError('Valid userId UUID is required.', 400);
    }

    const cleanStatus =
      typeof status === 'string' && VALID_UPSELL_STATUSES.includes(status as any)
        ? status
        : null;

    const cleanNotes = notes !== undefined ? sanitizePlainText(notes, 1000) : null;
    const cleanFollowUp = followUpDate !== undefined ? sanitizePlainText(followUpDate, 40) : null;
    const isAssignAction = session.role === 'SUPER_ADMIN' && assignedAgentId !== undefined;
    const cleanAgentId = isAssignAction ? (assignedAgentId ? sanitizePlainText(assignedAgentId, 80) : null) : undefined;
    const cleanAgentName = isAssignAction ? (assignedAgentName ? sanitizePlainText(assignedAgentName, 120) : null) : undefined;

    const sql = getNeonSqlClient();
    await ensureUpsellTable(sql);

    const existing = await sql`SELECT * FROM partner_upsell_leads WHERE user_id = ${String(userId)}::uuid LIMIT 1;`;
    const prev = existing[0] || null;

    const nextAssignedId = cleanAgentId !== undefined ? cleanAgentId : (prev?.assigned_agent_id || null);
    const nextAssignedName = cleanAgentName !== undefined ? cleanAgentName : (prev?.assigned_agent_name || null);
    const nextAssignedAt =
      cleanAgentId !== undefined
        ? (cleanAgentId ? new Date().toISOString() : null)
        : (prev?.assigned_at || null);
    const nextStatus = cleanStatus || prev?.status || 'NEW';
    const nextContactedAt =
      cleanStatus && cleanStatus !== 'NEW'
        ? (prev?.contacted_at || new Date().toISOString())
        : (prev?.contacted_at || null);
    const nextNotes = cleanNotes !== null ? cleanNotes : (prev?.notes || null);
    const nextFollowUp = cleanFollowUp !== null ? cleanFollowUp : (prev?.follow_up_date || null);
    const actorName = session.name || session.email || session.role;

    let nextConvertedById = prev?.converted_by_agent_id || null;
    let nextConvertedByName = prev?.converted_by_agent_name || null;
    let nextConvertedAt = prev?.converted_at || null;
    let nextConvertedAmount = Number(prev?.converted_amount_pkr || 0);
    let nextConvertedPlan = prev?.converted_plan_name || null;
    let nextPaymentMode = paymentMode !== undefined ? sanitizePlainText(paymentMode, 80) : (prev?.payment_mode || null);
    let nextTxRef = transactionRef !== undefined ? sanitizePlainText(transactionRef, 120) : (prev?.transaction_ref || null);
    let nextRevenueRecorded = Boolean(prev?.revenue_recorded);
    let revenueAddedNow = false;

    if (cleanStatus === 'CONVERTED') {
      if (!nextConvertedById) {
        nextConvertedById = session.id;
        nextConvertedByName = actorName;
        nextConvertedAt = new Date().toISOString();
      }

      const activeSubRows = await sql`
        SELECT id, plan_name, amount_paid_pkr, payment_mode, payment_reference
        FROM user_subscriptions
        WHERE user_id = ${String(userId)}::uuid
          AND status = 'ACTIVE'::subscription_status_enum
          AND (expires_at IS NULL OR expires_at > NOW())
        ORDER BY created_at DESC
        LIMIT 1;
      `;

      if (activeSubRows.length > 0 || nextRevenueRecorded) {
        // Already in revenue — do NOT double-add amount, just mark converted
        nextRevenueRecorded = true;
        if (activeSubRows[0]) {
          nextConvertedAmount = Number(activeSubRows[0].amount_paid_pkr || nextConvertedAmount || 0);
          nextConvertedPlan = activeSubRows[0].plan_name || nextConvertedPlan;
          nextPaymentMode = nextPaymentMode || activeSubRows[0].payment_mode || null;
          nextTxRef = nextTxRef || activeSubRows[0].payment_reference || null;
        }
      } else {
        // Not yet in revenue — add ACTIVE subscription record once
        const parsedAmount = parseNonNegativeNumber(amountPkr, 5_000_000) ?? 0;
        const cleanPlanName = sanitizePlainText(planName, 120) || 'Partner Subscription';
        const validPlanId = isValidUuid(planId) ? String(planId) : null;
        const expiresAt = new Date(Date.now() + 30 * 86400000).toISOString();

        await sql`
          INSERT INTO user_subscriptions (
            user_id, plan_id, plan_name, max_quota, amount_paid_pkr,
            payment_mode, payment_reference, status, expires_at
          ) VALUES (
            ${String(userId)}::uuid,
            ${validPlanId}::uuid,
            ${cleanPlanName},
            15,
            ${parsedAmount},
            ${nextPaymentMode || 'Manual / Agent Verified'},
            ${nextTxRef || `CONV-${Date.now().toString().slice(-6)}`},
            'ACTIVE'::subscription_status_enum,
            ${expiresAt}::timestamptz
          );
        `;

        nextConvertedAmount = parsedAmount;
        nextConvertedPlan = cleanPlanName;
        nextRevenueRecorded = true;
        revenueAddedNow = true;
      }
    }

    const upserted = await sql`
      INSERT INTO partner_upsell_leads (
        user_id, assigned_agent_id, assigned_agent_name, assigned_at,
        contacted_at, status, notes, follow_up_date, updated_by_name,
        converted_by_agent_id, converted_by_agent_name, converted_at,
        converted_amount_pkr, converted_plan_name, payment_mode, transaction_ref,
        revenue_recorded, updated_at
      ) VALUES (
        ${String(userId)}::uuid,
        ${nextAssignedId},
        ${nextAssignedName},
        ${nextAssignedAt},
        ${nextContactedAt},
        ${nextStatus},
        ${nextNotes},
        ${nextFollowUp},
        ${actorName},
        ${nextConvertedById},
        ${nextConvertedByName},
        ${nextConvertedAt},
        ${nextConvertedAmount},
        ${nextConvertedPlan},
        ${nextPaymentMode},
        ${nextTxRef},
        ${nextRevenueRecorded},
        NOW()
      )
      ON CONFLICT (user_id) DO UPDATE SET
        assigned_agent_id = EXCLUDED.assigned_agent_id,
        assigned_agent_name = EXCLUDED.assigned_agent_name,
        assigned_at = EXCLUDED.assigned_at,
        contacted_at = EXCLUDED.contacted_at,
        status = EXCLUDED.status,
        notes = EXCLUDED.notes,
        follow_up_date = EXCLUDED.follow_up_date,
        updated_by_name = EXCLUDED.updated_by_name,
        converted_by_agent_id = EXCLUDED.converted_by_agent_id,
        converted_by_agent_name = EXCLUDED.converted_by_agent_name,
        converted_at = EXCLUDED.converted_at,
        converted_amount_pkr = EXCLUDED.converted_amount_pkr,
        converted_plan_name = EXCLUDED.converted_plan_name,
        payment_mode = EXCLUDED.payment_mode,
        transaction_ref = EXCLUDED.transaction_ref,
        revenue_recorded = EXCLUDED.revenue_recorded,
        updated_at = NOW()
      RETURNING *;
    `;

    return NextResponse.json(
      { success: true, record: upserted[0], revenueAddedNow },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to update upsell lead.');
  }
}
