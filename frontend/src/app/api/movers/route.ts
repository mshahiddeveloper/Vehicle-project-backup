import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
import { getSessionFromRequest } from '@/lib/session';
import { syncFeaturedColumnsAndExpiry, checkPartnerFeaturedQuota } from '@/lib/featuredHelper';
import { checkRateLimit, getClientIp, rateLimitExceededResponse } from '@/lib/rateLimit';
import {
  jsonError,
  safeApiError,
  requireSession,
  requireRoles,
  validateCsrfOrigin,
  isValidUuid,
  sanitizePlainText,
  parsePositiveNumber,
  parseNonNegativeNumber,
  parseIntInRange,
  normalizePakistaniPhone,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, max-age=0',
  Pragma: 'no-cache',
};

/**
 * GET /api/movers - Fetch Home Shifting & Cargo movers OR scoped moving quotes
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const mode = searchParams.get('mode');
    const city = searchParams.get('city') ? sanitizePlainText(searchParams.get('city'), 50) : null;
    const providerId = searchParams.get('providerId');
    const requestedIncludePaused = searchParams.get('includePaused') === 'true';

    const sql = getNeonSqlClient();

    // Mode: quotes inbox (authenticated customer/provider/admin only)
    if (mode === 'quotes') {
      const auth = await requireSession(req);
      if (auth.error) return auth.error;
      const { session } = auth;
      const isStaff = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';

      const quotes = isStaff
        ? await sql`SELECT * FROM moving_quotes ORDER BY created_at DESC LIMIT 200;`
        : await sql`
            SELECT * FROM moving_quotes
            WHERE provider_id = ${session.id}::uuid OR customer_id = ${session.id}::uuid
            ORDER BY created_at DESC
            LIMIT 100;
          `;

      return NextResponse.json({ success: true, quotes, count: quotes.length }, { headers: NO_STORE_HEADERS });
    }

    if (providerId && !isValidUuid(providerId)) {
      return jsonError('Invalid providerId UUID format.', 400);
    }

    const session = await getSessionFromRequest(req);
    const isStaff = session?.role === 'SUPER_ADMIN' || session?.role === 'AGENT';
    const isOwnerQuery = Boolean(providerId && session?.id === providerId);
    const canSeePaused = isStaff || isOwnerQuery;
    const includePaused = requestedIncludePaused && canSeePaused;

    await syncFeaturedColumnsAndExpiry(sql, 'mover_listings');

    let rows;
    if (providerId) {
      rows = await sql`
        SELECT m.*, u.phone as owner_phone
        FROM mover_listings m
        LEFT JOIN users u ON u.id = m.provider_id
        WHERE m.provider_id = ${providerId}::uuid
          AND (${canSeePaused} OR (m.is_paused = false AND COALESCE(u.is_blocked, false) = false))
        ORDER BY COALESCE(m.is_featured, false) DESC, m.featured_activated_at DESC NULLS LAST, m.created_at DESC;
      `;
    } else if (city && city !== 'All Cities' && city !== 'All') {
      rows = await sql`
        SELECT m.*, u.phone as owner_phone
        FROM mover_listings m
        LEFT JOIN users u ON u.id = m.provider_id
        WHERE (${includePaused} OR (m.is_paused = false AND COALESCE(u.is_blocked, false) = false))
          AND LOWER(m.city) = LOWER(${city})
        ORDER BY COALESCE(m.is_featured, false) DESC, m.featured_activated_at DESC NULLS LAST, m.created_at DESC
        LIMIT 100;
      `;
    } else {
      rows = await sql`
        SELECT m.*, u.phone as owner_phone
        FROM mover_listings m
        LEFT JOIN users u ON u.id = m.provider_id
        WHERE (${includePaused} OR (m.is_paused = false AND COALESCE(u.is_blocked, false) = false))
        ORDER BY COALESCE(m.is_featured, false) DESC, m.featured_activated_at DESC NULLS LAST, m.created_at DESC
        LIMIT 100;
      `;
    }

    return NextResponse.json({ success: true, movers: rows, count: rows.length }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to fetch movers.');
  }
}

/**
 * POST /api/movers - Create mover listing OR submit a moving quote
 */
