import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
import { getSessionFromRequest } from '@/lib/session';
import { checkRateLimit, getClientIp, rateLimitExceededResponse } from '@/lib/rateLimit';
import {
  NO_STORE_HEADERS,
  jsonError,
  safeApiError,
  validateCsrfOrigin,
  sanitizePlainText,
  parseEnum,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export type TrackedCtaType = 'VIEW' | 'BOOK_VEHICLE' | 'WHATSAPP' | 'IN_APP_CHAT' | 'CALL';
const VALID_CTA_TYPES = ['VIEW', 'BOOK_VEHICLE', 'WHATSAPP', 'IN_APP_CHAT', 'CALL'] as const;

export interface ServerTrackedEvent {
  id: string;
  clientIp: string;
  ctaType: TrackedCtaType;
  listingId: string;
  listingTitle: string;
  listerPhone: string;
  listerName: string;
  listerId?: string;
  category?: string;
  city: string;
  userId?: string;
  userRole?: string;
  userAgent?: string;
  timestamp: string;
}

export async function GET(req: NextRequest) {
  const clientIp = getClientIp(req);
  return NextResponse.json(
    {
      success: true,
      clientIp,
      timestamp: new Date().toISOString(),
    },
    { headers: NO_STORE_HEADERS }
  );
}

/**
 * POST /api/track-click
 * Persists views, In-App Chat clicks, WhatsApp clicks, Call clicks, and Booking requests into Neon DB `analytics_events`.
 */
export async function POST(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`track:${clientIp}`, 60, 60_000);
  if (!rl.allowed) {
    return rateLimitExceededResponse(rl.retryAfterSec);
  }

  try {
    const session = await getSessionFromRequest(req);
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const rawCta = body.ctaType;
    if (rawCta !== undefined && rawCta !== null && !parseEnum(rawCta, VALID_CTA_TYPES)) {
      return jsonError('Invalid ctaType.', 400);
    }

    const normalizedCta: TrackedCtaType = parseEnum(rawCta || 'WHATSAPP', VALID_CTA_TYPES) || 'WHATSAPP';
    const listingId = sanitizePlainText(body.listingId || 'unknown-listing', 100) || 'unknown-listing';
    const listingTitle = sanitizePlainText(body.listingTitle || 'Marketplace Listing', 150) || 'Marketplace Listing';
    const listerPhone = sanitizePlainText(body.listerPhone || '', 30);
    const listerName = sanitizePlainText(body.listerName || 'Verified Host', 100) || 'Verified Host';
    const listerId = sanitizePlainText(body.listerId || '', 100);
    const category = sanitizePlainText(body.category || 'CAR_RENTAL', 50) || 'CAR_RENTAL';
    const city = sanitizePlainText(body.city || 'Pakistan', 50) || 'Pakistan';

    // Always derive actor identity from verified session cookie (never trust client body)
    const userId = session?.id || '';
    const userRole = session?.role || 'GUEST';

    const sql = getNeonSqlClient();
    const inserted = await sql`
      INSERT INTO analytics_events (
        event_type, listing_id, listing_title, category,
        lister_id, lister_name, lister_phone, city,
        user_id, user_role, client_ip
      ) VALUES (
        ${normalizedCta},
        ${listingId},
        ${listingTitle},
        ${category},
        ${listerId},
        ${listerName},
        ${listerPhone},
        ${city},
        ${userId},
        ${userRole},
        ${clientIp}
      )
      RETURNING id, created_at;
    `;

    return NextResponse.json(
      {
        success: true,
        event: {
          id: inserted[0]?.id,
          ctaType: normalizedCta,
          listingId,
          listingTitle,
          timestamp: inserted[0]?.created_at || new Date().toISOString(),
        },
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return safeApiError(err, 'Failed to log click event.');
  }
}
