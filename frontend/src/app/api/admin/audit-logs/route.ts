import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
import {
  NO_STORE_HEADERS,
  jsonError,
  safeApiError,
  requireRoles,
  hasStaffPermission,
  parseIntInRange,
  sanitizePlainText,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/admin/audit-logs - Read-only Merkle-chained audit log viewer
 */
export async function GET(req: NextRequest) {
  const auth = await requireRoles(req, ['SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const sql = getNeonSqlClient();
    const permitted = await hasStaffPermission(sql, session, ['platform.audit_logs', 'reports.view_dashboard']);
    if (!permitted) {
      return jsonError('Forbidden: Staff account lacks audit log viewing permission.', 403);
    }

    const { searchParams } = new URL(req.url);
    const limit = parseIntInRange(searchParams.get('limit') || 100, 1, 500) ?? 100;
    const actionType = searchParams.get('actionType')
      ? sanitizePlainText(searchParams.get('actionType'), 100)
      : null;

    const logs = actionType
      ? await sql`
          SELECT
            id, actor_id, actor_role, action_type, target_resource, resource_id,
            HOST(ip_address) as ip_address, state_delta, previous_hash, current_hash, created_at
          FROM audit_logs
          WHERE action_type = ${actionType}
          ORDER BY id DESC
          LIMIT ${limit};
        `
      : await sql`
          SELECT
            id, actor_id, actor_role, action_type, target_resource, resource_id,
            HOST(ip_address) as ip_address, state_delta, previous_hash, current_hash, created_at
          FROM audit_logs
          ORDER BY id DESC
          LIMIT ${limit};
        `;

    return NextResponse.json({ success: true, logs, count: logs.length }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to fetch audit logs.');
  }
}
