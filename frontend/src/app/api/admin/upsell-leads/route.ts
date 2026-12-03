import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
import {
  NO_STORE_HEADERS,
  jsonError,
  safeApiError,
  requireRoles,
  validateCsrfOrigin,
  isValidUuid,
  sanitizePlainText,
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
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
}

/**
 * GET /api/admin/upsell-leads - Unsubscribed / abandoned-listing partners + SLA + agent assignment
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
        s.expires_at AS subscription_expires_at,
        pul.assigned_agent_id,
        pul.assigned_agent_name,
        pul.assigned_at,
        pul.contacted_at,
        COALESCE(pul.status, 'NEW') AS upsell_status,
        pul.notes AS upsell_notes,
        pul.follow_up_date,
        pul.updated_by_name,
        pul.updated_at AS upsell_updated_at
      FROM users u
      LEFT JOIN LATERAL (
        SELECT status, plan_name, expires_at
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
        )
      ORDER BY
        (CASE WHEN COALESCE(l_stats.listing_count, 0) > 0 THEN 0 ELSE 1 END) ASC,
        u.created_at DESC
      LIMIT 300;
    `;

    const agents = await sql`
      SELECT id, full_name, username, email, phone, desk, city, is_active
      FROM platform_staff
      WHERE is_active = true
      ORDER BY full_name ASC;
    `.catch(() => []);

    return NextResponse.json(
      {
        success: true,
        leads: rows,
        agents,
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
 * PATCH /api/admin/upsell-leads - Assign agent (Super Admin) or update call outcome / status / notes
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

    const upserted = await sql`
      INSERT INTO partner_upsell_leads (
        user_id, assigned_agent_id, assigned_agent_name, assigned_at,
        contacted_at, status, notes, follow_up_date, updated_by_name, updated_at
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
        updated_at = NOW()
      RETURNING *;
    `;

    return NextResponse.json({ success: true, record: upserted[0] }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to update upsell lead.');
  }
}

