import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
import { getSessionFromRequest } from '@/lib/session';
import { isValidYouTubeUrl } from '@/lib/youtubeHelper';
import { checkListingContentSafety } from '@/lib/listingModeration';
import {
  NO_STORE_HEADERS,
  jsonError,
  safeApiError,
  requireRoles,
  validateCsrfOrigin,
  isValidUuid,
  sanitizePlainText,
  parsePositiveNumber,
  parseIntInRange,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/listings/[id] - Fetch detailed vehicle listing from Neon DB
 */
export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const listingId = params.id;
    if (!isValidUuid(listingId)) {
      return jsonError('Invalid listing ID format.', 400);
    }

    const session = await getSessionFromRequest(req);
    const isStaff = session?.role === 'SUPER_ADMIN' || session?.role === 'AGENT';
    const sql = getNeonSqlClient();

    const rows = await sql`
      SELECT
        v.id, v.owner_id, v.title, v.brand, v.model, v.model_year, v.category,
        v.registration_number, v.city, v.pickup_address, v.daily_rate_pkr,
        v.weekly_rate_pkr, v.monthly_rate_pkr, v.with_driver_rate_pkr,
        v.with_driver, v.transmission, v.fuel_type, v.seats, v.color,
        v.description, v.features, v.unavailable_dates,
        v.is_paused, v.pause_reason, v.is_featured, v.approval_status,
        v.moderation_status, v.moderation_note,
        v.image_gallery, v.youtube_url, v.created_at, v.updated_at,
        u.full_name as owner_name, u.business_name, u.phone as owner_phone, u.city as owner_city,
        u.is_blocked as owner_blocked, u.is_deactivated as owner_deactivated
      FROM vehicle_listings v
      LEFT JOIN users u ON u.id = v.owner_id
      WHERE v.id = ${listingId}::uuid
      LIMIT 1;
    `;

    if (rows.length === 0) {
      return jsonError('Listing not found.', 404);
    }

    const row = rows[0];
    const isOwner = Boolean(session?.id && row.owner_id === session.id);
    if (!isStaff && !isOwner && (row.is_paused || row.owner_blocked || row.owner_deactivated)) {
      return jsonError('Listing not found.', 404);
    }

    return NextResponse.json(
      {
        success: true,
        listing: row,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to fetch listing.');
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['LISTER', 'PROVIDER', 'SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  if (!isValidUuid(params.id)) {
    return jsonError('Invalid listing ID format.', 400);
  }

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const {
      isPaused,
      pauseReason,
      dailyRatePkr,
      title,
      city,
      category,
      transmission,
      seats,
      description,
      youtubeUrl,
      moderationStatus,
      moderationNote,
      rejectionReason,
      adTier,
    } = body as Record<string, unknown>;

    const cleanModerationNote =
      isAdmin && (moderationNote !== undefined || rejectionReason !== undefined)
        ? sanitizePlainText(moderationNote ?? rejectionReason, 500)
        : null;

    if (youtubeUrl && String(youtubeUrl).trim() && !isValidYouTubeUrl(String(youtubeUrl))) {
      return jsonError('Only valid YouTube video links are accepted.', 400);
    }

    if (dailyRatePkr !== undefined && parsePositiveNumber(dailyRatePkr, 2_000_000) === null) {
      return jsonError('dailyRatePkr must be positive.', 400);
    }

    const sql = getNeonSqlClient();
    const isAdmin = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';

    const cleanModStatus =
      isAdmin &&
      typeof moderationStatus === 'string' &&
      ['APPROVED', 'PENDING_APPROVAL', 'SUSPICIOUS', 'REJECTED', 'CHANGES_REQUESTED', 'SUSPENDED'].includes(moderationStatus)
        ? moderationStatus
        : null;
    const cleanAdTier =
      isAdmin && typeof adTier === 'string' && ['FEATURED', 'NORMAL'].includes(adTier.toUpperCase())
        ? adTier.toUpperCase()
        : null;

    const isPartnerContentEdit =
      !isAdmin &&
      (title !== undefined ||
        dailyRatePkr !== undefined ||
        description !== undefined ||
        city !== undefined ||
        category !== undefined);

    if (isPartnerContentEdit) {
      const editSafety = checkListingContentSafety([
        title ? String(title) : '',
        category ? String(category) : '',
        description ? String(description) : '',
      ]);
      if (editSafety.flagged) {
        await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS safety_warning_note TEXT;`.catch(() => {});
        const warningMsg = `Attempted prohibited word(s) on edit: ${editSafety.matchedWords.join(', ')} (${editSafety.reason}) on ${new Date().toISOString().slice(0, 10)}`;
        await sql`
          UPDATE users
          SET listing_approval_mode = 'MANUAL',
              safety_warning_note = ${warningMsg},
              updated_at = NOW()
          WHERE id = ${session.id}::uuid;
        `.catch(() => {});
        return jsonError(
          `⚠️ Harmful or prohibited word(s) detected: "${editSafety.matchedWords.join(', ')}". Please remove these words before saving.`,
          400
        );
      }
    }

    const safeStaffId = isValidUuid(session.id) ? session.id : null;
    await sql`
      ALTER TABLE vehicle_listings
      ADD COLUMN IF NOT EXISTS moderation_note TEXT,
      ADD COLUMN IF NOT EXISTS was_previously_approved BOOLEAN DEFAULT false,
      ADD COLUMN IF NOT EXISTS content_edited_since_approval BOOLEAN DEFAULT false,
      ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS approved_by_id TEXT,
      ADD COLUMN IF NOT EXISTS approved_by_name TEXT,
      ADD COLUMN IF NOT EXISTS approved_by_role TEXT,
      ADD COLUMN IF NOT EXISTS approval_source TEXT,
      ADD COLUMN IF NOT EXISTS ad_tier TEXT DEFAULT 'NORMAL';
    `.catch(() => {});

    let updated;
    try {
      updated = await sql`
        UPDATE vehicle_listings
        SET
          is_paused = COALESCE(${
            typeof isPaused === 'boolean'
              ? isPaused
              : cleanModStatus === 'APPROVED'
              ? false
              : cleanModStatus && ['REJECTED', 'CHANGES_REQUESTED', 'SUSPENDED'].includes(cleanModStatus)
              ? true
              : isPartnerContentEdit
              ? true
              : null
          }, is_paused),
          pause_reason = CASE
            WHEN ${cleanModStatus === 'APPROVED'} THEN NULL
            ELSE COALESCE(${
              pauseReason !== undefined
                ? sanitizePlainText(pauseReason, 100)
                : cleanModStatus === 'REJECTED' && cleanModerationNote
                ? sanitizePlainText(cleanModerationNote, 100)
                : isPartnerContentEdit
                ? 'Edited — Pending Re-Approval'
                : null
            }, pause_reason)
          END,
          moderation_status = COALESCE(${cleanModStatus || (isPartnerContentEdit ? 'PENDING_APPROVAL' : null)}, moderation_status),
          moderation_note = CASE
            WHEN ${cleanModStatus === 'APPROVED'} THEN NULL
            WHEN ${cleanModerationNote !== null} THEN ${cleanModerationNote}
            ELSE moderation_note
          END,
          approval_status = COALESCE(${cleanModStatus === 'APPROVED' ? 'APPROVED' : cleanModStatus === 'REJECTED' ? 'REJECTED' : null}, approval_status),
          is_suspicious = COALESCE(${cleanModStatus === 'APPROVED' ? false : null}, is_suspicious),
          was_previously_approved = CASE WHEN ${cleanModStatus === 'APPROVED'} THEN true ELSE was_previously_approved END,
          content_edited_since_approval = CASE WHEN ${isPartnerContentEdit} THEN true WHEN ${cleanModStatus === 'APPROVED'} THEN false ELSE content_edited_since_approval END,
          published_at = CASE WHEN ${cleanModStatus === 'APPROVED'} AND published_at IS NULL THEN NOW() ELSE published_at END,
          approved_by_id = CASE WHEN ${cleanModStatus !== null && safeStaffId !== null} THEN ${safeStaffId} ELSE approved_by_id END,
          approved_by_name = CASE WHEN ${cleanModStatus !== null} THEN ${session.name || session.email || 'Staff'} ELSE approved_by_name END,
          approved_by_role = CASE WHEN ${cleanModStatus !== null} THEN ${session.role} ELSE approved_by_role END,
          approval_source = CASE WHEN ${cleanModStatus === 'APPROVED'} THEN ${session.role === 'AGENT' ? 'MANUAL_AGENT' : 'MANUAL_ADMIN'} ELSE approval_source END,
          ad_tier = COALESCE(${cleanAdTier}, ad_tier),
          is_featured = COALESCE(${cleanAdTier ? cleanAdTier === 'FEATURED' : null}, is_featured),
          daily_rate_pkr = COALESCE(${dailyRatePkr !== undefined ? parsePositiveNumber(dailyRatePkr, 2_000_000) : null}, daily_rate_pkr),
          title = COALESCE(${title ? sanitizePlainText(title, 150) : null}, title),
          city = COALESCE(${city ? sanitizePlainText(city, 50) : null}, city),
          category = COALESCE(${category ? sanitizePlainText(category, 50) : null}, category),
          transmission = COALESCE(${transmission ? sanitizePlainText(transmission, 20) : null}, transmission),
          seats = COALESCE(${seats !== undefined ? parseIntInRange(seats, 1, 60) : null}, seats),
          description = COALESCE(${description !== undefined ? sanitizePlainText(description, 2000) : null}, description),
          youtube_url = COALESCE(${youtubeUrl !== undefined ? (youtubeUrl ? String(youtubeUrl).trim() : null) : null}, youtube_url),
          updated_at = NOW()
        WHERE id = ${params.id}::uuid
          AND (${isAdmin} OR (${safeStaffId}::uuid IS NOT NULL AND owner_id = ${safeStaffId}::uuid))
        RETURNING *;
      `;
    } catch {
      updated = await sql`
        UPDATE vehicle_listings
        SET
          is_paused = COALESCE(${
            typeof isPaused === 'boolean'
              ? isPaused
              : cleanModStatus === 'APPROVED'
              ? false
              : cleanModStatus && ['REJECTED', 'CHANGES_REQUESTED', 'SUSPENDED'].includes(cleanModStatus)
              ? true
              : isPartnerContentEdit
              ? true
              : null
          }, is_paused),
          pause_reason = CASE
            WHEN ${cleanModStatus === 'APPROVED'} THEN NULL
            ELSE COALESCE(${
              pauseReason !== undefined
                ? sanitizePlainText(pauseReason, 100)
                : cleanModStatus === 'REJECTED' && cleanModerationNote
                ? sanitizePlainText(cleanModerationNote, 100)
                : isPartnerContentEdit
                ? 'Edited — Pending Re-Approval'
                : null
            }, pause_reason)
          END,
          moderation_status = COALESCE(${cleanModStatus || (isPartnerContentEdit ? 'PENDING_APPROVAL' : null)}, moderation_status),
          moderation_note = CASE
            WHEN ${cleanModStatus === 'APPROVED'} THEN NULL
            WHEN ${cleanModerationNote !== null} THEN ${cleanModerationNote}
            ELSE moderation_note
          END,
          approval_status = COALESCE(${cleanModStatus === 'APPROVED' ? 'APPROVED' : cleanModStatus === 'REJECTED' ? 'REJECTED' : null}, approval_status),
          is_suspicious = COALESCE(${cleanModStatus === 'APPROVED' ? false : null}, is_suspicious),
          ad_tier = COALESCE(${cleanAdTier}, ad_tier),
          is_featured = COALESCE(${cleanAdTier ? cleanAdTier === 'FEATURED' : null}, is_featured),
          daily_rate_pkr = COALESCE(${dailyRatePkr !== undefined ? parsePositiveNumber(dailyRatePkr, 2_000_000) : null}, daily_rate_pkr),
          title = COALESCE(${title ? sanitizePlainText(title, 150) : null}, title),
          city = COALESCE(${city ? sanitizePlainText(city, 50) : null}, city),
          category = COALESCE(${category ? sanitizePlainText(category, 50) : null}, category),
          transmission = COALESCE(${transmission ? sanitizePlainText(transmission, 20) : null}, transmission),
          seats = COALESCE(${seats !== undefined ? parseIntInRange(seats, 1, 60) : null}, seats),
          description = COALESCE(${description !== undefined ? sanitizePlainText(description, 2000) : null}, description),
          youtube_url = COALESCE(${youtubeUrl !== undefined ? (youtubeUrl ? String(youtubeUrl).trim() : null) : null}, youtube_url),
          updated_at = NOW()
        WHERE id = ${params.id}::uuid
          AND (${isAdmin} OR (${safeStaffId}::uuid IS NOT NULL AND owner_id = ${safeStaffId}::uuid))
        RETURNING *;
      `;
    }

    if (updated.length === 0) {
      return jsonError('Listing not found or unauthorized.', 404);
    }

    if (cleanModStatus === 'REJECTED' && updated[0].owner_id) {
      const reasonText = cleanModerationNote || 'Listing did not meet marketplace guidelines.';
      await sql`
        INSERT INTO notifications (user_id, title, body, category, is_read)
        VALUES (
          ${updated[0].owner_id}::uuid,
          ${`Listing Cancelled: ${updated[0].title || 'Vehicle'}`},
          ${`Your listing was rejected by ${session.role === 'AGENT' ? 'Agent' : 'Super Admin'}. Reason: ${reasonText}`},
          'LISTING',
          false
        );
      `.catch(() => {});
    }

    return NextResponse.json({ success: true, listing: updated[0] }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to update listing.');
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['LISTER', 'PROVIDER', 'SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  if (!isValidUuid(params.id)) {
    return jsonError('Invalid listing ID format.', 400);
  }

  try {
    const sql = getNeonSqlClient();
    const isAdmin = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';

    const deleted = await sql`
      DELETE FROM vehicle_listings
      WHERE id = ${params.id}::uuid
        AND (${isAdmin} OR owner_id = ${session.id}::uuid)
      RETURNING id;
    `;

    if (deleted.length === 0) {
      return jsonError('Listing not found or unauthorized.', 404);
    }

    return NextResponse.json({ success: true, deletedId: params.id }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to delete listing.');
  }
}
