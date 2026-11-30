import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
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
  parseIsoDate,
  parseEnum,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const VALID_FOLLOWUP_STATUSES = ['NEW', 'CONTACTED', 'FOLLOW_UP', 'CONVERTED', 'NOT_INTERESTED'] as const;

/**
 * GET /api/admin/leads - Subscription lead follow-ups CRM + unsubscribed partners queue
 */
export async function GET(req: NextRequest) {
  const auth = await requireRoles(req, ['SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const sql = getNeonSqlClient();
    const permitted = await hasStaffPermission(sql, session, ['customer.view', 'billing.manage', 'reports.view_dashboard']);
    if (!permitted) {
      return jsonError('Forbidden: Staff account lacks CRM leads permission.', 403);
    }

    const [followups, leads] = await Promise.all([
      sql`
        SELECT
          u.id as user_id, u.full_name, u.business_name, u.phone, u.email,
          u.role, u.provider_subtype, u.city, u.kyc_status, u.created_at,
          COALESCE(f.status, 'NEW') as followup_status,
          f.assigned_agent_id, f.assigned_agent_name, f.last_contacted_at,
          f.follow_up_date, f.recommended_plan, COALESCE(f.notes, '[]'::jsonb) as notes,
          f.updated_at as followup_updated_at
        FROM users u
        LEFT JOIN subscription_lead_followups f ON f.user_id = u.id
        WHERE u.deleted_at IS NULL
          AND u.role IN ('LISTER', 'DRIVER', 'PROVIDER')
          AND NOT EXISTS (
            SELECT 1 FROM user_subscriptions s
            WHERE s.user_id = u.id AND s.status = 'ACTIVE'
          )
        ORDER BY COALESCE(f.updated_at, u.created_at) DESC
        LIMIT 200;
      `,
      sql`SELECT * FROM leads ORDER BY created_at DESC LIMIT 200;`,
    ]);

    return NextResponse.json(
      { success: true, followups, leads },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to fetch admin leads.');
  }
}

async function upsertLeadFollowup(req: NextRequest) {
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
      status = 'CONTACTED',
      assignedAgentId,
      assignedAgentName,
      followUpDate,
      recommendedPlan,
      note,
      notes,
    } = body as Record<string, unknown>;

    if (!isValidUuid(userId)) {
      return jsonError('Valid userId UUID is required.', 400);
    }

    const cleanStatus = parseEnum(status || 'CONTACTED', VALID_FOLLOWUP_STATUSES);
    if (!cleanStatus) {
      return jsonError('Invalid follow-up status.', 400);
    }

    if (assignedAgentId && !isValidUuid(assignedAgentId)) {
      return jsonError('Invalid assignedAgentId UUID.', 400);
    }

    const cleanDate = followUpDate ? parseIsoDate(followUpDate) : null;
    if (followUpDate && !cleanDate) {
      return jsonError('Invalid followUpDate format (YYYY-MM-DD).', 400);
    }

    const sql = getNeonSqlClient();
    const permitted = await hasStaffPermission(sql, session, ['customer.view', 'billing.manage', 'reports.view_dashboard']);
    if (!permitted) {
      return jsonError('Forbidden: Staff account lacks CRM leads permission.', 403);
    }

    const existing = await sql`
      SELECT notes FROM subscription_lead_followups WHERE user_id = ${userId}::uuid LIMIT 1;
    `;

    let mergedNotes: any[] = Array.isArray(existing[0]?.notes) ? existing[0].notes : [];
    if (Array.isArray(notes)) {
      mergedNotes = notes.slice(0, 50);
    } else if (typeof note === 'string' && note.trim()) {
      mergedNotes = [
        {
          id: `note-${Date.now()}`,
          authorId: session.id,
          authorName: session.name,
          text: sanitizePlainText(note, 1000),
          createdAt: new Date().toISOString(),
        },
        ...mergedNotes,
      ].slice(0, 50);
    }

    const saved = await sql`
      INSERT INTO subscription_lead_followups (
        user_id, status, assigned_agent_id, assigned_agent_name,
        last_contacted_at, follow_up_date, recommended_plan, notes, updated_at
      ) VALUES (
        ${userId}::uuid,
        ${cleanStatus},
        ${isValidUuid(assignedAgentId) ? assignedAgentId : session.id}::uuid,
        ${sanitizePlainText(assignedAgentName, 150) || session.name},
        NOW(),
        ${cleanDate ? cleanDate.slice(0, 10) : null}::date,
        ${recommendedPlan ? sanitizePlainText(recommendedPlan, 100) : null},
        ${JSON.stringify(mergedNotes)}::jsonb,
        NOW()
      )
      ON CONFLICT (user_id) DO UPDATE SET
        status = EXCLUDED.status,
        assigned_agent_id = EXCLUDED.assigned_agent_id,
        assigned_agent_name = EXCLUDED.assigned_agent_name,
        last_contacted_at = NOW(),
        follow_up_date = COALESCE(EXCLUDED.follow_up_date, subscription_lead_followups.follow_up_date),
        recommended_plan = COALESCE(EXCLUDED.recommended_plan, subscription_lead_followups.recommended_plan),
        notes = EXCLUDED.notes,
        updated_at = NOW()
      RETURNING *;
    `;

    await logAuditEvent({
      actorId: session.id,
      actorRole: session.role,
      actionType: 'SUBSCRIPTION_LEAD_UPDATED',
      targetResource: 'SUBSCRIPTION_LEAD_FOLLOWUPS',
      resourceId: userId,
      ipAddress: getClientIp(req),
      stateDelta: { status: cleanStatus },
    }).catch(() => {});

    return NextResponse.json({ success: true, followup: saved[0] }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to update subscription lead follow-up.');
  }
}

export async function POST(req: NextRequest) {
  return upsertLeadFollowup(req);
}

export async function PATCH(req: NextRequest) {
  return upsertLeadFollowup(req);
}
