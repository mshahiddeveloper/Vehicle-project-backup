import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
import { checkRateLimit, getClientIp, rateLimitExceededResponse } from '@/lib/rateLimit';
import {
  NO_STORE_HEADERS,
  jsonError,
  safeApiError,
  requireRoles,
  validateCsrfOrigin,
  isValidUuid,
  hasStaffPermission,
  sanitizePlainText,
  parseEnum,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const VALID_INQUIRY_STATUSES = ['NEW', 'CONTACTED', 'PARTNERED', 'ARCHIVED'] as const;

/**
 * GET /api/inquiries - Admin/Agent fetches international expansion inquiries
 */
export async function GET(req: NextRequest) {
  const auth = await requireRoles(req, ['SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const sql = getNeonSqlClient();
    const permitted = await hasStaffPermission(sql, session, ['customer.view', 'reports.view_dashboard', 'platform.settings']);
    if (!permitted) {
      return jsonError('Forbidden: Staff account lacks inquiry viewing permission.', 403);
    }

    const inquiries = await sql`
      SELECT * FROM international_inquiries
      ORDER BY created_at DESC
      LIMIT 200;
    `;
    return NextResponse.json({ success: true, inquiries, count: inquiries.length }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to fetch international inquiries.');
  }
}

/**
 * POST /api/inquiries - Public rate-limited global expansion inquiry submission
 */
export async function POST(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`inquiries:${clientIp}`, 10, 15 * 60_000);
  if (!rl.allowed) {
    return rateLimitExceededResponse(rl.retryAfterSec);
  }

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const { countryName, fullName, email, phone, company, message } = body as Record<string, unknown>;

    const cleanCountry = sanitizePlainText(countryName, 100);
    const cleanName = sanitizePlainText(fullName, 150);
    if (!cleanCountry || !cleanName) {
      return jsonError('countryName and fullName are required.', 400);
    }

    let cleanEmail: string | null = null;
    if (email && typeof email === 'string' && email.trim()) {
      cleanEmail = email.trim().toLowerCase().slice(0, 150);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
        return jsonError('Invalid email address format.', 400);
      }
    }

    const sql = getNeonSqlClient();
    const inserted = await sql`
      INSERT INTO international_inquiries (
        country_name, full_name, email, phone, company, message, status
      ) VALUES (
        ${cleanCountry},
        ${cleanName},
        ${cleanEmail},
        ${phone ? sanitizePlainText(phone, 40) : null},
        ${company ? sanitizePlainText(company, 150) : null},
        ${message ? sanitizePlainText(message, 2000) : null},
        'NEW'
      )
      RETURNING *;
    `;

    return NextResponse.json({ success: true, inquiry: inserted[0] }, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to submit inquiry.');
  }
}

/**
 * PATCH /api/inquiries - Update inquiry status (Admin/Agent)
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

    const { id, status } = body as Record<string, unknown>;
    if (!isValidUuid(id)) {
      return jsonError('Valid inquiry UUID is required.', 400);
    }

    const cleanStatus = parseEnum(status, VALID_INQUIRY_STATUSES);
    if (!cleanStatus) {
      return jsonError('Invalid status.', 400);
    }

    const sql = getNeonSqlClient();
    const permitted = await hasStaffPermission(sql, session, ['customer.view', 'reports.view_dashboard', 'platform.settings']);
    if (!permitted) {
      return jsonError('Forbidden: Staff account lacks inquiry moderation permission.', 403);
    }

    const updated = await sql`
      UPDATE international_inquiries
      SET status = ${cleanStatus}
      WHERE id = ${id}::uuid
      RETURNING *;
    `;

    if (updated.length === 0) {
      return jsonError('Inquiry not found.', 404);
    }

    return NextResponse.json({ success: true, inquiry: updated[0] }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to update inquiry.');
  }
}