export async function POST(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const sql = getNeonSqlClient();

    // Mode 1: Customer submitting a Moving Quote request
    if (body.action === 'quote') {
      const clientIp = getClientIp(req);
      const rl = checkRateLimit(`mquote:${clientIp}`, 20, 15 * 60_000);
      if (!rl.allowed) {
        return rateLimitExceededResponse(rl.retryAfterSec);
      }

      const session = await getSessionFromRequest(req);
      const {
        providerId,
        city,
        serviceType,
        pickupAddress,
        dropoffAddress,
        estimatedDistanceKm,
        truckType,
        helpersCount,
        floorNumber,
        hasElevator,
        quotedPricePkr,
        customerPhone,
      } = body as Record<string, unknown>;

      if (providerId && !isValidUuid(providerId)) {
        return jsonError('Invalid providerId UUID.', 400);
      }

      const parsedDistance = estimatedDistanceKm !== undefined ? parsePositiveNumber(estimatedDistanceKm, 5000) : 15;
      const parsedHelpers = helpersCount !== undefined ? parseIntInRange(helpersCount, 0, 30) : 2;
      const parsedFloor = floorNumber !== undefined ? parseIntInRange(floorNumber, 0, 100) : 0;
      const parsedQuotePrice = quotedPricePkr !== undefined ? parseNonNegativeNumber(quotedPricePkr, 10_000_000) : 8300;

      if (parsedDistance === null || parsedHelpers === null || parsedFloor === null || parsedQuotePrice === null) {
        return jsonError('Invalid numeric values in moving quote.', 400);
      }

      const rawPhone = customerPhone || session?.phone || '';
      const normPhone = rawPhone ? normalizePakistaniPhone(rawPhone) : null;
      if (rawPhone && (!normPhone || !normPhone.isValid)) {
        return jsonError('Invalid customerPhone format.', 400);
      }

      const customerUuid = session?.id && isValidUuid(session.id) ? session.id : null;
      const providerUuid = providerId && isValidUuid(providerId) ? providerId : null;

      const insertedQuote = await sql`
        INSERT INTO moving_quotes (
          customer_id, provider_id, city, service_type, pickup_address, dropoff_address,
          estimated_distance_km, truck_type, helpers_count, floor_number, has_elevator,
          quoted_price_pkr, customer_phone
        ) VALUES (
          ${customerUuid}::uuid,
          ${providerUuid}::uuid,
          ${sanitizePlainText(city, 50) || 'Karachi'},
          ${sanitizePlainText(serviceType, 60) || 'Home Shifting'},
          ${sanitizePlainText(pickupAddress, 250) || 'Origin Address'},
          ${sanitizePlainText(dropoffAddress, 250) || 'Destination Address'},
          ${parsedDistance},
          ${sanitizePlainText(truckType, 80) || 'Shehzore (2.5 Ton)'},
          ${parsedHelpers},
          ${parsedFloor},
          ${Boolean(hasElevator)},
          ${parsedQuotePrice},
          ${normPhone?.waStandard || ''}
        )
        RETURNING *;
      `;

      return NextResponse.json({ success: true, quote: insertedQuote[0] }, { status: 201, headers: NO_STORE_HEADERS });
    }

    // Mode 2: Provider publishing a Mover Fleet listing
    const auth = await requireRoles(req, ['PROVIDER', 'LISTER', 'SUPER_ADMIN', 'AGENT']);
    if (auth.error) return auth.error;
    const { session } = auth;

    const {
      companyName,
      category,
      city,
      trucks,
      truckType,
      baseRatePkr,
      perKmRatePkr,
      perHelperRatePkr,
      maxHelpers,
      features,
      serviceAreas,
      phone,
    } = body as Record<string, unknown>;

    const cleanCompany = sanitizePlainText(companyName, 150);
    if (!cleanCompany) {
      return jsonError('Company name is required.', 400);
    }

    const parsedBase = baseRatePkr !== undefined ? parsePositiveNumber(baseRatePkr, 1_000_000) : 4500;
    const parsedPerKm = perKmRatePkr !== undefined ? parseNonNegativeNumber(perKmRatePkr, 50_000) : 120;
    const parsedPerHelper = perHelperRatePkr !== undefined ? parseNonNegativeNumber(perHelperRatePkr, 50_000) : 1000;
    const parsedMaxHelpers = maxHelpers !== undefined ? parseIntInRange(maxHelpers, 0, 30) : 6;

    if (parsedBase === null || parsedPerKm === null || parsedPerHelper === null || parsedMaxHelpers === null) {
      return jsonError('Mover rates and helper counts must be valid non-negative numbers.', 400);
    }

    const cleanFeatures = Array.isArray(features)
      ? features.map((f) => sanitizePlainText(f, 80)).filter(Boolean).slice(0, 20)
      : ['Furniture blankets included', 'Trained loaders'];
    const cleanAreas = Array.isArray(serviceAreas)
      ? serviceAreas.map((a) => sanitizePlainText(a, 60)).filter(Boolean).slice(0, 30)
      : [sanitizePlainText(city, 50) || session.city || 'Karachi'];

    const inserted = await sql`
      INSERT INTO mover_listings (
        provider_id, company_name, category, city, trucks, truck_type,
        base_rate_pkr, per_km_rate_pkr, per_helper_rate_pkr, max_helpers,
        features, service_areas, phone, is_paused, rating
      ) VALUES (
        ${session.id}::uuid,
        ${cleanCompany},
        ${sanitizePlainText(category, 60) || 'Home Shifting'},
        ${sanitizePlainText(city, 50) || session.city || 'Karachi'},
        ${sanitizePlainText(trucks, 150) || 'Hyundai Shehzore & Mazda Titan'},
        ${sanitizePlainText(truckType, 80) || 'Shehzore (2.5 Ton)'},
        ${parsedBase},
        ${parsedPerKm},
        ${parsedPerHelper},
        ${parsedMaxHelpers},
        ${cleanFeatures},
        ${cleanAreas},
        ${sanitizePlainText(phone, 30) || session.phone},
        false,
        4.8
      )
      RETURNING *;
    `;

    return NextResponse.json({ success: true, mover: inserted[0] }, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to process mover request.');
  }
}

