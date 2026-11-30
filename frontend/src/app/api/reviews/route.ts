import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
import { logAuditEvent } from '@/lib/auditLogServer';
import {
  NO_STORE_HEADERS,
  jsonError,
  safeApiError,
  requireSession,
  validateCsrfOrigin,
  isValidUuid,
  parseIntInRange,
  sanitizePlainText,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/reviews - Fetch verified ratings and comments
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const targetUserId = searchParams.get('targetUserId');
    const bookingId = searchParams.get('bookingId');

    const sql = getNeonSqlClient();

    if (bookingId) {
      if (!isValidUuid(bookingId)) {
        return jsonError('Invalid bookingId UUID format.', 400);
      }
      const rows = await sql`
        SELECT r.id, r.booking_id, r.rating, r.comment, r.created_at, u.full_name as reviewer_name
        FROM reviews r
        JOIN users u ON u.id = r.customer_id
        WHERE r.booking_id = ${bookingId}::uuid
        LIMIT 1;
      `;
      return NextResponse.json({ success: true, review: rows[0] || null }, { headers: NO_STORE_HEADERS });
    }

    if (targetUserId) {
      if (!isValidUuid(targetUserId)) {
        return jsonError('Invalid targetUserId UUID format.', 400);
      }
      const rows = await sql`
        SELECT
          r.id,
          r.rating,
          r.comment,
          r.created_at,
          u.full_name as reviewer_name,
          b.service_type
        FROM reviews r
        JOIN users u ON u.id = r.customer_id
        JOIN bookings b ON b.id = r.booking_id
        WHERE r.target_user_id = ${targetUserId}::uuid
        ORDER BY r.created_at DESC;
      `;

      const avgRating = rows.length > 0
        ? (rows.reduce((acc: number, cur: any) => acc + cur.rating, 0) / rows.length).toFixed(1)
        : null;

      return NextResponse.json(
        {
          success: true,
          reviews: rows,
          count: rows.length,
          averageRating: avgRating,
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    return jsonError('targetUserId or bookingId query param is required.', 400);
  } catch (error) {
    return safeApiError(error, 'Failed to fetch reviews.');
  }
}

/**
 * POST /api/reviews - Submit verified review for a COMPLETED booking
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

    const { bookingId, rating, comment } = body as Record<string, unknown>;
    if (!isValidUuid(bookingId)) {
      return jsonError('Valid bookingId UUID is required.', 400);
    }

    const parsedRating = parseIntInRange(rating, 1, 5);
    if (parsedRating === null) {
      return jsonError('Rating must be an integer between 1 and 5.', 400);
    }

    const cleanComment = comment ? sanitizePlainText(comment, 1000) : null;
    const sql = getNeonSqlClient();

    const bookingRows = await sql`
      SELECT id, customer_id, lister_id, driver_id, booking_status, booking_reference
      FROM bookings
      WHERE id = ${bookingId}::uuid
      LIMIT 1;
    `;

    if (bookingRows.length === 0) {
      return jsonError('Booking not found.', 404);
    }

    const booking = bookingRows[0];
    if (booking.customer_id !== session.id && session.role !== 'SUPER_ADMIN') {
      return jsonError('Forbidden: You are not authorized to review this booking.', 403);
    }

    if (String(booking.booking_status || '').toUpperCase() !== 'COMPLETED') {
      return jsonError('Only COMPLETED bookings can be reviewed.', 400);
    }

    const targetUserId = booking.lister_id || booking.driver_id;
    if (!targetUserId) {
      return jsonError('No host or driver is linked to this booking to review.', 400);
    }

    const reviewRows = await sql`
      INSERT INTO reviews (
        booking_id,
        customer_id,
        target_user_id,
        rating,
        comment,
        created_at
      ) VALUES (
        ${bookingId}::uuid,
        ${session.id}::uuid,
        ${targetUserId}::uuid,
        ${parsedRating},
        ${cleanComment},
        NOW()
      )
      RETURNING id, rating, created_at;
    `;

    const reviewId = reviewRows[0].id;

    await sql`
      INSERT INTO notifications (
        user_id,
        type,
        title,
        message,
        link_url
      ) VALUES (
        ${targetUserId}::uuid,
        'SYSTEM_ALERT',
        ${`New ${parsedRating}★ Review Received`},
        ${`A customer left a ${parsedRating}-star verified review for booking #${booking.booking_reference}: "${cleanComment || 'Verified customer feedback'}"`},
        ${`/lister?tab=requests&bookingId=${bookingId}`}
      );
    `.catch((e) => console.warn('Failed to dispatch review notification:', e));

    await logAuditEvent({
      actorId: session.id,
      actorRole: session.role,
      actionType: 'BOOKING_REVIEW_SUBMITTED',
      targetResource: 'BOOKING',
      resourceId: bookingId,
      stateDelta: { rating: parsedRating, reviewId },
    }).catch(() => {});

    return NextResponse.json(
      {
        success: true,
        reviewId,
        rating: parsedRating,
        message: 'Review successfully submitted and verified.',
      },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to submit review.');
  }
}
