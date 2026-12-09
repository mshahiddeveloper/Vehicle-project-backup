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
      isFeatured,
    } = body as Record<string, unknown>;

    const isAdmin = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';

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
        await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS safety_warning_note TEXT;`.catch(() => { });
        const warningMsg = `Attempted prohibited word(s) on edit: ${editSafety.matchedWords.join(', ')} (${editSafety.reason}) on ${new Date().toISOString().slice(0, 10)}`;
        await sql`
          UPDATE users
          SET listing_approval_mode = 'MANUAL',
              safety_warning_note = ${warningMsg},
              updated_at = NOW()
          WHERE id = ${session.id}::uuid;
        `.catch(() => { });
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
      ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS approved_by_id TEXT,
      ADD COLUMN IF NOT EXISTS approved_by_name TEXT,
      ADD COLUMN IF NOT EXISTS approved_by_role TEXT,
      ADD COLUMN IF NOT EXISTS approval_source TEXT,
      ADD COLUMN IF NOT EXISTS ad_tier TEXT DEFAULT 'NORMAL',
      ADD COLUMN IF NOT EXISTS featured_activated_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS featured_expires_at TIMESTAMPTZ;
    `.catch(() => { });

    const whereAuthorized = isAdmin
      ? sql`id = ${params.id}::uuid`
      : safeStaffId
        ? sql`id = ${params.id}::uuid AND owner_id = ${safeStaffId}::uuid`
        : null;

    if (!whereAuthorized) {
      return jsonError('Unauthorized.', 403);
    }

    let updated: any[] = [];

    if (typeof isFeatured === 'boolean' && !isAdmin) {
      if (isFeatured) {
        const subRows = await sql`
          SELECT s.id, s.status, s.expires_at, COALESCE(s.featured_quota, 0) as featured_quota,
                 COALESCE(p.featured_duration_days, 30) as featured_duration_days
          FROM user_subscriptions s
          LEFT JOIN subscription_plans p ON p.id = s.plan_id
          WHERE s.user_id = ${session.id}::uuid
            AND s.status = 'ACTIVE'
            AND (s.expires_at IS NULL OR s.expires_at > NOW())
          ORDER BY s.created_at DESC
          LIMIT 1;
        `.catch(() => []);
        const activeSub = subRows[0];
        const allowedFeatured = Number(activeSub?.featured_quota || 0);
        if (!activeSub || allowedFeatured <= 0) {
          return jsonError('No Featured Ads quota on your active subscription. Upgrade or add Featured Ads in /subscription.', 403);
        }
        const usedRows = await sql`
          SELECT COUNT(*)::int as cnt FROM vehicle_listings
          WHERE owner_id = ${session.id}::uuid AND id <> ${params.id}::uuid AND (is_featured = true OR ad_tier = 'FEATURED');
        `;
        const usedCount = Number(usedRows[0]?.cnt || 0);
        if (usedCount >= allowedFeatured) {
          return jsonError(`Featured Ads limit reached (${usedCount}/${allowedFeatured}). Un-feature another listing or upgrade your plan.`, 403);
        }
        const featDays = Math.max(1, Number(activeSub.featured_duration_days || 30));
        const featRows = await sql`
          UPDATE vehicle_listings
          SET is_featured = true,
              ad_tier = 'FEATURED',
              featured_activated_at = COALESCE(featured_activated_at, NOW()),
              featured_expires_at = COALESCE(featured_expires_at, NOW() + (${featDays} * INTERVAL '1 day')),
              updated_at = NOW()
          WHERE id = ${params.id}::uuid AND owner_id = ${safeStaffId}::uuid
          RETURNING *;
        `;
        if (featRows.length === 0) {
          return jsonError('Listing not found or unauthorized.', 404);
        }
        return NextResponse.json({ success: true, listing: featRows[0] }, { headers: NO_STORE_HEADERS });
      } else {
        // Keep featured_activated_at intact so deactivating & re-activating cannot jump the queue
        const unfeatRows = await sql`
          UPDATE vehicle_listings
          SET is_featured = false,
              ad_tier = 'NORMAL',
              updated_at = NOW()
          WHERE id = ${params.id}::uuid AND owner_id = ${safeStaffId}::uuid
          RETURNING *;
        `;
        if (unfeatRows.length === 0) {
          return jsonError('Listing not found or unauthorized.', 404);
        }
        return NextResponse.json({ success: true, listing: unfeatRows[0] }, { headers: NO_STORE_HEADERS });
      }
    }

    if (cleanModStatus === 'APPROVED') {
      const ownerSubCheck = await sql`
        SELECT u.role, s.status, s.expires_at
        FROM vehicle_listings v
        JOIN users u ON u.id = v.owner_id
        LEFT JOIN LATERAL (
          SELECT status, expires_at
          FROM user_subscriptions
          WHERE user_id = v.owner_id
          ORDER BY created_at DESC
          LIMIT 1
        ) s ON true
        WHERE v.id = ${params.id}::uuid
        LIMIT 1;
      `;
      if (ownerSubCheck.length > 0) {
        const ow = ownerSubCheck[0];
        const isStaffOwner = ow.role === 'SUPER_ADMIN' || ow.role === 'AGENT';
        const hasActiveSub =
          ow.status === 'ACTIVE' &&
          (!ow.expires_at || new Date(ow.expires_at) > new Date());
        if (!isStaffOwner && !hasActiveSub) {
          return jsonError(
            `Cannot approve listing: Partner subscription is ${ow.status || 'PENDING'} (not ACTIVE).`,
            403
          );
        }
      }

      updated = isAdmin
        ? await sql`
            UPDATE vehicle_listings
            SET is_paused = false,
                pause_reason = NULL,
                moderation_status = 'APPROVED',
                moderation_note = NULL,
                approval_status = 'APPROVED',
                is_suspicious = false,
                updated_at = NOW()
            WHERE id = ${params.id}::uuid
            RETURNING *;
          `
        : await sql`
            UPDATE vehicle_listings
            SET is_paused = false,
                pause_reason = NULL,
                moderation_status = 'APPROVED',
                moderation_note = NULL,
                approval_status = 'APPROVED',
                is_suspicious = false,
                updated_at = NOW()
            WHERE id = ${params.id}::uuid AND owner_id = ${safeStaffId}::uuid
            RETURNING *;
          `;

      if (updated.length > 0) {
        const approverName = session.name || session.email || 'Staff';
        const approverRole = session.role;
        const appSource = session.role === 'AGENT' ? 'MANUAL_AGENT' : 'MANUAL_ADMIN';
        await sql`
          UPDATE vehicle_listings
          SET was_previously_approved = true,
              content_edited_since_approval = false,
              published_at = COALESCE(published_at, NOW()),
              approved_at = NOW(),
              approved_by_name = ${approverName},
              approved_by_role = ${approverRole},
              approval_source = ${appSource}
          WHERE id = ${params.id}::uuid;
        `.catch(() => { });
        if (safeStaffId) {
          await sql`
            UPDATE vehicle_listings SET approved_by_id = ${safeStaffId} WHERE id = ${params.id}::uuid;
          `.catch(() => { });
        }
      }
    } else if (cleanModStatus === 'REJECTED') {
      const reasonShort = cleanModerationNote ? sanitizePlainText(cleanModerationNote, 100) : 'Rejected by Admin/Agent';
      updated = await sql`
        UPDATE vehicle_listings
        SET is_paused = true,
            pause_reason = ${reasonShort},
            moderation_status = 'REJECTED',
            moderation_note = ${cleanModerationNote || reasonShort},
            approval_status = 'REJECTED',
            updated_at = NOW()
        WHERE id = ${params.id}::uuid
        RETURNING *;
      `;
      if (updated.length > 0) {
        const approverName = session.name || session.email || 'Staff';
        await sql`
          UPDATE vehicle_listings
          SET approved_at = NOW(),
              approved_by_name = ${approverName},
              approved_by_role = ${session.role}
          WHERE id = ${params.id}::uuid;
        `.catch(() => { });
      }
    } else {
      const nextPaused =
        typeof isPaused === 'boolean'
          ? isPaused
          : cleanModStatus && ['CHANGES_REQUESTED', 'SUSPENDED'].includes(cleanModStatus)
            ? true
            : isPartnerContentEdit
              ? true
              : null;
      const nextPauseReason =
        pauseReason !== undefined
          ? sanitizePlainText(pauseReason, 100)
          : isPartnerContentEdit
            ? 'Edited — Pending Re-Approval'
            : null;
      const nextModStatus = cleanModStatus || (isPartnerContentEdit ? 'PENDING_APPROVAL' : null);
      const nextDaily = dailyRatePkr !== undefined ? parsePositiveNumber(dailyRatePkr, 2_000_000) : null;
      const nextTitle = title ? sanitizePlainText(title, 150) : null;
      const nextCity = city ? sanitizePlainText(city, 50) : null;
      const nextCat = category ? sanitizePlainText(category, 50) : null;
      const nextTrans = transmission ? sanitizePlainText(transmission, 20) : null;
      const nextSeats = seats !== undefined ? parseIntInRange(seats, 1, 60) : null;
      const nextDesc = description !== undefined ? sanitizePlainText(description, 2000) : null;
      const nextYt = youtubeUrl !== undefined ? (youtubeUrl ? String(youtubeUrl).trim() : null) : null;
      const nextFeatured = cleanAdTier ? cleanAdTier === 'FEATURED' : null;

      updated = isAdmin
        ? await sql`
            UPDATE vehicle_listings
            SET
              is_paused = COALESCE(${nextPaused}::boolean, is_paused),
              pause_reason = COALESCE(${nextPauseReason}::text, pause_reason),
              moderation_status = COALESCE(${nextModStatus}::text, moderation_status),
              ad_tier = COALESCE(${cleanAdTier}::text, ad_tier),
              is_featured = COALESCE(${nextFeatured}::boolean, is_featured),
              daily_rate_pkr = COALESCE(${nextDaily}::numeric, daily_rate_pkr),
              title = COALESCE(${nextTitle}::text, title),
              city = COALESCE(${nextCity}::text, city),
              category = COALESCE(${nextCat}::text, category),
              transmission = COALESCE(${nextTrans}::text, transmission),
              seats = COALESCE(${nextSeats}::int, seats),
              description = COALESCE(${nextDesc}::text, description),
              youtube_url = COALESCE(${nextYt}::text, youtube_url),
              updated_at = NOW()
            WHERE id = ${params.id}::uuid
            RETURNING *;
          `
        : await sql`
            UPDATE vehicle_listings
            SET
              is_paused = COALESCE(${nextPaused}::boolean, is_paused),
              pause_reason = COALESCE(${nextPauseReason}::text, pause_reason),
              moderation_status = COALESCE(${nextModStatus}::text, moderation_status),
              daily_rate_pkr = COALESCE(${nextDaily}::numeric, daily_rate_pkr),
              title = COALESCE(${nextTitle}::text, title),
              city = COALESCE(${nextCity}::text, city),
              category = COALESCE(${nextCat}::text, category),
              transmission = COALESCE(${nextTrans}::text, transmission),
              seats = COALESCE(${nextSeats}::int, seats),
              description = COALESCE(${nextDesc}::text, description),
              youtube_url = COALESCE(${nextYt}::text, youtube_url),
              updated_at = NOW()
            WHERE id = ${params.id}::uuid AND owner_id = ${safeStaffId}::uuid
            RETURNING *;
          `;
    }

    if (updated.length === 0) {
      return jsonError('Listing not found or unauthorized.', 404);
    }

    if (cleanModStatus === 'APPROVED' && updated[0].owner_id) {
      await sql`
        INSERT INTO notifications (user_id, type, title, message, link_url)
        VALUES (
          ${updated[0].owner_id}::uuid,
          'LISTING_UPDATE',
          ${`Listing approved: ${updated[0].title || 'Vehicle'}`},
          'Your vehicle is now live on the marketplace.',
          '/lister?tab=fleet'
        );
      `.catch(() => { });
    }

    if (cleanModStatus === 'REJECTED' && updated[0].owner_id) {
      const reasonText = cleanModerationNote || 'Listing did not meet marketplace guidelines.';
      await sql`
        INSERT INTO notifications (user_id, type, title, message, link_url)
        VALUES (
          ${updated[0].owner_id}::uuid,
          'LISTING_UPDATE',
          ${`Listing rejected: ${updated[0].title || 'Vehicle'}`},
          ${`Reason: ${reasonText}. You can edit and resubmit your listing.`},
          '/lister?tab=fleet'
        );
      `.catch(() => { });
    }

    return NextResponse.json({ success: true, listing: updated[0] }, { headers: NO_STORE_HEADERS });
  } catch (error: any) {
    if (session.role === 'SUPER_ADMIN' || session.role === 'AGENT') {
      const detail = error?.message ? String(error.message).slice(0, 220) : 'Unknown DB error';
      return jsonError(`Failed to update listing: ${detail}`, 500);
    }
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
