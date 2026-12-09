import { NextRequest, NextResponse } from 'next/server';
import { ensureLegacyUserRow } from '@/lib/legacyUserMirror';
import { getNeonSqlClient } from '@/lib/db';
import { getSessionFromRequest } from '@/lib/session';
import { isValidYouTubeUrl } from '@/lib/youtubeHelper';
import {
  checkListingContentSafety,
  DEFAULT_LISTING_MODERATION_POLICY,
} from '@/lib/listingModeration';
import {
  jsonError,
  safeApiError,
  requireRoles,
  validateCsrfOrigin,
  isValidUuid,
  sanitizePlainText,
  sanitizeSafeUrl,
  parsePositiveNumber,
  parseNonNegativeNumber,
  parseIntInRange,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, max-age=0',
  Pragma: 'no-cache',
};

/**
 * GET /api/listings - Fetch active vehicle listings (or owner's/admin's listings) from Neon DB
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const city = searchParams.get('city') ? sanitizePlainText(searchParams.get('city'), 50) : null;
    const category = searchParams.get('category') ? sanitizePlainText(searchParams.get('category'), 50) : null;
    const ownerId = searchParams.get('ownerId');
    const statusFilter = searchParams.get('status') ? sanitizePlainText(searchParams.get('status'), 40) : null;
    const requestedIncludePaused = searchParams.get('includePaused') === 'true';

    if (ownerId && !isValidUuid(ownerId)) {
      return jsonError('Invalid ownerId UUID format.', 400);
    }

    const session = await getSessionFromRequest(req);
    const isStaff = session?.role === 'SUPER_ADMIN' || session?.role === 'AGENT';
    const isOwnerQuery = Boolean(ownerId && session?.id === ownerId);
    const canSeePaused = isStaff || isOwnerQuery;
    const includePaused = requestedIncludePaused && canSeePaused;

    const sql = getNeonSqlClient();

    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS safety_warning_note TEXT;`.catch(() => {});
    await sql`
      ALTER TABLE vehicle_listings
      ADD COLUMN IF NOT EXISTS approved_by_name TEXT,
      ADD COLUMN IF NOT EXISTS approved_by_role TEXT,
      ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS featured_activated_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS featured_expires_at TIMESTAMPTZ;
    `.catch(() => {});

    // Auto-expire featured listings whose featured duration has elapsed
    await sql`
      UPDATE vehicle_listings
      SET is_featured = false,
          ad_tier = 'NORMAL',
          updated_at = NOW()
      WHERE (is_featured = true OR ad_tier = 'FEATURED')
        AND featured_expires_at IS NOT NULL
        AND featured_expires_at <= NOW();
    `.catch(() => {});

    // Auto-promote clean paid-subscriber listings whose scheduled auto_approve_at has elapsed
    await sql`
      UPDATE vehicle_listings
      SET moderation_status = 'APPROVED',
          approval_status = 'APPROVED',
          is_paused = false,
          pause_reason = NULL,
          updated_at = NOW()
      WHERE is_suspicious = false
        AND moderation_status = 'PENDING_APPROVAL'
        AND auto_approve_at IS NOT NULL
        AND auto_approve_at <= NOW();
    `.catch(() => {});

    let rows;
    if (ownerId) {
      rows = await sql`
        SELECT
          v.id, v.owner_id, v.title, v.brand, v.model, v.model_year, v.category,
          v.registration_number, v.city, v.pickup_address, v.daily_rate_pkr,
          v.weekly_rate_pkr, v.monthly_rate_pkr, v.with_driver_rate_pkr,
          v.with_driver, v.transmission, v.fuel_type, v.seats, v.color,
          v.description, v.features, v.unavailable_dates,
          v.is_paused, v.pause_reason, v.is_featured, v.approval_status,
          v.moderation_status, v.is_suspicious, v.flagged_words, v.moderation_note, v.ad_tier, v.auto_approve_at,
          v.image_gallery, v.youtube_url, v.created_at, v.updated_at,
          v.approved_by_name, v.approved_by_role, v.approved_at,
          v.featured_activated_at, v.featured_expires_at, v.published_at,
          u.full_name as owner_name, u.business_name, u.phone as owner_phone, u.city as owner_city,
          COALESCE(u.listing_approval_mode, 'GLOBAL') as owner_approval_mode, u.safety_warning_note as owner_safety_warning,
          sub.subscription_status, sub.subscription_expires_at
        FROM vehicle_listings v
        LEFT JOIN users u ON u.id = v.owner_id
        LEFT JOIN LATERAL (
          SELECT status AS subscription_status, expires_at AS subscription_expires_at
          FROM user_subscriptions
          WHERE user_id = v.owner_id
          ORDER BY created_at DESC
          LIMIT 1
        ) sub ON true
        WHERE v.owner_id = ${ownerId}::uuid
          AND (${canSeePaused} OR (v.is_paused = false AND COALESCE(v.moderation_status, 'APPROVED') = 'APPROVED' AND COALESCE(u.is_blocked, false) = false AND COALESCE(u.is_deactivated, false) = false))
        ORDER BY (CASE WHEN v.ad_tier = 'FEATURED' OR v.is_featured = true THEN 0 ELSE 1 END) ASC, v.created_at DESC;
      `;
    } else if (city && city !== 'All Cities' && city !== 'All') {
      rows = await sql`
        SELECT
          v.id, v.owner_id, v.title, v.brand, v.model, v.model_year, v.category,
          v.registration_number, v.city, v.pickup_address, v.daily_rate_pkr,
          v.weekly_rate_pkr, v.monthly_rate_pkr, v.with_driver_rate_pkr,
          v.with_driver, v.transmission, v.fuel_type, v.seats, v.color,
          v.description, v.features, v.unavailable_dates,
          v.is_paused, v.pause_reason, v.is_featured, v.approval_status,
          v.moderation_status, v.is_suspicious, v.flagged_words, v.moderation_note, v.ad_tier, v.auto_approve_at,
          v.image_gallery, v.youtube_url, v.created_at, v.updated_at,
          v.approved_by_name, v.approved_by_role, v.approved_at,
          v.featured_activated_at, v.featured_expires_at, v.published_at,
          u.full_name as owner_name, u.business_name, u.phone as owner_phone, u.city as owner_city,
          COALESCE(u.listing_approval_mode, 'GLOBAL') as owner_approval_mode, u.safety_warning_note as owner_safety_warning,
          sub.subscription_status, sub.subscription_expires_at
        FROM vehicle_listings v
        LEFT JOIN users u ON u.id = v.owner_id
        LEFT JOIN LATERAL (
          SELECT status AS subscription_status, expires_at AS subscription_expires_at
          FROM user_subscriptions
          WHERE user_id = v.owner_id
          ORDER BY created_at DESC
          LIMIT 1
        ) sub ON true
        WHERE (${includePaused} OR (v.is_paused = false AND COALESCE(v.moderation_status, 'APPROVED') = 'APPROVED' AND COALESCE(u.is_blocked, false) = false AND COALESCE(u.is_deactivated, false) = false))
          AND (${!(statusFilter && canSeePaused)} OR COALESCE(v.moderation_status, v.approval_status, 'PENDING_APPROVAL') = ${statusFilter})
          AND LOWER(v.city) = LOWER(${city})
        ORDER BY (CASE WHEN ${statusFilter === 'PENDING_APPROVAL'} THEN 0 WHEN v.ad_tier = 'FEATURED' OR v.is_featured = true THEN 0 ELSE 1 END) ASC, v.featured_activated_at DESC NULLS LAST, COALESCE(v.published_at, v.reactivated_at, v.updated_at, v.created_at) DESC
        LIMIT ${includePaused ? 500 : 100};
      `;
    } else {
      rows = await sql`
        SELECT
          v.id, v.owner_id, v.title, v.brand, v.model, v.model_year, v.category,
          v.registration_number, v.city, v.pickup_address, v.daily_rate_pkr,
          v.weekly_rate_pkr, v.monthly_rate_pkr, v.with_driver_rate_pkr,
          v.with_driver, v.transmission, v.fuel_type, v.seats, v.color,
          v.description, v.features, v.unavailable_dates,
          v.is_paused, v.pause_reason, v.is_featured, v.approval_status,
          v.moderation_status, v.is_suspicious, v.flagged_words, v.moderation_note, v.ad_tier, v.auto_approve_at,
          v.image_gallery, v.youtube_url, v.created_at, v.updated_at,
          v.approved_by_name, v.approved_by_role, v.approved_at,
          v.featured_activated_at, v.featured_expires_at, v.published_at,
          u.full_name as owner_name, u.business_name, u.phone as owner_phone, u.city as owner_city,
          COALESCE(u.listing_approval_mode, 'GLOBAL') as owner_approval_mode, u.safety_warning_note as owner_safety_warning,
          sub.subscription_status, sub.subscription_expires_at
        FROM vehicle_listings v
        LEFT JOIN users u ON u.id = v.owner_id
        LEFT JOIN LATERAL (
          SELECT status AS subscription_status, expires_at AS subscription_expires_at
          FROM user_subscriptions
          WHERE user_id = v.owner_id
          ORDER BY created_at DESC
          LIMIT 1
        ) sub ON true
        WHERE (${includePaused} OR (v.is_paused = false AND COALESCE(v.moderation_status, 'APPROVED') = 'APPROVED' AND COALESCE(u.is_blocked, false) = false AND COALESCE(u.is_deactivated, false) = false))
          AND (${!(statusFilter && canSeePaused)} OR COALESCE(v.moderation_status, v.approval_status, 'PENDING_APPROVAL') = ${statusFilter})
        ORDER BY (CASE WHEN ${statusFilter === 'PENDING_APPROVAL'} THEN 0 WHEN v.ad_tier = 'FEATURED' OR v.is_featured = true THEN 0 ELSE 1 END) ASC, v.featured_activated_at DESC NULLS LAST, COALESCE(v.published_at, v.reactivated_at, v.updated_at, v.created_at) DESC
        LIMIT ${includePaused ? 500 : 100};
      `;
    }

    const filtered = category && category !== 'All' && category !== 'All Cars'
      ? rows.filter((r: any) => (r.category || '').toLowerCase().includes(category.toLowerCase()))
      : rows;

    const sanitizedRows = isStaff
      ? filtered
      : filtered.map(({ approved_by_name, approved_by_role, approved_at, ...rest }: any) => rest);

    return NextResponse.json(
      { success: true, listings: sanitizedRows, count: sanitizedRows.length },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to fetch listings.');
  }
}

/**
 * POST /api/listings - Create a new vehicle listing in Neon DB
 */
