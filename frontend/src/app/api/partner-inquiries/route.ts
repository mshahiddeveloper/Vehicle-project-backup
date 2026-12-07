import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
import { checkRateLimit, getClientIp, rateLimitExceededResponse } from '@/lib/rateLimit';
import {
  NO_STORE_HEADERS, jsonError, safeApiError, requireRoles, validateCsrfOrigin,
  isValidUuid, sanitizePlainText, parseEnum,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const statuses = ['NEW', 'CONTACTED', 'PARTNERED', 'ARCHIVED'] as const;

export async function GET(req: NextRequest) {
  const auth = await requireRoles(req, ['SUPER_ADMIN']);
  if (auth.error) return auth.error;
  try {
    const sql = getNeonSqlClient();
    const inquiries = await sql`
      SELECT id, full_name AS name, phone, email, country_code AS "countryCode",
        country_name AS "countryName", city, service_type AS "serviceType",
        fleet_details AS "fleetDetails", message AS notes, status, created_at AS "createdAt"
      FROM international_inquiries ORDER BY created_at DESC LIMIT 200
    `;
    return NextResponse.json({ success: true, inquiries }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to fetch international inquiries.');
  }
}

export async function POST(req: NextRequest) {
  const csrf = validateCsrfOrigin(req);
  if (csrf) return csrf;
  const limit = checkRateLimit(`inquiries:${getClientIp(req)}`, 10, 15 * 60_000);
  if (!limit.allowed) return rateLimitExceededResponse(limit.retryAfterSec);

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return jsonError('Invalid JSON payload.', 400);
    const limits: Record<string, number> = {
      name: 150, phone: 40, email: 150, countryCode: 10, countryName: 100,
      city: 100, serviceType: 150, fleetDetails: 2000, notes: 2000,
    };
    for (const [field, maxLength] of Object.entries(limits)) {
      if (body[field] !== undefined && typeof body[field] !== 'string') {
        return jsonError('Inquiry fields must be text.', 400);
      }
      if (typeof body[field] === 'string' && body[field].length > maxLength) {
        return jsonError(`${field} is too long.`, 400);
      }
    }
    const name = sanitizePlainText(body.name, 150);
    const phone = sanitizePlainText(body.phone, 40);
    const email = sanitizePlainText(body.email, 150).toLowerCase();
    const countryCode = sanitizePlainText(body.countryCode, 10).toUpperCase();
    const countryName = sanitizePlainText(body.countryName, 100);
    const city = sanitizePlainText(body.city, 100);
    const serviceType = sanitizePlainText(body.serviceType, 150);
    const fleetDetails = sanitizePlainText(body.fleetDetails, 2000);
    const notes = sanitizePlainText(body.notes, 2000);
    if (!name || !phone || !countryName || !city || !serviceType || !/^[A-Z]{2}$/.test(countryCode)) {
      return jsonError('Name, phone, country, city and service category are required.', 400);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return jsonError('A valid email address is required.', 400);

    const sql = getNeonSqlClient();
    const inserted = await sql`
      INSERT INTO international_inquiries
        (full_name, phone, email, country_code, country_name, city, service_type, fleet_details, message, status)
      VALUES (${name}, ${phone}, ${email}, ${countryCode}, ${countryName}, ${city},
        ${serviceType}, ${fleetDetails || null}, ${notes || null}, 'NEW')
      RETURNING id
    `;
    if (!inserted[0]) throw new Error('Inquiry insert returned no row');
    return NextResponse.json({ success: true }, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to submit inquiry.');
  }
}

export async function PATCH(req: NextRequest) {
  const csrf = validateCsrfOrigin(req);
  if (csrf) return csrf;
  const auth = await requireRoles(req, ['SUPER_ADMIN']);
  if (auth.error) return auth.error;
  try {
    const body = await req.json().catch(() => null);
    if (!body || !isValidUuid(body.id)) return jsonError('Valid inquiry UUID is required.', 400);
    const status = parseEnum(body.status, statuses);
    if (!status) return jsonError('Invalid status.', 400);
    const sql = getNeonSqlClient();
    const updated = await sql`
      UPDATE international_inquiries SET status = ${status} WHERE id = ${body.id}::uuid RETURNING id
    `;
    if (!updated.length) return jsonError('Inquiry not found.', 404);
    return NextResponse.json({ success: true }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to update inquiry.');
  }
}
