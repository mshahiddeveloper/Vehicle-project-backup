import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
import { getSessionRoleForAccount } from '@/lib/session';
import {
  NO_STORE_HEADERS,
  jsonError,
  safeApiError,
  requireSession,
  validateCsrfOrigin,
  isValidUuid,
  sanitizePlainText,
  validateRelativeUrl,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/notifications - List authenticated user's alerts and notifications
 */
export async function GET(req: NextRequest) {
  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const sql = getNeonSqlClient();

    const rows = await sql`
      SELECT
        id,
        type,
        title,
        message,
        "linkUrl" AS link_url,
        "isRead" AS is_read,
        "createdAt" AS created_at
      FROM "Notification"
      WHERE "userId" = ${session.id}
        AND "createdAt" >= NOW() - INTERVAL '90 days'
      ORDER BY "createdAt" DESC
      LIMIT 60;
    `;

    const unreadCount = rows.filter((row) => !row.is_read).length;

    return NextResponse.json(
      {
        success: true,
        notifications: rows,
        unreadCount,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to fetch notifications.');
  }
}

/**
 * POST /api/notifications - Create a notification (targetUserId restricted to SUPER_ADMIN/AGENT)
 */
export async function POST(req: NextRequest) {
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

    const { targetUserId, type = 'SYSTEM', title, message, linkUrl = '/' } = body as Record<string, unknown>;

    const cleanTitle = sanitizePlainText(title, 150);
    const cleanMessage = sanitizePlainText(message, 600);
    if (!cleanTitle || !cleanMessage) {
      return jsonError('title and message are required.', 400);
    }

    const isStaff = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';
    if (targetUserId && targetUserId !== session.id && !isStaff) {
      return jsonError('Forbidden: Only staff can dispatch notifications to other users.', 403);
    }

    const userId = targetUserId ? String(targetUserId) : session.id;
    if (!isValidUuid(userId)) {
      return jsonError('Invalid targetUserId UUID format.', 400);
    }

    const linkCheck = validateRelativeUrl(linkUrl);
    if (!linkCheck.valid) {
      return jsonError(linkCheck.error || 'Invalid linkUrl.', 400);
    }

    const sql = getNeonSqlClient();
    const recipientRows = await sql`
      SELECT u."userType" AS user_type, lp."providerSubtype" AS provider_subtype
      FROM "User" u
      LEFT JOIN "ListerProfile" lp ON lp."userId" = u.id
      WHERE u.id = ${userId}
      LIMIT 1;
    `;
    if (recipientRows.length === 0) {
      return jsonError('Notification recipient was not found.', 404);
    }

    const recipientRole = getSessionRoleForAccount(
      String(recipientRows[0].user_type),
      recipientRows[0].provider_subtype
    );
    if (!recipientRole) {
      return jsonError('Notification recipient has an unsupported account role.', 400);
    }

    const inserted = await sql`
      INSERT INTO "Notification" (
        id, "userId", role, type, title, message, "linkUrl", "isRead"
      )
      VALUES (
        ${randomUUID()},
        ${userId},
        ${recipientRole},
        ${sanitizePlainText(type, 50) || 'SYSTEM'},
        ${cleanTitle},
        ${cleanMessage},
        ${linkCheck.value},
        FALSE
      )
      RETURNING
        id,
        type,
        title,
        message,
        "linkUrl" AS link_url,
        "isRead" AS is_read,
        "createdAt" AS created_at;
    `;

    return NextResponse.json(
      { success: true, notification: inserted[0] },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to create notification.');
  }
}

/**
 * PATCH /api/notifications - Mark notification(s) as read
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

    const { notificationId, id, markAllAsRead, markAll } = body as Record<string, unknown>;
    const targetNotifId = notificationId ?? id;
    const shouldMarkAll = Boolean(markAllAsRead ?? markAll);
    const sql = getNeonSqlClient();

    if (shouldMarkAll) {
      await sql`
        UPDATE "Notification"
        SET "isRead" = TRUE
        WHERE "userId" = ${session.id} AND "isRead" = FALSE;
      `;
      return NextResponse.json({ success: true, message: 'All notifications marked as read.' }, { headers: NO_STORE_HEADERS });
    }

    if (!isValidUuid(targetNotifId)) {
      return jsonError('Valid notificationId UUID is required.', 400);
    }

    const updated = await sql`
      UPDATE "Notification"
      SET "isRead" = TRUE
      WHERE id = ${targetNotifId} AND "userId" = ${session.id}
      RETURNING id;
    `;

    if (updated.length === 0) {
      return jsonError('Notification not found.', 404);
    }

    return NextResponse.json({ success: true, message: 'Notification marked as read.' }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to update notification.');
  }
}