/**
 * PATCH /api/movers - Update or pause mover listing
 */
export async function PATCH(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['PROVIDER', 'LISTER', 'SUPER_ADMIN', 'AGENT']);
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
      isFeatured,
      companyName,
      category,
      city,
      trucks,
      truckType,
      baseRatePkr,
      perKmRatePkr,
      perHelperRatePkr,
      maxHelpers,
      features,
      serviceAreas,
      phone,
    } = body as Record<string, unknown>;

    if (!isValidUuid(id)) {
      return jsonError('Valid mover listing UUID is required.', 400);
    }

    const sql = getNeonSqlClient();
    const isAdmin = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';
    await syncFeaturedColumnsAndExpiry(sql, 'mover_listings');

    if (typeof isFeatured === 'boolean' && !isAdmin) {
      if (isFeatured) {
        const qCheck = await checkPartnerFeaturedQuota(sql, session.id, String(id));
        if (!qCheck.ok) return jsonError(qCheck.error, qCheck.status);
        const featRows = await sql`
          UPDATE mover_listings
          SET is_featured = true,
              featured_activated_at = COALESCE(featured_activated_at, NOW()),
              featured_expires_at = COALESCE(featured_expires_at, NOW() + (${qCheck.featuredDurationDays} * INTERVAL '1 day')),
              updated_at = NOW()
          WHERE id = ${id}::uuid AND provider_id = ${session.id}::uuid
          RETURNING *;
        `;
        if (featRows.length === 0) return jsonError('Mover listing not found or unauthorized.', 404);
        return NextResponse.json({ success: true, mover: featRows[0] }, { headers: NO_STORE_HEADERS });
      } else {
        const unfeatRows = await sql`
          UPDATE mover_listings SET is_featured = false, updated_at = NOW()
          WHERE id = ${id}::uuid AND provider_id = ${session.id}::uuid
          RETURNING *;
        `;
        if (unfeatRows.length === 0) return jsonError('Mover listing not found or unauthorized.', 404);
        return NextResponse.json({ success: true, mover: unfeatRows[0] }, { headers: NO_STORE_HEADERS });
      }
    }

    const cleanFeatures = Array.isArray(features)
      ? features.map((f) => sanitizePlainText(f, 80)).filter(Boolean).slice(0, 20)
      : null;
    const cleanAreas = Array.isArray(serviceAreas)
      ? serviceAreas.map((a) => sanitizePlainText(a, 60)).filter(Boolean).slice(0, 30)
      : null;

    const updated = await sql`
      UPDATE mover_listings
      SET
        is_paused = COALESCE(${typeof isPaused === 'boolean' ? isPaused : null}, is_paused),
        company_name = COALESCE(${companyName ? sanitizePlainText(companyName, 150) : null}, company_name),
        category = COALESCE(${category ? sanitizePlainText(category, 60) : null}, category),
        city = COALESCE(${city ? sanitizePlainText(city, 50) : null}, city),
        trucks = COALESCE(${trucks ? sanitizePlainText(trucks, 150) : null}, trucks),
        truck_type = COALESCE(${truckType ? sanitizePlainText(truckType, 80) : null}, truck_type),
        base_rate_pkr = COALESCE(${baseRatePkr !== undefined ? parsePositiveNumber(baseRatePkr, 1_000_000) : null}, base_rate_pkr),
        per_km_rate_pkr = COALESCE(${perKmRatePkr !== undefined ? parseNonNegativeNumber(perKmRatePkr, 50_000) : null}, per_km_rate_pkr),
        per_helper_rate_pkr = COALESCE(${perHelperRatePkr !== undefined ? parseNonNegativeNumber(perHelperRatePkr, 50_000) : null}, per_helper_rate_pkr),
        max_helpers = COALESCE(${maxHelpers !== undefined ? parseIntInRange(maxHelpers, 0, 30) : null}, max_helpers),
        features = COALESCE(${cleanFeatures}, features),
        service_areas = COALESCE(${cleanAreas}, service_areas),
        phone = COALESCE(${phone ? sanitizePlainText(phone, 30) : null}, phone),
        updated_at = NOW()
      WHERE id = ${id}::uuid
        AND (${isAdmin} OR provider_id = ${session.id}::uuid)
      RETURNING *;
    `;

    if (updated.length === 0) {
      return jsonError('Mover listing not found or unauthorized.', 404);
    }

    return NextResponse.json({ success: true, mover: updated[0] }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to update mover listing.');
  }
}