export async function POST(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['LISTER', 'PROVIDER', 'SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;
  await ensureLegacyUserRow(session).catch(() => {});

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const {
      title,
      brand,
      model,
      modelYear,
      category,
      registrationNumber,
      smartCardDocUrl,
      city,
      pickupAddress,
      dailyRatePkr,
      weeklyRatePkr,
      monthlyRatePkr,
      withDriverRatePkr,
      withDriver,
      transmission,
      fuelType,
      seats,
      color,
      description,
      features,
      unavailableDates,
      imageGallery,
      youtubeUrl,
      adTier,
    } = body as Record<string, unknown>;

    if (youtubeUrl && String(youtubeUrl).trim() && !isValidYouTubeUrl(String(youtubeUrl))) {
      return jsonError('Only valid YouTube video links (youtube.com or youtu.be) are accepted.', 400);
    }

    const cleanTitle = sanitizePlainText(title, 150);
    const cleanBrand = sanitizePlainText(brand, 50);
    const cleanModel = sanitizePlainText(model, 50);

    if (!cleanTitle && !(cleanBrand && cleanModel)) {
      return jsonError('Vehicle title or brand/model is required.', 400);
    }

    const parsedDailyRate = dailyRatePkr !== undefined ? parsePositiveNumber(dailyRatePkr, 2_000_000) : 6500;
    if (parsedDailyRate === null) {
      return jsonError('dailyRatePkr must be a positive number.', 400);
    }

    const parsedYear = modelYear !== undefined ? parseIntInRange(modelYear, 1980, 2030) : 2024;
    if (parsedYear === null) {
      return jsonError('modelYear must be an integer between 1980 and 2030.', 400);
    }

    const parsedSeats = seats !== undefined ? parseIntInRange(seats, 1, 60) : 5;
    if (parsedSeats === null) {
      return jsonError('seats must be an integer between 1 and 60.', 400);
    }

    const parsedWeekly = weeklyRatePkr !== undefined && weeklyRatePkr !== null ? parseNonNegativeNumber(weeklyRatePkr, 20_000_000) : null;
    const parsedMonthly = monthlyRatePkr !== undefined && monthlyRatePkr !== null ? parseNonNegativeNumber(monthlyRatePkr, 50_000_000) : null;
    const parsedDriverRate = withDriverRatePkr !== undefined && withDriverRatePkr !== null ? parseNonNegativeNumber(withDriverRatePkr, 500_000) : null;

    const sql = getNeonSqlClient();
    const targetCity = sanitizePlainText(city, 50) || session.city || 'Karachi';

    if (session.role !== 'SUPER_ADMIN' && session.role !== 'AGENT') {
      try {
        const policyRows = await sql`SELECT value FROM system_settings WHERE key = 'partner_city_policy' LIMIT 1;`;
        if (policyRows.length > 0 && policyRows[0].value?.partnerCityMode === 'SELECTED') {
          const allowed: string[] = Array.isArray(policyRows[0].value.allowedPartnerCities)
            ? policyRows[0].value.allowedPartnerCities
            : [];
          if (allowed.length > 0 && !allowed.some((c) => String(c).toLowerCase() === targetCity.toLowerCase())) {
            return jsonError(
              `Listing in ${targetCity} is restricted by Admin. Allowed partner cities: ${allowed.join(', ')}.`,
              403
            );
          }
        }
      } catch {}
    }

    const resolvedTitle = cleanTitle || `${cleanBrand} ${cleanModel} ${parsedYear}`.trim();
    const images: string[] = [];
    if (Array.isArray(imageGallery)) {
      for (const u of imageGallery.slice(0, 15)) {
        if (u !== undefined && u !== null && String(u).trim() !== '') {
          const rawStr = String(u).trim();
          const isSafeBase64Image =
            /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(rawStr) &&
            rawStr.length <= 2_000_000;
          const safeImg = isSafeBase64Image ? rawStr : sanitizeSafeUrl(rawStr, 2000);
          if (!safeImg) {
            return jsonError('Invalid URL in imageGallery. Only https://, relative /, or standard image uploads are allowed.', 400);
          }
          images.push(safeImg);
        }
      }
    }
    if (images.length === 0) {
      return jsonError('At least one vehicle image is required.', 400);
    }
    let cleanSmartCardUrl: string | null = null;
    if (smartCardDocUrl !== undefined && smartCardDocUrl !== null && String(smartCardDocUrl).trim() !== '') {
      cleanSmartCardUrl = sanitizeSafeUrl(smartCardDocUrl, 500);
      if (!cleanSmartCardUrl) {
        return jsonError('Invalid smartCardDocUrl. Only https:// or relative / paths are allowed.', 400);
      }
    }
    const cleanFeatures: string[] = Array.isArray(features)
      ? features.map((f) => sanitizePlainText(f, 80)).filter(Boolean).slice(0, 30)
      : [];
    const cleanUnavailable: string[] = Array.isArray(unavailableDates)
      ? unavailableDates.map((d) => sanitizePlainText(d, 30)).filter(Boolean).slice(0, 365)
      : [];

    // Content Safety Filter + Auto-Approval Policy Check
    const safety = checkListingContentSafety([
      resolvedTitle,
      cleanBrand,
      cleanModel,
      sanitizePlainText(category, 50),
      sanitizePlainText(pickupAddress, 250),
      description ? sanitizePlainText(description, 2000) : '',
      cleanFeatures,
    ]);

    if (safety.flagged) {
      await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS safety_warning_note TEXT;`.catch(() => {});
    await sql`
      ALTER TABLE vehicle_listings
      ADD COLUMN IF NOT EXISTS approved_by_name TEXT,
      ADD COLUMN IF NOT EXISTS approved_by_role TEXT,
      ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS featured_activated_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS featured_expires_at TIMESTAMPTZ;
    `.catch(() => {});

    // Auto-expire featured listings whose featured duration has elapsed
    await sql`
      UPDATE vehicle_listings
      SET is_featured = false,
          ad_tier = 'NORMAL',
          updated_at = NOW()
      WHERE (is_featured = true OR ad_tier = 'FEATURED')
        AND featured_expires_at IS NOT NULL
        AND featured_expires_at <= NOW();
    `.catch(() => {});
      const warningMsg = `Attempted prohibited word(s): ${safety.matchedWords.join(', ')} (${safety.reason}) on ${new Date().toISOString().slice(0, 10)}`;
      await sql`
        UPDATE users
        SET listing_approval_mode = 'MANUAL',
            safety_warning_note = ${warningMsg},
            updated_at = NOW()
        WHERE id = ${session.id}::uuid;
      `.catch(() => {});
      return jsonError(
        `⚠️ Harmful or prohibited word(s) detected: "${safety.matchedWords.join(', ')}" (${safety.reason}). Please remove these words before posting. Your account has been placed on Manual Review.`,
        400
      );
    }

    let ownerSubActive = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';
    let ownerApprovalMode = 'GLOBAL';
    let activeSubQuota = 15;
    try {
      const uRows = await sql`SELECT COALESCE(listing_approval_mode, 'GLOBAL') as listing_approval_mode FROM users WHERE id = ${session.id}::uuid LIMIT 1;`;
      if (uRows[0]?.listing_approval_mode) {
        ownerApprovalMode = String(uRows[0].listing_approval_mode).toUpperCase();
      }
      const sRows = await sql`
        SELECT status, max_quota FROM user_subscriptions
        WHERE user_id = ${session.id}::uuid AND status = 'ACTIVE'::subscription_status_enum
          AND (expires_at IS NULL OR expires_at > NOW())
        ORDER BY created_at DESC LIMIT 1;
      `;
      if (sRows.length > 0) {
        ownerSubActive = true;
        activeSubQuota = Math.max(1, Number(sRows[0].max_quota || 2));
      }
    } catch {}

    const isDraftRequested = Boolean((body as Record<string, unknown>).isDraft);
    if (session.role !== 'SUPER_ADMIN' && session.role !== 'AGENT' && ownerSubActive && !isDraftRequested) {
      try {
        const countRows = await sql`
          SELECT COUNT(*)::int AS cnt
          FROM vehicle_listings
          WHERE owner_id = ${session.id}::uuid
            AND COALESCE(moderation_status, 'PENDING_APPROVAL') <> 'REJECTED';
        `;
        const usedCount = Number(countRows[0]?.cnt || 0);
        const effectiveQuota =
          session.role === 'DRIVER'
            ? Math.min(2, Math.max(1, activeSubQuota))
            : activeSubQuota;
        if (usedCount >= effectiveQuota) {
          return NextResponse.json(
            {
              success: false,
              code: 'QUOTA_REACHED',
              usedCount,
              maxQuota: effectiveQuota,
              error: `Listing limit reached (${usedCount}/${effectiveQuota} used). Please upgrade your subscription package to post more listings.`,
            },
            { status: 403, headers: NO_STORE_HEADERS }
          );
        }
      } catch {}
    }

    let modPolicy = DEFAULT_LISTING_MODERATION_POLICY;
    try {
      const mRows = await sql`SELECT value FROM system_settings WHERE key = 'listing_moderation_policy' LIMIT 1;`;
      if (mRows[0]?.value) {
        modPolicy = {
          autoApprovePaidSubscribers: Boolean(mRows[0].value.autoApprovePaidSubscribers),
          autoApproveDelayMinutes: Math.max(0, Number(mRows[0].value.autoApproveDelayMinutes || 0)),
        };
      }
    } catch {}

    const normalizedAdTier = String(adTier || 'NORMAL').toUpperCase() === 'FEATURED' ? 'FEATURED' : 'NORMAL';
    const isFeaturedBool = normalizedAdTier === 'FEATURED';

    // Individual partner setting overrides global policy
    const effectiveAutoApprove =
      ownerApprovalMode === 'AUTO'
        ? true
        : ownerApprovalMode === 'MANUAL'
        ? false
        : modPolicy.autoApprovePaidSubscribers;

    let moderationStatus = 'PENDING_APPROVAL';
    let approvalStatus = 'PENDING';
    let isPaused = true;
    let pauseReason: string | null = 'Awaiting Admin/Agent Approval';
    let autoApproveAt: string | null = null;
    let approvalSource: string | null = null;
    let wasPreviouslyApproved = false;
    let publishedAt: string | null = null;

    if (isDraftRequested || !ownerSubActive) {
      moderationStatus = ownerSubActive ? 'DRAFT' : 'PENDING_PAYMENT';
      approvalStatus = 'PENDING';
      isPaused = true;
      pauseReason = ownerSubActive
        ? 'Saved as Draft'
        : 'Subscription Required — Payment Due before publishing';
    } else if (safety.flagged) {
      moderationStatus = 'SUSPICIOUS';
      approvalStatus = 'PENDING';
      isPaused = true;
      pauseReason = safety.reason;
      autoApproveAt = null;
    } else if (ownerSubActive && effectiveAutoApprove) {
      if (modPolicy.autoApproveDelayMinutes <= 0) {
        moderationStatus = 'APPROVED';
        approvalStatus = 'APPROVED';
        isPaused = false;
        pauseReason = null;
        autoApproveAt = new Date().toISOString();
        approvalSource = 'AUTO_POLICY';
        wasPreviouslyApproved = true;
        publishedAt = new Date().toISOString();
      } else {
        moderationStatus = 'PENDING_APPROVAL';
        approvalStatus = 'PENDING';
        isPaused = true;
        pauseReason = `Auto-approves in ${modPolicy.autoApproveDelayMinutes} min`;
        autoApproveAt = new Date(Date.now() + modPolicy.autoApproveDelayMinutes * 60000).toISOString();
      }
    }

    const inserted = await sql`
      INSERT INTO vehicle_listings (
        owner_id, title, brand, model, model_year, category,
        registration_number, smart_card_doc_url, city, pickup_address,
        daily_rate_pkr, weekly_rate_pkr, monthly_rate_pkr, with_driver_rate_pkr,
        with_driver, transmission, fuel_type, seats, color,
        description, features, unavailable_dates, is_paused, pause_reason,
        is_featured, approval_status, moderation_status, is_suspicious,
        flagged_words, moderation_note, ad_tier, auto_approve_at,
        image_gallery, youtube_url
      ) VALUES (
        ${session.id}::uuid,
        ${resolvedTitle},
        ${cleanBrand || resolvedTitle.split(' ')[0] || 'Toyota'},
        ${cleanModel || resolvedTitle.split(' ').slice(1).join(' ') || 'Sedan'},
        ${parsedYear},
        ${sanitizePlainText(category, 50) || 'Sedan'},
        ${registrationNumber ? sanitizePlainText(registrationNumber, 50) : null},
        ${cleanSmartCardUrl},
        ${targetCity},
        ${sanitizePlainText(pickupAddress, 250) || `${targetCity} Central`},
        ${parsedDailyRate},
        ${parsedWeekly},
        ${parsedMonthly},
        ${parsedDriverRate},
        ${Boolean(withDriver)},
        ${sanitizePlainText(transmission, 20) || 'Automatic'},
        ${sanitizePlainText(fuelType, 20) || 'Petrol'},
        ${parsedSeats},
        ${color ? sanitizePlainText(color, 30) : null},
        ${description ? sanitizePlainText(description, 2000) : null},
        ${cleanFeatures},
        ${cleanUnavailable},
        ${isPaused},
        ${pauseReason},
        ${isFeaturedBool},
        ${approvalStatus},
        ${moderationStatus},
        ${safety.flagged},
        ${safety.matchedWords},
        ${safety.flagged ? safety.reason : null},
        ${normalizedAdTier},
        ${autoApproveAt},
        ${images},
        ${youtubeUrl ? String(youtubeUrl).trim() : null}
      )
      RETURNING *;
    `;

    return NextResponse.json(
      { success: true, listing: inserted[0], message: 'Vehicle listing published to Neon DB.' },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to create listing.');
  }
}

/**
 * PATCH /api/listings - Update or pause/unpause a vehicle listing
 */
export async function PATCH(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['LISTER', 'PROVIDER', 'SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const {
      id,
      isPaused,
      pauseReason,
      dailyRatePkr,
      weeklyRatePkr,
      monthlyRatePkr,
      withDriverRatePkr,
      title,
      brand,
      model,
      modelYear,
      city,
      pickupAddress,
      category,
      transmission,
      fuelType,
      seats,
      color,
      description,
      features,
      unavailableDates,
      imageGallery,
      youtubeUrl,
      withDriver,
      registrationNumber,
      isFeatured,
      approvalStatus,
    } = body as Record<string, unknown>;

    if (!isValidUuid(id)) {
      return jsonError('Valid listing UUID is required.', 400);
    }

    if (youtubeUrl && String(youtubeUrl).trim() && !isValidYouTubeUrl(String(youtubeUrl))) {
      return jsonError('Only valid YouTube video links are accepted.', 400);
    }

    const parsedDaily = dailyRatePkr !== undefined ? parsePositiveNumber(dailyRatePkr, 2_000_000) : null;
    if (dailyRatePkr !== undefined && parsedDaily === null) {
      return jsonError('dailyRatePkr must be positive.', 400);
    }

    const isAdmin = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';
    const sql = getNeonSqlClient();

    let cleanImages: string[] | null = null;
    if (Array.isArray(imageGallery)) {
      cleanImages = [];
      for (const u of imageGallery.slice(0, 15)) {
        if (u !== undefined && u !== null && String(u).trim() !== '') {
          const safeImg = sanitizeSafeUrl(u, 1000);
          if (!safeImg) {
            return jsonError('Invalid URL in imageGallery. Only https:// or relative / paths are allowed.', 400);
          }
          cleanImages.push(safeImg);
        }
      }
    }
    const cleanFeatures = Array.isArray(features)
      ? features.map((f) => sanitizePlainText(f, 80)).filter(Boolean).slice(0, 30)
      : null;
    const cleanUnavailable = Array.isArray(unavailableDates)
      ? unavailableDates.map((d) => sanitizePlainText(d, 30)).filter(Boolean).slice(0, 365)
      : null;

    const updated = await sql`
      UPDATE vehicle_listings
      SET
        is_paused = COALESCE(${typeof isPaused === 'boolean' ? isPaused : null}, is_paused),
        pause_reason = COALESCE(${pauseReason !== undefined ? sanitizePlainText(pauseReason, 100) : null}, pause_reason),
        daily_rate_pkr = COALESCE(${parsedDaily}, daily_rate_pkr),
        weekly_rate_pkr = COALESCE(${weeklyRatePkr !== undefined ? parseNonNegativeNumber(weeklyRatePkr, 20_000_000) : null}, weekly_rate_pkr),
        monthly_rate_pkr = COALESCE(${monthlyRatePkr !== undefined ? parseNonNegativeNumber(monthlyRatePkr, 50_000_000) : null}, monthly_rate_pkr),
        with_driver_rate_pkr = COALESCE(${withDriverRatePkr !== undefined ? parseNonNegativeNumber(withDriverRatePkr, 500_000) : null}, with_driver_rate_pkr),
        title = COALESCE(${title ? sanitizePlainText(title, 150) : null}, title),
        brand = COALESCE(${brand ? sanitizePlainText(brand, 50) : null}, brand),
        model = COALESCE(${model ? sanitizePlainText(model, 50) : null}, model),
        model_year = COALESCE(${modelYear !== undefined ? parseIntInRange(modelYear, 1980, 2030) : null}, model_year),
        city = COALESCE(${city ? sanitizePlainText(city, 50) : null}, city),
        pickup_address = COALESCE(${pickupAddress ? sanitizePlainText(pickupAddress, 250) : null}, pickup_address),
        category = COALESCE(${category ? sanitizePlainText(category, 50) : null}, category),
        transmission = COALESCE(${transmission ? sanitizePlainText(transmission, 20) : null}, transmission),
        fuel_type = COALESCE(${fuelType ? sanitizePlainText(fuelType, 20) : null}, fuel_type),
        seats = COALESCE(${seats !== undefined ? parseIntInRange(seats, 1, 60) : null}, seats),
        color = COALESCE(${color ? sanitizePlainText(color, 30) : null}, color),
        description = COALESCE(${description !== undefined ? sanitizePlainText(description, 2000) : null}, description),
        features = COALESCE(${cleanFeatures}, features),
        unavailable_dates = COALESCE(${cleanUnavailable}, unavailable_dates),
        image_gallery = COALESCE(${cleanImages}, image_gallery),
        youtube_url = COALESCE(${youtubeUrl !== undefined ? (youtubeUrl ? String(youtubeUrl).trim() : null) : null}, youtube_url),
        with_driver = COALESCE(${typeof withDriver === 'boolean' ? withDriver : null}, with_driver),
        registration_number = COALESCE(${registrationNumber ? sanitizePlainText(registrationNumber, 50) : null}, registration_number),
        is_featured = COALESCE(${isAdmin && typeof isFeatured === 'boolean' ? isFeatured : null}, is_featured),
        approval_status = COALESCE(${isAdmin && approvalStatus ? sanitizePlainText(approvalStatus, 30) : null}, approval_status),
        updated_at = NOW()
      WHERE id = ${id}::uuid
        AND (${isAdmin} OR owner_id = ${session.id}::uuid)
      RETURNING *;
    `;

    if (updated.length === 0) {
      return jsonError('Listing not found or unauthorized.', 404);
    }

    return NextResponse.json({ success: true, listing: updated[0] }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to update listing.');
  }
}

/**
 * DELETE /api/listings?id=... - Remove a vehicle listing
 */
export async function DELETE(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['LISTER', 'PROVIDER', 'SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    if (!isValidUuid(id)) {
      return jsonError('Valid listing UUID is required.', 400);
    }

    const sql = getNeonSqlClient();
    const isAdmin = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';

    const deleted = await sql`
      DELETE FROM vehicle_listings
      WHERE id = ${id}::uuid
        AND (${isAdmin} OR owner_id = ${session.id}::uuid)
      RETURNING id;
    `;

    if (deleted.length === 0) {
      return jsonError('Listing not found or unauthorized.', 404);
    }

    return NextResponse.json(
      { success: true, deletedId: id },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to delete listing.');
  }
}