/**
 * DELETE /api/movers?id=...
 */
export async function DELETE(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['PROVIDER', 'LISTER', 'SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const id = new URL(req.url).searchParams.get('id');
    if (!isValidUuid(id)) {
      return jsonError('Valid mover listing UUID is required.', 400);
    }

    const sql = getNeonSqlClient();
    const isAdmin = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';
    await syncFeaturedColumnsAndExpiry(sql, 'mover_listings');

    if (typeof isFeatured === 'boolean' && !isAdmin) {
      if (isFeatured) {
        const qCheck = await checkPartnerFeaturedQuota(sql, session.id, String(id));
        if (!qCheck.ok) return jsonError(qCheck.error, qCheck.status);
        const featRows = await sql`
          UPDATE mover_listings
          SET is_featured = true,
              featured_activated_at = COALESCE(featured_activated_at, NOW()),
              featured_expires_at = COALESCE(featured_expires_at, NOW() + (${qCheck.featuredDurationDays} * INTERVAL '1 day')),
              updated_at = NOW()
          WHERE id = ${id}::uuid AND provider_id = ${session.id}::uuid
          RETURNING *;
        `;
        if (featRows.length === 0) return jsonError('Mover listing not found or unauthorized.', 404);
        return NextResponse.json({ success: true, mover: featRows[0] }, { headers: NO_STORE_HEADERS });
      } else {
        const unfeatRows = await sql`
          UPDATE mover_listings SET is_featured = false, updated_at = NOW()
          WHERE id = ${id}::uuid AND provider_id = ${session.id}::uuid
          RETURNING *;
        `;
        if (unfeatRows.length === 0) return jsonError('Mover listing not found or unauthorized.', 404);
        return NextResponse.json({ success: true, mover: unfeatRows[0] }, { headers: NO_STORE_HEADERS });
      }
    }
    const del = await sql`
      DELETE FROM mover_listings
      WHERE id = ${id}::uuid AND (${isAdmin} OR provider_id = ${session.id}::uuid)
      RETURNING id;
    `;

    if (del.length === 0) {
      return jsonError('Mover listing not found or unauthorized.', 404);
    }

    return NextResponse.json({ success: true, deletedId: id }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to delete mover listing.');
  }
}
